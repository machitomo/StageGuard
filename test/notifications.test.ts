import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FindingTracker, SerialQueue } from '../src/notifications';
import { Snapshot, Finding } from '../src/model';
const finding = (key: string): Finding => ({ path: 'a.ts', line: 1, comment: '// DEBUG', keywords: ['DEBUG'], hunk: 0, key });
const snapshot = (...keys: string[]): Snapshot => ({ hash: '', indexState: '', files: [], contents: new Map(), findings: keys.map(finding), skipped: [] });

test('suppresses acknowledged findings and notifies again after unstaging', () => {
  const tracker = new FindingTracker();
  tracker.update(snapshot('a')); assert.equal(tracker.pending().length, 1);
  tracker.acknowledge(tracker.pending());
  tracker.update(snapshot('a')); assert.equal(tracker.pending().length, 0);
  tracker.update(snapshot()); tracker.update(snapshot('a'));
  assert.equal(tracker.pending().length, 1);
});

test('new findings remain pending and old pending findings survive a coalesced update', () => {
  const tracker = new FindingTracker();
  tracker.update(snapshot('a')); tracker.update(snapshot('a', 'b'));
  assert.deepEqual(tracker.pending().map(f => f.key), ['a', 'b']);
  tracker.acknowledge([finding('a')]); tracker.update(snapshot('a', 'b', 'c'));
  assert.deepEqual(tracker.pending().map(f => f.key), ['b', 'c']);
});

test('startup baseline suppresses existing findings until removed', () => {
  const tracker = new FindingTracker();
  tracker.update(snapshot('a'), true); tracker.update(snapshot('a', 'b'));
  assert.deepEqual(tracker.pending().map(f => f.key), ['b']);
  tracker.reset(); tracker.update(snapshot('a'));
  assert.equal(tracker.pending().length, 1);
});

test('global queue serializes dialogs, coalesces duplicates, and recovers from errors', async () => {
  const consumed: number[] = [], errors: unknown[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const queue = new SerialQueue<number>(async item => { consumed.push(item); if (item === 1) await gate; if (item === 2) throw new Error('test'); }, error => errors.push(error));
  queue.add(1); queue.add(2); queue.add(2); queue.add(3);
  assert.deepEqual(consumed, [1]);
  release(); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(consumed, [1, 2, 3]); assert.equal(errors.length, 1);
});
