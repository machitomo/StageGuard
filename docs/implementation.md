# StageGuard 1.0.4 実装メモ

元の仕様: https://app.notion.com/p/435858feec3881aebbe4e8dc154179b6

## 決定した既定値

- 初期キーワードは `NOCOMMIT`, `DEBUG`。`TODO` は任意追加。
- 正規表現設定は設けず、語句の単語境界を判定。大文字・小文字は既定で区別しない。
- 設定は `window` スコープ。ユーザー設定とワークスペース設定を使用し、複数フォルダーで共通の値を読む。`inspectOnStartup` の初期値は `true`。オフの場合だけ既存の検出を通知済みとして扱う。
- VS Codeの表示言語が日本語なら日本語、それ以外は英語。`src/messages.ts` は警告・出力、`package.nls*.json` はコマンドと設定文を担当する。
- 名前は StageGuard、Publisher ID は `machitomo`、ライセンスは MIT © 2026 machitomo。`images/icon.svg` の青い盾と白いブランチを256pxの `images/icon.png` として同梱する。
- 2026-12-18 に Publisher `machitomo` を作成し、1.0.3 から Visual Studio Marketplace で公開する（初回は Publisher 管理画面から手動アップロード）。名称は Marketplace と日米の商標データベースで確認済み。以降は `vX.Y.Z` タグのプッシュで `.github/workflows/publish.yml` が動き、テスト・VSIX作成・Trusted Publishing（`vsce publish --oidc --packagePath`、vsce 4.1.1）でのMarketplace公開・VSIX付きGitHub Releaseの作成を行う。`workflow_dispatch` で手動実行すると公開せずにテストとVSIX作成だけを行う。
- 拡張は警告だけを行い、インデックスや作業ツリーを変更しない。ステージングの解除はユーザーが自分で行う（2026-12-18 に方針変更し、「ステージングを解除」ボタンと「非推奨コメントを開く」時の自動解除を削除）。

## 仕様と実装の対応

| 要件 | 実装 |
| --- | --- |
| Git API v1とリポジトリ開閉 | `src/gitApi.ts`, `src/extension.ts` |
| indexとHEADの差分、追加行の行番号 | `src/git.ts`, `src/diff.ts` |
| コメントだけの検出、全文脈の考慮 | `src/comments.ts`, `src/literals.ts` |
| 集約モーダルと各操作 | `src/extension.ts` |
| 同一内容の抑制、ユーザーが解除した後の再通知 | `src/notifications.ts` |
| デバウンス、解析の直列化、複数repoのモーダル直列化 | `src/extension.ts`, `src/notifications.ts` |

モーダルを表示している間も、新しい変更を検査する。表示直前に差分が変わっていれば古い通知を破棄して再検査する。`inspectOnStartup` がオフのとき、通知を省くのは最初の読み取りだけで、起動中に変更があった場合の再検査では新しいコメントを通知する。

通知済みかどうかはファイルのパス、HEAD 側の変更ブロックの開始位置、コメント、検出語句、同一ブロック内の出現順で判定する。別のブロックに同じコメントを追加しても、それぞれの通知履歴を区別できる。標準 Git 拡張がファイルのステージング解除を通知したら、次の検査を待たずにそのファイルの通知履歴を消す。Git の状態更新の間に解除と再ステージが済み、途中の状態を一度も観測できなかった場合は区別できない。

`git diff --cached --raw -z --no-abbrev` で変更前後のオブジェクト ID とパスを取得し、同じ状態なら前回の解析結果を再利用する。`git cat-file --batch-check` で変更前後のサイズを確認し、対象ファイルごとに `git diff --cached --unified=0` を実行する。外部 diff と textconv は無効化する。差分の ID を照合し、インデックスに記録されていたオブジェクトから本文を取得する。解析の前後で状態が変わったら再検査する。

「非推奨コメントを開く」は、検出時に読み取った HEAD とインデックスの内容を読み取り専用の差分として開く。インデックスへの書き込みは行わない。

## 検証

`npm test` はコメント構文、差分パーサー、通知管理、実際のGitでの検出とインデックスを変更しないこと、模擬VS Code APIでのイベント〜警告〜各アクションを検証する。`npm run test:host` は実際のExtension Hostで拡張のロード、コマンド登録、標準Git APIでのステージング／解除と状態更新を検証する。

2026-12-14、Windows 環境で自動テスト 42 件が成功。重複行の部分解除、解除直前の競合、UTF-8 以外の差分、21 MiB のファイルとの一括ステージング、空ファイル、起動時と再ステージ時の通知を含む。

2026-12-15、Windows 環境で 0.2.0 の `npm test` 52 件が成功。C、C++、C#、Java、PHP、Ruby の文字列とコメントの区別、6言語の一括ステージ、日英の文言、設定スコープ、起動時の既定動作と無効化も確認した。複雑な文字列補間など字句解析の制約は `README.ja.md` を参照。

同日、`stageguard-0.2.0.vsix` を検証専用の `.tools/host-extensions-machitomo` にインストールし、VS Code 1.150.0 のExtension Hostで6項目が成功した。対象は拡張の起動、起動時の既定値と言語に応じたコマンド名、コマンド登録、Git APIでのステージング、手動検査の実行、解除後の状態更新。日英の警告ボタンや確認画面の操作は模擬APIで検証した。

同日、0.2.1 でコードレビューの修正4件（C/C++ の接頭辞付き文字リテラル、SCSS の引用符なし `url()`、自動検査を再び有効にしたときの再通知、不正な設定値）と回帰テスト4件を追加し、`npm test` 56 件が成功。`stageguard-0.2.1.vsix` を同じ検証用フォルダーにインストールし、VS Code 1.150.0 のExtension Hostで同じ6項目が成功した。

同日、0.2.2 で「該当箇所を開く」を「解除して開く」に変更し、確認なしでステージングを解除してから差分を開くようにした。`npm test` 57 件が成功し、`stageguard-0.2.2.vsix` をインストールしたExtension Hostで同じ6項目が成功した。VSIXに含めるファイルは `.vscodeignore` の許可リストで指定する。

同日、0.3.0 で設定 `stageguard.language`（`auto` / `en` / `ja`）を追加し、警告・ボタン・出力の言語を表示言語と別に選べるようにした。変更は次のメッセージから反映する。`npm test` 59 件が成功し、`stageguard-0.3.0.vsix` をインストールしたExtension Hostで同じ6項目が成功した。

同日、機能変更なしで 1.0.0 とした。`npm test` 59 件と、`stageguard-1.0.0.vsix` をインストールしたExtension Hostの6項目が成功。VSIXはGitHub Releaseのタグ `v1.0.0` で配布する。

同日、1.0.1 でボタン名を「非推奨コメントを開く」（英語は「Open Comment」）に変更した。動作は同じで、押すとステージングを解除してから差分を開く。`npm test` 59 件と、`stageguard-1.0.1.vsix` をインストールしたExtension Hostの6項目が成功した。

同日、1.0.2 で本体をビルド時に圧縮し（`dist/extension.js` 635KB→343KB、VSIX 約139KB→約111KB）、Marketplaceのカテゴリに Linters を追加した。`npm test` 59 件と、`stageguard-1.0.2.vsix` をインストールしたExtension Hostの6項目が成功した。

2026-12-18、1.0.3 でREADMEのインストール手順をMarketplace版に変更した。動作の変更はない。

同日、1.0.4 で警告専用に方針を変更した。「ステージングを解除」ボタン、「非推奨コメントを開く」時の自動解除、`GitRepository.unstage` と部分解除用のパッチ生成を削除し、スクリーンショットを2ボタンの警告に更新した。macOS で `npm test` 57 件と、VS Code 1.151.0 のExtension Hostでの `npm run test:host` 6項目が成功した。

Linux と Remote は実機検証していない。
