import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commentsIn, matchingKeywords } from '../src/comments';

function locations(path: string, ...lines: string[]) {
  return commentsIn(lines.join('\r\n'), path)?.map(c => [c.line, c.text]);
}

test('C skips strings and character escapes, and joins continued line comments', () => {
  assert.deepEqual(locations('lib.c',
    'char c = \'\\\'\'; const char *s = "a \\" // DEBUG";',
    '// check \\', 'NOCOMMIT', 'int i = 0; /* DEBUG */'
  ), [[2, '// check \\'], [3, 'NOCOMMIT'], [4, '/* DEBUG */']]);
});

test('C++ headers and sources handle digit separators and multiline raw strings', () => {
  for (const ext of ['cpp', 'cc', 'cxx', 'h', 'hpp', 'hh', 'hxx', 'CPP']) {
    assert.deepEqual(locations('demo.' + ext,
      'auto x = 1\'000; // DEBUG', 'auto raw = u8R"tag(" // DEBUG',
      ')" /* NOCOMMIT */', ')tag"; /* DEBUG */', 'auto y = R"(// DEBUG)";'
    ), [[1, '// DEBUG'], [4, '/* DEBUG */']]);
  }
});

test('C# skips verbatim, interpolated and raw strings', () => {
  assert.deepEqual(locations('a.cs',
    'var x = $@"C:\\{name}\\"; // DEBUG',
    'var y = @"a "" // DEBUG "" b"; /* NOCOMMIT */',
    'var z = $$""""', '""" // DEBUG', '""""; // DEBUG',
    'var a = $"// DEBUG {1}";'
  ), [[1, '// DEBUG'], [2, '/* NOCOMMIT */'], [5, '// DEBUG']]);
});

test('Java text blocks and strings do not suppress real comments', () => {
  assert.deepEqual(locations('Demo.java',
    'String s = """', '" // DEBUG', '/* NOCOMMIT */', '"""; // DEBUG',
    'char c = \'/\'; String url = "http://DEBUG"; /** NOCOMMIT */'
  ), [[4, '// DEBUG'], [5, '/** NOCOMMIT */']]);
});

test('PHP respects mixed HTML, attributes, heredocs, nowdocs and both line comment styles', () => {
  assert.deepEqual(locations('page.php',
    '<p>// DEBUG</p>', '<?php', '#[Example("DEBUG")] // NOCOMMIT',
    '$s = <<<TXT', '// DEBUG', '  TXT; # DEBUG',
    "$str = <<<'LABEL'", '/* NOCOMMIT */', 'LABEL; // DEBUG',
    'echo "# DEBUG"; /* DEBUG */ ?> // DEBUG',
    '<?= "http://DEBUG" // NOCOMMIT ?> # DEBUG'
  ), [[3, '// NOCOMMIT'], [6, '# DEBUG'], [9, '// DEBUG'], [10, '/* DEBUG */'], [11, '// NOCOMMIT ']]);
});

test('Ruby skips percent literals, regexes, heredocs and data sections', () => {
  assert.deepEqual(locations('app.rb',
    'a = %q{nested {# DEBUG}} # NOCOMMIT',
    'puts /# DEBUG/', 'puts "# DEBUG"; t = %Q|# DEBUG|',
    'x = <<~TEXT # DEBUG', '  # NOCOMMIT', '  TEXT',
    'a = 3 / 2 # DEBUG', '=begin', 'NOCOMMIT', '=end',
    'puts <<A, <<-B', '# DEBUG', 'A', '# DEBUG', ' B',
    '# DEBUG', '__END__', '# DEBUG'
  ), [[1, '# NOCOMMIT'], [4, '# DEBUG'], [7, '# DEBUG'], [8, '=begin'], [9, 'NOCOMMIT'], [10, '=end'], [16, '# DEBUG']]);
});

test('JS/TS distinguishes comments from strings, URLs, regexes, and template text', () => {
  const source = [
    'const a = "// NOCOMMIT";',
    "const b = /https?:\\/\\/DEBUG/;",
    'const c = `/* DEBUG */ ${1 /* NOCOMMIT */}`;',
    '// DEBUG: actual comment',
    'const d = 10 / 2; /* NOCOMMIT: remove */'
  ].join('\n');
  assert.deepEqual(commentsIn(source, 'a.ts')?.map(c => [c.line, c.text]), [
    [3, '/* NOCOMMIT */'], [4, '// DEBUG: actual comment'], [5, '/* NOCOMMIT: remove */']
  ]);
});

test('JSX text and attributes are not comments; JSX expressions are parsed', () => {
  assert.deepEqual(commentsIn('const x = <div title="// DEBUG">// NOCOMMIT{/* DEBUG */}</div>;', 'a.tsx')?.map(c => c.text), ['/* DEBUG */']);
});

test('multiline comments retain line numbers across unchanged context and CRLF', () => {
  assert.deepEqual(commentsIn('const x=1;\r\n/* existing\r\n * NOCOMMIT\r\n */\r\n// DEBUG', 'a.js')?.map(c => c.line), [2, 3, 4, 5]);
});

test('Python ignores ordinary strings and multiline docstrings', () => {
  assert.deepEqual(commentsIn('x = "# DEBUG"\ntext = """\n# NOCOMMIT\n"""\nx = 1 # NOCOMMIT\n', 'a.py')?.map(c => [c.line, c.text]), [[5, '# NOCOMMIT']]);
});

test('Go ignores raw strings, quoted strings, and character literals', () => {
  assert.deepEqual(commentsIn('package main\nvar a = `// DEBUG\n/* NOCOMMIT */`\nvar b = "// DEBUG"\nvar c = \'/\' // NOCOMMIT\n', 'a.go')?.map(c => [c.line, c.text]), [[5, '// NOCOMMIT']]);
});

test('Rust handles lifetimes, raw strings, character literals, and nested block comments', () => {
  const source = 'let a: &\'static str = r###"// NOCOMMIT"###;\nlet c = \'/\'; // DEBUG\n/* outer /* inner */ NOCOMMIT */\n';
  assert.deepEqual(commentsIn(source, 'a.rs')?.map(c => [c.line, c.text]), [[2, '// DEBUG'], [3, '/* outer /* inner */ NOCOMMIT */']]);
});

test('JSONC and CSS detect only their comment syntax', () => {
  assert.deepEqual(commentsIn('{"x":"// DEBUG"} // NOCOMMIT', 'a.jsonc')?.map(c => c.text), ['// NOCOMMIT']);
  assert.deepEqual(commentsIn('a { content: "/* DEBUG */"; } /* NOCOMMIT */', 'a.css')?.map(c => c.text), ['/* NOCOMMIT */']);
});

test('unsupported files are excluded', () => assert.equal(commentsIn('DEBUG', 'README.md'), undefined));

test('keywords are literal, case insensitive by default, and respect word boundaries', () => {
  assert.deepEqual(matchingKeywords('// debug DEBUGGER NOCOMMITMENT TODO: no', ['DEBUG', 'NOCOMMIT', 'TODO', '.*'], false), ['DEBUG', 'TODO']);
  assert.deepEqual(matchingKeywords('// debug', ['DEBUG'], true), []);
  assert.deepEqual(matchingKeywords('// DO NOT COMMIT .*', ['DO NOT COMMIT', '.*', ''], false), ['DO NOT COMMIT', '.*']);
});

test('JSX in .js files and decorators are parsed instead of being skipped', () => {
  assert.deepEqual(commentsIn('const A = () => <div>{/* DEBUG */}</div>; // NOCOMMIT', 'a.js')?.map(c => c.text), ['/* DEBUG */', '// NOCOMMIT']);
  assert.deepEqual(commentsIn('@Component({})\nexport class A { @Input() x = 1; } // DEBUG', 'a.ts')?.map(c => c.text), ['// DEBUG']);
  assert.deepEqual(commentsIn('class A { @dec m() {} } // DEBUG', 'b.js')?.map(c => c.text), ['// DEBUG']);
  assert.deepEqual(commentsIn('const x = <T,>(v: T) => v; // DEBUG', 'a.tsx')?.map(c => c.text), ['// DEBUG']);
  assert.deepEqual(commentsIn('const x = <number>y; // DEBUG', 'a.ts')?.map(c => c.text), ['// DEBUG']);
});

test('C/C++ prefixed character literals are not digit separators', () => {
  assert.deepEqual(locations('a.cpp', "auto s = u8'a'; // NOCOMMIT", "auto n = 0x1'F'0; int f = 3.14'15; // DEBUG"),
    [[1, '// NOCOMMIT'], [2, '// DEBUG']]);
  assert.deepEqual(locations('a.c', "int x = sizeof u8'\"'; // DEBUG"), [[1, '// DEBUG']]);
});

test('SCSS unquoted url() is a single token, not a line comment', () => {
  assert.deepEqual(locations('a.scss',
    'a { background: url(//cdn.example/DEBUG.png); } // NOCOMMIT',
    "b { c: URL( 'x' ); } // DEBUG", '@function url-x() {} // DEBUG'
  ), [[1, '// NOCOMMIT'], [2, '// DEBUG'], [3, '// DEBUG']]);
});
