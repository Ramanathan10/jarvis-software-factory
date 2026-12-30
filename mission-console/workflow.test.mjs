import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from './store.mjs';
import { workflow } from './workflow.mjs';

for (const mode of ['fast', 'standard', 'strict']) test(mode + ' persists through approval and needs verification evidence', t => {
  const store = openStore(':memory:');
  t.after(() => store.close());
  let revision;
  const send = (type, fields = {}) => {
    revision = store.record({ type, key: 'k' + (revision ?? 0), story: 'sample', revision, ...fields }).revision;
  };
  const initial = { title: 'Example', detail: 'Fix title', worktree: '/example', branch: 'example', harness: 'Codex' };
  assert.throws(() => send('create', { ...initial, mode: 'unknown' }), /Choose fast/);
  send('create', { ...initial, mode });
  assert.equal(store.snapshot()[0].mode, mode);
  assert.match(workflow(mode), new RegExp('Workflow: ' + mode));
  const hand = fields => send('handoff', { detail: 'Checked', command: 'node --test', ...fields });
  hand();
  send('plan', { detail: 'Fix title', comparison: false });
  assert.throws(() => hand());
  send('approve');
  hand();
  hand();
  hand();
  assert.throws(() => hand({ counts: { passed: 2, failed: 1 } }), /zero failures/);
  hand({ counts: { passed: 2, failed: 0 } });
  assert.throws(() => hand({ counts: { killed: 0, total: 0 } }), /mutation counts/);
  hand(mode === 'fast' ? { notRun: 'Only prose changed' } : { counts: { killed: 2, total: 2 } });
  assert.equal(store.snapshot()[0].phase, 'review');
  assert.throws(() => hand(), /reviewMethod/);
  if (mode !== 'fast') assert.throws(() => hand({ reviewMethod: 'focused' }), /reviewMethod/);
  if (mode === 'strict') assert.throws(() => hand({ reviewMethod: 'independent' }), /reviewMethod/);
  hand({ reviewMethod: { fast: 'focused', standard: 'independent', strict: 'adversarial' }[mode] });
  assert.equal(store.snapshot()[0].phase, 'publishing');
  assert.equal(store.history('sample')[0].reviewMethod !== undefined, true);
});

for (const mode of ['fast', 'standard']) test(mode + ' can only tighten via replan and requires fresh approval', t => {
  const store = openStore(':memory:');
  t.after(() => store.close());
  let revision;
  const send = (type, fields = {}) => {
    revision = store.record({ type, key: 'k' + (revision ?? 0), story: 'scope', revision, ...fields }).revision;
  };
  send('create', { title: 'Change', detail: 'Short brief', branch: 'branch', worktree: '/work', harness: 'Codex', mode });
  send('handoff', { detail: 'Scouted' });
  const plan = { detail: 'First plan', comparison: false };
  send('plan', plan);
  send('approve');
  const upgrade = { mode: 'strict', detail: 'Behavior changed' };
  send('replan', upgrade);
  assert.equal(store.history('scope')[0].mode, 'strict');
  assert.equal(store.snapshot()[0].plan, undefined);
  assert.throws(() => send('approve'));
  assert.throws(() => send('replan', { ...upgrade, mode: 'fast' }), /Only Fast/);
  send('plan', { ...plan, detail: 'New scope' });
  send('approve');
  assert.equal(store.snapshot()[0].mode, 'strict');
  assert.equal(store.snapshot()[0].phase, 'testing');
});
