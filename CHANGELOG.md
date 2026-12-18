# Changelog

## 1.0.4 — 2026-12-18

- StageGuardは警告だけを行うようにしました。「ステージングを解除」ボタンを削除し、「非推奨コメントを開く」はステージングを解除せずに差分だけを開きます。解除や修正はソース管理などからご自身で行ってください。

StageGuard now only warns. The Unstage button is gone, and Open Comment opens the diff without unstaging anything. Unstage or fix the change yourself, for example from Source Control.

## 1.0.3 — 2026-12-18

- Visual Studio Marketplaceで公開しました。READMEのインストール手順をMarketplace版に変更し、VSIXでのインストールは別の方法として残しました。動作に変更はありません。

StageGuard is now on the Visual Studio Marketplace. The README installs it from the Marketplace and keeps the VSIX as an alternative. No change in behavior.

## 1.0.2 — 2026-12-15

- 拡張機能の本体を圧縮し、VSIXを約139KBから約111KBに小さくしました。動作に変更はありません。
- Marketplaceのカテゴリに「Linters」を追加しました。

The bundled extension is now minified, shrinking the VSIX from about 139 KB to 111 KB with no change in behavior. Adds the Linters Marketplace category.

## 1.0.1 — 2026-12-15

- 「解除して開く」ボタンを「非推奨コメントを開く」に変更しました。動作は同じで、押すとステージングを解除してから差分を開きます。

The "Unstage and Open" button is now "Open Comment". It still unstages the matching hunks before opening the diff.

## 1.0.0 — 2026-12-15

- 最初の安定版です。0.3.0からの機能変更はありません。GitHub ReleaseでVSIXを配布します。

First stable release, with no functional changes from 0.3.0. The VSIX is distributed through GitHub Releases.

## 0.3.0 — 2026-12-15

- 設定 `stageguard.language`（`auto` / `en` / `ja`）を追加しました。警告・ボタン・出力の言語をVS Codeの表示言語と別に選べます。変更はすぐ反映されます。

Adds `stageguard.language` (`auto`, `en`, `ja`) to choose the language of warnings, buttons and output independently of the VS Code display language.

## 0.2.2 — 2026-12-15

- 「該当箇所を開く」を「解除して開く」に変更しました。検出を含む変更ブロックのステージングを確認なしで解除してから差分を開きます。

- 作業フォルダーの不要なファイルがVSIXに含まれないように、同梱ファイルを許可リストで指定しました。

"Open Match" is now "Unstage and Open": it unstages the matching hunks without a confirmation, then opens the diff.

## 0.2.1 — 2026-12-15

- C/C++の `u8'a'` などの接頭辞付き文字リテラルを桁区切りと誤認し、以降のコメントを検出できない問題を修正しました。
- SCSSの `url(//cdn/...)` をコメントと誤認しないように修正しました。
- `stageguard.enabled` を一時的にオフにして戻しても、無視した検出を再通知しないようにしました。
- 設定ファイルの `keywords` や `debounceMs` が不正な値でも検査が止まらないようにしました。

Fixes missed comments after C/C++ prefixed character literals such as `u8'a'`, false matches in unquoted SCSS `url()`, repeated warnings after re-enabling automatic checks, and scan failures caused by malformed keyword or debounce settings.

## 0.2.0 — 2026-12-15

- C、C++、C#、Java、PHP、Rubyのコメント検出を追加しました。
- リポジトリを開いたときも既定で警告します。従来の動作に戻すには `stageguard.inspectOnStartup` をオフにしてください。
- ユーザーとワークスペースの設定に統一しました。複数フォルダー環境では個別設定をワークスペース側へ移してください。
- 表示言語に合わせた日本語・英語の警告、設定、コマンドと、両言語のREADMEを追加しました。
- 青い盾のアイコンとMITライセンスを採用しました。拡張IDを `machitomo.stageguard` に変更したため、旧版と併用すると警告が重複します。

This build adds C, C++, C#, Java, PHP and Ruby, Japanese and English UI, a new icon and the MIT license. Startup warnings now default to on. Move folder overrides to workspace settings and disable the previous local extension to avoid duplicate warnings.

## 0.1.1 — 2026-12-14

- 別の変更で行番号がずれても、同じコメントのある別の行を誤って解除しないように修正。
- 検出したファイルが解除直前に更新された場合は、Gitが内容を照合して処理を中止。
- 起動直後のステージング、ほかのファイルを残したままの再ステージング、同じコメントを別の変更ブロックに追加した場合の通知を修正。
- 変更前後のサイズを事前確認し、大きなファイルと同時にステージしたファイルも検査。UTF-8 以外の差分は理由を出力してスキップ。
- Windows PowerShellで開発用スクリプトが読み込めない問題を修正。インストール検証では対象のバージョンを照合。

## 0.1.0 — 2026-12-14

- 標準Git拡張API v1を使用した、ステージ済み追加・変更行のコメント検査。
- キーワード設定、集約したモーダル警告、無視、再ステージ時の再通知。
- 検出時のステージ済み差分を表示。
- 変更ブロック単位の確認付きステージング解除。
- 複数リポジトリ、連続操作のデバウンス、通知の直列化。
