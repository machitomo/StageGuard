// Static commands and settings use package.nls*.json. Keep the runtime messages
// type-checked and independent of the VS Code module so Git can run in Node tests.
const en = {
  open: 'Open Comment',
  ignore: 'Ignore',
  pick: 'StageGuard: Choose a match',
  diff: 'StageGuard (staged changes at detection)',
  warning: (count: number) => count === 1
    ? 'StageGuard found a comment to review before committing.'
    : `StageGuard found ${count} comments to review before committing.`,
  more: (count: number) => `${count} more. Select “Open Comment” to see all matches.`,
  changed: 'The Git index changed during the inspection. Checking again.',
  scanFailed: 'StageGuard could not inspect staged changes. Check the StageGuard output channel.',
  clean: 'StageGuard found no matching comments.',
  seeSkipped: 'Check the StageGuard output channel for skipped files.',
  noRepo: 'StageGuard: No repositories are open in the built-in Git extension.',
  noGit: 'The built-in Git extension (vscode.git) is unavailable.',
  skipped: 'Skipped',
  unsupported: 'unsupported language',
  large: 'file exceeds 2 MiB before or after the change',
  binary: 'binary file',
  diffEncoding: 'diff is not UTF-8',
  fileEncoding: 'file is not UTF-8',
  mismatch: 'could not match the staged diff',
  syntax: 'could not parse JavaScript or TypeScript',
  sizeError: 'Could not read the Git object size.'
};

const ja: typeof en = {
  open: '非推奨コメントを開く',
  ignore: '無視する',
  pick: 'StageGuard: 検出箇所',
  diff: 'StageGuard（検出時のステージ済み差分）',
  warning: count => `StageGuard: コミット非推奨のコメントが ${count} 件検出されました。`,
  more: count => `ほか ${count} 件（「非推奨コメントを開く」で全件を表示）`,
  changed: '検査中にステージ済みの内容が変わりました。再検査します。',
  scanFailed: 'StageGuard: 検査できませんでした。出力「StageGuard」を確認してください。',
  clean: 'StageGuard: コミット非推奨のコメントは検出されませんでした。',
  seeSkipped: '検査対象外のファイルは出力「StageGuard」で確認できます。',
  noRepo: 'StageGuard: 標準Git拡張で開いているGitリポジトリがありません。',
  noGit: '標準Git拡張（vscode.git）が見つかりません。',
  skipped: '検査対象外',
  unsupported: '対応外の言語',
  large: '変更前または変更後が 2 MiB を超えるファイル',
  binary: 'バイナリ',
  diffEncoding: 'UTF-8 以外の差分',
  fileEncoding: 'UTF-8 以外のファイル',
  mismatch: 'ステージ済みの差分を照合できませんでした',
  syntax: 'JavaScript / TypeScript を解析できませんでした',
  sizeError: 'Git オブジェクトのサイズを取得できませんでした。'
};

export function messagesFor(language: string): typeof en {
  return /^ja(?:-|$)/i.test(language) ? ja : en;
}
