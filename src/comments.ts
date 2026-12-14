// Comment extraction and keyword matching.
//
// StageGuard inspects only comments, so `const s = "// DEBUG"` does not warn.
// JavaScript and TypeScript are parsed with Babel for exact results. Every
// other supported language uses a single-pass lexical scanner (`lexComments`)
// that knows just enough about strings and literals to tell them apart from
// comments. Its known limitations are documented in the README.
import { parse, ParserPlugin } from '@babel/parser';
import { afterDelimiter, afterQuoted, cppRawEnd, csharpStringEnd, Heredoc, heredocAt, heredocEnd, rubyLiteralEnd } from './literals';
import { extname } from 'node:path';

/** One physical line of a comment. A block comment yields one entry per line. */
export interface CommentLine { line: number; text: string }
/** Thrown when Babel cannot parse a JS/TS file; the file is skipped, not guessed at. */
export class UnsupportedSyntax extends Error {}

const javascript = new Set(['.js', '.cjs', '.mjs', '.jsx', '.ts', '.cts', '.mts', '.tsx']);
const cppFiles = new Set(['.cpp', '.cc', '.cxx', '.h', '.hh', '.hpp', '.hxx']);
const lexed = new Set(['.go', '.py', '.pyw', '.rs', '.css', '.scss', '.jsonc', '.c', ...cppFiles, '.cs', '.java', '.php', '.rb']);

/** Whether a path has a supported extension. Checked before any file content is read. */
export function supportsComments(path: string): boolean {
  const ext = extname(path).toLowerCase();
  return javascript.has(ext) || lexed.has(ext);
}

/**
 * Return comment ranges from the entire staged blob, including unchanged context.
 *
 * The whole file is scanned, not just the added lines, because a changed line
 * can sit inside a block comment that started on an unchanged line. The caller
 * then keeps only the comment lines that were added.
 *
 * @returns One entry per comment line with 1-based line numbers, or undefined
 *   for an unsupported file type.
 * @throws UnsupportedSyntax when no Babel configuration can parse a JS/TS file.
 */
export function commentsIn(source: string, path: string): CommentLine[] | undefined {
  const ext = extname(path).toLowerCase();
  let ranges: { start: number; end: number }[];
  if (javascript.has(ext)) {
    const typescript = ['.ts', '.cts', '.mts', '.tsx'].includes(ext);
    // Decorators (Angular, NestJS, MobX) and JSX inside .js files (React) are common in real code.
    // `.ts` must not enable JSX because `<T>x` casts conflict with it; plain JS retries without JSX.
    // The two decorator proposals are mutually exclusive in Babel, so each is tried in turn.
    const attempts: ParserPlugin[][] = typescript
      ? [['typescript', 'decorators-legacy', ...(ext === '.tsx' ? ['jsx' as const] : [])], ['typescript', 'decorators', ...(ext === '.tsx' ? ['jsx' as const] : [])]]
      : [['jsx', 'decorators-legacy'], ['jsx', ['decorators', { decoratorsBeforeExport: false }]], ['decorators-legacy']];
    let parsed: { start: number; end: number }[] | undefined;
    for (const plugins of attempts) {
      try {
        // errorRecovery tolerates many recoverable errors (e.g. duplicate declarations)
        // so a file that does not type-check is still scanned.
        const ast = parse(source, { sourceType: 'unambiguous', plugins, errorRecovery: true, attachComment: false, allowReturnOutsideFunction: true });
        parsed = (ast.comments ?? []).map(c => ({ start: c.start!, end: c.end! }));
        break;
      } catch { /* try the next plugin set */ }
    }
    if (!parsed) throw new UnsupportedSyntax('Could not parse JavaScript or TypeScript');
    ranges = parsed;
  } else if (lexed.has(ext)) {
    ranges = lexComments(source, ext);
  } else return undefined;
  // Convert character offsets to line numbers. Ranges arrive in source order.
  const result: CommentLine[] = [];
  // Advance through ranges once; do not rescan the file per comment.
  let position = 0, line = 1;
  for (const range of ranges) {
    while (position < range.start) if (source[position++] === '\n') line++;
    // Split multi-line comments so each line can be matched against the diff on its own.
    const parts = source.slice(range.start, range.end).split('\n');
    for (let i = 0; i < parts.length; i++) result.push({ line: line + i, text: parts[i]!.replace(/\r$/, '') });
    while (position < range.end) if (source[position++] === '\n') line++;
  }
  return result;
}

/**
 * Single-pass scanner for the non-JS languages. Returns [start, end) offsets of
 * every comment.
 *
 * At each position it checks, in order: PHP open/close tags, pending heredoc
 * bodies, Ruby special forms, comment openers, and finally string-like literals,
 * which are skipped whole. Anything else advances one character. The order
 * matters: e.g. a C++ raw string must be recognized before its `"` is taken as
 * an ordinary string.
 */
function lexComments(source: string, ext: string): { start: number; end: number }[] {
  const ranges: { start: number; end: number }[] = [];
  const python = ext === '.py' || ext === '.pyw';
  const rust = ext === '.rs';
  const ruby = ext === '.rb';
  const php = ext === '.php';
  const cpp = cppFiles.has(ext);
  // Languages with `//` line comments. Plain CSS has only `/* */`.
  const slash = !python && !ruby && ext !== '.css';
  // Heredocs opened on the current line; their bodies start after the next newline.
  const heredocs: Heredoc[] = [];
  const phpOpen = /<\?(?:php\b|=)/ig;
  // Sticky (y): matches only at lastIndex. Requires an unquoted first character,
  // because a quoted url('...') is handled by the ordinary string rules.
  const scssUrl = /url\(\s*[^'"\s)][^)\n]*/iy;
  // A PHP file starts as HTML; only text between <?php / <?= and ?> is code.
  let inCode = !php;
  let i = 0;
  while (i < source.length) {
    if (!inCode) {
      // Jump straight to the next PHP open tag. HTML comments are not code comments.
      phpOpen.lastIndex = i;
      if (!phpOpen.exec(source)) break;
      i = phpOpen.lastIndex;
      inCode = true;
      continue;
    }
    if (php && source.startsWith('?>', i)) { inCode = false; i += 2; continue; }
    const char = source[i]!;
    if (char === '\n' && heredocs.length) {
      // End of a line that opened heredocs: skip their bodies in order.
      for (const doc of heredocs) i = heredocEnd(source, afterDelimiter(source, i, '\n'), doc, ruby);
      heredocs.length = 0;
      continue;
    }
    if ((ruby || php) && source.startsWith('<<', i)) {
      const marker = heredocAt(source, i, ruby);
      if (marker) { heredocs.push(marker.doc); i = marker.end; continue; }
    }
    if (ruby && (i === 0 || source[i - 1] === '\n')) {
      // Everything after __END__ is data, not code.
      if (source.startsWith('__END__', i) && /^__END__\r?(?:\n|$)/.test(source.slice(i))) break;
      // =begin ... =end block comments must start at column 0.
      if (source.startsWith('=begin', i) && /^=begin(?:\s|$)/.test(source.slice(i))) {
        const end = /^=end(?=\s|$)[^\n]*/gm;
        end.lastIndex = i + 6;
        const start = i;
        i = end.exec(source) ? end.lastIndex : source.length;
        ranges.push({ start, end: i });
        continue;
      }
    }
    if (ruby && (char === '%' || char === '/')) {
      const end = rubyLiteralEnd(source, i);
      if (end !== undefined) { i = end; continue; }
    }
    if (ext === '.scss' && (char === 'u' || char === 'U') && !/[\w-]/.test(source[i - 1] ?? '')) {
      // Sass reads an unquoted url() as one token, so `url(//cdn/x)` is not a comment.
      scssUrl.lastIndex = i;
      if (scssUrl.exec(source)) { i = scssUrl.lastIndex; continue; }
    }
    // `#` starts a comment in Python, Ruby and PHP, except PHP 8 attributes `#[...]`.
    const hash = char === '#' && (python || ruby || (php && source[i + 1] !== '['));
    if (hash || (slash && source.startsWith('//', i))) {
      const start = i;
      while (i < source.length) {
        // A PHP line comment ends at ?> even on the same line.
        if (php && source.startsWith('?>', i)) break;
        if (source[i] === '\n') {
          // C and C++ splice escaped physical lines before processing comments.
          const last = source[i - 1] === '\r' ? i - 2 : i - 1;
          if (!(cpp || ext === '.c') || source[last] !== '\\') break;
        }
        i++;
      }
      ranges.push({ start, end: i }); continue;
    }
    if (!python && !ruby && source.startsWith('/*', i)) {
      // Block comment. Only Rust nests them; elsewhere the first */ closes it.
      const start = i; let depth = 1; i += 2;
      while (i < source.length && depth) {
        if (rust && source.startsWith('/*', i)) { depth++; i += 2; }
        else if (source.startsWith('*/', i)) { depth--; i += 2; }
        else i++;
      }
      ranges.push({ start, end: i }); continue;
    }
    if (rust && (source[i] === 'r' || source.startsWith('br', i))) {
      // Rust raw strings r"..." / r#"..."# / br"...": no escapes, close with " plus the same number of #.
      const raw = /^(?:br|r)(#*)"/.exec(source.slice(i));
      if (raw) {
        const end = source.indexOf('"' + raw[1], i + raw[0].length);
        i = end < 0 ? source.length : end + 1 + raw[1]!.length; continue;
      }
    }
    if (cpp && char === 'R' && source[i + 1] === '"') {
      const end = cppRawEnd(source, i);
      if (end !== undefined) { i = end; continue; }
    }
    if (char === '"' && ext === '.cs') { i = csharpStringEnd(source, i); continue; }
    // Go raw strings use backticks and have no escapes.
    if (char === '\x60' && ext === '.go') { i = afterDelimiter(source, i + 1, char); continue; }
    if (char === '"' || char === "'" || (char === '\x60' && (php || ruby))) {
      // Rust lifetimes and C/C++ digit separators do not introduce character literals.
      if (rust && char === "'" && !/^'(?:\\(?:u\{[0-9a-fA-F]+\}|.)|[^'\\\n])'/u.test(source.slice(i))) { i++; continue; }
      // A separator must sit inside a numeric literal: `1'000` but not `u8'a'`.
      if ((cpp || ext === '.c') && char === "'" && /[\da-f]/i.test(source[i + 1] ?? '') &&
          /(?:^|[^\w.'])\.?\d[\w.']*$/.test(source.slice(Math.max(0, i - 64), i))) { i++; continue; }
      // Python triple-quoted strings and Java text blocks may span lines.
      const triple = (python || (ext === '.java' && char === '"')) && source.startsWith(char.repeat(3), i);
      i = afterQuoted(source, i, triple ? char.repeat(3) : char);
    } else i++;
  }
  return ranges;
}

/**
 * Return the keywords that occur in `comment` as literal text.
 *
 * Word boundaries use ASCII word characters (letters, digits, `_`): `DEBUG`
 * matches `DEBUG:` and `(DEBUG)` but not `DEBUGGER` or `MY_DEBUG`. A boundary is
 * required only on a side where the keyword itself starts or ends with a word
 * character, so a keyword such as `.NOCOMMIT` can match directly after a letter.
 * Case-insensitive matching lower-cases with a fixed locale, so the result does
 * not depend on the user's system language (e.g. Turkish dotted I).
 */
export function matchingKeywords(comment: string, keywords: string[], caseSensitive: boolean): string[] {
  const haystack = caseSensitive ? comment : comment.toLocaleLowerCase('en-US');
  return keywords.filter(keyword => {
    const needle = caseSensitive ? keyword : keyword.toLocaleLowerCase('en-US');
    if (!needle.trim()) return false;
    let from = 0;
    // Try every occurrence: `DEBUGGER ... DEBUG` must still match the second one.
    for (;;) {
      const offset = haystack.indexOf(needle, from);
      if (offset < 0) return false;
      const before = haystack[offset - 1] ?? '', after = haystack[offset + needle.length] ?? '';
      if (!(/[\w]/.test(needle[0]!) && /[\w]/.test(before)) && !(/[\w]/.test(needle.at(-1)!) && /[\w]/.test(after))) return true;
      from = offset + 1;
    }
  });
}
