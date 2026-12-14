// Data shared by the Git reader, the comment scanner and the UI layer.
// Line numbers are 1-based, as Git prints them in hunk headers.

/** One `+` line of a staged diff. */
export interface AddedLine {
  /** Line number in the staged (index) version of the file. */
  line: number;
  /** Line text without the leading `+` and without a trailing CR. */
  text: string;
  /** Index into `DiffFile.hunks` of the hunk this line belongs to. */
  hunk: number;
}

/**
 * A hunk header `@@ -oldStart,oldCount +newStart,newCount @@`.
 * StageGuard requests `--unified=0`, so a hunk holds only changed lines and
 * either count can be 0 (pure insertion or pure deletion).
 */
export interface Hunk {
  oldStart: number; oldCount: number; newStart: number; newCount: number;
}

/** Parsed `git diff --cached` output for one file. */
export interface DiffFile {
  /** Path before the change; differs from `path` for renames, undefined for new files. */
  oldPath: string | undefined;
  /** Full object ID in HEAD; undefined for a newly added file. */
  oldBlob?: string;
  /** Full object ID in the index. */
  newBlob?: string;
  /** Repository-relative path with `/` separators, as staged. */
  path: string;
  /** File mode of a new file (e.g. `100644`), needed to unstage it as a deletion patch. */
  newFileMode?: string;
  hunks: Hunk[];
  added: AddedLine[];
  binary: boolean;
  symlink: boolean;
}

/** A staged comment line that contains at least one configured keyword. */
export interface Finding {
  path: string;
  /** Staged line number, used for display and for the diff selection. */
  line: number;
  /** All comment text on that line, joined and trimmed. */
  comment: string;
  /** The configured keywords that matched, in their configured spelling. */
  keywords: string[];
  /** Hunk index in the file's `DiffFile.hunks`; "Unstage" works per hunk. */
  hunk: number;
  /**
   * Stable identity used for "already warned/ignored" bookkeeping. It is built
   * from HEAD-side coordinates so that unrelated insertions above the comment
   * do not produce a new key (see GitRepository.scan).
   */
  key: string;
}

export interface ScanSettings { keywords: string[]; caseSensitive: boolean }

/** The result of one inspection of the index, immutable once returned. */
export interface Snapshot {
  /** SHA-256 of `indexState`; used to make diff-view URIs unique per snapshot. */
  hash: string;
  /**
   * Raw `git diff --cached --raw -z` output. Comparing it with a fresh read tells
   * whether the index changed, without re-reading any file content.
   */
  indexState: string;
  /** Only files that produced at least one finding. */
  files: DiffFile[];
  /** Staged file text by path, for the same files as `files`. */
  contents: Map<string, string>;
  /** Sorted by path, then by line. */
  findings: Finding[];
  /** Human-readable "path: reason" entries written to the output channel. */
  skipped: string[];
}
