import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { serve } from './jarvis.mjs';
import * as storeModule from './store.mjs';
import { openScoutStore as openStore } from '../e2e/scout-story.mjs';
import { githubPr, readGitHubPr, summarizePr, waitForAny, waitForWake, watchOnce } from './watcher.mjs';

const BACK = [{ author: 'reviewer-a', comment: 'Please change this.', outcome: 'to-build' }];

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'jarvis-console-'));
  const path = join(directory, 'stories.db');
  const stores = [];
  t.after(() => {
    stores.forEach(store => store.close());
    rmSync(directory, { recursive: true, force: true });
  });
  const open = () => {
    const store = openStore(path);
    stores.push(store);
    Object.defineProperty(store, 'dbPath', { value: path });
    return store;
  };
  return open;
}

function setChoice(store, id, value) {
  const raw = new DatabaseSync(store.dbPath);
  const row = raw.prepare('SELECT state FROM stories WHERE id = ?').get(id);
  const state = JSON.parse(row.state);
  if (value === undefined) delete state.comparisonRequested;
  else state.comparisonRequested = value;
  raw.prepare('UPDATE stories SET state = ? WHERE id = ?').run(JSON.stringify(state), id);
  raw.close();
}

function start(store, story, harness = 'Codex') {
  const created = store.record({
    story, key: story + '-start', type: 'create', title: 'Implement ' + story,
    detail: 'Use an isolated branch.', branch: story, worktree: '/worktrees/' + story, harness,
  });
  store.record({ story, key: story + '-scout', type: 'handoff', revision: created.revision, detail: 'Context pack ready.' });
  return created;
}

test('a created story records that it started in planning', t => {
  const store = storeModule.openStore(':memory:');
  t.after(() => store.close());
  store.record({ story: 'new', key: 'new-start', type: 'create', title: 'T', detail: 'Brief.', branch: 'b', worktree: '/w', harness: 'Codex' });
  assert.equal(store.snapshot()[0].startPhase, 'planning');
});

function writer(store, story) {
  return (type, input = {}) => {
    const { revision } = store.snapshot().find(item => item.id === story);
    return store.record({ story, type, revision, key: story + '-' + revision, ...input });
  };
}

test('the wait across every story ends on the owner\'s decision when the story has no worker to receive it', async t => {
  const store = fixture(t)();
  start(store, 'one');
  const record = writer(store, 'one');
  const ask = { question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 };
  const assigned = record('assign-worker', { session: 'session-one' });
  record('release-worker', { assignment: 'one-' + (assigned.revision - 1), detail: 'Stopped at a blocker.' });
  const question = record('question', ask);
  const answer = record('answer', { question: 'scope', answer: 0 });
  assert.deepEqual((await waitForAny(store, { after: question.seq, seconds: 0 })).map(event => [event.type, event.seq]), [['answer', answer.seq]]);

  record('assign-worker', { session: 'session-two' });
  assert.deepEqual(await waitForAny(store, { after: question.seq, seconds: 0 }), []);
});

test('each time a worker releases before its question, the wait ends on that answer alone', async t => {
  const store = fixture(t)();
  start(store, 'one');
  const record = writer(store, 'one');
  let heard = store.pending().at(-1).seq;
  for (const blocker of ['bash', 'java']) {
    record('assign-worker', { session: 'session-' + blocker });
    assert.deepEqual(await waitForAny(store, { after: heard, seconds: 0 }), [], 'an earlier answer is the replacement\'s to take');
    record('release-worker', { assignment: store.snapshot()[0].worker.id, detail: 'Stopped at the ' + blocker + ' blocker.' });
    const question = record('question', { question: blocker, prompt: 'Repair ' + blocker + '?', options: ['Yes', 'Hold'], recommended: 0 });
    const answer = record('answer', { question: blocker, answer: 0 });
    assert.deepEqual((await waitForAny(store, { after: question.seq, seconds: 0 })).map(event => [event.type, event.seq]), [['answer', answer.seq]]);
    heard = question.seq;
  }
});

test('the wait across every story ends on an approval and a cleanup request, which no worker is assigned to take', async t => {
  const store = fixture(t)();
  start(store, 'one');
  const record = writer(store, 'one');
  const plan = record('plan', { comparison: true, detail: 'Export all eligible rows.' });
  const approval = record('approve');
  const cleanup = record('request-cleanup');
  assert.deepEqual((await waitForAny(store, { after: plan.seq, seconds: 0 })).map(event => [event.type, event.seq]),
    [['approve', approval.seq], ['request-cleanup', cleanup.seq]]);
});

test('a separate wait-any process reports the answer a released worker left behind, and nothing once the story is staffed', t => {
  const directory = mkdtempSync(join(tmpdir(), 'jarvis-wait-any-'));
  const file = join(directory, 'stories.db');
  const waitAny = after => JSON.parse(execFileSync(process.execPath,
    [fileURLToPath(new URL('jarvis.mjs', import.meta.url)), 'wait-any', file, String(after), '0'], { encoding: 'utf8' }));
  const store = openStore(file);
  t.after(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  start(store, 'one');
  const record = writer(store, 'one');
  record('assign-worker', { session: 'session-one' });
  record('release-worker', { assignment: store.snapshot()[0].worker.id, detail: 'Stopped at a blocker.' });
  const question = record('question', { question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  const answer = record('answer', { question: 'scope', answer: 0 });
  assert.deepEqual(waitAny(question.seq).map(event => [event.story, event.type, event.seq]), [['one', 'answer', answer.seq]]);

  record('assign-worker', { session: 'session-two' });
  assert.deepEqual(waitAny(question.seq), []);
});

test('the wait across every story ends on a worker\'s news, not on old events or the owner\'s own decision', async t => {
  const open = fixture(t);
  const store = open();
  start(store, 'one');
  start(store, 'two');
  const ask = { question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 };
  writer(store, 'one')('assign-worker', { session: 'session-one' });
  const question = writer(store, 'one')('question', ask);
  assert.deepEqual(await waitForAny(store, { seconds: 0 }), []);
  assert.deepEqual((await waitForAny(store, { after: question.seq - 1, seconds: 0 })).map(event => event.seq), [question.seq]);

  const waiting = waitForAny(open(), { seconds: 5, pollMs: 20 });
  writer(store, 'one')('answer', { question: 'scope', answer: 0 });
  await new Promise(resolve => setTimeout(resolve, 80));
  const asked = writer(store, 'two')('question', ask);
  const news = await waiting;
  assert.deepEqual(news.map(event => [event.story, event.type, event.seq]), [['two', 'question', asked.seq]]);
});

test('an approved story keeps its reported file and a planning story keeps its open question', t => {
  const store = openStore(':memory:');
  t.after(() => store.close());
  const add = (story, type, fields) => store.record({ story, type, key: story + '-' + type, ...fields });
  for (const [story, title] of [['approved', 'Approved'], ['asking', 'Asking']]) {
    add(story, 'create', { title, detail: 'Brief.', branch: story, worktree: '(sample) ' + story, harness: 'Codex' });
    add(story, 'handoff', { revision: 1, detail: 'Pack.' });
  }
  add('approved', 'plan', { revision: 2, comparison: true, detail: 'Plan.' });
  add('approved', 'approve', { revision: 3 });
  add('approved', 'activity', { revision: 4, detail: 'Test saved.', file: 'tests/one.test.ts', change: 'Added test', diff: '+ one' });
  add('asking', 'question', { revision: 2, question: 'scope', prompt: 'Which rows?', options: ['All', 'Shown'], recommended: 0 });
  const [approved, asking] = store.snapshot();
  assert.deepEqual([approved.id, approved.phase, approved.files.length], ['approved', 'testing', 1]);
  assert.deepEqual([asking.id, asking.phase, asking.questions.length], ['asking', 'planning', 1]);
});

test('plan feedback returns the plan to planning with the owner\'s comments until a revised plan arrives', t => {
  const store = fixture(t)();
  start(store, 'fb');
  const record = writer(store, 'fb');
  const find = () => store.snapshot().find(item => item.id === 'fb');
  record('plan', { comparison: true, detail: '## Scope\n- Browse nested attributes' });
  assert.ok(Date.parse(find().createdAt) <= Date.parse(find().updatedAt));
  assert.throws(() => record('plan-feedback', {}), /comment or a note/);
  record('plan-feedback', { note: 'Tighten scope.', comments: [{ quote: 'Browse nested attributes', comment: 'Also cover write.' }] });
  const story = find();
  assert.equal(story.phase, 'planning');
  assert.equal(story.plan, undefined);
  assert.equal(story.draftPlan.text, '## Scope\n- Browse nested attributes');
  assert.match(story.events[0].detail, /Tighten scope\.[\s\S]*On "Browse nested attributes": Also cover write\./);
  assert.equal(store.pending().at(-1).type, 'plan-feedback');
  record('plan', { comparison: true, detail: '## Scope\n- Browse and write nested attributes' });
  assert.equal(find().feedback, undefined);
  assert.equal(find().phase, 'approval');
});

test('a decision raised after planning waits on the owner without changing the phase', t => {
  const store = fixture(t)();
  start(store, 'mid');
  const record = writer(store, 'mid');
  record('plan', { comparison: true, detail: 'Plan.' });
  record('approve');
  record('activity', { detail: 'Queued the release run.', pipeline: 'https://dev.azure.com/org/project/_build/results?buildId=1' });
  assert.equal(store.snapshot().find(item => item.id === 'mid').pipeline, 'https://dev.azure.com/org/project/_build/results?buildId=1');
  assert.throws(() => record('activity', { detail: 'x', pipeline: 'javascript:alert(1)' }), /https pipeline/);
  record('question', { question: 'pipeline', prompt: 'Queue the release run?', options: ['Yes', 'No'], recommended: 0 });
  assert.equal(store.pending().at(-1).type, 'question');
  record('answer', { question: 'pipeline', answer: 0 });
  const story = store.snapshot().find(item => item.id === 'mid');
  assert.equal(story.phase, 'testing');
  assert.equal(story.questions[0].answer, 'Yes');
});

test('approval, red evidence, and PR transitions hold independently across stories', t => {
  const store = fixture(t)();
  start(store, 'first');
  start(store, 'second');
  const record = writer(store, 'first');
  assert.throws(() => record('approve'), /The story is in \w+, not approval./);
  record('question', { question: 'scope', prompt: 'Which rows?', options: ['All', 'One page', 'Selected'], recommended: 0 });
  assert.throws(() => record('plan', { comparison: true, detail: 'Draft' }), /open questions/);
  record('answer', { question: 'scope', answer: 'Rows I selected this week' });
  record('plan', { comparison: true, detail: 'Export selected rows from this week.' });
  record('approve');
  record('activity', { file: 'tests/export.test.ts', change: 'Added', diff: '+ verifyExport();', detail: 'Wrote the contract tests.' });
  record('handoff', { detail: 'Test changes are ready.' });
  assert.throws(() => record('handoff', { detail: 'Red' }), /verification command/);
  record('handoff', { detail: 'Expected CSV response, received unsupported format.', command: 'npm test -- export' });
  record('blocked', { detail: 'Test database unavailable.' });
  assert.throws(() => record('handoff', { detail: 'Green', command: 'npm test' }), /Resume or replan/);
  record('resume', { detail: 'Test database is ready.' });
  record('handoff', { detail: 'Focused and broader tests passed.', command: 'npm test' });
  record('handoff', { detail: 'Gates passed.', command: 'npm run lint' });
  record('handoff', { detail: 'No surviving mutants.', command: 'npx stryker run' });
  record('handoff', { detail: 'Independent review completed.' });
  assert.throws(() => record('pr-opened', { url: 'https://github.com/example/repo/pull/2' }), /The story is in \w+, not publishing./);
  record('assign-worker', { session: 'comparison-session' });
  const comparison = store.handover('first').story.worker;
  assert.equal(comparison.role, 'verifier');
  record('release-worker', { assignment: comparison.id, detail: 'The comparison session finished.' });
  acceptComparison(record);
  record('pr-opened', { url: 'https://github.com/example/repo/pull/2' });
  record('pr-ready', { detail: 'Checks and review passed for head xyz.' });
  record('pr-recheck', { detail: 'GitHub reports a new head.' });
  assert.equal(store.snapshot()[0].phase, 'ci');
  record('pr-ready', { detail: 'Checks and review passed for head abc.' });
  record('merged', { detail: 'GitHub reports that head abc was merged.' });
  assert.equal(store.snapshot()[0].phase, 'retro', 'a merge before the retro holds the story in the retro');
  record('handoff', { detail: 'Lessons recorded.' });
  const [first, second] = store.snapshot();
  assert.equal(first.phase, 'closed');
  assert.equal(first.activity, undefined);
  assert.equal(first.files[0].path, 'tests/export.test.ts');
  assert.equal(first.questions[0].answer, 'Rows I selected this week');
  assert.equal(second.phase, 'planning');
});

test('a PR-stage scope decision can replan, recover the worktree, and reuse the PR', t => {
  const store = fixture(t)();
  start(store, 'story');
  const record = writer(store, 'story');
  const url = 'https://github.com/example/repo/pull/3';
  const toPublishing = () => {
    record('plan', { comparison: false, detail: 'Cap’s proposed plan.' });
    record('approve');
    record('handoff', { detail: 'Tests ready.' });
    record('handoff', { detail: 'Expected failure observed.', command: 'npm test' });
    record('handoff', { detail: 'Relevant checks passed.', command: 'npm test' });
    record('handoff', { detail: 'Gates passed.', command: 'npm run lint' });
    record('handoff', { detail: 'No surviving mutants.', command: 'npx stryker run' });
    record('handoff', { detail: 'Review complete.' });
  };
  toPublishing();
  record('pr-opened', { url });
  record('replan', { detail: 'PR review raised a scope decision.' });
  assert.throws(() => record('assign-worktree', { branch: 'other', worktree: '/tmp/recovered' }), /existing PR branch/);
  record('assign-worktree', { branch: 'story', worktree: '/tmp/recovered' });
  assert.equal(store.snapshot()[0].worktree, '/tmp/recovered');
  toPublishing();
  assert.throws(() => record('pr-opened', { url: url + '0' }), /existing pull request/);
  record('pr-opened', { url });
  record('merged', { detail: 'External merge observed before the next check poll.' });
  assert.equal(store.snapshot()[0].phase, 'retro', 'a merge before the retro holds the story in the retro');
  record('handoff', { detail: 'Lessons recorded.' });
  const [story] = store.snapshot();
  assert.equal(story.pr, url);
  assert.equal(story.phase, 'closed');
});

test('a second connection can recover and acknowledge wakes without deleting evidence', t => {
  const open = fixture(t);
  const a = open();
  start(a, 'story');
  const b = open();
  const event = { story: 'story', key: 'send-plan', revision: 2, type: 'plan', comparison: true, detail: 'Use the approved contract.' };
  const first = a.record(event);
  assert.deepEqual(b.record(event), { seq: first.seq, replayed: true });
  assert.throws(() => b.record({ ...event, detail: 'Different plan' }), /different request/);
  assert.throws(() => b.record({ ...event, key: 'stale', type: 'approve' }), /Read the latest/);
  assert.equal(b.pending().at(-1).seq, first.seq);
  assert.equal(b.ack(first.seq).acknowledged, true);
  const c = open();
  assert.equal(c.snapshot()[0].phase, 'approval');
  assert.equal(c.pending().some(wake => wake.seq === first.seq), false);
  assert.equal(c.ack(first.seq).acknowledged, false);
  assert.equal(c.snapshot()[0].events[0].seq, first.seq);
});

test('separate CLI processes resume one story in its pinned harness', t => {
  const directory = mkdtempSync(join(tmpdir(), 'jarvis-handover-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, 'stories.db');
  const cli = fileURLToPath(new URL('jarvis.mjs', import.meta.url));
  const run = (command, argument = [], input) => JSON.parse(execFileSync(
    process.execPath, [cli, command, file, ...argument],
    { input: JSON.stringify(input), encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }
  ));
  const store = openStore(file);
  try {
    start(store, 'portable', 'Claude Code');
    start(store, 'other', 'Cursor');
  } finally {
    store.close();
  }
  const record = (type, revision, details) =>
    run('record', [], { story: 'portable', key: 'handover-' + revision, type, revision, ...details });
  assert.throws(() => record('assign-worker', 2, { host: 'Cursor', session: 'worker-1' }), /harness selected/);
  record('assign-worker', 2, { session: 'worker-1' });
  record('question', 3, { question: 'scope', prompt: 'What scope?', options: ['All', 'One page'], recommended: 0 });
  const packet = run('handover', ['portable']);
  assert.equal(packet.story.harness, 'Claude Code');
  assert.equal(packet.story.worker.role, 'planner');
  assert.equal(packet.story.revision, 4);
  assert.ok(packet.pending.some(event => event.type === 'question'));
  assert.ok(packet.pending.every(event => event.story === 'portable'));
  assert.throws(() => record('assign-worker', 4, { session: 'worker-1' }), /Release the previous worker/);
  record('release-worker', 4, { assignment: packet.story.worker.id, detail: 'Claude session stopped after asking the question.' });
  assert.throws(() => record('select-harness', 5, { harness: 'Cursor' }), /only for an older/);
  assert.throws(() => record('activity', 5, { assignment: packet.story.worker.id, detail: 'Old update between assignments.' }), /current assignment/);
  record('assign-worker', 5, { session: 'worker-1' });
  assert.throws(() => record('activity', 6, { assignment: packet.story.worker.id, detail: 'Old update from same session label.' }), /current assignment/);
  assert.throws(() => record('release-worker', 6, { assignment: packet.story.worker.id, detail: 'Old release.' }), /assignment does not match/);
  record('answer', 6, { question: 'scope', answer: 0 });
  assert.throws(() => record('plan', 7, { comparison: true, detail: 'Export all eligible rows.' }), /A worker is still assigned. Record release-worker yourself with this assignment, then record plan again./);
  const replacement = run('handover', ['portable']).story.worker;
  record('release-worker', 7, { assignment: replacement.id, detail: 'Claude finished reviewing the decision.' });
  record('plan', 8, { comparison: true, detail: 'Export all eligible rows.' });
  const resumed = run('handover', ['portable']);
  assert.equal(resumed.story.phase, 'approval');
  assert.equal(resumed.story.worker, undefined);
  assert.equal(resumed.story.questions[0].answer, 'All');
  assert.equal(resumed.story.harness, 'Claude Code');
  assert.equal(run('handover', ['other']).story.harness, 'Cursor');
  assert.deepEqual(run('snapshot', ['cursor']).map(story => story.id), ['other']);
  assert.deepEqual(run('snapshot', ['Claude Code']).map(story => story.id), ['portable']);
  assert.equal(run('snapshot').length, 2);
});

test('the HTTP surface accepts human decisions from the loopback origin only', async t => {
  const { close, ...store } = fixture(t)();
  start(store, 'local');
  const record = writer(store, 'local');
  record('plan', { comparison: true, detail: 'Plan for Fury.' });
  const server = serve(store, 0);
  await once(server, 'listening');
  try {
    const origin = 'http://127.0.0.1:' + server.address().port;
    const endpoint = origin + '/api/decision';
    const body = { story: 'local', type: 'approve', key: 'yes', revision: 3 };
    const post = (from, event) => fetch(endpoint, {
      method: 'POST', headers: { Origin: from, 'Content-Type': 'application/json' }, body: JSON.stringify(event),
    });
    assert.equal((await fetch(origin)).status, 200);
    assert.equal((await post('https://example.com', body)).status, 403);
    assert.equal((await post(origin, { ...body, type: 'handoff' })).status, 403);
    assert.equal((await post(origin, body)).status, 200);
    const [story] = await (await fetch(origin + '/api/stories')).json();
    assert.equal(story.phase, 'testing');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('Hawkeye distinguishes absent, incomplete, and completed GitHub checks', () => {
  const headRefOid = 'a'.repeat(40);
  const check = statusCheckRollup => summarizePr({ state: 'OPEN', headRefOid, statusCheckRollup });
  assert.equal(check([]).status, 'no-checks');
  assert.equal(check([{ status: 'IN_PROGRESS', conclusion: 'SUCCESS' }]).status, 'running');
  assert.equal(check([{ status: 'COMPLETED', conclusion: 'SUCCESS' }, { state: 'SUCCESS' }]).status, 'passed');
  const { checks, moreChecks, ...failing } = check([{ status: 'COMPLETED', conclusion: 'FAILURE', name: 'Build' }, { state: 'PENDING' }]);
  assert.deepEqual(failing, {
    head: headRefOid, status: 'failed', failedCount: 1, failures: ['Build'],
  });
  assert.throws(() => summarizePr({ state: 'OPEN', headRefOid }), /incomplete/);
  assert.throws(() => summarizePr({ state: 'OPEN', headRefOid: [headRefOid], statusCheckRollup: [] }), /incomplete/);
  assert.equal(githubPr('https://github.com/example/repo/pull/12#discussion_r1'), 'https://github.com/example/repo/pull/12');
  assert.equal(githubPr('https://example.com/example/repo/pull/12'), 'https://example.com/example/repo/pull/12');
  assert.equal(githubPr('https://example.com/example/repo/issues/12'), null);
  assert.equal(githubPr('https://dev.azure.com/org/Proj/_git/repo/pullrequest/12'), null);
  assert.equal(githubPr('https://github.com/example/repo/pull/12/files?x=1'), 'https://github.com/example/repo/pull/12');
  assert.equal(githubPr('https://user@github.com/example/repo/pull/12'), null);
});

test('Hawkeye queues durable CI wakes once per observation, without advancing the story', async t => {
  const open = fixture(t);
  const store = open();
  start(store, 'watched');
  start(store, 'other');
  const record = writer(store, 'watched');
  record('plan', { comparison: false, detail: 'Plan ready.' });
  record('approve');
  record('handoff', { detail: 'Tests ready.' });
  record('handoff', { detail: 'Test failed for expected reason.', command: 'npm test' });
  record('handoff', { detail: 'Test passes.', command: 'npm test' });
  record('handoff', { detail: 'Gates passed.', command: 'npm run lint' });
  record('handoff', { detail: 'No surviving mutants.', command: 'npx stryker run' });
  record('handoff', { detail: 'Reviewed.' });
  const url = 'https://github.com/example/repo/pull/12';
  record('pr-opened', { url });
  const head = 'a'.repeat(40);
  let observed = { head, status: 'running', failedCount: 0, failures: [] };
  const readPr = async actualUrl => {
    assert.equal(actualUrl, url);
    return observed;
  };
  assert.deepEqual(await watchOnce(store, { readPr }), []);
  let warnings = 0;
  assert.deepEqual(await watchOnce(store, {
    readPr: async () => { throw Error('Unable to contact GitHub'); }, warn: () => warnings++,
  }), []);
  assert.equal(warnings, 1);
  assert.equal(store.handover('watched').story.prObservation.status, 'running');
  observed = { ...observed, status: 'failed', failedCount: 1, failures: ['Build'] };
  const next = open();
  for (const { seq } of next.pendingFor('watched')) next.ack(seq);
  const waiting = waitForWake(next, 'watched', 2);
  const [failure] = await watchOnce(store, { readPr });
  const [wake] = await waiting;
  assert.equal(wake.seq, failure.seq);
  assert.equal(wake.type, 'pr-observed');
  assert.equal(wake.observation.status, 'failed');
  assert.match(wake.detail, /Hawkeye.*CI failed.*Build/);
  assert.equal(next.handover('watched').story.phase, 'ci');
  assert.deepEqual(await watchOnce(next, { readPr }), []);
  assert.equal(next.ack(failure.seq).acknowledged, true);
  assert.deepEqual(await waitForWake(next, 'watched', 0), []);
  observed = { ...observed, head: 'b'.repeat(40) };
  assert.equal((await watchOnce(store, { readPr }))[0].head, 'b'.repeat(40));
  observed = { ...observed, status: 'passed', failedCount: 0, failures: [] };
  assert.equal((await watchOnce(store, { readPr }))[0].status, 'passed');
  assert.equal(next.handover('watched').story.phase, 'ci');
  observed = { ...observed, status: 'merged' };
  record('blocked', { detail: 'Waiting for a review that has not appeared.' });
  assert.equal((await watchOnce(store, { readPr }))[0].status, 'merged');
  assert.equal(next.handover('watched').story.phase, 'ci');
  assert.deepEqual(await watchOnce(next, { readPr }), []);
  record('merged', { detail: 'GitHub reports the registered PR merged.' });
  const held = next.handover('watched').story;
  assert.equal(held.phase, 'retro', 'a merge seen in ci holds the story in the retro');
  assert.ok(held.retro.mergedAt);
  assert.equal(held.blocked, undefined);
  assert.ok(next.pendingFor('other').every(event => event.type !== 'pr-observed'));
});

test('a repeat Hawkeye read of an unchanged PR returns no item', async t => {
  const store = fixture(t)();
  start(store, 'repeat');
  const record = writer(store, 'repeat');
  record('plan', { comparison: false, detail: 'Plan ready.' });
  record('approve');
  record('handoff', { detail: 'Tests ready.' });
  record('handoff', { detail: 'Expected red.', command: 'npm test' });
  record('handoff', { detail: 'Passing checks.', command: 'npm test' });
  record('handoff', { detail: 'Gates passed.', command: 'npm run lint' });
  record('handoff', { detail: 'No surviving mutants.', command: 'npx stryker run' });
  record('handoff', { detail: 'Review passed.' });
  record('pr-opened', { url: 'https://github.com/example/repo/pull/32' });
  const readPr = async () => ({ head: 'c'.repeat(40), status: 'passed', failedCount: 0, failures: [] });
  assert.equal((await watchOnce(store, { readPr })).length, 1);
  assert.deepEqual(await watchOnce(store, { readPr }), []);
});

test('record returns only seq and revision for an event that is not a PR observation', t => {
  const store = fixture(t)();
  const result = start(store, 'plain');
  assert.deepEqual(Object.keys(result).sort(), ['revision', 'seq']);
});

test('the first watch detects a new head even when readiness predates the watcher', async t => {
  const store = fixture(t)();
  start(store, 'ready');
  const record = writer(store, 'ready');
  record('plan', { comparison: false, detail: 'Plan ready.' });
  record('approve');
  record('handoff', { detail: 'Tests ready.' });
  record('handoff', { detail: 'Expected red.', command: 'npm test' });
  record('handoff', { detail: 'Passing checks.', command: 'npm test' });
  record('handoff', { detail: 'Gates passed.', command: 'npm run lint' });
  record('handoff', { detail: 'No surviving mutants.', command: 'npx stryker run' });
  record('handoff', { detail: 'Review passed.' });
  const url = 'https://github.com/example/repo/pull/31';
  record('pr-opened', { url });
  record('pr-observed', { url, observation: { head: 'a'.repeat(40), status: 'passed', failedCount: 0, failures: [] } });
  record('pr-ready', { head: 'a'.repeat(40), detail: 'Head A reviewed.' });
  const observed = { head: 'b'.repeat(40), status: 'running', failedCount: 0, failures: [] };
  assert.throws(() => record('pr-observed', { url, observation: { ...observed, head: [observed.head] } }), /observed PR head/);
  const [wake] = await watchOnce(store, { readPr: async () => observed });
  assert.equal(wake.head, observed.head);
  const packet = store.handover('ready');
  assert.equal(packet.story.readyHead, 'a'.repeat(40));
  assert.match(packet.pending.find(event => event.seq === wake.seq).detail, /New head/);
  record('pr-recheck', { detail: 'Confirm head B after its checks and review.' });
  assert.throws(() => record('pr-ready', { head: 'a'.repeat(40), detail: 'Old evidence.' }), /does not cover/);
  assert.equal(store.handover('ready').story.phase, 'ci');
});

test('planning drafts preserve saved decisions and expose pending handoffs without approval', t => {
  const store = fixture(t)();
  start(store, 'draft');
  const record = writer(store, 'draft');
  record('draft-plan', { detail: 'Goal and open design choice.' });
  record('question', { question: 'format', prompt: 'Which format?', options: ['CSV', 'JSON'], recommended: 0 });
  const answer = record('answer', { question: 'format', answer: 0 });
  let [story] = store.snapshot();
  assert.equal(story.phase, 'planning');
  assert.equal(story.draftPlan.answers, 0);
  assert.equal(story.questions[0].answer, 'CSV');
  assert.equal(story.pendingDecision.seq, answer.seq);
  record('draft-plan', { detail: 'Goal and approved CSV format.' });
  [story] = store.snapshot();
  assert.equal(story.draftPlan.answers, 1);
  assert.match(story.draftPlan.text, /CSV/);
  record('assign-worker', { session: 'planner' });
  const assignment = store.snapshot()[0].worker.id;
  record('release-worker', { assignment, detail: 'Done for this round.' });
  assert.throws(() => record('draft-plan', { assignment, detail: 'Late draft.' }), /current assignment/);
  store.ack(answer.seq);
  assert.equal(store.snapshot()[0].pendingDecision, null);
  record('plan', { comparison: true, detail: 'Proposed CSV plan.' });
  assert.equal(store.snapshot()[0].draftPlan, undefined);
  assert.equal(store.snapshot()[0].phase, 'approval');
});

test('Rocket diagram work returns to its original PR phase after a verified handoff', t => {
  const store = fixture(t)();
  start(store, 'diagram');
  const record = writer(store, 'diagram');
  assert.throws(() => record('diagram-start', { detail: 'Architecture delta.' }), /from publishing, CI or merge, after the review and the comparison/);
  record('plan', { comparison: false, detail: 'Plan.' });
  record('approve');
  record('handoff', { detail: 'Tests ready.' });
  record('handoff', { detail: 'Valid red.', command: 'npm test' });
  record('handoff', { detail: 'Verified green.', command: 'npm test' });
  record('handoff', { detail: 'Gates passed.', command: 'npm run lint' });
  record('handoff', { detail: 'No surviving mutants.', command: 'npx stryker run' });
  record('handoff', { detail: 'Review passed.' });
  record('pr-opened', { url: 'https://github.com/example/repo/pull/5' });
  record('diagram-start', { detail: 'Show the new data flow.' });
  assert.equal(store.handover('diagram').story.comparisonRequested, false);
  record('assign-worker', { session: 'rocket' });
  const assignment = store.handover('diagram').story.worker.id;
  assert.equal(store.handover('diagram').story.worker.role, 'diagrammer');
  assert.throws(() => record('handoff', { detail: 'Diagram ready.' }), /A worker is still assigned. Record release-worker yourself with this assignment, then record handoff again./);
  record('activity', { assignment, detail: 'Drawing data ownership boundaries.' });
  record('release-worker', { assignment, detail: 'Diagram finished.' });
  record('handoff', { detail: 'Diagram reviewed and added to the PR description.' });
  const story = store.handover('diagram').story;
  assert.equal(story.phase, 'ci');
  assert.ok(story.diagram.completedAt);
  assert.equal(story.pr, 'https://github.com/example/repo/pull/5');
});

test('deletion stays queued until verified cleanup and preserves other stories and wake identities', t => {
  const store = fixture(t)();
  const initial = start(store, 'cancelled');
  start(store, 'other');
  const record = writer(store, 'cancelled');
  record('assign-worker', { session: 'planner' });
  const assignment = store.handover('cancelled').story.worker.id;
  const cleanup = record('request-cleanup');
  assert.throws(() => record('plan', { comparison: true, detail: 'Unexpected continuation.' }), /awaiting cleanup/);
  assert.throws(() => record('complete-cleanup', { detail: 'Not complete.' }), /release the worker/);
  record('cleanup-blocked', { detail: 'Checking the worktree.' });
  assert.equal(store.handover('cancelled').story.cleanup.blocked, 'Checking the worktree.');
  assert.ok(store.pendingFor('cancelled').some(wake => wake.seq === cleanup.seq));
  record('release-worker', { assignment, detail: 'Planner is stopped.' });
  const completion = {
    type: 'complete-cleanup', story: 'cancelled', key: 'verified-cleanup',
    revision: store.handover('cancelled').story.revision,
    detail: 'Verified worktree and branch are absent and no PR exists.',
  };
  const receipt = store.record(completion);
  assert.equal(receipt.deleted, true);
  assert.equal(store.record(completion).replayed, true);
  assert.throws(() => store.record({ ...completion, detail: 'Different evidence.' }), /different request/);
  assert.deepEqual(store.snapshot().map(story => story.id), ['other']);
  assert.throws(() => store.handover('cancelled'), /does not exist/);
  assert.throws(() => start(store, 'cancelled'), /already exists/);
  assert.equal(store.ack(initial.seq).acknowledged, false);
  assert.equal(store.pending().some(wake => wake.story === 'cancelled'), false);
  assert.ok(start(store, 'next').seq > receipt.seq);
});

test('registered evidence is streamed with video ranges, limited to the registered story and file', async t => {
  const store = fixture(t)();
  const directory = mkdtempSync(join(tmpdir(), 'jarvis-media-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const image = join(directory, 'before.png');
  const video = join(directory, 'capture.mp4');
  writeFileSync(image, Buffer.from('89504e470d0a1a0a', 'hex'));
  writeFileSync(video, '0123456789');
  start(store, 'media');
  const record = writer(store, 'media');
  assert.throws(() => record('artifact', { path: '../not-registered.png', kind: 'before', detail: 'Before' }), /absolute/);
  record('artifact', { path: image, kind: 'before', detail: 'Before capture.' });
  record('artifact', { path: video, kind: 'recording', detail: 'Video capture.' });
  const [png, mp4] = store.handover('media').story.artifacts;
  const server = serve(store, 0);
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const url = artifact => origin + '/api/media?' + new URLSearchParams({ story: 'media', id: artifact.id });
  try {
    const response = await fetch(url(png));
    assert.equal(response.headers.get('content-type'), 'image/png');
    assert.equal((await response.arrayBuffer()).byteLength, 8);
    const partial = await fetch(url(mp4), { headers: { Range: 'bytes=2-5' } });
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get('content-range'), 'bytes 2-5/10');
    assert.equal(await partial.text(), '2345');
    assert.equal((await fetch(url(mp4), { headers: { Range: 'bytes=30-' } })).status, 416);
    assert.equal((await fetch(origin + '/api/media?story=media&id=unknown')).status, 404);
    writeFileSync(image, 'changed');
    assert.equal((await fetch(url(png))).status, 409);
    record('request-cleanup');
    record('complete-cleanup', { detail: 'Test files retained by the test harness until teardown.' });
    assert.equal((await fetch(url(mp4))).status, 404);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});


function captures(t, story) {
  const store = fixture(t)();
  const directory = realpathSync.native(mkdtempSync(join(tmpdir(), 'jarvis-captures-')));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  start(store, story);
  const record = writer(store, story);
  const file = (name, bytes = '89504e470d0a1a0a') => {
    const path = join(directory, name);
    writeFileSync(path, Buffer.from(bytes, 'hex'));
    return path;
  };
  const register = (path, kind = 'after', detail = 'After capture.') => record('artifact', { path, kind, detail });
  const entries = () => store.handover(story).story.artifacts;
  return { store, directory, record, file, register, entries };
}

test('registering a changed capture again replaces its entry, and only the new one is served', async t => {
  const { store, file, register, entries } = captures(t, 'replace');
  const image = file('after.png');
  register(image, 'before', 'First take.');
  const [first] = entries();
  file('after.png', '89504e470d0a1a0a0000');
  register(image, 'after', 'Second take.');
  const stat = statSync(image);
  const [entry, ...rest] = entries();
  assert.deepEqual(rest, []);
  assert.notEqual(entry.id, first.id);
  assert.equal(entry.id, 'replace-' + (store.handover('replace').story.revision - 1));
  assert.equal(entry.kind, 'after');
  assert.equal(entry.caption, 'Second take.');
  assert.equal(entry.size, stat.size);
  assert.equal(entry.mtimeMs, stat.mtimeMs);
  const server = serve(store, 0);
  await once(server, 'listening');
  const url = id => 'http://127.0.0.1:' + server.address().port + '/api/media?' + new URLSearchParams({ story: 'replace', id });
  try {
    const current = await fetch(url(entry.id));
    assert.equal(current.status, 200);
    assert.equal((await current.arrayBuffer()).byteLength, 10);
    assert.equal((await fetch(url(first.id))).status, 404);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('a capture registered again through an unnormalized path replaces its entry', t => {
  const { directory, file, register, entries } = captures(t, 'dots');
  const image = file('after.png');
  mkdirSync(join(directory, 'sub'));
  register(image);
  register(directory + sep + 'sub' + sep + '..' + sep + 'after.png', 'after', 'Other spelling.');
  assert.deepEqual(entries().map(entry => entry.caption), ['Other spelling.']);
});

test('a capture registered again through a directory link replaces its entry', t => {
  const { directory, file, register, entries } = captures(t, 'linked');
  const links = mkdtempSync(join(tmpdir(), 'jarvis-links-'));
  t.after(() => rmSync(links, { recursive: true, force: true }));
  const link = join(links, 'link');
  symlinkSync(directory, link, process.platform === 'win32' ? 'junction' : 'dir');
  register(file('after.png'));
  register(join(link, 'after.png'), 'after', 'Through the link.');
  assert.deepEqual(entries().map(entry => entry.caption), ['Through the link.']);
});

test('a capture registered again in another letter case replaces its entry on Windows', { skip: process.platform !== 'win32' }, t => {
  const { file, register, entries } = captures(t, 'cased');
  const image = file('after.png');
  register(image);
  register(image.toUpperCase(), 'after', 'Upper case.');
  assert.deepEqual(entries().map(entry => entry.caption), ['Upper case.']);
});

const shortNames = process.platform === 'win32' && tmpdir().toLowerCase() !== realpathSync.native(tmpdir()).toLowerCase();

test('a capture registered again through its 8.3 short name replaces its entry on Windows', { skip: !shortNames }, t => {
  const { directory, file, register, entries } = captures(t, 'short');
  const image = file('after.png');
  const short = join(tmpdir(), directory.split(sep).pop(), 'after.png');
  assert.notEqual(short.toLowerCase(), image.toLowerCase());
  register(image);
  register(short, 'after', 'Short name.');
  assert.deepEqual(entries().map(entry => entry.caption), ['Short name.']);
});

test('registering a capture again leaves the entries for other files in their order with their ids', t => {
  const { file, register, entries } = captures(t, 'others');
  const [one, two, three] = ['one.png', 'two.png', 'three.png'].map(name => file(name));
  register(one, 'after', 'One.');
  register(two, 'after', 'Two.');
  register(three, 'after', 'Three.');
  const [first, , third] = entries();
  register(two, 'after', 'Two again.');
  const after = entries();
  assert.deepEqual(after.map(entry => entry.caption), ['One.', 'Three.', 'Two again.']);
  assert.deepEqual(after.slice(0, 2), [first, third]);
});

test('an open story with no worker accepts a capture with no assignment', t => {
  const { file, register, entries } = captures(t, 'unstaffed');
  register(file('after.png'));
  assert.equal(entries().length, 1);
});

test('a closed story refuses a capture, with or without the released assignment', t => {
  const store = fixture(t)();
  const directory = mkdtempSync(join(tmpdir(), 'jarvis-captures-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const image = join(directory, 'after.png');
  writeFileSync(image, Buffer.from('89504e470d0a1a0a', 'hex'));
  const record = toRetro(store, 'shut');
  record('artifact', { path: image, kind: 'after', detail: 'While open.' });
  record('assign-worker', { session: 'retro-session' });
  const assignment = storyOf(store, 'shut').worker.id;
  record('release-worker', { assignment, detail: 'Retro done.' });
  record('handoff', { detail: 'Lessons.' });
  record('merged', { detail: 'Merged.' });
  assert.equal(storyOf(store, 'shut').phase, 'closed');
  const kept = store.handover('shut').story.artifacts;
  for (const extra of [{}, { assignment }]) {
    assert.throws(() => record('artifact', { ...extra, path: image, kind: 'after', detail: 'Too late.' }), refusedWith(/^The story is closed\.$/));
  }
  assert.deepEqual(store.handover('shut').story.artifacts, kept);
});

test('the README artifact row says registering a file again replaces its entry and a closed story refuses it', () => {
  const readme = readFileSync(new URL('./README.md', import.meta.url), 'utf8');
  const row = readme.split('\n').find(line => line.startsWith('| `artifact` |'));
  assert.ok(row.includes('Keep the files available until cleanup and register again if a capture changes; registering the same file again, by any path that resolves to it, replaces its earlier entry.'), row);
  assert.ok(row.includes('Refused on a closed story.'), row);
});


const comparisonQuestion = { comparison: true, prompt: 'Accept this comparison?', options: ['Accept', 'Request changes'], recommended: 0 };

function acceptComparison(record, question = 'capture') {
  record('question', { ...comparisonQuestion, question });
  record('answer', { question, answer: 0 });
  record('handoff', { detail: 'Owner accepted the comparison.' });
}

function toGreen(record, comparison = true) {
  record('plan', { comparison, detail: 'Plan.' });
  record('approve');
  record('handoff', { detail: 'Tests ready.' });
  record('handoff', { detail: 'Valid red.', command: 'npm test' });
  record('handoff', { detail: 'Verified green.', command: 'npm test' });
}

test('gates and mutation sit between build and review, and survivors return to testing', t => {
  const store = fixture(t)();
  const created = store.record({ story: 'mut', key: 'mut-start', type: 'create', title: 'T', detail: 'Brief.', branch: 'b', worktree: '/w', harness: 'Codex' });
  assert.equal(store.snapshot()[0].phase, 'scout');
  const record = writer(store, 'mut');
  assert.throws(() => record('plan', { comparison: true, detail: 'Too early.' }), /The story is in scout, not planning. In scout, record handoff.$/);
  record('handoff', { detail: 'Context pack saved.' });
  toGreen(record);
  const phase = () => store.snapshot()[0].phase;
  assert.equal(phase(), 'gates');
  assert.throws(() => record('handoff', { detail: 'Gates passed.' }), /verification command/);
  record('return-to-build', { detail: 'Gitleaks found a secret.' });
  assert.equal(phase(), 'building');
  assert.equal(store.snapshot()[0].reviewRounds, undefined);
  record('handoff', { detail: 'Green.', command: 'npm test' });
  record('handoff', { detail: 'Gates passed.', command: 'npm run lint' });
  assert.equal(phase(), 'mutation');
  record('return-to-testing', { detail: '3 mutants survived in export.ts.' });
  assert.equal(phase(), 'testing');
  assert.equal(store.pending().at(-1).type, 'return-to-testing');
  record('handoff', { detail: 'Tests strengthened.' });
  record('handoff', { detail: 'Red on mutant.', command: 'npm test' });
  record('handoff', { detail: 'Green.', command: 'npm test' });
  record('handoff', { detail: 'Gates passed.', command: 'npm run lint' });
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  assert.equal(phase(), 'review');
  assert.throws(() => record('return-to-testing', { detail: 'x' }), error => error.status === 409 &&
    error.message === 'The story is in review, not building, gates or mutation. In review, record handoff, return-to-build.');
  record('return-to-build', { detail: 'Round 1 finding.' });
  assert.equal(store.snapshot()[0].reviewRounds, 1);
  assert.ok(created.seq);
});

test('the owner can send a story back to build from the comparison', t => {
  const store = fixture(t)();
  start(store, 'look');
  const record = writer(store, 'look');
  toGreen(record);
  record('handoff', { detail: 'Gates passed.', command: 'npm run lint' });
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  record('handoff', { detail: 'Reviewed.' });
  record('return-to-build', { detail: 'The owner wants the divider kept.' });
  assert.equal(store.snapshot()[0].phase, 'building');
  assert.equal(store.snapshot()[0].reviewRounds, undefined);
});

test('Rocket diagram work is refused in review and comparison and round-trips from publishing', t => {
  const store = fixture(t)();
  start(store, 'early');
  const record = writer(store, 'early');
  toGreen(record);
  record('handoff', { detail: 'Gates passed.', command: 'npm run lint' });
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  assert.equal(store.snapshot()[0].phase, 'review');
  assert.throws(() => record('diagram-start', { detail: 'Show the new flow.' }), error => error.status === 409 && /Start diagram work from publishing, CI or merge, after the review and the comparison./.test(error.message));
  assert.equal(store.snapshot()[0].phase, 'review');
  record('handoff', { detail: 'Reviewed.' });
  assert.throws(() => record('diagram-start', { detail: 'Show the new flow.' }), error => error.status === 409 && /Start diagram work from publishing, CI or merge, after the review and the comparison./.test(error.message));
  assert.equal(store.snapshot()[0].phase, 'comparison');
  acceptComparison(record);
  assert.equal(store.snapshot()[0].phase, 'publishing');
  record('diagram-start', { detail: 'Show the new flow.' });
  assert.equal(store.snapshot()[0].phase, 'diagram');
  record('handoff', { detail: 'Diagram done.' });
  assert.equal(store.snapshot()[0].phase, 'publishing');
});

test('the retro runs while the PR is open and may be followed by the merge', t => {
  const store = fixture(t)();
  start(store, 'retro');
  const record = writer(store, 'retro');
  toGreen(record, false);
  record('handoff', { detail: 'Gates passed.', command: 'npm run lint' });
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  record('handoff', { detail: 'Review passed.' });
  assert.throws(() => record('retro-start', { detail: 'Too early.' }), /pull request is open/);
  record('pr-opened', { url: 'https://github.com/example/repo/pull/9' });
  record('retro-start', { detail: 'Review lessons.' });
  assert.equal(store.snapshot()[0].phase, 'retro');
  record('handoff', { detail: 'Logged two lessons.' });
  assert.equal(store.snapshot()[0].phase, 'ci');
  record('retro-start', { detail: 'Second pass.' });
  record('merged', { detail: 'Merged during the retro.' });
  assert.equal(store.snapshot()[0].phase, 'retro', 'a merge during the retro holds the story in the retro');
  record('handoff', { detail: 'Second lessons.' });
  assert.equal(store.snapshot()[0].phase, 'closed');
});

function toRetro(store, story, { returnPhase = 'ci' } = {}) {
  start(store, story);
  const record = writer(store, story);
  toGreen(record, false);
  record('handoff', { detail: 'Gates passed.', command: 'npm run lint' });
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  record('handoff', { detail: 'Review passed.' });
  record('pr-opened', { url: 'https://github.com/example/repo/pull/9' });
  if (returnPhase === 'merge') record('pr-ready', { detail: 'Checks passed.' });
  record('retro-start', { detail: 'Review lessons.' });
  return record;
}

const storyOf = (store, story) => store.snapshot().find(item => item.id === story);

function holdWithWorkerAndQuestion(store, story) {
  const record = toRetro(store, story);
  record('assign-worker', { session: 'retro-session' });
  const assignment = storyOf(store, story).worker.id;
  record('question', { question: 'retro-1', prompt: 'Keep the lesson?', options: ['Keep', 'Drop'], recommended: 0, assignment });
  record('merged', { detail: 'Merged at 1234abc.' });
  return { record, assignment };
}

test('a merge during the retro keeps the phase and the retro worker, and records the merge on the retro', t => {
  const store = fixture(t)();
  const { assignment } = holdWithWorkerAndQuestion(store, 'held');
  const held = storyOf(store, 'held');
  assert.equal(held.phase, 'retro');
  assert.equal(held.worker.id, assignment, 'the retro worker is still assigned');
  assert.ok(Date.parse(held.retro.mergedAt) > 0, 'story.retro.mergedAt records when the merge was recorded');
  assert.match(JSON.stringify(held.retro), /Merged at 1234abc\./, 'the merge evidence is kept on story.retro');
});

test('after a merge during the retro the owner can answer its open question and the worker can ask another', t => {
  const store = fixture(t)();
  const { record, assignment } = holdWithWorkerAndQuestion(store, 'asked');
  record('answer', { question: 'retro-1', answer: 0 });
  assert.equal(storyOf(store, 'asked').questions[0].answer, 'Keep');
  record('question', { question: 'retro-2', prompt: 'Record it in the runbook?', options: ['Yes', 'No'], recommended: 0, assignment });
  record('answer', { question: 'retro-2', answer: 1 });
  assert.equal(storyOf(store, 'asked').questions[1].answer, 'No');
  assert.equal(storyOf(store, 'asked').phase, 'retro');
});

test('the retro handoff on a merged retro closes the story and keeps the lessons', t => {
  const store = fixture(t)();
  const { record, assignment } = holdWithWorkerAndQuestion(store, 'closes');
  record('answer', { question: 'retro-1', answer: 1 });
  record('release-worker', { assignment, detail: 'Retro done.' });
  record('handoff', { detail: 'Lesson: answer before the merge.' });
  const closed = storyOf(store, 'closes');
  assert.equal(closed.phase, 'closed');
  assert.equal(closed.retro.detail, 'Lesson: answer before the merge.');
  assert.ok(Date.parse(closed.retro.completedAt) > 0);
});

test('a merge during the retro clears a blocker on the held story', t => {
  const store = fixture(t)();
  const record = toRetro(store, 'stuck');
  record('blocked', { detail: 'Retro worker cannot reach the runbook.' });
  assert.equal(storyOf(store, 'stuck').blocked, 'Retro worker cannot reach the runbook.');
  record('merged', { detail: 'Merged at 1234abc.' });
  const held = storyOf(store, 'stuck');
  assert.equal(held.phase, 'retro');
  assert.equal(held.blocked, undefined, 'the held retro stays blocked after the merge');
});

test('a retro handoff with no merge recorded still returns to the phase the retro started from', t => {
  const store = fixture(t)();
  const record = toRetro(store, 'unmerged', { returnPhase: 'merge' });
  record('handoff', { detail: 'Lessons.' });
  const back = storyOf(store, 'unmerged');
  assert.equal(back.phase, 'merge');
  assert.equal(back.retro.mergedAt, undefined);
});

test('a held retro refuses a second merge and refuses to reopen planning, while an unmerged retro can replan', t => {
  const store = fixture(t)();
  toRetro(store, 'plain')('replan', { detail: 'Scope changed.' });
  assert.equal(storyOf(store, 'plain').phase, 'planning');

  const record = toRetro(store, 'again');
  record('merged', { detail: 'Merged.' });
  assert.equal(storyOf(store, 'again').phase, 'retro');
  assert.throws(() => record('merged', { detail: 'Merged again.' }), error => error.status === 409);
  assert.throws(() => record('replan', { detail: 'Reopen.' }), error => error.status === 409);
  assert.equal(storyOf(store, 'again').phase, 'retro');
});

test('a blocked held retro tells the owner to resume, since replan is refused there', t => {
  const store = fixture(t)();
  const record = toRetro(store, 'stuck-held');
  record('merged', { detail: 'Merged.' });
  record('blocked', { detail: 'Retro worker cannot reach the runbook.' });
  assert.throws(() => record('handoff', { detail: 'Lessons.' }), error => error.status === 409 && /Resume the blocked story first/.test(error.message) && !/replan/i.test(error.message));
  const unmerged = toRetro(store, 'stuck-open');
  unmerged('blocked', { detail: 'Stuck.' });
  assert.throws(() => unmerged('handoff', { detail: 'Lessons.' }), /Resume or replan/);
});

test('a held retro whose worker is gone takes a new retro worker, whose handoff closes the story', t => {
  const store = fixture(t)();
  const { record, assignment } = holdWithWorkerAndQuestion(store, 'restaffed');
  record('release-worker', { assignment, detail: 'The worker crashed.' });
  assert.equal(storyOf(store, 'restaffed').phase, 'retro');
  record('assign-worker', { session: 'retro-session-2' });
  assert.equal(storyOf(store, 'restaffed').worker.session, 'retro-session-2');
  record('answer', { question: 'retro-1', answer: 0 });
  record('release-worker', { assignment: storyOf(store, 'restaffed').worker.id, detail: 'Retro done.' });
  record('handoff', { detail: 'Lessons.' });
  assert.equal(storyOf(store, 'restaffed').phase, 'closed');
});

const PR_QUESTION = { question: 'pr-1-1', prompt: 'Rename the helper?', options: ['Rename', 'Keep'], recommended: 0 };
const refusedWith = pattern => error => error.status === 409 && pattern.test(error.message);
const questionOf = (store, story, id) => storyOf(store, story).questions.find(question => question.id === id);

test('a merge from ci, merge or pr-review withdraws every open question, answered ones stay, and the merge event names them', t => {
  const store = fixture(t)();
  for (const from of ['ci', 'merge', 'pr-review']) {
    const story = 'withdraw-' + from;
    const record = toRetro(store, story);
    record('handoff', { detail: 'Lessons.' });
    if (from === 'merge') record('pr-ready', { detail: 'Checks passed.' });
    if (from === 'pr-review') record('pr-review-start', { detail: 'Comment.' });
    record('question', { question: 'done-1', prompt: 'Settled?', options: ['Yes', 'No'], recommended: 0 });
    record('answer', { question: 'done-1', answer: 0 });
    record('question', PR_QUESTION);
    record('question', { question: 'action-jarvis-1', by: 'jarvis', prompt: 'Act.', options: ['Done', 'Hold'], recommended: 0 });
    record('merged', { detail: 'Merged.' });
    assert.equal(storyOf(store, story).phase, 'closed', from);
    for (const id of ['pr-1-1', 'action-jarvis-1']) {
      const question = questionOf(store, story, id);
      assert.equal(question.answer, undefined, from + ' ' + id);
      assert.equal(question.withdrawn?.reason, 'The PR merged.', from + ' ' + id);
      assert.ok(Date.parse(question.withdrawn?.at) > 0, from + ' ' + id);
    }
    assert.equal(questionOf(store, story, 'done-1').withdrawn, undefined, from);
    assert.equal(questionOf(store, story, 'done-1').answer, 'Yes', from);
    const detail = lastEvent(store, story, 'merged').detail;
    assert.match(detail, /^Merged\./, from);
    assert.match(detail, /Withdrawn because the PR merged: pr-1-1, action-jarvis-1\./, from);
    assert.doesNotMatch(detail, /done-1/, from);
  }
});

test('a merge with no open question records the detail as given', t => {
  const store = fixture(t)();
  const record = toRetro(store, 'plain-merge');
  record('handoff', { detail: 'Lessons.' });
  record('merged', { detail: 'Merged.' });
  assert.equal(lastEvent(store, 'plain-merge', 'merged').detail, 'Merged.');
});

test('an answer to a withdrawn question is refused 409 naming the withdrawal, on a closed story and on a held retro', t => {
  const store = fixture(t)();
  const closed = toRetro(store, 'closed-withdrawn');
  closed('handoff', { detail: 'Lessons.' });
  closed('pr-review-start', { detail: 'Comment.' });
  closed('question', PR_QUESTION);
  closed('merged', { detail: 'Merged.' });
  assert.equal(storyOf(store, 'closed-withdrawn').phase, 'closed');
  assert.throws(() => closed('answer', { question: 'pr-1-1', answer: 0 }), refusedWith(/^Question pr-1-1 was withdrawn: The PR merged\.$/));
  assert.throws(() => closed('question', { ...PR_QUESTION, question: 'other-1' }), refusedWith(/closed/));

  const held = toCi(store, 'held-withdrawn');
  held('pr-review-start', { detail: 'Comment.' });
  held('question', PR_QUESTION);
  held('merged', { detail: 'Merged.' });
  assert.equal(storyOf(store, 'held-withdrawn').phase, 'retro');
  assert.throws(() => held('answer', { question: 'pr-1-1', answer: 0 }), refusedWith(/^Question pr-1-1 was withdrawn: The PR merged\.$/));
  assert.equal(questionOf(store, 'held-withdrawn', 'pr-1-1').answer, undefined);
});

test('withdraw-question settles a superseded planning question with its reason, so the replacement can be asked and the plan recorded', t => {
  const store = fixture(t)();
  start(store, 'superseded');
  const record = writer(store, 'superseded');
  const ask = id => ({ question: id, prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  record('question', ask('q1'));
  assert.throws(() => record('plan', { detail: 'Plan.', comparison: false }), refusedWith(/./));
  record('question', ask('r1'));
  const event = record('withdraw-question', { question: 'q1', detail: 'Superseded by r1.' });
  assert.deepEqual(store.history('superseded').filter(item => item.type === 'withdraw-question').map(item => item.detail), ['q1 withdrawn: Superseded by r1.']);
  assert.equal(event.revision, storyOf(store, 'superseded').revision);
  const withdrawn = questionOf(store, 'superseded', 'q1');
  assert.equal(withdrawn.withdrawn.reason, 'Superseded by r1.');
  assert.ok(Date.parse(withdrawn.withdrawn.at) > 0);
  assert.equal(withdrawn.answer, undefined);
  assert.throws(() => record('answer', { question: 'q1', answer: 0 }), refusedWith(/^Question q1 was withdrawn: Superseded by r1\.$/));
  assert.throws(() => record('withdraw-question', { question: 'q1', detail: 'Again.' }), refusedWith(/^Question is unavailable, answered or already withdrawn\.$/));
  assert.throws(() => record('question', ask('q1')), refusedWith(/^Question ID already exists\.$/));
  record('answer', { question: 'r1', answer: 1 });
  assert.throws(() => record('withdraw-question', { question: 'r1', detail: 'Too late.' }), refusedWith(/^Question is unavailable, answered or already withdrawn\.$/));
  assert.throws(() => record('withdraw-question', { question: 'none', detail: 'Missing.' }), refusedWith(/^Question is unavailable, answered or already withdrawn\.$/));
  record('plan', { detail: 'Plan.', comparison: false });
  assert.equal(storyOf(store, 'superseded').phase, 'approval');
});

test('withdraw-question needs a reason, takes no other field, and is refused on a closed story', t => {
  const store = fixture(t)();
  start(store, 'reasons');
  const record = writer(store, 'reasons');
  record('question', { question: 'q1', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  assert.throws(() => record('withdraw-question', { question: 'q1' }), error => error.status === 400 && /^reason is required/.test(error.message));
  assert.throws(() => record('withdraw-question', { question: 'q1', detail: 'Superseded.', answer: 0 }), error => error.status === 400 && /^withdraw-question does not take answer\. It takes question, detail\.$/.test(error.message));
  assert.equal(questionOf(store, 'reasons', 'q1').withdrawn, undefined);

  const closed = toRetro(store, 'closed-notice');
  closed('handoff', { detail: 'Lessons.' });
  closed('merged', { detail: 'Merged.' });
  assert.equal(storyOf(store, 'closed-notice').phase, 'closed');
  closed('question', { question: 'action-jarvis-1', prompt: 'Action for you: Jarvis could not run.', options: ['Done', 'Hold'], recommended: 0 });
  assert.throws(() => closed('withdraw-question', { question: 'action-jarvis-1', detail: 'Not needed.' }), refusedWith(/^The story is closed\.$/));
});

test('a PR review question left open at a merge before any retro is withdrawn, and the retro handoff closes the story', t => {
  const store = fixture(t)();
  const record = toCi(store, 'path-b');
  record('pr-review-start', { detail: 'Comment.' });
  record('question', PR_QUESTION);
  record('merged', { detail: 'Merged.' });
  assert.equal(storyOf(store, 'path-b').phase, 'retro');
  assert.ok(questionOf(store, 'path-b', 'pr-1-1').withdrawn);
  record('handoff', { detail: 'Lessons.' });
  const closed = storyOf(store, 'path-b');
  assert.equal(closed.phase, 'closed');
  assert.ok(closed.retro.completedAt);
  assert.ok(closed.questions.every(question => question.answer || question.withdrawn));
});

test('a withdrawn PR question does not hold the story in lessons: only its lesson PR does', t => {
  const store = fixture(t)();
  const record = toCi(store, 'path-c');
  record('pr-review-start', { detail: 'Comment.' });
  record('question', PR_QUESTION);
  record('merged', { detail: 'Merged.' });
  record('lesson-pr', { by: 'jarvis', url: 'https://github.com/example/repo/pull/10' });
  record('handoff', { detail: 'Lessons.' });
  assert.equal(storyOf(store, 'path-c').phase, 'lessons');
  assert.throws(() => record('handoff', { detail: 'Closing.' }), refusedWith(/Lesson PRs still open: https:\/\/github.com\/example\/repo\/pull\/10\./));
});

test('a merge recorded during an unmerged retro withdraws only open PR review questions and keeps retro questions answerable', t => {
  const store = fixture(t)();
  const record = toCi(store, 'retro-merge');
  record('question', PR_QUESTION);
  record('retro-start', { detail: 'Review lessons.' });
  assert.equal(storyOf(store, 'retro-merge').phase, 'retro');
  record('question', { question: 'retro-1', prompt: 'Keep the lesson?', options: ['Yes', 'No'], recommended: 0 });
  record('merged', { detail: 'Merged.' });
  assert.ok(questionOf(store, 'retro-merge', 'pr-1-1').withdrawn);
  assert.equal(questionOf(store, 'retro-merge', 'retro-1').withdrawn, undefined);
  assert.match(lastEvent(store, 'retro-merge', 'merged').detail, /Withdrawn because the PR merged: pr-1-1\./);
  assert.doesNotMatch(lastEvent(store, 'retro-merge', 'merged').detail, /retro-1/);
  record('answer', { question: 'retro-1', answer: 0 });
  assert.equal(questionOf(store, 'retro-merge', 'retro-1').answer, 'Yes');
  assert.throws(() => record('answer', { question: 'pr-1-1', answer: 0 }), refusedWith(/withdrawn/));
});

test('once the merge is recorded a new PR review question is refused, while a retro question is accepted', t => {
  const store = fixture(t)();
  const record = toCi(store, 'late-pr');
  record('pr-review-start', { detail: 'Comment.' });
  record('merged', { detail: 'Merged.' });
  assert.throws(() => record('question', { ...PR_QUESTION, question: 'pr-1-2' }), refusedWith(/^The PR merged; a PR review question is moot\.$/));
  assert.equal(questionOf(store, 'late-pr', 'pr-1-2'), undefined);
  record('question', { question: 'retro-1', prompt: 'Keep the lesson?', options: ['Yes', 'No'], recommended: 0 });
  assert.ok(questionOf(store, 'late-pr', 'retro-1'));
});

test('the closing handoff of a merged retro is refused while a question is open and closes once it is answered', t => {
  const store = fixture(t)();
  const record = toCi(store, 'open-at-close');
  record('merged', { detail: 'Merged.' });
  record('question', { question: 'late', prompt: 'Keep the lesson?', options: ['Yes', 'No'], recommended: 0 });
  assert.throws(() => record('handoff', { detail: 'Lessons.' }), refusedWith(/^The story has open questions\.$/));
  assert.equal(storyOf(store, 'open-at-close').phase, 'retro');
  record('answer', { question: 'late', answer: 1 });
  record('handoff', { detail: 'Lessons.' });
  assert.equal(storyOf(store, 'open-at-close').phase, 'closed');
});

test('the unmerged retro handoff back to ci is not refused for an open question', t => {
  const store = fixture(t)();
  const record = toRetro(store, 'unmerged-open');
  record('question', { question: 'retro-1', prompt: 'Keep the lesson?', options: ['Yes', 'No'], recommended: 0 });
  record('handoff', { detail: 'Lessons.' });
  assert.equal(storyOf(store, 'unmerged-open').phase, 'ci');
});

test('a merge from ci, merge or pr-review with no retro started holds the story in retro, takes questions and answers there, and closes at the retro handoff', t => {
  const store = fixture(t)();
  for (const from of ['ci', 'merge', 'pr-review']) {
    const story = 'held-from-' + from;
    const record = toCi(store, story);
    if (from === 'merge') record('pr-ready', { detail: 'Checks passed.' });
    if (from === 'pr-review') record('pr-review-start', { detail: 'Comment.' });
    if (from !== 'merge') {
      record('assign-worker', { session: 'worker-' + from });
      record('blocked', { detail: 'Waiting.' });
      assert.throws(() => record('merged', { detail: 'Merged in ' + from + '.' }), error => error.status === 409 && /A worker is still assigned. Record release-worker yourself with this assignment, then record merged again./.test(error.message), from);
      assert.equal(storyOf(store, story).phase, from);
      record('release-worker', { assignment: storyOf(store, story).worker.id, detail: 'Stopped: the PR merged.' });
    }
    record('merged', { detail: 'Merged in ' + from + '.' });
    const held = storyOf(store, story);
    assert.equal(held.phase, 'retro', 'merged from ' + from + ' holds the story in the retro');
    assert.ok(Date.parse(held.retro.mergedAt) > 0, from);
    assert.equal(held.retro.mergeDetail, 'Merged in ' + from + '.', from);
    assert.equal(held.retro.detail, 'Merged in ' + from + '.', from);
    assert.ok(held.retro.startedAt, from);
    assert.equal(held.retro.returnPhase, undefined, from);
    assert.equal(held.blocked, undefined, from);
    assert.equal(held.worker, undefined, from);
    record('assign-worker', { session: 'retro-' + from });
    record('question', { question: 'keep', prompt: 'Keep the lesson?', options: ['Yes', 'No'], recommended: 0 });
    record('answer', { question: 'keep', answer: 1 });
    assert.equal(storyOf(store, story).questions.at(-1).answer, 'No', from);
    assert.throws(() => record('handoff', { detail: 'Lessons.' }), /A worker is still assigned. Record release-worker yourself with this assignment, then record handoff again./, from);
    record('release-worker', { assignment: storyOf(store, story).worker.id, detail: 'Retro done.' });
    record('handoff', { detail: 'Lessons.' });
    const closed = storyOf(store, story);
    assert.equal(closed.phase, 'closed', from);
    assert.equal(closed.retro.detail, 'Lessons.', from);
    assert.ok(closed.retro.completedAt, from);
    assert.ok(closed.retro.mergedAt, from);
  }
});

test('document evidence accepts markdown, json, and text only', t => {
  const store = fixture(t)();
  const directory = mkdtempSync(join(tmpdir(), 'jarvis-doc-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const design = join(directory, 'design.md');
  const exe = join(directory, 'tool.exe');
  writeFileSync(design, '# Design\n- Approved.');
  writeFileSync(exe, 'MZ');
  start(store, 'docs');
  const record = writer(store, 'docs');
  record('artifact', { path: design, kind: 'document', detail: 'Approved design.' });
  assert.throws(() => record('artifact', { path: exe, kind: 'document', detail: 'No.' }), /Markdown, JSON, or text/);
  assert.throws(() => record('artifact', { path: design, kind: 'before', detail: 'No.' }), /PNG/);
  assert.equal(store.handover('docs').story.artifacts[0].kind, 'document');
});

test('the handover carries the 10 most recent events while the snapshot keeps 40 and the history keeps all', t => {
  const store = fixture(t)();
  start(store, 'long');
  const record = writer(store, 'long');
  record('question', { question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 1 });
  const answer = record('answer', { question: 'scope', answer: 1 });
  for (let step = 0; step < 50; step += 1) record('activity', { detail: 'Step ' + step + '.' });
  const all = store.history('long');
  assert.equal(all.length, 54);
  const packet = store.handover('long');
  assert.deepEqual(packet.story.events.map(event => event.seq), all.slice(0, 10).map(event => event.seq));
  assert.deepEqual(store.snapshot()[0].events.map(event => event.seq), all.slice(0, 40).map(event => event.seq));
  assert.ok(packet.pending.some(event => event.seq === answer.seq), 'unacknowledged news is not capped');
  assert.equal(packet.story.questions[0].answer, 'Selected');
});

const REVIEW_PR = 'https://github.com/acme/widgets/pull/7';
const REVIEW_HEAD = 'c'.repeat(40);

function toCi(store, story) {
  start(store, story);
  const record = writer(store, story);
  toGreen(record, false);
  record('handoff', { detail: 'Gates passed.', command: 'node --test' });
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  record('handoff', { detail: 'Reviewed.' });
  record('pr-opened', { url: REVIEW_PR });
  return record;
}

function review(keys = [], extra = {}) {
  return {
    approvals: [], changesRequested: [], unresolved: keys.filter(key => key.startsWith('PRRT_')).length, earlier: 0,
    items: keys.slice(0, 10).map(key => ({ key, kind: key.startsWith('PRRT_') ? 'thread' : 'comment', author: 'reviewer-a', bot: false,
      excerpt: 'Please rename this helper.', url: REVIEW_PR + '#' + key })),
    keys, more: false, lastActivityAt: '2026-01-01T12:00:00.000Z', ...extra,
  };
}

const observed = (keys, extra) => ({ url: REVIEW_PR, observation: { head: REVIEW_HEAD, status: 'running', failedCount: 0, failures: [], review: review(keys, extra) } });

test('Hawkeye stores the review it observed with the checks', t => {
  const store = fixture(t)();
  const record = toCi(store, 'seen');
  record('pr-observed', observed(['PRRT_1:PRRC_1'], { approvals: ['reviewer-c'], changesRequested: ['reviewer-b'], earlier: 2 }));
  const stored = store.handover('seen').story.prObservation.review;
  assert.ok(stored, 'the observation keeps its review');
  assert.deepEqual([stored.approvals, stored.changesRequested, stored.unresolved, stored.earlier, stored.keys],
    [['reviewer-c'], ['reviewer-b'], 1, 2, ['PRRT_1:PRRC_1']]);
  assert.equal(stored.items[0].bot, false);
  assert.equal(stored.lastActivityAt, '2026-01-01T12:00:00.000Z');
  assert.throws(() => record('pr-observed', observed(['x'], { keys: 'x' })), error => error.status === 400, 'a review without a key list is refused');
  assert.throws(() => record('pr-observed', observed(['x'], { unresolved: -1 })), error => error.status === 400, 'a negative count is refused');
});

test('new feedback and a reopened blocker wake once, resolution and activity alone stay quiet', t => {
  const store = fixture(t)();
  const record = toCi(store, 'woken');
  const quiet = record('pr-observed', observed([]));
  assert.equal(quiet.wake, false, 'a first observation with running checks and no feedback does not wake');
  const fresh = record('pr-observed', observed(['PRRT_1:PRRC_1']));
  assert.equal(fresh.wake, true, 'a new thread wakes Jarvis');
  const event = store.pendingFor('woken').find(item => item.seq === fresh.seq);
  assert.ok(event, 'the review wake is pending for Jarvis');
  assert.equal(event.observation.review.items[0].key, 'PRRT_1:PRRC_1', 'the comments travel with the wake');
  assert.ok(record('pr-observed', observed(['PRRT_1:PRRC_1'])).unchanged, 'an identical observation records nothing');
  const later = record('pr-observed', observed(['PRRT_1:PRRC_1'], { lastActivityAt: '2026-01-02T12:00:00.000Z' }));
  assert.ok(later.seq && later.wake === false, 'a newer activity time alone is recorded without waking');
  const resolved = record('pr-observed', observed([]));
  assert.ok(resolved.seq && resolved.wake === false, 'a resolved thread is recorded without waking');
  assert.equal(record('pr-observed', observed(['PRRT_1:PRRC_1'])).wake, true, 'the same thread blocks review again');
  assert.equal(record('pr-observed', observed(['PRRT_1:PRRC_2'])).wake, true, 'a reply in the thread is new feedback');
  assert.equal(store.handover('woken').story.phase, 'ci', 'the observation never changes the phase');
});

for (const [name, clear, blocked] of [
  ['vote', review([], { approvals: ['owner'] }), review([], { changesRequested: ['owner'] })],
  ['thread', review(), review(['PRRT_1:PRRC_1'])],
]) {
  test('a returning ' + name + ' blocker revokes readiness and wakes once without new comments', t => {
    const store = fixture(t)();
    const record = toCi(store, name);
    const observe = review => record('pr-observed', { url: REVIEW_PR, observation: { head: REVIEW_HEAD, status: 'passed', failedCount: 0, failures: [], review } });
    observe(blocked);
    observe(clear);
    const ready = () => record('pr-ready', { head: REVIEW_HEAD, detail: 'Passed.' });
    ready();
    const result = observe(blocked);
    assert.equal(result.feedback, true);
    assert.equal(result.wake, true);
    const story = store.handover(name).story;
    assert.equal(story.phase, 'ci');
    assert.equal(story.readyHead, undefined);
    const event = store.pendingFor(name).find(item => item.seq === result.seq);
    assert.equal(event.phase, 'ci');
    assert.match(event.detail, /Review blocks readiness/);
    assert.throws(ready, refused409);
    assert.ok(observe(blocked).unchanged);
    assert.equal(observe({ ...blocked, earlier: 2 }).wake, false);
    observe(clear);
    ready();
  });
}

test('a returning conversation comment does not wake a second time', t => {
  const store = fixture(t)();
  const record = toCi(store, 'conversation');
  record('pr-observed', observed(['IC_1']));
  record('pr-observed', observed([]));
  assert.equal(record('pr-observed', observed(['IC_1'])).wake, false);
});

test('a failed continuation cannot leave a previous clean GitHub review usable', async t => {
  const store = fixture(t)();
  const record = toCi(store, 'partial');
  const ready = () => record('pr-ready', { head: REVIEW_HEAD, detail: 'Passed.' });
  const empty = { nodes: [], pageInfo: { hasNextPage: false } };
  let fail = false;
  const run = async (_, args) => {
    if (args[0] === 'pr') return { stdout: JSON.stringify({ url: REVIEW_PR, state: 'OPEN', headRefOid: REVIEW_HEAD, statusCheckRollup: [{ state: 'SUCCESS' }] }) };
    if (args.includes('cursor=next')) throw new Error('page two timed out');
    const reviewThreads = fail ? { nodes: [{ id: 'T', isResolved: false, isOutdated: false, comments: empty }],
      pageInfo: { hasNextPage: true, endCursor: 'next' } } : empty;
    const pullRequest = { headRefOid: REVIEW_HEAD, createdAt: '2026-01-01T12:00:00Z', reviewThreads, latestOpinionatedReviews: empty, comments: empty, reviews: empty };
    return { stdout: JSON.stringify({ data: { repository: { pullRequest } } }) };
  };
  const warnings = [];
  const poll = () => watchOnce(store, { readPr: () => readGitHubPr(REVIEW_PR, undefined, [], { run }), warn: message => warnings.push(message) });
  await poll();
  ready();
  fail = true;
  assert.equal((await poll()).length, 1);
  assert.equal(warnings.length, 1);
  const story = store.handover('partial').story;
  assert.equal(story.phase, 'ci');
  assert.equal(story.prObservation.review.unresolved, 1);
  assert.equal(story.prObservation.review.moreThreads, true);
  assert.throws(ready, refused409);
  assert.deepEqual(await poll(), []);
  fail = false;
  await poll();
  ready();
});

test('a legacy ready story with ambiguous pagination loses readiness on a confirmed rejection', t => {
  const store = fixture(t)();
  const record = toCi(store, 'legacy-ready');
  const observe = review => record('pr-observed', { url: REVIEW_PR, observation: { head: REVIEW_HEAD, status: 'passed', failedCount: 0, failures: [], review } });
  observe(review());
  record('pr-ready', { head: REVIEW_HEAD, detail: 'Passed.' });
  const db = new DatabaseSync(store.dbPath);
  try {
    db.prepare("UPDATE stories SET state = json_set(state, '$.prObservation.review.more', json('true')) WHERE id = ?").run('legacy-ready');
  } finally {
    db.close();
  }
  const blocked = review([], { changesRequested: ['owner'], moreThreads: false, moreOpinions: false });
  assert.equal(observe(blocked).wake, true);
  const story = store.handover('legacy-ready').story;
  assert.equal(story.phase, 'ci');
  assert.equal(story.readyHead, undefined);
  assert.ok(observe(blocked).unchanged);
});

test('oversized review evidence keeps blockers and subsequent check and merge updates', async t => {
  const store = fixture(t)();
  const record = toCi(store, 'large');
  const keys = Array.from({ length: 1000 }, (_, i) => 'PRRT_abcdefghijklmnop:PRRC_abcdefghijklmnop' + i);
  const evidence = review(keys, { moreThreads: false, moreOpinions: false, changesRequested: ['reviewer'] });
  for (const item of evidence.items) item.excerpt = '\u6771'.repeat(200);
  const poll = status => watchOnce(store, {
    readPr: async () => ({ head: REVIEW_HEAD, status, failedCount: status === 'failed' ? 1 : 0,
      failures: status === 'failed' ? ['build'] : [], review: evidence }),
    warn: message => assert.fail(message),
  });
  const saved = () => store.handover('large').story.prObservation;
  await poll('passed');
  assert.equal(saved().review.unresolved, 1000);
  assert.deepEqual(saved().review.changesRequested, ['reviewer']);
  assert.equal(saved().review.more, true);
  assert.ok(saved().review.keys.length < 1000);
  assert.equal(saved().review.keys[0], keys[0]);
  assert.equal(saved().review.items[0].excerpt, evidence.items[0].excerpt);
  assert.throws(() => record('pr-ready', { head: REVIEW_HEAD, detail: 'Passed.' }), refused409);
  assert.deepEqual(await poll('passed'), []);
  await poll('failed');
  assert.deepEqual(saved().failures, ['build']);
  await poll('merged');
  assert.equal(saved().status, 'merged');
});

test('unread threads or opinions block readiness while older conversation pages do not', t => {
  const store = fixture(t)();
  const record = toCi(store, 'pages');
  const observe = flags => record('pr-observed', { url: REVIEW_PR, observation: { head: REVIEW_HEAD, status: 'passed',
    failedCount: 0, failures: [], review: review([], { more: true, ...flags }) } });
  const ready = () => record('pr-ready', { head: REVIEW_HEAD, detail: 'Passed.' });
  for (const flags of [{}, { moreThreads: true, moreOpinions: false }, { moreThreads: false, moreOpinions: true }]) {
    observe(flags);
    assert.throws(ready, refusedWith(/unread threads or opinions/));
  }
  observe({ moreThreads: false, moreOpinions: false });
  ready();
});

test('a conversation comment needs an owner decision before handoff or readiness', t => {
  const store = fixture(t)();
  const record = toCi(store, 'respond');
  record('pr-observed', { url: REVIEW_PR, observation: { head: REVIEW_HEAD, status: 'passed', failedCount: 0, failures: [], review: review(['IC_1']) } });
  record('pr-review-start', { detail: 'A conversation comment.' });
  record('question', PR_QUESTION);
  record('question', QUESTION('action-jarvis-1'));
  const handoff = () => record('handoff', { detail: 'Responded.', seen: ['IC_1'] });
  assert.throws(handoff, refusedWith(/PR review still has open questions/));
  record('answer', { question: PR_QUESTION.question, answer: 0 });
  handoff();
  record('question', QUESTION('pr-2-1'));
  const ready = () => record('pr-ready', { head: REVIEW_HEAD, detail: 'Passed.' });
  assert.throws(ready, refusedWith(/PR review still has open questions/));
  record('withdraw-question', { question: 'pr-2-1', detail: 'Owner replied on the PR.' });
  ready();
});

test('a new head still wakes as before when the review is unchanged', t => {
  const store = fixture(t)();
  const record = toCi(store, 'heads');
  record('pr-observed', observed(['IC_1']));
  const moved = record('pr-observed', { url: REVIEW_PR, observation: { head: 'e'.repeat(40), status: 'running', failedCount: 0, failures: [], review: review(['IC_1']) } });
  assert.equal(moved.wake, true);
  assert.match(store.pendingFor('heads').find(item => item.seq === moved.seq).detail, /New head/);
});

test('PR review is a detour from ci or merge that returns to ci', t => {
  const store = fixture(t)();
  const record = toCi(store, 'detour');
  record('pr-observed', observed(['PRRT_1:PRRC_1']));
  assert.throws(() => record('pr-review-start', {}), error => error.status === 400 && /review feedback/.test(error.message), 'pr-review-start names the feedback');
  const started = record('pr-review-start', { detail: 'One new thread from reviewer-a.' });
  let story = store.handover('detour').story;
  assert.equal(story.phase, 'pr-review');
  assert.deepEqual([story.prReview.returnPhase, story.prReview.detail], ['ci', 'One new thread from reviewer-a.']);
  assert.ok(store.pendingFor('detour').some(event => event.seq === started.seq), 'pr-review-start wakes Jarvis to staff the worker');
  assert.ok(store.watchTargets().some(item => item.id === 'detour'), 'Hawkeye keeps watching during PR review');
  record('assign-worker', { session: 'hawkeye-1' });
  story = store.handover('detour').story;
  assert.equal(story.worker.role, 'watcher', 'Hawkeye runs PR review');
  assert.throws(() => record('retro-start', { detail: 'Too early.' }), error => error.status === 409, 'a retro starts only from ci or merge');
  record('release-worker', { assignment: story.worker.id, detail: 'Replies posted, threads resolved.' });
  record('handoff', { detail: 'Two fixes pushed; both threads answered and resolved.' });
  story = store.handover('detour').story;
  assert.equal(story.phase, 'ci');
  assert.equal(story.prReview.detail, 'Two fixes pushed; both threads answered and resolved.');
  record('pr-observed', { url: REVIEW_PR, observation: { head: REVIEW_HEAD, status: 'passed', failedCount: 0, failures: [], review: review([]) } });
  record('pr-ready', { head: REVIEW_HEAD, detail: 'Checks passed; review clear.' });
  record('pr-review-start', { detail: 'A comment arrived after readiness.' });
  story = store.handover('detour').story;
  assert.equal(story.phase, 'pr-review', 'PR review starts from merge too');
  assert.equal(story.readyHead, undefined, 'PR review clears readiness');
  record('handoff', { detail: 'Answered.' });
  assert.equal(store.handover('detour').story.phase, 'ci', 'PR review returns to ci even when started from merge');
});

test('PR review starts only while a PR is open, and can go back to build or close on a merge', t => {
  const store = fixture(t)();
  start(store, 'early');
  const early = writer(store, 'early');
  toGreen(early);
  assert.throws(() => early('pr-review-start', { detail: 'No PR yet.' }), error => error.status === 409);
  const record = toCi(store, 'back');
  record('pr-review-start', { detail: 'reviewer-a asks for a redesign.' });
  record('return-to-build', { threads: BACK, detail: 'The owner asked for a larger change.' });
  assert.equal(store.handover('back').story.phase, 'building');
  const merged = toCi(store, 'merged');
  merged('pr-review-start', { detail: 'One comment.' });
  merged('merged', { detail: 'GitHub reports the PR merged.' });
  assert.equal(store.handover('merged').story.phase, 'retro', 'a merge in pr-review before the retro holds the story in the retro');
  merged('handoff', { detail: 'Lessons recorded.' });
  assert.equal(store.handover('merged').story.phase, 'closed');
});

test('PRWAKE-1: in pr-review a key in neither prSeen nor the previous observation wakes Jarvis once as review feedback, and prSeen stays put', t => {
  const store = fixture(t)();
  const record = toCi(store, 'inside');
  record('pr-observed', observed(['PRRT_1:PRRC_1']));
  record('pr-review-start', { detail: 'One new thread.' });
  const before = store.handover('inside').story.prSeen;
  const during = record('pr-observed', observed(['PRRT_1:PRRC_1', 'IC_2']));
  assert.ok(during.seq, 'the observation is recorded in pr-review');
  assert.equal(during.wake, true, 'a new key wakes in pr-review');
  assert.equal(during.feedback, true, 'it is review feedback');
  const row = pendingOf(store, 'inside', during);
  assert.ok(row, 'the row is pending');
  assert.match(row.detail, /New feedback · 1 item$/);
  assert.ok(record('pr-observed', observed(['PRRT_1:PRRC_1', 'IC_2'])).unchanged, 'the same observation again records nothing');
  const dropped = record('pr-observed', observed(['PRRT_1:PRRC_1']));
  assert.notEqual(dropped.wake, true, 'an observation that only drops a key does not wake');
  assert.notEqual(dropped.feedback, true);
  assert.deepEqual(store.handover('inside').story.prSeen, before, 'prSeen does not move in pr-review');
});

test('PRWAKE-1: a key the previous pr-review observation held does not wake again, and wakes in ci after a handoff that omits it', t => {
  const store = fixture(t)();
  const record = toCi(store, 'carried');
  record('pr-observed', observed(['PRRT_1:PRRC_1']));
  record('pr-review-start', { detail: 'One new thread.' });
  assert.equal(record('pr-observed', observed(['PRRT_1:PRRC_1', 'IC_2'])).wake, true);
  const next = record('pr-observed', observed(['PRRT_1:PRRC_1', 'IC_2', 'IC_3']));
  assert.equal(next.wake, true);
  assert.match(pendingOf(store, 'carried', next).detail, /New feedback · 1 item$/, 'only the key the previous observation lacked counts');
  record('handoff', { detail: 'Answered the first thread.', seen: ['PRRT_1:PRRC_1'] });
  const after = record('pr-observed', observed(['PRRT_1:PRRC_1', 'IC_2', 'IC_3', 'IC_4']));
  assert.equal(after.wake, true, 'keys the worker did not hand off as seen wake in ci');
  assert.match(pendingOf(store, 'carried', after).detail, /New feedback · 3 items$/);
});

test('PRWAKE-1: the first ci observation after pr-review wakes for a key pr-review saw and the handoff left unseen', t => {
  const store = fixture(t)();
  const record = toCi(store, 'handed');
  record('pr-observed', observed(['PRRT_1:PRRC_1']));
  record('pr-review-start', { detail: 'One new thread.' });
  assert.equal(record('pr-observed', observed(['PRRT_1:PRRC_1', 'IC_2'])).wake, true);
  record('handoff', { detail: 'Answered.', seen: ['PRRT_1:PRRC_1'] });
  const after = record('pr-observed', observed(['PRRT_1:PRRC_1', 'IC_2']));
  assert.equal(after.wake, true);
  assert.match(pendingOf(store, 'handed', after).detail, /New feedback · 1 item$/);
});

test('PRWAKE-1: in pr-review a key in prSeen but absent from the previous observation does not wake', t => {
  const store = fixture(t)();
  const record = toCi(store, 'known');
  record('pr-observed', observed(['PRRT_1:PRRC_1', 'IC_2']));
  record('pr-review-start', { detail: 'Two items.' });
  record('pr-observed', observed(['IC_2']));
  const back = record('pr-observed', observed(['PRRT_1:PRRC_1', 'IC_2']));
  assert.notEqual(back.wake, true, 'a key the worker already handled is not news');
  assert.notEqual(back.feedback, true);
});

test('PRWAKE-1: two new keys in one pr-review observation wake once, and a key that drops out and returns wakes once more', t => {
  const store = fixture(t)();
  const record = toCi(store, 'pair');
  record('pr-observed', observed(['PRRT_1:PRRC_1']));
  record('pr-review-start', { detail: 'One new thread.' });
  const two = record('pr-observed', observed(['PRRT_1:PRRC_1', 'IC_2', 'IC_3']));
  assert.equal(two.wake, true);
  assert.match(pendingOf(store, 'pair', two).detail, /New feedback · 2 items$/);
  record('pr-observed', observed(['PRRT_1:PRRC_1', 'IC_3']));
  const back = record('pr-observed', observed(['PRRT_1:PRRC_1', 'IC_2', 'IC_3']));
  assert.equal(back.wake, true, 'the accepted cost: a returning key wakes once more');
  assert.match(pendingOf(store, 'pair', back).detail, /New feedback · 1 item$/);
});

test('PRWAKE-1: in pr-review a first review after an observation with no review wakes once and does not throw', t => {
  const store = fixture(t)();
  const record = toCi(store, 'bare');
  const bare = observed([]);
  delete bare.observation.review;
  record('pr-observed', bare);
  assert.equal(store.handover('bare').story.prObservation.review, undefined, 'the previous observation carries no review');
  record('pr-review-start', { detail: 'One new thread.' });
  let first;
  assert.doesNotThrow(() => { first = record('pr-observed', observed(['PRRT_1:PRRC_1'])); });
  assert.equal(first.wake, true, 'the first key wakes in pr-review');
  assert.equal(first.feedback, true);
  assert.match(pendingOf(store, 'bare', first).detail, /New feedback · 1 item$/);
});

test('PRWAKE-1: in pr-review the first observation of a story with no earlier observation wakes once and does not throw', t => {
  const store = fixture(t)();
  const record = toCi(store, 'none');
  assert.equal(store.handover('none').story.prObservation, undefined, 'no observation was recorded before pr-review');
  record('pr-review-start', { detail: 'One new thread.' });
  let first;
  assert.doesNotThrow(() => { first = record('pr-observed', observed(['PRRT_1:PRRC_1'])); });
  assert.equal(first.wake, true, 'the first key wakes in pr-review');
  assert.equal(first.feedback, true);
  assert.match(pendingOf(store, 'none', first).detail, /New feedback · 1 item$/);
});

test('PRWAKE-1: in pr-review a blocking review and a failed check wake no one beyond the assigned worker', t => {
  const store = fixture(t)();
  const record = toCi(store, 'blocking');
  record('pr-observed', observed(['PRRT_1:PRRC_1']));
  record('pr-review-start', { detail: 'One new thread.' });
  const blocking = record('pr-observed', observed(['PRRT_1:PRRC_1'], { changesRequested: ['reviewer-a'] }));
  assert.notEqual(blocking.feedback, true, 'a newly blocking review is not feedback in pr-review');
  assert.notEqual(blocking.wake, true);
  const failed = record('pr-observed', { url: REVIEW_PR, observation: { head: REVIEW_HEAD, status: 'failed', failedCount: 1, failures: ['unit'], review: review(['PRRT_1:PRRC_1'], { changesRequested: ['reviewer-a'] }) } });
  assert.notEqual(failed.feedback, true);
  const stored = store.handover('blocking').story.events.find(event => event.seq === failed.seq);
  assert.equal(stored.phase, 'pr-review', 'the failed check is stored in pr-review, where the coordinator holds it');
  assert.equal(stored.feedback, undefined);
});

test('feedback first seen in a PR review that went back to build wakes on the first observation afterwards, even when unchanged', t => {
  const store = fixture(t)();
  const record = toCi(store, 'rebuilt');
  record('pr-observed', observed(['PRRT_1:PRRC_1']));
  record('pr-review-start', { detail: 'One new thread.' });
  record('pr-observed', observed(['PRRT_1:PRRC_1', 'IC_2']));
  record('return-to-build', { threads: BACK, detail: 'The owner asked for a larger change.' });
  record('handoff', { detail: 'Verified green.', command: 'npm test' });
  record('handoff', { detail: 'Gates pass.', command: 'node --test' });
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  record('handoff', { detail: 'Reviewed.' });
  record('pr-opened', { url: REVIEW_PR });
  assert.equal(store.handover('rebuilt').story.phase, 'ci');
  const again = record('pr-observed', observed(['PRRT_1:PRRC_1', 'IC_2']));
  assert.equal(again.wake, true, 'the identical observation still wakes for the comment never brought to Jarvis');
  assert.ok(record('pr-observed', observed(['PRRT_1:PRRC_1', 'IC_2'])).unchanged, 'once woken, the same observation records nothing');
});

test('feedback a PR review handled before going back to build stays quiet once the story is back in ci', t => {
  const store = fixture(t)();
  const record = toCi(store, 'handled');
  record('pr-observed', observed(['PRRT_1:PRRC_1']));
  record('pr-review-start', { detail: 'One new thread.' });
  record('pr-observed', observed(['PRRT_1:PRRC_1', 'IC_2', 'IC_3']));
  assert.throws(() => record('return-to-build', { threads: BACK, detail: 'Larger change.', seen: 'IC_2' }), error => error.status === 400, 'seen is a list of review keys');
  assert.throws(() => record('return-to-build', { threads: BACK, detail: 'Larger change.', seen: [''] }), error => error.status === 400, 'a blank review key is refused');
  record('return-to-build', { threads: BACK, detail: 'The owner asked for a larger change.', seen: ['PRRT_1:PRRC_1', 'IC_2'] });
  record('handoff', { detail: 'Verified green.', command: 'npm test' });
  record('handoff', { detail: 'Gates pass.', command: 'node --test' });
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  record('handoff', { detail: 'Reviewed.' });
  record('pr-opened', { url: REVIEW_PR });
  assert.equal(record('pr-observed', observed(['PRRT_1:PRRC_1', 'IC_2'])).wake, false, 'the conversation comment the worker answered does not wake Jarvis again');
  const unhandled = record('pr-observed', observed(['PRRT_1:PRRC_1', 'IC_2', 'IC_3']));
  assert.equal(unhandled.wake, true, 'feedback the worker did not hand off as seen still wakes');
  assert.match(store.pendingFor('handled').find(event => event.seq === unhandled.seq).detail, /New feedback · 1 item/);
});

test('a still-current key never wakes again, however many keys the story has seen', t => {
  const store = fixture(t)();
  const record = toCi(store, 'pruned');
  record('pr-observed', observed(['PRRT_keep:PRRC_1']));
  for (let round = 0; round < 3; round += 1) {
    const batch = Array.from({ length: 500 }, (_, n) => 'IC_' + round + '_' + n);
    const woken = record('pr-observed', observed(['PRRT_keep:PRRC_1', ...batch]));
    assert.match(store.pendingFor('pruned').find(event => event.seq === woken.seq).detail, /New feedback · 500 items$/, 'round ' + round + ' counts only its new comments');
  }
  assert.equal(record('pr-observed', observed(['PRRT_keep:PRRC_1'])).wake, false, 'the thread seen first is still not new');
});

test('a review wake still names the assigned worker', t => {
  const store = fixture(t)();
  const record = toCi(store, 'named');
  record('assign-worker', { session: 'hawkeye-1' });
  const woken = record('pr-observed', observed(['IC_1']));
  const event = store.pendingFor('named').find(item => item.seq === woken.seq);
  assert.equal(event.feedback, true);
  assert.equal(event.worker?.id, store.handover('named').story.worker.id);
});

test('the worker records the comment ids it posts, and Hawkeye passes them to the reader', async t => {
  const store = fixture(t)();
  const record = toCi(store, 'posted');
  record('pr-review-start', { detail: 'One new thread.' });
  record('assign-worker', { session: 'hawkeye-1' });
  const assignment = store.handover('posted').story.worker.id;
  record('activity', { assignment, detail: 'Replied in two threads.', posted: ['PRRC_9', 'IC_9'] });
  assert.deepEqual(store.handover('posted').story.prPosted, ['PRRC_9', 'IC_9']);
  const many = Array.from({ length: 600 }, (_, n) => 'IC_' + n);
  record('activity', { assignment, detail: 'Replied everywhere.', posted: many.slice(0, 300) });
  record('activity', { assignment, detail: 'Replied everywhere again.', posted: many.slice(300) });
  const kept = store.handover('posted').story.prPosted;
  assert.equal(kept.length, 500, 'posted ids are capped at 500');
  assert.ok(kept.includes('IC_599'), 'the newest ids are kept');
  let seen;
  await watchOnce(store, { readPr: async (url, signal, posted) => {
    seen = posted;
    return { head: REVIEW_HEAD, status: 'running', failedCount: 0, failures: [], review: review([]) };
  } });
  assert.deepEqual(seen, kept, 'watchOnce hands the posted ids to the reader');
});

test('readiness is refused while the observed head has changes requested or unresolved threads, but not for earlier-head feedback', t => {
  const store = fixture(t)();
  const record = toCi(store, 'gate');
  const passed = extra => ({ url: REVIEW_PR, observation: { head: REVIEW_HEAD, status: 'passed', failedCount: 0, failures: [], review: review([], extra) } });
  record('pr-observed', passed({ changesRequested: ['reviewer-b'] }));
  assert.throws(() => record('pr-ready', { head: REVIEW_HEAD, detail: 'Checks passed.' }),
    error => error.status === 409 && /change/i.test(error.message), 'changes requested on the observed head block readiness');
  record('pr-observed', passed({ unresolved: 3, keys: ['PRRT_1:a', 'PRRT_2:b', 'PRRT_3:c'] }));
  assert.throws(() => record('pr-ready', { head: REVIEW_HEAD, detail: 'Checks passed.' }),
    error => error.status === 409 && /3/.test(error.message), 'unresolved threads block readiness, and the refusal names the count');
  record('pr-observed', passed({ earlier: 2 }));
  record('pr-ready', { head: REVIEW_HEAD, detail: 'Checks passed; only earlier-head feedback remains.' });
  assert.equal(store.handover('gate').story.phase, 'merge');
});

test('a review read failure during PR review records nothing and only warns', async t => {
  const store = fixture(t)();
  const record = toCi(store, 'unread');
  record('pr-review-start', { detail: 'One new thread.' });
  const before = store.handover('unread').story.revision;
  let warnings = 0;
  assert.deepEqual(await watchOnce(store, { readPr: async () => { throw Error('GraphQL: rate limited'); }, warn: () => warnings++ }), []);
  assert.equal(warnings, 1, 'Hawkeye warns about a story it watches in pr-review');
  assert.equal(store.handover('unread').story.revision, before);
});

const observedStatus = (status, extra = {}) => ({
  url: REVIEW_PR,
  observation: { head: REVIEW_HEAD, status, failedCount: status === 'failed' ? 1 : 0, failures: status === 'failed' ? ['test'] : [], review: review([]), ...extra },
});

test('readiness is refused unless the observed head passed, and the refusal names the status', t => {
  const labels = {
    failed: /CI failed/, running: /Checks still running/, 'no-checks': /No checks reported/,
    merged: /merged/i, closed: /closed without merge/i,
  };
  for (const [status, message] of Object.entries(labels)) {
    const store = fixture(t)();
    const record = toCi(store, 'status-' + status);
    record('pr-observed', observedStatus(status));
    assert.throws(() => record('pr-ready', { head: REVIEW_HEAD, detail: 'Checks passed.' }),
      error => error.status === 409 && message.test(error.message) && /on the observed head/.test(error.message),
      'pr-ready was accepted or refused with the wrong message after a ' + status + ' observation');
    const stored = store.handover('status-' + status).story;
    assert.equal(stored.phase, 'ci', 'the story stays in ci after a ' + status + ' observation');
    assert.equal(stored.readyHead, undefined, 'no readyHead after a ' + status + ' observation');
  }
});

test('readiness is accepted once the observed head passed with a clear review', t => {
  const store = fixture(t)();
  const record = toCi(store, 'passes');
  record('pr-observed', observedStatus('running'));
  assert.throws(() => record('pr-ready', { head: REVIEW_HEAD, detail: 'Too early.' }), error => error.status === 409);
  record('pr-observed', observedStatus('passed'));
  record('pr-ready', { head: REVIEW_HEAD, detail: 'Checks passed; review clear.' });
  const story = store.handover('passes').story;
  assert.equal(story.phase, 'merge');
  assert.equal(story.readyHead, REVIEW_HEAD);
});

test('readiness that names a head is refused until Hawkeye has observed the pull request', t => {
  const store = fixture(t)();
  const record = toCi(store, 'unseen');
  assert.throws(() => record('pr-ready', { head: REVIEW_HEAD, detail: 'Checks passed.' }),
    error => error.status === 409 && /not observed/.test(error.message));
  const story = store.handover('unseen').story;
  assert.equal(story.phase, 'ci');
  assert.equal(story.readyHead, undefined);
});

test('readiness with no head is accepted while there is no observation', t => {
  const store = fixture(t)();
  const record = toCi(store, 'unwatched');
  record('pr-ready', { detail: 'The pull request is not on github.com.' });
  assert.equal(store.handover('unwatched').story.phase, 'merge');
});

function toPublishing(store, story) {
  start(store, story);
  const record = writer(store, story);
  toGreen(record, false);
  record('handoff', { detail: 'Gates passed.', command: 'node --test' });
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  record('handoff', { detail: 'Reviewed.' });
  assert.equal(store.handover(story).story.phase, 'publishing');
  return record;
}

test('a worker can be assigned in publishing as Hawkeye and records its work there', t => {
  const store = fixture(t)();
  const record = toPublishing(store, 'pub-worker');
  record('assign-worker', { session: 'publisher-session' });
  const { worker } = store.handover('pub-worker').story;
  assert.equal(worker.role, 'watcher');
  assert.equal(worker.session, 'publisher-session');
  record('activity', { assignment: worker.id, detail: 'Merged origin/main and reran the gates.' });
  const evidence = join(mkdtempSync(join(tmpdir(), 'pub-')), 'publish-diagram.png');
  writeFileSync(evidence, Buffer.from('89504e470d0a1a0a', 'hex'));
  t.after(() => rmSync(join(evidence, '..'), { recursive: true, force: true }));
  record('artifact', { assignment: worker.id, kind: 'diagram', path: evidence, detail: 'Publishing exits.' });
  record('release-worker', { assignment: store.handover('pub-worker').story.worker.id, detail: 'Pull request opened.' });
  assert.equal(store.handover('pub-worker').story.worker, undefined);
});

test('return-to-build is accepted from publishing, ci and merge and refused from building', t => {
  const store = fixture(t)();
  const record = toPublishing(store, 'pub-back');
  record('return-to-build', { detail: 'Merging origin/main conflicts in greet.mjs: merge origin/main and resolve these.' });
  assert.equal(store.handover('pub-back').story.phase, 'building');
  assert.throws(() => record('return-to-build', { detail: 'Again.' }), error => error.status === 409);
  const open = toCi(store, 'pub-ci');
  assert.equal(store.handover('pub-ci').story.phase, 'ci');
  open('return-to-build', { detail: 'Merge conflict with main: merge origin/main and resolve the conflict.' });
  assert.equal(store.handover('pub-ci').story.phase, 'building');
  const ready = toCi(store, 'pub-merge');
  ready('pr-ready', { detail: 'Checks and review passed.' });
  assert.equal(store.handover('pub-merge').story.phase, 'merge');
  ready('return-to-build', { detail: 'Merge conflict with main: merge origin/main and resolve the conflict.' });
  assert.equal(store.handover('pub-merge').story.phase, 'building');
});

test('pr-opened is refused while a publisher is assigned and accepted after it releases', t => {
  const store = fixture(t)();
  const record = toPublishing(store, 'pub-open');
  record('assign-worker', { session: 'publisher-session' });
  assert.throws(() => record('pr-opened', { url: REVIEW_PR }), error => error.status === 409);
  assert.equal(store.handover('pub-open').story.phase, 'publishing');
  record('release-worker', { assignment: store.handover('pub-open').story.worker.id, detail: 'Pushed and opened.' });
  record('pr-opened', { url: REVIEW_PR });
  assert.equal(store.handover('pub-open').story.phase, 'ci');
});

test('a second pass through publishing accepts the same pull request URL and refuses another', t => {
  const store = fixture(t)();
  const record = toCi(store, 'pub-twice');
  record('pr-review-start', { detail: 'One comment asks for a larger change.' });
  record('return-to-build', { threads: BACK, detail: 'The owner asked for a larger change.' });
  record('handoff', { detail: 'Verified green.', command: 'npm test' });
  record('handoff', { detail: 'Gates pass.', command: 'node --test' });
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  record('handoff', { detail: 'Reviewed.' });
  assert.equal(store.handover('pub-twice').story.phase, 'publishing');
  record('assign-worker', { session: 'second-publisher' });
  assert.equal(store.handover('pub-twice').story.worker.role, 'watcher');
  record('release-worker', { assignment: store.handover('pub-twice').story.worker.id, detail: 'Pushed to the open pull request.' });
  assert.throws(() => record('pr-opened', { url: 'https://github.com/acme/widgets/pull/99' }), error => error.status === 409);
  record('pr-opened', { url: REVIEW_PR });
  assert.equal(store.handover('pub-twice').story.phase, 'ci');
});

test('a publisher releases, starts diagram work, and a new publisher is assigned when the diagram returns', t => {
  const store = fixture(t)();
  const record = toPublishing(store, 'pub-diagram');
  record('assign-worker', { session: 'publisher-session' });
  assert.throws(() => record('diagram-start', { detail: 'Show the exits.' }), error => error.status === 409);
  record('release-worker', { assignment: store.handover('pub-diagram').story.worker.id, detail: 'A diagram is due.' });
  record('diagram-start', { detail: 'Show the exits.' });
  assert.equal(store.handover('pub-diagram').story.phase, 'diagram');
  record('assign-worker', { session: 'rocket-session' });
  assert.equal(store.handover('pub-diagram').story.worker.role, 'diagrammer');
  record('release-worker', { assignment: store.handover('pub-diagram').story.worker.id, detail: 'Diagram drawn.' });
  record('handoff', { detail: 'Diagram done.' });
  assert.equal(store.handover('pub-diagram').story.phase, 'publishing');
  record('assign-worker', { session: 'publisher-again' });
  assert.equal(store.handover('pub-diagram').story.worker.role, 'watcher');
});

const seenPr = (status, extra = {}) => ({ url: REVIEW_PR, observation: { head: REVIEW_HEAD, status, failedCount: 0, failures: [], ...extra } });
const lessons = (record, story) => record('handoff', { detail: 'Lessons for ' + story + '.' });

function toDiagram(store, story) {
  const record = toCi(store, story);
  record('diagram-start', { detail: 'Show the flow.' });
  return record;
}

function toReviewRetro(store, story) {
  const record = toCi(store, story);
  record('retro-start', { detail: 'Review lessons.' });
  return record;
}

function toBuilding(store, story) {
  const record = toCi(store, story);
  record('pr-review-start', { detail: 'One comment.' });
  record('return-to-build', { threads: BACK, detail: 'A larger change.' });
  return record;
}

const backInCi = record => {
  record('handoff', { detail: 'Verified green.', command: 'npm test' });
  record('handoff', { detail: 'Gates pass.', command: 'node --test' });
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  record('handoff', { detail: 'Reviewed.' });
  record('pr-opened', { url: REVIEW_PR });
};

test('a merge during diagram work needs the worker released, then holds the story in retro until the retro handoff', t => {
  const store = fixture(t)();
  const record = toDiagram(store, 'drawn');
  record('assign-worker', { session: 'rocket' });
  const rocket = store.handover('drawn').story.worker.id;
  assert.throws(() => record('merged', { detail: 'GitHub reports the PR merged.' }), error => error.status === 409 && /A worker is still assigned. Record release-worker yourself with this assignment, then record merged again./.test(error.message));
  assert.equal(store.handover('drawn').story.phase, 'diagram', 'a refused merge changes nothing');
  record('release-worker', { assignment: rocket, detail: 'Stopped: the PR merged during the diagram.' });
  record('merged', { detail: 'GitHub reports the PR merged.' });
  const story = store.handover('drawn').story;
  assert.equal(story.phase, 'retro');
  assert.ok(story.retro.mergedAt);
  assert.equal(story.retro.detail, 'GitHub reports the PR merged.');
  assert.ok(story.retro.startedAt, 'the retro records when it started');
  assert.equal(story.pr, REVIEW_PR);
  record('assign-worker', { session: 'lessons' });
  assert.equal(store.handover('drawn').story.worker.role, 'coordinator');
  record('question', { question: 'keep', prompt: 'Keep the lesson?', options: ['Yes', 'No'], recommended: 0 });
  record('answer', { question: 'keep', answer: 0 });
  assert.equal(store.handover('drawn').story.questions.at(-1).answer, 'Yes', 'a merged story still takes retro answers');
  assert.throws(() => lessons(record, 'drawn'), /A worker is still assigned. Record release-worker yourself with this assignment, then record handoff again./);
  record('release-worker', { assignment: store.handover('drawn').story.worker.id, detail: 'Lessons written.' });
  lessons(record, 'drawn');
  const closed = store.handover('drawn').story;
  assert.equal(closed.phase, 'closed');
  assert.ok(closed.retro.completedAt);
  assert.equal(closed.retro.detail, 'Lessons for drawn.');
  assert.throws(() => record('question', { question: 'late', prompt: 'Late?', options: ['Yes', 'No'], recommended: 0 }), /closed/);
});

test('a merge in any open phase with a registered PR holds the story in retro', t => {
  const store = fixture(t)();
  const climb = [
    ['gates', ['handoff', { detail: 'Verified green.', command: 'npm test' }]],
    ['mutation', ['handoff', { detail: 'Gates pass.', command: 'node --test' }]],
    ['review', ['handoff', { detail: 'No survivors.', command: 'npx stryker run' }]],
    ['comparison', ['handoff', { detail: 'Reviewed.' }]],
    ['publishing'],
  ];
  const stories = [['building', toBuilding(store, 'p-building')]];
  for (const [index, [phase]] of climb.entries()) {
    const record = toBuilding(store, 'p-' + phase);
    setChoice(store, 'p-' + phase, true);
    for (const [next, step] of climb.slice(0, index + 1)) {
      if (next === 'publishing') acceptComparison(record);
      else record(...step);
    }
    stories.push([phase, record]);
  }
  const legacy = toBuilding(store, 'p-comparison-choice');
  setChoice(store, 'p-comparison-choice', undefined);
  for (const [, step] of climb.slice(0, 4)) legacy(...step);
  stories.push(['comparison-choice', legacy]);
  const replanned = toCi(store, 'p-planning');
  replanned('replan', { detail: 'A scope decision.' });
  stories.push(['planning', replanned]);
  for (const [phase, record] of stories) {
    const id = 'p-' + phase;
    assert.equal(store.handover(id).story.phase, phase);
    assert.equal(store.handover(id).story.pr, REVIEW_PR);
    record('merged', { detail: 'Merged in ' + phase + '.' });
    const story = store.handover(id).story;
    assert.deepEqual([story.phase, Boolean(story.retro?.mergedAt)], ['retro', true], 'merged in ' + phase);
  }
});

test('a merge after the retro has finished closes the story directly', t => {
  const store = fixture(t)();
  const record = toCi(store, 'finished');
  record('retro-start', { detail: 'Review lessons.' });
  lessons(record, 'finished');
  assert.equal(store.handover('finished').story.phase, 'ci');
  record('merged', { detail: 'Merged after the retro.' });
  assert.equal(store.handover('finished').story.phase, 'closed');
  const later = toCi(store, 'finished-later');
  later('retro-start', { detail: 'Review lessons.' });
  lessons(later, 'finished-later');
  later('pr-review-start', { detail: 'One comment.' });
  later('return-to-build', { threads: BACK, detail: 'A larger change.' });
  assert.equal(store.handover('finished-later').story.phase, 'building');
  later('merged', { detail: 'Merged after a return to build.' });
  assert.equal(store.handover('finished-later').story.phase, 'closed', 'a finished retro is not run twice');
});

test('a merge is refused in a closed story and in a story with no registered PR', t => {
  const store = fixture(t)();
  start(store, 'bare');
  const bare = writer(store, 'bare');
  assert.throws(() => bare('merged', { detail: 'No PR.' }), error => error.status === 409);
  toGreen(bare);
  assert.equal(store.handover('bare').story.phase, 'gates');
  assert.throws(() => bare('merged', { detail: 'No PR yet.' }), error => error.status === 409);
  assert.equal(store.handover('bare').story.phase, 'gates');
  const done = toCi(store, 'done');
  done('retro-start', { detail: 'Review lessons.' });
  lessons(done, 'done');
  done('merged', { detail: 'Merged.' });
  assert.equal(store.handover('done').story.phase, 'closed');
  assert.throws(() => done('merged', { detail: 'Merged twice.' }), error => error.status === 409);
});

test('a merge or close seen in diagram or retro stores no review and marks no feedback seen, so the feedback still wakes in ci', t => {
  const store = fixture(t)();
  for (const status of ['merged', 'closed']) {
    for (const phase of ['diagram', 'retro']) {
      const id = 'unreviewed-' + phase + '-' + status;
      const record = phase === 'diagram' ? toDiagram(store, id) : toReviewRetro(store, id);
      assert.equal(record('pr-observed', seenPr(status, { review: review(['IC_1', 'PRRT_2:PRRC_2']) })).wake, true);
      const story = store.handover(id).story;
      assert.equal(story.prObservation.status, status);
      assert.equal(story.prObservation.review, undefined, status + ' in ' + phase + ' stores no review');
      assert.equal(story.prSeen, undefined, status + ' in ' + phase + ' marks no key seen');
    }
  }
});

test('every open phase with a registered PR is watched, and closed and cleanup stories are not', t => {
  const store = fixture(t)();
  toDiagram(store, 'w-diagram');
  toReviewRetro(store, 'w-retro');
  toBuilding(store, 'w-building');
  toCi(store, 'w-ci');
  const publishing = toBuilding(store, 'w-publishing');
  publishing('handoff', { detail: 'Verified green.', command: 'npm test' });
  publishing('handoff', { detail: 'Gates pass.', command: 'node --test' });
  publishing('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  publishing('handoff', { detail: 'Reviewed.' });
  assert.equal(store.handover('w-publishing').story.phase, 'publishing');
  assert.equal(store.handover('w-publishing').story.pr, REVIEW_PR);
  start(store, 'w-bare');
  const done = toCi(store, 'w-done');
  done('retro-start', { detail: 'Review lessons.' });
  lessons(done, 'w-done');
  done('merged', { detail: 'Merged.' });
  assert.equal(store.handover('w-done').story.phase, 'closed');
  const cleaning = toCi(store, 'w-cleanup');
  cleaning('request-cleanup');
  assert.deepEqual(store.watchTargets().map(story => story.id).sort(), ['w-building', 'w-ci', 'w-diagram', 'w-publishing', 'w-retro']);
});

test('a merged or closed PR seen in any open phase is recorded and wakes Jarvis, with or without a worker assigned', t => {
  const store = fixture(t)();
  const phases = { diagram: toDiagram, retro: toReviewRetro, building: toBuilding };
  for (const [phase, make] of Object.entries(phases)) {
    for (const status of ['merged', 'closed']) {
      for (const staffed of [false, true]) {
        const id = 'o-' + phase + '-' + status + (staffed ? '-staffed' : '');
        const record = make(store, id);
        if (staffed) record('assign-worker', { session: 'worker' });
        const worker = store.handover(id).story.worker?.id;
        const seen = record('pr-observed', seenPr(status));
        assert.equal(seen.wake, true, status + ' in ' + phase + ' wakes Jarvis');
        const event = store.pendingFor(id).find(item => item.seq === seen.seq);
        assert.equal(event?.type, 'pr-observed');
        assert.equal(event.observation.status, status);
        const story = store.handover(id).story;
        assert.deepEqual([story.phase, story.prObservation.status, story.worker?.id], [phase, status, worker]);
      }
    }
  }
});

test('an observation of a PR that is not the registered one, or of a closed story, is refused', t => {
  const store = fixture(t)();
  const record = toDiagram(store, 'wrong');
  assert.throws(() => record('pr-observed', { ...seenPr('merged'), url: REVIEW_PR + '0' }), error => error.status === 409);
  const done = toCi(store, 'over');
  done('retro-start', { detail: 'Review lessons.' });
  lessons(done, 'over');
  done('merged', { detail: 'Merged.' });
  assert.throws(() => done('pr-observed', seenPr('merged')), error => error.status === 409);
});

test('review feedback and check results seen outside ci, merge and pr-review leave the story untouched, and still wake once it is back in ci', t => {
  const store = fixture(t)();
  const record = toCi(store, 'quiet');
  record('pr-observed', observed(['IC_1']));
  record('diagram-start', { detail: 'Show the flow.' });
  const before = store.handover('quiet').story;
  const events = store.history('quiet').length;
  for (const input of [
    observed(['IC_1', 'PRRT_2:PRRC_2']), seenPr('passed'), seenPr('failed', { failedCount: 1, failures: ['Build'] }), seenPr('running'),
    { url: REVIEW_PR, observation: { head: 'e'.repeat(40), status: 'no-checks', failedCount: 0, failures: [], review: review(['IC_1', 'IC_3']) } },
  ]) assert.ok(!record('pr-observed', input).wake, 'nothing wakes in diagram');
  const after = store.handover('quiet').story;
  assert.deepEqual(after.prObservation, before.prObservation, 'the stored observation is unchanged');
  assert.deepEqual(after.prSeen, before.prSeen, 'the review keys marked seen are unchanged');
  assert.equal(after.revision, before.revision);
  assert.equal(store.history('quiet').length, events, 'nothing was recorded');
  record('handoff', { detail: 'Diagram done.' });
  assert.equal(store.handover('quiet').story.phase, 'ci');
  const woke = record('pr-observed', observed(['IC_1', 'PRRT_2:PRRC_2']));
  assert.equal(woke.wake, true, 'the feedback seen during the diagram wakes Jarvis in ci');
  assert.match(store.pendingFor('quiet').find(item => item.seq === woke.seq).detail, /New feedback · 1 item/);
});

test('feedback seen in the retro stays unmarked and wakes after the retro returns to ci', t => {
  const store = fixture(t)();
  const record = toReviewRetro(store, 'retro-quiet');
  const result = record('pr-observed', observed(['IC_1']));
  assert.ok(!result.wake);
  const story = store.handover('retro-quiet').story;
  assert.deepEqual([story.prObservation, story.prSeen], [undefined, undefined]);
  lessons(record, 'retro-quiet');
  assert.equal(record('pr-observed', observed(['IC_1'])).wake, true);
});

test('a passed check seen in building after a return to build is not stored, so it wakes Jarvis once the story is back in ci', t => {
  const store = fixture(t)();
  const record = toBuilding(store, 'rebuilding');
  assert.ok(!record('pr-observed', seenPr('passed')).wake);
  assert.equal(store.handover('rebuilding').story.prObservation, undefined);
  backInCi(record);
  assert.equal(store.handover('rebuilding').story.phase, 'ci');
  const again = record('pr-observed', seenPr('passed'));
  assert.equal(again.wake, true, 'the passed result still looks new in ci');
  assert.match(store.pendingFor('rebuilding').find(item => item.seq === again.seq).detail, /Reported checks passed/);
});

test('Hawkeye polls a story in diagram, wakes Jarvis for a merge, and stops polling once it is observed merged', async t => {
  const store = fixture(t)();
  const record = toDiagram(store, 'polled');
  let read = { head: REVIEW_HEAD, status: 'running', failedCount: 0, failures: [], review: review(['IC_1']) };
  let polls = 0;
  const readPr = async url => {
    assert.equal(url, REVIEW_PR);
    polls += 1;
    return read;
  };
  assert.deepEqual(await watchOnce(store, { readPr }), [], 'feedback in diagram wakes nobody');
  assert.equal(polls, 1, 'the story in diagram is polled');
  assert.equal(store.handover('polled').story.prObservation, undefined);
  read = { ...read, status: 'merged' };
  const changes = await watchOnce(store, { readPr });
  assert.deepEqual(changes.map(change => [change.story, change.status]), [['polled', 'merged']]);
  assert.equal(store.pendingFor('polled').find(event => event.seq === changes[0].seq).type, 'pr-observed');
  record('merged', { detail: 'GitHub reports the PR merged.' });
  assert.equal(store.handover('polled').story.phase, 'retro');
  assert.deepEqual(await watchOnce(store, { readPr }), []);
  assert.equal(polls, 2, 'a story observed merged is not polled again');
});

test('a repeated closed or merged observation outside the watched phases records nothing and keeps the stored review', t => {
  const store = fixture(t)();
  for (const status of ['closed', 'merged']) {
    for (const make of [toDiagram, toBuilding]) {
      const id = 'keep-' + make.name + '-' + status;
      const record = toCi(store, id);
      record('pr-observed', seenPr('passed', { review: review(['IC_1', 'PRRT_2:PRRC_2']) }));
      const stored = store.handover(id).story.prObservation.review;
      assert.ok(stored, 'the review was observed in ci');
      if (make === toDiagram) record('diagram-start', { detail: 'Show the flow.' });
      else {
        record('pr-review-start', { detail: 'One comment.' });
        record('return-to-build', { threads: BACK, detail: 'A larger change.' });
      }
      record('pr-observed', seenPr(status));
      assert.deepEqual(store.handover(id).story.prObservation.review, stored, 'the first ' + status + ' observation keeps the review in ' + make.name);
      const seen = store.handover(id).story;
      const events = store.history(id).length;
      assert.deepEqual(record('pr-observed', seenPr(status)), { unchanged: true }, 'a repeated ' + status + ' records nothing in ' + make.name);
      const after = store.handover(id).story;
      assert.equal(after.revision, seen.revision);
      assert.equal(store.history(id).length, events);
      assert.deepEqual(after.prObservation.review, stored);
    }
  }
  const back = toCi(store, 'keep-back');
  back('pr-observed', seenPr('passed', { review: review(['IC_1']) }));
  const stored = store.handover('keep-back').story.prObservation.review;
  back('diagram-start', { detail: 'Show the flow.' });
  back('pr-observed', seenPr('closed'));
  back('pr-observed', seenPr('closed'));
  back('handoff', { detail: 'Diagram done.' });
  assert.equal(store.handover('keep-back').story.phase, 'ci');
  assert.deepEqual(store.handover('keep-back').story.prObservation.review, stored);
});

test('a merge that holds the story in retro stores the merge time on the story and keeps it through the close', t => {
  const store = fixture(t)();
  const record = toBuilding(store, 'stamped');
  assert.equal(store.handover('stamped').story.retro?.mergedAt, undefined);
  record('merged', { detail: 'Merged in building.' });
  const mergedEvent = store.history('stamped').find(event => event.type === 'merged');
  const held = store.handover('stamped').story;
  assert.equal(held.phase, 'retro');
  assert.equal(held.retro.mergedAt, mergedEvent.at);
  assert.equal(new Date(held.retro.mergedAt).toISOString(), held.retro.mergedAt);
  lessons(record, 'stamped');
  const closed = store.handover('stamped').story;
  assert.equal(closed.phase, 'closed');
  assert.equal(closed.retro.mergedAt, mergedEvent.at);
});

test('a merge that closes the story after a finished retro stores the merge time on the story', t => {
  const store = fixture(t)();
  const record = toCi(store, 'after-retro');
  record('retro-start', { detail: 'Review lessons.' });
  lessons(record, 'after-retro');
  assert.equal(store.handover('after-retro').story.phase, 'ci');
  assert.ok(store.handover('after-retro').story.retro.completedAt);
  record('merged', { detail: 'Merged after the retro.' });
  const mergedEvent = store.history('after-retro').find(event => event.type === 'merged');
  const closed = store.handover('after-retro').story;
  assert.equal(closed.phase, 'closed');
  assert.equal(closed.retro.mergedAt, mergedEvent.at);
  assert.equal(new Date(closed.retro.mergedAt).toISOString(), closed.retro.mergedAt);
});

test('a PR observation on an open story with no registered PR is refused', t => {
  const store = fixture(t)();
  start(store, 'no-pr');
  const record = writer(store, 'no-pr');
  assert.equal(store.handover('no-pr').story.pr, undefined);
  assert.throws(() => record('pr-observed', {}), error => error.status === 409 && /no longer being watched/.test(error.message));
});

test('a merge on a story with no retro holds it in retro with the merge recorded, in ci, merge and pr-review', t => {
  const store = fixture(t)();
  for (const phase of ['ci', 'merge', 'pr-review']) {
    const id = 'plain-' + phase;
    const record = toCi(store, id);
    if (phase === 'merge') {
      record('pr-observed', { url: REVIEW_PR, observation: { head: REVIEW_HEAD, status: 'passed', failedCount: 0, failures: [], review: review([]) } });
      record('pr-ready', { head: REVIEW_HEAD, detail: 'Current head is ready.' });
    }
    if (phase === 'pr-review') record('pr-review-start', { detail: 'One comment.' });
    assert.equal(store.handover(id).story.phase, phase);
    record('merged', { detail: 'Merged in ' + phase + '.' });
    const story = store.handover(id).story;
    assert.equal(story.phase, 'retro', phase);
    assert.ok(story.retro.mergedAt, phase);
    assert.ok(story.retro.startedAt, phase);
    assert.equal(story.retro.mergeDetail, 'Merged in ' + phase + '.', phase);
    assert.equal(story.retro.detail, 'Merged in ' + phase + '.', phase);
    assert.equal(story.retro.returnPhase, undefined, phase);
    assert.equal(story.retro.completedAt, undefined, phase);
    assert.equal(story.worker, undefined, phase);
    assert.equal(story.blocked, undefined, phase);
  }
});

test('a merge seen outside the watching phases records the evidence detail as the merge detail on the retro', t => {
  const store = fixture(t)();
  const record = toDiagram(store, 'detail-diagram');
  record('merged', { detail: 'Merged during the diagram.' });
  const story = store.handover('detail-diagram').story;
  assert.equal(story.phase, 'retro');
  assert.equal(story.retro.mergeDetail, 'Merged during the diagram.');
  assert.equal(story.retro.detail, 'Merged during the diagram.');
});

const workerOf = (store, story) => store.snapshot().find(item => item.id === story).worker;

test('a provisional assignment records a worker with no session, and worker-session fills it once', t => {
  const store = fixture(t)();
  start(store, 'prov');
  const record = writer(store, 'prov');
  record('assign-worker', { provisional: true });
  const worker = workerOf(store, 'prov');
  assert.equal(worker.session, undefined);
  assert.throws(() => record('assign-worker', { session: 'other' }), /Release the previous worker/);
  assert.throws(() => record('assign-worker', {}), /session reference|Release the previous worker/);

  record('worker-session', { assignment: worker.id, session: '0199-real' });
  assert.equal(workerOf(store, 'prov').session, '0199-real');
  assert.equal(workerOf(store, 'prov').id, worker.id, 'the assignment is the same one');
  assert.throws(() => record('worker-session', { assignment: worker.id, session: '0199-other' }), /session/i, 'a session is filled once');
  assert.equal(workerOf(store, 'prov').session, '0199-real');
});

test('an assignment that is not provisional still needs a session', t => {
  const store = fixture(t)();
  start(store, 'plain');
  assert.throws(() => writer(store, 'plain')('assign-worker', {}), /session reference/);
});

test('worker-session is refused for an assignment that is not the current one, or with no session', t => {
  const store = fixture(t)();
  start(store, 'stale');
  const record = writer(store, 'stale');
  record('assign-worker', { provisional: true });
  const first = workerOf(store, 'stale');
  assert.throws(() => record('worker-session', { assignment: 'someone-else', session: '0199-x' }), /Current assignment does not match/);
  assert.throws(() => record('worker-session', { assignment: first.id }), /session/i);
  assert.throws(() => record('worker-session', { assignment: first.id, session: '' }), /session/i);
  record('release-worker', { assignment: first.id, detail: 'Codex ended without reporting a session id.' });
  assert.throws(() => record('worker-session', { assignment: first.id, session: '0199-late' }), /Current assignment does not match/, 'a released worker is not given a session');
  assert.equal(workerOf(store, 'stale'), undefined);
});

test('worker-session is refused on a worker that already has its session', t => {
  const store = fixture(t)();
  start(store, 'known');
  const record = writer(store, 'known');
  record('assign-worker', { session: 'claude-session' });
  assert.throws(() => record('worker-session', { assignment: workerOf(store, 'known').id, session: 'other' }), /session/i);
  assert.equal(workerOf(store, 'known').session, 'claude-session');
});

test('worker-session is not news: it never wakes Jarvis', t => {
  const store = fixture(t)();
  start(store, 'quiet');
  const record = writer(store, 'quiet');
  record('assign-worker', { provisional: true });
  record('worker-session', { assignment: workerOf(store, 'quiet').id, session: '0199-quiet' });
  assert.ok(!store.pending().some(event => ['worker-session'].includes(event.type)));
  assert.ok(store.history('quiet').some(event => event.type === 'worker-session'), 'it is kept in the story history');
});

test('worker-session and turn-started are accepted while the story is blocked or awaiting cleanup', t => {
  const store = fixture(t)();
  start(store, 'held');
  const record = writer(store, 'held');
  record('assign-worker', { provisional: true });
  const { id } = workerOf(store, 'held');
  record('blocked', { detail: 'Waiting for the owner.' });
  record('turn-started', { assignment: id, pid: 7301, log: '/logs/held.log' });
  record('worker-session', { assignment: id, session: '0199-held' });
  assert.equal(workerOf(store, 'held').session, '0199-held');

  start(store, 'closing');
  const closing = writer(store, 'closing');
  closing('assign-worker', { provisional: true });
  const assignment = workerOf(store, 'closing').id;
  closing('request-cleanup');
  closing('worker-session', { assignment, session: '0199-closing' });
  assert.equal(workerOf(store, 'closing').session, '0199-closing');
});

test('a provisional worker can be released, and the release is by jarvis when the daemon records it', t => {
  const store = fixture(t)();
  start(store, 'gone');
  const record = writer(store, 'gone');
  record('assign-worker', { provisional: true });
  record('release-worker', { assignment: workerOf(store, 'gone').id, detail: 'Codex did not report a session id.', by: 'jarvis' });
  assert.equal(workerOf(store, 'gone'), undefined);
  assert.ok(!store.pending().some(event => event.type === 'release-worker'), 'a release by jarvis is not news');
});

const CONFLICT = 'Merge conflict with main on the observed head.';
const OTHER_HEAD = 'e'.repeat(40);
const mergeObserved = (merge, extra = {}) => observedStatus('passed', { ...(merge === undefined ? {} : { merge }), ...extra });
const onHead = (input, head) => ({ url: input.url, observation: { ...input.observation, head } });
const pendingOf = (store, id, result) => store.pendingFor(id).find(item => item.seq === result.seq);
const RESOLVE = 'Merge conflict with main: merge origin/main and resolve the conflict.';

test('Hawkeye stores a valid merge answer with the observation and refuses any other value', t => {
  const store = fixture(t)();
  const record = toCi(store, 'merge-valid');
  for (const merge of ['conflicting', 'behind', 'clean']) {
    record('pr-observed', mergeObserved(merge));
    assert.equal(store.handover('merge-valid').story.prObservation.merge, merge);
  }
  for (const merge of ['DIRTY', 'unknown', '', 1, true, null, ['conflicting']]) {
    assert.throws(() => record('pr-observed', mergeObserved(merge)), error => error.status === 400, 'merge ' + JSON.stringify(merge) + ' was accepted');
  }
  assert.equal(store.handover('merge-valid').story.prObservation.merge, 'clean', 'a refused answer changes nothing');
});

test('a conflict seen in ci or merge wakes Jarvis with conflict: true, with or without a CI worker assigned', t => {
  for (const phase of ['ci', 'merge']) {
    for (const staffed of [false, true]) {
      const store = fixture(t)();
      const id = 'conflict-' + phase + (staffed ? '-staffed' : '');
      const record = toCi(store, id);
      record('pr-observed', mergeObserved('clean'));
      if (phase === 'merge') record('pr-ready', { head: REVIEW_HEAD, detail: 'Checks and review passed.' });
      if (staffed && phase === 'ci') record('assign-worker', { session: 'ci-worker' });
      const woke = record('pr-observed', mergeObserved('conflicting'));
      assert.equal(woke.wake, true, 'a conflict in ' + phase + ' wakes');
      const event = pendingOf(store, id, woke);
      assert.equal(event?.conflict, true, 'the wake carries conflict: true');
      assert.equal(event.observation.merge, 'conflicting');
      assert.match(event.detail, /Merge conflict with main/);
      assert.equal(event.feedback, undefined, 'a conflict is not review feedback');
      assert.ok(record('pr-observed', mergeObserved('conflicting')).unchanged, 'the same conflict records nothing and wakes nothing');
      assert.equal(store.handover(id).story.phase, phase, 'the phase does not move');
    }
  }
});

test('a conflict on a new head wakes again, and a first observation that conflicts wakes', t => {
  const store = fixture(t)();
  const record = toCi(store, 'conflict-new-head');
  record('pr-observed', mergeObserved('conflicting'));
  const woke = record('pr-observed', onHead(mergeObserved('conflicting'), OTHER_HEAD));
  assert.equal(pendingOf(store, 'conflict-new-head', woke).conflict, true);
  const first = toCi(store, 'conflict-first');
  const result = first('pr-observed', mergeObserved('conflicting'));
  assert.equal(pendingOf(store, 'conflict-first', result).conflict, true);
});

test('behind, clean and unknown never wake or set conflict, even on a passed PR whose previous status was passed', t => {
  const store = fixture(t)();
  const record = toCi(store, 'quiet-merge');
  record('pr-observed', mergeObserved(undefined));
  for (const merge of ['clean', 'behind', 'clean', 'behind']) {
    const result = record('pr-observed', mergeObserved(merge));
    assert.ok(result.seq && !result.unchanged, 'a ' + merge + ' answer is recorded for the cards');
    assert.equal(result.wake, false, 'a ' + merge + ' answer does not wake');
    assert.equal(pendingOf(store, 'quiet-merge', result)?.conflict, undefined);
    assert.equal(store.handover('quiet-merge').story.prObservation.merge, merge);
  }
  assert.ok(record('pr-observed', mergeObserved(undefined)).unchanged, 'no answer after behind on the same head records nothing');
  const behind = record('pr-observed', mergeObserved('clean'));
  const next = record('pr-observed', mergeObserved('behind'));
  assert.equal(behind.wake, false);
  assert.match(store.handover('quiet-merge').story.events.find(event => event.seq === next.seq).detail, /Behind main/);
});

test('leaving a conflict does not wake, and a later conflict wakes again', t => {
  const store = fixture(t)();
  const record = toCi(store, 'resolved-merge');
  record('pr-observed', mergeObserved('conflicting'));
  assert.equal(record('pr-observed', mergeObserved('clean')).wake, false);
  assert.equal(record('pr-observed', mergeObserved('behind')).wake, false);
  assert.equal(record('pr-observed', mergeObserved('conflicting')).wake, true);
});

test('an observation with no merge answer keeps the stored one on the same head and stores none on a new head', t => {
  const store = fixture(t)();
  const record = toCi(store, 'keeps-merge');
  record('pr-observed', mergeObserved('conflicting'));
  assert.ok(record('pr-observed', mergeObserved(undefined)).unchanged, 'an unknown answer changes nothing');
  assert.equal(store.handover('keeps-merge').story.prObservation.merge, 'conflicting');
  const moved = record('pr-observed', onHead(mergeObserved(undefined), OTHER_HEAD));
  assert.equal(moved.wake, true, 'a new head wakes as it does today');
  assert.equal(pendingOf(store, 'keeps-merge', moved).conflict, undefined, 'an unknown merge on a new head is no conflict');
  const story = store.handover('keeps-merge').story;
  assert.equal(story.prObservation.head, OTHER_HEAD);
  assert.equal(story.prObservation.merge, undefined, 'a new head carries no merge answer');
  record('pr-ready', { head: OTHER_HEAD, detail: 'Checks and review passed on the resolved head.' });
  assert.equal(store.handover('keeps-merge').story.phase, 'merge', 'the resolved head is not refused for the old conflict');
});

test('a merged or closed observation stores no merge answer and is no conflict', t => {
  for (const status of ['merged', 'closed']) {
    const store = fixture(t)();
    const id = 'finished-' + status;
    const record = toCi(store, id);
    record('pr-observed', mergeObserved('conflicting'));
    const result = record('pr-observed', observedStatus(status, { merge: 'conflicting' }));
    assert.equal(pendingOf(store, id, result).conflict, undefined, 'a ' + status + ' PR is no conflict');
    assert.equal(store.handover(id).story.prObservation.merge, undefined);
  }
});

test('a conflict seen in pr-review is stored and wakes Jarvis with conflict: true', t => {
  const store = fixture(t)();
  const record = toCi(store, 'review-conflict');
  record('pr-observed', mergeObserved('clean'));
  record('pr-review-start', { detail: 'One new thread.' });
  const result = record('pr-observed', mergeObserved('conflicting'));
  assert.ok(result.seq && !result.unchanged, 'the conflict is recorded');
  assert.equal(result.wake, true);
  assert.equal(pendingOf(store, 'review-conflict', result)?.conflict, true);
  const story = store.handover('review-conflict').story;
  assert.equal(story.phase, 'pr-review');
  assert.equal(story.prObservation.merge, 'conflicting');
  assert.equal(story.conflictHead, REVIEW_HEAD);
});

test('readiness is refused while the observed head conflicts, and accepted when it is behind, clean or unanswered', t => {
  const store = fixture(t)();
  const record = toCi(store, 'ready-gate');
  record('pr-observed', mergeObserved('conflicting'));
  assert.throws(() => record('pr-ready', { head: REVIEW_HEAD, detail: 'Checks passed.' }),
    error => error.status === 409 && error.message === CONFLICT);
  const stored = store.handover('ready-gate').story;
  assert.deepEqual([stored.phase, stored.readyHead], ['ci', undefined]);
  for (const merge of ['behind', 'clean', undefined]) {
    const id = 'ready-' + String(merge);
    const other = toCi(store, id);
    other('pr-observed', mergeObserved(merge));
    other('pr-ready', { head: REVIEW_HEAD, detail: 'Checks and review passed.' });
    assert.deepEqual([store.handover(id).story.phase, store.handover(id).story.readyHead], ['merge', REVIEW_HEAD]);
  }
});

test('a story ready in merge whose PR starts conflicting wakes Jarvis and returns to build with its readiness cleared', t => {
  const store = fixture(t)();
  const record = toCi(store, 'qfmt');
  record('pr-observed', mergeObserved('clean'));
  record('pr-ready', { head: REVIEW_HEAD, detail: 'Checks and review passed.' });
  const merge = store.handover('qfmt').story;
  assert.deepEqual([merge.phase, merge.readyHead, merge.worker], ['merge', REVIEW_HEAD, undefined]);
  const woke = record('pr-observed', mergeObserved('conflicting'));
  assert.equal(pendingOf(store, 'qfmt', woke).conflict, true);
  assert.equal(store.handover('qfmt').story.phase, 'merge');
  record('return-to-build', { detail: RESOLVE });
  const building = store.handover('qfmt').story;
  assert.deepEqual([building.phase, building.readyHead], ['building', undefined]);
});

test('return-to-build from ci waits for the CI worker to release', t => {
  const store = fixture(t)();
  const record = toCi(store, 'ci-staffed');
  record('pr-observed', mergeObserved('conflicting'));
  record('assign-worker', { session: 'ci-worker' });
  assert.throws(() => record('return-to-build', { detail: RESOLVE }), error => error.status === 409 && /release-worker/.test(error.message));
  record('release-worker', { assignment: store.handover('ci-staffed').story.worker.id, detail: 'CI worker idle.' });
  record('return-to-build', { detail: RESOLVE });
  const story = store.handover('ci-staffed').story;
  assert.deepEqual([story.phase, story.readyHead, story.worker], ['building', undefined, undefined]);
});

test('after a conflict returns the story to build, the old observation is gone and pr-ready on its head waits for a new observation', t => {
  const store = fixture(t)();
  const record = toCi(store, 'loop');
  record('pr-observed', mergeObserved('conflicting'));
  record('return-to-build', { detail: RESOLVE });
  assert.equal(store.handover('loop').story.prObservation, undefined);
  record('handoff', { detail: 'Resolved.', command: 'npm test' });
  record('handoff', { detail: 'Gates passed.', command: 'node --test' });
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  record('handoff', { detail: 'Reviewed.' });
  record('pr-opened', { url: REVIEW_PR });
  assert.equal(store.handover('loop').story.phase, 'ci');
  assert.throws(() => record('pr-ready', { head: REVIEW_HEAD, detail: 'Checks passed.' }),
    error => error.status === 409 && /has not observed/.test(error.message));
});

function rebuildAndReopen(record, fromPlanning = false) {
  if (fromPlanning) {
    record('plan', { comparison: false, detail: 'Plan.' });
    record('approve');
    record('handoff', { detail: 'Tests ready.' });
    record('handoff', { detail: 'Valid red.', command: 'npm test' });
    record('handoff', { detail: 'Verified green.', command: 'npm test' });
  } else record('handoff', { detail: 'Resolved.', command: 'npm test' });
  record('handoff', { detail: 'Gates passed.', command: 'node --test' });
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  record('handoff', { detail: 'Reviewed.' });
  record('pr-opened', { url: REVIEW_PR });
}

const notObserved = error => error.status === 409 && /has not observed/.test(error.message);

test('a conflict stored in pr-review does not survive return-to-build, so pr-ready on the old head waits for a new observation', t => {
  const store = fixture(t)();
  const record = toCi(store, 'review-return');
  record('pr-observed', mergeObserved('clean'));
  record('pr-review-start', { detail: 'One new thread.' });
  record('pr-observed', mergeObserved('conflicting'));
  assert.equal(store.handover('review-return').story.prObservation.merge, 'conflicting');
  record('return-to-build', { threads: BACK, detail: RESOLVE });
  assert.equal(store.handover('review-return').story.prObservation, undefined);
  rebuildAndReopen(record);
  assert.equal(store.handover('review-return').story.phase, 'ci');
  assert.throws(() => record('pr-ready', { head: REVIEW_HEAD, detail: 'Checks passed.' }), notObserved);
});

test('a conflict observed before replan does not survive it, from ci, merge and pr-review', t => {
  const store = fixture(t)();
  for (const from of ['ci', 'merge', 'pr-review']) {
    const id = 'replan-' + from;
    const record = toCi(store, id);
    record('pr-observed', mergeObserved('clean'));
    if (from === 'merge') record('pr-ready', { head: REVIEW_HEAD, detail: 'Checks and review passed.' });
    if (from === 'pr-review') record('pr-review-start', { detail: 'One new thread.' });
    record('pr-observed', mergeObserved('conflicting'));
    record('replan', { detail: 'The conflict needs a scope decision.' });
    assert.equal(store.handover(id).story.prObservation, undefined, from);
    rebuildAndReopen(record, true);
    assert.equal(store.handover(id).story.phase, 'ci', from);
    assert.throws(() => record('pr-ready', { head: REVIEW_HEAD, detail: 'Checks passed.' }), notObserved, from);
  }
});

test('a clean observation survives return-to-build from pr-review and replan', t => {
  const store = fixture(t)();
  const kept = toCi(store, 'keep-return');
  kept('pr-observed', mergeObserved('clean'));
  kept('pr-review-start', { detail: 'One new thread.' });
  kept('return-to-build', { threads: BACK, detail: 'A larger change.' });
  assert.equal(store.handover('keep-return').story.prObservation.merge, 'clean');
  const planned = toCi(store, 'keep-replan');
  planned('pr-observed', mergeObserved('clean'));
  planned('replan', { detail: 'A scope decision.' });
  assert.equal(store.handover('keep-replan').story.prObservation.merge, 'clean');
});

test('a comment fresh on the poll that found a conflict reaches Jarvis after the rebuild, and a handled comment does not come back', t => {
  const store = fixture(t)();
  for (const from of ['ci', 'merge']) {
    const id = 'poll-both-' + from;
    const record = toCi(store, id);
    record('pr-observed', mergeObserved('clean', { review: review(['IC_0']) }));
    if (from === 'merge') record('pr-ready', { head: REVIEW_HEAD, detail: 'Checks and review passed.' });
    const both = record('pr-observed', mergeObserved('conflicting', { review: review(['IC_0', 'IC_1']) }));
    const woke = pendingOf(store, id, both);
    assert.equal(woke.conflict, true);
    assert.equal(woke.feedback, true);
    record('return-to-build', { detail: RESOLVE });
    rebuildAndReopen(record);
    const after = record('pr-observed', mergeObserved('clean', { review: review(['IC_0', 'IC_1']) }));
    assert.equal(pendingOf(store, id, after).feedback, true, from);
    assert.match(pendingOf(store, id, after).detail, /New feedback · 1 item\b/, from);
    assert.equal(store.handover(id).story.conflictFresh, undefined, from);
  }
});

test('a comment that arrives while the PR already conflicts is also asked about after the rebuild', t => {
  const store = fixture(t)();
  const record = toCi(store, 'late-comment');
  record('pr-observed', mergeObserved('conflicting'));
  record('pr-observed', mergeObserved('conflicting', { review: review(['IC_9']) }));
  record('return-to-build', { detail: RESOLVE });
  rebuildAndReopen(record);
  const after = record('pr-observed', mergeObserved('clean', { review: review(['IC_9']) }));
  assert.equal(pendingOf(store, 'late-comment', after).feedback, true);
});

test('a comment fresh on the conflict poll survives a later poll before the rebuild: a new head that is unknown, a new head that conflicts, or the same head behind or clean', t => {
  const store = fixture(t)();
  const both = review(['IC_0', 'IC_1']);
  const polls = {
    unknown: () => onHead(mergeObserved(undefined, { review: both }), OTHER_HEAD),
    'new conflicting head': () => onHead(mergeObserved('conflicting', { review: both }), OTHER_HEAD),
    behind: () => mergeObserved('behind', { review: both }),
    clean: () => mergeObserved('clean', { review: both })
  };
  for (const [name, poll] of Object.entries(polls)) {
    const id = 'survives-' + name.replace(/ /g, '-');
    const record = toCi(store, id);
    record('pr-observed', mergeObserved('clean', { review: review(['IC_0']) }));
    record('pr-observed', mergeObserved('conflicting', { review: both }));
    record('pr-observed', poll());
    record('return-to-build', { detail: RESOLVE });
    rebuildAndReopen(record);
    const after = record('pr-observed', mergeObserved('clean', { review: both }));
    assert.equal(pendingOf(store, id, after).feedback, true, name);
    assert.match(pendingOf(store, id, after).detail, /New feedback · 1 item\b/, name);
  }
});

test('a comment fresh on an earlier conflict poll does not wake again once the story was ready in between', t => {
  const store = fixture(t)();
  const record = toCi(store, 'earlier-episode');
  record('pr-observed', mergeObserved('clean', { review: review(['IC_0']) }));
  record('pr-observed', mergeObserved('conflicting', { review: review(['IC_0', 'IC_1']) }));
  record('pr-observed', onHead(mergeObserved('clean', { review: review(['IC_0', 'IC_1']) }), OTHER_HEAD));
  record('pr-ready', { head: OTHER_HEAD, detail: 'Checks and review passed.' });
  assert.equal(store.handover('earlier-episode').story.conflictFresh, undefined);
  record('pr-observed', onHead(mergeObserved('conflicting', { review: review(['IC_0', 'IC_1']) }), 'f'.repeat(40)));
  record('return-to-build', { detail: RESOLVE });
  rebuildAndReopen(record);
  const after = record('pr-observed', mergeObserved('clean', { review: review(['IC_0', 'IC_1']) }));
  assert.notEqual(pendingOf(store, 'earlier-episode', after)?.feedback, true);
});

test('replan from ci or merge asks about a comment fresh on the conflict poll once planning is done', t => {
  const store = fixture(t)();
  for (const from of ['ci', 'merge']) {
    const id = 'replan-fresh-' + from;
    const record = toCi(store, id);
    record('pr-observed', mergeObserved('clean', { review: review(['IC_0']) }));
    if (from === 'merge') record('pr-ready', { head: REVIEW_HEAD, detail: 'Checks and review passed.' });
    record('pr-observed', mergeObserved('conflicting', { review: review(['IC_0', 'IC_1']) }));
    record('replan', { detail: 'The conflict needs a scope decision.' });
    rebuildAndReopen(record, true);
    const after = record('pr-observed', mergeObserved('clean', { review: review(['IC_0', 'IC_1']) }));
    assert.equal(pendingOf(store, id, after).feedback, true, from);
    assert.match(pendingOf(store, id, after).detail, /New feedback · 1 item\b/, from);
  }
});

const refused409 = error => error.status === 409;

function releasedMidTurn(store, story, { pid = 111 } = {}) {
  const record = writer(store, story);
  record('assign-worker', { session: 'session-' + story });
  const released = workerOf(store, story).id;
  record('turn-started', { assignment: released, pid, log: '/logs/' + story + '.log' });
  record('release-worker', { assignment: released, detail: 'Handing off from inside the turn.' });
  return { record, released };
}

const endOf = (record, released, input = {}) => record('turn-ended', { assignment: released, outcome: 'ended', code: 0, detail: 'Worker ended its turn.', ...input });
const failedEnd = { outcome: 'failed', code: 1, wake: true, detail: 'Worker turn failed (exit code 1).' };
const lastEvent = (store, story, type) => store.history(story).filter(event => event.type === type).sort((a, b) => b.seq - a.seq)[0];

test('a second turn-started is refused while the worker turn is recorded, and the recorded turn is kept', t => {
  const store = fixture(t)();
  start(store, 'twice');
  const record = writer(store, 'twice');
  record('assign-worker', { session: 'session-twice' });
  const assignment = workerOf(store, 'twice').id;
  record('turn-started', { assignment, pid: 111, log: '/logs/first.log' });
  const first = workerOf(store, 'twice').turn;
  assert.throws(() => record('turn-started', { assignment, pid: 222, log: '/logs/second.log' }), error => error.status === 409 && /turn is already running/.test(error.message));
  assert.deepEqual(workerOf(store, 'twice').turn, first, 'pid, log and time of the first turn are unchanged');
  assert.equal(workerOf(store, 'twice').turn.pid, 111);

  record('turn-ended', { assignment, outcome: 'ended', code: 0, detail: 'Worker ended its turn.' });
  assert.throws(() => record('turn-ended', { assignment, outcome: 'ended', code: 0, detail: 'Again.' }), /No turn is running/);
  record('turn-started', { assignment, pid: 333, log: '/logs/third.log' });
  assert.equal(workerOf(store, 'twice').turn.pid, 333, 'a turn can start once the earlier one has ended');
});

test('a turn whose worker released mid-turn still records how it ended, once', t => {
  const store = fixture(t)();
  start(store, 'late');
  const { record, released } = releasedMidTurn(store, 'late');
  assert.equal(workerOf(store, 'late'), undefined);
  const result = endOf(record, released, failedEnd);
  assert.ok(result.seq);
  assert.equal(lastEvent(store, 'late', 'turn-ended').worker.id, released, 'the event carries the released worker');
  assert.ok(store.pending().some(item => item.seq === result.seq), 'a failed released turn is news for Jarvis');
  assert.throws(() => endOf(record, released), refused409, 'the end is recorded once');
  assert.equal(workerOf(store, 'late'), undefined);
});

test('a released turn end with a non-integer exit code is refused and keeps the released turn', t => {
  const store = fixture(t)();
  start(store, 'badcode');
  const { record, released } = releasedMidTurn(store, 'badcode');
  assert.throws(() => endOf(record, released, { code: 1.5 }), error => error.status === 400 && /Invalid exit code/.test(error.message));
  assert.equal(lastEvent(store, 'badcode', 'turn-ended'), undefined, 'the refused end is not recorded');
  const result = endOf(record, released, failedEnd);
  assert.equal(lastEvent(store, 'badcode', 'turn-ended').seq, result.seq, 'the released turn was still waiting for its end');
  assert.throws(() => endOf(record, released), refused409, 'a valid integer code clears it, once');
});

test('a released turn whose end carries a negative exit code wakes Jarvis', t => {
  const store = fixture(t)();
  start(store, 'signal');
  const { record, released } = releasedMidTurn(store, 'signal');
  const result = endOf(record, released, { outcome: 'failed', code: -1, detail: 'Worker turn failed (exit code -1).' });
  assert.equal(lastEvent(store, 'signal', 'turn-ended').seq, result.seq);
  assert.ok(store.pending().some(item => item.seq === result.seq), 'a negative exit code is news for Jarvis');
});

test('a released turn that ended without waking is recorded and is not news', t => {
  const store = fixture(t)();
  start(store, 'calm');
  const { record, released } = releasedMidTurn(store, 'calm');
  const result = endOf(record, released, { wake: false });
  assert.equal(lastEvent(store, 'calm', 'turn-ended').seq, result.seq);
  assert.ok(!store.pending().some(item => item.seq === result.seq));
});

test('a released turn that ended cleanly is not news even when the end claims to wake', t => {
  const store = fixture(t)();
  start(store, 'spurious');
  const { record, released } = releasedMidTurn(store, 'spurious');
  const result = endOf(record, released, { wake: true });
  assert.equal(lastEvent(store, 'spurious', 'turn-ended').seq, result.seq);
  assert.ok(!store.pending().some(item => item.seq === result.seq), 'a clean released end wakes nobody');
});

test('an end for a worker that never had a turn recorded is still refused', t => {
  const store = fixture(t)();
  start(store, 'none');
  const record = writer(store, 'none');
  record('assign-worker', { session: 'session-none' });
  const assignment = workerOf(store, 'none').id;
  record('release-worker', { assignment, detail: 'No turn ever started.' });
  assert.throws(() => endOf(record, assignment), refused409);
  assert.throws(() => endOf(record, 'someone-else'), refused409);
});

test('a new worker cannot start a turn while a released turn is recorded, and the released end leaves the new worker alone', t => {
  const store = fixture(t)();
  start(store, 'handover');
  const { record, released } = releasedMidTurn(store, 'handover');
  record('assign-worker', { session: 'session-two' });
  const next = workerOf(store, 'handover');
  assert.throws(() => record('turn-started', { assignment: next.id, pid: 222, log: '/logs/two.log' }), refused409);
  assert.equal(workerOf(store, 'handover').turn, undefined);

  endOf(record, released, failedEnd);
  const event = lastEvent(store, 'handover', 'turn-ended');
  assert.equal(event.worker.id, released, 'the event names the released worker, not the new one');
  assert.notEqual(event.worker.id, next.id);
  assert.deepEqual(workerOf(store, 'handover'), next, 'the new worker turn and lastTurn are untouched');
  assert.equal(workerOf(store, 'handover').lastTurn, undefined);

  record('turn-started', { assignment: next.id, pid: 222, log: '/logs/two.log' });
  assert.equal(workerOf(store, 'handover').turn.pid, 222, 'the new worker starts once the released turn has ended');
});

test('the new worker\'s own end is refused while only the released worker has a turn', t => {
  const store = fixture(t)();
  start(store, 'mixed');
  const { record, released } = releasedMidTurn(store, 'mixed');
  record('assign-worker', { session: 'session-two' });
  const next = workerOf(store, 'mixed').id;
  assert.throws(() => endOf(record, next), refused409);
  endOf(record, released);
  assert.equal(workerOf(store, 'mixed').id, next);
});

function keptThrough({ name, prepare = () => {}, route, assign = true }) {
  test('a released turn is kept through ' + name + ' and cleared only by its own end', t => {
    const store = fixture(t)();
    start(store, 'route');
    const record = writer(store, 'route');
    prepare(record);
    record('assign-worker', { session: 'session-route' });
    const released = workerOf(store, 'route').id;
    record('turn-started', { assignment: released, pid: 111, log: '/logs/route.log' });
    record('release-worker', { assignment: released, detail: 'Handing off from inside the turn.' });
    route(record);
    if (assign) {
      record('assign-worker', { session: 'session-next' });
      const next = workerOf(store, 'route').id;
      assert.throws(() => record('turn-started', { assignment: next, pid: 222, log: '/logs/next.log' }), refused409, 'the slot is still taken');
    }
    endOf(record, released, failedEnd);
    assert.equal(lastEvent(store, 'route', 'turn-ended').worker.id, released);
    if (assign) record('turn-started', { assignment: workerOf(store, 'route').id, pid: 222, log: '/logs/next.log' });
  });
}

keptThrough({
  name: 'a phase change',
  route: record => { record('plan', { comparison: true, detail: 'Plan.' }); record('approve'); },
});
keptThrough({
  name: 'replan',
  prepare: record => { record('plan', { comparison: true, detail: 'Plan.' }); record('approve'); },
  route: record => { record('replan', { detail: 'The plan needs another decision.' }); },
});
keptThrough({
  name: 'return-to-build',
  prepare: toGreen,
  route: record => { record('return-to-build', { detail: 'Gitleaks found a secret.' }); },
});
keptThrough({
  name: 'return-to-testing',
  prepare: record => {
    toGreen(record);
    record('return-to-build', { detail: 'Gitleaks found a secret.' });
    record('handoff', { detail: 'Green.', command: 'npm test' });
    record('handoff', { detail: 'Gates passed.', command: 'npm run lint' });
  },
  route: record => { record('return-to-testing', { detail: '3 mutants survived in export.ts.' }); },
});
keptThrough({
  name: 'return-to-testing from building',
  prepare: record => {
    record('plan', { comparison: true, detail: 'Plan.' });
    record('approve');
    record('handoff', { detail: 'Tests ready.' });
    record('handoff', { detail: 'Valid red.', command: 'npm test' });
  },
  route: record => { record('return-to-testing', { detail: 'A test asserts the old contract.' }); },
});
keptThrough({
  name: 'return-to-testing from gates',
  prepare: toGreen,
  route: record => { record('return-to-testing', { detail: 'A gate failed on an invalid test.' }); },
});
keptThrough({
  name: 'blocked and resume',
  route: record => { record('blocked', { detail: 'Waiting for the owner.' }); record('resume', { detail: 'Resolved.' }); },
});
keptThrough({
  name: 'blocked while the story stays blocked',
  route: record => { record('blocked', { detail: 'Waiting for the owner.' }); },
  assign: false,
});

test('a released turn is kept through cleanup, whichever release path recorded it', t => {
  const store = fixture(t)();
  start(store, 'tidy');
  const { record, released } = releasedMidTurn(store, 'tidy');
  record('request-cleanup');
  endOf(record, released, failedEnd);
  assert.equal(lastEvent(store, 'tidy', 'turn-ended').worker.id, released);

  start(store, 'closing');
  const closing = writer(store, 'closing');
  closing('assign-worker', { session: 'session-closing' });
  const assignment = workerOf(store, 'closing').id;
  closing('turn-started', { assignment, pid: 111, log: '/logs/closing.log' });
  closing('request-cleanup');
  closing('release-worker', { assignment, detail: 'Released after cleanup was requested.' });
  assert.equal(workerOf(store, 'closing'), undefined);
  endOf(closing, assignment, failedEnd);
  assert.equal(lastEvent(store, 'closing', 'turn-ended').worker.id, assignment);
});

test('complete-cleanup is accepted while a released turn is recorded, and its later end is refused', t => {
  const store = fixture(t)();
  start(store, 'gone');
  const { record, released } = releasedMidTurn(store, 'gone');
  record('request-cleanup');
  assert.equal(record('complete-cleanup', { detail: 'Verified dedicated assets removed.' }).deleted, true);
  assert.equal(store.snapshot().find(item => item.id === 'gone'), undefined);
  assert.throws(() => store.record({ story: 'gone', type: 'turn-ended', key: 'gone-late', assignment: released, outcome: 'ended', code: 0, detail: 'Late.' }), error => [404, 409].includes(error.status));
});

test('a refusal tells the worker who records what next', t => {
  const store = fixture(t)();
  store.record({ story: 'nxt', key: 'nxt-start', type: 'create', title: 'T', detail: 'Brief.', branch: 'b', worktree: '/w', harness: 'Codex' });
  const record = writer(store, 'nxt');
  record('assign-worker', { session: 'scout-1' });
  const refused = type => { try { record(type, { detail: 'x' }); } catch (error) { return error; } };
  for (const type of ['handoff']) {
    const error = refused(type);
    assert.equal(error.status, 409);
    assert.equal(error.message, 'A worker is still assigned. Record release-worker yourself with this assignment, then record ' + type + ' again.');
  }
  assert.equal(refused('plan').message, 'The story is in scout, not planning. In scout, record handoff.');
  record('release-worker', { assignment: store.handover('nxt').story.worker.id, detail: 'Scout done.' });
  assert.equal(refused('plan').message, 'The story is in scout, not planning. In scout, record handoff.');
  assert.equal(refused('return-to-build').message, 'The story is in scout, not review, gates, comparison, publishing, ci, merge or pr-review. In scout, record handoff.');
  record('handoff', { detail: 'Context pack saved.' });
  assert.equal(refused('handoff').message, 'The story is in planning, which has no handoff. In planning, record draft-plan, question, plan.');
});

test('workerEvents names the events a worker records in each phase', () => {
  const { workerEvents } = storeModule;
  assert.deepEqual(workerEvents.scout, ['handoff']);
  assert.deepEqual(workerEvents.planning, ['draft-plan', 'question', 'plan']);
  assert.deepEqual(workerEvents.building, ['handoff', 'return-to-testing']);
  assert.deepEqual(workerEvents.gates, ['handoff', 'return-to-build', 'return-to-testing']);
  assert.deepEqual(workerEvents.mutation, ['handoff', 'return-to-testing']);
  assert.deepEqual(workerEvents.publishing, ['diagram-start', 'pr-opened', 'return-to-build', 'blocked']);
  assert.deepEqual(workerEvents.ci, ['pr-ready', 'diagram-start', 'return-to-build']);
  assert.deepEqual(workerEvents.retro, ['question', 'handoff', 'lesson-pr', 'release-worker']);
});

test('a pending Done on an action question does not hide an older pending worker answer', t => {
  const store = fixture(t)();
  start(store, 'hide');
  const record = writer(store, 'hide');
  record('question', { question: 'format', prompt: 'Which format?', options: ['CSV', 'JSON'], recommended: 0 });
  record('question', { question: 'action-jarvis-1', by: 'jarvis', prompt: 'Act.', options: ['Done', 'Hold'], recommended: 0 });
  const worker = record('answer', { question: 'format', answer: 0 });
  record('answer', { question: 'action-jarvis-1', answer: 0 });
  const [story] = store.snapshot();
  assert.equal(story.pendingDecision.seq, worker.seq);
  assert.equal(story.pendingDecision.question, 'format');
});

const QUESTION = (id, extra = {}) => ({ question: id, prompt: 'Prompt ' + id + '?', options: ['Yes', 'No'], recommended: 0, ...extra });

test('a merge during an unmerged retro withdraws exactly the ids shaped pr-N-M and leaves look-alike ids open', t => {
  const store = fixture(t)();
  const record = toCi(store, 'shapes');
  const ids = ['pr-12-34', 'xpr-1-1', 'pr-1-1x', 'pr-1', 'pr-a-1'];
  for (const id of ids) record('question', QUESTION(id));
  record('retro-start', { detail: 'Review lessons.' });
  record('merged', { detail: 'Merged.' });
  assert.ok(questionOf(store, 'shapes', 'pr-12-34').withdrawn);
  for (const id of ids.slice(1)) assert.equal(questionOf(store, 'shapes', id).withdrawn, undefined, id);
  const detail = lastEvent(store, 'shapes', 'merged').detail;
  assert.match(detail, /Withdrawn because the PR merged: pr-12-34\.$/);
});

test('after the merge only ids shaped pr-N-M are refused as new questions', t => {
  const store = fixture(t)();
  const record = toCi(store, 'late-shapes');
  record('merged', { detail: 'Merged.' });
  for (const id of ['pr-12-34', 'pr-1-1', 'pr-100-2']) {
    assert.throws(() => record('question', QUESTION(id)), refusedWith(/^The PR merged; a PR review question is moot\.$/), id);
  }
  for (const id of ['xpr-1-1', 'pr-1-1x', 'pr-1', 'pr-a-1']) {
    record('question', QUESTION(id));
    assert.ok(questionOf(store, 'late-shapes', id), id);
  }
});

test('answering an unknown question is refused 409 as unavailable on an open story and as closed on a closed one', t => {
  const store = fixture(t)();
  const open = toCi(store, 'unknown-open');
  assert.throws(() => open('answer', { question: 'nope', answer: 0 }), error => error instanceof Error && !(error instanceof TypeError) && refusedWith(/^Question is unavailable or already answered\.$/)(error));
  open('question', QUESTION('known'));
  open('answer', { question: 'known', answer: 0 });
  assert.throws(() => open('answer', { question: 'known', answer: 1 }), refusedWith(/^Question is unavailable or already answered\.$/));

  const done = toCi(store, 'unknown-closed');
  done('question', QUESTION('known'));
  done('answer', { question: 'known', answer: 0 });
  done('merged', { detail: 'Merged.' });
  done('handoff', { detail: 'Lessons.' });
  assert.equal(storyOf(store, 'unknown-closed').phase, 'closed');
  assert.throws(() => done('answer', { question: 'nope', answer: 0 }), error => !(error instanceof TypeError) && refusedWith(/^The story is closed\.$/)(error));
  assert.throws(() => done('answer', { question: 'known', answer: 1 }), refusedWith(/^The story is closed\.$/));
});

function toLessons(store, story) {
  const record = toCi(store, story);
  record('merged', { detail: 'Merged.' });
  record('lesson-pr', { by: 'jarvis', url: 'https://github.com/example/repo/pull/10' });
  record('handoff', { detail: 'Lessons.' });
  assert.equal(storyOf(store, story).phase, 'lessons');
  return record;
}

test('closing from lessons is refused with the open-questions message while one question is open beside an answered one', t => {
  const store = fixture(t)();
  const record = toLessons(store, 'lessons-open');
  record('question', QUESTION('answered-1'));
  record('answer', { question: 'answered-1', answer: 0 });
  record('question', QUESTION('open-1'));
  assert.throws(() => record('handoff', { detail: 'Closing.' }), refusedWith(/^The story has open questions\.$/));
  assert.equal(storyOf(store, 'lessons-open').phase, 'lessons');
});

test('a withdrawn question does not block closing from lessons once the lesson PR has merged', t => {
  const store = fixture(t)();
  const record = toCi(store, 'lessons-withdrawn');
  record('pr-review-start', { detail: 'Comment.' });
  record('question', PR_QUESTION);
  record('merged', { detail: 'Merged.' });
  record('lesson-pr', { by: 'jarvis', url: 'https://github.com/example/repo/pull/10' });
  record('handoff', { detail: 'Lessons.' });
  assert.equal(storyOf(store, 'lessons-withdrawn').phase, 'lessons');
  assert.ok(questionOf(store, 'lessons-withdrawn', 'pr-1-1').withdrawn);
  record('pr-observed', { url: 'https://github.com/example/repo/pull/10', observation: { head: 'a'.repeat(40), status: 'merged', failedCount: 0, failures: [] } });
  record('handoff', { detail: 'Closing.' });
  assert.equal(storyOf(store, 'lessons-withdrawn').phase, 'closed');
});

test('a merge without evidence is refused naming merge evidence, in a held retro and on the ordinary path', t => {
  const store = fixture(t)();
  const ordinary = toCi(store, 'bare-ordinary');
  assert.throws(() => ordinary('merged', {}), /merge evidence/);
  assert.equal(storyOf(store, 'bare-ordinary').phase, 'ci');
  const held = toRetro(store, 'bare-held');
  assert.throws(() => held('merged', {}), /merge evidence/);
  assert.equal(storyOf(store, 'bare-held').retro.mergedAt, undefined);
});

const SCOPE = 'plan to pr-opened with the new guard';
const undrawn = error => error.status === 409 && error.message ===
  'The approved plan asks for an architecture diagram: ' + SCOPE + '. Record diagram-start with that scope; Rocket draws it before pr-opened.';

function planned(store, id, plan = { diagram: SCOPE }) {
  start(store, id);
  const record = writer(store, id);
  record('plan', { comparison: false, detail: 'Plan.', ...plan });
  record('approve');
  return record;
}

const toReview = record => {
  record('handoff', { detail: 'Tests ready.' });
  record('handoff', { detail: 'Valid red.', command: 'node --test' });
  record('handoff', { detail: 'Green.', command: 'node --test' });
  record('handoff', { detail: 'Gates pass.', command: 'node --test' });
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
};

const rebuilt = record => {
  record('handoff', { detail: 'Green.', command: 'node --test' });
  record('handoff', { detail: 'Gates pass.', command: 'node --test' });
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
};

const reviewToPublishing = record => {
  record('handoff', { detail: 'Reviewed.' });
};

const look = (store, id) => store.handover(id).story;
const openPr = record => record('pr-opened', { url: REVIEW_PR });

function assertRefused(store, id, record) {
  assert.equal(look(store, id).phase, 'publishing', id);
  assert.throws(() => openPr(record), undrawn, id);
  assert.equal(look(store, id).phase, 'publishing', 'a refused pr-opened changes nothing');
}

function assertOpens(store, id, record) {
  openPr(record);
  assert.equal(look(store, id).phase, 'ci', id);
}

test('a pull request cannot open while the diagram the approved plan asked for is undrawn', t => {
  const store = fixture(t)();
  const record = planned(store, 'due');
  assert.equal(look(store, 'due').diagramRequested, SCOPE, 'approve keeps the plan\'s diagram on the story');
  toReview(record);
  reviewToPublishing(record);
  assertRefused(store, 'due', record);
  assert.equal(look(store, 'due').pr, undefined);
  assert.throws(() => record('pr-opened', { url: 'not a url' }), undrawn, 'the diagram is checked before the URL');
});

test('the planned diagram\'s pull request opens only after the diagram handoff', t => {
  const store = fixture(t)();
  const record = planned(store, 'drawn-first');
  toReview(record);
  reviewToPublishing(record);
  record('diagram-start', { detail: SCOPE });
  assert.equal(look(store, 'drawn-first').diagramRequested, SCOPE);
  assert.throws(() => openPr(record), error => error.status === 409 && /The story is in diagram, not publishing/.test(error.message));
  record('handoff', { detail: 'Diagram drawn.' });
  assert.equal(look(store, 'drawn-first').diagramRequested, SCOPE);
  assert.ok(look(store, 'drawn-first').diagram.completedAt);
  assertOpens(store, 'drawn-first', record);
});

test('a plan with no diagram, false or null opens its pull request with no diagram', t => {
  const store = fixture(t)();
  for (const [id, plan] of [['absent', {}], ['declined', { diagram: false }], ['empty', { diagram: null }]]) {
    const record = planned(store, id, plan);
    assert.equal('diagramRequested' in look(store, id), false, id);
    toReview(record);
    reviewToPublishing(record);
    assertOpens(store, id, record);
  }
});

test('plan refuses a diagram that is not a scope of 1 to 1000 characters', t => {
  const store = fixture(t)();
  start(store, 'bad');
  const record = writer(store, 'bad');
  for (const diagram of [5, 0, true, '', '   ', {}, [SCOPE], 'x'.repeat(1001)]) {
    assert.throws(() => record('plan', { comparison: false, detail: 'Plan.', diagram }), error => error.status === 400 && /diagram/i.test(error.message), JSON.stringify(diagram).slice(0, 40));
    assert.equal(look(store, 'bad').phase, 'planning');
  }
  record('plan', { comparison: false, detail: 'Plan.', diagram: 'x'.repeat(1000) });
  assert.equal(look(store, 'bad').diagramRequested, 'x'.repeat(1000));
});

test('plan-feedback clears the planned diagram, and the next plan decides again', t => {
  const store = fixture(t)();
  start(store, 'again');
  const record = writer(store, 'again');
  record('plan', { comparison: false, detail: 'Plan.', diagram: SCOPE });
  assert.equal(look(store, 'again').diagramRequested, SCOPE);
  record('plan-feedback', { note: 'Drop the diagram.' });
  assert.equal(look(store, 'again').diagramRequested, undefined);
  record('plan', { comparison: false, detail: 'Plan without a diagram.' });
  record('approve');
  assert.equal(look(store, 'again').diagramRequested, undefined);
  toReview(record);
  reviewToPublishing(record);
  assertOpens(store, 'again', record);
});

test('replan clears the planned diagram from approval and from publishing', t => {
  const store = fixture(t)();
  start(store, 'early-replan');
  const early = writer(store, 'early-replan');
  early('plan', { comparison: false, detail: 'Plan.', diagram: SCOPE });
  assert.equal(look(store, 'early-replan').diagramRequested, SCOPE);
  early('replan', { detail: 'The scope changed.' });
  assert.equal(look(store, 'early-replan').diagramRequested, undefined);

  const record = planned(store, 'late-replan');
  toReview(record);
  reviewToPublishing(record);
  assert.equal(look(store, 'late-replan').diagramRequested, SCOPE);
  record('replan', { detail: 'The scope changed.' });
  assert.equal(look(store, 'late-replan').diagramRequested, undefined);
  record('plan', { comparison: false, detail: 'Plan without a diagram.' });
  record('approve');
  toReview(record);
  reviewToPublishing(record);
  assertOpens(store, 'late-replan', record);
});

test('the planned diagram stays due after a return to testing or to build', t => {
  const store = fixture(t)();
  const toGates = record => {
    record('handoff', { detail: 'Tests ready.' });
    record('handoff', { detail: 'Valid red.', command: 'node --test' });
    record('handoff', { detail: 'Green.', command: 'node --test' });
  };
  const routes = {
    'from-mutation': record => {
      toGates(record);
      record('handoff', { detail: 'Gates pass.', command: 'node --test' });
      record('return-to-testing', { detail: 'A survivor.' });
      toReview(record);
    },
    'from-building': record => {
      record('handoff', { detail: 'Tests ready.' });
      record('handoff', { detail: 'Valid red.', command: 'node --test' });
      record('return-to-testing', { detail: 'An invalid test.' });
      toReview(record);
    },
    'from-gates-to-testing': record => {
      toGates(record);
      record('return-to-testing', { detail: 'An invalid test.' });
      toReview(record);
    },
    'from-gates': record => {
      toGates(record);
      record('return-to-build', { detail: 'A gate failed.' });
      rebuilt(record);
    },
    'from-review': record => {
      toReview(record);
      record('return-to-build', { detail: 'A finding.' });
      rebuilt(record);
    },
    'from-comparison': record => {
      toReview(record);
      record('handoff', { detail: 'Reviewed.' });
      assert.equal(look(store, 'from-comparison').phase, 'comparison');
      record('return-to-build', { detail: 'The owner wants a change.' });
      rebuilt(record);
    },
    'from-publishing': record => {
      toReview(record);
      reviewToPublishing(record);
      record('return-to-build', { detail: 'Main moved.' });
      rebuilt(record);
    },
  };
  for (const [id, route] of Object.entries(routes)) {
    const record = planned(store, id, id === 'from-comparison' ? { diagram: SCOPE, comparison: true } : undefined);
    route(record);
    reviewToPublishing(record);
    if (look(store, id).phase === 'comparison') acceptComparison(record);
    assertRefused(store, id, record);
  }
});

test('the planned diagram stays due after a comparison, and after a blocker in publishing', t => {
  const store = fixture(t)();
  const compared = planned(store, 'compared', { diagram: SCOPE, comparison: true });
  toReview(compared);
  compared('handoff', { detail: 'Reviewed.' });
  assert.equal(look(store, 'compared').phase, 'comparison');
  acceptComparison(compared);
  assertRefused(store, 'compared', compared);

  const record = planned(store, 'held');
  toReview(record);
  reviewToPublishing(record);
  record('blocked', { detail: 'No push access.' });
  record('resume', { detail: 'Access granted.' });
  assertRefused(store, 'held', record);
});

test('a drawn diagram stays drawn through a return to build from ci, and a redraw from ci is due until its handoff', t => {
  const store = fixture(t)();
  const record = planned(store, 'twice');
  toReview(record);
  reviewToPublishing(record);
  record('diagram-start', { detail: SCOPE });
  record('handoff', { detail: 'Diagram drawn.' });
  openPr(record);
  record('return-to-build', { detail: 'A review comment.' });
  rebuilt(record);
  reviewToPublishing(record);
  assertOpens(store, 'twice', record);
  record('diagram-start', { detail: SCOPE });
  assert.equal(look(store, 'twice').diagramRequested, SCOPE);
  assert.equal(look(store, 'twice').diagram.completedAt, undefined);
  record('handoff', { detail: 'Diagram redrawn.' });
  assert.equal(look(store, 'twice').phase, 'ci');
  assert.ok(look(store, 'twice').diagram.completedAt);
});

test('a merge from publishing or diagram keeps the planned diagram and still closes the story', t => {
  const store = fixture(t)();
  for (const from of ['publishing', 'diagram']) {
    const id = 'merged-' + from;
    const record = toCi(store, id);
    record('replan', { detail: 'A diagram is wanted.' });
    record('plan', { comparison: false, detail: 'Plan.', diagram: SCOPE });
    record('approve');
    toReview(record);
    reviewToPublishing(record);
    assert.throws(() => openPr(record), undrawn, 'a registered pull request waits for the diagram too');
    if (from === 'diagram') record('diagram-start', { detail: SCOPE });
    record('merged', { detail: 'GitHub reports the PR merged.' });
    assert.equal(look(store, id).phase, 'retro');
    assert.equal(look(store, id).diagramRequested, SCOPE);
    record('handoff', { detail: 'Lessons.' });
    assert.equal(look(store, id).phase, 'closed');
    assert.equal(look(store, id).diagramRequested, SCOPE);
  }
});

function toBuildingFirst(store, id) {
  start(store, id);
  const record = writer(store, id);
  record('plan', { comparison: false, detail: 'Plan.' });
  record('approve');
  record('handoff', { detail: 'Tests ready.' });
  record('handoff', { detail: 'Valid red.', command: 'node --test' });
  return record;
}

const green = record => record('handoff', { detail: 'Green.', command: 'node --test' });
const gatesPass = record => record('handoff', { detail: 'Gates pass.', command: 'node --test' });
const invalidTest = record => record('return-to-testing', { detail: 'A test asserts the old contract.' });
const toInvalidTestPhase = { building: () => {}, gates: green, mutation: record => { green(record); gatesPass(record); } };

for (const [phase, advance] of Object.entries(toInvalidTestPhase)) {
  test('return-to-testing from ' + phase + ' waits for the worker release and lands in testing', t => {
    const store = fixture(t)();
    const record = toBuildingFirst(store, 'bad-test');
    advance(record);
    assert.equal(look(store, 'bad-test').phase, phase);
    record('assign-worker', { session: 'session-bad-test' });
    const assignment = look(store, 'bad-test').worker.id;
    assert.throws(() => invalidTest(record), error => error.status === 409 &&
      error.message === 'A worker is still assigned. Record release-worker yourself with this assignment, then record return-to-testing again.');
    assert.equal(look(store, 'bad-test').phase, phase);
    record('release-worker', { assignment, detail: 'Found an invalid test.' });
    invalidTest(record);
    const story = look(store, 'bad-test');
    assert.equal(story.phase, 'testing');
    assert.equal(story.readyHead, undefined);
    assert.equal(story.reviewRounds, undefined);
    assert.equal(store.pending().at(-1).type, 'return-to-testing');
  });
}

test('return-to-testing is refused in every other phase, naming the phase and what to record there', t => {
  const store = fixture(t)();
  const { workerEvents } = storeModule;
  const refused = (id, phase) => {
    assert.equal(look(store, id).phase, phase);
    const hint = workerEvents[phase] ? ' In ' + phase + ', record ' + workerEvents[phase].join(', ') + '.' : '';
    assert.throws(() => invalidTest(writer(store, id)), error => error.status === 409 &&
      error.message === 'The story is in ' + phase + ', not building, gates or mutation.' + hint, phase);
    assert.equal(look(store, id).phase, phase);
  };

  store.record({ story: 'early', key: 'early-start', type: 'create', title: 'T', detail: 'Brief.', branch: 'b', worktree: '/w', harness: 'Codex' });
  const early = writer(store, 'early');
  refused('early', 'scout');
  early('handoff', { detail: 'Context pack.' });
  refused('early', 'planning');
  early('plan', { comparison: true, detail: 'Plan.' });
  refused('early', 'approval');
  early('approve');
  refused('early', 'testing');
  early('handoff', { detail: 'Tests ready.' });
  refused('early', 'red');
  early('handoff', { detail: 'Valid red.', command: 'node --test' });
  green(early);
  gatesPass(early);
  early('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  refused('early', 'review');
  early('handoff', { detail: 'Reviewed.' });
  refused('early', 'comparison');
  acceptComparison(early);
  refused('early', 'publishing');

  const open = toCi(store, 'open');
  refused('open', 'ci');
  open('pr-ready', { detail: 'Ready.' });
  refused('open', 'merge');
  open('pr-review-start', { detail: 'One comment.' });
  refused('open', 'pr-review');
  open('handoff', { detail: 'Review handled.' });
  open('diagram-start', { detail: 'Show the flow.' });
  refused('open', 'diagram');
  open('handoff', { detail: 'Diagram drawn.' });
  open('retro-start', { detail: 'Review lessons.' });
  refused('open', 'retro');
  open('merged', { detail: 'Merged.' });
  open('lesson-pr', { by: 'jarvis', url: 'https://github.com/acme/widgets/pull/8' });
  open('handoff', { detail: 'Lessons.' });
  refused('open', 'lessons');

  const done = toCi(store, 'done');
  done('merged', { detail: 'Merged.' });
  done('handoff', { detail: 'Lessons.' });
  refused('done', 'closed');
});

test('a refusal in building names return-to-testing', t => {
  const store = fixture(t)();
  const record = toBuildingFirst(store, 'hinted');
  assert.throws(() => record('plan', { comparison: true, detail: 'Plan.' }),
    error => error.message === 'The story is in building, not planning. In building, record handoff, return-to-testing.');
});

test('return-to-testing without a detail asks for the test finding', t => {
  const store = fixture(t)();
  const record = toBuildingFirst(store, 'silent');
  toInvalidTestPhase.mutation(record);
  assert.throws(() => record('return-to-testing'), error => error.message === 'test finding is required and must fit within 4000 characters.');
  assert.equal(look(store, 'silent').phase, 'mutation');
});

test('return-to-testing keeps the review round count and counts none of its own', t => {
  const store = fixture(t)();
  const record = toBuildingFirst(store, 'rounds');
  toInvalidTestPhase.mutation(record);
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  record('return-to-build', { detail: 'Round 1 finding.' });
  assert.equal(look(store, 'rounds').reviewRounds, 1);
  for (const advance of [toInvalidTestPhase.building, toInvalidTestPhase.gates]) {
    advance(record);
    invalidTest(record);
    assert.equal(look(store, 'rounds').phase, 'testing');
    assert.equal(look(store, 'rounds').reviewRounds, 1);
    record('handoff', { detail: 'Tests corrected.' });
    record('handoff', { detail: 'Red on the base.', command: 'node --test' });
  }
});

for (const from of ['merge', 'pr-review']) {
  test('return-to-testing after a return to build from ' + from + ' keeps the PR and leaves the observation as that return left it', t => {
    const store = fixture(t)();
    const record = toCi(store, 'shipped');
    const head = 'a'.repeat(40);
    record('pr-observed', { url: REVIEW_PR, observation: { head, status: 'passed', failedCount: 0, failures: [] } });
    if (from === 'merge') record('pr-ready', { detail: 'Ready.', head });
    else record('pr-review-start', { detail: 'One comment.' });
    assert.equal(look(store, 'shipped').phase, from);
    record('return-to-build', { ...(from === 'pr-review' ? { threads: BACK } : {}), detail: 'A test is stale.' });
    const before = look(store, 'shipped');
    assert.equal(Boolean(before.prObservation), from === 'pr-review');
    invalidTest(record);
    const after = look(store, 'shipped');
    assert.equal(after.phase, 'testing');
    assert.equal(after.pr, REVIEW_PR);
    assert.equal(after.readyHead, undefined);
    assert.deepEqual(after.prObservation, before.prObservation);
  });
}

for (const phase of ['building', 'gates']) {
  test('return-to-testing from ' + phase + ' is still refused while the story is blocked or awaiting cleanup', t => {
    const store = fixture(t)();
    const record = toBuildingFirst(store, 'held');
    toInvalidTestPhase[phase](record);
    record('blocked', { detail: 'Waiting for the owner.' });
    assert.throws(() => invalidTest(record), /Resume or replan the blocked story first./);
    record('resume', { detail: 'Resolved.' });
    record('request-cleanup');
    assert.throws(() => invalidTest(record), /Story is awaiting cleanup./);
    assert.equal(look(store, 'held').phase, phase);
  });
}

const SQUASH = 'Rebase and merge would conflict: use Squash and merge';
const MERGE_COMMIT = 'Rebase and merge would conflict: use a merge commit';
const stuckSquash = { merge: 'clean', rebase: 'conflicting', safe: 'squash' };
const rebaseObserved = extra => observedStatus('passed', extra);
const observationOf = (store, id) => store.handover(id).story.prObservation;
const rebaseOfStored = (store, id) => { const { rebase, safe } = observationOf(store, id); return [rebase, safe]; };
const detailOf = (store, id, result) => store.history(id).find(event => event.seq === result.seq).detail;

test('a rebase conflict is stored and named, and in ci or merge wakes nobody and leaves pr-ready accepted', t => {
  for (const [safe, words] of [['squash', SQUASH], ['merge', MERGE_COMMIT]]) {
    const store = fixture(t)();
    const id = 'rebase-' + safe;
    const record = toCi(store, id);
    record('pr-observed', mergeObserved('clean'));
    const result = record('pr-observed', rebaseObserved({ ...stuckSquash, safe }));
    assert.equal(result.wake, false);
    assert.equal(pendingOf(store, id, result)?.conflict, undefined);
    assert.deepEqual(rebaseOfStored(store, id), ['conflicting', safe]);
    assert.equal(observationOf(store, id).merge, 'clean');
    assert.ok(detailOf(store, id, result).includes(' · ' + words), detailOf(store, id, result));
    record('pr-ready', { head: REVIEW_HEAD, detail: 'Checks passed.' });
    assert.equal(store.handover(id).story.phase, 'merge');
    const changed = record('pr-observed', rebaseObserved({ ...stuckSquash, merge: 'behind', safe }));
    assert.equal(changed.wake, false, 'a rebase conflict in merge wakes nobody');
  }
});

test('on the same head a read with neither answer keeps the rebase answer, and an identical read records nothing', t => {
  const store = fixture(t)();
  const record = toCi(store, 'rebase-keep');
  record('pr-observed', rebaseObserved(stuckSquash));
  assert.ok(record('pr-observed', rebaseObserved(stuckSquash)).unchanged);
  assert.ok(record('pr-observed', rebaseObserved({})).unchanged);
  assert.deepEqual(rebaseOfStored(store, 'rebase-keep'), ['conflicting', 'squash']);
  const safer = record('pr-observed', rebaseObserved({ ...stuckSquash, safe: 'merge' }));
  assert.ok(safer.seq && !safer.unchanged, 'a change of safe alone is stored');
  assert.equal(safer.wake, false);
  assert.deepEqual(rebaseOfStored(store, 'rebase-keep'), ['conflicting', 'merge']);
});

test('rebase clean clears the label, and a merge answer without a rebase answer drops it', t => {
  const store = fixture(t)();
  const record = toCi(store, 'rebase-clear');
  record('pr-observed', rebaseObserved(stuckSquash));
  const cleared = record('pr-observed', rebaseObserved({ merge: 'clean', rebase: 'clean' }));
  assert.ok(cleared.seq && !cleared.unchanged, 'a change of rebase alone is stored');
  assert.equal(cleared.wake, false);
  assert.deepEqual(rebaseOfStored(store, 'rebase-clear'), ['clean', undefined]);
  assert.ok(!detailOf(store, 'rebase-clear', cleared).includes('Rebase and merge'));
  for (const merge of ['clean', 'conflicting']) {
    record('pr-observed', rebaseObserved(stuckSquash));
    const result = record('pr-observed', rebaseObserved({ merge }));
    assert.deepEqual(rebaseOfStored(store, 'rebase-clear'), [undefined, undefined], 'merge ' + merge);
    assert.ok(!detailOf(store, 'rebase-clear', result).includes('Squash and merge'), detailOf(store, 'rebase-clear', result));
  }
});

test('a merge conflict is never labelled with a safe method', t => {
  const store = fixture(t)();
  const record = toCi(store, 'rebase-beside-conflict');
  const result = record('pr-observed', rebaseObserved({ ...stuckSquash, merge: 'conflicting' }));
  assert.match(detailOf(store, 'rebase-beside-conflict', result), /Merge conflict with main/);
  assert.ok(!detailOf(store, 'rebase-beside-conflict', result).includes('Squash and merge'));
});

test('a new head without a rebase answer, a merged PR and a closed PR drop it', t => {
  const store = fixture(t)();
  const record = toCi(store, 'rebase-new-head');
  record('pr-observed', rebaseObserved(stuckSquash));
  record('pr-observed', onHead(rebaseObserved({}), OTHER_HEAD));
  assert.deepEqual(rebaseOfStored(store, 'rebase-new-head'), [undefined, undefined]);
  for (const status of ['merged', 'closed']) {
    const ended = toCi(store, 'rebase-' + status);
    ended('pr-observed', rebaseObserved(stuckSquash));
    assert.deepEqual(rebaseOfStored(store, 'rebase-' + status), ['conflicting', 'squash']);
    ended('pr-observed', observedStatus(status, stuckSquash));
    assert.deepEqual(rebaseOfStored(store, 'rebase-' + status), [undefined, undefined], status);
  }
});

test('an invalid rebase or safe answer is refused', t => {
  const store = fixture(t)();
  const record = toCi(store, 'rebase-invalid');
  for (const extra of [{ rebase: 'behind' }, { rebase: true }, { rebase: 'conflicting' }, { rebase: 'conflicting', safe: 'rebase' },
    { rebase: 'clean', safe: 'squash' }, { safe: 'squash' }]) {
    assert.throws(() => record('pr-observed', rebaseObserved(extra)), error => error.status === 400, JSON.stringify(extra) + ' was accepted');
  }
  assert.equal(observationOf(store, 'rebase-invalid'), undefined);
});

function stuckIn(store, id, phase, observed = stuckSquash) {
  const record = toCi(store, id);
  record('pr-observed', rebaseObserved(observed));
  if (phase === 'merge') record('pr-ready', { head: REVIEW_HEAD, detail: 'Checks and review passed.' });
  if (phase === 'pr-review') record('pr-review-start', { detail: 'One new thread.' });
  assert.equal(store.handover(id).story.phase, phase);
  assert.deepEqual(rebaseOfStored(store, id), [observed.rebase, observed.safe]);
  return record;
}

test('return-to-build from ci or merge clears the stored rebase answer', t => {
  const store = fixture(t)();
  for (const from of ['ci', 'merge']) {
    const id = 'rebase-return-' + from;
    const record = stuckIn(store, id, from);
    record('return-to-build', { detail: 'A larger change.' });
    assert.equal(observationOf(store, id), undefined, from);
  }
});

test('return-to-build from pr-review keeps the stored rebase answer when merge is not conflicting', t => {
  const store = fixture(t)();
  for (const merge of ['clean', 'behind']) {
    const id = 'rebase-review-return-' + merge;
    const record = stuckIn(store, id, 'pr-review', { ...stuckSquash, merge });
    record('return-to-build', { threads: BACK, detail: 'A larger change.' });
    assert.deepEqual(rebaseOfStored(store, id), ['conflicting', 'squash'], merge);
  }
});

test('replan from ci, merge or pr-review keeps the stored rebase answer when merge is not conflicting', t => {
  const store = fixture(t)();
  for (const from of ['ci', 'merge', 'pr-review']) {
    for (const merge of ['clean', 'behind']) {
      const id = 'rebase-replan-' + from + '-' + merge;
      const record = stuckIn(store, id, from, { ...stuckSquash, merge });
      record('replan', { detail: 'A scope decision.' });
      assert.deepEqual(rebaseOfStored(store, id), ['conflicting', 'squash'], from + ' ' + merge);
    }
  }
});

test('the refusal of an invalid rebase answer says what to supply', t => {
  const store = fixture(t)();
  const record = toCi(store, 'rebase-message');
  assert.throws(() => record('pr-observed', rebaseObserved({ rebase: 'behind' })), { message: 'Supply a valid rebase answer.' });
});

test('on the same head a rebase answer without a merge answer replaces the stored one', t => {
  const store = fixture(t)();
  const record = toCi(store, 'rebase-alone');
  record('pr-observed', rebaseObserved(stuckSquash));
  const result = record('pr-observed', rebaseObserved({ rebase: 'clean' }));
  assert.ok(result.seq && !result.unchanged);
  assert.deepEqual(rebaseOfStored(store, 'rebase-alone'), ['clean', undefined]);
});

test('on the same head a first clean rebase answer is stored', t => {
  const store = fixture(t)();
  const record = toCi(store, 'rebase-first-clean');
  record('pr-observed', mergeObserved('clean'));
  const result = record('pr-observed', rebaseObserved({ merge: 'clean', rebase: 'clean' }));
  assert.ok(result.seq && !result.unchanged);
  assert.deepEqual(rebaseOfStored(store, 'rebase-first-clean'), ['clean', undefined]);
});

test('the pr-observed detail is exact with and without the rebase text', t => {
  const store = fixture(t)();
  const record = toCi(store, 'rebase-detail');
  const plain = 'Hawkeye · Reported checks passed · ' + REVIEW_HEAD.slice(0, 12);
  assert.equal(detailOf(store, 'rebase-detail', record('pr-observed', mergeObserved('clean'))), plain);
  assert.equal(detailOf(store, 'rebase-detail', record('pr-observed', rebaseObserved(stuckSquash))), plain + ' · ' + SQUASH);
  assert.equal(detailOf(store, 'rebase-detail', record('pr-observed', rebaseObserved({ ...stuckSquash, safe: 'merge' }))), plain + ' · ' + MERGE_COMMIT);
});

const ownFields = {
  create: ['title', 'detail', 'branch', 'worktree', 'repo', 'mode'],
  'select-harness': [],
  approve: [],
  'request-cleanup': [],
  question: ['question', 'prompt', 'options', 'recommended', 'comparison', 'reviewLimit', 'modeChoice'],
  answer: ['question', 'answer'],
  'withdraw-question': ['question', 'detail'],
  'draft-plan': ['detail'],
  plan: ['detail', 'diagram', 'comparison', 'mode', 'notes'],
  'plan-feedback': ['comments', 'note'],
  activity: ['detail', 'file', 'change', 'diff', 'posted', 'url', 'pipeline', 'command', 'run'],
  artifact: ['kind', 'path', 'detail'],
  'assign-worker': ['session', 'provisional', 'host'],
  'worker-session': ['session'],
  'release-worker': ['detail', 'stopped', 'summary', 'notes'],
  'turn-started': ['pid', 'log'],
  'turn-ended': ['outcome', 'code', 'signal', 'detail', 'wake'],
  'jarvis-woken': ['handled'],
  'jarvis-turn-started': ['session', 'pid', 'log'],
  'jarvis-turn-ended': ['outcome', 'code', 'detail'],
  handoff: ['detail', 'command', 'seen', 'counts', 'notRun', 'threads', 'reviewMethod', 'reusedPass', 'summary', 'notes', 'findings'],
  'return-to-build': ['detail', 'seen', 'findings', 'threads', 'summary', 'notes', 'counts', 'notRun'],
  'lesson-pr': ['url', 'worktree', 'branch'],
  'assign-worktree': ['branch', 'worktree'],
  'comparison-choice': ['run'],
  'pr-opened': ['url', 'requiredPipelines', 'summary', 'notes'],
  'pr-ready': ['detail', 'head'],
  replan: ['detail', 'mode'],
  'pr-observed': ['url', 'observation'],
  'return-to-testing': ['detail', 'summary', 'notes', 'counts', 'notRun'],
  ...Object.fromEntries(['diagram-start', 'retro-start', 'pr-review-start', 'blocked',
    'resume', 'pr-recheck', 'merged', 'cleanup-blocked', 'complete-cleanup'].map(type => [type, ['detail']])),
};

const envelopeFields = ['story', 'key', 'type', 'revision', 'by', 'harness', 'assignment', 'detail'];

function toGates(store, story) {
  start(store, story);
  const record = writer(store, story);
  record('plan', { comparison: true, detail: 'Plan.' });
  record('approve');
  record('handoff', { detail: 'Tests ready.' });
  record('handoff', { detail: 'Red.', command: 'node --test' });
  record('handoff', { detail: 'Green.', command: 'node --test' });
  return record;
}

const only = (store, story) => store.snapshot().find(item => item.id === story);
const refusal = pattern => error => error.status === 400 && pattern.test(error.message);

test('a gates handoff with results in fields the store does not know is refused, naming them, and stores nothing', t => {
  const store = fixture(t)();
  const record = toGates(store, 'one');
  const before = only(store, 'one');
  const events = store.history('one').length;
  assert.throws(() => record('handoff', {
    key: 'gates-results', detail: 'Gates.', command: 'node --test', result: 'passed', commands: [{ command: 'node --test', result: 'passed' }],
  }), { status: 400, message: 'handoff does not take commands, result. It takes ' + storeModule.eventFields.handoff.join(', ') + '. Put each result in detail.' });
  assert.equal(only(store, 'one').phase, 'gates');
  assert.equal(only(store, 'one').revision, before.revision);
  assert.equal(store.history('one').length, events);
  record('handoff', { key: 'gates-results', detail: 'Gates. node --test passed.', command: 'node --test' });
  assert.equal(only(store, 'one').phase, 'mutation');
});

test('every event type refuses a field outside its list and names it', t => {
  const store = fixture(t)();
  const accepted = [];
  for (const [type, fields] of Object.entries(ownFields)) {
    const story = 'extra-' + type;
    if (type !== 'create') start(store, story);
    const input = type === 'create'
      ? { story, key: story, type, title: 'T', detail: 'D', branch: 'b', worktree: '/w', harness: 'Codex' }
      : { story, key: story, type, revision: only(store, story).revision };
    try {
      store.record({ ...input, actor: 'someone' });
      accepted.push(type);
    } catch (error) {
      const expected = type + ' does not take actor. It takes ' + ((storeModule.eventFields[type] ?? fields).join(', ') || 'no fields of its own') + '.' +
        (type === 'handoff' ? ' Put each result in detail.' : '');
      if (error.status !== 400 || error.message !== expected) accepted.push(type + ': ' + error.message);
    }
  }
  assert.deepEqual(accepted, []);
});

test('a type with no fields of its own says so in its whole refusal', t => {
  const store = fixture(t)();
  start(store, 'one');
  const record = writer(store, 'one');
  assert.throws(() => record('approve', { actor: 'someone' }),
    { status: 400, message: 'approve does not take actor. It takes no fields of its own.' });
});

test('every event type lets the envelope and its own fields past the field check', t => {
  const store = fixture(t)();
  for (const [type, fields] of Object.entries(ownFields)) {
    const story = 'own-' + type;
    if (type !== 'create') start(store, story);
    const input = Object.fromEntries([...envelopeFields, ...fields].map(field => [field, 'x']));
    Object.assign(input, { story, key: story, type, by: 'jarvis', harness: 'Codex', revision: only(store, story)?.revision });
    try {
      store.record(input);
    } catch (error) {
      assert.doesNotMatch(error.message, /does not take|Unknown event type/, type);
    }
  }
});

test('the store publishes one field list for each event type', () => {
  assert.ok(storeModule.eventFields, 'store.mjs exports no eventFields');
  const listed = Object.fromEntries(Object.entries(storeModule.eventFields).map(([type, fields]) => [type, [...fields]]));
  const sorted = lists => Object.fromEntries(Object.entries(lists).map(([type, fields]) => [type, [...fields].sort()]));
  assert.deepEqual(sorted(listed), sorted(ownFields));
});

test('the field check comes after the receipt and the story checks, and an unknown type keeps its refusal', t => {
  const open = fixture(t);
  const store = open();
  start(store, 'one');
  const record = writer(store, 'one');
  const { revision } = only(store, 'one');
  assert.throws(() => record('plan', { comparison: true, detail: 'P', actor: 'a', revision: revision - 1 }), { status: 409, message: /Story changed/ });
  assert.throws(() => record('plan', { comparison: true, detail: 'P', actor: 'a', harness: 'Claude Code' }), { status: 409, message: /harness selected/ });
  assert.throws(() => record('plan', { story: 'missing', detail: 'P', actor: 'a' }), { status: 404 });
  assert.throws(() => record('create', { actor: 'a' }), { status: 409, message: /already exists/ });
  assert.throws(() => record('nonsense', { actor: 'a' }), { status: 400, message: 'Unknown event type.' });
});

test('a replay of a key recorded with an unknown field still returns its receipt', t => {
  const directory = mkdtempSync(join(tmpdir(), 'jarvis-replay-'));
  const path = join(directory, 'stories.db');
  const store = openStore(path);
  t.after(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  start(store, 'one');
  const input = { story: 'one', key: 'old-handoff', type: 'handoff', revision: 2, detail: 'Old.', commands: ['node --test'] };
  const db = new DatabaseSync(path);
  db.prepare('INSERT INTO events (key, story, request, event, pending) VALUES (?, ?, ?, ?, 0)').run(input.key, 'one', JSON.stringify(input), '{}');
  db.close();
  assert.equal(store.record(input).replayed, true);
});

test('a field whose value is undefined counts as absent', t => {
  const store = fixture(t)();
  start(store, 'one');
  const record = writer(store, 'one');
  record('plan', { comparison: true, detail: 'Plan.', actor: undefined });
  record('approve', { detail: undefined, actor: undefined });
  assert.equal(store.history('one')[0].detail, 'Plan approved.');
});

const prUrl = 'https://github.com/owner/repo/pull/1';
const lessonUrl = 'https://github.com/owner/repo/pull/2';
const head = 'a'.repeat(40);

function walk(store, story, sent) {
  start(store, story);
  const record = writer(store, story);
  const texts = [];
  const say = (type, input = {}) => {
    record(type, { ...input, ...(sent ? { detail: 'Because ' + type + '.' } : {}) });
    texts.push([type, store.history(story)[0].detail]);
  };
  say('question', { question: 'scope', prompt: 'Which rows?', options: ['All', 'Some'], recommended: 0 });
  say('answer', { question: 'scope', answer: 0 });
  record('plan', { comparison: false, detail: 'Plan.' });
  say('plan-feedback', { note: 'Narrow it.' });
  record('plan', { comparison: false, detail: 'Narrower plan.' });
  say('approve');
  say('assign-worker', { provisional: true });
  const assignment = only(store, story).worker.id;
  say('turn-started', { assignment, pid: 1, log: '/logs/turn.log' });
  say('worker-session', { assignment, session: 'session-one' });
  record('turn-ended', { assignment, outcome: 'ended', detail: 'Ended.' });
  record('release-worker', { assignment, detail: 'Idle.' });
  say('jarvis-woken', { handled: 0 });
  say('jarvis-turn-started', { session: 'jarvis-one', pid: 2, log: '/logs/jarvis.log' });
  record('jarvis-turn-ended', { outcome: 'ended', detail: 'Ended.' });
  say('assign-worktree', { branch: 'other', worktree: '/worktrees/other' });
  record('handoff', { detail: 'Tests ready.' });
  for (const stage of ['Red.', 'Green.', 'Gates.', 'Mutation.']) record('handoff', { detail: stage, command: 'node --test' });
  setChoice(store, story, undefined);
  record('handoff', { detail: 'Reviewed.' });
  say('comparison-choice', { run: false });
  say('pr-opened', { url: prUrl });
  say('pr-observed', { url: prUrl, observation: { head, status: 'passed', failedCount: 0, failures: [] } });
  record('merged', { detail: 'Merged.' });
  say('lesson-pr', { by: 'jarvis', url: lessonUrl });
  say('request-cleanup');
  return texts;
}

test('a sent detail shows after the store text on a type that does not list detail', t => {
  const store = fixture(t)();
  const plain = walk(store, 'plain', false);
  const sent = walk(store, 'sent', true);
  assert.deepEqual(sent, plain.map(([type, text]) => [type, text + ' · Because ' + type + '.']));
});

test('a type that lists detail keeps its own event text', t => {
  const store = fixture(t)();
  start(store, 'one');
  assert.equal(store.history('one').at(-1).detail, 'Implement one');
  assert.equal(store.history('one')[0].detail, 'Context pack ready.');
});

test('a declined comparison and an opened pull request show the reason sent with them', t => {
  const store = fixture(t)();
  const record = toGates(store, 'one');
  for (const stage of ['Gates.', 'Mutation.']) record('handoff', { detail: stage, command: 'node --test' });
  setChoice(store, 'one', undefined);
  record('handoff', { detail: 'Reviewed.' });
  const refused = (type, input) => {
    const { revision } = only(store, 'one');
    for (const detail of ['', '  ', 5, null, 'x'.repeat(4001)]) {
      assert.throws(() => record(type, { ...input, detail }), refusal(/detail/i), type + ' ' + JSON.stringify(detail).slice(0, 20));
    }
    assert.equal(only(store, 'one').revision, revision);
  };
  refused('comparison-choice', { run: false });
  record('comparison-choice', { run: false, detail: 'The profile says never.' });
  assert.equal(store.history('one')[0].detail, 'Before-and-after declined. · The profile says never.');
  refused('pr-opened', { url: prUrl });
  record('pr-opened', { url: prUrl, detail: 'x'.repeat(4000) });
  assert.equal(store.history('one')[0].detail, prUrl + ' · ' + 'x'.repeat(4000));
});

test('the console refuses a dashboard decision with an unknown field and accepts it without', async t => {
  const store = fixture(t)();
  start(store, 'one');
  writer(store, 'one')('plan', { comparison: true, detail: 'Plan.' });
  const server = serve(store, 0);
  t.after(() => server.close());
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const send = extra => fetch(origin + '/api/decision', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ story: 'one', key: 'approval', type: 'approve', revision: only(store, 'one').revision, ...extra }),
  });
  const refused = await send({ actor: 'someone' });
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /^approve does not take actor\./);
  assert.equal(only(store, 'one').phase, 'approval');
  assert.equal((await send({})).status, 200);
  assert.equal(only(store, 'one').phase, 'testing');
});

test('the README documents every field each event type takes, and the envelope above the table', () => {
  assert.ok(storeModule.eventFields, 'store.mjs exports no eventFields');
  const readme = readFileSync(new URL('./README.md', import.meta.url), 'utf8');
  const table = readme.indexOf('| Event | Additional fields and effect |');
  const above = readme.slice(0, table);
  const sentence = above.split(/\r?\n/).find(line => line.startsWith('Every event takes ')) ?? '';
  assert.match(sentence, /^Every event takes `story`, `key`, `type`, `revision`, and optionally `by`, `harness`, `assignment` and `detail`/);
  const rows = readme.slice(table).split(/\r?\n\r?\n/)[0].split(/\r?\n/).slice(2).map(row => {
    const [, events, text] = row.split(/(?<!\\)\|/);
    return { events: [...events.matchAll(/`([^`]+)`/g)].map(match => match[1]), spans: [...text.matchAll(/`([^`]+)`/g)].map(match => match[1]) };
  });
  const missing = [];
  for (const [type, fields] of Object.entries(storeModule.eventFields)) {
    const named = rows.filter(row => row.events.includes(type));
    if (!named.length) missing.push(type);
    for (const field of fields) {
      if (!named.some(row => row.spans.some(span => new RegExp('^' + field + '(?![\\w-])').test(span)))) missing.push(type + '.' + field);
    }
  }
  assert.deepEqual(missing, []);
});

function closedStory(store, story) {
  const record = toRetro(store, story);
  record('handoff', { detail: 'Lessons.' });
  record('pr-review-start', { detail: 'Comment.' });
  record('merged', { detail: 'Merged.' });
  assert.equal(storyOf(store, story).phase, 'closed');
  return record;
}

const JARVIS_NOTICE = { question: 'action-jarvis-7', by: 'jarvis', prompt: 'Action for you: Jarvis failed.', options: ['Seen - nothing more to do', 'Seen - I will follow up myself'], recommended: 0 };

test('a closed story accepts the Jarvis failure notice and lists it, and refuses every other question 409', t => {
  const store = fixture(t)();
  const record = closedStory(store, 'closed-notice');
  record('question', JARVIS_NOTICE);
  const notice = questionOf(store, 'closed-notice', 'action-jarvis-7');
  assert.equal(notice.prompt, JARVIS_NOTICE.prompt);
  assert.deepEqual(notice.options, JARVIS_NOTICE.options);
  assert.equal(notice.answer, undefined);
  assert.equal(storyOf(store, 'closed-notice').phase, 'closed');
  for (const question of ['plain-1', 'pr-1-1', 'jarvis-action-1']) {
    assert.throws(() => record('question', { question, prompt: 'Too late?', options: ['Yes', 'No'], recommended: 0 }), refusedWith(/^The story is closed\.$/), question);
  }
  assert.equal(questionOf(store, 'closed-notice', 'plain-1'), undefined);
});

test('a closed story accepts the answer to its Jarvis failure notice and changes nothing else, and refuses an answer to any other question', t => {
  const store = fixture(t)();
  const record = closedStory(store, 'closed-answer');
  record('question', JARVIS_NOTICE);
  const before = storyOf(store, 'closed-answer');
  record('answer', { question: 'action-jarvis-7', answer: 0 });
  const after = storyOf(store, 'closed-answer');
  assert.equal(questionOf(store, 'closed-answer', 'action-jarvis-7').answer, 'Seen - nothing more to do');
  const rest = ({ questions, events, revision, updatedAt, ...others }) => others;
  assert.deepEqual(rest(after), rest(before));
  assert.equal(after.events.length, before.events.length + 1);
  assert.equal(after.events[0].type, 'answer');
  assert.equal(after.phase, 'closed');
  assert.equal(after.worker, undefined);
  assert.throws(() => record('answer', { question: 'nope-1', answer: 0 }), refusedWith(/^The story is closed\.$/));
  const other = closedStory(store, 'closed-other');
  assert.throws(() => other('answer', { question: 'done-1', answer: 0 }), refusedWith(/^The story is closed\.$/));
});

const CHOICE_MESSAGE = 'Say whether the plan captures before and after: send comparison as true or false.';
const throughReview = record => {
  record('handoff', { detail: 'Gates passed.', command: 'npm run lint' });
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
};
const phaseOf = (store, id) => store.handover(id).story.phase;
const choiceOf = (store, id) => store.handover(id).story.comparisonRequested;

test('a plan without a yes or no for before and after is refused and the story stays in planning', t => {
  const store = fixture(t)();
  start(store, 'ask');
  const record = writer(store, 'ask');
  assert.equal(phaseOf(store, 'ask'), 'planning');
  const events = store.history('ask').length;
  for (const input of [{}, { comparison: undefined }, { comparison: null }, { comparison: 'true' }, { comparison: 'false' }, { comparison: 1 }, { comparison: 0 }, { comparison: [] }, { comparison: {} }, { comparison: '' }]) {
    assert.throws(() => record('plan', { detail: 'Plan.', ...input }), error => error.status === 400 && error.message === CHOICE_MESSAGE, JSON.stringify(input));
  }
  assert.throws(() => record('plan', { detail: 'Plan.', diagram: 'A flow.' }), error => error.status === 400 && error.message === CHOICE_MESSAGE, 'a diagram does not stand in for the choice');
  assert.equal(phaseOf(store, 'ask'), 'planning');
  assert.equal(store.history('ask').length, events);
  assert.equal(choiceOf(store, 'ask'), undefined);
  for (const [value, id] of [[true, 'yes'], [false, 'no']]) {
    start(store, id);
    const own = writer(store, id);
    own('plan', { detail: 'Plan.', comparison: value });
    assert.equal(phaseOf(store, id), 'approval');
    assert.equal(choiceOf(store, id), value);
  }
});

test('only explicit acceptance of the current comparison can release publishing', t => {
  const store = fixture(t)();
  start(store, 'capture');
  const record = writer(store, 'capture');
  const handoff = () => record('handoff', { detail: 'Owner accepted.' });
  const ask = question => record('question', { ...comparisonQuestion, question });
  const compare = () => {
    throughReview(record);
    record('handoff', { detail: 'Reviewed.' });
    assert.equal(phaseOf(store, 'capture'), 'comparison');
    assert.throws(handoff, /wait for the owner/);
    assert.throws(() => record('pr-opened', { url: REVIEW_PR }), { status: 409 });
  };
  toGreen(record);
  assert.throws(() => ask('too-early'), { status: 409 });
  compare();
  assert.throws(() => record('question', { ...comparisonQuestion, question: 'bad', options: ['Reject', 'Accept'] }), /options/);
  record('question', { ...comparisonQuestion, comparison: undefined, question: 'unrelated' });
  record('answer', { question: 'unrelated', answer: 0 });
  assert.throws(handoff, /wait for the owner/);
  ask('retired');
  record('return-to-build', { detail: 'Fix a regression.' });
  record('handoff', { detail: 'Green.', command: 'npm test' });
  compare();
  assert.throws(() => record('answer', { question: 'retired', answer: 0 }), /withdrawn/);
  ask('written');
  record('answer', { question: 'written', answer: 'Accept' });
  assert.throws(handoff, /return-to-build/);
  record('return-to-build', { detail: 'Written feedback.' });
  record('handoff', { detail: 'Green.', command: 'npm test' });
  compare();
  ask('first');
  assert.throws(handoff, /wait for the owner/);
  assert.throws(() => ask('extra'), { status: 409 });
  record('answer', { question: 'first', answer: 1 });
  assert.throws(handoff, /return-to-build/);
  assert.throws(() => ask('again'), { status: 409 });
  record('return-to-build', { detail: 'Fix the spacing.' });
  assert.equal(phaseOf(store, 'capture'), 'building');
  record('handoff', { detail: 'Green.', command: 'npm test' });
  compare();
  ask('second');
  record('answer', { question: 'second', answer: 0 });
  const path = join(store.dbPath, '..', 'capture.txt');
  writeFileSync(path, 'New capture.');
  record('artifact', { kind: 'document', path, detail: 'AFTER a new capture.' });
  assert.throws(handoff, /wait for the owner/);
  ask('third');
  assert.throws(() => record('artifact', { kind: 'document', path, detail: 'Changed.' }), /Withdraw/);
  record('withdraw-question', { question: 'third', detail: 'Superseded.' });
  assert.throws(handoff, /wait for the owner/);
  acceptComparison(record, 'final');
  assert.equal(phaseOf(store, 'capture'), 'publishing');
  record('pr-opened', { url: REVIEW_PR });
  assert.equal(phaseOf(store, 'capture'), 'ci');
});

test('a clean review hands a story planned with before and after to the comparison, and the handoff carries that phase', t => {
  const store = fixture(t)();
  start(store, 'yes');
  const record = writer(store, 'yes');
  toGreen(record, true);
  throughReview(record);
  assert.equal(phaseOf(store, 'yes'), 'review');
  const result = record('handoff', { detail: 'Reviewed.' });
  const handoff = store.history('yes').find(event => event.seq === result.seq);
  assert.deepEqual([handoff.type, handoff.phase, phaseOf(store, 'yes')], ['handoff', 'comparison', 'comparison']);
  assert.equal(store.snapshot().find(item => item.id === 'yes').phase, 'comparison');
  assert.equal(store.history('yes').filter(event => event.type === 'comparison-choice' || event.phase === 'comparison-choice').length, 0);
  assert.throws(() => record('comparison-choice', { run: true }), error => error.status === 409);
  assert.equal(store.pending().filter(event => event.story === 'yes' && event.phase === 'comparison-choice').length, 0);
  record('assign-worker', { session: 'comparison-session' });
  assert.equal(store.handover('yes').story.worker.role, 'verifier');
  record('release-worker', { assignment: store.handover('yes').story.worker.id, detail: 'Captured both runs.' });
  acceptComparison(record);
  assert.equal(phaseOf(store, 'yes'), 'publishing');
});

test('a clean review hands a story planned without before and after to publishing, and no step for the choice is ever recorded', t => {
  const store = fixture(t)();
  start(store, 'no');
  const record = writer(store, 'no');
  toGreen(record, false);
  throughReview(record);
  const result = record('handoff', { detail: 'Reviewed.' });
  const handoff = store.history('no').find(event => event.seq === result.seq);
  assert.deepEqual([handoff.type, handoff.phase, phaseOf(store, 'no')], ['handoff', 'publishing', 'publishing']);
  assert.equal(choiceOf(store, 'no'), false);
  assert.equal(store.history('no').filter(event => event.type === 'comparison-choice' || event.phase === 'comparison-choice' || event.phase === 'comparison').length, 0);
  assert.throws(() => record('comparison-choice', { run: true }), error => error.status === 409);
  assert.equal(phaseOf(store, 'no'), 'publishing');
});

test('a story approved before the choice moved to the plan still leaves review for the owner decision and continues from it', t => {
  const store = fixture(t)();
  for (const [id, run, next] of [['old-yes', true, 'comparison'], ['old-no', false, 'publishing']]) {
    start(store, id);
    const record = writer(store, id);
    toGreen(record, true);
    setChoice(store, id, undefined);
    throughReview(record);
    const result = record('handoff', { detail: 'Reviewed.' });
    assert.equal(store.history(id).find(event => event.seq === result.seq).phase, 'comparison-choice');
    assert.equal(phaseOf(store, id), 'comparison-choice');
    assert.equal(choiceOf(store, id), undefined);
    assert.equal(store.pending().filter(event => event.story === id).at(-1).type, 'handoff');
    record('comparison-choice', { run });
    assert.equal(phaseOf(store, id), next);
    assert.equal(choiceOf(store, id), run);
  }
});

test('a legacy story that has recorded its choice goes straight to the chosen step after a return to build and is not asked again', t => {
  const store = fixture(t)();
  for (const [id, run, next] of [['again-yes', true, 'comparison'], ['again-no', false, 'publishing']]) {
    start(store, id);
    const record = writer(store, id);
    toGreen(record, true);
    setChoice(store, id, undefined);
    throughReview(record);
    record('handoff', { detail: 'Reviewed.' });
    record('comparison-choice', { run });
    record('return-to-build', { detail: 'A finding.' });
    assert.equal(phaseOf(store, id), 'building');
    for (const [detail, command] of [['Green.', 'npm test'], ['Gates passed.', 'npm run lint'], ['No survivors.', 'npx stryker run']]) record('handoff', { detail, command });
    assert.equal(phaseOf(store, id), 'review');
    const result = record('handoff', { detail: 'Reviewed again.' });
    assert.equal(store.history(id).find(event => event.seq === result.seq).phase, next);
    assert.equal(phaseOf(store, id), next);
    assert.throws(() => record('comparison-choice', { run: !run }), error => error.status === 409);
    assert.equal(choiceOf(store, id), run);
  }
});

test('plan-feedback and replan clear the stored choice and the next plan sets it again', t => {
  const store = fixture(t)();
  for (const [id, sendBack] of [['feedback', record => record('plan-feedback', { note: 'Narrow it.' })], ['replan-testing', record => record('replan', { detail: 'A scope decision.' })]]) {
    start(store, id);
    const record = writer(store, id);
    record('plan', { detail: 'Plan.', comparison: true });
    if (id === 'replan-testing') record('approve');
    assert.equal(choiceOf(store, id), true);
    sendBack(record);
    assert.equal(phaseOf(store, id), 'planning');
    assert.equal(choiceOf(store, id), undefined, id + ' leaves no stale choice');
    assert.throws(() => record('plan', { detail: 'Plan again.' }), error => error.status === 400 && error.message === CHOICE_MESSAGE);
    record('plan', { detail: 'Plan again.', comparison: false });
    assert.equal(choiceOf(store, id), false);
  }
});

test('replan from every later phase clears the stored choice', t => {
  const store = fixture(t)();
  const stages = {
    testing: () => {},
    review: record => { record('handoff', { detail: 'Tests ready.' }); record('handoff', { detail: 'Red.', command: 'npm test' }); record('handoff', { detail: 'Green.', command: 'npm test' }); throughReview(record); },
    comparison: record => { record('handoff', { detail: 'Tests ready.' }); record('handoff', { detail: 'Red.', command: 'npm test' }); record('handoff', { detail: 'Green.', command: 'npm test' }); throughReview(record); record('handoff', { detail: 'Reviewed.' }); },
  };
  for (const [phase, climb] of Object.entries(stages)) {
    start(store, 'r-' + phase);
    const record = writer(store, 'r-' + phase);
    record('plan', { detail: 'Plan.', comparison: true });
    record('approve');
    climb(record);
    assert.equal(phaseOf(store, 'r-' + phase), phase);
    assert.equal(choiceOf(store, 'r-' + phase), true);
    record('replan', { detail: 'A scope decision.' });
    assert.equal(phaseOf(store, 'r-' + phase), 'planning');
    assert.equal(choiceOf(store, 'r-' + phase), undefined);
  }
});

test('every return to testing or build keeps the stored choice', t => {
  const store = fixture(t)();
  for (const value of [true, false]) {
    const kept = (id, climb) => {
      start(store, id);
      const record = writer(store, id);
      toGreen(record, value);
      climb(record);
      return record;
    };
    const reviewed = record => { throughReview(record); };
    const afterReview = record => { reviewed(record); record('handoff', { detail: 'Reviewed.' }); };
    const publishing = record => { afterReview(record); if (value) acceptComparison(record); };
    const ci = record => { publishing(record); record('pr-opened', { url: REVIEW_PR }); };
    const merge = record => { ci(record); record('pr-ready', { detail: 'Checks passed.' }); };
    const cases = [
      ['gates-build', record => {}, 'return-to-build'],
      ['review-build', reviewed, 'return-to-build'],
      ['after-review-build', afterReview, 'return-to-build'],
      ['publishing-build', publishing, 'return-to-build'],
      ['ci-build', ci, 'return-to-build'],
      ['merge-build', merge, 'return-to-build'],
    ];
    for (const [name, climb, back] of cases) {
      const id = name + '-' + value;
      const record = kept(id, climb);
      assert.equal(choiceOf(store, id), value, id);
      record(back, { detail: 'A finding.' });
      assert.equal(choiceOf(store, id), value, id + ' after ' + back);
    }
    const mutation = kept('mutation-' + value, record => { record('handoff', { detail: 'Gates passed.', command: 'npm run lint' }); });
    mutation('return-to-testing', { detail: 'Mutants survived.' });
    assert.equal(choiceOf(store, 'mutation-' + value), value);
    const gates = kept('gates-' + value, () => {});
    gates('return-to-testing', { detail: 'An invalid test.' });
    assert.equal(choiceOf(store, 'gates-' + value), value);
    const building = kept('building-' + value, record => { record('return-to-build', { detail: 'A finding.' }); });
    assert.equal(phaseOf(store, 'building-' + value), 'building');
    building('return-to-testing', { detail: 'A missing test.' });
    assert.equal(choiceOf(store, 'building-' + value), value);
  }
});

test('the stored choice survives publishing, the pull request, review of it, the merge and the retro', t => {
  const store = fixture(t)();
  for (const value of [true, false]) {
    const id = 'keep-' + value;
    start(store, id);
    const record = writer(store, id);
    toGreen(record, value);
    throughReview(record);
    record('handoff', { detail: 'Reviewed.' });
    if (value) acceptComparison(record);
    assert.equal(phaseOf(store, id), 'publishing');
    assert.equal(choiceOf(store, id), value);
    record('pr-opened', { url: REVIEW_PR });
    assert.equal(choiceOf(store, id), value);
    record('pr-review-start', { detail: 'One comment.' });
    assert.equal(choiceOf(store, id), value);
    record('return-to-build', { threads: BACK, detail: 'A larger change.' });
    assert.equal(choiceOf(store, id), value);
    record('handoff', { detail: 'Green.', command: 'npm test' });
    throughReview(record);
    const result = record('handoff', { detail: 'Reviewed again.' });
    assert.equal(store.history(id).find(event => event.seq === result.seq).phase, value ? 'comparison' : 'publishing', 'a return to build does not reopen the choice');
    const step = (type, input, phase) => {
      record(type, input);
      assert.equal(phaseOf(store, id), phase, id + ' after ' + type);
      assert.equal(choiceOf(store, id), value, id + ' after ' + type + ' to ' + phase);
    };
    if (value) {
      acceptComparison(record, 'recapture');
      assert.equal(phaseOf(store, id), 'publishing');
      assert.equal(choiceOf(store, id), value);
    }
    step('diagram-start', { detail: 'Show the flow.' }, 'diagram');
    step('handoff', { detail: 'Diagram done.' }, 'publishing');
    step('pr-opened', { url: REVIEW_PR }, 'ci');
    step('retro-start', { detail: 'Retro from ci.' }, 'retro');
    step('handoff', { detail: 'Lessons from ci.' }, 'ci');
    step('pr-ready', { detail: 'Checks passed.' }, 'merge');
    step('retro-start', { detail: 'Retro from merge.' }, 'retro');
    step('handoff', { detail: 'Lessons from merge.' }, 'merge');
    step('merged', { detail: 'Merged.' }, 'closed');

    for (const retroStarted of [false, true]) {
      const held = 'held-' + retroStarted + '-' + value;
      start(store, held);
      const write = writer(store, held);
      toGreen(write, value);
      throughReview(write);
      write('handoff', { detail: 'Reviewed.' });
      if (value) acceptComparison(write);
      write('pr-opened', { url: REVIEW_PR });
      if (retroStarted) write('retro-start', { detail: 'Retro before the merge.' });
      write('merged', { detail: 'Merged.' });
      assert.equal(phaseOf(store, held), 'retro');
      assert.equal(choiceOf(store, held), value, held + ' after merged');
      write('handoff', { detail: 'Lessons.' });
      assert.equal(phaseOf(store, held), 'closed');
      assert.equal(choiceOf(store, held), value, held + ' after the retro handoff');
    }
  }
});

test('record returns feedback and conflict for a pr-observed only when the stored event carries them', t => {
  const store = fixture(t)();
  const record = toCi(store, 'returned');
  record('pr-observed', mergeObserved('clean'));
  const feedback = record('pr-observed', mergeObserved('clean', { review: review(['PRRT_1:PRRC_1']) }));
  assert.equal(feedback.wake, true);
  assert.equal(feedback.feedback, true);
  assert.equal('conflict' in feedback, false);
  assert.equal(pendingOf(store, 'returned', feedback).feedback, true);
  const conflict = record('pr-observed', mergeObserved('conflicting', { review: review(['PRRT_1:PRRC_1']) }));
  assert.equal(conflict.wake, true);
  assert.equal(conflict.conflict, true);
  assert.equal('feedback' in conflict, false);
  assert.equal(pendingOf(store, 'returned', conflict).conflict, true);
  const failed = record('pr-observed', observedStatus('failed', { merge: 'conflicting', review: review(['PRRT_1:PRRC_1']) }));
  assert.equal(failed.wake, true);
  assert.equal('feedback' in failed, false);
  assert.equal('conflict' in failed, false);
});

test('record returns both flags when one pr-observed stores both', t => {
  const store = fixture(t)();
  const record = toCi(store, 'both-flags');
  record('pr-observed', mergeObserved('clean'));
  const both = record('pr-observed', mergeObserved('conflicting', { review: review(['PRRT_1:PRRC_1']) }));
  assert.equal(both.feedback, true);
  assert.equal(both.conflict, true);
});

test('record returns no feedback or conflict key for a quiet or unchanged pr-observed', t => {
  const store = fixture(t)();
  const record = toCi(store, 'no-flags');
  const quiet = record('pr-observed', mergeObserved('clean'));
  assert.equal('feedback' in quiet, false);
  assert.equal('conflict' in quiet, false);
  const again = record('pr-observed', mergeObserved('clean'));
  assert.deepEqual(again, { unchanged: true });
});

test('a released worker killed by a signal wakes Jarvis without inventing an exit code', t => {
  const store = fixture(t)();
  start(store, 'signalled');
  const { record, released } = releasedMidTurn(store, 'signalled');
  assert.throws(() => endOf(record, released, { signal: 'SIGTERM' }), /Invalid termination signal/);
  const result = endOf(record, released, { signal: 'SIGTERM', code: null, outcome: 'failed' });
  assert.equal(store.pending().find(item => item.seq === result.seq).worker.lastTurn.signal, 'SIGTERM');
});

function limited(t, reviewRoundLimit) {
  const directory = mkdtempSync(join(tmpdir(), 'jarvis-limit-'));
  const store = openStore(join(directory, 'stories.db'), { reviewRoundLimit });
  t.after(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return store;
}

const limitStory = store => store.snapshot().find(item => item.id === 'capped');
const rounds = store => limitStory(store).reviewRounds;
const limitQuestion = id => ({ question: id, prompt: 'Findings remain. Go on?', options: ['Fix them', 'Accept them'], recommended: 0 });

const overLimit = (count, limit) => error => {
  assert.equal(error.status, 409);
  assert.equal(error.message, 'Returns from review: ' + count + '. The review round limit is ' + limit +
    '. While still assigned, ask the owner a question with reviewLimit: true that lists the findings. One answer allows one more return.');
  return true;
};

function limitToReview(store, record) {
  const done = { detail: 'Done.', command: 'node --test' };
  while (limitStory(store).phase !== 'review') {
    const { phase } = limitStory(store);
    if (phase === 'planning') record('plan', { comparison: false, detail: 'Plan.' });
    else if (phase === 'approval') record('approve');
    else {
      assert.ok(['testing', 'red', 'building', 'gates', 'mutation'].includes(phase), 'no way to review from ' + phase);
      record('handoff', done);
    }
  }
}

function atReview(t, returns = 0, reviewRoundLimit = () => 3) {
  const store = limited(t, reviewRoundLimit);
  start(store, 'capped');
  const record = writer(store, 'capped');
  const api = {
    store,
    record,
    review: () => limitToReview(store, record),
    sendBack: () => record('return-to-build', { detail: 'A finding.' }),
    ask: (id, extra = { reviewLimit: true }) => record('question', { ...limitQuestion(id), ...extra }),
    answer: (id, answer = 0) => record('answer', { question: id, answer }),
    allow(id) {
      api.ask(id);
      api.answer(id);
    },
    refused(count, limit) {
      const before = [limitStory(store), store.history('capped')];
      assert.throws(api.sendBack, overLimit(count, limit));
      assert.deepEqual([limitStory(store), store.history('capped')], before);
    },
  };
  api.review();
  for (let round = 0; round < returns; round += 1) {
    api.sendBack();
    api.review();
  }
  return api;
}

test('at a limit of 3, three returns from review are counted and the fourth is refused, leaving the story as it was', t => {
  const story = atReview(t);
  for (const count of [1, 2, 3]) {
    story.review();
    story.sendBack();
    assert.equal(rounds(story.store), count);
  }
  story.review();
  story.refused(3, 3);
});

test('one answer to a round-limit question allows one more return, and the next needs another answer', t => {
  const story = atReview(t, 3);
  story.ask('limit-1');
  assert.equal(limitStory(story.store).questions[0].reviewLimit, true);
  story.answer('limit-1', 1);
  assert.equal(limitStory(story.store).reviewLimitAnswer, 'limit-1');
  story.sendBack();
  assert.equal(rounds(story.store), 4);
  assert.equal(limitStory(story.store).reviewLimitAnswer, undefined);
  story.review();
  story.refused(4, 3);
  story.allow('limit-2');
  story.sendBack();
  assert.equal(rounds(story.store), 5);
});

const notAllowing = {
  'an answer to an unmarked question': story => {
    story.ask('other', {});
    story.answer('other');
  },
  'an open round-limit question': story => story.ask('open'),
  'a withdrawn round-limit question': story => {
    story.ask('gone');
    story.record('withdraw-question', { question: 'gone', detail: 'Superseded.' });
  },
};

for (const [name, arrange] of Object.entries(notAllowing)) {
  test(name + ' does not allow a return past the limit', t => {
    const story = atReview(t, 1, () => 1);
    arrange(story);
    story.refused(1, 1);
  });
}

test('a round-limit answer given before the last return from review does not allow another', t => {
  const story = atReview(t, 0, () => 2);
  story.allow('early');
  story.sendBack();
  story.review();
  story.sendBack();
  story.review();
  story.refused(2, 2);
});

test('a round-limit question asked before the last return and answered after it does not allow another', t => {
  const story = atReview(t, 0, () => 1);
  story.ask('late');
  story.sendBack();
  assert.notEqual(limitStory(story.store).questions[0].reviewLimit, true);
  story.answer('late');
  story.review();
  story.refused(1, 1);
});

const laterPhases = {
  building: () => {},
  testing: story => story.record('return-to-testing', { detail: 'Invalid test.' }),
  gates: story => story.record('handoff', { detail: 'Green.', command: 'node --test' }),
  mutation: story => {
    story.record('handoff', { detail: 'Green.', command: 'node --test' });
    story.record('handoff', { detail: 'Gates passed.', command: 'node --test' });
  },
};

for (const [phase, arrange] of Object.entries(laterPhases)) {
  test('a round-limit question answered in ' + phase + ' after the last return allows the next return from review', t => {
    const story = atReview(t, 0, () => 1);
    story.sendBack();
    arrange(story);
    assert.equal(limitStory(story.store).phase, phase);
    story.allow('limit');
    story.review();
    story.sendBack();
    assert.equal(rounds(story.store), 2);
  });
}

test('a round-limit answer given before a replan still allows the next return', t => {
  const story = atReview(t, 1, () => 1);
  story.allow('limit');
  story.record('replan', { detail: 'Scope reopened.' });
  story.review();
  story.sendBack();
  assert.equal(rounds(story.store), 2);
});

test('a handoff from review uses up an unused round-limit answer', t => {
  const story = atReview(t, 1, () => 1);
  story.allow('unused');
  story.record('handoff', { detail: 'Accepted.' });
  story.record('return-to-build', { detail: 'A check failed.' });
  story.review();
  story.refused(1, 1);
});

test('a round-limit question still open at the review handoff stays answerable and allows nothing', t => {
  const story = atReview(t, 1, () => 1);
  story.ask('open');
  story.record('handoff', { detail: 'Accepted.' });
  assert.notEqual(limitStory(story.store).questions[0].reviewLimit, true);
  story.answer('open');
  assert.equal(limitStory(story.store).questions[0].answer, 'Fix them');
  story.record('return-to-build', { detail: 'A check failed.' });
  story.review();
  story.refused(1, 1);
});

const roundEnds = {
  'return from review': story => story.sendBack(),
  'review handoff': story => story.record('handoff', { detail: 'Accepted.' }),
};

for (const [name, end] of Object.entries(roundEnds)) {
  test('a ' + name + ' takes the round-limit mark off open questions only', t => {
    const story = atReview(t, 0, () => 3);
    story.ask('answered');
    story.answer('answered');
    story.ask('withdrawn');
    story.record('withdraw-question', { question: 'withdrawn', detail: 'Superseded.' });
    story.ask('open');
    end(story);
    assert.deepEqual(limitStory(story.store).questions.map(question => [question.id, question.reviewLimit]),
      [['answered', true], ['withdrawn', true], ['open', undefined]]);
  });
}

test('the review round count carries on after a replan and after a return from PR review', t => {
  const story = atReview(t, 1);
  story.record('replan', { detail: 'Scope reopened.' });
  story.review();
  assert.equal(rounds(story.store), 1);
  story.record('handoff', { detail: 'Clean.' });
  story.record('pr-opened', { url: REVIEW_PR });
  story.record('pr-review-start', { detail: 'One comment.' });
  story.record('return-to-build', { threads: BACK, detail: 'Fix the comment.' });
  story.review();
  assert.equal(rounds(story.store), 1);
  story.sendBack();
  assert.equal(rounds(story.store), 2);
});

function toCiFromReview(story) {
  story.record('handoff', { detail: 'Clean.' });
  story.record('pr-opened', { url: REVIEW_PR });
}

const uncounted = {
  gates: story => {
    story.record('handoff', { detail: 'Clean.' });
    story.record('return-to-build', { detail: 'A check failed.' });
    story.record('handoff', { detail: 'Green.', command: 'node --test' });
  },
  comparison: story => {
    story.record('replan', { detail: 'Capture it.' });
    story.record('plan', { comparison: true, detail: 'Plan.' });
    story.review();
    story.record('handoff', { detail: 'Clean.' });
  },
  publishing: story => story.record('handoff', { detail: 'Clean.' }),
  ci: toCiFromReview,
  merge: story => {
    toCiFromReview(story);
    story.record('pr-ready', { detail: 'Ready.' });
  },
  'pr-review': story => {
    toCiFromReview(story);
    story.record('pr-review-start', { detail: 'One comment.' });
  },
};

for (const [phase, arrange] of Object.entries(uncounted)) {
  test('a return from ' + phase + ' is accepted at the limit and counts no round', t => {
    const story = atReview(t, 1, () => 1);
    arrange(story);
    assert.equal(limitStory(story.store).phase, phase);
    story.record('return-to-build', { ...(phase === 'pr-review' ? { threads: BACK } : {}), detail: 'Not a review finding.' });
    assert.equal(limitStory(story.store).phase, 'building');
    assert.equal(rounds(story.store), 1);
  });

  test('a return from ' + phase + ' uses up no round-limit answer', t => {
    const story = atReview(t, 1, () => 1);
    arrange(story);
    story.allow('kept');
    story.record('return-to-build', { ...(phase === 'pr-review' ? { threads: BACK } : {}), detail: 'Not a review finding.' });
    story.review();
    story.sendBack();
    assert.equal(rounds(story.store), 2);
  });
}

test('a return refused because a worker is still assigned does not use up the answer', t => {
  const story = atReview(t, 1, () => 1);
  story.record('assign-worker', { session: 'reviewer' });
  const assignment = limitStory(story.store).worker.id;
  story.allow('limit');
  assert.throws(story.sendBack, /A worker is still assigned/);
  story.record('release-worker', { assignment, detail: 'Verdict given.' });
  story.sendBack();
  assert.equal(rounds(story.store), 2);
});

test('a reviewer still assigned at the limit is told about the limit, not asked to release', t => {
  const story = atReview(t, 1, () => 1);
  story.record('assign-worker', { session: 'reviewer' });
  story.refused(1, 1);
});

test('the limit is read at each return from review, and only there', t => {
  let reads = 0;
  let limit = 3;
  const story = atReview(t, 1, () => { reads += 1; return limit; });
  assert.equal(reads, 1);
  limit = 1;
  story.refused(1, 1);
  assert.equal(reads, 2);
  story.record('handoff', { detail: 'Accepted.' });
  story.record('return-to-build', { detail: 'A check failed.' });
  assert.equal(reads, 2);
});

test('a limit that cannot be read refuses a return from review with the reason, and other events still record', t => {
  const story = atReview(t, 0, () => { throw new Error('The profile is broken.'); });
  const before = [limitStory(story.store), story.store.history('capped')];
  assert.throws(story.sendBack, { status: 409, message: /The profile is broken\./ });
  assert.deepEqual([limitStory(story.store), story.store.history('capped')], before);
  story.record('activity', { detail: 'Still reviewing.' });
  story.record('handoff', { detail: 'Clean.' });
  assert.equal(limitStory(story.store).phase, 'publishing');
});

test('a store opened without a limit counts returns from review and refuses none', t => {
  const store = fixture(t)();
  start(store, 'capped');
  const record = writer(store, 'capped');
  for (let round = 0; round < 7; round += 1) {
    limitToReview(store, record);
    record('return-to-build', { detail: 'A finding.' });
  }
  assert.equal(rounds(store), 7);
});

test('reviewLimit takes only true', t => {
  const store = limited(t, () => 3);
  start(store, 'capped');
  const record = writer(store, 'capped');
  for (const reviewLimit of [false, 'true', 1, null, 0]) {
    assert.throws(() => record('question', { ...limitQuestion('limit'), reviewLimit }), error => {
      assert.equal(error.status, 400);
      assert.equal(error.message, 'reviewLimit can only be true.');
      return true;
    }, String(reviewLimit));
  }
  assert.deepEqual(limitStory(store).questions, []);
});

test('a question without a prompt is refused by name', t => {
  const store = limited(t, () => 3);
  start(store, 'capped');
  const record = writer(store, 'capped');
  for (const prompt of [undefined, '']) {
    assert.throws(() => record('question', { ...limitQuestion('blank'), prompt }),
      { status: 400, message: 'prompt is required and must fit within 4000 characters.' });
  }
  assert.deepEqual(limitStory(store).questions, []);
});

test('a question without reviewLimit is recorded as before and its answer is not kept for the limit', t => {
  const store = limited(t, () => 3);
  start(store, 'capped');
  const record = writer(store, 'capped');
  record('question', limitQuestion('plain'));
  assert.deepEqual(limitStory(store).questions, [{ id: 'plain', prompt: 'Findings remain. Go on?', options: ['Fix them', 'Accept them'], recommended: 0 }]);
  record('answer', { question: 'plain', answer: 0 });
  assert.equal(limitStory(store).reviewLimitAnswer, undefined);
});

test('a gates handoff with failed tests is refused, one with none moves on, and return-to-build takes the story back', t => {
  const store = fixture(t)();
  for (const id of ['red-gate', 'green-gate']) {
    start(store, id);
    const record = writer(store, id);
    record('plan', { comparison: false, detail: 'Plan.' });
    record('approve');
    for (const detail of ['Tests.', 'Red.', 'Green.']) record('handoff', { detail, command: 'node --test' });
  }
  const phase = id => store.snapshot().find(story => story.id === id).phase;
  const gates = (id, failed) => writer(store, id)('handoff', { detail: 'Gates.', command: 'node --test', counts: { passed: 4, failed } });
  assert.throws(() => gates('red-gate', 2), /2 failed on the quick gate/);
  assert.equal(phase('red-gate'), 'gates');
  gates('green-gate', 0);
  assert.equal(phase('green-gate'), 'mutation');
  writer(store, 'red-gate')('return-to-build', { detail: 'Two tests fail.' });
  assert.equal(phase('red-gate'), 'building');
});

const conflictHeadOf = (store, id) => store.handover(id).story.conflictHead;

test('conflictHead is the head last seen conflicting: kept while unknown and across phases, removed when that head reads clean or behind', t => {
  const store = fixture(t)();
  for (const merge of ['clean', 'behind']) {
    const id = 'head-' + merge;
    const record = toCi(store, id);
    record('pr-observed', mergeObserved('clean'));
    assert.equal(conflictHeadOf(store, id), undefined);
    record('pr-observed', mergeObserved('conflicting'));
    assert.equal(conflictHeadOf(store, id), REVIEW_HEAD);
    record('pr-observed', mergeObserved(undefined));
    assert.equal(conflictHeadOf(store, id), REVIEW_HEAD, 'an unknown answer keeps it');
    record('return-to-build', { detail: RESOLVE });
    assert.equal(conflictHeadOf(store, id), REVIEW_HEAD, 'the return keeps it');
    rebuildAndReopen(record);
    assert.equal(conflictHeadOf(store, id), REVIEW_HEAD, 'republishing keeps it');
    record('pr-observed', mergeObserved(merge));
    assert.equal(conflictHeadOf(store, id), undefined, merge);
  }
});

test('a conflict seen in merge sets conflictHead, and a Rebase and merge conflict alone sets neither it nor conflict', t => {
  const store = fixture(t)();
  const merging = toCi(store, 'head-merge');
  merging('pr-observed', mergeObserved('clean'));
  merging('pr-ready', { head: REVIEW_HEAD, detail: 'Passed.' });
  merging('pr-observed', mergeObserved('conflicting'));
  assert.equal(conflictHeadOf(store, 'head-merge'), REVIEW_HEAD);
  for (const phase of ['ci', 'pr-review', 'publishing']) {
    const id = 'rebase-only-' + phase;
    const record = toCi(store, id);
    record('pr-observed', mergeObserved('clean'));
    if (phase === 'pr-review') record('pr-review-start', { detail: 'One new thread.' });
    if (phase === 'publishing') republishable(record);
    const seen = record('pr-observed', mergeObserved('clean', { rebase: 'conflicting', safe: 'squash' }));
    assert.equal(seen.conflict, undefined, phase);
    assert.equal(conflictHeadOf(store, id), undefined, phase);
  }
});

function republishable(record) {
  record('return-to-build', { detail: 'A larger change.' });
  record('handoff', { detail: 'Built.', command: 'npm test' });
  record('handoff', { detail: 'Gates passed.', command: 'node --test' });
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  record('handoff', { detail: 'Reviewed.' });
}

test('in publishing a conflicting head wakes with conflict: true and stores nothing else from the observation', t => {
  const store = fixture(t)();
  const record = toCi(store, 'publishing-conflict');
  record('pr-observed', observed(['PRRT_1:PRRC_1']));
  republishable(record);
  const before = store.handover('publishing-conflict').story;
  assert.equal(before.phase, 'publishing');
  const seen = record('pr-observed', mergeObserved('conflicting', { review: review(['PRRT_1:PRRC_1', 'IC_2']) }));
  assert.equal(seen.wake, true);
  assert.equal(seen.conflict, true);
  assert.equal(seen.feedback, undefined);
  assert.equal(pendingOf(store, 'publishing-conflict', seen).conflict, true);
  const story = store.handover('publishing-conflict').story;
  assert.equal(story.conflictHead, REVIEW_HEAD);
  assert.deepEqual(story.prObservation, before.prObservation);
  assert.deepEqual(story.prSeen, before.prSeen);
  assert.equal(story.phase, 'publishing');
});

test('in publishing an observation that does not conflict records nothing and wakes nobody', t => {
  const store = fixture(t)();
  const record = toCi(store, 'publishing-quiet');
  republishable(record);
  for (const merge of ['clean', 'behind', undefined]) {
    assert.ok(record('pr-observed', mergeObserved(merge, { review: review(['IC_1']) })).unchanged, String(merge));
  }
  record('pr-opened', { url: REVIEW_PR });
  const after = record('pr-observed', mergeObserved('clean', { review: review(['IC_1']) }));
  assert.equal(pendingOf(store, 'publishing-quiet', after).feedback, true, 'feedback still arrives in ci');
});

test('in publishing a head already known to conflict does not count again, and a new conflicting head does', t => {
  const store = fixture(t)();
  for (const unknownFirst of [false, true]) {
    const id = 'republish-' + unknownFirst;
    const record = toCi(store, id);
    record('pr-observed', mergeObserved('conflicting'));
    record('return-to-build', { detail: RESOLVE });
    record('handoff', { detail: 'Resolved.', command: 'npm test' });
    record('handoff', { detail: 'Gates passed.', command: 'node --test' });
    record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
    record('handoff', { detail: 'Reviewed.' });
    const old = record('pr-observed', mergeObserved('conflicting'));
    assert.ok(old.unchanged, 'the old pushed head does not count again');
    if (unknownFirst) record('pr-observed', onHead(mergeObserved(undefined), OTHER_HEAD));
    const next = record('pr-observed', onHead(mergeObserved('conflicting'), OTHER_HEAD));
    assert.equal(next.conflict, true);
    assert.equal(next.wake, true);
    assert.equal(conflictHeadOf(store, id), OTHER_HEAD);
  }
});

test('in publishing the known head reading clean clears conflictHead without waking, and conflicting again counts', t => {
  const store = fixture(t)();
  const record = toCi(store, 'publishing-clears');
  republishable(record);
  record('pr-observed', mergeObserved('conflicting'));
  const cleared = record('pr-observed', mergeObserved('clean'));
  assert.ok(cleared.seq, 'the clearing is recorded');
  assert.equal(cleared.wake, false);
  assert.equal(conflictHeadOf(store, 'publishing-clears'), undefined);
  assert.equal(record('pr-observed', mergeObserved('conflicting')).conflict, true);
});

function secondRound(store, id) {
  const record = toCi(store, id);
  record('pr-observed', mergeObserved('clean', { review: review(['IC_A']) }));
  record('pr-review-start', { detail: 'One comment.' });
  record('handoff', { detail: 'Answered.', seen: ['IC_A'] });
  record('pr-observed', mergeObserved('clean', { review: review(['IC_A', 'IC_B']) }));
  record('pr-review-start', { detail: 'One more comment.' });
  return record;
}

const reportedAfterRepublish = (store, id, record) => {
  const after = record('pr-observed', mergeObserved('clean', { review: review(['IC_A', 'IC_B']) }));
  return pendingOf(store, id, after);
};

test('a conflict return from pr-review reports the items that opened that round again, not ones settled earlier', t => {
  const store = fixture(t)();
  for (const cleared of [false, true]) {
    const id = 'reask-' + cleared;
    const record = secondRound(store, id);
    record('pr-observed', mergeObserved('conflicting', { review: review(['IC_A', 'IC_B']) }));
    if (cleared) record('pr-observed', mergeObserved('clean', { review: review(['IC_A', 'IC_B']) }));
    record('return-to-build', { by: 'jarvis', detail: RESOLVE });
    assert.deepEqual(store.handover(id).story.prSeen, ['IC_A'], id);
    rebuildAndReopen(record);
    const event = reportedAfterRepublish(store, id, record);
    assert.equal(event?.feedback, true, id);
    assert.match(event.detail, /New feedback · 1 item\b/, id);
  }
});

test('a replan from pr-review after a conflict also reports that round again', t => {
  const store = fixture(t)();
  const record = secondRound(store, 'reask-replan');
  record('pr-observed', mergeObserved('conflicting', { review: review(['IC_A', 'IC_B']) }));
  record('replan', { detail: 'Scope decision.' });
  rebuildAndReopen(record, true);
  const event = reportedAfterRepublish(store, 'reask-replan', record);
  assert.equal(event?.feedback, true);
  assert.match(event.detail, /New feedback · 1 item\b/);
});

test('a handoff from pr-review keeps the round seen after a conflict, and a return without a conflict does too', t => {
  const store = fixture(t)();
  const handed = secondRound(store, 'kept-handoff');
  handed('pr-observed', mergeObserved('conflicting', { review: review(['IC_A', 'IC_B']) }));
  handed('handoff', { detail: 'Answered.' });
  const afterHandoff = handed('pr-observed', mergeObserved('clean', { review: review(['IC_A', 'IC_B']) }));
  assert.equal(pendingOf(store, 'kept-handoff', afterHandoff)?.feedback, undefined);
  const returned = secondRound(store, 'kept-return');
  returned('return-to-build', { threads: BACK, detail: 'A larger change.' });
  rebuildAndReopen(returned);
  assert.equal(reportedAfterRepublish(store, 'kept-return', returned)?.feedback, undefined);
});

test('a clean or behind reading of another head keeps conflictHead, and so does an unknown reading recorded for another change', t => {
  const store = fixture(t)();
  for (const merge of ['clean', 'behind']) {
    const id = 'other-head-' + merge;
    const record = toCi(store, id);
    record('pr-observed', mergeObserved('conflicting'));
    assert.ok(record('pr-observed', onHead(mergeObserved(merge), OTHER_HEAD)).seq);
    assert.equal(conflictHeadOf(store, id), REVIEW_HEAD, merge);
  }
  const record = toCi(store, 'unknown-recorded');
  record('pr-observed', mergeObserved('conflicting'));
  assert.ok(record('pr-observed', mergeObserved(undefined, { review: review(['IC_1']) })).seq);
  assert.equal(conflictHeadOf(store, 'unknown-recorded'), REVIEW_HEAD);
});

test('in publishing a clean or behind newer head is recorded without waking, and the old head still does not count again', t => {
  const store = fixture(t)();
  for (const merge of ['clean', 'behind']) {
    const id = 'publishing-newer-' + merge;
    const record = toCi(store, id);
    record('pr-observed', mergeObserved('conflicting'));
    republishable(record);
    assert.ok(record('pr-observed', onHead(mergeObserved(undefined), OTHER_HEAD)).unchanged, 'an unknown answer records nothing');
    const before = store.handover(id).story;
    const newer = record('pr-observed', onHead(mergeObserved(merge), OTHER_HEAD));
    assert.ok(newer.seq && !newer.unchanged, merge + ' on a newer head is recorded');
    assert.equal(newer.wake, false, merge);
    assert.equal(newer.conflict, undefined, merge);
    assert.equal(conflictHeadOf(store, id), REVIEW_HEAD, merge);
    assert.deepEqual(store.handover(id).story.prObservation, before.prObservation, merge);
    for (const again of ['clean', 'behind']) {
      assert.ok(record('pr-observed', onHead(mergeObserved(again), OTHER_HEAD)).unchanged, again + ' after ' + merge + ' records nothing more');
    }
    assert.ok(record('pr-observed', mergeObserved('conflicting')).unchanged, 'the old head does not count again after ' + merge);
    assert.equal(record('pr-observed', onHead(mergeObserved('conflicting'), OTHER_HEAD)).conflict, true, merge);
  }
});

test('a publishing observation without a head or with an unknown merge answer is refused', t => {
  const store = fixture(t)();
  const record = toCi(store, 'publishing-refused');
  republishable(record);
  const refused = message => error => error.status === 400 && error.message === message;
  assert.throws(() => record('pr-observed', { url: REVIEW_PR }), refused('Supply the observed PR head.'));
  assert.throws(() => record('pr-observed', mergeObserved('sideways')), refused('Supply a valid merge answer.'));
  assert.equal(conflictHeadOf(store, 'publishing-refused'), undefined);
});

test('a publishing conflict and its clearing record the head, status and merge answer, and say which happened', t => {
  const store = fixture(t)();
  const record = toCi(store, 'publishing-history');
  republishable(record);
  for (const [merge, said] of [['conflicting', 'Merge conflict with main'], ['clean', 'Merge conflict cleared']]) {
    const { seq } = record('pr-observed', mergeObserved(merge));
    const event = store.history('publishing-history').find(item => item.seq === seq);
    assert.equal(event.detail, 'Hawkeye · ' + REVIEW_HEAD.slice(0, 12) + ' · ' + said);
    assert.deepEqual(event.observation, { head: REVIEW_HEAD, status: 'passed', merge });
  }
});

test('a merged or closed observation in publishing is stored and wakes Jarvis as in other phases', t => {
  const store = fixture(t)();
  for (const status of ['merged', 'closed']) {
    const id = 'publishing-' + status;
    const record = toCi(store, id);
    republishable(record);
    const seen = record('pr-observed', observedStatus(status));
    assert.equal(seen.wake, true, status);
    const story = store.handover(id).story;
    assert.equal(story.prObservation?.status, status);
    assert.equal(story.phase, 'publishing', status);
  }
});

test('a replan from ci after a conflict round that was handed off keeps that round seen', t => {
  const store = fixture(t)();
  const record = secondRound(store, 'handed-replan');
  record('pr-observed', mergeObserved('conflicting', { review: review(['IC_A', 'IC_B']) }));
  record('handoff', { detail: 'Answered.' });
  record('replan', { detail: 'Scope decision.' });
  assert.deepEqual(store.handover('handed-replan').story.prSeen, ['IC_A', 'IC_B']);
});

test('a return from a pr-review that saw no conflict keeps the round seen', t => {
  const store = fixture(t)();
  const record = secondRound(store, 'unconflicted');
  assert.ok(record('pr-observed', mergeObserved('behind', { review: review(['IC_A', 'IC_B']) })).seq);
  record('return-to-build', { threads: BACK, detail: 'A larger change.' });
  assert.deepEqual(store.handover('unconflicted').story.prSeen, ['IC_A', 'IC_B']);
});

test('a conflict return from a round that never saw an item leaves nothing seen', t => {
  const store = fixture(t)();
  const record = toCi(store, 'nothing-seen');
  record('pr-review-start', { detail: 'Asked in chat.' });
  record('pr-observed', mergeObserved('conflicting'));
  record('return-to-build', { by: 'jarvis', detail: RESOLVE });
  assert.deepEqual(store.handover('nothing-seen').story.prSeen, []);
});

test('a conflict return from a pr-review started before rounds kept their keys leaves its items seen', t => {
  const store = fixture(t)();
  const record = secondRound(store, 'legacy-round');
  record('pr-observed', mergeObserved('conflicting', { review: review(['IC_A', 'IC_B']) }));
  const db = new DatabaseSync(store.dbPath);
  try {
    db.prepare("UPDATE stories SET state = json_remove(state, '$.prReview.keys') WHERE id = ?").run('legacy-round');
  } finally {
    db.close();
  }
  assert.doesNotThrow(() => record('return-to-build', { by: 'jarvis', detail: RESOLVE }));
  assert.deepEqual(store.handover('legacy-round').story.prSeen, ['IC_A', 'IC_B']);
});

test('items reported in ci before a return to build or a replan are not part of a later review round', t => {
  const store = fixture(t)();
  for (const [type, replanned] of [['return-to-build', false], ['replan', true]]) {
    const id = 'stint-' + type;
    const record = toCi(store, id);
    record('pr-observed', mergeObserved('clean', { review: review(['IC_A']) }));
    record(type, { detail: 'A larger change.' });
    rebuildAndReopen(record, replanned);
    record('pr-observed', mergeObserved('clean', { review: review(['IC_A', 'IC_B']) }));
    record('pr-review-start', { detail: 'One more comment.' });
    record('pr-observed', mergeObserved('conflicting', { review: review(['IC_A', 'IC_B']) }));
    record('return-to-build', { by: 'jarvis', detail: RESOLVE });
    assert.deepEqual(store.handover(id).story.prSeen, ['IC_A'], id);
    rebuildAndReopen(record);
    assert.match(reportedAfterRepublish(store, id, record)?.detail, /New feedback · 1 item\b/, id);
  }
});

const conflictedReview = (store, id) => {
  const record = toSendBack(store, id);
  record('pr-observed', mergeObserved('conflicting', { review: review(['PRRT_1:PRRC_1']) }));
  return record;
};

test('after a conflict, the PR review worker still has to send threads with its return to build', t => {
  const store = fixture(t)();
  const record = conflictedReview(store, 'worker-return');
  record('assign-worker', { session: 'reviewer' });
  const assignment = store.handover('worker-return').story.worker.id;
  assert.throws(() => record('return-to-build', { assignment, detail: RESOLVE }), error => error.status === 409 &&
    error.message === 'A return-to-build from pr-review takes threads, one entry for each thread the pass read.');
  assert.equal(store.handover('worker-return').story.phase, 'pr-review');
});

test("Jarvis's return to build after a conflict in PR review needs no threads", t => {
  const store = fixture(t)();
  const record = conflictedReview(store, 'jarvis-bare');
  record('return-to-build', { by: 'jarvis', detail: RESOLVE });
  assert.equal(store.handover('jarvis-bare').story.phase, 'building');
  assert.deepEqual(owedOf(store, 'jarvis-bare'), []);
});

test("a to-build thread on Jarvis's conflict return owes its reply", t => {
  const store = fixture(t)();
  const record = conflictedReview(store, 'jarvis-owes');
  record('return-to-build', { by: 'jarvis', detail: RESOLVE, threads: [sentBack('PRRT_1')] });
  assert.deepEqual(owedOf(store, 'jarvis-owes'), ['PRRT_1']);
});

test('a conflict observed outside pr-review opens no review record', t => {
  const store = fixture(t)();
  const record = toCi(store, 'ci-conflict');
  record('pr-observed', mergeObserved('conflicting'));
  assert.equal(store.handover('ci-conflict').story.prReview, undefined);
});

test('a review round holds exactly the new items that opened it, at most the last 1000', t => {
  const store = fixture(t)();
  const keysAfter = (id, ...rounds) => {
    const record = toCi(store, id);
    for (const keys of rounds) record('pr-observed', mergeObserved('clean', { review: review(keys) }));
    record('pr-review-start', { detail: 'Review.' });
    return store.handover(id).story.prReview.keys;
  };
  assert.deepEqual(keysAfter('no-keys', []), []);
  assert.deepEqual(keysAfter('some-keys', ['IC_1'], ['IC_1', 'IC_2']), ['IC_1', 'IC_2']);
  const batch = from => Array.from({ length: 600 }, (_, index) => 'IC_' + (from + index));
  assert.deepEqual(keysAfter('many-keys', batch(0), batch(600)), [...batch(0), ...batch(600)].slice(-1000));
});

test('a conflicting lesson PR sets no conflictHead on the story', t => {
  const store = fixture(t)();
  const record = toLessons(store, 'lesson-conflict');
  const seen = record('pr-observed', { url: 'https://github.com/example/repo/pull/10',
    observation: { head: 'a'.repeat(40), status: 'running', failedCount: 0, failures: [], merge: 'conflicting' } });
  assert.equal(seen.conflict, true);
  assert.equal(conflictHeadOf(store, 'lesson-conflict'), undefined);
});

const sentBack = (thread, path = 'src/export.mjs', line = 7, extra = {}) => ({ author: 'reviewer-a', path, line, comment: 'Rename this helper.', outcome: 'to-build', thread, ...extra });
const owedOf = (store, id) => (store.handover(id).story.prOwed ?? []).map(item => item.thread);
const SENT_AT = '2026-01-01T12:00:00.000Z';
const passedReview = extra => observedStatus('passed', { review: review([], extra) });
const readyNow = record => record('pr-ready', { head: REVIEW_HEAD, detail: 'Checks passed.' });
const refusedNaming = (...names) => error => error.status === 409 && names.every(name => error.message.includes(name));
const badInput = error => error.status === 400;
const threadRefusal = error => error.status === 400 && !error.message.includes('Send threads as a list of 1 to 50') &&
  [/\bthread\b/, /PRRT_/, /number[^.]*Azure DevOps|Azure DevOps[^.]*number/].every(part => part.test(error.message));

function toSendBack(store, id) {
  const record = toCi(store, id);
  record('pr-observed', observed(['PRRT_1:PRRC_1']));
  record('pr-review-start', { detail: 'Review threads.' });
  return record;
}

function rebuiltWith(store, id, threads) {
  const record = toSendBack(store, id);
  record('return-to-build', { detail: 'Fix them.', threads });
  backInCi(record);
  return record;
}

test('REPLY-33: a return from PR review records each sent-back thread as owing a reply', t => {
  const store = fixture(t)();
  const record = toSendBack(store, 'owes');
  record('return-to-build', { detail: 'Fix them.', threads: [sentBack('PRRT_a'), sentBack('PRRT_b', 'docs/guide.md', 3, { author: 'reviewer-b' }),
    { author: 'reviewer-c', comment: 'A conversation comment.', outcome: 'to-build' },
    { author: 'reviewer-d', path: 'src/x.mjs', line: 1, comment: 'Why?', outcome: 'replied' }] });
  assert.deepEqual(store.handover('owes').story.prOwed, [
    { thread: 'PRRT_a', author: 'reviewer-a', path: 'src/export.mjs', line: 7, since: SENT_AT },
    { thread: 'PRRT_b', author: 'reviewer-b', path: 'docs/guide.md', line: 3, since: SENT_AT },
  ]);
});

test('REPLY-33: a return from PR review without threads is refused', t => {
  const store = fixture(t)();
  const record = toSendBack(store, 'bare');
  assert.throws(() => record('return-to-build', { detail: 'Fix them.' }), error => [400, 409].includes(error.status) && /threads/.test(error.message));
  assert.equal(store.handover('bare').story.phase, 'pr-review');
});

test('REPLY-33: a to-build thread on a file needs its id, and only a to-build thread takes one', t => {
  const store = fixture(t)();
  const record = toSendBack(store, 'needs-id');
  const { thread, ...unnamed } = sentBack('PRRT_a');
  assert.throws(() => record('return-to-build', { detail: 'Fix.', threads: [unnamed] }), threadRefusal);
  assert.throws(() => record('return-to-build', { detail: 'Fix.', threads: [sentBack('PRRT_a', 'src/a.mjs', 1, { outcome: 'replied' })] }), threadRefusal);
  assert.throws(() => record('handoff', { detail: 'Settled.', threads: [sentBack('PRRT_a', 'src/a.mjs', 1, { outcome: 'replied' })] }), threadRefusal);
  assert.equal(store.handover('needs-id').story.phase, 'pr-review');
  record('return-to-build', { detail: 'Fix.', threads: [sentBack('PRRT_kwDOAbc-1_2=')] });
  assert.deepEqual(owedOf(store, 'needs-id'), ['PRRT_kwDOAbc-1_2=']);
});

test('REPLY-33: one to-build thread missing its id refuses the whole list, whatever else in it is valid', t => {
  const store = fixture(t)();
  const record = toSendBack(store, 'mixed');
  const { thread, ...unnamed } = sentBack('PRRT_b', 'docs/guide.md', 3);
  for (const threads of [[sentBack('PRRT_a'), unnamed], [unnamed, sentBack('PRRT_a')]]) {
    assert.throws(() => record('return-to-build', { detail: 'Fix.', threads }), threadRefusal);
  }
  assert.equal(store.handover('mixed').story.phase, 'pr-review');
  assert.deepEqual(owedOf(store, 'mixed'), []);
});

test('REPLY-33: a GitHub thread id of the wrong shape is refused, so it is not read as a deleted thread', t => {
  const store = fixture(t)();
  const record = toSendBack(store, 'shape');
  for (const id of ['PRRC_1', 'xPRRT_1', 'PRRT_1:PRRC_1', '12', REVIEW_PR + '#discussion_r1', 'IC_1', '', 7]) {
    assert.throws(() => record('return-to-build', { detail: 'Fix.', threads: [sentBack(id)] }), threadRefusal, String(id));
  }
  assert.equal(store.handover('shape').story.phase, 'pr-review');
  record('return-to-build', { detail: 'Fix.', threads: [sentBack('PRRT_1')] });
  assert.equal(store.handover('shape').story.phase, 'building');
});

const toSendBackOn = (store, id, url) => {
  start(store, id);
  const record = writer(store, id);
  toGreen(record, false);
  record('handoff', { detail: 'Gates passed.', command: 'node --test' });
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  record('handoff', { detail: 'Reviewed.' });
  record('pr-opened', { url });
  record('pr-review-start', { detail: 'Review threads.' });
  return record;
};

test('REPLY-33: an Azure DevOps thread id is its number', t => {
  const store = fixture(t)();
  const url = 'https://dev.azure.com/org/Proj/_git/repo/pullrequest/12';
  const record = toSendBackOn(store, 'azure', url);
  for (const id of ['PRRT_1', '12/3', url + '?discussionId=12', 'abc']) {
    assert.throws(() => record('return-to-build', { detail: 'Fix.', threads: [sentBack(id)] }), threadRefusal, id);
  }
  record('return-to-build', { detail: 'Fix.', threads: [sentBack('12')] });
  assert.deepEqual(owedOf(store, 'azure'), ['12']);
});

test('REPLY-33: a pull request host Hawkeye does not read owes nothing', t => {
  const store = fixture(t)();
  const record = toSendBackOn(store, 'unwatched', 'https://gitlab.example.com/o/r/-/merge_requests/1');
  record('return-to-build', { detail: 'Fix.', threads: [sentBack('PRRT_9')] });
  assert.deepEqual(owedOf(store, 'unwatched'), []);
});

for (const [name, extra] of [['outdated by the fix', { earlier: 1 }], ['still on the current lines', { earlier: 0 }], ['resolved without a reply', {}]]) {
  test('REPLY-33: pr-ready is refused while a sent-back thread ' + name + ' has no reply', t => {
    const store = fixture(t)();
    const record = rebuiltWith(store, 'blocked', [sentBack('PRRT_a')]);
    record('pr-observed', passedReview(extra));
    assert.throws(() => readyNow(record), refusedNaming('src/export.mjs:7', 'reviewer-a', 'PRRT_a'));
    assert.equal(store.handover('blocked').story.phase, 'ci');
    record('pr-observed', passedReview({ ...extra, answered: ['PRRT_a'] }));
    readyNow(record);
    assert.equal(store.handover('blocked').story.phase, 'merge');
    assert.deepEqual(owedOf(store, 'blocked'), []);
  });
}

test('REPLY-33: with several sent-back threads the refusal names each one still without a reply', t => {
  const store = fixture(t)();
  const record = rebuiltWith(store, 'several', [sentBack('PRRT_a'), sentBack('PRRT_b', 'docs/guide.md', 3, { author: 'reviewer-b' }),
    sentBack('PRRT_c', 'src/c.mjs', 9, { author: 'reviewer-c' })]);
  record('pr-observed', passedReview({ answered: ['PRRT_b'] }));
  assert.throws(() => readyNow(record), error => refusedNaming('src/export.mjs:7', 'reviewer-a', 'PRRT_a', 'src/c.mjs:9', 'reviewer-c', 'PRRT_c')(error) &&
    !error.message.includes('PRRT_b') && !error.message.includes('docs/guide.md'));
  assert.deepEqual(owedOf(store, 'several'), ['PRRT_a', 'PRRT_c']);
});

test('REPLY-33: a thread sent back a second time owes a new reply', t => {
  const store = fixture(t)();
  const record = rebuiltWith(store, 'twice', [sentBack('PRRT_a')]);
  record('pr-observed', passedReview({ answered: ['PRRT_a'] }));
  assert.deepEqual(owedOf(store, 'twice'), []);
  record('pr-observed', passedReview({ lastActivityAt: '2026-01-02T00:00:00.000Z' }));
  record('pr-review-start', { detail: 'The reviewer came back.' });
  record('return-to-build', { detail: 'Fix again.', threads: [sentBack('PRRT_a')] });
  assert.deepEqual(store.handover('twice').story.prOwed.map(({ thread, since }) => [thread, since]), [['PRRT_a', '2026-01-02T00:00:00.000Z']]);
  backInCi(record);
  record('pr-observed', passedReview({ lastActivityAt: '2026-01-03T00:00:00.000Z' }));
  assert.throws(() => readyNow(record), refusedNaming('PRRT_a'));
});

test('REPLY-33: sending an owed thread back again replaces its entry', t => {
  const store = fixture(t)();
  const record = rebuiltWith(store, 'again', [sentBack('PRRT_a')]);
  record('pr-observed', passedReview({ lastActivityAt: '2026-01-02T00:00:00.000Z' }));
  record('pr-review-start', { detail: 'Still open.' });
  record('return-to-build', { detail: 'Fix again.', threads: [sentBack('PRRT_a', 'src/export.mjs', 11)] });
  assert.deepEqual(store.handover('again').story.prOwed, [{ thread: 'PRRT_a', author: 'reviewer-a', path: 'src/export.mjs', line: 11, since: '2026-01-02T00:00:00.000Z' }]);
});

test('REPLY-33: the send-back time is read before a conflicting observation is dropped', t => {
  const store = fixture(t)();
  const record = toSendBack(store, 'conflict');
  record('pr-observed', observedStatus('passed', { merge: 'conflicting', review: review([], { lastActivityAt: '2026-01-05T00:00:00.000Z' }) }));
  record('return-to-build', { detail: 'Fix.', threads: [sentBack('PRRT_a')] });
  assert.equal(store.handover('conflict').story.prOwed[0].since, '2026-01-05T00:00:00.000Z');
});

test('REPLY-33: owed replies survive returns to testing, a replan and a PR review handoff', t => {
  const store = fixture(t)();
  const record = toSendBack(store, 'kept');
  record('return-to-build', { detail: 'Fix.', threads: [sentBack('PRRT_a')] });
  record('return-to-testing', { detail: 'A test is invalid.' });
  assert.deepEqual(owedOf(store, 'kept'), ['PRRT_a']);
  record('replan', { detail: 'A decision is open.' });
  assert.deepEqual(owedOf(store, 'kept'), ['PRRT_a']);
  const other = rebuiltWith(store, 'handed', [sentBack('PRRT_b')]);
  other('pr-review-start', { detail: 'One comment.' });
  other('handoff', { detail: 'Answered.' });
  assert.deepEqual(owedOf(store, 'handed'), ['PRRT_b']);
});

test('REPLY-33: an observation reporting an owed reply is recorded even when it repeats the last one', t => {
  const store = fixture(t)();
  const record = toCi(store, 'repeat');
  const seen = passedReview({ answered: ['PRRT_a'] });
  record('pr-observed', seen);
  record('pr-review-start', { detail: 'One thread.' });
  record('return-to-build', { detail: 'Fix.', threads: [sentBack('PRRT_a')] });
  backInCi(record);
  assert.deepEqual(owedOf(store, 'repeat'), ['PRRT_a']);
  record('pr-observed', seen);
  assert.deepEqual(owedOf(store, 'repeat'), []);
});

test('REPLY-33: Hawkeye is told which threads are owed and its answer clears them', async t => {
  const store = fixture(t)();
  rebuiltWith(store, 'polled', [sentBack('PRRT_a')]);
  const told = [];
  await watchOnce(store, {
    readPr: async (url, signal, posted, options) => {
      told.push(options?.owed?.map(item => [item.thread, item.since]));
      return passedReview({ answered: ['PRRT_a'] }).observation;
    },
    warn: message => assert.fail(message),
  });
  assert.deepEqual(told, [[['PRRT_a', SENT_AT]]]);
  assert.deepEqual(owedOf(store, 'polled'), []);
});

const polled = async store => {
  const told = [];
  await watchOnce(store, {
    readPr: async (url, signal, posted, options) => {
      told.push({ posted, owed: options.owed });
      return passedReview().observation;
    },
    warn: message => assert.fail(message),
  });
  return told;
};

test('REPLY-33: Hawkeye is handed empty lists before anything is posted or owed', async t => {
  const store = fixture(t)();
  toCi(store, 'fresh-lists');
  assert.deepEqual(await polled(store), [{ posted: [], owed: [] }]);
});

test('REPLY-33: Hawkeye no longer reads a pull request it saw merged', async t => {
  const store = fixture(t)();
  const record = toCi(store, 'merged-skip');
  record('pr-review-start', { detail: 'One comment.' });
  record('pr-observed', observedStatus('merged'));
  assert.equal(store.watchTargets().length, 1, 'the story is still watched');
  assert.deepEqual(await polled(store), []);
});

test('REPLY-33: a merged or closed observation with blocking feedback keeps the phase, and a repeat records nothing', t => {
  for (const status of ['merged', 'closed']) {
    const store = fixture(t)();
    const id = 'blocked-' + status;
    const record = toCi(store, id);
    record('pr-observed', passedReview());
    readyNow(record);
    const blocking = observedStatus(status, { review: review([], { changesRequested: ['reviewer-a'] }) });
    record('pr-observed', blocking);
    assert.equal(store.handover(id).story.phase, 'merge', status);
    const before = store.handover(id).story.revision;
    record('pr-observed', blocking);
    assert.equal(store.handover(id).story.revision, before, status);
  }
});

test('REPLY-33: a reported list of answered threads is checked before it is stored', t => {
  const store = fixture(t)();
  const record = toCi(store, 'answered-shape');
  const ids = count => Array.from({ length: count }, (_, n) => 'PRRT_' + n);
  for (const answered of ['PRRT_1', { length: 0 }, ['PRRT_1', 7], [7], ['x'.repeat(201)], ids(1001)]) {
    assert.throws(() => record('pr-observed', passedReview({ answered })), badInput, JSON.stringify(answered).slice(0, 60));
  }
  record('pr-observed', passedReview({ answered: ids(1000) }));
});

test('REPLY-33: a return from PR review without its finding names the missing field', t => {
  const store = fixture(t)();
  const record = toSendBack(store, 'no-finding');
  assert.throws(() => record('return-to-build', { threads: BACK }), { message: 'review finding is required and must fit within 4000 characters.' });
});

test('REPLY-33: the unresolved refusal counts the threads', t => {
  for (const [unresolved, message] of [[1, '1 unresolved review thread remains on the observed head.'], [2, '2 unresolved review threads remain on the observed head.']]) {
    const store = fixture(t)();
    const record = toCi(store, 'unresolved-' + unresolved);
    record('pr-observed', passedReview({ unresolved }));
    assert.throws(() => readyNow(record), { message });
  }
});

test('REPLY-33: the missing reply refusal lists each thread with its place, author and id', t => {
  const store = fixture(t)();
  const url = 'https://dev.azure.com/org/Proj/_git/repo/pullrequest/12';
  const record = toSendBackOn(store, 'listed', url);
  const { line, ...noLine } = sentBack('2', 'src/b.mjs', 1, { author: 'reviewer-b' });
  record('return-to-build', { detail: 'Fix.', threads: [sentBack('1'), noLine,
    { author: 'reviewer-c', comment: 'A conversation comment.', outcome: 'to-build', thread: '3' }] });
  record('handoff', { detail: 'Verified green.', command: 'npm test' });
  record('handoff', { detail: 'Gates pass.', command: 'node --test' });
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  record('handoff', { detail: 'Reviewed.' });
  record('pr-opened', { url });
  record('pr-observed', { url, observation: passedReview().observation });
  assert.throws(() => readyNow(record), { message: 'A missing reply blocks readiness. Sent back for a fix and not answered: ' +
    'src/export.mjs:7 by reviewer-a (1), src/b.mjs by reviewer-b (2), conversation by reviewer-c (3).' });
});
