import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openScoutStore as openStore } from '../e2e/scout-story.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore as openPlanningStore } from './store.mjs';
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
  const reusedPass = 'a'.repeat(40);
  assert.throws(() => hand({ reusedPass }), /mutation handoff/);
  hand({ counts: { passed: 2, failed: 0 } });
  assert.throws(() => hand({ counts: { killed: 0, total: 0 } }), /mutation counts/);
  assert.throws(() => hand({ reusedPass: 'unknown' }), /commit/);
  assert.throws(() => hand({ reusedPass, notRun: 'Skipped' }), /alone/);
  assert.throws(() => hand({ reusedPass, counts: { killed: 1, total: 1 } }), /alone/);
  if (mode === 'standard') {
    hand({ reusedPass });
    assert.equal(store.history('sample')[0].reusedPass, reusedPass);
  } else hand(mode === 'fast' ? { notRun: 'Only prose changed' } : { counts: { killed: 2, total: 2 } });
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

test('an upgrade retains the feedback that caused it until the replacement plan', t => {
  const store = openStore(':memory:');
  t.after(() => store.close());
  let revision;
  const send = (type, fields) => {
    revision = store.record({ type, key: 'k' + (revision ?? 0), story: 'feedback', revision, ...fields }).revision;
  };
  send('create', { title: 'Change', detail: 'Brief', branch: 'branch', worktree: '/work', harness: 'Codex', mode: 'fast' });
  send('handoff', { detail: 'Scouted' });
  send('plan', { detail: 'First plan', comparison: false });
  send('plan-feedback', { note: 'Also change the behavior.' });
  const before = store.handover('feedback').story.feedback;
  assert.equal(before.note, 'Also change the behavior.');
  send('replan', { mode: 'strict', detail: 'Scope expanded' });
  assert.deepEqual(store.handover('feedback').story.feedback, before);
  send('plan', { detail: 'Updated behavior', comparison: false });
  assert.equal(store.handover('feedback').story.feedback, undefined);
});

function planning(t, mode, path = ':memory:') {
  const store = openPlanningStore(path);
  if (path === ':memory:') t.after(() => store.close());
  let count = 0;
  const current = () => store.snapshot()[0];
  const send = (type, fields = {}) => store.record({ type, key: 'm' + count++, story: 'mode', revision: current()?.revision, ...fields });
  send('create', { title: 'Change', detail: 'Brief', branch: 'branch', worktree: '/work', harness: 'Codex', ...(mode ? { mode } : {}) });
  return { store, send, current };
}

const modeQuestion = (fields = {}) => ({ question: 'mode', prompt: 'Which mode?', options: ['Standard', 'Fast', 'Strict'], recommended: 0, modeChoice: true, ...fields });
const planned = (fields = {}) => ({ detail: 'Plan', comparison: false, ...fields });

const locked = 'The owner approved this story; its mode can only change to strict.';
const malformed = 'A mode question needs modeChoice: true, the options Fast, Standard and Strict, and recommended: 0.';

function refusedOnItsMerits(write, current, message) {
  const before = current();
  assert.throws(write, error => (error.status === 400 || error.status === 409) && !/does not take/.test(error.message)
    && (message === undefined || error.message === message));
  assert.deepEqual(current(), before);
}

test('the owner\'s answer to a mode question sets the mode before the plan', t => {
  for (const [index, mode] of [[0, 'standard'], [1, 'fast'], [2, 'strict']]) {
    for (const named of [undefined, 'fast', 'strict']) {
      const { send, current } = planning(t, named);
      send('question', modeQuestion());
      assert.equal(current().mode, named);
      send('answer', { question: 'mode', answer: index });
      assert.equal(current().mode, mode);
      send('plan', planned());
      assert.equal(current().mode, mode);
    }
  }
});

test('a typed answer to a mode question leaves the mode unchanged', t => {
  for (const named of [undefined, 'standard']) {
    const { send, current } = planning(t, named);
    send('question', modeQuestion());
    send('answer', { question: 'mode', answer: 'Strict, but skip the video' });
    assert.equal(current().mode, named);
  }
});

test('a mode question needs exactly the three modes, the recommended one first, in planning', t => {
  const { send, current } = planning(t);
  for (const wrong of [
    { options: ['Fast', 'Standard'] },
    { options: ['Fast', 'Standard', 'Other'] },
    { options: ['fast', 'standard', 'strict'] },
    { options: ['Fast,Standard', 'Strict'] },
    { recommended: 1 },
    { modeChoice: false },
    { modeChoice: 'yes' },
  ]) refusedOnItsMerits(() => send('question', modeQuestion(wrong)), current, malformed);
  send('question', modeQuestion());
  send('answer', { question: 'mode', answer: 0 });
  send('plan', planned());
  refusedOnItsMerits(() => send('question', modeQuestion({ question: 'mode-2' })), current);
});

test('plan changes the mode before the first approval, through feedback and either replan', t => {
  const { send, current } = planning(t);
  send('plan', planned({ mode: 'fast' }));
  assert.equal(current().mode, 'fast');
  send('plan-feedback', { note: 'Use Standard.' });
  send('question', modeQuestion());
  send('answer', { question: 'mode', answer: 0 });
  send('plan', planned({ mode: 'strict' }));
  send('replan', { detail: 'Again' });
  send('plan', planned({ mode: 'fast' }));
  assert.equal(current().mode, 'fast');
  send('replan', { detail: 'Risky', mode: 'strict' });
  refusedOnItsMerits(() => send('plan', planned({ mode: 'quick' })), current);
  send('plan', planned({ mode: 'standard' }));
  assert.equal(current().mode, 'standard');
  send('plan-feedback', { note: 'Keep it.' });
  send('plan', planned());
  assert.equal(current().mode, 'standard');
});

test('after approval the mode may only change to strict, also after a replan', t => {
  for (const named of [undefined, 'fast', 'standard']) {
    const { send, current } = planning(t, named);
    send('plan', planned());
    send('approve');
    send('replan', { detail: 'Scope changed' });
    for (const lower of ['fast', 'standard'].filter(mode => mode !== named)) {
      refusedOnItsMerits(() => send('plan', planned({ mode: lower })), current, locked);
    }
    refusedOnItsMerits(() => send('question', modeQuestion()), current, locked);
    send('plan', planned({ mode: 'strict' }));
    assert.equal(current().mode, 'strict');
  }
});

test('after a replan to strict on an approved story the mode cannot be lowered or asked', t => {
  const { send, current } = planning(t, 'fast');
  send('plan', planned());
  send('approve');
  send('replan', { detail: 'Risky', mode: 'strict' });
  refusedOnItsMerits(() => send('plan', planned({ mode: 'standard' })), current);
  refusedOnItsMerits(() => send('question', modeQuestion()), current);
  send('plan', planned());
  assert.equal(current().mode, 'strict');
});

test('after approval a plan may name the mode the story already has', t => {
  for (const mode of ['fast', 'standard']) {
    const { send, current } = planning(t, mode);
    send('plan', planned());
    send('approve');
    send('replan', { detail: 'Scope changed' });
    send('plan', planned({ mode }));
    assert.deepEqual([current().mode, current().phase], [mode, 'approval']);
  }
});

function stored(path) {
  const raw = new DatabaseSync(path);
  const state = JSON.parse(raw.prepare('SELECT state FROM stories WHERE id = ?').get('mode').state);
  const events = raw.prepare('SELECT COUNT(*) AS count FROM events WHERE story = ?').get('mode').count;
  raw.close();
  return { state, events };
}

function approvedBeforeTheMarker(t) {
  const folder = mkdtempSync(join(tmpdir(), 'factory-mode-'));
  let store;
  t.after(() => {
    store?.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const path = join(folder, 'stories.sqlite');
  const made = planning(t, 'standard', path);
  store = made.store;
  const { send, current } = made;
  send('plan', planned());
  send('approve');
  send('replan', { detail: 'Scope changed' });
  const raw = new DatabaseSync(path);
  const state = JSON.parse(raw.prepare('SELECT state FROM stories WHERE id = ?').get('mode').state);
  delete state.approved;
  raw.prepare('UPDATE stories SET state = ? WHERE id = ?').run(JSON.stringify(state), 'mode');
  raw.close();
  assert.equal(stored(path).state.approved, undefined);
  return { ...made, path };
}

test('a write that names no mode leaves a story approved before the marker unmarked', t => {
  const { send, path } = approvedBeforeTheMarker(t);
  send('activity', { detail: 'Reading the plan.' });
  assert.equal(stored(path).state.approved, undefined);
});

test('handover reports an approval older than its events for a story stored without the marker, and writes nothing', t => {
  const { store, send, path } = approvedBeforeTheMarker(t);
  for (let step = 0; step < 10; step += 1) send('activity', { detail: 'Step ' + step + '.' });
  const before = stored(path);
  const { story } = store.handover('mode');
  assert.equal(story.events.length, 10);
  assert.ok(!story.events.some(event => event.type === 'approve'));
  assert.equal(story.approved, true);
  assert.deepEqual(stored(path), before);
});

test('handover does not report an unapproved story as approved', t => {
  const { store, send } = planning(t, 'standard');
  send('plan', planned());
  assert.ok(!store.handover('mode').story.approved);
  send('plan-feedback', { note: 'Again.' });
  for (let step = 0; step < 10; step += 1) send('activity', { detail: 'Step ' + step + '.' });
  assert.ok(!store.handover('mode').story.approved);
});

test('a story approved before the store marked approval stays locked from its first write', t => {
  for (const [name, write] of [
    ['a plan that lowers the mode', send => send('plan', planned({ mode: 'fast' }))],
    ['a mode question', send => send('question', modeQuestion())],
  ]) {
    const { send, current } = approvedBeforeTheMarker(t);
    refusedOnItsMerits(() => write(send), current, locked);
    send('plan', planned({ mode: 'strict' }));
    assert.equal(current().mode, 'strict', name);
  }
});

test('a replan to strict withdraws the open mode question and keeps the others open', t => {
  const { send, current } = planning(t, 'fast');
  send('question', modeQuestion());
  send('question', { question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  send('replan', { detail: 'Risky', mode: 'strict' });
  const [mode, scope] = current().questions;
  assert.equal(mode.withdrawn?.reason, 'The story moved to Strict.');
  assert.ok(Date.parse(mode.withdrawn.at) > 0);
  assert.equal(scope.withdrawn, undefined);
  assert.throws(() => send('answer', { question: 'mode', answer: 1 }), /withdrawn/);
  assert.equal(current().mode, 'strict');
  send('answer', { question: 'scope', answer: 0 });
});

const texts = {
  fast: 'For a low-risk change that touches no risky code. Use a short plan, targeted checks and a one-line retro. Write failing tests first for behavior changes and get an independent review of them; prose and formatting may use a focused self-review. If after approval the change touches risky code or is more than low-risk, stop and release the worker. Have Jarvis record replan with mode strict and the reason. Wait for fresh plan approval.',
  standard: 'Write failing tests first. Say in the approved plan whether the change touches risky code, and why. Get an independent review of changed behavior.',
  strict: 'Use the full AI SDLC. Write failing tests first, run applicable mutation checks, get independent adversarial review, and record a retrospective with lessons.',
};
const methods = { fast: 'focused or independent or adversarial', standard: 'independent or adversarial', strict: 'adversarial' };

for (const mode of ['fast', 'standard', 'strict']) test('the ' + mode + ' workflow text leaves skipped checks to Checks by mode', () => {
  assert.equal(workflow(mode), 'Workflow: ' + mode + '. ' + texts[mode] + ' On the review handoff supply reviewMethod (' + methods[mode] +
    ') and explain the result. Keep owner approval, phase order, required profile gates except those Checks by mode in ai-sdlc skips, PR monitoring and requested evidence. Never claim a skipped check passed.');
});
