import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { openStore } from '../mission-console/store.mjs';
import { capture, replay } from './replay.mjs';
import recording from './revision.json' with { type: 'json' };

test('replay catches drift in captured plan revisions', t => {
  const dir = mkdtempSync(join(tmpdir(), 'recording-'));
  const path = join(dir, 'stories.sqlite');
  const store = openStore(path);
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
  for (const { request } of recording) store.record(request);
  const steps = capture(path, 'example');
  assert.deepEqual(steps, recording);
  assert.deepEqual(replay(steps).failures, []);
  steps[3].expect.phase = 'testing';
  assert.deepEqual(replay(steps).failures.map(item => item.step), [4]);
});

test('two stories isolate their answers and ignore duplicate delivery', () => {
  const other = JSON.parse(JSON.stringify(recording).replaceAll('example', 'second'));
  const steps = recording.flatMap((item, i) => [item, other[i]]);
  steps.push({ request: recording.at(-1).request, expect: { phase: 'testing', replayed: true } });
  assert.deepEqual(replay(steps).failures, []);
  assert.equal(replay([{ request: { type: 'artifact' }, expect: {} }]).passed, 0);
});

test('missing evidence must fail even after a valid approval', () => {
  const handoff = { type: 'handoff', story: 'example', detail: 'Test ready' };
  const steps = [...recording,
    { request: { ...handoff, revision: 6, key: 'tests' }, expect: { phase: 'red' } },
    { request: { ...handoff, revision: 7, key: 'red' }, expect: { reject: 'verification command is required and must fit within 4000 characters.' } }];
  assert.deepEqual(replay(steps).failures, []);
});

test('a context pack can be captured and replayed after the source disappears', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pack-'));
  const db = join(dir, 'story.sqlite');
  const store = openStore(db);
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
  store.record(recording[0].request);
  const path = join(dir, 'context.md');
  writeFileSync(path, 'Private source contents');
  store.record({ story: 'example', key: 'pack', type: 'artifact', kind: 'document', path, detail: 'Context', revision: 1 });
  unlinkSync(path);
  const steps = capture(db, 'example');
  assert.equal(steps[1].request.kind, 'document');
  assert.doesNotMatch(JSON.stringify(steps), /Private source contents/);
  assert.equal(replay(steps).passed, 2);
  steps[1].request.path = 'C:\\Example\\context.md';
  assert.equal(replay(steps).passed, 2);
});
