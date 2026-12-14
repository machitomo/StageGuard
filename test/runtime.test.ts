import { test } from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { GitRepository } from '../src/git';

class EventSource<T> {
  listeners = new Set<(value: T) => void>();
  event = (listener: (value: T) => void) => { this.listeners.add(listener); return { dispose: () => this.listeners.delete(listener) }; };
  fire(value: T) { for (const listener of this.listeners) listener(value); }
}
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(condition: () => boolean | Promise<boolean>, label: string) {
  const deadline = Date.now() + 10000;
  while (!await condition()) { if (Date.now() > deadline) throw new Error('Timed out: ' + label); await pause(25); }
}

async function setup(staged = false, duringStartup?: (git: GitRepository, refresh: () => Promise<void>) => Promise<void>, language = 'ja', inspectOnStartup?: boolean, settings: Record<string, unknown> = {}) {
  const base = resolve('.test-workspaces'); await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'runtime-')), git = new GitRepository(root);
  await git.run(['init', '--quiet']); await git.run(['config', 'user.email', 'test@stageguard.local']); await git.run(['config', 'user.name', 'StageGuard Test']);
  await git.run(['config', 'core.autocrlf', 'false']);
  const initial = Array.from({ length: 12 }, (_, i) => `const v${i} = ${i};`).join('\n') + '\n';
  await writeFile(join(root, 'a.ts'), initial); await git.run(['add', '.']); await git.run(['commit', '--quiet', '-m', 'initial']);
  if (staged) { await writeFile(join(root, 'a.ts'), initial + '// NOCOMMIT: baseline\n'); await git.run(['add', '.']); }
  const changed = new EventSource<void>(), opened = new EventSource<any>(), closed = new EventSource<any>(), configChanged = new EventSource<any>();
  const uri = { scheme: 'file', fsPath: root, toString: () => root };
  const changeFor = (name: string) => ({ uri: { fsPath: join(root, name) } });
  const repository = { rootUri: uri, state: { indexChanges: staged ? [changeFor('a.ts')] : [], onDidChange: changed.event }, status: async () => { await refresh(); } };
  async function refresh() {
    const names = await git.run(['diff', '--cached', '--name-only', '-z']);
    repository.state.indexChanges = names.split('\0').filter(Boolean).map(changeFor);
    changed.fire();
  }
  const dialogs: { message: string; options: any; actions: any[] }[] = [], commands = new Map<string, (...args: any[]) => unknown>(), executions: any[][] = [];
  const providers = new Map<string, any>(), logs: string[] = [], notices: string[] = [];
  const responses: ((dialog: any) => any)[] = [];
  const config: Record<string, unknown> = { debounceMs: 50, inspectOnStartup, ...settings };
  const fake = {
    env: { language },
    window: {
      createOutputChannel: () => ({ appendLine: (line: string) => logs.push(line), dispose() {} }),
      showWarningMessage: async (message: string, options: any, ...actions: any[]) => {
        // Non-modal warnings report failures. Record them; dispose() fails the test unless it checked and cleared them.
        if (!options?.modal) { notices.push(message); return undefined; }
        const dialog = { message, options, actions }; dialogs.push(dialog);
        return responses.shift()?.(dialog);
      },
      showInformationMessage: async () => undefined,
      showQuickPick: async (items: any[]) => items[0]
    },
    workspace: {
      registerTextDocumentContentProvider: (scheme: string, provider: any) => { providers.set(scheme, provider); return { dispose() {} }; },
      getConfiguration: (name: string, scope?: unknown) => {
        assert.equal(name, 'stageguard');
        assert.equal(scope, undefined, 'The workspace configuration must apply to every root');
        return { get: (key: string, fallback: unknown) => config[key] ?? fallback };
      },
      onDidChangeConfiguration: configChanged.event
    },
    commands: {
      registerCommand: (name: string, run: (...args: any[]) => unknown) => { commands.set(name, run); return { dispose() {} }; },
      executeCommand: async (...args: any[]) => executions.push(args)
    },
    extensions: {
      getExtension: () => ({ activate: async () => ({ enabled: true, onDidChangeEnablement: new EventSource<boolean>().event, getAPI: () => ({ git: { path: 'git' }, repositories: [repository], onDidOpenRepository: opened.event, onDidCloseRepository: closed.event }) }) })
    },
    Uri: { from: (parts: any) => ({ ...parts, toString: () => JSON.stringify(parts) }) },
    Range: class { constructor(readonly startLine: number, readonly startColumn: number, readonly endLine: number, readonly endColumn: number) {} }
  };
  const subscriptions: { dispose(): unknown }[] = [];
  const loader = Module as unknown as { _load: (...args: any[]) => any };
  const originalLoad = loader._load;
  let scans = 0;
  const originalScan = GitRepository.prototype.scan;
  GitRepository.prototype.scan = async function (...args) {
    const result = await originalScan.apply(this, args);
    if (this.root === root) {
      if (scans === 0) await duringStartup?.(git, refresh);
      scans++;
    }
    return result;
  };
  loader._load = function (request, ...args) { return request === 'vscode' ? fake : originalLoad.call(this, request, ...args); };
  const modulePath = require.resolve('../src/extension'); delete require.cache[modulePath];
  try {
    await require('../src/extension').activate({ subscriptions, extension: { id: 'machitomo.stageguard' } });
    await until(() => scans > 0, 'initial scan'); await pause(30);
  } finally { loader._load = originalLoad; }
  return {
    root, git, initial, dialogs, responses, refresh, changed, opened, closed, repository, config, configChanged, commands, executions, providers, notices,
    async dispose() {
      subscriptions.reverse().forEach(item => item.dispose()); GitRepository.prototype.scan = originalScan; await pause(150); await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
      assert.deepEqual(notices, [], 'Unexpected warning\n' + logs.join('\n'));
    },
    async nextScan(action: () => Promise<void>) { const before = scans; await action(); await until(() => scans > before, 'scan'); await pause(50); }
  };
}

test('runtime: startup warnings default to on, with English fallback and the current extension ID', async () => {
  const app = await setup(true, undefined, 'fr');
  try {
    await until(() => app.dialogs.length === 1, 'default startup warning');
    const warning = app.dialogs[0]!;
    assert.match(warning.message, /review before committing/);
    assert.match(warning.options.detail, /a.ts:13/);
    assert.deepEqual(warning.actions.map(a => a.title), ['Open Comment', 'Unstage', 'Ignore']);
    await app.nextScan(app.refresh);
    assert.equal(app.dialogs.length, 1);
    await app.commands.get('stageguard.settings')!();
    assert.deepEqual(app.executions.at(-1), ['workbench.action.openSettings', '@ext:machitomo.stageguard']);
    app.responses.push(dialog => dialog.actions[1], () => undefined);
    app.commands.get('stageguard.inspect')!();
    await until(() => app.dialogs.length === 3, 'confirmation in English');
    assert.match(app.dialogs[2]!.options.detail, /Other hunks/);
    assert.match(await app.git.run(['show', ':a.ts']), /NOCOMMIT/);
  } finally { await app.dispose(); }
});

test('runtime: startup baseline, automatic warnings, suppression, and restaging', async () => {
  const app = await setup(true, undefined, 'ja', false);
  try {
    assert.equal(app.dialogs.length, 0);
    await app.nextScan(async () => { await app.git.run(['reset', '--quiet', 'HEAD', '--', 'a.ts']); await app.refresh(); });
    await app.nextScan(async () => { await app.git.run(['add', '.']); await app.refresh(); });
    await until(() => app.dialogs.length === 1, 'restaging warning');
    assert.match(app.dialogs[0]!.options.detail, /a.ts:13/);
    await app.nextScan(app.refresh); assert.equal(app.dialogs.length, 1);
    await app.nextScan(async () => { await writeFile(join(app.root, 'a.ts'), app.initial + '// NOCOMMIT: changed\n'); await app.git.run(['add', '.']); await app.refresh(); });
    await until(() => app.dialogs.length === 2, 'changed finding warning');
  } finally { await app.dispose(); }
});

test('runtime: confirmation unstages the selected hunk and leaves other changes intact', async () => {
  const app = await setup();
  try {
    app.responses.push(dialog => dialog.actions.find((action: any) => action.title === 'ステージングを解除'), dialog => dialog.actions[0]);
    const staged = app.initial.split('\n'); staged[1] += ' // DEBUG'; staged[10] = 'const v10 = 100;';
    await writeFile(join(app.root, 'a.ts'), staged.join('\n')); await app.git.run(['add', '.']);
    const working = [...staged]; working[5] = 'const v5 = 500;'; await writeFile(join(app.root, 'a.ts'), working.join('\n'));
    await app.refresh();
    await until(async () => !(await app.git.run(['show', ':a.ts'])).includes('DEBUG'), 'confirmed unstage');
    assert.equal(app.dialogs.length, 2); assert.match(app.dialogs[1]!.options.detail, /別の変更ブロック/);
    assert.match(await app.git.run(['show', ':a.ts']), /const v10 = 100/);
    assert.equal(await readFile(join(app.root, 'a.ts'), 'utf8'), working.join('\n'));
  } finally { await app.dispose(); }
});

test('runtime: open unstages without confirmation and shows the captured staged content', async () => {
  const app = await setup();
  try {
    app.responses.push(dialog => dialog.actions.find((action: any) => action.title === '非推奨コメントを開く'));
    await writeFile(join(app.root, 'a.ts'), app.initial + '// NOCOMMIT\n'); await app.git.run(['add', '.']);
    const working = '// worktree moved\n' + app.initial + '// NOCOMMIT\n';
    await writeFile(join(app.root, 'a.ts'), working);
    await app.refresh(); await until(() => app.executions.some(args => args[0] === 'vscode.diff'), 'staged diff');
    assert.equal(app.dialogs.length, 1, 'no confirmation dialog');
    assert.equal(await app.git.run(['show', ':a.ts']), app.initial);
    assert.equal(await readFile(join(app.root, 'a.ts'), 'utf8'), working);
    const command = app.executions.find(args => args[0] === 'vscode.diff')!;
    const provider = app.providers.get('stageguard');
    assert.equal(provider.provideTextDocumentContent(command[1]), app.initial);
    assert.equal(provider.provideTextDocumentContent(command[2]), app.initial + '// NOCOMMIT\n');
    assert.equal(command[4].selection.startLine, 12);
    // The change was unstaged, so restaging it must warn again.
    await app.git.run(['add', '.']); await app.refresh();
    await until(() => app.dialogs.length === 2, 'warning after restaging');
  } finally { await app.dispose(); }
});

test('runtime: open still shows the captured content when HEAD moved and unstaging is refused', async () => {
  const app = await setup();
  try {
    app.responses.push(async dialog => {
      // HEAD can move while a warning is open; both sides must retain the captured content.
      await app.git.run(['commit', '--quiet', '-m', 'HEAD moved while dialog was open']);
      return dialog.actions.find((action: any) => action.title === '非推奨コメントを開く');
    });
    await writeFile(join(app.root, 'a.ts'), app.initial + '// NOCOMMIT\n'); await app.git.run(['add', '.']);
    await app.refresh(); await until(() => app.executions.some(args => args[0] === 'vscode.diff'), 'staged diff');
    assert.deepEqual(app.notices.splice(0), ['StageGuard: ステージ済みの内容が変わったため解除を中止しました。再検査します。']);
    assert.match(await app.git.run(['show', 'HEAD:a.ts']), /NOCOMMIT/, 'the commit is left alone');
    const command = app.executions.find(args => args[0] === 'vscode.diff')!;
    const provider = app.providers.get('stageguard');
    assert.equal(provider.provideTextDocumentContent(command[1]), app.initial);
    assert.equal(provider.provideTextDocumentContent(command[2]), app.initial + '// NOCOMMIT\n');
  } finally { await app.dispose(); }
});

test('runtime: cancellation preserves index; explicit inspection can repeat a warning', async () => {
  const app = await setup();
  try {
    app.responses.push(dialog => dialog.actions.find((action: any) => action.title === 'ステージングを解除'), () => undefined);
    await writeFile(join(app.root, 'a.ts'), app.initial + '// DEBUG\n'); await app.git.run(['add', '.']); const before = await app.git.run(['write-tree']);
    await app.refresh(); await until(() => app.dialogs.length === 2, 'cancel confirmation');
    assert.equal(await app.git.run(['write-tree']), before);
    app.commands.get('stageguard.inspect')!(); await until(() => app.dialogs.length === 3, 'manual inspection');
    app.closed.fire(app.repository);
    await app.refresh(); await pause(100); assert.equal(app.dialogs.length, 3);
  } finally { await app.dispose(); }
});

test('runtime: changing settings does not re-show baseline or ignored findings', async () => {
  const app = await setup(true, undefined, 'ja', false);
  try {
    app.config.debounceMs = 60;
    await app.nextScan(async () => app.configChanged.fire({ affectsConfiguration: () => true }));
    assert.equal(app.dialogs.length, 0);
    app.config.keywords = ['NOCOMMIT', 'DEBUG', 'baseline'];
    await app.nextScan(async () => app.configChanged.fire({ affectsConfiguration: () => true }));
    await until(() => app.dialogs.length === 1, 'new keyword warning');
  } finally { await app.dispose(); }
});

test('runtime: staging during startup cannot silently become the startup baseline', async () => {
  const app = await setup(true, async (git, refresh) => {
    await writeFile(join(git.root, 'new.go'), '// DEBUG: staged after startup\n');
    await git.run(['add', 'new.go']);
    await refresh();
  }, 'ja', false);
  try {
    await until(() => app.dialogs.length > 0, 'warning during startup');
    assert.equal(app.dialogs.length, 1);
    assert.match(app.dialogs[0]!.options.detail, /new\.go/);
    assert.doesNotMatch(app.dialogs[0]!.options.detail, /baseline/);
  } finally { await app.dispose(); }
});

test('runtime: rapid unstage and restage clears only the removed file’s acknowledgement', async () => {
  const app = await setup();
  try {
    await writeFile(join(app.root, 'a.ts'), app.initial + '// DEBUG\n');
    await writeFile(join(app.root, 'b.go'), '// NOCOMMIT\n');
    await app.git.run(['add', '.']); await app.refresh();
    await until(() => app.dialogs.length === 1, 'first warning');
    assert.match(app.dialogs[0]!.message, /2 件/);
    app.config.debounceMs = 5000;
    await app.git.run(['restore', '--staged', 'a.ts']); await app.refresh();
    await app.git.run(['add', 'a.ts']);
    app.config.debounceMs = 50;
    await app.nextScan(app.refresh);
    await until(() => app.dialogs.length === 2, 'restaged warning');
    assert.match(app.dialogs[1]!.options.detail, /a\.ts/);
    assert.doesNotMatch(app.dialogs[1]!.options.detail, /b\.go/);
  } finally { await app.dispose(); }
});

test('runtime: pausing automatic checks keeps ignored findings acknowledged', async () => {
  const app = await setup(true);
  try {
    await until(() => app.dialogs.length === 1, 'startup warning');
    app.config.enabled = false;
    // A paused monitor never reaches Git, so wait for the debounce instead of a scan.
    app.configChanged.fire({ affectsConfiguration: () => true }); await pause(200);
    app.config.enabled = true;
    await app.nextScan(async () => app.configChanged.fire({ affectsConfiguration: () => true }));
    assert.equal(app.dialogs.length, 1);
    await app.nextScan(async () => { await writeFile(join(app.root, 'b.go'), '// DEBUG\n'); await app.git.run(['add', 'b.go']); await app.refresh(); });
    await until(() => app.dialogs.length === 2, 'new finding after resuming');
    assert.doesNotMatch(app.dialogs[1]!.options.detail, /a\.ts/);
  } finally { await app.dispose(); }
});

test('runtime: malformed keyword and debounce settings do not break scanning', async () => {
  const app = await setup();
  try {
    app.config.keywords = [42, ' DEBUG ', null];
    app.config.debounceMs = 'fast';
    await app.nextScan(async () => { await writeFile(join(app.root, 'a.ts'), app.initial + '// DEBUG\n'); await app.git.run(['add', '.']); await app.refresh(); });
    await until(() => app.dialogs.length === 1, 'warning with filtered keywords');
    app.config.keywords = 'NOCOMMIT';
    app.commands.get('stageguard.inspect')!();
    await until(() => app.dialogs.length === 2, 'string setting falls back to defaults');
  } finally { await app.dispose(); }
});

test('runtime: the language setting overrides the display language and applies immediately', async () => {
  const app = await setup(false, undefined, 'fr');
  try {
    app.config.language = 'ja';
    await app.nextScan(async () => app.configChanged.fire({ affectsConfiguration: () => true }));
    await app.nextScan(async () => { await writeFile(join(app.root, 'a.ts'), app.initial + '// DEBUG\n'); await app.git.run(['add', '.']); await app.refresh(); });
    await until(() => app.dialogs.length === 1, 'Japanese warning');
    assert.deepEqual(app.dialogs[0]!.actions.map(a => a.title), ['非推奨コメントを開く', 'ステージングを解除', '無視する']);
    app.config.language = 'en';
    await app.nextScan(async () => app.configChanged.fire({ affectsConfiguration: () => true }));
    app.commands.get('stageguard.inspect')!();
    await until(() => app.dialogs.length === 2, 'English warning');
    assert.deepEqual(app.dialogs[1]!.actions.map(a => a.title), ['Open Comment', 'Unstage', 'Ignore']);
    app.config.language = 'auto';
    await app.nextScan(async () => app.configChanged.fire({ affectsConfiguration: () => true }));
    app.commands.get('stageguard.inspect')!();
    await until(() => app.dialogs.length === 3, 'display-language warning');
    assert.match(app.dialogs[2]!.message, /review before committing/, 'auto follows the display language (French falls back to English)');
  } finally { await app.dispose(); }
});

test('runtime: a language chosen in settings is used from the first warning', async () => {
  const app = await setup(true, undefined, 'ja', undefined, { language: 'en' });
  try {
    await until(() => app.dialogs.length === 1, 'startup warning');
    assert.match(app.dialogs[0]!.message, /review before committing/);
  } finally { await app.dispose(); }
});
