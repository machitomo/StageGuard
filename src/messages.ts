// Static commands and settings use package.nls*.json. Keep the runtime messages
// type-checked and independent of the VS Code module so Git can run in Node tests.
const en = {
  open: 'Unstage and Open',
  unstage: 'Unstage',
  ignore: 'Ignore',
  confirm: 'Unstage Listed Changes',
  pick: 'StageGuard: Choose a match',
  diff: 'StageGuard (staged changes at detection)',
  warning: (count: number) => count === 1
    ? 'StageGuard found a comment to review before committing.'
    : `StageGuard found ${count} comments to review before committing.`,
  more: (count: number) => `${count} more. Select “Unstage and Open” to see all matches.`,
  question: (count: number) => count === 1 ? 'Unstage this change?' : `Unstage these ${count} changes?`,
  detail: 'This unstages all additions and deletions in each listed hunk. New files are unstaged in full.\nOther hunks and your working files will stay intact.',
  changed: 'StageGuard canceled the operation because the Git index changed. Checking again.',
  unstageFailed: 'StageGuard could not unstage the changes. Check the StageGuard output channel.',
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
  sizeError: 'Could not read the Git object size.',
  newFile: 'A new file can only be unstaged in full.',
  invalidHunk: 'The hunk no longer matches the captured content. Inspect again.',
  invalidBlob: 'Could not verify the staged content.'
};

const ja: typeof en = {
  open: '解除して開く',
  unstage: 'ステージングを解除',
  ignore: '無視する',
  confirm: '一覧の変更ブロックを解除',
  pick: 'StageGuard: 検出箇所',
  diff: 'StageGuard（検出時のステージ済み差分）',
  warning: count => `StageGuard: コミット非推奨のコメントが ${count} 件検出されました。`,
  more: count => `ほか ${count} 件（「解除して開く」で全件を表示）`,
  question: count => `StageGuard: ${count} 個の変更ブロックのステージングを解除しますか？`,
  detail: '検出コメントと同じ変更ブロック（ハンク）内の追加・削除も解除します。新規ファイルはファイル全体が対象です。\n別の変更ブロックと作業中のファイルは保持されます。',
  changed: 'StageGuard: ステージ済みの内容が変わったため解除を中止しました。再検査します。',
  unstageFailed: 'StageGuard: ステージングを解除できませんでした。出力「StageGuard」を確認してください。',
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
  sizeError: 'Git オブジェクトのサイズを取得できませんでした。',
  newFile: '新規ファイルの一部だけを解除できません。',
  invalidHunk: '変更ブロックと検出時の内容が一致しません。再検査してください。',
  invalidBlob: 'ステージ済みの内容を確認できません。'
};

export function messagesFor(language: string): typeof en {
  return /^ja(?:-|$)/i.test(language) ? ja : en;
}
