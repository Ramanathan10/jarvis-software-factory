import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createServer as listener } from 'node:http';
import { fileURLToPath as pathOf } from 'node:url';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { messageWorker, modelPlan, startWorker, workerSettings } from '../adapters/harnesses.mjs';
import { waitForAny } from '../mission-console/watcher.mjs';
import { createScoutService as createConsoleService } from '../e2e/scout-story.mjs';
import { createSupervisor } from './supervisor.mjs';
import { deliver, loadAdapters, requestDelivery, requestStart, start, startStoryWorker, testAuthorSections } from './serve.mjs';

const decision = { story: 'TL-1', seqs: [4, 5], types: ['answer'], session: 'worker-1' };

test('a decision is sent to the story worker, naming the story and its events', async () => {
  const sent = [];
  const logged = [];
  assert.equal(await deliver(decision, { messageWorker: async message => sent.push(message) }, line => logged.push(line)), 'worker');
  assert.equal(sent[0].session, 'worker-1');
  assert.match(sent[0].prompt, /answer on story TL-1 \(event seq 4, 5\)/);
  assert.deepEqual(logged, []);
});

const unreachable = () => ({ messageWorker: async () => { throw new Error('session closed'); } });

test('a decision that cannot be messaged to its worker is reported nobody with the reason, once to undelivered', async () => {
  const reasons = [];
  const reply = await deliver({ ...decision, current: () => true, undelivered: reason => reasons.push(reason) }, unreachable(), () => {});
  assert.equal(reply.told, 'nobody');
  assert.match(reply.reason, /could not be messaged \(session closed\)/);
  assert.equal(reasons.length, 1);
  assert.match(reasons[0], /session closed/);
});

test('a decision with no adapter or no session is reported nobody with the reason, and is not a failed message', async () => {
  const reasons = [];
  const undelivered = reason => reasons.push(reason);
  const without = await deliver({ ...decision, undelivered }, undefined, () => {});
  const unstaffed = await deliver({ ...decision, session: undefined, undelivered }, unreachable(), () => {});
  assert.deepEqual([without.told, unstaffed.told], ['nobody', 'nobody']);
  assert.match(without.reason, /its harness has no adapter/);
  assert.match(unstaffed.reason, /no worker is assigned/);
  assert.deepEqual(reasons, []);
});

test('a message that fails after the assignment changed is stale, and nothing is reported undelivered', async () => {
  const reasons = [];
  const reply = await deliver({ ...decision, current: () => false, undelivered: reason => reasons.push(reason) }, unreachable(), () => {});
  assert.deepEqual([reply, reasons], ['stale', []]);
});

const stale = () => Object.assign(new Error('The assignment changed before the message could be sent.'), { code: 'STALE_ASSIGNMENT' });

test('a decision handed to a worker is sent with a way to ask whether that worker is still the one assigned', async () => {
  const seen = [];
  const current = () => true;
  assert.equal(await deliver({ ...decision, current }, { messageWorker: async (message, options) => seen.push(options.current) }), 'worker');
  assert.deepEqual(seen, [current]);
});

test('a message that went stale is reported as stale, not as a failure to reach the worker', async () => {
  const reasons = [];
  const logged = [];
  const adapter = { messageWorker: async () => { throw stale(); } };
  assert.equal(await deliver({ ...decision, current: () => false, undelivered: reason => reasons.push(reason) }, adapter, line => logged.push(line)), 'stale');
  assert.deepEqual([reasons, logged], [[], []], 'nobody was told the decision was undelivered; it is handed again');
});

function folder(t) {
  const directory = mkdtempSync(join(tmpdir(), 'factory-serve-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('the launcher serves the dashboard, and a second one on the same port is refused', async t => {
  const dbPath = join(folder(t), 'stories.sqlite');
  const plan = { phaseTiers: { scout: 'deep' }, models: { codex: { deep: 'big' } } };
  const asked = [];
  const ran = (harness, session) => { asked.push(harness + ' ' + session); return session === 'worker-1' ? { model: 'big-1', effort: 'high' } : undefined; };
  const center = await start({ port: 0, dbPath, models: () => plan, ran });
  try {
    const meta = await fetch(center.url + 'api/meta').then(response => response.json());
    assert.ok(meta.phases.scout);
    assert.deepEqual([meta.phaseTiers, meta.models], [plan.phaseTiers, plan.models], 'the dashboard is told which model each phase runs on');
    const recorder = createConsoleService({ dbPath });
    try {
      for (const story of ['tl-1', 'tl-2']) recorder.createStory({ story, title: 'Add export', detail: 'Export rows.', branch: story, harness: 'Codex', worktree: '/work/' + story });
      recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-1' });
    } finally {
      recorder.close();
    }
    const shown = async () => Object.fromEntries((await fetch(center.url + 'api/stories').then(response => response.json())).map(story => [story.id, story.worker?.ran]));
    assert.deepEqual(await shown(), { 'tl-1': { model: 'big-1', effort: 'high' }, 'tl-2': undefined }, 'a story is shown what its worker session ran on');
    await shown();
    assert.deepEqual(asked, ['Codex worker-1'], 'a session whose turn is over is read once, and a story with no worker never');
    await assert.rejects(start({ port: Number(new URL(center.url).port), dbPath }), { code: 'EADDRINUSE' });
  } finally {
    await center.close();
  }
});

test('a decision recorded outside the dashboard reaches the worker when delivery is requested', async t => {
  const dbPath = join(folder(t), 'stories.sqlite');
  const sent = [];
  const center = await start({ port: 0, dbPath, adapters: new Map([['codex', { messageWorker: async message => sent.push(message) }]]) });
  const jarvisConnection = createConsoleService({ dbPath });
  const port = Number(new URL(center.url).port);
  try {
    jarvisConnection.createStory({ story: 'tl-1', title: 'Add export', detail: 'Export rows.', branch: 'tl-1', harness: 'Codex', worktree: '/work/tl-1' });
    jarvisConnection.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-1' });
    jarvisConnection.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
    assert.deepEqual((await requestDelivery('tl-1', port)).seqs, [], 'a worker question is not a decision to deliver');

    const answer = jarvisConnection.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 0 });
    assert.deepEqual(await requestDelivery('tl-1', port), { story: 'tl-1', seqs: [answer.seq], told: 'worker' });
    assert.deepEqual([sent.length, sent[0].session, sent[0].worktree, sent[0].phase], [1, 'worker-1', '/work/tl-1', 'scout']);
    assert.match(sent[0].prompt, /answer on story tl-1/);
    assert.deepEqual([(await requestDelivery('tl-1', port)).seqs, sent.length], [[], 1], 'a decision the worker already has is not sent twice');

    jarvisConnection.ack(answer.seq);
    assert.deepEqual((await requestDelivery('tl-1', port)).seqs, [], 'an acknowledged decision is finished');
    await assert.rejects(requestDelivery('missing', port), /does not exist/);
  } finally {
    jarvisConnection.close();
    await center.close();
  }
});

test('an answer to a worker that released before asking is handed to the background Jarvis, then reaches the replacement it staffs', async t => {
  const dbPath = join(folder(t), 'stories.sqlite');
  const sent = [];
  const logged = t.mock.method(console, 'log', () => {});
  const launched = [];
  const center = await start({ port: 0, dbPath, launch: async input => { launched.push(input); return { session: 'jarvis-1' }; }, adapters: loadAdapters({ Codex: { workers: 'command-line' } }, message => sent.push(message)) });
  const jarvisConnection = createConsoleService({ dbPath });
  const port = Number(new URL(center.url).port);
  const heard = after => waitForAny(jarvisConnection.store, { after, seconds: 0 });
  try {
    jarvisConnection.createStory({ story: 'tl-1', title: 'Add export', detail: 'Export rows.', branch: 'tl-1', harness: 'Codex', worktree: '/work/tl-1' });
    jarvisConnection.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-1' });
    const assignment = jarvisConnection.snapshot()[0].worker.id;
    jarvisConnection.recordEvent({ story: 'tl-1', type: 'release-worker', assignment, detail: 'Stopped at a blocker.' });
    const question = jarvisConnection.recordEvent({ story: 'tl-1', type: 'question', question: 'bash', prompt: 'Repair Bash?', options: ['Yes', 'Hold'], recommended: 0 });
    const answer = jarvisConnection.recordEvent({ story: 'tl-1', type: 'answer', question: 'bash', answer: 0 });

    assert.deepEqual(await requestDelivery('tl-1', port), { story: 'tl-1', seqs: [answer.seq], told: 'nobody',
      reason: 'No worker is assigned to tl-1, so no worker was told; the decisions stay pending. Staff the phase, then deliver.' });
    assert.equal(sent.length, 0);
    assert.ok(!logged.mock.calls.some(call => /no worker is assigned/.test(call.arguments[0])), 'an answer with no worker is no longer only logged');
    assert.deepEqual((await heard(question.seq)).map(event => [event.type, event.seq]), [['answer', answer.seq]], 'Jarvis hears the answer nobody could take');

    jarvisConnection.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-2' });
    assert.deepEqual(await requestDelivery('tl-1', port), { story: 'tl-1', seqs: [answer.seq], told: 'worker' });
    assert.deepEqual([sent.length, sent[0].harness, sent[0].session], [1, 'Codex', 'worker-2']);
    assert.match(sent[0].prompt, new RegExp('answer on story tl-1 \\(event seq ' + answer.seq + '\\)'));
    assert.deepEqual(await heard(question.seq), [], 'the replacement has the answer, so it is no longer news for Jarvis');
  } finally {
    jarvisConnection.close();
    await center.close();
  }
});

function racing(directory) {
  const dbPath = join(directory, 'stories.sqlite');
  const attempts = [];
  const gates = [];
  const launched = [];
  const send = async (message, options) => {
    const attempt = { session: message.session, phase: message.phase, asked: Boolean(options?.current) };
    attempts.push(attempt);
    const gate = gates.shift();
    if (gate) await gate;
    if (options?.current && !options.current()) {
      attempt.outcome = 'stale';
      throw stale();
    }
    attempt.outcome = 'delivered';
  };
  const hold = () => {
    let open;
    gates.push(new Promise(resolve => { open = resolve; }));
    return open;
  };
  const adapters = loadAdapters({ Codex: { workers: 'command-line' } }, send);
  const launch = async input => {
    launched.push(input);
    return { session: 'jarvis-1' };
  };
  const waitFor = async (what, check) => {
    for (let waited = 0; !check(); waited += 20) {
      if (waited > 8000) throw new Error('Timed out waiting for ' + what + '.');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  };
  return { dbPath, attempts, launched, hold, adapters, launch, waitFor };
}

async function midTurn(t, session = 'worker-1') {
  const directory = mkdtempSync(join(tmpdir(), 'factory-serve-'));
  const race = racing(directory);
  const center = await start({ port: 0, dbPath: race.dbPath, launch: race.launch, adapters: race.adapters, quietMs: 60000 });
  const recorder = createConsoleService({ dbPath: race.dbPath });
  t.after(async () => {
    recorder.close();
    await center.close();
    rmSync(directory, { recursive: true, force: true });
  });
  recorder.createStory({ story: 'tl-1', title: 'Add export', detail: 'Export rows.', branch: 'tl-1', harness: 'Codex', worktree: '/work/tl-1' });
  recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session });
  recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  const swap = next => {
    recorder.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: recorder.snapshot()[0].worker.id, detail: 'Finished.' });
    if (next) recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session: next });
  };
  return { ...race, recorder, swap, port: Number(new URL(center.url).port), assigned: () => recorder.snapshot()[0].worker?.id };
}

test('an answer recorded while a worker is mid-turn goes to the worker assigned when the wait ends, not to the one that released', async t => {
  const mid = await midTurn(t);
  const open = mid.hold();
  const answer = mid.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 1 });
  const delivery = requestDelivery('tl-1', mid.port);
  await mid.waitFor('the message to the first worker to wait', () => mid.attempts.length === 1);
  mid.swap('worker-2');
  open();
  assert.deepEqual(await delivery, { story: 'tl-1', seqs: [answer.seq], told: 'worker' });
  assert.deepEqual(mid.attempts.map(attempt => [attempt.session, attempt.outcome]), [['worker-1', 'stale'], ['worker-2', 'delivered']]);
  assert.deepEqual(mid.launched, [], 'a worker took the answer, so Jarvis was not woken');
});

test('an answer is handed on again when its replacement also released before the wait ended, and a delivery request meanwhile gets nothing', async t => {
  const mid = await midTurn(t);
  const first = mid.hold();
  const second = mid.hold();
  const answer = mid.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 1 });
  const delivery = requestDelivery('tl-1', mid.port);
  await mid.waitFor('the first message to wait', () => mid.attempts.length === 1);
  mid.swap('worker-2');
  first();
  await mid.waitFor('the second message to wait', () => mid.attempts.length === 2);
  assert.deepEqual((await requestDelivery('tl-1', mid.port)).seqs, [], 'the answer is still reserved while it is handed again');
  mid.swap('worker-3');
  second();
  assert.deepEqual(await delivery, { story: 'tl-1', seqs: [answer.seq], told: 'worker' });
  assert.deepEqual(mid.attempts.map(attempt => [attempt.session, attempt.outcome]), [['worker-1', 'stale'], ['worker-2', 'stale'], ['worker-3', 'delivered']]);
});

test('a new assignment that reuses the released session still counts as a change', async t => {
  const mid = await midTurn(t, 'shared-session');
  const open = mid.hold();
  mid.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 1 });
  const first = mid.assigned();
  const delivery = requestDelivery('tl-1', mid.port);
  await mid.waitFor('the message to wait', () => mid.attempts.length === 1);
  mid.swap('shared-session');
  assert.notEqual(mid.assigned(), first);
  open();
  assert.equal((await delivery).told, 'worker');
  assert.deepEqual(mid.attempts.map(attempt => [attempt.asked, attempt.outcome]), [[true, 'stale'], [true, 'delivered']]);
});

test('an answer to a worker still assigned when the wait ends is delivered once, to that worker', async t => {
  const mid = await midTurn(t);
  const open = mid.hold();
  const answer = mid.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 1 });
  const delivery = requestDelivery('tl-1', mid.port);
  await mid.waitFor('the message to wait', () => mid.attempts.length === 1);
  open();
  assert.deepEqual(await delivery, { story: 'tl-1', seqs: [answer.seq], told: 'worker' });
  assert.deepEqual(mid.attempts.map(attempt => [attempt.session, attempt.asked, attempt.outcome]), [['worker-1', true, 'delivered']]);
});

test('each command-line harness in the table gets an adapter, found by the name stories record', async () => {
  const sent = [];
  const adapters = loadAdapters({ 'Claude Code': { workers: 'command-line' }, Codex: { workers: 'command-line' }, 'GitHub Copilot app': { workers: 'in-app' }, Cursor: { workers: 'none' } }, message => sent.push(message));
  assert.deepEqual([...adapters.keys()], ['claude code', 'codex']);
  await deliver({ ...decision, worktree: '/work/tl-1', phase: 'planning' }, adapters.get('codex'));
  assert.deepEqual([sent[0].harness, sent[0].session, sent[0].worktree, sent[0].phase], ['Codex', 'worker-1', '/work/tl-1', 'planning']);
});

function approvedFixture(t, harness = 'Codex') {
  const directory = mkdtempSync(join(tmpdir(), 'factory-approved-'));
  const dbPath = join(directory, 'stories.sqlite');
  const recorder = createConsoleService({ dbPath });
  let center;
  const close = async () => { await center?.close(); center = undefined; };
  t.after(async () => {
    await close();
    recorder.close();
    rmSync(directory, { recursive: true, force: true });
  });
  recorder.createStory({ story: 'tl-1', title: 'Add export', detail: 'Export selected rows.', branch: 'tl-1', harness, worktree: directory });
  recorder.recordEvent({ story: 'tl-1', type: 'handoff', detail: 'Context pack ready.' });
  recorder.recordEvent({ story: 'tl-1', type: 'plan', comparison: false, detail: 'Export selected rows; keep unselected rows private.' });
  return { directory, dbPath, recorder, close, story: () => recorder.snapshot()[0], start: async options => (center = await start({ port: 0, dbPath, ...options })) };
}

test('approving a plan with no assigned planner starts a Codex test worker from the approved handover', async t => {
  const { start: open, recorder, story } = approvedFixture(t);
  const launched = [];
  const center = await open({ launch: async input => { launched.push(input); return { session: 'test-author' }; } });
  const response = await fetch(center.url + 'api/decision', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: center.url.slice(0, -1) },
    body: JSON.stringify({ story: 'tl-1', type: 'approve', planSeq: story().planSeq, revision: story().revision }),
  });
  assert.equal(response.status, 200);
  await requestDelivery('tl-1', Number(new URL(center.url).port));
  assert.equal(launched.length, 1);
  assert.deepEqual([launched[0].harness, launched[0].phase, launched[0].worktree], ['Codex', 'testing', story().worktree]);
  assert.match(launched[0].prompt, /Bruce Banner/);
  assert.match(launched[0].prompt, /Export selected rows; keep unselected rows private/);
  assert.match(launched[0].prompt, /tests and necessary fixtures only/);
  assert.equal(story().worker.role, 'tester');
  assert.equal(story().worker.session, 'test-author');
  assert.ok(recorder.pending().some(event => event.type === 'approve'), 'delivery does not acknowledge work for the agent');
  await requestDelivery('tl-1', Number(new URL(center.url).port));
  assert.equal(launched.length, 1);
});

test('the test author reads only the test-first and Gates sections, the spec for the context pack, and its handover', async t => {
  const { start: open, recorder, story, directory } = approvedFixture(t);
  const pack = join(directory, 'context-pack.md');
  writeFileSync(pack, '# Context pack');
  recorder.recordEvent({ story: 'tl-1', type: 'artifact', kind: 'document', path: pack, detail: 'Context pack from the scout.' });
  const launched = [];
  const center = await open({ launch: async input => { launched.push(input); return { session: 'test-author' }; } });
  await fetch(center.url + 'api/decision', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: center.url.slice(0, -1) },
    body: JSON.stringify({ story: 'tl-1', type: 'approve', planSeq: story().planSeq, revision: story().revision }),
  });
  await requestDelivery('tl-1', Number(new URL(center.url).port));
  const kickoff = launched[0].prompt;
  assert.doesNotMatch(kickoff, /Read completely/);
  assert.match(kickoff, /ai-sdlc[\\/]SKILL\.md/);
  assert.match(kickoff, /2\. Test-first handoff/);
  assert.match(kickoff, /\bGates\b/);
  assert.match(kickoff, /the spec contains the context pack/);
  assert.doesNotMatch(kickoff, /registered context pack/i);
  assert.doesNotMatch(kickoff, /Registered context/);
  assert.doesNotMatch(kickoff, /Context pack from the scout/, 'the registered artifact list is not inlined');
  assert.match(kickoff, /Approved plan \(use only if the spec file is missing\):\n.*Export selected rows; keep unselected rows private/);
  assert.match(kickoff, /If missing, record and commit the approved spec/);
  assert.match(kickoff, /Read this story's handover/);
  assert.doesNotMatch(kickoff, /snapshot/i);
  assert.match(kickoff, /tests and necessary fixtures only/i);
});

test('the ai-sdlc skill keeps the two sections the test author is sent to, as whole heading lines', () => {
  const lines = readFileSync(new URL('../skills/ai-sdlc/SKILL.md', import.meta.url), 'utf8').split(/\r?\n/);
  assert.ok(lines.includes('## 2. Test-first handoff'), 'heading "## 2. Test-first handoff" is missing');
  assert.ok(lines.includes('## Gates'), 'heading "## Gates" is missing');
});

test('every section the test author is sent to is a whole heading in the ai-sdlc skill and is quoted in its kickoff', async t => {
  const lines = readFileSync(new URL('../skills/ai-sdlc/SKILL.md', import.meta.url), 'utf8').split(/\r?\n/);
  const { start: open, story } = approvedFixture(t);
  const launched = [];
  const center = await open({ launch: async input => { launched.push(input); return { session: 'test-author' }; } });
  await fetch(center.url + 'api/decision', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: center.url.slice(0, -1) },
    body: JSON.stringify({ story: 'tl-1', type: 'approve', planSeq: story().planSeq, revision: story().revision }),
  });
  await requestDelivery('tl-1', Number(new URL(center.url).port));
  assert.ok(testAuthorSections.length > 0);
  for (const name of testAuthorSections) {
    assert.ok(lines.includes('## ' + name), 'heading "## ' + name + '" is missing');
    assert.ok(launched[0].prompt.includes('"' + name + '"'), 'the kickoff does not name "' + name + '"');
  }
});

test('an approval already pending when the daemon restarts starts its missing test worker', async t => {
  const { start: open, recorder, story } = approvedFixture(t);
  recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  const launched = [];
  await open({ launch: async input => { launched.push(input); return { session: 'recovered-tester' }; } });
  for (let attempt = 0; !story().worker && attempt < 50; attempt += 1) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(launched.length, 1);
  assert.equal(story().worker.session, 'recovered-tester');
});

test('an unlaunchable approved test worker leaves its decision pending and shows the failure on the story', async t => {
  const { start: open, recorder, story } = approvedFixture(t);
  const center = await open({ launch: async () => { throw new Error('Harness sign-in expired.'); } });
  const approval = recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  assert.equal((await requestDelivery('tl-1', Number(new URL(center.url).port))).told, 'nobody');
  assert.equal(story().worker, undefined);
  assert.match(story().blocked, /Bruce Banner.*Harness sign-in expired/s);
  assert.ok(recorder.pending().some(event => event.seq === approval.seq));
});

test('ordinary answers without a worker cannot start tests without plan approval', async t => {
  const { start: open, recorder } = approvedFixture(t);
  recorder.recordEvent({ story: 'tl-1', type: 'replan', detail: 'One more decision.' });
  recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 1 });
  recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 1 });
  let launched = 0;
  const center = await open({ launch: async input => { if (input.phase === 'testing') launched += 1; return { session: 'wrong' }; } });
  const reply = await requestDelivery('tl-1', Number(new URL(center.url).port));
  assert.equal(reply.told, 'nobody', 'no worker is assigned, so nobody was told');
  assert.match(reply.reason, /^No worker is assigned to tl-1, so no worker was told; the decisions stay pending./);
  assert.equal(launched, 0);
});

test('restart refuses another launch when the previous approved start has no recorded outcome', async t => {
  const { start: open, recorder, story } = approvedFixture(t);
  recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  recorder.recordEvent({ story: 'tl-1', type: 'activity', detail: 'Starting an independent Bruce Banner session after plan approval.' });
  for (let index = 0; index < 45; index += 1) recorder.recordEvent({ story: 'tl-1', type: 'activity', detail: 'Recorded progress ' + index });
  assert.equal(story().events.length, 40);
  let launched = 0;
  await open({ launch: async () => { launched += 1; return { session: 'duplicate' }; } });
  for (let attempt = 0; !story().blocked && attempt < 50; attempt += 1) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(launched, 0);
  assert.match(story().blocked, /earlier start was interrupted.*Verify its worker process/s);
});

test('a blocked approved story is not automatically retried at startup', async t => {
  const { start: open, recorder, story } = approvedFixture(t);
  recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  recorder.recordEvent({ story: 'tl-1', type: 'blocked', detail: 'Worker capacity unavailable.' });
  let launched = 0;
  const center = await open({ launch: async () => { launched += 1; return { session: 'wrong' }; } });
  await requestDelivery('tl-1', Number(new URL(center.url).port));
  assert.equal(launched, 0);
  assert.equal(story().blocked, 'Worker capacity unavailable.');
});

test('test dispatch preserves a Claude Code story rather than choosing an installed alternative', async t => {
  const { start: open, recorder, story } = approvedFixture(t, 'Claude Code');
  const launched = [];
  const center = await open({ launch: async input => { launched.push(input); return { session: 'claude-tester' }; } });
  recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  await requestDelivery('tl-1', Number(new URL(center.url).port));
  assert.equal(launched[0].harness, 'Claude Code');
  assert.equal(story().harness, 'Claude Code');
});

test('an explicit resume after a diagnosed launch failure permits a verified retry', async t => {
  const { start: open, recorder, story } = approvedFixture(t);
  let launched = 0;
  const center = await open({ launch: async () => {
    launched += 1;
    if (launched === 1) throw new Error('Capacity unavailable.');
    return { session: 'tester-after-resume' };
  } });
  recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  const port = Number(new URL(center.url).port);
  await requestDelivery('tl-1', port);
  assert.match(story().blocked, /Capacity unavailable/);
  recorder.recordEvent({ story: 'tl-1', type: 'resume', detail: 'Capacity restored; prior process verified exited.' });
  assert.equal((await requestDelivery('tl-1', port)).told, 'worker');
  assert.equal(launched, 2);
  assert.equal(story().worker.session, 'tester-after-resume');
});

test('overlapping manual and approval starts launch only one worker in the story worktree', async t => {
  const { start: open, recorder, story } = approvedFixture(t);
  let unblock;
  const held = new Promise(resolve => { unblock = resolve; });
  let launched = 0;
  const center = await open({ launch: async () => { launched += 1; await held; return { session: 'only-tester' }; } });
  const port = Number(new URL(center.url).port);
  recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  const automatic = requestDelivery('tl-1', port);
  const manual = requestStart('tl-1', 'Use the approved plan.', port);
  const results = Promise.allSettled([automatic, manual]);
  await new Promise(resolve => setTimeout(resolve, 50));
  unblock();
  await results;
  assert.equal(launched, 1);
  assert.equal(story().worker.session, 'only-tester');
});

test('a manual-first overlap still carries the approved test contract and durable start intent', async t => {
  const { start: open, recorder } = approvedFixture(t);
  let unblock;
  let entered;
  const held = new Promise(resolve => { unblock = resolve; });
  const launching = new Promise(resolve => { entered = resolve; });
  const launched = [];
  const center = await open({ launch: async input => { launched.push(input); entered(); await held; return { session: 'only-tester' }; } });
  recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  const port = Number(new URL(center.url).port);
  const manual = requestStart('tl-1', 'Reconcile the failed turn before adding missing pagination tests.', port);
  await launching;
  const automatic = requestDelivery('tl-1', port);
  unblock();
  await Promise.all([manual, automatic]);
  assert.equal(launched.length, 1);
  assert.match(launched[0].prompt, /Export selected rows; keep unselected rows private/);
  assert.match(launched[0].prompt, /tests and necessary fixtures only/);
  assert.match(launched[0].prompt, /Additional coordinator handoff \(within the approved tests-only boundary/);
  assert.match(launched[0].prompt, /Reconcile the failed turn before adding missing pagination tests/);
  assert.ok(recorder.store.history('tl-1').some(event => event.detail.startsWith('Starting an independent Bruce Banner session')));
});

test('a manual handoff arriving after automatic startup begins is explicitly refused rather than silently lost', async t => {
  const { start: open, recorder } = approvedFixture(t);
  let unblock;
  let entered;
  const held = new Promise(resolve => { unblock = resolve; });
  const launching = new Promise(resolve => { entered = resolve; });
  const center = await open({ launch: async () => { entered(); await held; return { session: 'tester' }; } });
  recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  const port = Number(new URL(center.url).port);
  const automatic = requestDelivery('tl-1', port);
  await launching;
  await assert.rejects(requestStart('tl-1', 'Additional remediation details.', port), /already in progress.*deliver additional instructions/);
  unblock();
  assert.equal((await automatic).told, 'worker');
});

test('a worker receives the absolute database path even when the daemon was configured with a relative one', async t => {
  const { dbPath, start: open, recorder } = approvedFixture(t);
  const launched = [];
  const center = await open({ dbPath: relative(process.cwd(), dbPath), launch: async input => { launched.push(input); return { session: 'tester' }; } });
  recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  await requestDelivery('tl-1', Number(new URL(center.url).port));
  assert.ok(launched[0].prompt.includes('Console database: ' + dbPath));
});

test('an unacknowledged approval is not launched again after its test worker was assigned and released', async t => {
  const { dbPath, start: open, close, recorder, story } = approvedFixture(t);
  recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  const first = await open({ launch: async () => ({ session: 'first-tester' }) });
  for (let attempt = 0; !story().worker && attempt < 50; attempt += 1) await new Promise(resolve => setTimeout(resolve, 10));
  recorder.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: story().worker.id, detail: 'No longer writing; handoff requires reconciliation.' });
  await close();
  let launches = 0;
  const second = await start({ port: 0, dbPath, launch: async () => { launches += 1; return { session: 'duplicate' }; } });
  try {
    for (let attempt = 0; !story().blocked && attempt < 50; attempt += 1) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(launches, 0);
    assert.match(story().blocked, /approval already started a test worker/);
  } finally {
    await second.close();
  }
});

test('a released planner wait uses the current approved plan and worktree when it finally launches', async t => {
  const { directory, start: open, recorder } = approvedFixture(t);
  const planner = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 500)'], { stdio: 'ignore' });
  t.after(() => planner.kill());
  recorder.recordEvent({ story: 'tl-1', type: 'replan', detail: 'Prepare the planner turn.' });
  recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'planner' });
  const assignment = recorder.snapshot()[0].worker.id;
  recorder.recordEvent({ story: 'tl-1', type: 'turn-started', assignment, pid: planner.pid, log: join(directory, 'planner.log') });
  recorder.recordEvent({ story: 'tl-1', type: 'release-worker', assignment, detail: 'Planner is finishing.' });
  recorder.recordEvent({ story: 'tl-1', type: 'plan', comparison: true, detail: 'Superseded plan.' });
  recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  const launched = [];
  const center = await open({ launch: async input => { launched.push(input); return { session: 'current-tester' }; } });
  const currentWorktree = join(directory, 'current');
  mkdirSync(currentWorktree);
  recorder.recordEvent({ story: 'tl-1', type: 'assign-worktree', branch: 'updated-branch', worktree: currentWorktree });
  recorder.recordEvent({ story: 'tl-1', type: 'replan', detail: 'Correct the plan while the released process finishes.' });
  recorder.recordEvent({ story: 'tl-1', type: 'plan', comparison: true, detail: 'Current approved behavior.' });
  recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  await requestDelivery('tl-1', Number(new URL(center.url).port));
  await patiently('the test author to launch', () => launched.length === 1);
  assert.equal(launched[0].worktree, currentWorktree);
  assert.match(launched[0].prompt, /Current approved behavior/);
  assert.ok(launched[0].prompt.includes(currentWorktree));
  assert.ok(!launched[0].prompt.includes('Superseded plan.'));
});

test('a start for a story whose worker is mid-turn is refused at once, without waiting for the turn', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-busy-'));
  const dbPath = join(directory, 'stories.sqlite');
  const recorder = createConsoleService({ dbPath });
  recorder.createStory({ story: 'tl-1', title: 'Add export', detail: 'Export selected rows.', branch: 'tl-1', harness: 'Claude Code', worktree: directory });
  let endTurn;
  const ended = new Promise(resolve => { endTurn = resolve; });
  const center = await start({ port: 0, dbPath, launch: async (input, options) => {
    options.onTurn({ session: 'scout', pid: process.pid, log: join(directory, 'scout.log'), ended });
    return { session: 'scout' };
  } });
  t.after(async () => {
    endTurn(0);
    await center.close();
    recorder.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const port = Number(new URL(center.url).port);
  await requestStart('tl-1', 'Scout the repository.', port);
  assert.ok(recorder.snapshot()[0].worker.turn);
  const refusal = requestStart('tl-1', 'Scout again.', port).then(() => 'started', error => error.message);
  const waited = new Promise(resolve => setTimeout(() => resolve('still waiting'), 3000));
  assert.match(await Promise.race([refusal, waited]), /already has a worker/);
  await assert.rejects(requestStart('tl-1', 'Scout a third time.', port), /already has a worker/);
});

test('a manual test start that fails to launch shows the failure on the story, and a resume permits the retry', async t => {
  const { start: open, recorder, story } = approvedFixture(t, 'Claude Code');
  let launched = 0;
  let sessionAfterSignIn;
  const center = await open({ launch: async input => {
    launched += 1;
    if (launched === 1) throw new Error('Not signed in.');
    sessionAfterSignIn = input.session;
    return { session: input.session };
  } });
  const port = Number(new URL(center.url).port);
  recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  await assert.rejects(requestStart('tl-1', 'Write the tests.', port), /Not signed in/);
  assert.match(story().blocked, /Not signed in/);
  await assert.rejects(requestStart('tl-1', 'Write the tests.', port), /Resolve the story blocker/);
  recorder.recordEvent({ story: 'tl-1', type: 'resume', detail: 'Signed in; no worker process was left running.' });
  await requestStart('tl-1', 'Write the tests.', port);
  assert.equal(launched, 2);
  assert.equal(story().worker.session, sessionAfterSignIn);
});

test('a manual start after the approved test worker was assigned carries only the coordinator prompt', async t => {
  const { start: open, recorder, story } = approvedFixture(t, 'Claude Code');
  const launched = [];
  const center = await open({ launch: async input => { launched.push(input); return { session: input.session }; } });
  const port = Number(new URL(center.url).port);
  recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  await requestDelivery('tl-1', port);
  assert.match(launched[0].prompt, /independent test author/);
  recorder.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: story().worker.id, detail: 'Tests written.' });
  await requestStart('tl-1', 'Strengthen the export test to kill the surviving mutant.', port);
  assert.equal(launched[1].prompt, 'Strengthen the export test to kill the surviving mutant.');
  assert.equal(story().worker.session, launched[1].session);
  assert.equal(recorder.store.history('tl-1').filter(event => event.type === 'activity' && /Starting an independent/.test(event.detail)).length, 1);
});

function carrying(t, session = 'worker-1') {
  const directory = mkdtempSync(join(tmpdir(), 'factory-serve-'));
  const dbPath = join(directory, 'stories.sqlite');
  const turns = [];
  const send = async (message, options) => {
    let end;
    const ended = new Promise(resolve => { end = resolve; });
    const turn = { session: message.session, end, pid: 91000 + turns.length };
    turns.push(turn);
    options.onTurn({ session: message.session, pid: turn.pid, log: join(directory, 'turn-' + turns.length + '.log'), ended });
  };
  const adapters = loadAdapters({ Codex: { workers: 'command-line' } }, send);
  const waitFor = async (what, check) => {
    for (let waited = 0; !check(); waited += 20) {
      if (waited > 8000) throw new Error('Timed out waiting for ' + what + '.');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  };
  return { directory, dbPath, turns, adapters, waitFor, session };
}

async function carried(t, session = 'worker-1') {
  const rig = carrying(t, session);
  const center = await start({ port: 0, dbPath: rig.dbPath, adapters: rig.adapters, launch: async () => ({ session: 'jarvis-1' }), quietMs: 60000 });
  const recorder = createConsoleService({ dbPath: rig.dbPath });
  t.after(async () => {
    recorder.close();
    await center.close();
    rmSync(rig.directory, { recursive: true, force: true });
  });
  recorder.createStory({ story: 'tl-1', title: 'Add export', detail: 'Export rows.', branch: 'tl-1', harness: 'Codex', worktree: '/work/tl-1' });
  recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session });
  recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  const port = Number(new URL(center.url).port);
  const ended = count => recorder.store.history('tl-1').filter(event => event.type === 'turn-ended').length >= count;
  return { ...rig, recorder, port, ended, deliver: () => requestDelivery('tl-1', port) };
}

for (const code of [1, 0]) {
  test('a worker turn that ended with ' + code + ' without acknowledging its answer is handed the answer again by deliver, once', async t => {
    const run = await carried(t);
    const answer = run.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 1 });
    assert.deepEqual(await run.deliver(), { story: 'tl-1', seqs: [answer.seq], told: 'worker' });
    assert.deepEqual((await run.deliver()).seqs, [], 'the turn carrying the answer is still running');
    assert.equal(run.turns.length, 1);
    run.turns[0].end(code);
    await run.waitFor('the end of the turn to be recorded', () => run.ended(1));
    assert.deepEqual(await run.deliver(), { story: 'tl-1', seqs: [answer.seq], told: 'worker' });
    assert.deepEqual(run.turns.map(turn => turn.session), ['worker-1', 'worker-1']);
    assert.deepEqual((await run.deliver()).seqs, [], 'the second turn is still running');
    run.recorder.ack(answer.seq);
    run.turns[1].end(0);
    await run.waitFor('the end of the second turn to be recorded', () => run.ended(2));
    assert.deepEqual((await run.deliver()).seqs, [], 'an acknowledged answer is finished');
    assert.equal(run.turns.length, 2);
  });
}

test('an answer whose turn failed after its worker released goes to the replacement assigned when the turn has ended, not before', async t => {
  const run = await carried(t);
  const answer = run.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 1 });
  await run.deliver();
  run.recorder.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: run.recorder.snapshot()[0].worker.id, detail: 'Stopped.' });
  run.recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-2' });
  assert.deepEqual((await run.deliver()).seqs, [], 'the released worker\'s turn still carries the answer');
  run.turns[0].end(1);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.deepEqual(await run.deliver(), { story: 'tl-1', seqs: [answer.seq], told: 'worker' });
  assert.deepEqual(run.turns.map(turn => turn.session), ['worker-1', 'worker-2']);
});

test('an approval whose test author kickoff ends without acknowledging it is handed to that test author again by deliver', async t => {
  const rig = carrying(t);
  const ends = [];
  const fixture = approvedFixture(t);
  const launch = async (input, options) => {
    let end;
    const ended = new Promise(resolve => { end = resolve; });
    ends.push(end);
    options.onTurn({ session: 'test-author', pid: 92000, log: join(fixture.directory, 'kickoff.log'), ended });
    return { session: 'test-author' };
  };
  const center = await fixture.start({ launch, adapters: rig.adapters });
  const port = Number(new URL(center.url).port);
  const approval = fixture.recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  await requestDelivery('tl-1', port);
  await rig.waitFor('the test author to be assigned', () => fixture.story().worker);
  assert.deepEqual([ends.length, rig.turns.length], [1, 0]);
  assert.deepEqual((await requestDelivery('tl-1', port)).seqs, [], 'the kickoff turn is still running');
  ends[0](1);
  await rig.waitFor('the end of the kickoff to be recorded', () => fixture.recorder.store.history('tl-1').some(event => event.type === 'turn-ended'));
  assert.deepEqual(await requestDelivery('tl-1', port), { story: 'tl-1', seqs: [approval.seq], told: 'worker' });
  assert.deepEqual([ends.length, rig.turns.map(turn => turn.session)], [1, ['test-author']], 'the test author was resumed, and no second one was started');
});

test('a story in publishing gets a worker from a manual start, assigned as Hawkeye and launched in the publishing phase', async t => {
  const { start: open, recorder, story } = approvedFixture(t, 'Claude Code');
  recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  for (const [type, extra] of [['handoff', {}], ['handoff', { command: 'node --test' }], ['handoff', { command: 'node --test' }], ['handoff', { command: 'node --test' }],
    ['handoff', { command: 'none: no mutation gate' }], ['handoff', {}]]) {
    recorder.recordEvent({ story: 'tl-1', type, detail: 'Phase work done.', ...extra });
  }
  for (const event of recorder.pending()) recorder.ack(event.seq);
  assert.equal(story().phase, 'publishing');
  const launched = [];
  const center = await open({ launch: async input => { launched.push(input); return { session: input.session }; } });
  await requestStart('tl-1', 'Run Publishing in phase 8 of ai-sdlc.', Number(new URL(center.url).port));
  assert.deepEqual([launched.length, launched[0].phase, launched[0].worktree], [1, 'publishing', story().worktree]);
  assert.equal(story().worker.role, 'watcher');
  assert.equal(story().worker.session, launched[0].session);
});

function startFixture(t, harness = 'Claude Code', worktree) {
  const directory = mkdtempSync(join(tmpdir(), 'factory-launch-'));
  const dbPath = join(directory, 'stories.sqlite');
  const recorder = createConsoleService({ dbPath });
  const opened = [];
  const releasers = [];
  t.after(async () => {
    for (const release of releasers) release();
    for (const center of opened) await center.close();
    recorder.close();
    rmSync(directory, { recursive: true, force: true });
  });
  recorder.createStory({ story: 'tl-1', title: 'Add export', detail: 'Export selected rows.', branch: 'tl-1', harness, worktree: worktree ?? directory });
  const story = () => recorder.snapshot().find(item => item.id === 'tl-1');
  const history = () => recorder.store.history('tl-1');
  const wait = async (what, check) => {
    for (let waited = 0; !check(); waited += 20) {
      if (waited > 1500) throw new Error('Timed out waiting for ' + what + '.');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  };
  const open = async options => {
    const center = await start({ port: 0, dbPath, ...options });
    opened.push(center);
    return { center, port: Number(new URL(center.url).port) };
  };
  const spawned = (name = 'turn') => {
    let end;
    const ended = new Promise(resolve => { end = resolve; });
    return { pid: process.pid, log: join(directory, name + '.log'), ended, end, stop: async () => { end(null); } };
  };
  return { directory, dbPath, recorder, story, history, wait, open, spawned, releasers };
}

test('a Claude Code worker is assigned, and its turn recorded, before its program can read the story', async t => {
  const rig = startFixture(t);
  const seen = {};
  const { port } = await rig.open({ launch: async (input, options) => {
    seen.input = input;
    seen.assigned = rig.story().worker;
    options.onSpawn?.(rig.spawned());
    seen.turn = rig.story().worker?.turn;
    return { session: input.session, log: 'unused.log' };
  } });
  await requestStart('tl-1', 'Scout the repository.', port);
  assert.equal(typeof seen.input.session, 'string', 'the daemon chooses the Claude Code session id and hands it to the launch');
  assert.ok(seen.assigned, 'the assignment exists when the program is started');
  assert.equal(seen.assigned.session, seen.input.session);
  assert.equal(seen.turn?.pid, process.pid, 'the turn is recorded as soon as the program is spawned');
  assert.equal(rig.story().worker.session, seen.input.session);
  assert.equal(rig.history().filter(event => event.type === 'assign-worker').length, 1);
});

test('a kickoff that fails inside the settle releases its worker by jarvis, leaves no turn-ended and wakes nobody', async t => {
  const rig = startFixture(t);
  const failure = 'Claude Code ended its turn at once with an error (exit code 1).\nNot signed in.';
  let turn;
  const { port } = await rig.open({ launch: async (input, options) => {
    turn = rig.spawned();
    options.onSpawn?.(turn);
    throw new Error(failure);
  } });
  await assert.rejects(requestStart('tl-1', 'Scout the repository.', port), /ended its turn at once with an error/);
  assert.equal(rig.story().worker, undefined, 'no worker is left on the story');
  const release = rig.history().find(event => event.type === 'release-worker');
  assert.ok(release, 'the assignment is released');
  assert.equal(release.by, 'jarvis');
  assert.match(release.detail, /Not signed in/);
  turn.end(1);
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.ok(!rig.history().some(event => event.type === 'turn-ended'), 'the kickoff turn records no end when the start failed');
  assert.ok(!rig.recorder.pending().some(event => ['release-worker', 'turn-ended'].includes(event.type)), 'background Jarvis has nothing to be woken for');
});

test('after a failed start, a new start runs exactly one program', async t => {
  const rig = startFixture(t);
  let spawns = 0;
  let calls = 0;
  const { port } = await rig.open({ launch: async (input, options) => {
    calls += 1;
    options.onSpawn?.(rig.spawned('turn-' + calls));
    spawns += 1;
    if (calls === 1) throw new Error('Claude Code ended its turn at once with an error (exit code 1).');
    return { session: input.session, log: 'unused.log' };
  } });
  await assert.rejects(requestStart('tl-1', 'Scout.', port), /ended its turn at once/);
  await requestStart('tl-1', 'Scout again.', port);
  assert.equal(spawns, 2);
  assert.ok(rig.story().worker, 'the second start has its worker');
  assert.equal(rig.history().filter(event => event.type === 'assign-worker').length, 2);
  assert.equal(rig.history().filter(event => event.type === 'release-worker').length, 1);
});

test('a manual testing start assigns after its kickoff is prepared, sends the test author kickoff, and blocks the story after the release when the start fails', async t => {
  const { start: open, recorder, story } = approvedFixture(t, 'Claude Code');
  const seen = {};
  const center = await open({ launch: async (input, options) => {
    seen.prompt = input.prompt;
    seen.worker = story().worker;
    options.onSpawn?.({ pid: process.pid, log: 'unused.log', ended: new Promise(() => {}), stop: async () => {} });
    throw new Error('Not signed in.');
  } });
  recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  await assert.rejects(requestStart('tl-1', 'Write the tests.', Number(new URL(center.url).port)), /Not signed in/);
  assert.match(seen.prompt, /independent test author/, 'the testing kickoff is still sent');
  assert.equal(seen.worker?.role, 'tester', 'the tester is assigned by the time its program starts');
  const history = recorder.store.history('tl-1');
  const release = history.find(event => event.type === 'release-worker');
  const blocked = history.find(event => event.type === 'blocked');
  assert.ok(release && blocked, 'the worker is released and the story blocked');
  assert.ok(release.seq < blocked.seq, 'the release comes before the blocker');
  assert.match(blocked.detail, /Not signed in/);
  assert.equal(story().worker, undefined);
});

test('a start whose kickoff cannot be prepared, or whose worktree is missing, records no assignment and spawns nothing', async t => {
  const missing = startFixture(t, 'Claude Code', join(tmpdir(), 'factory-launch-no-such-worktree-' + process.pid));
  let launched = 0;
  const first = await missing.open({ launch: async () => { launched += 1; return { session: 'x' }; } });
  await assert.rejects(requestStart('tl-1', 'Scout.', first.port), /does not exist/);
  assert.equal(launched, 0);
  assert.ok(!missing.history().some(event => event.type === 'assign-worker'));

  const { start: open, recorder, story } = approvedFixture(t, 'Claude Code');
  const center = await open({ launch: async () => { launched += 1; return { session: 'y' }; } });
  recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  recorder.recordEvent({ story: 'tl-1', type: 'activity', detail: 'Starting an independent Bruce Banner session after plan approval. Approval event 1.' });
  await assert.rejects(requestStart('tl-1', 'Write the tests.', Number(new URL(center.url).port)), /earlier start was interrupted/);
  assert.equal(launched, 0);
  assert.equal(story().worker, undefined);
  assert.ok(!recorder.store.history('tl-1').some(event => event.type === 'assign-worker'));
});

test('a Codex worker is assigned provisionally before its program starts, and gets its session when Codex prints it', async t => {
  const rig = startFixture(t, 'Codex');
  const asked = [];
  const gate = {};
  gate.held = new Promise(resolve => { gate.open = resolve; });
  const seen = {};
  const { center, port } = await rig.open({ ran: (harness, session) => { asked.push(harness + ' ' + session); }, launch: async (input, options) => {
    seen.input = input;
    seen.assigned = rig.story().worker;
    options.onSpawn?.(rig.spawned());
    await gate.held;
    options.onSession?.('0199-real');
    return { session: '0199-real', log: 'unused.log' };
  } });
  const starting = requestStart('tl-1', 'Scout the repository.', port);
  rig.releasers.push(() => gate.open());
  await rig.wait('the provisional assignment', () => rig.story().worker);
  assert.equal(rig.story().worker.session, undefined, 'Codex has no session id yet');
  assert.equal(seen.input.session, undefined, 'Codex cannot be given a session id');
  await rig.wait('the turn at spawn', () => rig.story().worker?.turn);
  await fetch(center.url + 'api/stories').then(response => response.json());
  assert.deepEqual(asked, [], 'the model a worker ran on is not looked up for a session that is not known');
  gate.open();
  await starting;
  assert.equal(rig.story().worker.session, '0199-real');
  const kinds = rig.history().map(event => event.type);
  assert.ok(kinds.indexOf('worker-session') >= 0 && kinds.indexOf('worker-session') < kinds.indexOf('assign-worker'), kinds.join(', '));
  assert.ok(!rig.recorder.pending().some(event => event.type === 'worker-session'), 'the session is not news');
});

test('a Codex start that reports no session releases its provisional worker by jarvis and returns the error', async t => {
  const rig = startFixture(t, 'Codex');
  const message = 'Codex did not report a session id, so its process 4242 was stopped. See codex.log.';
  const { port } = await rig.open({ launch: async (input, options) => {
    options.onSpawn?.(rig.spawned());
    throw new Error(message);
  } });
  await assert.rejects(requestStart('tl-1', 'Scout the repository.', port), /did not report a session id, so its process 4242 was stopped/);
  assert.equal(rig.story().worker, undefined);
  const release = rig.history().find(event => event.type === 'release-worker');
  assert.equal(release?.by, 'jarvis');
  assert.match(release.detail, /did not report a session id/);
  assert.ok(!rig.history().some(event => ['worker-session', 'turn-ended'].includes(event.type)));
  assert.ok(!rig.recorder.pending().some(event => ['release-worker', 'turn-ended'].includes(event.type)));
});

function decisionDuringStart(t, { fails }) {
  const rig = startFixture(t, 'Codex');
  const sent = [];
  const woken = [];
  const gate = {};
  gate.held = new Promise(resolve => { gate.open = resolve; });
  const adapters = loadAdapters({ Codex: { workers: 'command-line' } }, message => sent.push(message));
  const launch = async (input, options) => {
    if (input.phase === 'coordinator') {
      woken.push(input);
      return { session: 'jarvis-1', log: 'unused.log' };
    }
    options.onSpawn?.(rig.spawned());
    await gate.held;
    if (fails) throw new Error('Codex did not report a session id, so its process 4242 was stopped. See codex.log.');
    options.onSession?.('0199-real');
    return { session: '0199-real', log: 'unused.log' };
  };
  return { ...rig, sent, woken, gate, adapters, launch };
}

test('an answer recorded while a Codex start has no session yet waits for the session and is delivered to it, without waking Jarvis', async t => {
  const rig = decisionDuringStart(t, { fails: false });
  const question = rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  rig.recorder.ack(question.seq);
  const { port } = await rig.open({ launch: rig.launch, adapters: rig.adapters, quietMs: 60 });
  const starting = requestStart('tl-1', 'Scout the repository.', port);
  rig.releasers.push(() => rig.gate.open());
  await rig.wait('the provisional assignment', () => rig.story().worker);
  const answer = rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 0 });
  const delivery = requestDelivery('tl-1', port);
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(rig.sent.length, 0, 'nothing is sent before there is a session to resume');
  assert.equal(rig.woken.length, 0, 'Jarvis is not woken for a decision the worker is about to take');
  rig.gate.open();
  await starting;
  assert.deepEqual(await delivery, { story: 'tl-1', seqs: [answer.seq], told: 'worker' });
  assert.deepEqual([rig.sent.length, rig.sent[0].session], [1, '0199-real']);
  assert.equal(rig.woken.length, 0);
});

test('an answer recorded while a Codex start that then fails has no session stays pending and takes the no-worker path', async t => {
  const rig = decisionDuringStart(t, { fails: true });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  const { port } = await rig.open({ launch: rig.launch, adapters: rig.adapters, quietMs: 60000 });
  const starting = requestStart('tl-1', 'Scout the repository.', port).catch(error => error);
  rig.releasers.push(() => rig.gate.open());
  await rig.wait('the provisional assignment', () => rig.story().worker);
  const answer = rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 0 });
  const delivery = requestDelivery('tl-1', port);
  rig.gate.open();
  assert.match((await starting).message, /did not report a session id/);
  const result = await delivery;
  assert.notEqual(result.told, 'worker');
  assert.equal(rig.sent.length, 0);
  assert.ok(rig.recorder.pending().some(event => event.seq === answer.seq), 'the decision stays pending');
  assert.equal(rig.story().worker, undefined);
});

function directStart(t, harness) {
  const directory = mkdtempSync(join(tmpdir(), 'factory-direct-'));
  const service = createConsoleService({ dbPath: join(directory, 'stories.sqlite') });
  t.after(() => {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  service.createStory({ story: 'tl-1', title: 'Add export', detail: 'Export selected rows.', branch: 'tl-1', harness, worktree: directory });
  const supervisor = createSupervisor({ service, log: () => {} });
  const story = () => service.snapshot().find(item => item.id === 'tl-1');
  const history = () => service.store.history('tl-1');
  const start = (launch, { within = 1500 } = {}) => {
    let timer;
    const timeout = new Promise(resolve => { timer = setTimeout(() => resolve('hung'), within); });
    const starting = startStoryWorker({ story: 'tl-1', prompt: 'Scout the repository.' }, { service, supervisor, launch }).then(() => 'started', error => error);
    return Promise.race([starting, timeout]).finally(() => clearTimeout(timer));
  };
  return { directory, story, history, start };
}

test('a failed start whose process cannot be stopped is reported at once and keeps its worker assigned', async t => {
  const rig = directStart(t, 'Claude Code');
  const outcome = await rig.start(async (input, options) => {
    options.onSpawn({ pid: process.pid, log: join(rig.directory, 'turn.log'), ended: new Promise(() => {}), stop: async () => false });
    throw new Error('Claude Code ended its turn at once with an error (exit code 1).');
  });
  assert.ok(outcome instanceof Error, 'the start waited for a process that will not exit: ' + outcome);
  assert.match(outcome.message, /ended its turn at once with an error/);
  assert.equal(outcome.status, 502);
  assert.ok(rig.story().worker, 'the worker may still be running, so it stays assigned');
  assert.ok(!rig.history().some(event => event.type === 'release-worker'));
});

function silentCodex(t, stopped) {
  const rig = directStart(t, 'Codex');
  const env = { AI_SDLC_HOME: join(rig.directory, 'home') };
  const stops = [];
  const spawnProcess = () => {
    const child = new EventEmitter();
    child.pid = 4242;
    child.stdin = { on: () => child.stdin, end: () => {} };
    setImmediate(() => child.emit('spawn'));
    return child;
  };
  const stopProcess = async child => {
    stops.push(child.pid);
    return stopped;
  };
  const launch = (input, options) => startWorker(input, { ...options, env, spawnProcess, stopProcess, settings: { permissions: 'restricted', tools: [] }, waitMs: 50, settleMs: 0 });
  return { ...rig, stops, launch };
}

test('a Codex start that prints no session id is stopped once, and its worker is released as stopped', async t => {
  const rig = silentCodex(t, true);
  const outcome = await rig.start(rig.launch);
  assert.ok(outcome instanceof Error, String(outcome));
  assert.match(outcome.message, /did not report a session id, so its process 4242 was stopped/);
  assert.deepEqual(rig.stops, [4242], 'the process is stopped by the adapter and not again by the daemon');
  assert.equal(rig.story().worker, undefined);
  const release = rig.history().find(event => event.type === 'release-worker');
  assert.equal(release?.by, 'jarvis');
  assert.match(release.detail, /was stopped/);
});

test('a Codex start that prints no session id and cannot be stopped is asked to stop once, and its worker stays assigned', async t => {
  const rig = silentCodex(t, false);
  const outcome = await rig.start(rig.launch);
  assert.deepEqual(rig.stops, [4242], 'the process is asked to stop once');
  assert.ok(outcome instanceof Error, 'the start waited for a process that will not exit: ' + outcome);
  assert.match(outcome.message, /may still be running after being asked to stop/);
  assert.ok(rig.story().worker, 'the worker stays assigned');
  assert.ok(!rig.history().some(event => event.type === 'release-worker'));
});

function flakyStart(t, harness, fails) {
  const directory = mkdtempSync(join(tmpdir(), 'factory-flaky-'));
  const real = createConsoleService({ dbPath: join(directory, 'stories.sqlite') });
  t.after(() => {
    real.close();
    rmSync(directory, { recursive: true, force: true });
  });
  real.createStory({ story: 'tl-1', title: 'Add export', detail: 'Export selected rows.', branch: 'tl-1', harness, worktree: directory });
  const service = Object.assign(Object.create(real), { recordEvent: event => {
    fails(event);
    return real.recordEvent(event);
  } });
  const supervisor = createSupervisor({ service, log: () => {} });
  const story = () => real.snapshot().find(item => item.id === 'tl-1');
  const history = () => real.store.history('tl-1');
  const start = launch => startStoryWorker({ story: 'tl-1', prompt: 'Scout the repository.' }, { service, supervisor, launch }).then(result => result, error => error);
  return { directory, story, history, start };
}

const changed = () => Object.assign(new Error('Story changed while the event was being recorded. Read it again.'), { status: 409 });

test('a failed start releases its worker even when the first release write hits a Story changed conflict', async t => {
  let conflicts = 0;
  const rig = flakyStart(t, 'Claude Code', event => {
    if (event.type === 'release-worker' && conflicts === 0) {
      conflicts += 1;
      throw changed();
    }
  });
  const outcome = await rig.start(async (input, options) => {
    options.onSpawn({ pid: process.pid, log: join(rig.directory, 'turn.log'), ended: new Promise(() => {}), stop: async () => {} });
    throw new Error('Claude Code ended its turn at once with an error (exit code 1).');
  });
  assert.ok(outcome instanceof Error);
  assert.equal(conflicts, 1, 'the release write met the conflict once');
  assert.equal(rig.story().worker, undefined, 'the stopped worker is released after the retry');
  assert.equal(rig.history().filter(event => event.type === 'release-worker').length, 1);
});

test('a Codex start whose turn could not be recorded and whose process cannot be stopped does not leave an unreachable worker assigned', async t => {
  let failing = true;
  const rig = flakyStart(t, 'Codex', event => {
    if (event.type === 'turn-started' && failing) {
      failing = false;
      throw new Error('database is locked');
    }
  });
  const outcome = await rig.start(async (input, options) => {
    options.onSpawn({ pid: process.pid, log: join(rig.directory, 'turn.log'), ended: new Promise(() => {}), stop: async () => false });
    throw Object.assign(new Error('Codex did not report a session id, and its process may still be running after being asked to stop.'), { stopped: false });
  });
  assert.ok(outcome instanceof Error, String(outcome));
  assert.equal(rig.story().worker, undefined, 'no turn and no session were recorded, so nothing could ever end or release this assignment');
  assert.ok(rig.history().some(event => event.type === 'release-worker'));
  const again = await rig.start(async (input, options) => {
    options.onSpawn({ pid: process.pid, log: join(rig.directory, 'turn-2.log'), ended: new Promise(() => {}), stop: async () => {} });
    return { session: '0199-next', log: 'unused.log' };
  });
  assert.ok(!(again instanceof Error), 'the next start is not refused: ' + again?.message);
  assert.equal(rig.story().worker.session, '0199-next');
});

test('a Codex session write that keeps hitting Story changed does not fail the start, leaves the worker assigned without a session, and the log fills it later', async t => {
  let failing = true;
  const rig = flakyStart(t, 'Codex', event => {
    if (event.type === 'worker-session' && failing) throw changed();
  });
  let end;
  const ended = new Promise(resolve => { end = resolve; });
  const log = join(rig.directory, 'turn.log');
  writeFileSync(log, '{"type":"thread.started","thread_id":"0199-later"}\n');
  const outcome = await rig.start(async (input, options) => {
    options.onSpawn({ pid: process.pid, log, ended, stop: async () => {} });
    return { session: '0199-later', log };
  });
  assert.ok(!(outcome instanceof Error), 'the start succeeds: ' + outcome?.message);
  assert.equal(outcome.session, '0199-later');
  assert.ok(rig.story().worker, 'the worker stays assigned');
  assert.equal(rig.story().worker.session, undefined);
  failing = false;
  end(0);
  for (let waited = 0; rig.story().worker?.session === undefined && waited < 1500; waited += 20) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(rig.story().worker?.session, '0199-later');
});

const brokenProfile = '{ "workerPermissions": "unrestricted", }';

function profileHome(t, text) {
  const directory = folder(t);
  if (text !== undefined) writeFileSync(join(directory, 'profile.json'), text);
  return { env: { AI_SDLC_HOME: directory }, path: join(directory, 'profile.json') };
}

test('a start with a profile that does not parse spawns no program and releases its worker with the path and parse error', async t => {
  const rig = directStart(t, 'Claude Code');
  const { env, path } = profileHome(t, brokenProfile);
  const spawned = [];
  const spawnProcess = (command, args) => { spawned.push([command, args]); throw new Error('a program was started'); };
  const outcome = await rig.start((input, options) => startWorker(input, { ...options, spawnProcess, settings: workerSettings(env) }));
  assert.ok(outcome instanceof Error, 'the start did not fail: ' + outcome);
  assert.equal(outcome.status, 502);
  assert.ok(outcome.message.includes(path), outcome.message);
  assert.match(outcome.message, /is not valid JSON/);
  assert.deepEqual(spawned, [], 'no program was started on guessed settings');
  const release = rig.history().find(event => event.type === 'release-worker');
  assert.ok(release, 'the assignment is released');
  assert.ok(release.detail.includes(path) && /is not valid JSON/.test(release.detail), release.detail);
  assert.equal(rig.story().worker, undefined);
});

test('the dashboard still loads with a profile that does not parse, on default tiers and no models, and says why', async t => {
  const { env, path } = profileHome(t, brokenProfile);
  const center = await start({ port: 0, dbPath: join(folder(t), 'stories.sqlite'), models: () => modelPlan(workerSettings(env)) });
  try {
    const response = await fetch(center.url + 'api/meta');
    assert.equal(response.status, 200);
    const meta = await response.json();
    assert.ok(meta.roles && meta.phases && meta.columns, 'roles, phases and columns are served');
    assert.deepEqual(meta.phaseTiers, modelPlan(workerSettings(profileHome(t).env)).phaseTiers);
    assert.deepEqual(Object.values(meta.models ?? {}).filter(models => Object.keys(models).length), [], 'no model is named');
    assert.ok(meta.profileProblem.includes(path), meta.profileProblem);
    assert.match(meta.profileProblem, /is not valid JSON/);
  } finally {
    await center.close();
  }
});

test('the dashboard carries no profile problem for a valid or a missing profile, and drops it once the file is fixed', async t => {
  const { env, path } = profileHome(t, brokenProfile);
  const center = await start({ port: 0, dbPath: join(folder(t), 'stories.sqlite'), models: () => modelPlan(workerSettings(env)) });
  try {
    const meta = () => fetch(center.url + 'api/meta').then(response => response.json());
    assert.ok((await meta()).profileProblem);
    writeFileSync(path, JSON.stringify({ models: { codex: { deep: 'big' } } }));
    const fixed = await meta();
    assert.equal(fixed.profileProblem, undefined);
    assert.deepEqual(fixed.models.codex, { deep: 'big' });
    rmSync(path);
    assert.equal((await meta()).profileProblem, undefined);
  } finally {
    await center.close();
  }
});

const gitIn = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Factory Test', '-c', 'user.email=factory-test@example.invalid',
  '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function commitIn(checkout, folderName, text = uuid()) {
  mkdirSync(join(checkout, folderName), { recursive: true });
  writeFileSync(join(checkout, folderName, 'file.txt'), text);
  gitIn(checkout, 'add', '-A');
  gitIn(checkout, 'commit', '-q', '-m', 'change ' + folderName);
  return gitIn(checkout, 'rev-parse', 'HEAD');
}

const opened = new WeakMap();

function heldFolder(t) {
  if (!opened.has(t)) {
    const held = { centers: [], folders: [] };
    opened.set(t, held);
    t.after(async () => {
      await Promise.all(held.centers.map(center => center.close()));
      for (const each of held.folders) rmSync(each, { recursive: true, force: true, maxRetries: 5 });
    });
  }
  const directory = mkdtempSync(join(tmpdir(), 'factory-stale-'));
  opened.get(t).folders.push(directory);
  return directory;
}

function tempCheckout(t) {
  const checkout = heldFolder(t);
  gitIn(checkout, 'init', '-q', '-b', 'main');
  for (const name of ['command-center', 'mission-console', 'docs']) commitIn(checkout, name);
  return { checkout, head: gitIn(checkout, 'rev-parse', 'HEAD') };
}

function originAhead(checkout, ...folders) {
  const base = gitIn(checkout, 'rev-parse', 'HEAD');
  for (const name of folders) commitIn(checkout, name);
  gitIn(checkout, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  gitIn(checkout, 'reset', '-q', '--hard', base);
}

async function watched(t, checkout, options = { codeCheckMs: 0 }) {
  const home = heldFolder(t);
  const center = await start({ port: 0, dbPath: join(home, 'stories.sqlite'), models: () => ({}), checkout, ...options });
  opened.get(t).centers.push(center);
  const meta = () => fetch(center.url + 'api/meta').then(response => response.json());
  const until = async (what, check, limit = 5000) => {
    const deadline = Date.now() + limit;
    let last;
    do {
      last = await meta();
      if (check(last.codeNotice)) return last;
      await sleep(50);
    } while (Date.now() < deadline);
    assert.fail('Timed out waiting for ' + what + '. Last codeNotice: ' + JSON.stringify(last.codeNotice));
  };
  const settled = async () => {
    for (let read = 0; read < 4; read++) {
      await meta();
      await sleep(250);
    }
    return meta();
  };
  return { meta, until, settled };
}

const startedAt = /\(started [A-Z][a-z]{2} \d{1,2}, \d{2}:\d{2}\)/;
const restart = /Restart it to load the change\./;
const behind = /behind origin\/main/;

test('a commit to the code after start is shown with the start commit, the start time and the folder, until the checkout is back', async t => {
  const { checkout, head } = tempCheckout(t);
  const clock = date => Object.fromEntries(new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(date).map(part => [part.type, part.value]));
  const stamp = date => { const part = clock(date); return `(started ${part.month} ${part.day}, ${part.hour}:${part.minute})`; };
  const before = new Date();
  const center = await watched(t, checkout);
  const after = new Date();
  assert.equal((await center.meta()).codeNotice, undefined);
  commitIn(checkout, 'command-center');
  const { codeNotice } = await center.until('the stale notice', notice => restart.test(notice));
  assert.ok(codeNotice.startsWith('This Command Center runs ' + head.slice(0, 7) + ' (started '), codeNotice);
  assert.match(codeNotice, startedAt);
  assert.ok([stamp(before), stamp(after)].some(each => codeNotice.includes(each)), codeNotice);
  assert.match(codeNotice, /Its checkout has newer code in command-center\/\. Restart it to load the change\./);
  assert.doesNotMatch(codeNotice, behind);
  gitIn(checkout, 'reset', '-q', '--hard', head);
  await center.until('the notice to clear', notice => notice === undefined);
});

test('a code folder added or removed after start counts as a change', async t => {
  const { checkout } = tempCheckout(t);
  const center = await watched(t, checkout);
  commitIn(checkout, 'adapters');
  await center.until('the added folder', notice => /newer code in adapters\/\./.test(notice));
  gitIn(checkout, 'rm', '-q', '-r', 'mission-console');
  gitIn(checkout, 'commit', '-q', '-m', 'remove mission-console');
  const { codeNotice } = await center.until('the removed folder', notice => /mission-console\//.test(notice));
  assert.match(codeNotice, /newer code in mission-console\/ and adapters\/\. Restart/);
  commitIn(checkout, 'command-center');
  await center.until('three folders', notice => /newer code in command-center\/, mission-console\/ and adapters\/\. Restart/.test(notice));
});

test('a root file that only has the name of a code folder is not newer code', async t => {
  const { checkout } = tempCheckout(t);
  const center = await watched(t, checkout);
  writeFileSync(join(checkout, 'adapters'), 'a file, not a folder');
  gitIn(checkout, 'add', '-A');
  gitIn(checkout, 'commit', '-q', '-m', 'add a file named adapters');
  assert.equal((await center.settled()).codeNotice, undefined);
});

test('commits to other folders and uncommitted edits add no notice, and a later code commit does', async t => {
  const { checkout } = tempCheckout(t);
  const center = await watched(t, checkout);
  commitIn(checkout, 'docs');
  commitIn(checkout, 'skills');
  writeFileSync(join(checkout, 'command-center', 'file.txt'), 'edited, not committed');
  writeFileSync(join(checkout, 'mission-console', 'new.txt'), 'staged, not committed');
  gitIn(checkout, 'add', 'mission-console/new.txt');
  assert.equal((await center.settled()).codeNotice, undefined);
  gitIn(checkout, 'commit', '-q', '-a', '-m', 'commit the edits');
  await center.until('the stale notice', notice => restart.test(notice));
});

test('a checkout behind origin/main in the code is told how many commits and where, until the ref is gone', async t => {
  const { checkout } = tempCheckout(t);
  originAhead(checkout, 'adapters', 'adapters', 'docs');
  commitIn(checkout, 'docs', 'a local commit, so the checkout has diverged');
  const center = await watched(t, checkout);
  const { codeNotice } = await center.meta();
  assert.match(codeNotice ?? '', /^The checkout is 2 commits behind origin\/main in adapters\/\. Pull, then restart\.$/);
  gitIn(checkout, 'update-ref', '-d', 'refs/remotes/origin/main');
  await center.until('the behind line to clear', notice => notice === undefined);
});

test('with no origin/main ref there is no behind line, and a code commit still shows as stale only', async t => {
  const { checkout } = tempCheckout(t);
  const center = await watched(t, checkout);
  assert.equal((await center.settled()).codeNotice, undefined);
  commitIn(checkout, 'command-center');
  const { codeNotice } = await center.until('the stale notice', notice => restart.test(notice));
  assert.doesNotMatch(codeNotice, behind);
});

test('a stale daemon on a checkout behind origin/main shows both lines as two paragraphs', async t => {
  const { checkout } = tempCheckout(t);
  const center = await watched(t, checkout);
  commitIn(checkout, 'command-center');
  originAhead(checkout, 'mission-console');
  const { codeNotice } = await center.until('both lines', notice => restart.test(notice) && behind.test(notice));
  const lines = codeNotice.split('\n\n');
  assert.equal(lines.length, 2, codeNotice);
  assert.match(lines[0], /newer code in command-center\/\. Restart it to load the change\.$/);
  assert.match(lines[1], /^The checkout is 1 commit behind origin\/main in mission-console\/\. Pull, then restart\.$/);
});

test('guard: current code level with or ahead of origin/main has no notice', async t => {
  const { checkout } = tempCheckout(t);
  gitIn(checkout, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const level = await watched(t, checkout);
  assert.equal((await level.settled()).codeNotice, undefined);
  commitIn(checkout, 'command-center');
  const ahead = await watched(t, checkout);
  assert.equal((await ahead.settled()).codeNotice, undefined);
});

test('guard: a folder that is not a git checkout at start serves the dashboard and never shows a notice', async t => {
  const checkout = heldFolder(t);
  const center = await watched(t, checkout);
  const first = await center.meta();
  assert.ok(first.phases);
  assert.equal(first.codeNotice, undefined);
  gitIn(checkout, 'init', '-q', '-b', 'main');
  commitIn(checkout, 'command-center');
  originAhead(checkout, 'command-center');
  assert.equal((await center.settled()).codeNotice, undefined);
});

test('a profile that does not parse and a stale checkout are both reported', async t => {
  const { env } = profileHome(t, brokenProfile);
  const { checkout } = tempCheckout(t);
  const center = await watched(t, checkout, { codeCheckMs: 0, models: () => modelPlan(workerSettings(env)) });
  commitIn(checkout, 'command-center');
  const meta = await center.until('the stale notice', notice => restart.test(notice));
  assert.match(meta.profileProblem, /is not valid JSON/);
});

for (const [name, options] of [['the default interval', {}], ['a long interval', { codeCheckMs: 3600000 }]]) {
  test('the first read has the check made at start, and reads within ' + name + ' do not check again', async t => {
    const { checkout } = tempCheckout(t);
    originAhead(checkout, 'adapters');
    const center = await watched(t, checkout, options);
    const first = (await center.meta()).codeNotice;
    assert.match(first ?? '', behind);
    commitIn(checkout, 'command-center');
    assert.equal((await center.settled()).codeNotice, first);
  });
}

test('the check runs again once the interval has passed', async t => {
  const { checkout } = tempCheckout(t);
  const center = await watched(t, checkout, { codeCheckMs: 2000 });
  commitIn(checkout, 'command-center');
  assert.equal((await center.meta()).codeNotice, undefined);
  assert.equal((await center.meta()).codeNotice, undefined);
  await center.until('the next check', notice => restart.test(notice), 8000);
});

test('the check is due as soon as the whole interval has passed', async t => {
  const { checkout } = tempCheckout(t);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const center = await watched(t, checkout, { codeCheckMs: 1000 });
  commitIn(checkout, 'command-center');
  now += 1000;
  let notice;
  for (let read = 0; read < 100 && !notice; read++) {
    notice = (await center.meta()).codeNotice;
    await sleep(50);
  }
  assert.match(notice ?? '', restart);
});

test('a checkout that git cannot be started in leaves the notice unset and the start continues', async t => {
  const dbPath = join(heldFolder(t), 'stories.sqlite');
  const checkout = 'not' + String.fromCharCode(0) + 'a-folder';
  const center = await start({ port: 0, dbPath, models: () => ({}), checkout, codeCheckMs: 0 });
  const meta = () => fetch(center.url + 'api/meta').then(response => response.json());
  try {
    assert.equal((await meta()).codeNotice, undefined);
    assert.equal((await meta()).codeNotice, undefined);
  } finally {
    await center.close();
  }
});

const queuedWithin = (promise, ms = 1500) => Promise.race([promise, new Promise(resolve => setTimeout(() => resolve('held'), ms))]);
const patiently = async (what, check, limit = 12000) => {
  for (let waited = 0; !check(); waited += 25) {
    if (waited > limit) throw new Error('Timed out waiting for ' + what + '.');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
};

function runningTurn(t, recorder, { ms = 2500, session = 'old-worker', release = true } = {}) {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, ' + ms + ')'], { stdio: 'ignore' });
  t.after(() => child.kill());
  recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session });
  const assignment = recorder.snapshot().find(item => item.id === 'tl-1').worker.id;
  recorder.recordEvent({ story: 'tl-1', type: 'turn-started', assignment, pid: child.pid, log: 'old-worker.log' });
  if (release) recorder.recordEvent({ story: 'tl-1', type: 'release-worker', assignment, detail: 'Finished; the process is still ending.' });
  return child;
}

const queuedKickoff = 'Scout the repository.';
const quietLaunch = (rig, launched = []) => async (input, options) => {
  launched.push(input);
  options.onSpawn?.(rig.spawned('turn-' + launched.length));
  return { session: input.session, log: 'unused.log' };
};

test('a start behind a running turn replies queued at once with that turn, and the worker starts when the turn ends', async t => {
  const rig = startFixture(t);
  const launched = [];
  const { port } = await rig.open({ launch: quietLaunch(rig, launched) });
  const child = runningTurn(t, rig.recorder);
  const reply = await queuedWithin(requestStart('tl-1', queuedKickoff, port));
  assert.deepEqual(reply, { story: 'tl-1', queued: true, behind: { pid: child.pid } });
  assert.equal(child.exitCode, null, 'the reply came while the turn was still running');
  assert.deepEqual(launched, [], 'nothing launched yet');
  assert.equal(rig.story().worker, undefined, 'no assignment yet');
  await patiently('the worker to start', () => launched.length === 1 && rig.story().worker);
  assert.equal(rig.history().filter(event => event.type === 'assign-worker').length, 2, 'the old worker and the queued one');
  assert.equal(launched[0].prompt, queuedKickoff);
});

test('a second start while one is queued is refused with the queued wording and launches nothing, and one that is launching keeps the in-progress wording', async t => {
  const rig = startFixture(t);
  const launched = [];
  let open;
  const gate = new Promise(resolve => { open = resolve; });
  const { port } = await rig.open({ launch: async (input, options) => {
    launched.push(input);
    options.onSpawn?.(rig.spawned('turn-' + launched.length));
    await gate;
    return { session: input.session, log: 'unused.log' };
  } });
  rig.releasers.push(() => open());
  const child = runningTurn(t, rig.recorder);
  const first = await queuedWithin(requestStart('tl-1', queuedKickoff, port));
  assert.equal(first.queued, true);
  const refusal = await queuedWithin(requestStart('tl-1', 'A different kickoff.', port).then(() => 'started', error => error.message));
  assert.equal(refusal, 'A worker start for tl-1 is already queued behind the running turn (pid ' + child.pid + '). This kickoff was not used. ' +
    'When that turn ends the daemon records assign-worker; deliver further instructions to that worker.');
  assert.deepEqual(launched, []);
  await patiently('the queued start to launch', () => launched.length === 1);
  const launching = await queuedWithin(requestStart('tl-1', 'A third kickoff.', port).then(() => 'started', error => error.message));
  assert.match(launching, /already in progress/);
  open();
  await patiently('the worker', () => rig.story().worker?.session);
  assert.equal(launched.length, 1, 'only the first kickoff ran');
  assert.equal(launched[0].prompt, queuedKickoff);
});

test('a start the daemon refuses at once is refused at once while a turn of the story is running', async t => {
  const rig = startFixture(t);
  const { port } = await rig.open({ launch: quietLaunch(rig) });
  runningTurn(t, rig.recorder, { ms: 4000 });
  const refused = request => queuedWithin(request.then(() => 'started', error => error.message), 1000);
  assert.match(await refused(requestStart('tl-1', '   ', port)), /Send the kickoff prompt/);
  assert.match(await refused(requestStart('no-such', queuedKickoff, port)), /does not exist/);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'blocked', detail: 'Needs a token.' });
  assert.match(await refused(requestStart('tl-1', queuedKickoff, port)), /Resolve the story blocker/);
});

test('a queued start whose launch fails after the turn ends releases its worker by jarvis with the queued failure detail', async t => {
  const rig = startFixture(t);
  const { port } = await rig.open({ launch: async () => { throw new Error('Not signed in'); } });
  runningTurn(t, rig.recorder);
  assert.equal((await queuedWithin(requestStart('tl-1', queuedKickoff, port))).queued, true);
  await patiently('the failed start to be released', () => rig.history().filter(event => event.type === 'release-worker').length === 2);
  const release = rig.history().filter(event => event.type === 'release-worker').at(0);
  assert.equal(release.by, 'jarvis');
  assert.equal(release.detail, 'A queued start failed after the running turn ended: Not signed in.');
  assert.equal(rig.story().worker, undefined);
});

test('a queued start refused before it is assigned records the refusal as activity, and assigns nobody', async t => {
  const rig = startFixture(t, 'Claude Code', join(tmpdir(), 'factory-queued-no-such-worktree-' + process.pid));
  const launched = [];
  const { port } = await rig.open({ launch: quietLaunch(rig, launched) });
  runningTurn(t, rig.recorder);
  assert.equal((await queuedWithin(requestStart('tl-1', queuedKickoff, port))).queued, true);
  await patiently('the refusal to be recorded', () => rig.history().some(event => event.type === 'activity' && /^A queued start was refused when the running turn ended: /.test(event.detail)));
  const activity = rig.history().find(event => event.type === 'activity' && /^A queued start was refused/.test(event.detail));
  assert.match(activity.detail, /does not exist/);
  assert.equal(rig.history().filter(event => event.type === 'assign-worker').length, 1, 'only the old worker was ever assigned');
  assert.deepEqual(launched, []);
});

test('a queued start refused after another worker was assigned is only logged by the daemon', async t => {
  const logged = [];
  t.mock.method(console, 'error', (...parts) => { logged.push(parts.join(' ')); });
  const rig = startFixture(t);
  const launched = [];
  const { port } = await rig.open({ launch: quietLaunch(rig, launched) });
  runningTurn(t, rig.recorder, { ms: 2000 });
  assert.equal((await queuedWithin(requestStart('tl-1', queuedKickoff, port))).queued, true);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'someone-else' });
  await patiently('the daemon to log the refusal', () => logged.some(line => /already has a worker/.test(line)));
  assert.ok(!rig.history().some(event => event.type === 'activity' && /queued start was refused/.test(event.detail)), 'the store would refuse it without its assignment');
  assert.deepEqual(launched, []);
});

test('a queued start still waiting when the Command Center stops is recorded as refused, with no unhandled rejection', async t => {
  const failures = [];
  const listen = error => failures.push(error);
  process.on('unhandledRejection', listen);
  t.after(() => process.off('unhandledRejection', listen));
  const rig = startFixture(t);
  const launched = [];
  const center = await start({ port: 0, dbPath: rig.dbPath, launch: quietLaunch(rig, launched) });
  const port = Number(new URL(center.url).port);
  runningTurn(t, rig.recorder, { ms: 30000 });
  assert.equal((await queuedWithin(requestStart('tl-1', queuedKickoff, port))).queued, true);
  await center.close();
  const activity = rig.history().find(event => event.type === 'activity' && /^A queued start was refused when the running turn ended: /.test(event.detail));
  assert.ok(activity, 'the dropped start left a trace on the story');
  assert.match(activity.detail, /stopped/);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.deepEqual(failures, []);
  assert.deepEqual(launched, []);
});

test('a queued start whose failed process cannot be stopped records the failure as activity on its assignment', async t => {
  const rig = startFixture(t);
  const { port } = await rig.open({ launch: async (input, options) => {
    options.onSpawn?.({ pid: process.pid, log: 'unused.log', ended: new Promise(() => {}), stop: async () => false });
    throw new Error('Not signed in');
  } });
  runningTurn(t, rig.recorder);
  assert.equal((await queuedWithin(requestStart('tl-1', queuedKickoff, port))).queued, true);
  await patiently('the activity', () => rig.history().some(event => event.type === 'activity' && /may still be running/.test(event.detail)));
  const activity = rig.history().find(event => event.type === 'activity' && /may still be running/.test(event.detail));
  assert.equal(activity.detail, 'A queued start failed after the running turn ended and its process may still be running: Not signed in.');
  assert.equal(activity.worker.id, rig.story().worker.id, 'recorded on the assignment that was kept');
});

test('approving a plan while the planner turn still runs replies queued at once, and the test author starts when the turn ends', async t => {
  const { start: open, recorder, story } = approvedFixture(t, 'Claude Code');
  const launched = [];
  const center = await open({ launch: async (input, options) => {
    launched.push(input);
    options.onSpawn?.({ pid: process.pid, log: 'unused.log', ended: new Promise(() => {}), stop: async () => {} });
    return { session: input.session, log: 'unused.log' };
  } });
  const port = Number(new URL(center.url).port);
  recorder.recordEvent({ story: 'tl-1', type: 'replan', detail: 'Prepare the planner turn.' });
  const child = runningTurn(t, recorder, { session: 'planner' });
  recorder.recordEvent({ story: 'tl-1', type: 'plan', comparison: true, detail: 'Export selected rows; keep unselected rows private.' });
  const approval = recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  const reply = await queuedWithin(requestDelivery('tl-1', port));
  assert.deepEqual(reply, { story: 'tl-1', seqs: [approval.seq], told: 'queued', behind: { pid: child.pid } });
  assert.deepEqual(launched, []);
  await patiently('the test author to start', () => launched.length === 1 && story().worker?.role === 'tester');
  assert.match(launched[0].prompt, /Bruce Banner/);
});

test('an approval whose automatic test start joined a queued manual start is handed to the test author again by deliver after its turn ends without acknowledging it', async t => {
  const rig = carrying(t);
  const fixture = approvedFixture(t);
  const launched = [];
  const ends = [];
  const launch = async (input, options) => {
    launched.push(input);
    let end;
    const ended = new Promise(resolve => { end = resolve; });
    ends.push(end);
    options.onTurn({ session: 'test-author', pid: 92000, log: join(fixture.directory, 'kickoff.log'), ended });
    return { session: 'test-author' };
  };
  const center = await fixture.start({ launch, adapters: rig.adapters, quietMs: 60000 });
  const port = Number(new URL(center.url).port);
  const { recorder, story } = fixture;
  recorder.recordEvent({ story: 'tl-1', type: 'replan', detail: 'Prepare the planner turn.' });
  const planner = runningTurn(t, recorder, { session: 'planner', ms: 4000 });
  recorder.recordEvent({ story: 'tl-1', type: 'plan', comparison: true, detail: 'Export selected rows; keep unselected rows private.' });
  const response = await fetch(center.url + 'api/decision', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: center.url.slice(0, -1) },
    body: JSON.stringify({ story: 'tl-1', type: 'approve', planSeq: story().planSeq, revision: story().revision }),
  });
  assert.equal(response.status, 200);
  const approval = await response.json();
  assert.equal((await queuedWithin(requestStart('tl-1', queuedKickoff, port))).queued, true);
  assert.equal(planner.exitCode, null);
  await patiently('the test author to be assigned', () => launched.length === 1 && story().worker?.role === 'tester' && story().worker.session);
  assert.ok(launched[0].prompt.endsWith('\n\nAdditional coordinator handoff (within the approved tests-only boundary; this does not authorize implementation or a scope change):\n' + queuedKickoff),
    'the launched start is the queued manual one, which the automatic start joined');
  assert.deepEqual(await requestDelivery('tl-1', port), { story: 'tl-1', seqs: [], told: 'nobody' }, 'the joined turn is still running');
  assert.equal(rig.turns.length, 0);
  ends[0](1);
  await patiently('the end of the kickoff to be recorded', () => recorder.store.history('tl-1').some(event => event.type === 'turn-ended' && event.worker?.session === 'test-author'));
  assert.deepEqual(await requestDelivery('tl-1', port), { story: 'tl-1', seqs: [approval.seq], told: 'worker' });
  assert.deepEqual([launched.length, rig.turns.map(turn => turn.session)], [1, ['test-author']], 'one test author was launched, and it got one message');
});

test('an answer for a worker whose own turn is running is reported queued at once, and reaches the worker once when the turn ends', async t => {
  const rig = startFixture(t);
  const sent = [];
  const send = async (message, options) => {
    await options.after;
    sent.push({ session: message.session, at: Date.now() });
  };
  const adapters = loadAdapters({ 'Claude Code': { workers: 'command-line' } }, send);
  const { port } = await rig.open({ adapters, quietMs: 60000 });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  const child = runningTurn(t, rig.recorder, { ms: 2500, session: 'worker-1', release: false });
  const answer = rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 1 });
  const reply = await queuedWithin(requestDelivery('tl-1', port));
  assert.deepEqual(reply, { story: 'tl-1', seqs: [answer.seq], told: 'queued', behind: { pid: child.pid } });
  assert.equal(child.exitCode, null);
  assert.deepEqual(sent, [], 'the message waits for the turn');
  await patiently('the message to be sent', () => sent.length === 1);
  await new Promise(resolve => setTimeout(resolve, 1300));
  assert.deepEqual(sent.map(item => item.session), ['worker-1'], 'the worker received it once');
});

test('an answer routed to Jarvis behind a running turn is not reported queued', async t => {
  const rig = startFixture(t);
  const { port } = await rig.open({ launch: quietLaunch(rig), quietMs: 60000 });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  runningTurn(t, rig.recorder, { ms: 4000 });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 1 });
  const reply = await queuedWithin(requestDelivery('tl-1', port), 3000);
  assert.equal(reply.told, 'nobody');
  assert.match(reply.reason, /No worker is assigned to tl-1/);
});

test('with no turn running, start and deliver reply as before', async t => {
  const rig = startFixture(t);
  const launched = [];
  const { port } = await rig.open({ launch: quietLaunch(rig, launched) });
  const reply = await requestStart('tl-1', queuedKickoff, port);
  assert.equal(typeof reply.session, 'string');
  assert.equal(reply.queued, undefined);
  assert.equal(launched.length, 1);
});

function directQueued(t, { prepare, idle, record, queue, behind = 4242 } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'factory-direct-queued-'));
  const service = createConsoleService({ dbPath: join(directory, 'stories.sqlite') });
  t.after(() => {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  service.createStory({ story: 'tl-1', title: 'Add export', detail: 'Export selected rows.', branch: 'tl-1', harness: 'Claude Code', worktree: directory });
  const rig = { directory, story: () => service.snapshot().find(item => item.id === 'tl-1'), history: () => service.store.history('tl-1') };
  const real = createSupervisor({ service, log: () => {} });
  const supervisor = {
    ...real,
    waitingOn: () => behind,
    idle: async () => { idle?.(service); },
    record: event => { record?.(event); return real.record(event); },
  };
  const logged = [];
  t.mock.method(console, 'error', (...parts) => { logged.push(parts.join(' ')); });
  const begin = (launch = async () => ({}), view = service) => startStoryWorker({ story: 'tl-1', prompt: 'Scout the repository.', queue },
    { service: view, supervisor, launch, prepare }).then(() => 'started', error => error.message);
  const details = type => rig.history().filter(event => event.type === type).map(event => event.detail);
  return { ...rig, service, logged, begin, details };
}

const refusedPrefix = 'A queued start was refused when the running turn ended: ';
const failedPrefix = 'A queued start failed after the running turn ended: ';

test('a queued refusal reason ends in exactly one full stop', async t => {
  for (const [message, reason] of [['No kickoff', 'No kickoff.'], ['No approval.', 'No approval.'], ['.hidden file', '.hidden file.']]) {
    const rig = directQueued(t, { prepare: () => { throw new Error(message); } });
    assert.equal(await rig.begin(), message);
    assert.deepEqual(rig.details('activity'), [refusedPrefix + reason]);
  }
});

test('only a queued start marks and unmarks its queue', async t => {
  for (const [behind, expected] of [[4242, ['begin 4242', 'end']], [null, []]]) {
    const calls = [];
    const rig = directQueued(t, { behind: behind ?? undefined, queue: { begin: pid => calls.push('begin ' + pid), end: () => calls.push('end') } });
    if (behind === null) {
      await startStoryWorker({ story: 'tl-1', prompt: 'Go.', queue: { begin: () => calls.push('begin'), end: () => calls.push('end') } },
        { service: rig.service, supervisor: { waitingOn: () => undefined, idle: async () => {}, track: () => {} }, launch: async () => ({ session: 's' }) });
    } else await rig.begin(async () => ({ session: 's' }));
    assert.deepEqual(calls, expected);
  }
});

test('a queued refusal after another worker was assigned logs why it was not recorded', async t => {
  const rig = directQueued(t, { idle: service => service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'someone-else' }) });
  rig.service.createStory({ story: 'aa-0', title: 'Other', detail: 'B', branch: 'o', worktree: rig.directory, harness: 'Claude Code' });
  assert.equal(rig.service.snapshot()[0].id, 'aa-0', 'the other story is listed first');
  const message = await rig.begin();
  assert.match(message, /already has a worker/);
  assert.deepEqual(rig.logged, [refusedPrefix.replace('A queued start was', 'A queued start on tl-1 was') + message + ' (not recorded: another worker was assigned meanwhile).']);
  assert.deepEqual(rig.details('activity'), []);
});

test('a queued refusal for a story that is gone logs the reason the record was refused', async t => {
  let gone = false;
  const rig = directQueued(t, { idle: () => { gone = true; } });
  const view = {
    snapshot: () => gone ? [] : rig.service.snapshot(),
    recordEvent: () => { throw new Error('No such story'); },
  };
  assert.equal(await rig.begin(undefined, view), 'Story does not exist.');
  assert.deepEqual(rig.logged, ['A queued start on tl-1 was refused when the running turn ended: Story does not exist. (not recorded: No such story).']);
});

test('a start failure with no message releases the worker with a stated reason', async t => {
  const rig = directQueued(t, { behind: undefined });
  const calls = rig;
  await startStoryWorker({ story: 'tl-1', prompt: 'Go.' }, {
    service: calls.service, supervisor: createSupervisor({ service: calls.service, log: () => {} }),
    launch: async () => { throw new Error(''); },
  }).catch(() => {});
  assert.deepEqual(rig.details('release-worker'), ['The worker start failed.']);
});

test('a long queued start failure is cut to fit its release', async t => {
  const rig = directQueued(t);
  const message = 'x'.repeat(5000);
  await rig.begin(async () => { throw new Error(message); });
  assert.deepEqual(rig.details('release-worker'), [(failedPrefix + message).slice(0, 3900)]);
});

const unstoppable = (directory, message) => async (input, options) => {
  options.onSpawn({ pid: process.pid, log: join(directory, 'turn.log'), ended: new Promise(() => {}), stop: async () => false });
  throw new Error(message);
};

test('an unqueued failed start that cannot be stopped records no queued activity', async t => {
  const rig = directQueued(t);
  await startStoryWorker({ story: 'tl-1', prompt: 'Go.' }, {
    service: rig.service, supervisor: createSupervisor({ service: rig.service, log: () => {} }),
    launch: unstoppable(rig.directory, 'Not signed in'),
  }).catch(() => {});
  assert.ok(rig.story().worker);
  assert.deepEqual(rig.details('activity'), []);
});

test('a long queued failure of a process that cannot be stopped is cut to fit its activity', async t => {
  const rig = directQueued(t);
  const message = 'x'.repeat(5000);
  await rig.begin(unstoppable(rig.directory, message));
  assert.deepEqual(rig.details('activity'), [('A queued start failed after the running turn ended and its process may still be running: ' + message).slice(0, 3900)]);
});

test('a queued failure that cannot be recorded is logged, and the start still fails with its own error', async t => {
  const rig = directQueued(t, { record: event => { if (event.type === 'activity') throw new Error('database is locked'); } });
  assert.equal(await rig.begin(unstoppable(rig.directory, 'Not signed in')), 'Not signed in');
  assert.deepEqual(rig.logged, ['The failed queued start on tl-1 could not be recorded (database is locked).']);
});

test('a queued start refused after its reply is logged by the daemon, and deliver meanwhile names the queued start', async t => {
  const logged = [];
  t.mock.method(console, 'error', (...parts) => { logged.push(parts.join(' ')); });
  const worktree = join(tmpdir(), 'factory-queued-missing-' + process.pid);
  const rig = startFixture(t, 'Claude Code', worktree);
  const { port } = await rig.open({ launch: quietLaunch(rig) });
  runningTurn(t, rig.recorder);
  assert.equal((await queuedWithin(requestStart('tl-1', queuedKickoff, port))).queued, true);
  const delivery = await queuedWithin(requestDelivery('tl-1', port));
  assert.equal(delivery.reason, 'A worker start for tl-1 is queued behind the running turn; deliver again after its assign-worker.');
  const line = 'A queued start on tl-1 failed (The worktree ' + worktree + ' does not exist. Create it, then record it on the story.).';
  await patiently('the daemon to log the failure', () => logged.includes(line));
});

test('a delivery to a worker with no turn running is not reported queued', async t => {
  const rig = startFixture(t);
  const send = async (message, options) => { await options.after; };
  const adapters = loadAdapters({ 'Claude Code': { workers: 'command-line' } }, send);
  const { port } = await rig.open({ adapters, quietMs: 60000 });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-1' });
  const answer = rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 1 });
  assert.deepEqual(await requestDelivery('tl-1', port), { story: 'tl-1', seqs: [answer.seq], told: 'worker' });
});

test('a queued test start is refused when the story has left testing before the turn ends', async t => {
  const { start: open, recorder } = approvedFixture(t, 'Claude Code');
  const launched = [];
  const center = await open({ launch: async input => { launched.push(input); return { session: input.session }; } });
  const port = Number(new URL(center.url).port);
  recorder.recordEvent({ story: 'tl-1', type: 'replan', detail: 'Prepare the planner turn.' });
  runningTurn(t, recorder, { session: 'planner' });
  recorder.recordEvent({ story: 'tl-1', type: 'plan', comparison: true, detail: 'Export selected rows.' });
  recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  assert.equal((await queuedWithin(requestDelivery('tl-1', port))).told, 'queued');
  recorder.recordEvent({ story: 'tl-1', type: 'replan', detail: 'Scope changed.' });
  const refusal = () => recorder.store.history('tl-1').find(event => event.type === 'activity' && event.detail.startsWith(refusedPrefix));
  await patiently('the refusal', () => refusal() || launched.length);
  assert.deepEqual(launched, []);
  assert.equal(refusal().detail, refusedPrefix + 'The story phase changed before the worker could start.');
});

const settings = { permissions: 'restricted', tools: ['git'], readable: [], models: {}, phaseTiers: {} };
const missingProgram = (command, args, options) => spawn('dlvf-1-no-such-harness-program', args, options);
const workingProgram = (command, args, options) => spawn(process.execPath, ['-e', ''], options);
const exitingProgram = (command, args, options) => spawn(process.execPath, ['-e', 'process.exit(3)'], options);
const cannotStart = /not found on PATH|cannot be started|ENOENT/;

async function undeliverable(t, { approval = false } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'factory-undelivered-'));
  const dbPath = join(directory, 'stories.sqlite');
  const recorder = createConsoleService({ dbPath });
  const program = { spawnProcess: missingProgram, settleMs: 50, settings };
  const prompts = [];
  const ends = [];
  const turnFor = (prompt, options) => {
    let end;
    const ended = new Promise(resolve => { end = resolve; });
    prompts.push(prompt);
    ends.push(end);
    options?.onTurn?.({ session: 'jarvis-1', pid: process.pid, log: join(directory, 'jarvis.log'), ended });
  };
  const adapters = loadAdapters({ Codex: { workers: 'command-line' } }, async (message, options) => {
    if (message.phase === 'coordinator') return turnFor(message.prompt, options);
    return messageWorker(message, { ...options, ...program, env: { ...process.env, AI_SDLC_HOME: directory } });
  });
  const launch = async (input, options) => {
    turnFor(input.prompt, options);
    return { session: 'jarvis-1' };
  };
  let center;
  const open = async () => {
    center = await start({ port: 0, dbPath, adapters, launch, quietMs: 60000, turnPollMs: 100 });
  };
  const close = async () => {
    for (const end of ends) end(0);
    await center?.close();
    center = undefined;
  };
  t.after(async () => {
    await close();
    recorder.close();
    rmSync(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  t.mock.method(console, 'log', () => {});
  const errors = t.mock.method(console, 'error', () => {});
  recorder.createStory({ story: 'tl-1', title: 'Add export', detail: 'Export rows.', branch: 'tl-1', harness: 'Codex', worktree: directory });
  const story = () => recorder.snapshot()[0];
  const history = () => recorder.store.history('tl-1');
  const assign = () => {
    recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session: uuid() });
    return story().worker.id;
  };
  let decided;
  if (approval) {
    recorder.recordEvent({ story: 'tl-1', type: 'handoff', detail: 'Context pack ready.' });
    recorder.recordEvent({ story: 'tl-1', type: 'plan', comparison: true, detail: 'Export selected rows.' });
  }
  await open();
  if (approval) {
    decided = recorder.recordEvent({ story: 'tl-1', type: 'approve' });
    assign();
  } else {
    assign();
    recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
    decided = recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 1 });
  }
  for (const event of recorder.pending()) if (event.seq !== decided.seq) recorder.ack(event.seq);
  const port = () => Number(new URL(center.url).port);
  const notices = () => history().filter(event => event.type === 'activity' && /could not deliver/.test(event.detail)).sort((a, b) => a.seq - b.seq);
  const until = async (what, check, ms = 6000) => {
    for (let waited = 0; !check(); waited += 25) {
      if (waited > ms) throw new Error('Timed out waiting for ' + what + '.');
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  };
  const endJarvis = async () => {
    ends.at(-1)(0);
    await until('the Jarvis turn to end', () => !story().jarvis?.turn && !story().jarvis?.waking);
  };
  return {
    recorder, program, prompts, errors, story, history, assign, notices, until, endJarvis, decided,
    url: () => center.url,
    deliver: () => requestDelivery('tl-1', port()),
    restart: async () => { await close(); await open(); },
    pending: () => recorder.pending().some(event => event.seq === decided.seq),
    quiet: () => new Promise(resolve => setTimeout(resolve, 700)),
  };
}

function assertNotice(rig, type = 'answer') {
  const [notice] = rig.notices();
  assert.ok(notice.detail.includes("could not deliver the owner's " + type + ' (event seq ' + rig.decided.seq + ') to this worker: '), notice.detail);
  assert.match(notice.detail, /It stays pending, and Jarvis is being woken\./);
  assert.equal(notice.by, 'jarvis');
  assert.equal(notice.worker.id, rig.story().worker.id);
}

const namesFailure = (rig, type = 'answer') => new RegExp(rig.decided.seq + ': ' + type + ' \\(not delivered: ');

test('a worker whose program cannot start is shown on the story and wakes Jarvis at once with the reason', async t => {
  const rig = await undeliverable(t);
  const reply = await rig.deliver();
  assert.deepEqual([reply.story, reply.seqs, reply.told], ['tl-1', [rig.decided.seq], 'nobody']);
  assert.match(reply.reason ?? '', /could not be messaged/);
  assert.match(reply.reason, cannotStart);
  assert.equal(rig.notices().length, 1);
  assertNotice(rig);
  assert.match(rig.notices()[0].detail, cannotStart);
  assert.ok(rig.pending(), 'the answer stays pending');
  await rig.until('a Jarvis wake well before the story is quiet', () => rig.prompts.length === 1);
  assert.match(rig.prompts[0], /background Jarvis for story tl-1/);
  assert.match(rig.prompts[0], namesFailure(rig));
  assert.match(rig.prompts[0], cannotStart);
});

test('a repeat failure for the same worker and decision records nothing more and wakes nobody, but still says why', async t => {
  const rig = await undeliverable(t);
  await rig.deliver();
  await rig.until('the first wake', () => rig.prompts.length === 1);
  await rig.endJarvis();
  const again = await rig.deliver();
  assert.deepEqual([again.seqs, again.told], [[rig.decided.seq], 'nobody']);
  assert.match(again.reason ?? '', /could not be messaged/);
  await rig.quiet();
  assert.deepEqual([rig.notices().length, rig.prompts.length], [1, 1]);
});

test('after a restart a startup delivery that fails again records the activity and wakes Jarvis once more', async t => {
  const rig = await undeliverable(t);
  await rig.deliver();
  await rig.until('the first wake', () => rig.prompts.length === 1);
  await rig.endJarvis();
  await rig.restart();
  await rig.until('the second notice and wake', () => rig.notices().length === 2 && rig.prompts.length === 2);
  await rig.quiet();
  assert.deepEqual([rig.notices().length, rig.prompts.length], [2, 2]);
  assert.match(rig.prompts[1], namesFailure(rig));
});

test('a replacement worker that also cannot be messaged is shown again, and once the program works the decision is handed', async t => {
  const rig = await undeliverable(t);
  await rig.deliver();
  await rig.until('the first wake', () => rig.prompts.length === 1);
  await rig.endJarvis();
  rig.recorder.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: rig.story().worker.id, detail: 'Cannot be messaged.', by: 'jarvis' });
  const second = rig.assign();
  await rig.deliver();
  assert.deepEqual(rig.notices().map(notice => notice.worker.id).filter(id => id === second), [second]);
  rig.program.spawnProcess = workingProgram;
  assert.deepEqual(await rig.deliver(), { story: 'tl-1', seqs: [rig.decided.seq], told: 'worker' });
  assert.equal(rig.notices().length, 2);
  await rig.until('the replacement turn to end', () => rig.history().some(event => event.type === 'turn-ended' && event.worker?.id === second));
});

test('a worker whose command cannot be built is shown on the story and wakes Jarvis', async t => {
  const rig = await undeliverable(t);
  rig.program.settings = { ...settings, permissions: 'no-such-permissions' };
  const reply = await rig.deliver();
  assert.equal(reply.told, 'nobody');
  assert.match(reply.reason ?? '', /could not be messaged/);
  assert.equal(rig.notices().length, 1);
  await rig.until('the wake', () => rig.prompts.length === 1);
  assert.match(rig.prompts[0], namesFailure(rig));
});

test('an answer recorded in the dashboard that cannot be messaged is shown on the story and wakes Jarvis', async t => {
  const rig = await undeliverable(t);
  rig.recorder.ack(rig.decided.seq);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'color', prompt: 'Which color?', options: ['red', 'blue'], recommended: 0, by: 'jarvis' });
  const response = await fetch(rig.url() + 'api/decision', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: rig.url().slice(0, -1) },
    body: JSON.stringify({ story: 'tl-1', type: 'answer', question: 'color', answer: 0, revision: rig.story().revision, key: uuid() }) });
  assert.equal(response.status, 200);
  const { seq } = await response.json();
  await rig.until('the notice and the wake', () => rig.notices().length === 1 && rig.prompts.length === 1);
  assert.ok(rig.notices()[0].detail.includes('(event seq ' + seq + ')'));
  assert.match(rig.prompts[0], new RegExp(seq + ': answer \\(not delivered: '));
});

test('a worker program that exits at once is shown on the story and wakes Jarvis once, with the failed turn and the decision', async t => {
  const rig = await undeliverable(t);
  rig.program.spawnProcess = exitingProgram;
  rig.program.settleMs = 5000;
  const reply = await rig.deliver();
  assert.equal(reply.told, 'nobody');
  assert.match(reply.reason ?? '', /ended its turn at once/);
  assert.equal(rig.notices().length, 1);
  await rig.until('the wake', () => rig.prompts.length === 1);
  const failed = rig.history().find(event => event.type === 'turn-ended');
  assert.ok(rig.prompts[0].includes(failed.seq + ': turn-ended'), rig.prompts[0]);
  assert.match(rig.prompts[0], namesFailure(rig));
  assert.match(reply.reason, /\n/);
  const listed = rig.prompts[0].split('\n\n')[1];
  assert.ok(listed.includes('(not delivered: ' + reply.reason.replace(/\s+/g, ' ') + ')'), listed);
  await rig.endJarvis();
  await rig.quiet();
  assert.equal(rig.prompts.length, 1);
});

test('an approval that cannot be messaged to an assigned test author wakes Jarvis the same way', async t => {
  const rig = await undeliverable(t, { approval: true });
  assert.equal(rig.story().worker.role, 'tester');
  await rig.deliver();
  assert.equal(rig.notices().length, 1);
  assertNotice(rig, 'approve');
  await rig.until('the wake', () => rig.prompts.length === 1);
  assert.match(rig.prompts[0], namesFailure(rig, 'approve'));
});

test('on a blocked story a failed delivery records nothing, is logged, and still wakes Jarvis with the reason', async t => {
  const rig = await undeliverable(t);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'blocked', detail: 'Needs the owner.', by: 'jarvis' });
  await rig.deliver();
  await rig.until('the wake', () => rig.prompts.length === 1);
  assert.match(rig.prompts[0], namesFailure(rig));
  assert.equal(rig.notices().length, 0);
  assert.ok(rig.errors.mock.calls.some(call => /tl-1/.test(call.arguments.join(' '))), 'the failure is logged');
});

test('a failed message with nobody to report it to still replies with the reason', async () => {
  const reply = await deliver({ ...decision, current: () => true }, unreachable(), () => {});
  assert.deepEqual(reply, { told: 'nobody', reason: 'the worker could not be messaged (session closed)' });
});

test('an undelivered decision is logged with its events, the reason and what to do next', async () => {
  const logged = [];
  await deliver({ ...decision, story: 'TL-1', types: ['answer', 'approve'], seqs: [4, 5] }, undefined, line => logged.push(line));
  assert.deepEqual(logged, ['[Mission Console event] The owner recorded answer, approve on story TL-1 (event seq 4, 5). ' +
    'It was not delivered: its harness has no adapter. It stays pending. ' +
    'Follow "Undelivered decisions" in the factory runbook and tell the owner what to do next.']);
});

test('the Jarvis kickoff cuts a long failure reason, which the activity keeps', async t => {
  const rig = await undeliverable(t);
  rig.program.spawnProcess = () => { throw new Error('the program said ' + 'x'.repeat(2000)); };
  const reply = await rig.deliver();
  await rig.until('the wake', () => rig.prompts.length === 1);
  const listed = rig.prompts[0].split('\n\n')[1];
  assert.ok(listed.includes('(not delivered: ' + reply.reason.replace(/\s+/g, ' ').slice(0, 500) + '…)'), listed);
  assert.ok(rig.notices()[0].detail.includes('x'.repeat(2000)));
});

test('the Jarvis kickoff lists each news event, with the reason only on the one not delivered', async t => {
  const rig = await undeliverable(t);
  const asked = rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'format', prompt: 'Which format?', options: ['CSV', 'JSON'], recommended: 0 });
  const reply = await rig.deliver();
  await rig.until('the wake', () => rig.prompts.length === 1);
  assert.equal(rig.prompts[0].split('\n\n')[1],
    'News (event seq: type): ' + rig.decided.seq + ': answer (not delivered: ' + reply.reason.replace(/\s+/g, ' ') + '), ' + asked.seq + ': question.');
});

test('the Jarvis kickoff turns each run of whitespace in a failure reason into one space', async t => {
  const rig = await undeliverable(t);
  rig.program.spawnProcess = () => { throw new Error('the program said  \n\n\t  twice'); };
  const reply = await rig.deliver();
  await rig.until('the wake', () => rig.prompts.length === 1);
  assert.match(reply.reason, /said {2}\n\n\t {2}twice/);
  const listed = rig.prompts[0].split('\n\n')[1];
  assert.ok(listed.includes('the program said twice'), listed);
});

test('the Jarvis kickoff keeps a failure reason of exactly 500 characters whole, with no ellipsis', async t => {
  const rig = await undeliverable(t);
  const failWith = length => { rig.program.spawnProcess = () => { throw new Error('x'.repeat(length)); }; };
  failWith(1);
  const short = await rig.deliver();
  await rig.until('the first wake', () => rig.prompts.length === 1);
  await rig.endJarvis();
  rig.recorder.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: rig.story().worker.id, detail: 'Cannot be messaged.', by: 'jarvis' });
  rig.assign();
  failWith(1 + 500 - short.reason.length);
  const reply = await rig.deliver();
  assert.equal(reply.reason.length, 500);
  assert.doesNotMatch(reply.reason, /\s{2}|[\r\n\t]/);
  await rig.until('the second wake', () => rig.prompts.length === 2);
  const listed = rig.prompts[1].split('\n\n')[1];
  assert.ok(listed.includes('(not delivered: ' + reply.reason + ')'), listed);
});

const stdinKillMs = 30000;

function piped(args, { feed = () => {}, env = process.env, cwd } = {}) {
  return new Promise(resolve => {
    const started = Date.now();
    const child = spawn(process.execPath, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    let killed = false;
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.stdin.on('error', () => {});
    const timer = setTimeout(() => { killed = true; child.kill(); }, stdinKillMs);
    child.on('close', code => {
      clearTimeout(timer);
      resolve({ code, killed, stdout, stderr, ms: Date.now() - started });
    });
    feed(child.stdin);
  });
}

function gaveUp(result, message) {
  assert.equal(result.killed, false, 'still running after ' + stdinKillMs + ' ms and had to be killed');
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.ok(result.stderr.includes(message), JSON.stringify(result.stderr) + ' does not say ' + JSON.stringify(message));
  assert.ok(result.ms < 15000, 'took ' + result.ms + ' ms to give up');
}

async function consoleStub(t) {
  const requests = [];
  const server = listener(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    requests.push({ url: request.url, body: Buffer.concat(chunks).toString('utf8') });
    response.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
    response.end(JSON.stringify({ queued: true }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { port: String(server.address().port), requests };
}

const serveCli = pathOf(new URL('./serve.mjs', import.meta.url));

for (const [name, input] of [
  ['stdin open and nothing sent', undefined],
  ['stdin closed after nothing', ''],
  ['stdin closed after only whitespace', ' \r\n\t \n'],
]) {
  test('serve.mjs start with ' + name + ' exits 1, names the kickoff and posts nothing', async t => {
    const { port, requests } = await consoleStub(t);
    const result = await piped([serveCli, 'start', 'TL-1', port], { feed: input === undefined ? () => {} : stdin => stdin.end(input) });
    gaveUp(result, 'Send the kickoff prompt on stdin');
    assert.match(result.stderr, input === undefined ? /No kickoff arrived on stdin within 5 seconds\./ : /The kickoff on stdin is empty\./);
    assert.deepEqual(requests, []);
  });
}

test('serve.mjs start posts a kickoff piped at once, without its byte order mark, and prints the reply', async t => {
  const { port, requests } = await consoleStub(t);
  const result = await piped([serveCli, 'start', 'TL-1', port], { feed: stdin => stdin.end('\uFEFFScout the repository.') });
  assert.equal(result.killed, false);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { queued: true });
  assert.deepEqual(requests.map(item => [item.url, JSON.parse(item.body)]), [['/api/worker/start', { story: 'TL-1', prompt: 'Scout the repository.' }]]);
});

test('serve.mjs deliver succeeds while stdin stays open, since it reads nothing from it', async t => {
  const { port, requests } = await consoleStub(t);
  const result = await piped([serveCli, 'deliver', 'TL-1', port]);
  assert.equal(result.killed, false);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(requests.map(item => [item.url, JSON.parse(item.body)]), [['/api/deliver', { story: 'TL-1' }]]);
});

test('serve.mjs start keeps a byte order mark that does not lead the kickoff', async t => {
  const { port, requests } = await consoleStub(t);
  const result = await piped([serveCli, 'start', 'TL-1', port], { feed: stdin => stdin.end('Scout\uFEFFthe repository.') });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(requests.map(item => JSON.parse(item.body).prompt), ['Scout\uFEFFthe repository.']);
});

async function wranCenter(t, ran) {
  const dbPath = join(heldFolder(t), 'stories.sqlite');
  const errors = [];
  t.mock.method(console, 'error', (...args) => { errors.push(args.join(' ')); });
  const skew = { ms: 0 };
  const real = Date.now.bind(Date);
  const clock = t.mock.method(Date, 'now', () => real() + skew.ms);
  const center = await start({ port: 0, dbPath, ran, launch: async () => ({ session: 'stub' }), codeCheckMs: 3600000000 });
  const recorder = createConsoleService({ dbPath });
  opened.get(t).centers.push({ close: async () => { clock.mock.restore(); recorder.close(); await center.close(); } });
  const add = (story, harness, session) => {
    recorder.createStory({ story, title: 'Add export', detail: 'Export rows.', branch: story, harness, worktree: '/work/' + story });
    recorder.recordEvent({ story, type: 'assign-worker', session });
  };
  const poll = async () => Object.fromEntries((await fetch(center.url + 'api/stories').then(response => response.json())).map(story => [story.id, story.worker?.ran]));
  const later = () => { skew.ms += 6000; };
  const lines = (...needles) => errors.filter(line => needles.some(needle => line.includes(needle)));
  return { add, poll, later, lines };
}

test('an error from reading what a worker ran on is logged once for its session, and the card shows nothing', async t => {
  const asked = [];
  const { add, poll, later, lines } = await wranCenter(t, (harness, session) => { asked.push(session); throw new Error('boom'); });
  add('wr-1', 'Claude Code', 'wr-session-1');
  for (let round = 0; round < 3; round += 1) {
    assert.deepEqual(await poll(), { 'wr-1': undefined }, 'the dashboard still answers');
    later();
  }
  assert.ok(asked.length >= 2, 'ran was asked again after the retry delay, asked ' + asked.length + ' times');
  const written = lines('wr-1', 'wr-session-1');
  assert.equal(written.length, 1, 'one line for the session, got: ' + JSON.stringify(written));
  assert.match(written[0], /wr-1/);
  assert.match(written[0], /wr-session-1/);
  assert.match(written[0], /boom/);
});

test('a story whose harness the table does not know is skipped without asking ran or logging', async t => {
  const asked = [];
  const { add, poll, later, lines } = await wranCenter(t, (harness, session) => { asked.push(harness + ' ' + session); return { model: 'never' }; });
  add('wr-unknown', 'Nonexistent', 'wr-session-unknown');
  for (let round = 0; round < 3; round += 1) {
    assert.deepEqual(await poll(), { 'wr-unknown': undefined }, 'the dashboard still answers, with no model');
    later();
  }
  assert.deepEqual(asked, [], 'ran is never asked for an unknown harness');
  assert.deepEqual(lines('wr-unknown', 'wr-session-unknown'), []);
});

test('two sessions whose ran throws each get their own one line', async t => {
  const { add, poll, later, lines } = await wranCenter(t, (harness, session) => { throw new Error('bad ' + session); });
  add('wr-a', 'Claude Code', 'wr-session-a');
  add('wr-b', 'Claude Code', 'wr-session-b');
  for (let round = 0; round < 3; round += 1) {
    await poll();
    later();
  }
  assert.equal(lines('wr-a', 'wr-session-a').length, 1);
  assert.equal(lines('wr-b', 'wr-session-b').length, 1);
});

test('a session that reads after an earlier failure shows its value and does not repeat the line', async t => {
  let calls = 0;
  const { add, poll, later, lines } = await wranCenter(t, () => {
    calls += 1;
    if (calls === 1) throw new Error('first-failure');
    return { model: 'recovered-1' };
  });
  add('wr-r', 'Claude Code', 'wr-session-r');
  assert.deepEqual(await poll(), { 'wr-r': undefined });
  later();
  assert.deepEqual(await poll(), { 'wr-r': { model: 'recovered-1' } });
  later();
  await poll();
  const written = lines('wr-r', 'wr-session-r');
  assert.equal(written.length, 1, 'the failure was logged once, got: ' + JSON.stringify(written));
  assert.match(written[0], /first-failure/);
});

test('the logged line names the story, the session and the reason, whether ran threw an error or another value', async t => {
  const { add, poll, lines } = await wranCenter(t, (harness, session) => {
    if (session === 'wr-session-e') throw new Error('boom-e');
    if (session === 'wr-session-s') throw 'plain-text';
    throw null;
  });
  add('wr-e', 'Claude Code', 'wr-session-e');
  add('wr-s', 'Claude Code', 'wr-session-s');
  add('wr-n', 'Claude Code', 'wr-session-n');
  assert.deepEqual(await poll(), { 'wr-e': undefined, 'wr-s': undefined, 'wr-n': undefined });
  assert.deepEqual(lines('on wr-e ('), ['The model the worker on wr-e (session wr-session-e) ran on could not be read (boom-e).']);
  assert.deepEqual(lines('on wr-s ('), ['The model the worker on wr-s (session wr-session-s) ran on could not be read (plain-text).']);
  assert.deepEqual(lines('on wr-n ('), ['The model the worker on wr-n (session wr-session-n) ran on could not be read (null).']);
});

test('a spawned program that has no process id is not tracked as a turn', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-nopid-'));
  const service = createConsoleService({ dbPath: join(directory, 'stories.sqlite') });
  t.after(() => {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  service.createStory({ story: 'tl-1', title: 'Add export', detail: 'Export selected rows.', branch: 'tl-1', harness: 'Claude Code', worktree: directory });
  const logged = [];
  const supervisor = createSupervisor({ service, log: line => logged.push(line) });
  const pids = [];
  const launch = (input, options) => startWorker(input, { ...options, settings, spawnProcess: missingProgram, settleMs: 50, env: { ...process.env, AI_SDLC_HOME: directory },
    onSpawn: child => {
      pids.push(child.pid);
      options.onSpawn(child);
    } });
  await assert.rejects(startStoryWorker({ story: 'tl-1', prompt: 'Scout the repository.' }, { service, supervisor, launch }), cannotStart);
  assert.deepEqual(pids, [undefined], 'the harness handed over a program without a process id');
  assert.deepEqual(logged, [], 'no turn was tracked, so nothing failed to record');
  assert.ok(!service.store.history('tl-1').some(event => event.type === 'turn-started'));
  assert.equal(service.snapshot()[0].worker, undefined);
});

test('Jarvis is not woken for a story as unstaffed while its worker start is still queued behind a running turn', async t => {
  const rig = startFixture(t);
  const workers = [];
  const woken = [];
  const quietMs = 60;
  const { port } = await rig.open({ quietMs, turnPollMs: 50, launch: async (input, options) => {
    if (input.phase === 'coordinator') {
      woken.push(input);
      return { session: 'jarvis-1' };
    }
    return quietLaunch(rig, workers)(input, options);
  } });
  const child = runningTurn(t, rig.recorder, { ms: 30000 });
  const reply = await queuedWithin(requestStart('tl-1', queuedKickoff, port));
  assert.deepEqual(reply, { story: 'tl-1', queued: true, behind: { pid: child.pid } });
  await sleep(quietMs * 12 + 1000);
  assert.equal(child.exitCode, null, 'the earlier turn is still running, so the start is still in flight');
  assert.equal(rig.story().worker, undefined, 'nobody is assigned while the start waits');
  assert.deepEqual(woken, []);
  assert.ok(!rig.history().some(event => event.type === 'jarvis-woken'));
  child.kill();
  await patiently('the queued worker to start', () => workers.length === 1 && rig.story().worker);
});
