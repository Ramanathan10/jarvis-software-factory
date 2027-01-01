import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createConsoleService } from './console-service.mjs';
import { start } from './serve.mjs';

const QUIET_MS = 300;
const POLL_MS = 50;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const settle = () => pause(QUIET_MS * 4 + POLL_MS * 4);
const head = 'a'.repeat(40);
const pr = 'https://github.com/owner/repo/pull/7';

const home = mkdtempSync(join(tmpdir(), 'factory-routine-home-'));
const previousHome = process.env.AI_SDLC_HOME;
process.env.AI_SDLC_HOME = home;
writeFileSync(join(home, 'profile.json'), JSON.stringify({ repos: {
  'owner/repo': { readiness: { tracker: 'none' } },
  'owner/tracked': { readiness: { tracker: 'github' } },
} }));
after(() => {
  if (previousHome === undefined) delete process.env.AI_SDLC_HOME;
  else process.env.AI_SDLC_HOME = previousHome;
  rmSync(home, { recursive: true, force: true });
});

async function until(what, check, ms = 8000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = check();
    if (found) return found;
    if (Date.now() > deadline) throw new Error('Timed out waiting for ' + what + '.');
    await pause(20);
  }
}

function factory(t, { repo = 'owner/repo' } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'factory-routine-'));
  const dbPath = join(directory, 'stories.sqlite');
  const recorder = createConsoleService({ dbPath });
  const turns = [];
  let failWorker;
  let session = 0;
  const launch = async (input, options) => {
    session += 1;
    if (failWorker && input.phase !== 'coordinator') {
      turns.push({ input, failed: true });
      throw new Error(failWorker);
    }
    let end;
    const ended = new Promise(resolve => { end = resolve; });
    const name = 'session-' + session;
    const log = join(directory, name + '.log');
    writeFileSync(log, '');
    turns.push({ input, end, ended });
    options?.onTurn?.({ session: name, pid: process.pid, log, ended });
    return { session: name, log };
  };
  const adapters = new Map([['claude code', { messageWorker: async input => { turns.push({ input, end: () => {} }); } }]]);
  let center;
  t.after(async () => {
    for (const turn of turns) if (!turn.adopted) turn.end?.(0);
    await center?.close();
    recorder.close();
    rmSync(directory, { recursive: true, force: true });
  });
  recorder.createStory({ story: 'rh-1', title: 'Add export', detail: 'Export selected rows.', branch: 'rh-1', harness: 'Claude Code', worktree: directory, repo });
  const story = () => recorder.snapshot()[0];
  const history = () => recorder.store.history('rh-1').toReversed();
  const write = (type, fields = {}) => recorder.recordEvent({ story: 'rh-1', type, ...(story().worker && !fields.assignment ? { assignment: story().worker.id } : {}), ...fields });
  const handoff = (detail = 'Done.') => write('handoff', { detail, command: 'node --test' });
  const ackAll = () => { for (const event of recorder.pending()) recorder.ack(event.seq); };
  const keepLatest = () => { for (const event of recorder.pending().slice(0, -1)) recorder.ack(event.seq); };
  const walk = {
    approval: () => write('plan', { detail: 'The plan.', comparison: false }),
    testing: () => { walk.approval(); write('approve'); },
    red: () => { walk.testing(); handoff(); },
    building: () => { walk.red(); handoff(); },
    gates: () => { walk.building(); handoff(); },
    mutation: () => { walk.gates(); handoff(); },
    review: () => { walk.mutation(); handoff(); },
    publishing: () => { walk.review(); handoff(); },
    ci: (url = pr) => { walk.publishing(); write('pr-opened', { url, detail: 'Opened.' }); },
    merge: () => { walk.ci(); write('pr-ready', { detail: 'Checks passed.' }); },
  };
  return {
    directory, recorder, story, history, write, handoff, ackAll, keepLatest, walk, turns,
    workers: () => turns.filter(turn => turn.input.phase !== 'coordinator'),
    woken: () => history().filter(event => event.type === 'jarvis-woken'),
    assigned: () => history().filter(event => event.type === 'assign-worker'),
    pendingTypes: () => recorder.pending().map(event => event.type),
    failWorkerStarts: reason => { failWorker = reason; },
    open: async () => { center = await start({ port: 0, dbPath, launch, adapters, turnPollMs: POLL_MS, quietMs: QUIET_MS, ran: () => undefined, checkout: directory }); },
    close: async () => { await center?.close(); center = undefined; for (const turn of turns) turn.adopted = true; },
  };
}

const entries = {
  'plan feedback': ['planning', 'planner', f => { f.walk.approval(); f.write('plan-feedback', { note: 'FEEDBACK-NOTE smaller.' }); }],
  'the red handoff': ['building', 'implementer', f => f.walk.building()],
  'a return to testing': ['testing', 'tester', f => { f.walk.building(); f.write('return-to-testing', { detail: 'Invalid test.' }); }],
  'the building handoff': ['gates', 'implementer', f => f.walk.gates()],
  'the mutation handoff': ['review', 'reviewer', f => f.walk.review()],
  'a return from review': ['building', 'implementer', f => { f.walk.review(); f.write('return-to-build', { detail: 'A bug.' }); }],
  'the review handoff': ['publishing', 'watcher', f => f.walk.publishing()],
  'diagram-start': ['diagram', 'diagrammer', f => { f.walk.publishing(); f.write('diagram-start', { detail: 'Sequence.' }); }],
};

for (const [entry, [phase, role, reach]] of Object.entries(entries)) {
  test(entry + ' starts one ' + phase + ' worker with no Jarvis turn', async t => {
    const f = factory(t);
    reach(f);
    f.keepLatest();
    await f.open();
    await until('the ' + phase + ' worker', () => f.assigned().length);
    await settle();
    assert.deepEqual(f.assigned().map(event => [event.phase, event.worker.role]), [[phase, role]]);
    assert.equal(f.workers().length, 1);
    assert.equal(f.workers()[0].input.phase, phase);
    assert.equal(f.woken().length, 0);
    assert.deepEqual(f.pendingTypes(), [], 'the news is acknowledged once the worker is assigned');
  });
}

test('the kickoff of a worker the daemon starts carries the brief and the handoff evidence', async t => {
  const f = factory(t);
  f.walk.red();
  f.handoff('RED-EVIDENCE: two tests fail.');
  f.keepLatest();
  await f.open();
  await until('the implementer', () => f.workers().length);
  const { prompt } = f.workers()[0].input;
  assert.match(prompt, /Export selected rows\./);
  assert.match(prompt, /RED-EVIDENCE: two tests fail\./);
});

test('a plan feedback kickoff carries the feedback, which is not delivered separately', async t => {
  const f = factory(t);
  entries['plan feedback'][2](f);
  f.keepLatest();
  await f.open();
  await until('the planner', () => f.workers().length);
  await settle();
  assert.match(f.workers()[0].input.prompt, /FEEDBACK-NOTE smaller\./);
  assert.equal(f.turns.length, 1);
});

for (const phase of ['red', 'mutation']) {
  test('a story left in ' + phase + ' with no worker still wakes Jarvis', async t => {
    const f = factory(t);
    f.walk[phase]();
    f.keepLatest();
    await f.open();
    await until('Jarvis', () => f.woken().length);
    assert.equal(f.assigned().length, 0);
  });
}

test('a submitted plan wakes nobody', async t => {
  const f = factory(t);
  f.walk.approval();
  f.keepLatest();
  await f.open();
  await settle();
  assert.equal(f.woken().length, 0);
  assert.equal(f.turns.length, 0);
  assert.deepEqual(f.pendingTypes(), []);
});

test('an opened pull request wakes nobody when no tracker is set and Hawkeye watches its host', async t => {
  const f = factory(t);
  f.walk.publishing();
  f.ackAll();
  f.write('pr-opened', { url: pr, detail: 'Opened.' });
  await f.open();
  await settle();
  assert.equal(f.woken().length, 0);
  assert.equal(f.turns.length, 0);
  assert.deepEqual(f.pendingTypes(), []);
});

for (const [why, options, url] of [
  ['a tracker is set', { repo: 'owner/tracked' }, pr],
  ['Hawkeye does not watch its host', {}, 'https://gitlab.example.com/owner/repo/-/merge_requests/7'],
]) {
  test('an opened pull request wakes Jarvis when ' + why, async t => {
    const f = factory(t, options);
    f.walk.publishing();
    f.ackAll();
    f.write('pr-opened', { url, detail: 'Opened.' });
    await f.open();
    await until('Jarvis', () => f.woken().length);
  });
}

const observeMerge = f => f.write('pr-observed', { url: pr, observation: { head, status: 'merged', failedCount: 0, failures: [] } });

for (const phase of ['ci', 'merge']) {
  test('a merge observed in ' + phase + ' is recorded and starts one retro worker with no Jarvis turn', async t => {
    const f = factory(t);
    f.walk[phase]();
    f.ackAll();
    observeMerge(f);
    await f.open();
    await until('the retro worker', () => f.assigned().length);
    await settle();
    const recorded = f.history().filter(event => event.type === 'merged');
    assert.equal(recorded.length, 1);
    assert.equal(recorded[0].by, 'jarvis');
    assert.deepEqual(f.assigned().map(event => event.phase), ['retro']);
    assert.equal(f.woken().length, 0);
    assert.deepEqual(f.pendingTypes(), []);
  });
}

test('a merge on a story with a tracker wakes Jarvis', async t => {
  const f = factory(t, { repo: 'owner/tracked' });
  f.walk.ci();
  f.ackAll();
  observeMerge(f);
  await f.open();
  await until('Jarvis', () => f.woken().length);
  assert.equal(f.history().filter(event => event.type === 'merged').length, 0);
});

for (const [name, block] of [
  ['an open question', f => f.write('question', { question: 'scope', prompt: 'Which?', options: ['One', 'Two'], recommended: 0 })],
  ['a blocker', f => f.write('blocked', { detail: 'Waiting.' })],
]) {
  test('a handoff with ' + name + ' wakes Jarvis and starts nobody', async t => {
    const f = factory(t);
    f.walk.gates();
    block(f);
    for (const event of f.recorder.pending()) if (!['handoff', 'question', 'blocked'].includes(event.type)) f.recorder.ack(event.seq);
    await f.open();
    await until('Jarvis', () => f.woken().length);
    assert.equal(f.assigned().length, 0);
  });
}

test('a start that fails records the reason, wakes Jarvis once and is not retried', async t => {
  const f = factory(t);
  f.failWorkerStarts('START-REASON the model is not available');
  f.walk.gates();
  f.keepLatest();
  await f.open();
  await until('Jarvis', () => f.woken().length);
  const failure = f.history().find(event => event.type === 'activity' && event.detail.startsWith('The Command Center could not start'));
  assert.ok(failure, 'the reason is recorded');
  assert.equal(failure.by, 'jarvis');
  assert.match(failure.detail, /START-REASON/);
  assert.ok(failure.seq < f.woken()[0].seq);
  await settle();
  await f.close();
  await f.open();
  await settle();
  assert.equal(f.workers().length, 1);
  assert.equal(f.woken().length, 1);
});

test('a daemon restart after a handoff and after the start gives exactly one worker', async t => {
  const f = factory(t);
  f.walk.gates();
  f.keepLatest();
  await f.open();
  await f.close();
  await f.open();
  await until('the gates worker', () => f.assigned().length);
  await f.close();
  await f.open();
  await settle();
  assert.equal(f.assigned().length, 1);
  assert.equal(f.woken().length, 0);
});

const runningTestAuthor = async f => {
  f.walk.testing();
  f.keepLatest();
  await f.open();
  await until('the test author', () => f.workers()[0]);
  await until('its assignment', () => f.story().worker?.turn);
  f.write('release-worker', { detail: 'Tests written.' });
};

test('no Jarvis turn starts between a worker\'s two handoffs while its turn runs, and the next role starts once after it', async t => {
  const f = factory(t);
  await runningTestAuthor(f);
  f.handoff('Tests written.');
  await settle();
  assert.equal(f.woken().length, 0, 'Jarvis waits for the second handoff');
  f.handoff('Red: two tests fail.');
  await settle();
  assert.equal(f.workers().length, 1, 'the next worker waits behind the running turn');
  f.workers()[0].end(0);
  await until('the implementer', () => f.workers().length === 2);
  await settle();
  assert.deepEqual(f.assigned().map(event => event.phase), ['testing', 'building']);
  assert.equal(f.woken().length, 0);
});

test('a worker that ends its turn without the second handoff leaves the story to Jarvis', async t => {
  const f = factory(t);
  await runningTestAuthor(f);
  f.handoff('Tests written.');
  await settle();
  assert.equal(f.woken().length, 0);
  f.workers()[0].end(0);
  await until('Jarvis', () => f.woken().length);
  assert.equal(f.assigned().length, 1);
});
