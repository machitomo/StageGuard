import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodePath, parseDiff } from '../src/diff';

test('parses added lines and ignores deletions, file headers, and EOF markers', () => {
  const files = parseDiff('diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -2,2 +2,3 @@\n-old\n+new\n+++ looks like a header\n keep\n\\ No newline at end of file\n@@ -9 +10 @@\n-old\n+// DEBUG\n');
  assert.deepEqual(files[0]?.added, [{ line: 2, text: 'new', hunk: 0 }, { line: 3, text: '++ looks like a header', hunk: 0 }, { line: 10, text: '// DEBUG', hunk: 1 }]);
  assert.equal(files[0]?.path, 'a.ts');
});

test('parses new files, deletions, renames, binary changes, and symlinks', () => {
  const files = parseDiff('diff --git a/new.go b/new.go\nnew file mode 100644\n--- /dev/null\n+++ b/new.go\n@@ -0,0 +1 @@\n+// DEBUG\ndiff --git a/old b/old\n--- a/old\n+++ /dev/null\n@@ -1 +0,0 @@\n-old\ndiff --git a/a.ts b/b.ts\nrename from a.ts\nrename to b.ts\n--- a/a.ts\n+++ b/b.ts\n@@ -1 +1 @@\n-old\n+// DEBUG\ndiff --git a/bin b/bin\nBinary files a/bin and b/bin differ\ndiff --git a/link b/link\nnew file mode 120000\n--- /dev/null\n+++ b/link\n@@ -0,0 +1 @@\n+target\n');
  assert.equal(files[0]?.newFileMode, '100644');
  assert.equal(files[1]?.path, '');
  assert.deepEqual([files[2]?.oldPath, files[2]?.path], ['a.ts', 'b.ts']);
  assert.equal(files[3]?.binary, true);
  assert.equal(files[4]?.symlink, true);
});

test('decodes Git quoted Unicode, tabs, quotes, and backslashes', () => {
  assert.equal(decodePath('"b/\\346\\227\\245\\346\\234\\254\\350\\252\\236\\t\\"x\\\\.ts"'), 'b/日本語\t"x\\.ts');
  const file = parseDiff('diff --git a/a b/a\n--- "a/日本語 file.ts"\n+++ "b/日本語 file.ts"\n@@ -0,0 +1 @@\n+// DEBUG\n')[0];
  assert.equal(file?.path, '日本語 file.ts');
});
