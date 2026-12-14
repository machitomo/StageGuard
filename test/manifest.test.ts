import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { messagesFor } from '../src/messages';

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const manifest = read('package.json');
const settings = manifest.contributes.configuration.properties;

test('the workspace has one set of defaults, with startup checks enabled', () => {
  for (const setting of Object.values<{ scope: string }>(settings)) assert.equal(setting.scope, 'window');
  assert.deepEqual(settings['stageguard.keywords'].default, ['NOCOMMIT', 'DEBUG']);
  assert.equal(settings['stageguard.caseSensitive'].default, false);
  assert.equal(settings['stageguard.inspectOnStartup'].default, true);
});

test('Japanese and English cover each command, setting and manifest description', () => {
  const tokens = [manifest.description, ...manifest.contributes.commands.map((c: { title: string }) => c.title),
    ...Object.values<{ description: string; enumDescriptions?: string[] }>(settings).flatMap(s => [s.description, ...(s.enumDescriptions ?? [])])];
  for (const locale of ['package.nls.json', 'package.nls.ja.json']) {
    const strings = read(locale);
    assert.deepEqual(Object.keys(strings).map(k => '%' + k + '%').sort(), [...tokens].sort());
    for (const t of tokens) assert.ok(strings[t.slice(1, -1)].trim());
  }
  assert.equal(messagesFor('ja-JP').ignore, '無視する');
  assert.equal(messagesFor('en').ignore, 'Ignore');
  assert.equal(messagesFor('fr'), messagesFor('en'));
});
