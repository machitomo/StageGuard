// VS Code entry point: watches every Git repository, schedules inspections,
// and shows the warning dialog with its Open / Unstage / Ignore actions.
//
// Flow: Git state change → debounce (schedule) → scan → FindingTracker decides
// what is new → SerialQueue shows one modal at a time (showWarning).
import * as vscode from 'vscode';
import { basename, relative, sep } from 'node:path';
import { messagesFor } from './messages';
import { selectedChanges } from './diff';
import { GitRepository, StaleSnapshot } from './git';
import { GitAPI, GitExtension, Repository } from './gitApi';
import { Finding, Snapshot } from './model';
import { FindingTracker, SerialQueue } from './notifications';

/** Per-repository state. One exists for each open repository on a `file:` URI. */
interface Monitor {
  repository: Repository; git: GitRepository; tracker: FindingTracker;
  /** Pending debounce timer; undefined when no scan is scheduled. */
  timer?: ReturnType<typeof setTimeout>; subscription: vscode.Disposable;
  // scanning: a scan loop is running. dirty: another scan is needed.
  // initial: the next scan is the first one (startup baseline).
  // disposed: the repository closed. force: a manual Inspect is pending.
  scanning: boolean; dirty: boolean; initial: boolean; disposed: boolean; force: boolean;
  /** Settings of the last accepted scan; a snapshot is reused only with the same settings. */
  settingsKey?: string;
}
const defaultKeywords = ['NOCOMMIT', 'DEBUG'];

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  // Read without a resource scope: user and workspace settings apply to every root.
  const configuration = () => vscode.workspace.getConfiguration('stageguard');
  // `stageguard.language` overrides the VS Code display language for runtime messages.
  // `auto` (or any unknown value) follows VS Code, which restarts when its own language changes.
  const chooseMessages = () => {
    const language = configuration().get<string>('language', 'auto');
    return messagesFor(language === 'en' || language === 'ja' ? language : vscode.env.language);
  };
  // Reassigned when the setting changes; functions below read it at call time.
  let ui = chooseMessages();
  const output = vscode.window.createOutputChannel('StageGuard');
  context.subscriptions.push(output);
  const report = (error: unknown) => {
    output.appendLine(`[${new Date().toISOString()}] ${error instanceof Error ? error.message : String(error)}`);
  };
  // Read-only documents for the "Open Comment" diff, keyed by URI. They hold the
  // content captured at detection time, so later edits cannot shift the lines.
  const documents = new Map<string, string>();
  context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider('stageguard', {
    provideTextDocumentContent: uri => documents.get(uri.toString()) ?? ''
  }));
  const monitors = new Map<string, Monitor>();
  // One queue for all repositories, so two modal dialogs never compete.
  const queue = new SerialQueue<Monitor>(showWarning, report);

  /**
   * Request a scan after the debounce delay; repeated calls restart the timer,
   * so a burst of Git events results in one scan. `force` (manual Inspect) runs
   * immediately and re-shows findings that were already acknowledged.
   */
  function schedule(monitor: Monitor, force = false): void {
    if (monitor.disposed) return;
    monitor.force ||= force;
    monitor.dirty = true;
    if (monitor.timer) clearTimeout(monitor.timer);
    const configured = Number(configuration().get<number>('debounceMs', 250));
    const delay = monitor.force ? 0 : Math.max(50, Math.min(5000, Number.isFinite(configured) ? configured : 250));
    monitor.timer = setTimeout(() => { monitor.timer = undefined; void scan(monitor); }, delay);
  }

  /**
   * Scan until the index stops changing. Only one loop runs per repository:
   * events that arrive meanwhile set `dirty`, and the loop scans again instead
   * of starting a second, overlapping scan.
   */
  async function scan(monitor: Monitor): Promise<void> {
    if (monitor.disposed || monitor.scanning) return;
    monitor.scanning = true;
    try {
      while (monitor.dirty && !monitor.disposed) {
        monitor.dirty = false;
        const force = monitor.force; monitor.force = false;
        const config = configuration();
        // Keep acknowledgements while paused: re-enabling must not re-show ignored findings.
        if (!config.get<boolean>('enabled', true) && !force) continue;
        // Only the first read can establish a baseline. A retry after an
        // index change must never silently acknowledge newly staged comments.
        const baseline = monitor.initial && !force && !config.get<boolean>('inspectOnStartup', true);
        monitor.initial = false;
        try {
          const configured = config.get<unknown>('keywords', defaultKeywords);
          // settings.json is hand-edited; ignore entries that are not strings instead of failing every scan.
          const keywords = (Array.isArray(configured) ? configured : defaultKeywords)
            .filter((k): k is string => typeof k === 'string').map(k => k.trim()).filter(Boolean);
          const settings = { keywords, caseSensitive: config.get<boolean>('caseSensitive', false) === true };
          const settingsKey = JSON.stringify(settings);
          // Reuse the last snapshot when neither the index nor the settings changed.
          const previous = !force && monitor.settingsKey === settingsKey ? monitor.tracker.snapshot : undefined;
          const snapshot = await monitor.git.scan(settings, previous);
          if (monitor.disposed) break;
          if (monitor.dirty) {
            // Another event arrived during the scan; this result may already be outdated.
            // Still record the startup baseline from the first read (see above).
            if (baseline) monitor.tracker.update(snapshot, true);
            monitor.force ||= force;
            // A pending timer will start the next scan; otherwise loop immediately.
            if (monitor.timer) break;
            continue;
          }
          monitor.settingsKey = settingsKey;
          if (force) monitor.tracker.reset();
          monitor.tracker.update(snapshot, baseline);
          // Log skip reasons once per new snapshot, not on every reused one.
          if (snapshot !== previous) for (const skipped of snapshot.skipped) output.appendLine(ui.skipped + ': ' + skipped);
          if (monitor.tracker.pending().length) queue.add(monitor);
          else if (force) void vscode.window.showInformationMessage(ui.clean + (snapshot.skipped.length ? ' ' + ui.seeSkipped : ''));
        } catch (error) {
          if (monitor.disposed) break;
          // The index changed mid-scan: try again (keeping a manual Inspect request).
          if (error instanceof StaleSnapshot) { schedule(monitor, force); break; }
          // A failure caused by a concurrent change is retried rather than reported.
          if (monitor.dirty && !monitor.timer) { monitor.force ||= force; continue; }
          report(error);
          void vscode.window.showWarningMessage(ui.scanFailed);
          break;
        }
      }
    } finally { monitor.scanning = false; }
  }

  /** Show the modal warning for a repository's pending findings. Run by the queue. */
  async function showWarning(monitor: Monitor): Promise<void> {
    // A newer scan is on its way; it will queue the repository again if needed.
    if (monitor.disposed || monitor.dirty) return;
    const snapshot = monitor.tracker.snapshot;
    const findings = monitor.tracker.pending();
    if (!snapshot || !findings.length) return;
    // The queue may have waited behind another dialog; do not warn about an outdated index.
    try { await monitor.git.assertCurrent(snapshot); }
    catch (error) { if (error instanceof StaleSnapshot) { schedule(monitor); return; } throw error; }
    if (monitor.disposed || monitor.dirty || monitor.tracker.snapshot !== snapshot) return;
    // Acknowledge before awaiting the dialog: events while it is open must not queue a duplicate.
    // Closing the dialog therefore counts as "Ignore".
    monitor.tracker.acknowledge(findings);
    // Limit the dialog size: at most 30 findings and 400 characters per comment.
    const details = findings.slice(0, 30).map(f => `${f.path}:${f.line}\n${f.comment.length > 400 ? f.comment.slice(0, 400) + '…' : f.comment}`).join('\n\n');
    const { open, unstage, ignore } = ui;
    const action = await vscode.window.showWarningMessage(
      ui.warning(findings.length),
      { modal: true, detail: `${basename(monitor.git.root)}\n\n${details}${findings.length > 30 ? '\n\n' + ui.more(findings.length - 30) : ''}` },
      { title: open }, { title: unstage }, { title: ignore, isCloseAffordance: true }
    );
    if (monitor.disposed) return;
    if (action?.title === open) {
      // Opening a match means the user is going to fix it, so take it out of the
      // index first. No confirmation, and the label does not mention it: the user
      // only wants to see the comment, and fixing it needs the unstage anyway.
      // The diff shows the captured snapshot, so it is still correct after unstaging.
      await unstageFindings(monitor, snapshot, findings);
      if (!monitor.disposed) await openFinding(monitor, snapshot, findings);
    }
    if (action?.title === unstage) {
      // List the exact staged line ranges that will be unstaged, and ask again.
      const changes = selectedChanges(snapshot, findings);
      const ranges = changes.flatMap(({ file, hunks }) => hunks.map(hunk =>
        `${file.path}:${hunk.newStart}–${hunk.newStart + hunk.newCount - 1}`));
      const { confirm } = ui;
      const answer = await vscode.window.showWarningMessage(
        ui.question(ranges.length),
        { modal: true, detail: ui.detail + '\n\n' + ranges.join('\n') }, confirm
      );
      if (answer !== confirm || monitor.disposed) return;
      await unstageFindings(monitor, snapshot, findings);
    }
  }

  /**
   * Unstage the hunks that contain `findings`, then inspect again. Failures are
   * logged and shown as a non-modal warning; they never throw.
   */
  async function unstageFindings(monitor: Monitor, snapshot: Snapshot, findings: Finding[]): Promise<void> {
    try {
      await monitor.git.unstage(snapshot, findings);
      // Staging the same lines again should warn again.
      monitor.tracker.forget(findings);
      // Refresh Source Control now instead of waiting for the file watcher.
      try { await monitor.repository.status(); } catch (error) { report(error); }
    } catch (error) {
      report(error);
      void vscode.window.showWarningMessage(error instanceof StaleSnapshot ? ui.changed : ui.unstageFailed);
    }
    schedule(monitor);
  }

  /**
   * Open a read-only diff between HEAD and the staged content captured in the
   * snapshot, with the cursor on the finding. With several findings, the user
   * picks one first.
   */
  async function openFinding(monitor: Monitor, snapshot: Snapshot, findings: Finding[]): Promise<void> {
    const finding = findings.length === 1 ? findings[0] : (await vscode.window.showQuickPick(findings.map(f => ({ label: `${f.path}:${f.line}`, description: f.keywords.join(', '), detail: f.comment, finding: f })), { title: ui.pick, matchOnDescription: true, matchOnDetail: true }))?.finding;
    if (!finding) return;
    const file = snapshot.files.find(f => f.path === finding.path)!;
    // A new file has no HEAD version; compare it with an empty document.
    let previous = '';
    if (file.oldBlob) previous = await monitor.git.run(['cat-file', 'blob', file.oldBlob]);
    const makeDocument = (side: string, content: string) => {
      // The snapshot hash and repository root make the URI unique, so diffs
      // from different repositories or index states never share content.
      const uri = vscode.Uri.from({ scheme: 'stageguard', authority: side, path: '/' + finding.path, query: snapshot.hash + '-' + encodeURIComponent(monitor.git.root) });
      documents.set(uri.toString(), content);
      // Bound memory: keep only the most recently opened documents.
      while (documents.size > 40) documents.delete(documents.keys().next().value!);
      return uri;
    };
    const left = makeDocument('head', previous), right = makeDocument('staged', snapshot.contents.get(finding.path) ?? '');
    // VS Code positions are 0-based; finding lines are 1-based.
    const selection = new vscode.Range(Math.max(0, finding.line - 1), 0, Math.max(0, finding.line - 1), 0);
    await vscode.commands.executeCommand('vscode.diff', left, right, `${finding.path} — ${ui.diff}`, { selection, preview: true });
  }

  // Subscriptions to the Git API; replaced when the Git extension is disabled and re-enabled.
  let apiSubscriptions: vscode.Disposable[] = [];
  /** Stop watching a repository and cancel its pending work. */
  function remove(repository: Repository): void {
    const key = repository.rootUri.toString();
    const monitor = monitors.get(key);
    if (!monitor) return;
    monitor.disposed = true;
    if (monitor.timer) clearTimeout(monitor.timer);
    monitor.subscription.dispose(); queue.remove(monitor); monitors.delete(key);
  }
  /** Start watching every current and future repository of a Git API instance. */
  function connect(api: GitAPI): void {
    function add(repository: Repository): void {
      const key = repository.rootUri.toString();
      // Only local repositories: Git must be able to run in the folder.
      if (monitors.has(key) || repository.rootUri.scheme !== 'file') return;
      const monitor: Monitor = { repository, git: new GitRepository(repository.rootUri.fsPath, api.git.path, ui), tracker: new FindingTracker(), scanning: false, dirty: true, initial: true, disposed: false, force: false, subscription: { dispose() {} } };
      monitor.subscription = repository.state.onDidChange(() => {
        // Remember removals immediately, even if a restage happens before
        // the debounce timer fires and other files stay staged throughout.
        // Without this, unstage + restage within one debounce window would look
        // like "no change" and the restaged comment would not warn.
        const seen = monitor.tracker.snapshot?.findings;
        if (seen?.length) {
          const paths = new Set(repository.state.indexChanges.map(change =>
            relative(monitor.git.root, (change.renameUri ?? change.uri).fsPath).split(sep).join('/')));
          monitor.tracker.forget(seen.filter(f => !paths.has(f.path)));
        }
        schedule(monitor);
      });
      // Scan right away: changes may already be staged when the repository opens.
      monitors.set(key, monitor); void scan(monitor);
    }
    apiSubscriptions.push(api.onDidOpenRepository(add), api.onDidCloseRepository(remove));
    api.repositories.forEach(add);
  }
  function disconnect(): void {
    for (const monitor of [...monitors.values()]) remove(monitor.repository);
    apiSubscriptions.forEach(d => d.dispose()); apiSubscriptions = [];
  }
  context.subscriptions.push({ dispose: disconnect });
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(event => {
    // Do not reset acknowledgements here: changing e.g. debounceMs must not re-show ignored or
    // startup-baseline findings. Findings for new keywords get new keys and are notified anyway.
    if (!event.affectsConfiguration('stageguard')) return;
    if (event.affectsConfiguration('stageguard.language')) {
      // Applies from the next dialog or message; one that is already open keeps its language.
      ui = chooseMessages();
      for (const monitor of monitors.values()) monitor.git.ui = ui;
    }
    for (const monitor of monitors.values()) {
      // Forget the cached snapshot so the next scan applies the new settings.
      monitor.settingsKey = undefined;
      schedule(monitor);
    }
  }));
  context.subscriptions.push(vscode.commands.registerCommand('stageguard.settings', () => vscode.commands.executeCommand('workbench.action.openSettings', '@ext:' + context.extension.id)));
  context.subscriptions.push(vscode.commands.registerCommand('stageguard.inspect', () => {
    if (!monitors.size) { void vscode.window.showInformationMessage(ui.noRepo); return; }
    for (const monitor of monitors.values()) schedule(monitor, true);
  }));
  // Commands are registered above even without Git, so they never show "command not found".
  const extension = vscode.extensions.getExtension<GitExtension>('vscode.git');
  if (!extension) { output.appendLine(ui.noGit); return; }
  try {
    const git = await extension.activate();
    if (git.enabled) connect(git.getAPI(1));
    // The user can toggle `git.enabled` at runtime; follow it.
    context.subscriptions.push(git.onDidChangeEnablement(enabled => { disconnect(); if (enabled) connect(git.getAPI(1)); }));
  } catch (error) { report(error); }
}

// All resources are disposed through context.subscriptions.
export function deactivate(): void {}
