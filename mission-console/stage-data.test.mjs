import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openScoutStore as openStore } from '../e2e/scout-story.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'stage-data-'));
  const store = openStore(join(directory, 'stories.db'));
  t.after(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return store;
}

const PR = 'https://github.com/acme/widgets/pull/7';
const storyOf = store => store.snapshot()[0];
const last = store => store.history('one')[0];
const refused = pattern => error => error.status === 400 && pattern.test(error.message);

function begin(t) {
  const store = fixture(t);
  store.record({ story: 'one', key: 'one-start', type: 'create', title: 'One', detail: 'Brief.', branch: 'one', worktree: '/w/one', harness: 'Codex' });
  const record = (type, input = {}) => {
    const { revision } = storyOf(store);
    return store.record({ story: 'one', type, revision, key: 'one-' + revision, ...input });
  };
  record('handoff', { detail: 'Context pack ready.' });
  return { store, record };
}

function toGates(t) {
  const made = begin(t);
  const { record } = made;
  record('plan', { comparison: false, detail: 'Plan.' });
  record('approve');
  record('handoff', { detail: 'Tests ready.' });
  record('handoff', { detail: 'Valid red.', command: 'npm test' });
  record('handoff', { detail: 'Verified green.', command: 'npm test' });
  return made;
}

function toReview(t) {
  const made = toGates(t);
  made.record('handoff', { detail: 'Gates passed.', command: 'npm test' });
  made.record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  return made;
}

function toPrReview(t) {
  const made = toReview(t);
  made.record('handoff', { detail: 'Reviewed.' });
  made.record('pr-opened', { url: PR });
  made.record('pr-review-start', { detail: 'Two new threads.' });
  return made;
}

const finding = { kind: 'bug', path: 'src/export.mjs', line: 42, summary: 'An empty list exports a header twice.' };
const thread = { author: 'reviewer-a', path: 'src/export.mjs', line: 7, comment: 'Rename this helper.', outcome: 'replied' };

test('a gates handoff keeps the test counts it carries on its event', t => {
  const { store, record } = toGates(t);
  record('handoff', { detail: 'Gates passed.', command: 'npm test', counts: { passed: 412, failed: 0 } });
  assert.equal(storyOf(store).phase, 'mutation');
  assert.deepEqual(last(store).counts, { passed: 412, failed: 0 });
  assert.equal(last(store).detail, 'Gates passed.');
  assert.equal(last(store).command, 'npm test');
});

test('a mutation handoff keeps the mutant counts it carries on its event', t => {
  const { store, record } = toGates(t);
  record('handoff', { detail: 'Gates passed.', command: 'npm test' });
  record('handoff', { detail: 'Three explained.', command: 'npx stryker run', counts: { killed: 57, total: 60 } });
  assert.equal(storyOf(store).phase, 'review');
  assert.deepEqual(last(store).counts, { killed: 57, total: 60 });
});

test('counts that are not whole numbers for the phase are refused, and the story stays where it was', t => {
  const { store, record } = toGates(t);
  const gates = counts => () => record('handoff', { detail: 'Gates passed.', command: 'npm test', counts });
  for (const counts of [7, null, [], {}, { passed: 1 }, { failed: 0 }, { passed: -1, failed: 0 }, { passed: 1.5, failed: 0 }, { passed: '4', failed: 0 },
    { passed: 4, failed: 0, skipped: 1 }, { killed: 5, total: 6 }, { passed: 4, failed: 0, killed: 5, total: 6 }]) {
    assert.throws(gates(counts), refused(/^Send gates counts as passed and failed, each a whole number\.$/), JSON.stringify(counts));
  }
  assert.equal(storyOf(store).phase, 'gates');
  record('handoff', { detail: 'Gates passed.', command: 'npm test' });
  const mutation = counts => () => record('handoff', { detail: 'No survivors.', command: 'npx stryker run', counts });
  for (const counts of [{ killed: 5 }, { total: 5 }, { killed: 7, total: 6 }, { killed: -1, total: 6 }, { passed: 4, failed: 0 }, { killed: 5, total: 6, passed: 1 }]) {
    assert.throws(mutation(counts), refused(/^Send mutation counts as killed and total, each a whole number, with killed no more than total\.$/), JSON.stringify(counts));
  }
  assert.equal(storyOf(store).phase, 'mutation');
  record('handoff', { detail: 'No mutants on changed lines.', command: 'npx stryker run', counts: { killed: 0, total: 0 } });
  assert.deepEqual(last(store).counts, { killed: 0, total: 0 });
});

test('a gates or mutation handoff keeps the reason its checks did not run', t => {
  const { store, record } = toGates(t);
  record('handoff', { detail: 'Not run.', command: 'npm test', notRun: ' The owner declined the run. ' });
  assert.equal(storyOf(store).phase, 'mutation');
  assert.equal(last(store).notRun, 'The owner declined the run.');
  assert.equal(storyOf(store).notRun, undefined);
  record('handoff', { detail: 'Not run.', command: 'npm test', notRun: 'Docs only.' });
  assert.equal(storyOf(store).phase, 'review');
  assert.equal(last(store).notRun, 'Docs only.');
});

test('notRun is refused without a reason, beside counts, and from any other phase', t => {
  const { store, record } = toGates(t);
  const send = extra => () => record('handoff', { detail: 'Gates.', command: 'npm test', ...extra });
  for (const notRun of [true, null, '', ' ', 7, 'x'.repeat(301)]) {
    assert.throws(send({ notRun }), refused(/^Send notRun as the reason the tests or mutants did not run, at most 300 characters\.$/), JSON.stringify(notRun));
  }
  assert.throws(send({ notRun: 'Docs only.', counts: { passed: 1, failed: 0 } }), refused(/^Send counts or notRun, not both\.$/));
  assert.equal(storyOf(store).phase, 'gates');
  const other = toReview(t);
  assert.throws(() => other.record('handoff', { detail: 'Reviewed.', notRun: 'Docs only.' }), refused(/^Only a handoff from gates or mutation takes notRun\.$/));
  assert.equal(storyOf(other.store).phase, 'review');
});

test('counts are refused on a handoff from a phase other than gates and mutation', t => {
  const { store, record } = begin(t);
  record('plan', { comparison: false, detail: 'Plan.' });
  record('approve');
  assert.throws(() => record('handoff', { detail: 'Tests ready.', counts: { passed: 1, failed: 0 } }), refused(/^Only a handoff from gates or mutation takes counts\.$/));
  assert.equal(storyOf(store).phase, 'testing');
});

test('a review return keeps its findings on the event, and its detail and round count are as before', t => {
  const { store, record } = toReview(t);
  const second = { kind: 'test-gap', path: ' test/export.test.mjs ', summary: ' No test covers an empty list. ' };
  record('return-to-build', { detail: 'Two findings to fix.', findings: [finding, second] });
  const story = storyOf(store);
  assert.equal(story.phase, 'building');
  assert.equal(story.reviewRounds, 1);
  assert.equal(story.findings, undefined);
  assert.equal(last(store).detail, 'Two findings to fix.');
  assert.deepEqual(last(store).findings, [finding, { kind: 'test-gap', path: 'test/export.test.mjs', summary: 'No test covers an empty list.' }]);
});

test('every finding kind is accepted', t => {
  const { store, record } = toReview(t);
  const kinds = ['bug', 'test-gap', 'security', 'instruction', 'docs', 'other'];
  record('return-to-build', { detail: 'Findings.', findings: kinds.map(kind => ({ ...finding, kind })) });
  assert.deepEqual(last(store).findings.map(item => item.kind), kinds);
});

test('a malformed finding refuses the return, naming the shape', t => {
  const { store, record } = toReview(t);
  const send = findings => () => record('return-to-build', { detail: 'Findings.', findings });
  const shape = refused(/^Send findings as a list of 1 to 50, each with kind \(bug, test-gap, security, instruction, docs or other\), path, an optional line and a one-sentence summary of at most 300 characters\.$/);
  for (const findings of ['x', {}, [], [null], ['x'], [{ ...finding, kind: 'nit' }], [{ ...finding, kind: undefined }], [{ ...finding, path: '' }], [{ ...finding, path: 7 }],
    [{ ...finding, path: 'p'.repeat(501) }], [{ ...finding, line: 0 }], [{ ...finding, line: 1.5 }], [{ ...finding, line: '4' }], [{ ...finding, summary: ' ' }],
    [{ ...finding, summary: 's'.repeat(301) }], [{ ...finding, severity: 'high' }], Array.from({ length: 51 }, () => finding)]) {
    assert.throws(send(findings), shape, JSON.stringify(findings).slice(0, 80));
  }
  assert.equal(storyOf(store).phase, 'review');
  assert.equal(storyOf(store).reviewRounds, undefined);
  record('return-to-build', { detail: 'Findings.', findings: Array.from({ length: 50 }, () => finding) });
  assert.equal(last(store).findings.length, 50);
});

test('findings are refused on a return from a phase other than review', t => {
  const { store, record } = toGates(t);
  assert.throws(() => record('return-to-build', { detail: 'Lint failed.', findings: [finding] }), refused(/^Only a return-to-build from review takes findings\.$/));
  assert.equal(storyOf(store).phase, 'gates');
});

test('a PR review handoff keeps its threads on the event', t => {
  const { store, record } = toPrReview(t);
  const fixed = { author: 'bot-a', comment: 'Unused import.', outcome: 'fixed', commit: 'abc1234' };
  const owner = { author: ' reviewer-b ', path: ' docs/guide.md ', comment: ' Is this the right default? ', outcome: 'needs-owner' };
  record('handoff', { detail: 'Three threads settled.', threads: [thread, fixed, owner], seen: ['PRRT_1'] });
  assert.equal(storyOf(store).phase, 'ci');
  assert.equal(storyOf(store).prReview.detail, 'Three threads settled.');
  assert.deepEqual(storyOf(store).prSeen, ['PRRT_1']);
  assert.deepEqual(last(store).threads, [thread, fixed, { author: 'reviewer-b', path: 'docs/guide.md', comment: 'Is this the right default?', outcome: 'needs-owner' }]);
});

test('a PR review return keeps its threads on the event, with the ones going back to build', t => {
  const { store, record } = toPrReview(t);
  const going = { ...thread, outcome: 'to-build', thread: 'PRRT_1' };
  record('return-to-build', { detail: 'Rename the helper.', threads: [going, thread] });
  assert.equal(storyOf(store).phase, 'building');
  assert.equal(storyOf(store).reviewRounds, undefined);
  assert.deepEqual(last(store).threads, [going, thread]);
});

test('a malformed thread refuses the event, naming the shape', t => {
  const { store, record } = toPrReview(t);
  const shape = refused(/^Send threads as a list of 1 to 50, each with author, an optional path and line, comment \(its first sentence, at most 300 characters\) and outcome \(fixed, replied, needs-owner or, on return-to-build, to-build\); only a fixed thread takes commit, a hexadecimal hash\.$/);
  const bad = ['x', {}, [], [null], [{ ...thread, author: '' }], [{ ...thread, author: 'a'.repeat(101) }], [{ ...thread, path: '' }], [{ ...thread, path: 7 }],
    [{ ...thread, line: 0 }], [{ ...thread, line: 3, path: undefined }], [{ ...thread, comment: '' }], [{ ...thread, comment: 'c'.repeat(301) }],
    [{ ...thread, outcome: 'done' }], [{ ...thread, outcome: undefined }], [{ ...thread, commit: 'abc1234' }], [{ ...thread, outcome: 'fixed', commit: 'not-a-hash' }],
    [{ ...thread, outcome: 'fixed', commit: 'abc123' }], [{ ...thread, outcome: 'fixed', commit: ['abc1234'] }], [{ ...thread, outcome: 'fixed', commit: 'a'.repeat(65) }], [{ ...thread, url: PR }], Array.from({ length: 51 }, () => thread)];
  for (const threads of bad) {
    assert.throws(() => record('handoff', { detail: 'Settled.', threads }), shape, JSON.stringify(threads).slice(0, 80));
    assert.throws(() => record('return-to-build', { detail: 'Fix.', threads }), shape, JSON.stringify(threads).slice(0, 80));
  }
  assert.throws(() => record('handoff', { detail: 'Settled.', threads: [{ ...thread, outcome: 'to-build' }] }), shape);
  assert.equal(storyOf(store).phase, 'pr-review');
  record('handoff', { detail: 'Settled.', threads: [{ ...thread, outcome: 'fixed' }, { ...thread, outcome: 'fixed', commit: 'A'.repeat(64) }] });
  assert.deepEqual(last(store).threads.map(item => item.commit), [undefined, 'A'.repeat(64)]);
});

test('threads are refused outside PR review', t => {
  const { store, record } = toReview(t);
  assert.throws(() => record('return-to-build', { detail: 'Fix.', threads: [thread] }), refused(/^Only a handoff or return-to-build from pr-review takes threads\.$/));
  assert.throws(() => record('handoff', { detail: 'Reviewed.', threads: [thread] }), refused(/^Only a handoff or return-to-build from pr-review takes threads\.$/));
  assert.equal(storyOf(store).phase, 'review');
});

test('events recorded without the new fields carry none of them', t => {
  const { store, record } = toPrReview(t);
  record('handoff', { detail: 'Settled.' });
  for (const event of store.history('one')) {
    assert.deepEqual(['counts', 'findings', 'threads', 'plan'].filter(key => key in event), [], event.type);
  }
});

test('the store lists every plan a story submitted, oldest first, with the event it came in', t => {
  const { store, record } = begin(t);
  assert.deepEqual(store.planVersions('one'), []);
  record('plan', { comparison: false, detail: ' First plan. ' });
  record('plan-feedback', { note: 'Smaller, please.' });
  record('plan', { comparison: true, detail: 'Second plan.' });
  record('approve');
  const plans = store.history('one').filter(event => event.type === 'plan').map(event => event.seq).reverse();
  assert.deepEqual(store.planVersions('one'), [{ seq: plans[0], text: 'First plan.' }, { seq: plans[1], text: 'Second plan.' }]);
  assert.equal(storyOf(store).plan, 'Second plan.');
  assert.throws(() => store.planVersions('missing'), { status: 404 });
  assert.throws(() => store.planVersions('../x'), { status: 400 });
});

test('REPLY-33: a thread sent back for a fix keeps its id on the event', t => {
  const { store, record } = toPrReview(t);
  const going = { ...thread, outcome: 'to-build', thread: 'PRRT_kwDOAbc123' };
  const comment = { author: 'reviewer-b', comment: 'A conversation comment.', outcome: 'to-build' };
  record('return-to-build', { detail: 'Rename the helper.', threads: [going, comment] });
  assert.deepEqual(last(store).threads, [going, comment]);
});
