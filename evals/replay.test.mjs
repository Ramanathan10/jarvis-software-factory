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

const scoutRecording = [
  { request: recording[0].request, expect: { phase: 'scout', revision: 1, type: 'create' } },
  { request: { story: 'example', type: 'handoff', key: 'example-1', revision: 1, detail: 'Found label' },
    expect: { phase: 'planning', revision: 2, type: 'handoff' } },
  ...recording.slice(1).map((item, i) => ({
    request: { ...item.request, key: 'example-' + (i + 2), revision: i + 2 },
    expect: { ...item.expect, revision: i + 3 } }))
];

test('a recording that starts in scout still replays in full', () => {
  assert.deepEqual(replay(scoutRecording).failures, []);
});

test('scout and planning recordings replay together', () => {
  const current = JSON.parse(JSON.stringify(recording).replaceAll('example', 'second'));
  const steps = scoutRecording.flatMap((item, i) => [item, current[i]]).filter(Boolean);
  assert.deepEqual(replay(steps).failures, []);
});

test('only a create step that expects scout starts its story there', () => {
  const steps = structuredClone(recording);
  steps[1].expect.phase = 'scout';
  assert.deepEqual(replay(steps).failures.map(item => item.step), [2]);
});

test('a step with no request or no expectation is reported as a failure', () => {
  const steps = [{ expect: { phase: 'planning' } }, { request: recording[0].request }];
  assert.deepEqual(replay(steps).failures.map(item => item.step), [1, 2]);
});

test('missing evidence must fail even after a valid approval', () => {
  const handoff = { type: 'handoff', story: 'example', detail: 'Test ready' };
  const steps = [...recording,
    { request: { ...handoff, revision: 5, key: 'tests' }, expect: { phase: 'red' } },
    { request: { ...handoff, revision: 6, key: 'red' }, expect: { reject: 'verification command is required and must fit within 4000 characters.' } }];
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

test('a duplicate scores the original event even after approval', () => {
  const steps = [...recording, { ...recording[2], expect: { ...recording[2].expect, replayed: true } }];
  assert.deepEqual(replay(steps).failures, []);
});

function throughReview() {
  const steps = [...recording];
  const add = (type, fields, expect) => {
    const revision = steps.length;
    steps.push({ request: { story: 'example', key: 'step-' + revision, revision, type, ...fields }, expect });
  };
  const hand = phase => add('handoff', { command: 'node --test', detail: 'Checked' }, { phase });
  for (const phase of ['red', 'building', 'gates', 'mutation', 'review']) hand(phase);
  return { steps, add, hand };
}

test('the fourth review return needs owner authorization under the default policy', () => {
  const { steps, add, hand } = throughReview();
  for (let i = 0; i < 3; i++) {
    add('return-to-build', { detail: 'Finding' }, { phase: 'building' });
    for (const phase of ['gates', 'mutation', 'review']) hand(phase);
  }
  add('return-to-build', { detail: 'Fourth finding' }, { reject: 'Returns from review: 3. The review round limit is 3. While still assigned, ask the owner a question with reviewLimit: true that lists the findings. One answer allows one more return.' });
  assert.deepEqual(replay(steps).failures, []);
});

test('an unchanged observation cannot claim the preceding event', () => {
  const { steps, add, hand } = throughReview();
  hand('publishing');
  const url = 'https://github.com/example/widgets/pull/1';
  add('pr-opened', { url }, { phase: 'ci' });
  const fields = { url, observation: { head: 'a'.repeat(40), status: 'passed', failedCount: 0, failures: [] } };
  add('pr-observed', fields, { phase: 'ci', type: 'pr-observed' });
  add('pr-observed', fields, { unchanged: true });
  assert.deepEqual(replay(steps).failures, []);
  steps.at(-1).expect = { phase: 'ci', type: 'pr-observed' };
  assert.equal(replay(steps).failures.length, 1);
});

const PR_URL = 'https://github.com/acme/widgets/pull/7';
const HEAD = 'c'.repeat(40);

function prReviewRecording(sendBack, answered) {
  const observation = extra => ({ url: PR_URL, observation: { head: HEAD, status: 'passed', failedCount: 0, failures: [],
    review: { approvals: [], changesRequested: [], unresolved: 0, earlier: 1, items: [], keys: [], more: false, lastActivityAt: '2026-01-01T12:00:00.000Z', ...extra } } });
  const flow = [
    ['plan', { detail: 'Plan.', comparison: false }, 'approval'], ['approve', {}, 'testing'],
    ['handoff', { detail: 'Tests.' }, 'red'], ['handoff', { detail: 'Red.', command: 't' }, 'building'],
    ['handoff', { detail: 'Green.', command: 't' }, 'gates'], ['handoff', { detail: 'Gates.', command: 't' }, 'mutation'],
    ['handoff', { detail: 'Mutants.', command: 't' }, 'review'], ['handoff', { detail: 'Reviewed.' }, 'publishing'],
    ['pr-opened', { url: PR_URL }, 'ci'], ['pr-review-start', { detail: 'One thread.' }, 'pr-review'],
    ...sendBack,
    ['handoff', { detail: 'Green.', command: 't' }, 'gates'], ['handoff', { detail: 'Gates.', command: 't' }, 'mutation'],
    ['handoff', { detail: 'Mutants.', command: 't' }, 'review'], ['handoff', { detail: 'Reviewed.' }, 'publishing'],
    ['pr-opened', { url: PR_URL }, 'ci'], ['pr-observed', observation(answered), 'ci'],
    ['pr-ready', { detail: 'Ready.', head: HEAD }, 'merge'],
  ];
  let revision = 1;
  return [recording[0], ...flow.map(([type, input, phase, reject], index) => ({
    request: { story: 'example', type, key: 'pr-' + index, revision, ...input },
    expect: reject ? { reject } : { phase, revision: ++revision, type },
  }))];
}

test('a recorded PR review return without threads still replays, and its recorded refusal still refuses', () => {
  const refused = ['return-to-build', {}, 'pr-review', 'review finding is required and must fit within 4000 characters.'];
  assert.deepEqual(replay(prReviewRecording([refused, ['return-to-build', { detail: 'Fix.' }, 'building']])).failures, []);
});

test('a recorded PR review return whose to-build thread has no id still replays', () => {
  const threads = [{ author: 'reviewer-a', path: 'src/a.mjs', line: 1, comment: 'Rename.', outcome: 'to-build' }];
  assert.deepEqual(replay(prReviewRecording([['return-to-build', { detail: 'Fix.', threads }, 'building']])).failures, []);
});

test('a recording that owes a reply and observes it replays through readiness', () => {
  const threads = [{ author: 'reviewer-a', path: 'src/a.mjs', line: 1, comment: 'Rename.', outcome: 'to-build', thread: 'PRRT_a' }];
  assert.deepEqual(replay(prReviewRecording([['return-to-build', { detail: 'Fix.', threads }, 'building']], { answered: ['PRRT_a'] })).failures, []);
});

const resent = (first, second) => {
  const steps = prReviewRecording([first, second], { answered: ['PRRT_a'] });
  const index = steps.findIndex(step => step.expect.reject);
  steps[index + 1].request.key = steps[index].request.key;
  return steps;
};

test('a recorded refusal for missing threads still refuses, also when the accepted retry reuses its key', () => {
  const refused = ['return-to-build', { detail: 'Fix.' }, 'pr-review', 'A return-to-build from pr-review takes threads, one entry for each thread the pass read.'];
  const threads = [
    { author: 'reviewer-a', path: 'src/a.mjs', line: 1, comment: 'Rename.', outcome: 'to-build', thread: 'PRRT_a' },
    { author: 'reviewer-b', path: 'src/b.mjs', line: 2, comment: 'Why?', outcome: 'replied' },
    { author: 'reviewer-c', comment: 'A conversation comment.', outcome: 'to-build' },
  ];
  const accepted = ['return-to-build', { detail: 'Fix.', threads }, 'building'];
  assert.deepEqual(replay(resent(refused, accepted)).failures, []);
  assert.deepEqual(replay(prReviewRecording([refused, accepted], { answered: ['PRRT_a'] })).failures, []);
});

test('a recorded return keeps replaying when only one of its file threads has no id', () => {
  const threads = [
    { author: 'reviewer-c', comment: 'A conversation comment.', outcome: 'to-build' },
    { author: 'reviewer-a', path: 'src/a.mjs', line: 1, comment: 'Rename.', outcome: 'to-build' },
  ];
  assert.deepEqual(replay(prReviewRecording([['return-to-build', { detail: 'Fix.', threads }, 'building']])).failures, []);
});

test('a recording that claims malformed threads were accepted reports the step and does not throw', () => {
  for (const threads of ['all', [null]]) {
    const steps = prReviewRecording([['return-to-build', { detail: 'Fix.', threads }, 'building']]);
    assert.notDeepEqual(replay(steps).failures, [], JSON.stringify(threads));
  }
});

test('a recorded refusal of a malformed thread, in the words recorded before thread ids, still refuses', () => {
  const threads = [{ author: 'reviewer-a', comment: 'Rename.', outcome: 'done' }];
  const refused = ['return-to-build', { detail: 'Fix.', threads }, 'pr-review',
    'Send threads as a list of 1 to 50, each with author, an optional path and line, comment (its first sentence, at most 300 characters) and outcome (fixed, replied, needs-owner or, on return-to-build, to-build); only a fixed thread takes commit, a hexadecimal hash.'];
  assert.deepEqual(replay(prReviewRecording([refused, ['return-to-build', { detail: 'Fix.' }, 'building']])).failures, []);
});
