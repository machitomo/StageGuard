// Reading the Git index by running the Git executable. StageGuard never writes it.
//
// Everything is read from the index (the staged state), never from the working
// tree, so a partially staged file is checked exactly as it will be committed.
// This module has no VS Code dependency and is tested against real repositories.
import { messagesFor } from './messages';
import { execFile } from 'node:child_process';
import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { commentsIn, matchingKeywords, supportsComments, UnsupportedSyntax } from './comments';
import { parseDiff, stagedChanges, StagedChange } from './diff';
import { ScanSettings, Snapshot } from './model';

/** Files larger than this on either side of the diff are skipped. */
const maxFileBytes = 2 * 1024 * 1024;
// Options shared by every staged diff. They override user configuration that
// would change the output format: external diff tools, textconv filters and color.
const cachedDiff = ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color', '--find-renames', '--ignore-submodules=all'];

/** The index changed after a snapshot was taken; the caller should inspect again. */
export class StaleSnapshot extends Error {}
export function digest(value: string): string { return createHash('sha256').update(value).digest('hex'); }

/** One repository, identified by its top-level directory. */
export class GitRepository {
  /** `ui` is replaced when the `stageguard.language` setting changes. */
  constructor(readonly root: string, private readonly executable = 'git', public ui = messagesFor('en')) {}

  /** Run Git and decode its output as UTF-8. Use `runBytes` when the encoding is unknown. */
  async run(args: string[], input?: string): Promise<string> {
    return (await this.runBytes(args, input)).toString('utf8');
  }

  // Run Git without a shell, so paths and arguments are never interpreted.
  // GIT_OPTIONAL_LOCKS=0 keeps read-only commands from taking the index lock,
  // which would make the user's own `git add` fail while a scan runs.
  // GIT_LITERAL_PATHSPECS=1 makes `*` or `:` in filenames match literally.
  private runBytes(args: string[], input?: string): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const child = execFile(this.executable, args, {
        cwd: this.root, encoding: 'buffer', maxBuffer: 20 * 1024 * 1024, timeout: 20000,
        windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_LITERAL_PATHSPECS: '1' }
      }, (error, stdout, stderr) => error ? reject(new Error(stderr.toString().trim() || error.message)) : resolve(stdout));
      child.stdin?.on('error', () => { /* execFile callback reports a failed Git command. */ });
      // Always close stdin, even without input, so Git never waits for it.
      child.stdin?.end(input);
    });
  }

  /**
   * A compact fingerprint of the whole index relative to HEAD: modes, object IDs,
   * status and paths of every staged change. It changes whenever staged content
   * changes, and it is cheap because no file content is read.
   */
  private indexState(): Promise<string> {
    return this.run([...cachedDiff, '--raw', '-z', '--no-abbrev', '--']);
  }

  /** Staged changes worth reading: supported file types, not empty, and not too large. */
  private async candidates(snapshot: Snapshot): Promise<StagedChange[]> {
    const changes = stagedChanges(snapshot.indexState).filter(change => {
      if (supportsComments(change.path)) return true;
      snapshot.skipped.push(change.path + ': ' + this.ui.unsupported);
      return false;
    });
    if (!changes.length) return [];
    // Bound both sides of every patch before requesting its text. A single
    // generated file must not exhaust the stdout limit for the whole index.
    // One `cat-file --batch-check` call returns every size, one line per ID in input order.
    const ids = [...new Set(changes.flatMap(c => c.oldBlob ? [c.oldBlob, c.newBlob] : [c.newBlob]))];
    const sizes = await this.run(['cat-file', '--batch-check=%(objectsize)'], ids.join('\n') + '\n');
    const rows = sizes.trimEnd().split('\n');
    const size = new Map(ids.map((id, i) => [id, Number(rows[i])]));
    return changes.filter(change => {
      // An empty staged file has no lines and therefore no comments.
      if (size.get(change.newBlob) === 0) return false;
      const largest = Math.max(size.get(change.newBlob)!, change.oldBlob ? size.get(change.oldBlob)! : 0);
      // A missing object prints "missing" instead of a number.
      if (!Number.isFinite(largest)) throw new Error(this.ui.sizeError);
      if (largest <= maxFileBytes) return true;
      snapshot.skipped.push(change.path + ': ' + this.ui.large);
      return false;
    });
  }

  /**
   * Read one file's staged diff and staged content.
   * Returns undefined, after recording the reason in `snapshot.skipped` when it is
   * worth reporting, if the file cannot or need not be checked.
   */
  private async readChange(change: StagedChange, snapshot: Snapshot) {
    const { path, oldPath, oldBlob, newBlob } = change;
    // Both paths of a rename must be in the pathspec, or Git reports a deletion and an addition.
    const paths = oldPath ? [oldPath, path] : [path];
    // Fixed algorithm, prefixes and zero context: hunk boundaries must not depend on user config,
    // because they are part of each finding's identity (see below).
    const bytes = await this.runBytes([...cachedDiff, '--full-index', '--unified=0', '--diff-algorithm=myers',
      '--src-prefix=a/', '--dst-prefix=b/', '--inter-hunk-context=0', '--', ...paths]);
    // The diff is parsed as text, so it must be valid UTF-8 as a whole.
    if (!isUtf8(bytes)) { snapshot.skipped.push(path + ': ' + this.ui.diffEncoding); return; }
    const files = parseDiff(bytes.toString('utf8'));
    // Match by object IDs, so the diff is known to describe the same index state.
    const file = files.find(f => f.newBlob === newBlob && f.oldBlob === oldBlob);
    if (file?.binary) { snapshot.skipped.push(path + ': ' + this.ui.binary); return; }
    if (!file || file.path !== path) {
      // assertCurrent below handles real index changes. Retrying on a
      // consistently unparseable path would prevent every other warning.
      snapshot.skipped.push(path + ': ' + this.ui.mismatch);
      return;
    }
    // Deletions only: nothing new can contain a comment.
    if (!file.added.length) return;
    // Read the exact staged object, not the working tree file.
    const blob = await this.runBytes(['cat-file', 'blob', newBlob]);
    if (blob.includes(0)) { snapshot.skipped.push(path + ': ' + this.ui.binary); return; }
    if (!isUtf8(blob)) { snapshot.skipped.push(path + ': ' + this.ui.fileEncoding); return; }
    return { file, source: blob.toString('utf8') };
  }

  /**
   * Inspect the index and return every staged comment line that matches a keyword.
   *
   * If `previous` describes the same index state, it is returned unchanged
   * (same object), so callers can tell that nothing needs to be re-reported.
   * `previous` must have been produced with the same settings.
   *
   * @throws StaleSnapshot if the index changed while files were being read.
   */
  async scan(settings: ScanSettings, previous?: Snapshot): Promise<Snapshot> {
    const indexState = await this.indexState();
    if (previous?.indexState === indexState) return previous;
    const snapshot: Snapshot = { indexState, hash: digest(indexState), files: [], contents: new Map(), findings: [], skipped: [] };
    const candidates = await this.candidates(snapshot);
    // Read files with up to 4 Git processes at a time. Each worker takes the next
    // unclaimed candidate; JavaScript's single thread makes `next++` safe.
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(4, candidates.length) }, async () => {
      for (;;) {
        const change = candidates[next++];
        if (!change) return;
        const input = await this.readChange(change, snapshot);
        if (!input) continue;
        const { file, source } = input;
        let comments;
        try { comments = commentsIn(source, file.path); }
        catch (error) {
          if (!(error instanceof UnsupportedSyntax)) throw error;
          snapshot.skipped.push(file.path + ': ' + this.ui.syntax); continue;
        }
        if (!comments) { snapshot.skipped.push(file.path + ': ' + this.ui.unsupported); continue; }
        // Several comments can share a line, e.g. `/* a */ x; // b`.
        const byLine = new Map<number, string[]>();
        for (const comment of comments) {
          if (!byLine.has(comment.line)) byLine.set(comment.line, []);
          byLine.get(comment.line)!.push(comment.text);
        }
        // Use HEAD coordinates: unrelated insertions move staged line numbers.
        // Count duplicates only within the same hunk so that adding an earlier
        // copy cannot transfer an acknowledgement to a different hunk.
        const occurrences = new Map<string, number>();
        for (const added of file.added) {
          // Only added lines are checked; comments on unchanged lines never warn.
          const parts = byLine.get(added.line);
          if (!parts) continue;
          const comment = parts.join(' ').trim();
          const keywords = matchingKeywords(comment, settings.keywords, settings.caseSensitive);
          if (!keywords.length) continue;
          // The key: path, the hunk's position in HEAD, the comment text and the matched
          // keywords (normalized when case-insensitive), plus a counter for identical
          // lines within the same hunk.
          const anchor = file.hunks[added.hunk]!.oldStart;
          const matched = [...new Set(keywords.map(k => settings.caseSensitive ? k : k.toLowerCase()))].sort();
          const identity = JSON.stringify([file.path, anchor, comment, matched]);
          const occurrence = occurrences.get(identity) ?? 0;
          occurrences.set(identity, occurrence + 1);
          snapshot.findings.push({ path: file.path, line: added.line, comment, keywords, key: digest(identity + occurrence) });
        }
        // Keep diff and content only for files with findings: they are needed to open them.
        if (occurrences.size) {
          snapshot.files.push(file);
          snapshot.contents.set(file.path, source);
        }
      }
    }));
    // Files were read one by one; make sure they all belong to the same index state.
    if (candidates.length) await this.assertCurrent(snapshot);
    // Workers finish in any order; sort for a stable dialog.
    snapshot.findings.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
    return snapshot;
  }

  /** @throws StaleSnapshot if the index no longer matches `snapshot`. */
  async assertCurrent(snapshot: Snapshot): Promise<void> {
    if (await this.indexState() !== snapshot.indexState) throw new StaleSnapshot(this.ui.changed);
  }
}
