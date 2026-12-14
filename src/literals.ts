// Helpers for the lexical comment scanner in comments.ts.
//
// Each helper starts at the opening delimiter of a string-like literal and
// returns the offset just after its end, so the scanner can jump over text in
// which `//`, `#` or `/*` must not be read as a comment. An unterminated
// literal runs to end of file, so it never produces a comment by mistake.

/** Return the offset immediately after a literal, or EOF if it is incomplete. */
export function afterDelimiter(source: string, start: number, delimiter: string): number {
  const end = source.indexOf(delimiter, start);
  return end === -1 ? source.length : end + delimiter.length;
}

/**
 * Skip a quoted string that starts at `start` with `delimiter` (e.g. `"`, `'`
 * or Python's `"""`). Backslash escapes the next character, except in
 * `verbatim` mode (C# `@"..."`), where only a doubled quote `""` is an escape.
 */
export function afterQuoted(source: string, start: number, delimiter: string, verbatim = false): number {
  let i = start + delimiter.length;
  while (i < source.length) {
    if (verbatim && source.startsWith('""', i)) i += 2;
    else if (!verbatim && source[i] === '\\') i += 2;
    else if (source.startsWith(delimiter, i)) return i + delimiter.length;
    else i++;
  }
  return source.length;
}

// C++ raw strings can contain quotes and arbitrary newlines. Keep the user-specified
// delimiter so a )" in the body doesn't end a raw string with a named delimiter.
// Form: R"delim( ... )delim", where delim is at most 16 characters.
// Returns undefined when `R"` is not followed by a valid opening, e.g. a macro named R.
export function cppRawEnd(source: string, i: number): number | undefined {
  const raw = /^R"([^\s()\\]{0,16})\(/.exec(source.slice(i, i + 20));
  if (raw) return afterDelimiter(source, i + raw[0].length, ')' + raw[1] + '"');
}

/**
 * Skip a C# string starting at the `"` at offset `i`.
 * - Raw strings open with three or more quotes and close with the same number.
 * - Verbatim strings (`@"..."`, `@$"..."`, `$@"..."`) escape quotes by doubling them.
 * - Regular and `$"..."` strings use backslash escapes. Interpolation holes are
 *   not parsed, so a string literal nested inside `{...}` may confuse the scan.
 */
export function csharpStringEnd(source: string, i: number): number {
  if (source.startsWith('"""', i)) {
    let end = i + 3;
    while (source[end] === '"') end++;
    return afterDelimiter(source, end, source.slice(i, end));
  }
  const verbatim = source[i - 1] === '@' || source.slice(Math.max(0, i - 2), i) === '@$';
  return afterQuoted(source, i, '"', verbatim);
}

// PHP closes a heredoc at the identifier, so a comment after LABEL; is code again.
// Ruby permits several heredocs on one line, and comments on the opening line.
/** A pending heredoc body: its closing label, and whether that label may be indented. */
export interface Heredoc { label: string; indent: boolean }

/**
 * Recognize a heredoc opener at offset `i`.
 * - Ruby: `<<LABEL`, `<<-LABEL`, `<<~LABEL`, optionally quoted. Only `-` and `~`
 *   allow an indented closing label.
 * - PHP: `<<<LABEL`, `<<<"LABEL"` or nowdoc `<<<'LABEL'`, which must end the line.
 *   PHP 7.3+ always allows an indented closing label.
 * The body starts on the next line, so the caller records the heredoc and keeps
 * scanning the rest of the opening line (which may hold a real comment).
 */
export function heredocAt(source: string, i: number, ruby: boolean): { end: number; doc: Heredoc } | undefined {
  const match = ruby
    ? /^<<([-~]?)(['"\x60]?)([a-zA-Z_]\w*)\2/.exec(source.slice(i))
    : /^<<<[ \t]*(['"]?)([a-zA-Z_]\w*)\1[ \t]*\r?(?=\n)/.exec(source.slice(i));
  if (!match) return;
  return { end: i + match[0].length, doc: { label: match[ruby ? 3 : 2]!, indent: !ruby || !!match[1] } };
}

/**
 * Find the closing label of a heredoc whose body starts at `start` (the first
 * body line). Returns the offset right after the label.
 * Ruby requires the label to be alone on its line; PHP only requires that no
 * identifier character follows it, because code such as `;` may continue.
 */
export function heredocEnd(source: string, start: number, doc: Heredoc, ruby: boolean): number {
  let i = start;
  while (i < source.length) {
    if (doc.indent) while (source[i] === ' ' || source[i] === '\t') i++;
    const end = i + doc.label.length;
    if (source.startsWith(doc.label, i) && (ruby ? !source[end] || /[\r\n]/.test(source[end]!) : !/\w/.test(source[end] ?? ''))) {
      return end;
    }
    // Not the closing line: move to the start of the next line.
    i = afterDelimiter(source, i, '\n');
  }
  return source.length;
}

/** Bracket delimiters of Ruby percent literals nest, e.g. %w(a (b) c). */
const pairs: Record<string, string> = { '(': ')', '{': '}', '[': ']', '<': '>' };

/**
 * Skip a Ruby regex `/.../` or percent literal (`%w[...]`, `%q(...)`, `%(...)`)
 * starting at offset `start`. Returns undefined when the `/` or `%` is more
 * likely an operator, so the caller treats it as ordinary code.
 *
 * Ruby's grammar depends on context. This uses a heuristic: a literal follows an
 * operator, an opening bracket, a separator, the line start, or a keyword such as
 * `if` or `return`. After an identifier or value, `/` and `%` mean division and modulo.
 */
export function rubyLiteralEnd(source: string, start: number): number | undefined {
  // Distinguish common division/modulo expressions from regexes and bare % literals.
  const percent = source[start] === '%';
  let i = start + 1;
  // %q, %Q, %w, %W, %i, %I, %r, %x and %s always start a literal.
  if (percent && /[qQwWiIrxs]/.test(source[i] ?? '')) i++;
  else {
    let prev = start - 1;
    while (prev >= 0 && /[ \t]/.test(source[prev]!)) prev--;
    if (prev >= 0 && !/[=~!({\[,;:?>\n]/.test(source[prev]!) &&
        !/\b(?:return|when|if|unless|puts|print)$/.test(source.slice(Math.max(0, prev - 7), prev + 1))) return;
  }
  const open = percent ? source[i++] : '/';
  // `% 3` or `%w` followed by a word character is not a literal opener.
  if (!open || /[\s\w]/.test(open)) return;
  const close = pairs[open] ?? open;
  let depth = 1;
  while (i < source.length) {
    const c = source[i++];
    if (c === '\\') i++;
    else if (c === close) { if (!--depth) return i; }
    else if (c === open) depth++;
  }
  return source.length;
}
