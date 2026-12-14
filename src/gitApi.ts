// Minimal structural subset of vscode.git API v1.
// https://github.com/microsoft/vscode/blob/main/extensions/git/src/api/git.d.ts
//
// Only the members StageGuard uses are declared, so the extension does not
// depend on a copy of the full git.d.ts. The built-in Git extension is used to
// discover repositories and to hear about status changes; all index reads and
// writes go through the Git executable directly (see git.ts).
import type { Uri, Event } from 'vscode';

export interface Repository {
  readonly rootUri: Uri;
  readonly state: {
    /**
     * Staged changes as last seen by the Git extension. For a rename, `uri` is
     * the original path and `renameUri` the new one.
     */
    readonly indexChanges: readonly { readonly uri: Uri; readonly renameUri?: Uri }[];
    /** Fires on any repository state change, not only staging. */
    readonly onDidChange: Event<void>;
  };
  /** Ask the Git extension to refresh its state, e.g. after StageGuard unstaged changes. */
  status(): Promise<void>;
}

export interface GitAPI {
  /** The Git executable the user configured for VS Code; StageGuard runs the same one. */
  readonly git: { readonly path: string };
  readonly repositories: Repository[];
  readonly onDidOpenRepository: Event<Repository>;
  readonly onDidCloseRepository: Event<Repository>;
}

/** The exports of the `vscode.git` extension. */
export interface GitExtension {
  /** False when the user turned off `git.enabled`; the API is unavailable then. */
  readonly enabled: boolean;
  readonly onDidChangeEnablement: Event<boolean>;
  getAPI(version: 1): GitAPI;
}
