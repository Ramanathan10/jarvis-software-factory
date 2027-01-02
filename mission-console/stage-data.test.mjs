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
    [{ ...finding, summary: 's'.repeat(301) }], [{ ...finding, severity: 'urgent' }], Array.from({ length: 51 }, () => finding)]) {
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
    assert.deepEqual(['counts', 'findings', 'threads', 'plan', 'summary', 'notes'].filter(key => key in event), [], event.type);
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

const summaries = {
  scout: { touches: 'The export menu and the print styles.', finding: 'The menu lives in one component.', risks: 'Long notes may split a line.' },
  testing: { new: 16, updated: 3, types: { unit: 7, integration: 8, e2e: 3, docs: 1 }, covers: 'Choosing what to export.', notCovered: 'The system save dialog.' },
  red: { asExpected: true, reason: 'The menu item does not exist yet.' },
  building: { changed: ['The note menu offers an export.', 'Long notes break between lines.'] },
  gates: { checks: [{ name: 'Lint', result: 'passed' }, { name: 'Secrets scan', result: 'failed', note: 'One key in a fixture.' }, { name: 'Type check', result: 'not-run', note: 'No types here.' }] },
  mutation: {},
  review: { verdict: 'CLEAN' },
  returned: { verdict: 'BLOCK' },
  comparison: { differs: 'The menu now offers an export.' },
  diagram: { shows: 'Where the export writer sits.' },
  publishing: { draft: true },
  'pr-review': { feedback: 'Two naming comments.' },
  retro: { lessons: ['Name the test for each layout rule.'], followups: ['Export a whole notebook.'] },
};
const notes = ['The export runs on the device only.'];

function toPlan(t, input = {}) {
  const made = begin(t);
  made.record('plan', { comparison: false, detail: 'Plan.', ...input });
  made.record('approve');
  return made;
}

function walkTo(t, phase, plan = {}) {
  const made = fixture(t);
  made.record({ story: 'one', key: 'one-start', type: 'create', title: 'One', detail: 'Brief.', branch: 'one', worktree: '/w/one', harness: 'Codex' });
  const record = (type, input = {}) => {
    const { revision } = storyOf(made);
    return made.record({ story: 'one', type, revision, key: 'one-' + revision, ...input });
  };
  const steps = [
    ['scout', () => record('handoff', { detail: 'Done.' })],
    ['planning', () => record('plan', { comparison: false, detail: 'Plan.', ...plan })],
    ['approval', () => record('approve')],
    ['testing', () => record('handoff', { detail: 'Done.' })],
    ['red', () => record('handoff', { detail: 'Done.', command: 'npm test' })],
    ['building', () => record('handoff', { detail: 'Done.', command: 'npm test' })],
    ['gates', () => record('handoff', { detail: 'Done.', command: 'npm test' })],
    ['mutation', () => record('handoff', { detail: 'Done.', command: 'npx stryker run' })],
    ['review', () => record('handoff', { detail: 'Done.' })],
    ['comparison', () => {
      record('question', { question: 'look', comparison: true, prompt: 'Does it look right?', options: ['Accept', 'Request changes'], recommended: 0 });
      record('answer', { question: 'look', answer: 0 });
      record('handoff', { detail: 'Accepted.' });
    }],
    ['publishing', () => record('pr-opened', { url: PR })],
  ];
  for (const [at, step] of steps) {
    if (storyOf(made).phase === (phase === 'diagram' ? 'publishing' : phase)) break;
    if (storyOf(made).phase === at) step();
  }
  if (phase === 'diagram') record('diagram-start', { detail: 'The export writer.' });
  if (phase === 'pr-review') record('pr-review-start', { detail: 'Two new threads.' });
  if (phase === 'retro') record('merged', { detail: 'Merged.' });
  assert.equal(storyOf(made).phase, phase);
  return { store: made, record };
}

const ending = {
  scout: ['handoff', {}],
  testing: ['handoff', {}],
  red: ['handoff', { command: 'npm test' }],
  building: ['handoff', { command: 'npm test' }],
  gates: ['handoff', { command: 'npm test' }],
  mutation: ['handoff', { command: 'npx stryker run' }],
  review: ['handoff', {}],
  comparison: ['handoff', {}],
  diagram: ['handoff', {}],
  publishing: ['pr-opened', { url: PR }],
  'pr-review': ['handoff', {}],
  retro: ['handoff', {}],
};

function reach(t, phase) {
  const made = walkTo(t, phase, { comparison: ['comparison', 'publishing', 'diagram', 'pr-review', 'retro'].includes(phase), ...(phase === 'diagram' ? { diagram: 'The export writer.' } : {}) });
  if (phase === 'comparison') {
    made.record('question', { question: 'look', comparison: true, prompt: 'Does it look right?', options: ['Accept', 'Request changes'], recommended: 0 });
    made.record('answer', { question: 'look', answer: 0 });
  }
  return made;
}

const send = (made, phase, extra, type = ending[phase][0]) => made.record(type, { detail: 'Done.', ...ending[phase][1], ...extra });
const because = (...patterns) => error => error.status === 400 && !/does not take/.test(error.message) && patterns.every(pattern => pattern.test(error.message));

for (const phase of Object.keys(ending)) {
  test('the ' + phase + ' stage keeps its summary and notes on the event that ends it, never on the story', t => {
    const made = reach(t, phase);
    send(made, phase, { summary: summaries[phase], notes });
    assert.deepEqual(last(made.store).summary, summaries[phase]);
    assert.deepEqual(last(made.store).notes, notes);
    assert.equal(storyOf(made.store).summary, undefined);
    assert.equal(storyOf(made.store).notes, undefined);
    assert.notEqual(storyOf(made.store).phase, phase);
  });
}

test('a plan takes notes alone', t => {
  const { store, record } = begin(t);
  record('plan', { comparison: false, detail: 'Plan.', notes });
  assert.deepEqual(last(store).notes, notes);
  assert.equal(storyOf(store).notes, undefined);
});

test('a plan takes no summary', t => {
  const { store, record } = begin(t);
  assert.throws(() => record('plan', { comparison: false, detail: 'Plan.', summary: summaries.scout }), error => error.status === 400);
  record('plan', { comparison: false, detail: 'Plan.', notes: [] });
  assert.equal(storyOf(store).phase, 'approval');
});

test('a review return keeps its verdict, with the severity of each finding', t => {
  const made = reach(t, 'review');
  const findings = ['critical', 'high', 'medium', 'low'].map(severity => ({ ...finding, severity }));
  made.record('return-to-build', { detail: 'Fix.', summary: { verdict: 'CONCERNS' }, findings });
  assert.deepEqual(last(made.store).summary, { verdict: 'CONCERNS' });
  assert.deepEqual(last(made.store).findings, findings);
});

test('a review handoff accepts APPROVE, and ACCEPTED only with the findings left open', t => {
  const approve = reach(t, 'review');
  send(approve, 'review', { summary: { verdict: 'APPROVE' } });
  assert.deepEqual(last(approve.store).summary, { verdict: 'APPROVE' });
  const made = reach(t, 'review');
  for (const findings of [undefined, []]) {
    assert.throws(() => send(made, 'review', { summary: { verdict: 'ACCEPTED' }, ...(findings ? { findings } : {}) }), because(/findings/i));
  }
  send(made, 'review', { summary: { verdict: 'ACCEPTED' }, findings: [{ ...finding, severity: 'low' }] });
  assert.deepEqual(last(made.store).findings, [{ ...finding, severity: 'low' }]);
});

test('a finding severity outside critical, high, medium and low is refused', t => {
  const made = reach(t, 'review');
  assert.throws(() => made.record('return-to-build', { detail: 'Fix.', findings: [{ ...finding, severity: 'urgent' }] }), because(/severity|findings/i));
  made.record('return-to-build', { detail: 'Fix.', findings: [{ ...finding, severity: 'low' }] });
  assert.equal(last(made.store).findings[0].severity, 'low');
});

test('a failed run keeps its own numbers on the way back', t => {
  for (const [phase, type, counts] of [['gates', 'return-to-build', { passed: 4, failed: 2 }], ['gates', 'return-to-testing', { passed: 4, failed: 2 }], ['mutation', 'return-to-testing', { killed: 3, total: 5 }]]) {
    const made = reach(t, phase);
    const summary = summaries[phase];
    made.record(type, { detail: 'Back.', summary, notes, counts });
    assert.deepEqual(last(made.store).counts, counts, phase + ' ' + type);
    assert.deepEqual(last(made.store).summary, summary);
    assert.deepEqual(last(made.store).notes, notes);
    const skipped = reach(t, phase);
    skipped.record(type, { detail: 'Back.', notRun: 'The tool would not start.' });
    assert.equal(last(skipped.store).notRun, 'The tool would not start.');
  }
});

test('a return with no summary of its own takes none', t => {
  for (const [phase, type] of [['building', 'return-to-testing'], ['publishing', 'return-to-build'], ['comparison', 'return-to-build']]) {
    const made = reach(t, phase);
    assert.throws(() => made.record(type, { detail: 'Back.', summary: summaries.building }), because(/summary/i), phase);
    assert.equal(storyOf(made.store).phase, phase);
  }
});

test('a merged retro keeps the summary on the release-worker that ends it', t => {
  const made = reach(t, 'retro');
  made.record('assign-worker', { session: 'retro-session' });
  const assignment = storyOf(made.store).worker.id;
  made.record('release-worker', { assignment, detail: 'Retro done.', summary: summaries.retro, notes });
  assert.deepEqual(last(made.store).summary, summaries.retro);
  assert.deepEqual(last(made.store).notes, notes);
});

test('a release-worker outside a merged retro takes no summary', t => {
  const made = reach(t, 'testing');
  made.record('assign-worker', { session: 'tester-session' });
  const assignment = storyOf(made.store).worker.id;
  assert.throws(() => made.record('release-worker', { assignment, detail: 'Released.', summary: summaries.testing }), because(/summary/i));
});

const long = 'x'.repeat(301);
const malformed = {
  scout: [['touches', 'finding', 'risks'], [{ ...summaries.scout, risks: undefined }, { ...summaries.scout, extra: 'x' }, { ...summaries.scout, finding: 7 }, { ...summaries.scout, touches: long }, summaries.red]],
  testing: [['new', 'updated', 'types', 'covers'], [{ ...summaries.testing, new: '16' }, { ...summaries.testing, updated: -1 }, { ...summaries.testing, new: 1.5 },
    { ...summaries.testing, types: { unit: 19 } }, { ...summaries.testing, types: { unit: 1, integration: 0, e2e: 0, docs: 0 } }, { ...summaries.testing, covers: undefined }, { ...summaries.testing, notCovered: long }]],
  red: [['asExpected', 'reason'], [{ ...summaries.red, asExpected: 'yes' }, { asExpected: true }, { ...summaries.red, reason: long }]],
  building: [['changed'], [{ changed: [] }, { changed: 'One.' }, { changed: ['a', 'b', 'c', 'd'] }, { changed: [long] }, {}]],
  gates: [['checks'], [{}, { checks: Array.from({ length: 9 }, () => ({ name: 'Lint', result: 'passed' })) }, { checks: [{ name: 'Lint', result: 'ok' }] },
    { checks: [{ name: 'Lint', result: 'failed' }] }, { checks: [{ name: 'Lint', result: 'not-run' }] }, { checks: [{ result: 'passed' }] }, { checks: [{ name: long, result: 'passed' }] },
    { checks: [{ name: 'Lint', result: 'passed', extra: 1 }] }]],
  mutation: [[], [{ killed: 3 }]],
  review: [['verdict'], [{}, { verdict: 'PASS' }, { verdict: 'BLOCK' }, { verdict: 'CONCERNS' }]],
  comparison: [['differs'], [{}, { differs: long }]],
  diagram: [['shows'], [{}, { shows: 7 }]],
  publishing: [['draft'], [{}, { draft: 'yes' }, { draft: true, extra: 1 }]],
  'pr-review': [['feedback'], [{}, { feedback: long }]],
  retro: [['lessons', 'followups'], [{ lessons: [] }, { lessons: Array.from({ length: 6 }, () => 'a'), followups: [] }, { lessons: [], followups: [long] }]],
};

for (const [phase, [fields, bad]] of Object.entries(malformed)) {
  test('a wrong ' + phase + ' summary is refused, naming the shape, and the story stays', t => {
    const made = reach(t, phase);
    for (const summary of [...bad, 'Done.', null, []]) {
      assert.throws(() => send(made, phase, { summary }), because(/summary/i, ...fields.map(field => new RegExp(field))), JSON.stringify(summary)?.slice(0, 100));
    }
    assert.equal(storyOf(made.store).phase, phase);
    send(made, phase, { summary: summaries[phase] });
  });
}

test('a review return refuses a passing verdict', t => {
  const made = reach(t, 'review');
  for (const verdict of ['CLEAN', 'APPROVE', 'ACCEPTED']) {
    assert.throws(() => made.record('return-to-build', { detail: 'Fix.', summary: { verdict }, findings: [finding] }), because(/verdict/));
  }
});

test('notes without a summary, or in the wrong shape, are refused', t => {
  const made = reach(t, 'testing');
  assert.throws(() => send(made, 'testing', { notes }), because(/summary/i));
  for (const bad of ['One.', [1], [''], [long], ['a', 'b', 'c', 'd']]) {
    assert.throws(() => send(made, 'testing', { summary: summaries.testing, notes: bad }), because(/notes/i), JSON.stringify(bad).slice(0, 60));
  }
  send(made, 'testing', { summary: summaries.testing, notes: ['a'.repeat(300), 'b', 'c'] });
  assert.equal(last(made.store).notes.length, 3);
});

const traces = ['Fixed in abc1234.', 'Head ' + 'a1'.repeat(32) + ' passed.', 'See event 22629.', 'Approved at seq 7.'];

test('summary and notes text holding a commit hash or an event number is refused', t => {
  const made = reach(t, 'testing');
  for (const text of traces) {
    for (const extra of [{ summary: { ...summaries.testing, covers: text } }, { summary: { ...summaries.testing, notCovered: text } }, { summary: summaries.testing, notes: [text] }]) {
      assert.throws(() => send(made, 'testing', extra), because(/hash|event|commit/i), text);
    }
  }
  send(made, 'testing', { summary: { ...summaries.testing, covers: 'A defaced facade, 1234567 rows, abc123 and the events handler.' } });
  assert.equal(storyOf(made.store).phase, 'red');
});

test('the checks, notes, notRun and findings sent with a summary are held to the same wording', t => {
  const gates = reach(t, 'gates');
  assert.throws(() => send(gates, 'gates', { summary: { checks: [{ name: 'Lint', result: 'failed', note: traces[0] }] } }), because(/hash|event|commit/i));
  assert.throws(() => gates.record('return-to-build', { detail: 'Back.', summary: summaries.gates, notRun: traces[0] }), because(/hash|event|commit/i));
  const review = reach(t, 'review');
  assert.throws(() => review.record('return-to-build', { detail: 'Back.', summary: summaries.returned, findings: [{ ...finding, summary: traces[2] }] }), because(/hash|event|commit/i));
  review.record('return-to-build', { detail: 'Back.', findings: [{ ...finding, summary: traces[0] }] });
  assert.equal(last(review.store).findings[0].summary, traces[0]);
});

const observed = (checks, extra = {}) => ({ url: PR, observation: { head: 'a'.repeat(40), status: 'passed', failedCount: 0, failures: [], checks, ...extra } });

test('the store keeps the observed checks, and a change only to the list is recorded without waking Jarvis', t => {
  const made = reach(t, 'publishing');
  made.record('pr-opened', { detail: 'Opened.', url: PR });
  const observe = input => made.store.record({ story: 'one', type: 'pr-observed', revision: storyOf(made.store).revision, key: 'seen-' + storyOf(made.store).revision, ...input });
  const first = [{ name: 'Tests (linux)', result: 'passed' }];
  observe(observed(first));
  assert.deepEqual(storyOf(made.store).prObservation.checks, first);
  const second = [...first, { name: 'Tests (windows)', result: 'passed' }];
  const changed = observe(observed(second, { moreChecks: 2 }));
  assert.equal(changed.unchanged, undefined);
  assert.ok(!changed.wake, 'a changed check list alone woke Jarvis');
  assert.deepEqual(storyOf(made.store).prObservation.checks, second);
  assert.equal(storyOf(made.store).prObservation.moreChecks, 2);
  assert.deepEqual(observe(observed(second, { moreChecks: 2 })), { unchanged: true });
});

test('a malformed check list is not stored', t => {
  const made = reach(t, 'publishing');
  made.record('pr-opened', { detail: 'Opened.', url: PR });
  const observe = checks => () => made.store.record({ story: 'one', type: 'pr-observed', revision: storyOf(made.store).revision, key: 'seen-bad', ...observed(checks) });
  for (const checks of ['x', [{ name: 'A', result: 'ok' }], [{ result: 'passed' }], [{ name: 'n'.repeat(101), result: 'passed' }], Array.from({ length: 31 }, (_, n) => ({ name: 'c' + n, result: 'passed' }))]) {
    assert.throws(observe(checks), { status: 400 }, JSON.stringify(checks).slice(0, 80));
  }
});

const says = message => error => error.status === 400 && error.message === message;
const notTaken = (type, phase) => says('No summary or notes are taken by ' + type + ' in ' + phase + '.');

function watching(t) {
  const made = reach(t, 'publishing');
  made.record('pr-opened', { detail: 'Opened.', url: PR });
  let sent = 0;
  const observe = (checks, extra) => made.store.record({ story: 'one', type: 'pr-observed', revision: storyOf(made.store).revision, key: 'watched-' + ++sent, ...observed(checks, extra) });
  return { ...made, observe };
}

test('the store takes a list of 30 checks, skipped ones among them', t => {
  const { store, observe } = watching(t);
  const checks = Array.from({ length: 30 }, (_, n) => ({ name: 'c' + n, result: n ? 'passed' : 'skipped' }));
  observe(checks);
  assert.deepEqual(storyOf(store).prObservation.checks, checks);
});

test('one bad check or a bad count of further checks refuses the observation, saying which', t => {
  const { store, observe } = watching(t);
  const good = { name: 'Lint', result: 'passed' };
  assert.throws(() => observe([good, { name: 'Tests', result: 'ok' }]), says('Supply a valid check list.'));
  for (const moreChecks of [-1, 1.5, '2', null]) {
    assert.throws(() => observe([good], { moreChecks }), says('Supply a valid count of further checks.'), String(moreChecks));
  }
  assert.equal(storyOf(store).prObservation, undefined);
});

test('a gates summary takes 8 checks or none, and one bad check among good ones refuses it', t => {
  const made = reach(t, 'gates');
  const good = { name: 'Lint', result: 'passed' };
  assert.throws(() => send(made, 'gates', { summary: { checks: [good, { name: 'Types', result: 'ok' }] } }), because(/checks/));
  const checks = Array.from({ length: 8 }, () => good);
  send(made, 'gates', { summary: { checks } });
  assert.deepEqual(last(made.store).summary, { checks });
  const none = reach(t, 'gates');
  send(none, 'gates', { summary: { checks: [] } });
  assert.deepEqual(last(none.store).summary, { checks: [] });
});

test('a mutation summary that is not an object is refused, naming the empty shape', t => {
  const made = reach(t, 'mutation');
  for (const summary of [true, 7]) {
    assert.throws(() => send(made, 'mutation', { summary }), says('Send the mutation summary with no fields: send {}. Every text field is at most 300 characters.'), String(summary));
  }
  assert.equal(storyOf(made.store).phase, 'mutation');
});

test('notes in the wrong shape are refused, saying what to send', t => {
  const made = reach(t, 'testing');
  assert.throws(() => send(made, 'testing', { summary: summaries.testing, notes: 'One.' }), says('Send notes as 0 to 3 strings of at most 300 characters each.'));
});

test('pr-opened outside publishing takes no summary', t => {
  const made = reach(t, 'testing');
  assert.throws(() => made.record('pr-opened', { url: PR, summary: summaries.publishing }), notTaken('pr-opened', 'testing'));
});

test('a handoff from publishing takes no summary', t => {
  const made = reach(t, 'publishing');
  assert.throws(() => made.record('handoff', { detail: 'Done.', summary: summaries.publishing }), notTaken('handoff', 'publishing'));
});

test('a release-worker takes a retro summary only in a retro whose pull request has merged', t => {
  const open = walkTo(t, 'publishing');
  open.record('pr-opened', { url: PR });
  open.record('retro-start', { detail: 'Looking back.' });
  open.record('assign-worker', { session: 'retro-session' });
  assert.throws(() => open.record('release-worker', { assignment: storyOf(open.store).worker.id, detail: 'Released.', summary: summaries.retro }), notTaken('release-worker', 'retro'));
  const waiting = reach(t, 'retro');
  waiting.record('lesson-pr', { by: 'jarvis', url: 'https://github.com/acme/skills/pull/31' });
  waiting.record('handoff', { detail: 'Lessons filed.' });
  assert.equal(storyOf(waiting.store).phase, 'lessons');
  waiting.record('assign-worker', { session: 'later-session' });
  assert.throws(() => waiting.record('release-worker', { assignment: storyOf(waiting.store).worker.id, detail: 'Released.', summary: summaries.retro }), notTaken('release-worker', 'lessons'));
});

test('a return from PR review keeps the feedback summary', t => {
  const made = reach(t, 'pr-review');
  made.record('return-to-build', { detail: 'Fix.', summary: summaries['pr-review'], threads: [thread] });
  assert.deepEqual(last(made.store).summary, summaries['pr-review']);
  assert.equal(storyOf(made.store).phase, 'building');
});

test('a hash that starts with a digit and an event number written without one space are refused', t => {
  const made = reach(t, 'testing');
  for (const text of ['Head 1234abc passed.', 'See event22629.', 'See event  7.', 'Approved at seq#7.']) {
    assert.throws(() => send(made, 'testing', { summary: summaries.testing, notes: [text] }), because(/hashes and event numbers/), text);
  }
});

test('reusedPass is kept on a mutation handoff and refused anywhere else', t => {
  const { store, record } = toGates(t);
  const reusedPass = 'b'.repeat(40);
  const refusal = says('Only a mutation handoff takes reusedPass.');
  assert.throws(() => record('handoff', { detail: 'Gates passed.', command: 'npm test', reusedPass }), refusal);
  assert.equal(storyOf(store).phase, 'gates');
  record('handoff', { detail: 'Gates passed.', command: 'npm test' });
  record('handoff', { detail: 'Unchanged.', command: 'npx stryker run', reusedPass });
  assert.equal(last(store).reusedPass, reusedPass);
  assert.equal(storyOf(store).phase, 'review');
});
