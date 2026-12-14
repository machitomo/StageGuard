// Parsing Git's diff output, and building the patches used for "Unstage".
// Pure functions only: no Git process is run here, which keeps them unit-testable.
import { messagesFor } from './messages';
import { DiffFile, Finding, Hunk, Snapshot } from './model';

/** One staged text file worth inspecting, from `git diff --cached --raw -z`. */
export interface StagedChange {
  /** Path in the index. */
  path: string;
  /** Original path when the change is a rename or copy. */
  oldPath?: string;
  /** Object ID in HEAD; undefined for an added file. */
  oldBlob?: string;
  /** Object ID in the index. */
  newBlob: string;
}

/**
 * --raw -z keeps paths separate from the object IDs even for tabs and newlines.
 *
 * Each record is `:oldMode newMode oldId newId status` followed by NUL-separated
 * paths: one path normally, two (source, destination) for renames and copies.
 * The list ends with a NUL, so the last field is always empty.
 */
export function stagedChanges(raw: string): StagedChange[] {
  const fields = raw.split('\0');
  const changes: StagedChange[] = [];
  for (let i = 0; i < fields.length - 1;) {
    // The first token is the old mode with a leading colon; only the new mode matters.
    const [, mode, old, next, status] = fields[i++]!.split(' ');
    const first = fields[i++]!;
    const renamed = status!.startsWith('R') || status!.startsWith('C');
    const path = renamed ? fields[i++]! : first;
    // Ignore deletions, conflicts, submodules, symlinks and pure renames.
    // Regular files have mode 100644 or 100755; symlinks are 120000 and submodules 160000.
    if (!mode?.startsWith('100') || old === next || !/^[AMRC]/.test(status!)) continue;
    changes.push({ path, oldPath: renamed ? first : undefined,
      oldBlob: status === 'A' ? undefined : old, newBlob: next! });
  }
  return changes;
}

/**
 * Git C-quotes unusual filenames; octal escapes encode UTF-8 bytes.
 * Example: "a\tb\303\251.ts" decodes to `a<TAB>bé.ts`. Unquoted values are returned unchanged.
 */
export function decodePath(value: string): string {
  if (!value.startsWith('"')) return value;
  // Collect raw bytes first: one character may be split across several octal escapes.
  const bytes: number[] = [];
  const escapes: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '\\': 92, '"': 34 };
  for (let i = 1; i < value.length - 1; i++) {
    const char = value[i]!;
    if (char !== '\\') {
      // A literal (unescaped) character, possibly outside the BMP (surrogate pair).
      const point = value.codePointAt(i)!;
      bytes.push(...Buffer.from(String.fromCodePoint(point)));
      if (point > 0xffff) i++;
    } else {
      const next = value[++i]!;
      if (/[0-7]/.test(next)) {
        const octal = value.slice(i).match(/^[0-7]{1,3}/)![0];
        bytes.push(parseInt(octal, 8)); i += octal.length - 1;
      } else bytes.push(escapes[next] ?? next.charCodeAt(0));
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

/** Extract the path from a `--- a/...` or `+++ b/...` header; undefined for /dev/null. */
function headerPath(value: string): string | undefined {
  // Git appends a tab separator to unquoted paths containing spaces.
  const filename = value.startsWith('"') ? value.match(/^"(?:\\.|[^"\\])*"/)?.[0] ?? value : value.split('\t')[0]!;
  const decoded = decodePath(filename);
  // Drop the a/ or b/ prefix; StageGuard always passes --src-prefix=a/ --dst-prefix=b/.
  return decoded === '/dev/null' ? undefined : decoded.slice(2);
}

/**
 * Parse unified diff text into files, hunks and added lines.
 *
 * Expects the options StageGuard passes: `--full-index` (complete object IDs on
 * `index` lines) and `--unified=0` (no context lines). Deleted lines are not
 * recorded, because a deleted comment can never need a warning.
 */
export function parseDiff(diff: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | undefined;
  let hunk: Hunk | undefined;
  // Staged line number of the next `+` or context line in the current hunk.
  let newLine = 0;
  const lines = diff.split('\n');
  if (lines.at(-1) === '') lines.pop();
  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      file = { path: '', oldPath: undefined, hunks: [], added: [], binary: false, symlink: false };
      files.push(file); hunk = undefined; continue;
    }
    if (!file) continue;
    // A count omitted from the header means 1.
    const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (match) {
      hunk = { oldStart: +match[1]!, oldCount: +(match[2] ?? 1), newStart: +match[3]!, newCount: +(match[4] ?? 1) };
      file.hunks.push(hunk); newLine = hunk.newStart; continue;
    }
    if (hunk) {
      // Inside a hunk every line is content, so a `+++ ` here is an added line, not a header.
      // `-` lines and `\ No newline at end of file` do not advance the staged line number.
      if (line.startsWith('+')) file.added.push({ line: newLine++, text: line.slice(1).replace(/\r$/, ''), hunk: file.hunks.length - 1 });
      else if (line.startsWith(' ')) newLine++;
      continue;
    }
    // Extended header lines between `diff --git` and the first hunk.
    if (line.startsWith('--- ')) file.oldPath = headerPath(line.slice(4));
    if (line.startsWith('+++ ')) file.path = headerPath(line.slice(4)) ?? '';
    if (line.startsWith('new file mode ')) file.newFileMode = line.slice(14);
    const index = /^index ([0-9a-f]+)\.\.([0-9a-f]+)/.exec(line);
    if (index) {
      // An all-zero ID means "no object", i.e. the file did not exist in HEAD.
      if (!/^0+$/.test(index[1]!)) file.oldBlob = index[1];
      file.newBlob = index[2];
    }
    if (/^(?:(?:new file mode|old mode|new mode) |index .* )120000$/.test(line)) file.symlink = true;
    if (line.startsWith('Binary files ') || line === 'GIT binary patch') file.binary = true;
  }
  return files;
}

/** Quote a path for a patch header so spaces, quotes and control characters survive `git apply`. */
function quotePath(value: string): string {
  return '"' + value.replace(/[\\"\t\n\r]/g, c => ({ '\\': '\\\\', '"': '\\"', '\t': '\\t', '\n': '\\n', '\r': '\\r' })[c]!) + '"';
}

/**
 * Group once for both the confirmation dialog and the actual index update.
 * Returns, per file, the distinct hunks that contain at least one of `findings`,
 * in file order, so the ranges the user confirms are exactly the ones unstaged.
 */
export function selectedChanges(snapshot: Snapshot, findings: Finding[]) {
  const selected = new Map<string, Set<number>>();
  for (const finding of findings) {
    if (!selected.has(finding.path)) selected.set(finding.path, new Set());
    selected.get(finding.path)!.add(finding.hunk);
  }
  const changes = [];
  for (const file of snapshot.files) {
    const indices = selected.get(file.path);
    if (!indices) continue;
    const hunks = [...indices].sort((x, y) => x - y).map(index => file.hunks[index]!);
    changes.push({ file, hunks });
  }
  return changes;
}

// Each side has its own line coordinates. Slice the original lines out of
// HEAD and everything else out of the staged blob, preserving exact endings.
/**
 * Build file content in which the given hunks are reverted to HEAD and every
 * other staged change is kept.
 *
 * Lines are split after each `\n`, so CRLF endings and a missing final newline
 * are reproduced byte for byte. `hunks` must be sorted. Only hunks with at least
 * one added line reach this function, so `newStart` is always a real line.
 *
 * @throws Error(errorMessage) if a hunk does not fit the given contents.
 */
export function restoreHunks(staged: string, original: string, hunks: Hunk[], errorMessage = messagesFor('en').invalidHunk): string {
  const current = staged.split(/(?<=\n)/);
  const previous = original.split(/(?<=\n)/);
  const result: string[] = [];
  // Index into `current` of the first staged line not yet copied.
  let cursor = 0;
  for (const hunk of hunks) {
    const start = hunk.newStart - 1;
    if (start < cursor || start + hunk.newCount > current.length ||
        hunk.oldStart - 1 + hunk.oldCount > previous.length) {
      throw new Error(errorMessage);
    }
    // Keep the staged lines before this hunk, then put HEAD's lines back in its place.
    result.push(current.slice(cursor, start).join(''));
    if (hunk.oldCount) {
      result.push(previous.slice(hunk.oldStart - 1, hunk.oldStart - 1 + hunk.oldCount).join(''));
    }
    cursor = start + hunk.newCount;
  }
  result.push(current.slice(cursor).join(''));
  return result.join('');
}

// Both blobs already exist in Git. A binary diff with full IDs makes git
// apply verify the exact preimage, without text matching or offset guessing.
/**
 * Build a patch that changes `file` in the index from its staged blob to `target`.
 * With `target` undefined, the patch removes a newly added file from the index.
 * `git apply --cached` refuses the patch if the staged blob is no longer `newBlob`,
 * so a concurrent change to the index can never be overwritten.
 */
export function indexPatch(file: DiffFile, target: string | undefined, errorMessage = messagesFor('en').invalidBlob): string {
  const a = quotePath('a/' + file.path), b = quotePath('b/' + file.path);
  const from = file.newBlob;
  if (!from || (!target && !file.newFileMode)) throw new Error(errorMessage);
  const lines = ['diff --git ' + a + ' ' + b];
  if (!target) lines.push('deleted file mode ' + file.newFileMode);
  lines.push('index ' + from + '..' + (target ?? '0'.repeat(from.length)));
  lines.push('Binary files ' + a + ' and ' + (target ? b : '/dev/null') + ' differ');
  return lines.join('\n') + '\n';
}
