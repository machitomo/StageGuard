import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, mkdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { GitRepository, StaleSnapshot } from '../src/git';
const settings = { keywords: ['NOCOMMIT', 'DEBUG'], caseSensitive: false };

async function fixture(run: (git: GitRepository, path: string) => Promise<void>): Promise<void> {
  const base = resolve('.test-workspaces'); await mkdir(base, { recursive: true });
  const path = await mkdtemp(join(base, 'git-')); const git = new GitRepository(path);
  try {
    await git.run(['init', '--quiet']); await git.run(['config', 'user.email', 'test@stageguard.local']);
    await git.run(['config', 'user.name', 'StageGuard Test']); await git.run(['config', 'core.autocrlf', 'false']);
    await run(git, path);
  } finally { await rm(path, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }); }
}

test('six new languages are checked together from the staged index', () => fixture(async (git, root) => {
  const paths = ['a.c', 'b.cpp', 'c.cs', 'd.java', 'e.php', 'f.rb'];
  for (const path of paths) {
    const source = path.endsWith('php') ? '<?php echo "// DEBUG";\n# NOCOMMIT'
      : path.endsWith('rb') ? 'puts "# DEBUG"\n# NOCOMMIT' : '"// DEBUG";\n// NOCOMMIT';
    await writeFile(join(root, path), source);
  }
  await git.run(['add', '.']);
  await writeFile(join(root, 'a.c'), '// working copy');
  const snapshot = await git.scan(settings);
  assert.deepEqual(snapshot.findings.map(f => [f.path, f.line, f.keywords]), paths.map(p => [p, 2, ['NOCOMMIT']]));
  assert.deepEqual(snapshot.skipped, []);
  await git.unstage(snapshot, snapshot.findings);
  assert.equal(await git.run(['ls-files']), '');
  assert.equal(await readFile(join(root, 'a.c'), 'utf8'), '// working copy');
}));

test('unborn repository, new file, ignore literals, and preserve worktree on unstage', () => fixture(async (git, root) => {
  const source = 'package main\nvar text = "// DEBUG"\n// NOCOMMIT: remove\n';
  await writeFile(join(root, 'main.go'), source); await git.run(['add', '--', 'main.go']);
  const snapshot = await git.scan(settings);
  assert.deepEqual(snapshot.findings.map(f => [f.path, f.line]), [['main.go', 3]]);
  await git.unstage(snapshot, snapshot.findings);
  assert.equal(await git.run(['diff', '--cached']), ''); assert.equal(await readFile(join(root, 'main.go'), 'utf8'), source);
}));

test('unstages the flagged hunk while preserving other staged hunks and unstaged edits', () => fixture(async (git, root) => {
  const original = Array.from({ length: 12 }, (_, i) => `const v${i} = ${i};`);
  await writeFile(join(root, 'a.ts'), original.join('\n') + '\n'); await git.run(['add', '.']); await git.run(['commit', '--quiet', '-m', 'initial']);
  const staged = [...original]; staged[1] += ' // NOCOMMIT'; staged[10] = 'const v10 = 100;';
  await writeFile(join(root, 'a.ts'), staged.join('\n') + '\n'); await git.run(['add', '.']);
  const working = [...staged]; working[5] = 'const v5 = 500;'; await writeFile(join(root, 'a.ts'), working.join('\n') + '\n');
  const snapshot = await git.scan(settings); assert.equal(snapshot.findings.length, 1);
  await git.unstage(snapshot, snapshot.findings);
  const expected = [...original]; expected[10] = staged[10]!;
  assert.equal(await git.run(['show', ':a.ts']), expected.join('\n') + '\n');
  assert.equal(await readFile(join(root, 'a.ts'), 'utf8'), working.join('\n') + '\n');
}));

test('unchanged and deleted comments do not trigger; changed block-comment lines do', () => fixture(async (git, root) => {
  await writeFile(join(root, 'a.go'), 'package main\n// DEBUG: old\n/* existing\nold text\n*/\n');
  await git.run(['add', '.']); await git.run(['commit', '--quiet', '-m', 'initial']);
  await writeFile(join(root, 'a.go'), 'package main\n/* existing\nNOCOMMIT: new\n*/\n'); await git.run(['add', '.']);
  assert.deepEqual((await git.scan(settings)).findings.map(f => [f.line, f.comment]), [[3, 'NOCOMMIT: new']]);
}));

test('partially staged changes are read from the index, not the worktree', () => fixture(async (git, root) => {
  await writeFile(join(root, 'a.py'), 'x = 1 # NOCOMMIT\n'); await git.run(['add', '.']);
  await writeFile(join(root, 'a.py'), 'x = 1\n');
  const snapshot = await git.scan(settings);
  assert.equal(snapshot.findings.length, 1); assert.equal(snapshot.contents.get('a.py'), 'x = 1 # NOCOMMIT\n');
}));

test('pure renames do not warn; edited renames can unstage only the content hunk', () => fixture(async (git, root) => {
  const source = '// DEBUG: existing\n' + Array.from({ length: 20 }, (_, i) => `const v${i} = ${i};\n`).join('');
  await writeFile(join(root, 'old.ts'), source); await git.run(['add', '.']); await git.run(['commit', '--quiet', '-m', 'initial']);
  await git.run(['mv', 'old.ts', 'new.ts']); assert.equal((await git.scan(settings)).findings.length, 0);
  await writeFile(join(root, 'new.ts'), source + '// NOCOMMIT: added\n'); await git.run(['add', '.']);
  const snapshot = await git.scan(settings); assert.equal(snapshot.findings.length, 1);
  await git.unstage(snapshot, snapshot.findings);
  assert.equal(await git.run(['show', ':new.ts']), source); assert.match(await git.run(['diff', '--cached', '--find-renames']), /rename to new.ts/);
}));

test('stale snapshots cannot modify the index', () => fixture(async (git, root) => {
  await writeFile(join(root, 'a.ts'), '// DEBUG\n'); await git.run(['add', '.']); const snapshot = await git.scan(settings);
  await writeFile(join(root, 'a.ts'), '// NOCOMMIT changed\n'); await git.run(['add', '.']); const before = await git.run(['write-tree']);
  await assert.rejects(git.unstage(snapshot, snapshot.findings), StaleSnapshot);
  assert.equal(await git.run(['write-tree']), before);
}));

test('unstaging never replaces an identical unchanged line shifted by another staged hunk', () => fixture(async (git, root) => {
  const original = 'package main\n// DEBUG\n// keep\n// anchor\n// old\n// end\n';
  await writeFile(join(root, 'a.go'), original);
  await git.run(['add', '.']); await git.run(['commit', '--quiet', '-m', 'initial']);
  const prefix = '// license\n// title\n// version\n';
  const staged = prefix + original.replace('// old', '// DEBUG');
  await writeFile(join(root, 'a.go'), staged); await git.run(['add', '.']);
  const snapshot = await git.scan(settings);
  assert.deepEqual(snapshot.findings.map(f => f.line), [8]);
  await git.unstage(snapshot, snapshot.findings);
  assert.equal(await git.run(['show', ':a.go']), prefix + original);
  assert.equal(await readFile(join(root, 'a.go'), 'utf8'), staged);
}));

test('unstaging never replaces non-UTF-8 bytes from the original blob with U+FFFD', () => fixture(async (git, root) => {
  const original = Buffer.from([0x23, 0x20, 0xe9, 0x0a]);
  await writeFile(join(root, 'a.py'), original);
  await git.run(['add', '.']); await git.run(['commit', '--quiet', '-m', 'initial']);
  await writeFile(join(root, 'a.py'), '# DEBUG\n'); await git.run(['add', '.']);
  const before = await git.run(['rev-parse', ':a.py']);
  const snapshot = await git.scan(settings);
  assert.deepEqual(snapshot.findings, []);
  assert.match(snapshot.skipped.join('\n'), /UTF-8/);
  assert.equal(await git.run(['rev-parse', ':a.py']), before);
}));

test('an oversized file cannot prevent a warning for another staged file', () => fixture(async (git, root) => {
  await writeFile(join(root, 'large.js'), Buffer.alloc(21 * 1024 * 1024, 97));
  await writeFile(join(root, 'small.ts'), '// NOCOMMIT\n');
  await git.run(['add', '.']);
  const snapshot = await git.scan(settings);
  assert.deepEqual(snapshot.findings.map(f => f.path), ['small.ts']);
  assert.match(snapshot.skipped.join('\n'), /large\.js/);
}));

test('one action restores multiple hunks across files without changing CRLF or missing final newlines', () => fixture(async (git, root) => {
  const source = '# old\r\none = 1\r\ntwo = 2\r\nthree = 3\r\n# end';
  await writeFile(join(root, 'main.py'), source);
  await git.run(['add', '.']); await git.run(['commit', '--quiet', '-m', 'initial']);
  const kept = source.replace('two = 2', 'two = 20\r\nother = 10');
  await writeFile(join(root, 'main.py'), kept.replace('old', 'DEBUG').replace('end', 'NOCOMMIT'));
  await writeFile(join(root, 'new.go'), '// DEBUG\n');
  await git.run(['add', '.']);
  const snapshot = await git.scan(settings);
  assert.equal(snapshot.findings.length, 3);
  await git.unstage(snapshot, snapshot.findings);
  assert.equal(await git.run(['show', ':main.py']), kept);
  assert.equal(await git.run(['ls-files', 'new.go']), '');
}));

test('a concurrent edit after the last check invalidates the whole patch', () => fixture(async (git, root) => {
  const original = 'package main\n// old\n// end\n';
  await writeFile(join(root, 'main.go'), original);
  await git.run(['add', '.']); await git.run(['commit', '--quiet', '-m', 'initial']);
  const staged = original.replace('old', 'DEBUG');
  await writeFile(join(root, 'main.go'), staged);
  await git.run(['add', '.']);
  const snapshot = await git.scan(settings);
  const current = git.assertCurrent.bind(git);
  const concurrent = staged + '// extra\n';
  let checks = 0;
  git.assertCurrent = async captured => {
    await current(captured);
    if (++checks === 2) {
      await writeFile(join(root, 'main.go'), concurrent);
      await git.run(['add', '.']);
    }
  };
  await assert.rejects(git.unstage(snapshot, snapshot.findings), StaleSnapshot);
  assert.equal(await git.run(['show', ':main.go']), concurrent);
}));

test('supports Unicode and space filenames, CRLF, and no trailing newline', () => fixture(async (git, root) => {
  await writeFile(join(root, '日本語 file.ts'), 'const x=1;\r\n// NOCOMMIT'); await git.run(['add', '.']);
  const snapshot = await git.scan(settings);
  assert.deepEqual(snapshot.findings.map(f => [f.path, f.line]), [['日本語 file.ts', 2]]);
  await git.unstage(snapshot, snapshot.findings); assert.equal(await git.run(['diff', '--cached']), '');
}));

test('deletions, binary files, and unsupported extensions are safe', () => fixture(async (git, root) => {
  await writeFile(join(root, 'a.ts'), '// DEBUG\n'); await git.run(['add', '.']); await git.run(['commit', '--quiet', '-m', 'initial']);
  await git.run(['rm', 'a.ts']); await writeFile(join(root, 'binary.ts'), Buffer.from([0, 1, 2, 3]));
  await writeFile(join(root, 'README.md'), '# Example\n// DEBUG unsupported markdown\n'); await git.run(['add', '.']);
  const snapshot = await git.scan(settings); assert.equal(snapshot.findings.length, 0);
  assert.deepEqual(snapshot.skipped.sort(), ['README.md: unsupported language', 'binary.ts: binary file']);
}));

test('empty index is valid before and after the first commit', () => fixture(async git => {
  assert.equal((await git.scan(settings)).findings.length, 0);
  await git.run(['commit', '--quiet', '--allow-empty', '-m', 'empty']);
  assert.equal((await git.scan(settings)).findings.length, 0);
}));

test('adding an empty file does not cause endless stale snapshots or hide other findings', () => fixture(async (git, root) => {
  await writeFile(join(root, 'empty.ts'), '');
  await writeFile(join(root, 'second.go'), '// DEBUG\n');
  await git.run(['add', '.']);
  const snapshot = await git.scan(settings);
  assert.deepEqual(snapshot.findings.map(f => f.path), ['second.go']);
  assert.deepEqual(snapshot.skipped, []);
}));

test('a duplicate inserted above an ignored hunk is identified and undone at the new location', () => fixture(async (git, root) => {
  const original = 'package main\n// one\n// two\n// three\n';
  await writeFile(join(root, 'main.go'), original);
  await git.run(['add', '.']); await git.run(['commit', '--quiet', '-m', 'initial']);
  const ignored = original + '// DEBUG\n';
  await writeFile(join(root, 'main.go'), ignored); await git.run(['add', '.']);
  const first = await git.scan(settings);
  await writeFile(join(root, 'main.go'), '// DEBUG\n' + ignored); await git.run(['add', '.']);
  const next = await git.scan(settings);
  const pending = next.findings.filter(f => f.key !== first.findings[0]!.key);
  assert.deepEqual(pending.map(f => f.line), [1]);
  await git.unstage(next, pending);
  assert.equal(await git.run(['show', ':main.go']), ignored);
}));

test('invalid JavaScript is reported as skipped instead of matching string contents', () => fixture(async (git, root) => {
  await writeFile(join(root, 'a.ts'), 'const x = "// NOCOMMIT\n'); await git.run(['add', '.']);
  const snapshot = await git.scan(settings); assert.equal(snapshot.findings.length, 0); assert.equal(snapshot.skipped.length, 1);
}));

test('finding keys stay stable when unrelated lines shift the comment; duplicates stay distinct', () => fixture(async (git, root) => {
  await writeFile(join(root, 'a.ts'), 'const a = 1;\n'); await git.run(['add', '.']); await git.run(['commit', '--quiet', '-m', 'initial']);
  await writeFile(join(root, 'a.ts'), 'const a = 1;\n// DEBUG\n'); await git.run(['add', '.']);
  const before = await git.scan(settings);
  await writeFile(join(root, 'a.ts'), 'const z = 0;\nconst a = 1;\n// DEBUG\n// DEBUG\n'); await git.run(['add', '.']);
  const after = await git.scan(settings);
  assert.deepEqual(after.findings.map(f => f.line), [3, 4]);
  assert.equal(after.findings[0]!.key, before.findings[0]!.key);
  assert.notEqual(after.findings[1]!.key, after.findings[0]!.key);
}));
