import * as vscode from 'vscode';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { GitRepository } from '../../src/git';

export async function run(): Promise<void> {
  const project = process.env.STAGEGUARD_TEST_ROOT!;
  const results = join(project, '.tools', 'host-results.json');
  const checks: string[] = [];
  try {
    const root = vscode.workspace.workspaceFolders![0]!.uri;
    const git = new GitRepository(root.fsPath);
    await git.run(['init', '--quiet']);
    await git.run(['config', 'user.email', 'test@stageguard.local']); await git.run(['config', 'user.name', 'StageGuard Test']);
    await git.run(['config', 'core.autocrlf', 'false']);
    await writeFile(join(root.fsPath, 'safe.ts'), 'export const value = 1;\n');
    await git.run(['add', '.']); await git.run(['commit', '--quiet', '--allow-empty', '-m', 'Host fixture']);
    const config = vscode.workspace.getConfiguration('stageguard');
    assert.equal(config.inspect('inspectOnStartup')?.defaultValue, true);
    await config.update('keywords', [], vscode.ConfigurationTarget.Workspace);
    const extension = vscode.extensions.getExtension('machitomo.stageguard');
    assert.ok(extension, 'StageGuard is registered'); await extension.activate(); assert.ok(extension.isActive);
    checks.push('StageGuard activates in the real Extension Host');
    const titles = extension.packageJSON.contributes.commands.map((command: { title: string }) => command.title);
    assert.ok(titles.includes(vscode.env.language.startsWith('ja') ? 'StageGuard: 設定を開く' : 'StageGuard: Open Settings'));
    checks.push('Startup checks default to on and command titles match the display language');
    const commands = await vscode.commands.getCommands(true);
    assert.ok(commands.includes('stageguard.inspect')); assert.ok(commands.includes('stageguard.settings'));
    checks.push('Commands are registered');
    const gitExtension = await vscode.extensions.getExtension('vscode.git')!.activate();
    const api = gitExtension.getAPI(1); assert.equal(typeof api.git.path, 'string');
    const repository = await api.openRepository(root); assert.ok(repository);
    let events = 0; const subscription = repository.state.onDidChange(() => events++);
    try {
      await writeFile(join(root.fsPath, 'safe.ts'), 'export const value = 2;\n');
      await repository.add([join(root.fsPath, 'safe.ts')]); await repository.status();
      assert.ok(events > 0); assert.equal(repository.state.indexChanges.length, 1);
      checks.push('Built-in Git API v1 stages and emits repository state changes');
      await vscode.commands.executeCommand('stageguard.inspect');
      await new Promise(resolve => setTimeout(resolve, 750));
      checks.push('Manual staged inspection executes without activation errors');
      await repository.revert([join(root.fsPath, 'safe.ts')]); await repository.status();
      assert.equal(repository.state.indexChanges.length, 0);
      checks.push('Unstaging refreshes the Git state');
    } finally { subscription.dispose(); }
    await writeFile(results, JSON.stringify({ status: 'passed', vscode: vscode.version, version: extension.packageJSON.version, extensionPath: extension.extensionPath, checks }, null, 2));
  } catch (error) {
    await writeFile(results, JSON.stringify({ status: 'failed', checks, error: error instanceof Error ? error.stack : String(error) }, null, 2));
    throw error;
  }
}
