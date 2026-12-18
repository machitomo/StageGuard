# StageGuard

ステージ済みの差分に `// NOCOMMIT` や `// DEBUG` が残っていたら、VS Codeで警告する拡張機能です。追加・変更された行の**コメント**だけを調べます。

たとえば、`const text = "// DEBUG";` は文字列なので警告しません。同じ行に `// NOCOMMIT` とコメントを書くと、ステージした時点で警告します。

![src/cart.ts の2件のコメントを示すStageGuardの警告。「非推奨コメントを開く」「ステージングを解除」「無視する」ボタン付き](images/screenshot-warning-ja.png)

VS Codeの表示言語が日本語なら、警告・コマンド・設定を日本語で表示します。その他の言語では英語を使います。警告やボタンの言語は設定 `stageguard.language` で選べます。英語版の説明は [README.md](README.md) にあります。

## インストールと使い方

0.1.xから更新する場合は、旧版 `stageguard-local.stageguard` を無効にしてください。0.2.0は識別子が `machitomo.stageguard` に変わったため、両方を有効にすると警告が重複します。

1. VS Code 1.96以降の拡張機能画面で `StageGuard` を検索し、**インストール**を選びます。[Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=machitomo.stageguard) からのインストールや、`code --install-extension machitomo.stageguard` でもインストールできます。
2. Gitリポジトリを開きます。標準のGit拡張を有効にしてください。すでにステージ済みの変更も検査します。
3. ソース管理からファイル・選択範囲をステージングします。
4. 対象のコメントがあれば、ファイル名・ステージ済み行番号・コメントをまとめたモーダルが表示されます。

警告の操作:

- **非推奨コメントを開く**: 「ステージングを解除」と同じ範囲を確認なしで解除してから、HEADと検出時のインデックスの読み取り専用差分を開きます。作業中のファイルにはコメントが残るので、そのまま修正できます。複数件は一覧から選択。作業ツリーで行がずれていても検出時の内容を表示します。
- **ステージングを解除**: 検出を含む変更ブロック（ハンク）の範囲を確認してから解除します。同じブロック内の追加・削除も対象です。新規ファイルは全体が対象になります。同じファイルの別のハンクと作業ツリーは保持します。
- **無視する** / 閉じる: その検出を通知済みにします。上の行の追加などで行番号がずれても再通知しません。解除して再ステージすると再通知します。別の検出内容は新たに通知します。設定を変更しても通知済みの検出は再表示しません（新しく追加した語句による検出は通知します）。

コマンドパレットの **StageGuard: ステージ済みの変更を検査** から手動で再検査できます。手動検査は無視した内容も再表示します。

### VSIXからのインストール

Marketplaceを使えない環境では、[最新のリリース](https://github.com/machitomo/StageGuard/releases/latest)から `stageguard-1.0.3.vsix` をダウンロードし、拡張機能画面の「…」→ **VSIXからのインストール**で指定します。`code --install-extension stageguard-1.0.3.vsix` でもインストールできます。VSIX版は自動更新されません。あとからMarketplace版をインストールすると置き換わります。

自分でVSIXを作成する場合は、Node.js 22以降、npm、Gitを用意して次を実行します。

```sh
git clone https://github.com/machitomo/StageGuard.git
cd StageGuard
npm ci
npm run package
```

## 設定

設定画面で `StageGuard` を検索するか、**StageGuard: 設定を開く**を実行してください。ユーザー設定よりもワークスペース設定を優先します。複数のフォルダーを開いている場合も、同じワークスペースでは共通の設定を使います。旧版のフォルダー別設定はワークスペース設定に移してください。

```json
{
  "stageguard.enabled": true,
  "stageguard.keywords": ["NOCOMMIT", "DEBUG"],
  "stageguard.caseSensitive": false,
  "stageguard.debounceMs": 250,
  "stageguard.inspectOnStartup": true,
  "stageguard.language": "auto"
}
```

| 設定 | 初期値 | 動作 |
| --- | --- | --- |
| `enabled` | `true` | 自動検査を有効化。オフの間も無視した検出は記憶されます |
| `keywords` | `["NOCOMMIT", "DEBUG"]` | コメント中の検出語句。`TODO` は任意で追加 |
| `caseSensitive` | `false` | 大文字・小文字を区別するか |
| `debounceMs` | `250` | 状態更新後の待機時間。50〜5000ms |
| `inspectOnStartup` | `true` | 起動時にすでにステージ済みの内容も通知するか |
| `language` | `"auto"` | 警告・ボタン・出力の言語。`auto` はVS Codeの表示言語、`en` は英語、`ja` は日本語。変更はすぐ反映 |

語句は正規表現ではありません。英数字とアンダースコアの単語境界を考慮するため、`DEBUGGER` は `DEBUG` に一致しません。空の配列なら検出しません。`inspectOnStartup` をオフにすると、リポジトリを開いた時点の検出を通知済みとして記録します。

## 対応範囲

| 言語 | 拡張子 | コメント |
| --- | --- | --- |
| JavaScript / TypeScript | `.js` `.cjs` `.mjs` `.jsx` `.ts` `.cts` `.mts` `.tsx` | `//` と `/* */`。Babelで構文解析（`.js` 内のJSX、デコレーターにも対応） |
| Go | `.go` | `//` と `/* */`。通常文字列・raw文字列・文字リテラルを除外 |
| Python | `.py` `.pyw` | `#`。通常文字列・三重引用符文字列を除外 |
| Rust | `.rs` | `//` とネストした `/* */`。raw文字列とライフタイムを考慮 |
| CSS / SCSS | `.css` `.scss` | `/* */`。SCSSでは `//` にも対応 |
| C / C++ | `.c` `.h` `.cc` `.cpp` `.cxx` `.hh` `.hpp` `.hxx` | `//` と `/* */`。C++のraw文字列を除外 |
| C# | `.cs` | `//` と `/* */`。逐語的文字列とraw文字列を除外 |
| Java | `.java` | `//` と `/* */`。テキストブロックを除外 |
| PHP | `.php` | `<?php` または `<?=` 内の `//`、`#`、`/* */`。ヒアドキュメントとnowdocを除外 |
| Ruby | `.rb` | `#` と行頭の `=begin` ～ `=end`。ヒアドキュメントと一般的なパーセント記法を除外 |
| JSON with Comments | `.jsonc` | `//` と `/* */` |

変更前または変更後に **2 MiB を超えるファイル**、UTF-8 以外の差分やファイル、対応外の拡張子、バイナリ、シンボリックリンク、解析できないJS/TSは検査対象外です。大きなファイルが含まれていても、ほかのファイルは検査します。スキップした理由は「表示」→「出力」→ **StageGuard** で確認できます。

JS/TS以外は字句スキャナーで判定します。C#、Python、Ruby、SCSSなどの複雑な文字列補間、Rubyの正規表現と除算、ヒアドキュメントとシフト演算子の区別などで、誤検出や検出漏れが起こる場合があります。

複数リポジトリ、新規リポジトリの追加・削除、新規ファイル、リネーム、部分ステージングに対応します。Remoteではワークスペース側で実行します。仮想ワークスペースと未信頼ワークスペースでは実行しません。

## 制約とデータの扱い

StageGuardは**ステージング後の警告**です。コミットを強制的に防止しません。Git Hooksやコミット時の検査はありません。Gitの状態更新・検査より先にコミットが完了する場合があります。

標準Git拡張の状態変更を監視するため、ターミナルでステージングしても、VS Codeが更新を検知した時点で警告する場合があります。操作元は区別しません。VS Codeを閉じた状態やターミナルだけでのコミットは保護しません。

Gitはシェルを介さず実行します。解除直前にステージ済み差分を再確認し、対象ファイルの内容が検出時から変わっていれば解除を中止して再検査します。解除後も作業中のファイルはそのまま残ります。外部サーバーやテレメトリは使用しません。

## 開発

Node.js 22以降、npm、Git、VS Code 1.96以降が必要です。

```sh
npm ci
npm test
npm run test:host
npm run package
```

Windowsでは `scripts/dev.ps1` も使えます。`.tools` に `node-*-win-x64` フォルダーがあればそのNode.jsを、なければインストール済みのNode.jsを使います。PowerShellで `powershell -ExecutionPolicy Bypass -File scripts/dev.ps1 test` を実行し、パッケージ作成では末尾を `package` に変更してください。

F5でExtension Development Hostを起動できます。変更後は `npm run compile` で再ビルドしてください。`test:host` はインストール済みVS Codeを使い、`.tools/host-profile` と `.tools/host-extensions-machitomo` の独立したプロファイルで検証します。別のVS Codeを使う場合は環境変数 `VSCODE_EXECUTABLE` を指定します。

リリースは、`package.json` と `CHANGELOG.md` のバージョンを更新して `vX.Y.Z` のタグをプッシュします。[Publishワークフロー](.github/workflows/publish.yml)がテストとパッケージ作成を行い、Trusted PublishingでMarketplaceに公開してから、VSIXを添付したGitHub Releaseを作成します。

## ライセンス

MIT © 2026 machitomo。依存ライブラリの表記は [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) にあります。
