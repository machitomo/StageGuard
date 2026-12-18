# StageGuard

StageGuard warns you when a comment in a newly staged line contains `NOCOMMIT` or `DEBUG`. It reads the Git index, so a partial stage is checked exactly as staged.

日本語の説明は [README.ja.md](README.ja.md) にあります。VS Codeの表示言語に合わせて日本語または英語で表示します。

```ts
const label = "// DEBUG";      // No warning for the string
console.log(user);             // NOCOMMIT — remove before shipping
```

Only the second line triggers a warning. StageGuard checks comments on added or modified lines, including new lines inside an existing block comment. It ignores deleted lines and untouched comments.

![StageGuard warning listing two staged comments in src/cart.ts, with Open Comment, Unstage and Ignore buttons](images/screenshot-warning-en.png)

## Install

1. In VS Code 1.96 or later, open Extensions, search for `StageGuard` and select **Install**. You can also install it from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=machitomo.stageguard) or run `code --install-extension machitomo.stageguard`.
2. Open a trusted Git repository with the built-in Git extension enabled. StageGuard also checks changes staged before the repository opened.
3. In Source Control, stage a file or a selection containing a matching comment. The warning groups matches by repository and shows paths, staged line numbers and comments.

Upgrading from 0.1.x? Disable the old `stageguard-local.stageguard` extension to avoid duplicate alerts. This build uses `machitomo.stageguard`.

### Review a warning

- **Open Comment** unstages the matching hunks without asking, as **Unstage** does, and then opens a read-only diff between HEAD and the staged snapshot at detection time. Your working files keep the comment so you can fix it. Choose an entry if there are several matches. Unsaved and unstaged edits cannot move the highlighted line.
- **Unstage** lists the affected line ranges and asks for confirmation. It unstages *all* additions and deletions in each matching hunk and the entire file for a new file. Other hunks and working files stay intact. If the index has changed, StageGuard cancels and checks again.
- **Ignore** or dismiss the dialog to acknowledge these matches. Shifting a comment down by adding unrelated lines does not repeat the warning. Unstage and stage it again to get a new warning.

Run **StageGuard: Inspect Staged Changes** in the Command Palette to revisit ignored matches. Manual inspections also work when automatic checks are disabled.

### Install from a VSIX

Without Marketplace access, download `stageguard-1.0.3.vsix` from the [latest release](https://github.com/machitomo/StageGuard/releases/latest). In Extensions, select **… → Install from VSIX** and choose the file, or run `code --install-extension stageguard-1.0.3.vsix`. A VSIX install does not update automatically. Installing from the Marketplace later replaces it.

To build the VSIX yourself, use Node.js 22 or later, npm and Git:

```sh
git clone https://github.com/machitomo/StageGuard.git
cd StageGuard
npm ci
npm run package
```

## Settings

Run **StageGuard: Open Settings**. Workspace settings override user settings and apply to all folders in a multi-root workspace. Move any old folder-specific overrides to the workspace. The defaults are shown below.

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

- `enabled` controls automatic inspections. Ignored matches stay ignored while automatic checks are off.
- `keywords` contains literal strings. Add `TODO` if you want it checked. An empty array disables matching. ASCII letters, digits and underscores form words, so `DEBUG` skips `DEBUGGER`. Regular expressions are unsupported.
- `caseSensitive` turns on exact letter case.
- `debounceMs` waits 50–5000 ms after Git status events to group rapid updates.
- `inspectOnStartup` warns about matches already staged when a repository opens. Turn it off to acknowledge those matches silently.
- `language` sets the language of warnings, buttons and output: `auto` follows the VS Code display language, `en` is English and `ja` is Japanese. Changes apply immediately.

Commands, settings and messages follow the VS Code display language. Japanese uses Japanese text. All other locales use English. Set `stageguard.language` to choose the language of warnings, buttons and output yourself; command names and the settings page always follow VS Code.

## Supported files

| Language | Extensions | Comments |
| --- | --- | --- |
| JavaScript / TypeScript | `.js` `.cjs` `.mjs` `.jsx` `.ts` `.cts` `.mts` `.tsx` | `//`, `/* */` via Babel, including JSX and decorators |
| Go | `.go` | `//`, `/* */` |
| Python | `.py` `.pyw` | `#` |
| Rust | `.rs` | `//`, nested `/* */` |
| CSS / SCSS | `.css` `.scss` | `/* */`, plus `//` for SCSS |
| JSON with Comments | `.jsonc` | `//`, `/* */` |
| C / C++ | `.c` `.h` `.cc` `.cpp` `.cxx` `.hh` `.hpp` `.hxx` | `//`, `/* */` |
| C# | `.cs` | `//`, `/* */` |
| Java | `.java` | `//`, `/* */` |
| PHP | `.php` | `//`, `#`, `/* */` inside `<?php` or `<?=` sections |
| Ruby | `.rb` | `#`, line-start `=begin` through `=end` |

Files other than JS/TS use lexical scanners. Complex string interpolation and ambiguous Ruby syntax such as division vs. regular expressions or shifts vs. heredocs can cause missed or incorrect matches.

StageGuard skips files over 2 MiB on either side of the diff, non-UTF-8 diffs or files, binaries, symlinks, unsupported file types and unparseable JS/TS. Check **View → Output → StageGuard** for skip reasons. Other eligible files are still checked.

## Scope and privacy

StageGuard warns after staging. It cannot block a commit. Git status events can arrive after a fast commit. Terminal staging can trigger a warning when VS Code refreshes, but there are no Git hooks or commit-time checks. VS Code must be running.

Multiple repositories are supported. In Remote workspaces the extension runs on the workspace host. It is disabled for virtual and untrusted workspaces. It runs Git without a shell and sends no source code or telemetry to external services.

## Development

Use Node.js 22 or later, npm, Git and VS Code. Run `npm ci`, `npm test`, `npm run test:host` and `npm run package` to build, check and package locally. F5 opens an Extension Development Host. Set `VSCODE_EXECUTABLE` to override the test executable.

To release, bump the version in `package.json` and `CHANGELOG.md`, then push a `vX.Y.Z` tag. The [Publish workflow](.github/workflows/publish.yml) tests and packages the extension, publishes it to the Marketplace through Trusted Publishing, and creates a GitHub Release with the VSIX.

## License

MIT © 2026 machitomo. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for bundled dependencies.
