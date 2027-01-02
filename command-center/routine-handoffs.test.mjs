import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createConsoleService } from './console-service.mjs';
import { createCoordinator } from './coordinator.mjs';
import { requestStart, start } from './serve.mjs';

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
  const deadline = performance.now() + ms;
  for (;;) {
    const found = check();
    if (found) return found;
    if (performance.now() > deadline) throw new Error('Timed out waiting for ' + what + '.');
    await pause(20);
  }
}

function factory(t, { repo = 'owner/repo', mode } = {}) {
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
  recorder.createStory({ story: 'rh-1', title: 'Add export', detail: 'Export selected rows.', branch: 'rh-1', harness: 'Claude Code', worktree: directory, repo, ...(mode ? { mode } : {}) });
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
    port: () => Number(new URL(center.url).port),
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

for (const [name, report] of [
  ['a CI worker\'s release', f => {
    f.write('assign-worker', { session: 'ci-1', by: 'jarvis' });
    f.write('release-worker', { detail: 'No run of Release on the observed head.' });
  }],
  ['a resume', f => {
    f.write('blocked', { detail: 'Waiting.' });
    f.write('resume', { detail: 'Carry on.' });
  }],
]) {
  test(name + ' after an acknowledged pr-opened wakes Jarvis and stays pending', async t => {
    const f = factory(t);
    f.walk.publishing();
    f.ackAll();
    f.write('pr-opened', { url: pr, detail: 'Opened.' });
    await f.open();
    await until('the acknowledgement', () => !f.pendingTypes().length);
    assert.equal(f.woken().length, 0);
    report(f);
    const news = f.pendingTypes();
    assert.ok(news.length);
    await until('Jarvis', () => f.woken().length);
    assert.deepEqual(f.pendingTypes(), news);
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

const holdClock = (t, f) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  return () => t.mock.timers.setTime(Date.parse(f.story().updatedAt) + QUIET_MS * 2);
};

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
  const afterQuiet = holdClock(t, f);
  await runningTestAuthor(f);
  f.handoff('Tests written.');
  afterQuiet();
  await settle();
  assert.equal(f.woken().length, 0, 'Jarvis waits for the second handoff');
  f.handoff('Red: two tests fail.');
  afterQuiet();
  await settle();
  assert.equal(f.workers().length, 1, 'the next worker waits behind the running turn');
  f.workers()[0].end(0);
  await until('the implementer', () => { afterQuiet(); return f.workers().length === 2; });
  await settle();
  assert.deepEqual(f.assigned().map(event => event.phase), ['testing', 'building']);
  assert.equal(f.woken().length, 0);
});

test('a worker that ends its turn without the second handoff leaves the story to Jarvis', async t => {
  const f = factory(t);
  const afterQuiet = holdClock(t, f);
  await runningTestAuthor(f);
  f.handoff('Tests written.');
  afterQuiet();
  await settle();
  assert.equal(f.woken().length, 0);
  f.workers()[0].end(0);
  await until('Jarvis', () => { afterQuiet(); return f.woken().length; });
  assert.equal(f.assigned().length, 1);
});

for (const [mode, verified] of [['strict', 'authoring and verifying red'], ['fast', 'documenting the original mismatch or verifying red']]) {
  test('the ' + mode + ' test-author kickoff after approval asks for both handoffs', async t => {
    const f = factory(t, { mode });
    f.walk.testing();
    await f.open();
    await until('the test author', () => f.workers().length);
    const closing = 'You are a separate session from the planner. Do not implement production code in this test-author session. After ' + verified +
      ', release your assignment when no longer writing, THEN record the testing handoff and then the red handoff, with the command and what failed; the store requires release before a phase transition. Then end the turn.';
    assert.ok(f.workers()[0].input.prompt.includes('\n\n' + closing + '\n\n'), f.workers()[0].input.prompt);
  });
}

test('a routed start behind a running turn keeps its news until the worker is assigned', async t => {
  const f = factory(t);
  await runningTestAuthor(f);
  f.handoff('Tests written.');
  f.handoff('Red: two tests fail.');
  await settle();
  assert.equal(f.pendingTypes().filter(type => type === 'handoff').length, 2);
  f.workers()[0].end(0);
  await until('the implementer', () => f.assigned().length === 2);
  await until('the acknowledgement', () => !f.pendingTypes().includes('handoff'));
});

const prompted = reply => Promise.race([reply, pause(3000).then(() => 'held')]);

test('a start request behind a running turn still replies queued, and one with nothing running does not', async t => {
  const f = factory(t);
  await runningTestAuthor(f);
  const reply = await prompted(requestStart('rh-1', 'Kickoff.', f.port()));
  assert.deepEqual(reply, { story: 'rh-1', queued: true, behind: { pid: process.pid } });

  const idle = factory(t);
  idle.walk.red();
  idle.ackAll();
  await idle.open();
  const started = await prompted(requestStart('rh-1', 'Kickoff.', idle.port()));
  assert.notEqual(started, 'held');
  assert.equal(started.queued, undefined);
  assert.equal(idle.assigned().length, 1);
});

const tick = () => pause(20);

function coordinate(f, { service = f.recorder, startRole, ...options } = {}) {
  const calls = [];
  const logged = [];
  const woken = [];
  const coordinator = createCoordinator({ service, adapters: new Map(), launch: async () => ({ session: 'jarvis-1' }),
    kickoff: (story, news) => { woken.push(news); return 'Wake.'; },
    startRole: startRole === null ? undefined : async story => { calls.push(story.phase); await startRole?.(story); },
    quietMs: 0, log: line => logged.push(line), ...options });
  return { coordinator, calls, logged, woken };
}

const failing = (f, type, message) => Object.assign(Object.create(f.recorder), { recordEvent: event => {
  if (event.type === type) throw new Error(message);
  return f.recorder.recordEvent(event);
} });

const handedOff = f => { f.walk.gates(); f.keepLatest(); };

test('a coordinator that cannot start roles wakes Jarvis for a routine handoff', async t => {
  const f = factory(t);
  handedOff(f);
  const c = coordinate(f, { startRole: null });
  c.coordinator.check();
  await tick();
  assert.equal(f.woken().length, 1);
  assert.deepEqual(c.logged, []);
  assert.equal(f.history().filter(event => event.type === 'activity').length, 0);
});

test('a start still in flight is not started again', async t => {
  const f = factory(t);
  handedOff(f);
  const c = coordinate(f, { startRole: () => new Promise(() => {}) });
  c.coordinator.check();
  c.coordinator.check();
  assert.deepEqual(c.calls, ['gates']);
  assert.equal(f.woken().length, 0);
});

for (const outcome of ['succeeds', 'fails']) {
  test('a start that ' + outcome + ' after the coordinator stops leaves the news for the next daemon', async t => {
    const f = factory(t);
    handedOff(f);
    let finish;
    const c = coordinate(f, { startRole: () => new Promise((resolve, reject) => { finish = { succeeds: resolve, fails: () => reject(new Error('Stopping.')) }[outcome]; }) });
    const stop = c.coordinator.start(3600000);
    await stop();
    finish();
    await tick();
    assert.deepEqual(f.pendingTypes(), ['handoff']);
    assert.equal(f.history().filter(event => event.type === 'activity').length, 0);
  });
}

test('the recorded start failure names the role and the reason, within the store\'s detail', async t => {
  const f = factory(t);
  handedOff(f);
  const c = coordinate(f, { startRole: async () => { throw new Error('No model'); } });
  c.coordinator.check();
  await tick();
  const [note] = f.history().filter(event => event.type === 'activity');
  assert.equal(note.detail, 'The Command Center could not start the deterministic gates worker: No model.');

  const long = factory(t);
  handedOff(long);
  const d = coordinate(long, { startRole: async () => { throw new Error('x'.repeat(5000)); } });
  d.coordinator.check();
  await tick();
  assert.equal(long.history().find(event => event.type === 'activity').detail.length, 3900);
});

test('a start that fails after assigning its worker records the failure under that assignment', async t => {
  const f = factory(t);
  handedOff(f);
  const c = coordinate(f, { startRole: async () => {
    f.write('assign-worker', { session: 'gates-1' });
    throw new Error('Spawn failed');
  } });
  c.coordinator.check();
  await tick();
  assert.deepEqual(c.logged, []);
  assert.match(f.history().find(event => event.type === 'activity').detail, /Spawn failed\.$/);
});

test('a start failure that cannot be recorded is logged, and that news goes to Jarvis without another try', async t => {
  const f = factory(t);
  handedOff(f);
  const c = coordinate(f, { service: failing(f, 'activity', 'Disk full'), startRole: async () => { throw new Error('No model'); } });
  c.coordinator.check();
  await tick();
  assert.deepEqual(c.logged, ['The failed start on rh-1 could not be recorded (Disk full).']);
  c.coordinator.check();
  await tick();
  assert.deepEqual(c.calls, ['gates']);
  assert.equal(f.woken().length, 1);
});

test('a failed start does not stop code starting the role for later news', async t => {
  const f = factory(t);
  handedOff(f);
  let fail = true;
  const c = coordinate(f, { startRole: async () => { if (fail) throw new Error('No model'); } });
  c.coordinator.check();
  await tick();
  fail = false;
  f.handoff('Gates passed.');
  f.handoff('Mutants killed.');
  c.coordinator.check();
  await tick();
  assert.deepEqual(c.calls, ['gates', 'review']);
});

test('a story removed by cleanup while its start is in flight only logs the failed start', async t => {
  const f = factory(t);
  handedOff(f);
  const c = coordinate(f, { startRole: async () => {
    f.write('request-cleanup');
    f.write('complete-cleanup', { detail: 'Worktree removed.' });
    throw new Error('Gone');
  } });
  c.coordinator.check();
  await tick();
  assert.equal(f.story(), undefined);
  assert.deepEqual(c.logged, ['The failed start on rh-1 could not be recorded (Story does not exist.).']);
});

test('a refused start on one story is not taken for another whose id and news number run together the same way', async t => {
  const f = factory(t);
  const on = (story, type, fields = {}) => f.recorder.recordEvent({ story, type, ...fields });
  const toBuilding = story => {
    on(story, 'create', { title: 'Other', detail: 'Other.', branch: story, harness: 'Claude Code', worktree: f.directory, repo: 'owner/repo' });
    on(story, 'plan', { detail: 'The plan.', comparison: false });
    on(story, 'approve');
    for (let n = 0; n < 2; n += 1) on(story, 'handoff', { detail: 'Done.', command: 'node --test' });
  };
  const toGates = story => on(story, 'handoff', { detail: 'Done.', command: 'node --test' }).seq;
  const keepOnly = seq => { for (const event of f.recorder.pending()) if (event.seq !== seq) f.recorder.ack(event.seq); };
  const started = [];
  const c = coordinate(f, { startRole: async story => {
    started.push(story.id);
    if (story.id === 'c-11') throw new Error('No model');
  } });

  toBuilding('c-11');
  const first = toGates('c-11');
  keepOnly(first);
  c.coordinator.check();
  await tick();

  toBuilding('c-1');
  const wanted = Number('1' + first);
  while (on('c-1', 'activity', { by: 'jarvis', detail: 'Padding.' }).seq < wanted - 1);
  const second = toGates('c-1');
  assert.equal('c-1' + second, 'c-11' + first);
  keepOnly(second);
  c.coordinator.check();
  await tick();
  assert.deepEqual(started, ['c-11', 'c-1']);
});

test('another story\'s pending news does not send this story to Jarvis', async t => {
  const f = factory(t);
  handedOff(f);
  f.recorder.createStory({ story: 'rh-2', title: 'Other', detail: 'Other.', branch: 'rh-2', harness: 'Claude Code', worktree: f.directory, repo: 'owner/repo' });
  f.recorder.recordEvent({ story: 'rh-2', type: 'question', question: 'scope', prompt: 'Which?', options: ['One', 'Two'], recommended: 0 });
  f.recorder.recordEvent({ story: 'rh-2', type: 'answer', question: 'scope', answer: 'One' });
  const c = coordinate(f);
  c.coordinator.check();
  await tick();
  assert.deepEqual(c.calls, ['gates']);
  assert.equal(f.woken().length, 0);
});

test('a held Jarvis failure answer does not send the next handoff to Jarvis', async t => {
  const f = factory(t);
  f.walk.gates();
  f.write('question', { question: 'action-jarvis-1', prompt: 'Jarvis failed.', options: ['Done', 'Hold'], recommended: 0, by: 'jarvis' });
  f.write('answer', { question: 'action-jarvis-1', answer: 'Hold' });
  for (const event of f.recorder.pending()) if (!['handoff', 'answer'].includes(event.type)) f.recorder.ack(event.seq);
  const c = coordinate(f);
  c.coordinator.check();
  await tick();
  assert.deepEqual(c.calls, ['gates']);
});

test('the board shows waiting on Jarvis only for news code will not handle', async t => {
  const routine = factory(t);
  handedOff(routine);
  assert.equal(coordinate(routine).coordinator.waiting(routine.story()), undefined);
  routine.ackAll();
  assert.equal(coordinate(routine).coordinator.waiting(routine.story()), undefined);

  const red = factory(t);
  red.walk.red();
  red.keepLatest();
  assert.equal(coordinate(red).coordinator.waiting(red.story())?.why, 'handed off to verify red');
});

const merging = f => {
  f.walk.ci();
  f.ackAll();
  observeMerge(f);
};

test('the recorded merge names the pull request and the observed head', async t => {
  const f = factory(t);
  merging(f);
  const c = coordinate(f);
  c.coordinator.check();
  await tick();
  assert.equal(f.history().find(event => event.type === 'merged').detail, 'Hawkeye observed the merge of ' + pr + ' at ' + head + '.');
  assert.deepEqual(c.calls, ['retro']);
});

test('a merge after a completed retro closes the story and starts nobody', async t => {
  const f = factory(t);
  f.walk.ci();
  f.write('retro-start', { detail: 'Retro before merge.' });
  f.handoff('Lessons recorded.');
  assert.equal(f.story().phase, 'ci');
  f.ackAll();
  observeMerge(f);
  const c = coordinate(f);
  c.coordinator.check();
  await tick();
  assert.equal(f.story().phase, 'closed');
  assert.deepEqual(c.calls, []);
  assert.deepEqual(f.pendingTypes(), []);
});

test('a merge that cannot be recorded is logged and wakes Jarvis', async t => {
  const f = factory(t);
  merging(f);
  const c = coordinate(f, { service: failing(f, 'merged', 'Disk full') });
  c.coordinator.check();
  await tick();
  assert.deepEqual(c.logged, ['The handoff on rh-1 could not be routed (Disk full).']);
  assert.equal(f.woken().length, 1);
});

const releasedTester = (f, quietMs = 1000) => {
  f.walk.testing();
  f.ackAll();
  f.write('assign-worker', { session: 'tester-1' });
  const assignment = f.story().worker.id;
  f.write('turn-started', { pid: process.pid, log: join(f.directory, 'tester.log') });
  const turnAt = Date.parse(f.story().worker.turn.at);
  f.write('release-worker', { detail: 'Tests written.' });
  const releasedAt = Date.parse(f.history().find(event => event.type === 'release-worker').at);
  return { assignment, turnAt, releasedAt, quietMs };
};

const checkedAt = async (t, f, now, options) => {
  const clock = t.mock.method(Date, 'now', () => now);
  const c = coordinate(f, options);
  c.coordinator.check();
  clock.mock.restore();
  await tick();
  return f.woken().length;
};

test('a released turn holds the wake through Jarvis\'s own events until the quiet periods run out', async t => {
  const f = factory(t);
  const { releasedAt, turnAt, quietMs } = releasedTester(f);
  f.write('activity', { by: 'jarvis', detail: 'Watching the release.' });
  const options = { quietMs, bootedAt: turnAt };
  assert.equal(await checkedAt(t, f, releasedAt + quietMs * 12 - 1, options), 0);
  assert.equal(await checkedAt(t, f, releasedAt + quietMs * 12, options), 1);
});

test('a turn started before this machine booted does not hold the wake', async t => {
  const f = factory(t);
  const { releasedAt, turnAt, quietMs } = releasedTester(f);
  assert.equal(await checkedAt(t, f, releasedAt + quietMs * 2, { quietMs, bootedAt: turnAt + 1 }), 1);
});

test('news from anyone but Jarvis after a release ends the hold', async t => {
  const f = factory(t);
  const { releasedAt, quietMs } = releasedTester(f);
  f.write('activity', { by: 'jarvis', detail: 'Watching the release.' });
  f.write('activity', { detail: 'Someone else reports.' });
  assert.equal(await checkedAt(t, f, releasedAt + quietMs * 2, { quietMs, bootedAt: 0 }), 1);
});

test('a new worker assigned by Jarvis after a release does not hold that story\'s wake', async t => {
  const f = factory(t);
  const { releasedAt, quietMs } = releasedTester(f);
  f.write('assign-worker', { session: 'tester-2', by: 'jarvis' });
  f.write('question', { question: 'action-jarvis-1', prompt: 'Jarvis failed.', options: ['Done', 'Hold'], recommended: 0, by: 'jarvis' });
  f.write('answer', { question: 'action-jarvis-1', answer: 'Done' });
  assert.equal(await checkedAt(t, f, releasedAt + quietMs * 2, { quietMs, bootedAt: 0 }), 1);
});

for (const ended of [false, true]) {
  test('a red story ' + (ended ? 'wakes Jarvis once the released turn has ended' : 'waits while the released turn runs'), async t => {
    const f = factory(t);
    const { assignment } = releasedTester(f, 0);
    f.handoff('Tests written.');
    assert.equal(f.story().phase, 'red');
    if (ended) f.write('turn-ended', { assignment, outcome: 'ended', code: 0, detail: 'Worker turn ended.' });
    for (const event of f.recorder.pending()) if (event.type !== 'handoff') f.recorder.ack(event.seq);
    const c = coordinate(f, { quietMs: 1000, bootedAt: 0 });
    const clock = t.mock.method(Date, 'now', () => Date.parse(f.story().updatedAt) + 2000);
    c.coordinator.check();
    clock.mock.restore();
    await tick();
    assert.equal(f.woken().length, ended ? 1 : 0);
  });
}
