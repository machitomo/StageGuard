// Minified to keep the VSIX small; dist/extension.js.map (not packaged) maps it back to src/.
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const result = await build({ entryPoints: ['./src/extension.ts'], bundle: true, platform: 'node', format: 'cjs', target: 'node20', external: ['vscode'], outfile: 'dist/extension.js', minify: true, sourcemap: true, metafile: true, tsconfig: './tsconfig.json' });
const packages = new Set(Object.keys(result.metafile.inputs).filter(path => path.startsWith('node_modules/')).map(path => {
  const parts = path.split('/'); return parts[1].startsWith('@') ? parts.slice(0, 3).join('/') : parts.slice(0, 2).join('/');
}));
const notices = ['# Third-party notices\n\nStageGuard bundles the following components. Their licenses apply to those components.\n'];
for (const path of [...packages].sort()) {
  const pkg = JSON.parse(await readFile(join(path, 'package.json'), 'utf8'));
  const license = await readFile(join(path, 'LICENSE'), 'utf8');
  notices.push(`## ${pkg.name} ${pkg.version}\n\n${license.trim()}\n`);
}
await writeFile('THIRD_PARTY_NOTICES.md', notices.join('\n'));
