import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';

const root = resolve('.');
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const data = join(root, '.tools', 'host-profile');
const extensions = join(root, '.tools', 'host-extensions-' + manifest.publisher);
const workspace = join(root, '.test-workspaces', 'host');
const results = join(root, '.tools', 'host-results.json');
const executable = process.env.VSCODE_EXECUTABLE ?? (process.platform === 'win32' ? join(process.env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'Code.exe') : 'code');
await mkdir(join(data, 'User'), { recursive: true }); await mkdir(extensions, { recursive: true }); await mkdir(workspace, { recursive: true });
await writeFile(join(data, 'User', 'settings.json'), JSON.stringify({ 'security.workspace.trust.enabled': false, 'git.openRepositoryInParentFolders': 'never', 'update.mode': 'none', 'extensions.autoUpdate': false, 'telemetry.telemetryLevel': 'off', 'workbench.startupEditor': 'none' }));
await writeFile(results, JSON.stringify({ status: 'running' }));
const environment = { ...process.env, STAGEGUARD_TEST_ROOT: root };
delete environment.ELECTRON_RUN_AS_NODE;
const args = [workspace, '--user-data-dir=' + data, '--extensions-dir=' + extensions, '--extensionTestsPath=' + join(root, 'out', 'test', 'host', 'index.js'), '--skip-welcome', '--skip-release-notes', '--disable-workspace-trust', '--disable-updates', '--new-window'];
if (process.env.STAGEGUARD_TEST_INSTALLED === '1') {
  const installed = manifest.publisher + '.' + manifest.name + '-' + manifest.version;
  if (!existsSync(join(extensions, installed, 'package.json'))) throw new Error('Install ' + installed + ' in ' + extensions + ' first');
  args.push('--extensionDevelopmentPath=' + join(extensions, installed));
} else args.push('--extensionDevelopmentPath=' + root);
if (!existsSync(executable) && process.platform === 'win32') throw new Error('Set VSCODE_EXECUTABLE to Code.exe');
const child = spawn(executable, args, { env: environment, windowsHide: true, stdio: 'ignore' });
const timer = setTimeout(() => { child.kill(); }, 90000);
try {
  const exitCode = await new Promise((resolve, reject) => { child.on('exit', resolve); child.on('error', reject); });
  const result = JSON.parse(await readFile(results, 'utf8'));
  console.log(JSON.stringify(result, null, 2));
  if (exitCode !== 0 || result.status !== 'passed' || result.version !== manifest.version) process.exitCode = 1;
} finally { clearTimeout(timer); }
