import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { messageWorker } from '../adapters/harnesses.mjs';
import { spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createScoutService as createConsoleService } from '../e2e/scout-story.mjs';
import { requestStart, start } from './serve.mjs';
import { createSupervisor, isAlive, turnVerdict, waitsOnSomebody } from './supervisor.mjs';

const byCode = ({ code }) => (code === 0 ? { outcome: 'ended', wake: false } : { outcome: code === null ? 'lost' : 'failed', wake: true });

const stallPrefix = 'Worker ended its turn without a phase change and is still assigned.';
const idleStory = (changes = {}) => ({ id: 'tl-1', phase: 'scout', worker: { id: 'w-1', role: 'scout' }, questions: [], pendingDecision: null, ...changes });
const stalledEnd = (worker = 'w-1') => ({ seq: 9, type: 'turn-ended', detail: stallPrefix, wake: true, worker: { id: worker } });

test('a clean turn that leaves the worker assigned with nothing waiting wakes Jarvis, and a failed or lost one wakes as before', () => {
  const verdict = (code, recorded, story = idleStory(), history = []) => turnVerdict({ code, recorded, story, history });
  assert.deepEqual(verdict(0, 2), { outcome: 'ended', wake: true }, 'an activity is not a phase change');
  assert.deepEqual(verdict(0, 0), { outcome: 'ended', wake: true });
  assert.deepEqual(verdict(null, 1), { outcome: 'ended', wake: true }, 'it reported before its process went away');
  assert.deepEqual(verdict(null, 0), { outcome: 'lost', wake: true });
  assert.deepEqual(verdict(1, 0), { outcome: 'failed', wake: true });
  assert.deepEqual(verdict(3, 4), { outcome: 'failed', wake: true }, 'a failure after progress is still a failure');
});

test('a clean turn does not wake Jarvis when the story waits on somebody', () => {
  const verdict = (story, history = []) => turnVerdict({ code: 0, recorded: 1, story, history });
  assert.equal(verdict(idleStory({ questions: [{ id: 'scope', answer: undefined }] })).wake, false, 'an unanswered question');
  assert.equal(verdict(idleStory({ questions: [{ id: 'scope', answer: 'All' }] })).wake, true, 'an answered question waits on nobody');
  assert.equal(verdict(idleStory({ blocked: 'Needs a token.' })).wake, false, 'a blocker');
  assert.equal(verdict(idleStory({ phase: 'ci' })).wake, false, 'an assigned CI worker waits for the checks');
  assert.equal(verdict(idleStory({ cleanup: { requestedAt: 'now' } })).wake, false, 'a cleanup request');
  assert.equal(verdict(idleStory({ pendingDecision: { seq: 7, at: 'now' } })).wake, false, 'an owner decision still to be delivered');
});

test('a lesson worker that ends its turn still assigned wakes Jarvis once, since lessons is not a phase that waits on somebody', () => {
  const verdict = (story, history = []) => turnVerdict({ code: 0, recorded: 1, story, history });
  assert.equal(waitsOnSomebody(idleStory({ phase: 'lessons' })), false);
  assert.equal(verdict(idleStory({ phase: 'lessons' })).wake, true);
  assert.equal(verdict(idleStory({ phase: 'lessons' }), [stalledEnd()]).wake, false, 'a second stall goes to the owner');
});

test('a second stall of the same assignment does not wake Jarvis again, and a new assignment stalls afresh', () => {
  const verdict = (story, history) => turnVerdict({ code: 0, recorded: 0, story, history });
  assert.equal(verdict(idleStory(), [stalledEnd()]).wake, false);
  assert.equal(verdict(idleStory({ worker: { id: 'w-2' } }), [stalledEnd('w-1')]).wake, true);
  assert.equal(verdict(idleStory(), [{ seq: 9, type: 'turn-ended', detail: 'Worker turn failed (exit code 1).', wake: true, worker: { id: 'w-1' } }]).wake, true, 'a failed turn is not a stall');
});

test('a clean turn whose worker was released ends without waking Jarvis and without throwing', () => {
  const ended = { outcome: 'ended', wake: false };
  for (const recorded of [0, 3]) {
    assert.deepEqual(turnVerdict({ code: 0, recorded }), ended, 'no story');
    assert.deepEqual(turnVerdict({ code: 0, recorded, story: { questions: [] } }), ended, 'a story with no worker');
    assert.deepEqual(turnVerdict({ code: 0, recorded, story: { worker: undefined, questions: [] } }), ended, 'a story whose worker is gone');
  }
  assert.deepEqual(turnVerdict({ code: null, recorded: 0 }), { outcome: 'lost', wake: true });
});

test('a stall more than forty events back still counts', () => {
  const history = [stalledEnd(), ...Array.from({ length: 60 }, (_, index) => ({ seq: 10 + index, type: 'activity', detail: 'More work.', worker: { id: 'w-1' } }))];
  assert.equal(turnVerdict({ code: 0, recorded: 1, story: idleStory(), history }).wake, false);
});

function fixture(t, options = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'factory-supervisor-'));
  const service = createConsoleService({ dbPath: join(directory, 'stories.db') });
  t.after(() => {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  service.createStory({ story: 'tl-1', title: 'Add export', detail: 'Export rows.', branch: 'tl-1', worktree: directory, harness: 'Codex' });
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-1' });
  const logged = [];
  const supervisor = createSupervisor({ service, verdict: byCode, log: line => logged.push(line), ...options });
  const story = () => service.snapshot().find(item => item.id === 'tl-1');
  return { service, supervisor, story, logged, directory };
}

function turn(pid = 4242) {
  let end;
  const ended = new Promise(resolve => { end = resolve; });
  return { story: 'tl-1', pid, log: '/logs/worker-1.log', ended, end: async code => { end(code); await ended; await null; } };
}

test('a turn the daemon starts is recorded with its process, and its failure wakes Jarvis', async t => {
  const { service, supervisor, story } = fixture(t);
  const running = turn();
  supervisor.track(running);
  assert.deepEqual([story().worker.turn.pid, story().worker.turn.log], [4242, '/logs/worker-1.log']);
  assert.ok(!service.pending().some(event => event.type === 'turn-started'), 'a turn starting is not news');

  await running.end(3);
  assert.equal(story().worker.turn, undefined);
  assert.deepEqual([story().worker.lastTurn.outcome, story().worker.lastTurn.code], ['failed', 3]);
  const wake = service.pending().find(event => event.type === 'turn-ended');
  assert.match(wake.detail, /Worker turn failed \(exit code 3\)[\s\S]*See \/logs\/worker-1\.log/);
});

test('a turn that ends cleanly is recorded without waking anyone, and the next turn can start', async t => {
  const { service, supervisor, story } = fixture(t);
  const first = turn(100);
  supervisor.track(first);
  await first.end(0);
  assert.equal(story().worker.lastTurn.outcome, 'ended');
  assert.ok(!service.pending().some(event => event.type === 'turn-ended'));

  supervisor.track(turn(101));
  assert.equal(story().worker.turn.pid, 101);
});

test('the verdict is told how much the worker recorded during the turn', async t => {
  const seen = [];
  const { service, supervisor, story } = fixture(t, { verdict: input => { seen.push(input); return { outcome: 'ended', wake: false }; } });
  const running = turn();
  supervisor.track(running);
  service.recordEvent({ story: 'tl-1', type: 'activity', assignment: story().worker.id, detail: 'Mapped the export query.' });
  service.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  service.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 0 });
  await running.end(0);
  assert.deepEqual([seen[0].code, seen[0].recorded], [0, 2], 'the owner\'s answer is not counted as something the worker recorded');
  assert.ok(!('adopted' in seen[0]), 'the verdict is not told who started the turn');
  assert.equal(seen[0].story.id, 'tl-1', 'the verdict sees the story at the end of the turn');
  assert.ok(Array.isArray(seen[0].history), 'the verdict sees the whole history, not the snapshot\'s forty events');
});

test('a turn left by an earlier daemon is checked by its process: running is left alone, gone is recorded', t => {
  const living = new Set([7001]);
  const seen = [];
  const { service, supervisor, story } = fixture(t, {
    alive: pid => living.has(pid), bootedAt: 0,
    verdict: input => { seen.push(input); return { outcome: 'lost', wake: true }; },
  });
  service.recordEvent({ story: 'tl-1', type: 'turn-started', assignment: story().worker.id, pid: 7001, log: '/logs/old.log' });

  supervisor.sweep();
  assert.equal(story().worker.turn.pid, 7001);

  living.clear();
  supervisor.sweep();
  assert.equal(story().worker.lastTurn.outcome, 'lost');
  assert.deepEqual([seen[0].code, seen[0].recorded], [null, 0]);
  assert.ok(!('adopted' in seen[0]), 'the verdict is not told who started the turn');
  assert.match(service.pending().find(event => event.type === 'turn-ended').detail, /how it ended is not known/);
  supervisor.sweep();
  assert.equal(seen.length, 1, 'a turn is finished once');
});

test('an adopted turn is judged like an owned one: by its exit code and by what the worker recorded', async t => {
  const finishedBy = {
    'a sweep of an adopted turn': supervisor => supervisor.sweep(),
    'a wait on an adopted turn': supervisor => supervisor.waitingOn('tl-1'),
  };
  const cases = [
    ...Object.keys(finishedBy).flatMap(path => [{ path, code: null, recorded: 1 }, { path, code: null, recorded: 0 }]),
    { path: 'an owned turn', code: null, recorded: 1 },
    { path: 'an owned turn', code: null, recorded: 0 },
    { path: 'an owned turn', code: 0, recorded: 1 },
  ];
  const inputs = [];
  for (const { path, code, recorded } of cases) {
    const label = path + ', code ' + code + ', recorded ' + recorded;
    const { service, supervisor, story } = fixture(t, {
      alive: () => false, bootedAt: 0,
      verdict: input => { inputs.push({ label, input }); return turnVerdict(input); },
    });
    const assignment = story().worker.id;
    const owned = turn(7500);
    if (finishedBy[path]) service.recordEvent({ story: 'tl-1', type: 'turn-started', assignment, pid: 7500, log: '/logs/old.log' });
    else supervisor.track(owned);
    if (recorded) service.recordEvent({ story: 'tl-1', type: 'activity', assignment, detail: 'Mapped the export query.' });
    if (finishedBy[path]) finishedBy[path](supervisor);
    else await owned.end(code);

    const ended = service.store.history('tl-1').filter(event => event.type === 'turn-ended');
    assert.equal(ended.length, 1, label);
    const [{ worker, detail }] = ended;
    const woke = service.pending().some(event => event.type === 'turn-ended');
    assert.deepEqual([worker.lastTurn.code ?? null, worker.lastTurn.outcome, woke], [code, recorded ? 'ended' : 'lost', true], label);
    if (recorded) assert.equal(detail, stallPrefix, label);
    else assert.match(detail, /how it ended is not known/, label);
  }
  assert.equal(inputs.length, cases.length);
  for (const { label, input } of inputs) assert.ok(!('adopted' in input), label + ': the verdict is not told who started the turn');
});

test('a message waits until the turn left by an earlier daemon has ended', async t => {
  const living = new Set([7003]);
  const { service, supervisor, story } = fixture(t, { alive: pid => living.has(pid), bootedAt: 0 });
  service.recordEvent({ story: 'tl-1', type: 'turn-started', assignment: story().worker.id, pid: 7003, log: '/logs/old.log' });
  let idle = false;
  const waiting = supervisor.idle('tl-1', 5).then(() => { idle = true; });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(idle, false);
  living.clear();
  await waiting;
  assert.equal(idle, true);
});

test('stopping the daemon ends a wait for an earlier daemon\'s turn', async t => {
  const { service, supervisor, story } = fixture(t, { alive: () => true, bootedAt: 0 });
  service.recordEvent({ story: 'tl-1', type: 'turn-started', assignment: story().worker.id, pid: 7004, log: '/logs/old.log' });
  const stop = supervisor.start(60000);
  const waiting = supervisor.idle('tl-1', 5);
  await new Promise(resolve => setTimeout(resolve, 20));
  stop();
  await assert.rejects(waiting, /stopped before the earlier turn ended/);
});

test('a wait asked for after the daemon stopped is refused, not left polling', async t => {
  const living = new Set([7005]);
  const { service, supervisor, story } = fixture(t, { alive: pid => living.has(pid), bootedAt: 0 });
  service.recordEvent({ story: 'tl-1', type: 'turn-started', assignment: story().worker.id, pid: 7005, log: '/logs/old.log' });
  const stop = supervisor.start(60000);
  stop();
  const waiting = supervisor.idle('tl-1', 5);
  const outcome = await Promise.race([
    waiting.then(() => 'settled', error => error),
    new Promise(resolve => setTimeout(resolve, 300, 'still waiting')),
  ]);
  living.clear();
  await waiting.catch(() => {});
  await supervisor.idle('no-such-story');
  assert.ok(outcome instanceof Error, 'idle() after the stop rejects instead of polling: ' + outcome);
  assert.match(outcome.message, /stopped before the earlier turn ended/);
});

test('a story with no turn left by an earlier daemon is idle at once', async t => {
  const { supervisor } = fixture(t, { alive: () => true, bootedAt: 0 });
  await supervisor.idle('tl-1');
  await supervisor.idle('no-such-story');
});

test('a replacement waits for the released planner process even though the story has no assignment', async t => {
  const { service, supervisor, story } = fixture(t, { alive: () => false });
  const planner = turn(7100);
  supervisor.track(planner);
  service.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: story().worker.id, detail: 'Plan submitted; turn finishing.' });
  let idle = false;
  const waiting = supervisor.idle('tl-1', 5).then(() => { idle = true; });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(idle, false);
  await planner.end(0);
  await waiting;
  assert.equal(idle, true);
});

test('an owned released process observed exiting cannot be adopted again after its PID is recycled', async t => {
  const { service, supervisor, story } = fixture(t, { alive: () => true, bootedAt: 0 });
  const planner = turn(7102);
  supervisor.track(planner);
  service.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: story().worker.id, detail: 'Planner ending.' });
  await planner.end(0);
  await supervisor.idle('tl-1');
});

test('cleanup may purge a released story before its owned process exit is observed', async t => {
  const { service, supervisor, story, logged } = fixture(t);
  const planner = turn(7103);
  supervisor.track(planner);
  service.recordEvent({ story: 'tl-1', type: 'request-cleanup' });
  service.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: story().worker.id, detail: 'Stopped; exit observation pending.' });
  service.recordEvent({ story: 'tl-1', type: 'complete-cleanup', detail: 'Verified dedicated assets removed.' });
  await planner.end(0);
  assert.equal(story(), undefined);
  assert.deepEqual(logged, []);
});

test('after restart a replacement still waits for a released planner recorded in history', async t => {
  const living = new Set([7101]);
  const { service, supervisor, story } = fixture(t, { alive: pid => living.has(pid), bootedAt: 0 });
  service.recordEvent({ story: 'tl-1', type: 'turn-started', assignment: story().worker.id, pid: 7101, log: '/logs/planner.log' });
  service.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: story().worker.id, detail: 'Plan submitted; process finishing.' });
  for (let index = 0; index < 45; index += 1) service.recordEvent({ story: 'tl-1', type: 'activity', detail: 'Progress ' + index });
  let idle = false;
  const waiting = supervisor.idle('tl-1', 5).then(() => { idle = true; });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(idle, false);
  living.clear();
  await waiting;
  assert.equal(idle, true);
  living.add(7101);
  await supervisor.idle('tl-1');
});

test('a turn recorded before the machine last started is gone, whatever process has its ID now', t => {
  const { service, supervisor, story } = fixture(t, { alive: () => true, bootedAt: Date.now() + 60000 });
  service.recordEvent({ story: 'tl-1', type: 'turn-started', assignment: story().worker.id, pid: 7002, log: '/logs/old.log' });
  supervisor.sweep();
  assert.equal(story().worker.lastTurn.outcome, 'lost');
});

test('a turn the daemon is still waiting on is not swept, and one whose worker was released is dropped', async t => {
  const { service, supervisor, story, logged } = fixture(t, { alive: () => false, bootedAt: 0 });
  const running = turn();
  supervisor.track(running);
  supervisor.sweep();
  assert.equal(story().worker.turn.pid, 4242, 'the daemon hears this one end itself');

  service.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: story().worker.id, detail: 'Stopped by the owner.' });
  await running.end(1);
  assert.equal(story().worker, undefined);
  assert.deepEqual(logged, []);
});

test('a turn that cannot be recorded is reported and not watched', t => {
  const { service, supervisor, story, logged } = fixture(t);
  service.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: story().worker.id, detail: 'Released.' });
  supervisor.track(turn());
  assert.match(logged[0], /tl-1 is running but could not be recorded \(no worker is assigned\)/);
});

test('this process is alive, and a process that has exited is not', async () => {
  assert.equal(isAlive(process.pid), true);
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  await new Promise(resolve => child.once('close', resolve));
  assert.equal(isAlive(child.pid), false);
});

const launchHeld = held => async ({ worktree }, { onTurn }) => {
  const child = spawn(process.execPath, ['-e', "process.stdin.on('end', () => process.exit(0)).resume()"], { cwd: worktree, stdio: ['pipe', 'ignore', 'ignore'] });
  const ended = new Promise(resolve => child.once('close', code => resolve(code)));
  held.release = () => child.stdin.end();
  held.ended = ended;
  onTurn({ session: 'session-9', pid: child.pid, log: join(worktree, 'turn.log'), ended });
  return { session: 'session-9', log: join(worktree, 'turn.log') };
};

test('the daemon starts a story worker, assigns it, and records the turn its program ends', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-daemon-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const dbPath = join(directory, 'stories.sqlite');
  const held = {};
  const center = await start({ port: 0, dbPath, launch: launchHeld(held) });
  const recorder = createConsoleService({ dbPath });
  const port = Number(new URL(center.url).port);
  const story = () => recorder.snapshot().find(item => item.id === 'tl-1');
  try {
    await assert.rejects(requestStart('tl-1', 'kickoff', port), /Story does not exist/);
    recorder.createStory({ story: 'tl-1', title: 'Add export', detail: 'Export rows.', branch: 'tl-1', worktree: join(directory, 'missing'), harness: 'Codex' });
    await assert.rejects(requestStart('tl-1', 'kickoff', port), /worktree .*missing does not exist/);
    recorder.recordEvent({ story: 'tl-1', type: 'assign-worktree', branch: 'tl-1', worktree: directory });
    await assert.rejects(requestStart('tl-1', ' ', port), /Send the kickoff prompt/);

    assert.deepEqual(await requestStart('tl-1', 'kickoff', port), { session: 'session-9', log: join(directory, 'turn.log') });
    assert.equal(story().worker.session, 'session-9');
    assert.ok(story().worker.turn.pid > 0);
    await assert.rejects(requestStart('tl-1', 'kickoff', port), /already has a worker/);

    held.release();
    for (let waited = 0; story().worker.turn && waited < 5000; waited += 50) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(story().worker.lastTurn.code, 0);
    assert.ok(story().events.some(event => event.type === 'turn-ended'));
  } finally {
    held.release?.();
    await held.ended;
    recorder.close();
    await center.close();
  }
});

test('a worker whose program cannot be started is refused with the reason, and nothing is assigned', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-daemon-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const dbPath = join(directory, 'stories.sqlite');
  const center = await start({ port: 0, dbPath, launch: async () => { throw new Error('Codex ended its turn at once with an error (exit code 1).'); } });
  const recorder = createConsoleService({ dbPath });
  try {
    recorder.createStory({ story: 'tl-1', title: 'Add export', detail: 'Export rows.', branch: 'tl-1', worktree: directory, harness: 'Codex' });
    const port = Number(new URL(center.url).port);
    await assert.rejects(requestStart('tl-1', 'kickoff', port), /ended its turn at once with an error/);
    assert.equal(recorder.snapshot().find(item => item.id === 'tl-1').worker, undefined);
  } finally {
    recorder.close();
    await center.close();
  }
});

test('a harness whose workers are not started from the command line gets the table\'s answer, and no worker', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-daemon-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const dbPath = join(directory, 'stories.sqlite');
  const center = await start({ port: 0, dbPath });
  const recorder = createConsoleService({ dbPath });
  try {
    recorder.createStory({ story: 'tl-2', title: 'Add import', detail: 'Import rows.', branch: 'tl-2', worktree: directory, harness: 'Cursor' });
    const answer = await requestStart('tl-2', 'kickoff', Number(new URL(center.url).port));
    assert.equal(answer.noWorkers, true);
    assert.equal(recorder.snapshot()[0].worker, undefined);
  } finally {
    recorder.close();
    await center.close();
  }
});

test('what Jarvis records during a worker\'s turn does not count as the worker reporting', async t => {
  const seen = [];
  const { service, supervisor, story } = fixture(t, { verdict: input => { seen.push(input); return turnVerdict(input); } });
  const running = turn();
  supervisor.track(running);
  service.recordEvent({ story: 'tl-1', type: 'jarvis-woken', handled: story().events[0].seq });
  service.recordEvent({ story: 'tl-1', type: 'jarvis-turn-started', session: 'jarvis-1', pid: 4300, log: '/logs/jarvis-1.log' });
  service.recordEvent({ story: 'tl-1', type: 'activity', assignment: story().worker.id, detail: 'Jarvis looked around.', by: 'jarvis' });
  service.recordEvent({ story: 'tl-1', type: 'jarvis-turn-ended', outcome: 'ended', code: 0, detail: 'Jarvis ended its turn.' });
  await running.end(0);
  assert.deepEqual([seen[0].code, seen[0].recorded], [0, 0]);
  assert.ok(!('adopted' in seen[0]), 'the verdict is not told who started the turn');
  const wake = service.pending().find(event => event.type === 'turn-ended');
  assert.ok(wake, 'a silent worker turn still wakes Jarvis');
  assert.match(wake.detail, /It recorded nothing during the turn/);
});

function provisional(t, { track = false, ...options } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'factory-provisional-'));
  const service = createConsoleService({ dbPath: join(directory, 'stories.db') });
  t.after(() => {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  service.createStory({ story: 'tl-1', title: 'Add export', detail: 'Export rows.', branch: 'tl-1', worktree: directory, harness: 'Codex' });
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', provisional: true });
  const story = () => service.snapshot().find(item => item.id === 'tl-1');
  const log = join(directory, 'turn.log');
  writeFileSync(log, '');
  const living = new Set([7201]);
  const logged = [];
  const supervisor = createSupervisor({ service, alive: pid => living.has(pid), bootedAt: 0, log: line => logged.push(line), ...options });
  let finish;
  const ended = new Promise(resolve => { finish = resolve; });
  if (track) supervisor.track({ story: 'tl-1', pid: 7201, log, ended });
  else service.recordEvent({ story: 'tl-1', type: 'turn-started', assignment: story().worker.id, pid: 7201, log });
  const end = async code => { finish(code); await ended; await null; };
  const printed = '{"type":"thread.started","thread_id":"0199-found"}\n';
  return { service, supervisor, story, log, living, logged, printed, end };
}

test('a sweep gives a provisional worker the session Codex printed after the daemon restarted', t => {
  const { service, supervisor, story, log, printed } = provisional(t);
  supervisor.sweep();
  assert.equal(story().worker.session, undefined, 'nothing printed yet, and the process is still running');
  assert.ok(story().worker, 'the worker is kept while its process lives');
  appendFileSync(log, printed);
  supervisor.sweep();
  assert.equal(story().worker.session, '0199-found');
  assert.ok(service.store.history('tl-1').some(event => event.type === 'worker-session'));
  assert.equal(story().worker.turn.pid, 7201, 'the turn stays recorded');
});

test('a sweep before startup delivery already fills a session Codex printed before the daemon restarted', t => {
  const { supervisor, story, log, printed } = provisional(t);
  appendFileSync(log, printed);
  supervisor.sweep();
  assert.equal(story().worker.session, '0199-found');
});

test('a provisional worker whose turn ended cleanly after printing its id gets the session and is not released', t => {
  const { service, supervisor, story, log, living, printed } = provisional(t);
  appendFileSync(log, printed);
  living.clear();
  supervisor.sweep();
  assert.equal(story().worker.session, '0199-found');
  assert.equal(story().worker.turn, undefined, 'the finished turn is recorded as ended');
  assert.equal(story().worker.lastTurn.outcome, 'lost', 'the daemon never saw how the process ended, and the worker said nothing');
  const wake = service.pending().find(event => event.type === 'turn-ended');
  assert.ok(wake, 'a worker that printed its id and recorded nothing wakes Jarvis');
  assert.match(wake.detail, /no longer running, and how it ended is not known/);
});

test('a silent Codex kickoff that prints its id and exits 0 wakes Jarvis when the daemon owns the turn', async t => {
  const { service, supervisor, story, log, printed, end } = provisional(t, { track: true });
  appendFileSync(log, printed);
  await end(0);
  assert.equal(story().worker.session, '0199-found', 'the daemon filled the session from the log');
  assert.equal(story().worker.lastTurn.outcome, 'ended');
  assert.equal(story().worker.lastTurn.code, 0);
  const wake = service.pending().find(event => event.type === 'turn-ended');
  assert.ok(wake, 'the id the daemon read is not something the worker recorded');
  assert.match(wake.detail, /It recorded nothing during the turn/);
  supervisor.sweep();
  assert.equal(service.pending().filter(event => event.type === 'turn-ended').length, 1);
});

test('a silent Codex kickoff whose id was read while it ran is lost with a wake when the daemon restarts and finds it gone', t => {
  const { service, supervisor, story, log, living, printed } = provisional(t);
  appendFileSync(log, printed);
  supervisor.sweep();
  assert.equal(story().worker.session, '0199-found');
  assert.equal(story().worker.turn.pid, 7201);
  living.clear();
  supervisor.sweep();
  assert.equal(story().worker.lastTurn.outcome, 'lost');
  assert.ok(service.pending().some(event => event.type === 'turn-ended'), 'Jarvis is woken');
});

test('a Codex kickoff that left a question open before exiting 0 does not wake Jarvis, and the daemon-read id does not hide that', async t => {
  const { service, story, log, printed, end } = provisional(t, { track: true });
  appendFileSync(log, printed);
  service.recordEvent({ story: 'tl-1', type: 'question', assignment: story().worker.id, question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  await end(0);
  assert.equal(story().worker.lastTurn.outcome, 'ended');
  assert.ok(!service.pending().some(event => event.type === 'turn-ended'));
});

test('a provisional worker whose process is gone with no id in its log is released after its turn is recorded as ended', t => {
  const { service, supervisor, story, log, living } = provisional(t);
  living.clear();
  supervisor.sweep();
  assert.equal(story().worker, undefined);
  const history = service.store.history('tl-1');
  const ended = history.findIndex(event => event.type === 'turn-ended');
  const released = history.findIndex(event => event.type === 'release-worker');
  assert.ok(released >= 0 && ended > released, 'turn-ended is recorded, then release-worker');
  assert.match(history[released].detail, /Codex ended without reporting a session id/);
  assert.ok(history[released].detail.includes(log), 'the release names the log');
  assert.equal(history[released].by, 'jarvis', 'the release is not news for background Jarvis');
});

test('a provisional worker is never released while its process lives, however many sweeps pass without an id', t => {
  const { supervisor, story } = provisional(t);
  for (let sweep = 0; sweep < 5; sweep += 1) supervisor.sweep();
  assert.ok(story().worker);
  assert.equal(story().worker.turn.pid, 7201);
});

test('the session is read once more when the turn ends, so an id printed just before the end is not lost', t => {
  const { supervisor, story, log, living, printed } = provisional(t);
  supervisor.sweep();
  appendFileSync(log, printed);
  living.clear();
  supervisor.sweep();
  assert.equal(story().worker?.session, '0199-found');
});

test('session(id) settles when a provisional worker gets its session, and when it is released', async t => {
  const first = provisional(t);
  let settled = false;
  const waiting = first.supervisor.session('tl-1').then(() => { settled = true; });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(settled, false);
  appendFileSync(first.log, first.printed);
  first.supervisor.sweep();
  await waiting;
  assert.equal(first.story().worker.session, '0199-found');

  const second = provisional(t);
  const released = second.supervisor.session('tl-1');
  second.living.clear();
  second.supervisor.sweep();
  await released;
  assert.equal(second.story().worker, undefined);
});

test('a session wait asked for after the daemon stopped is refused', async t => {
  const { supervisor, living } = provisional(t);
  const stop = supervisor.start(60000);
  stop();
  const waiting = supervisor.session('tl-1', 5);
  const outcome = await Promise.race([
    waiting.then(() => 'settled', error => error),
    new Promise(resolve => setTimeout(resolve, 300, 'still waiting')),
  ]);
  living.clear();
  supervisor.sweep();
  await waiting.catch(() => {});
  await supervisor.session('no-such-story');
  assert.ok(outcome instanceof Error, 'session() after the stop rejects instead of polling: ' + outcome);
  assert.match(outcome.message, /stopped before the earlier turn ended/);
});

test('session(id) is settled at once for a worker that has its session and for a story with no worker', async t => {
  const { supervisor } = fixture(t);
  await supervisor.session('tl-1');
  await supervisor.session('no-such-story');
});

const storyChanged = () => Object.assign(new Error('Story changed while the event was being recorded. Read it again.'), { status: 409 });

async function endedWithFailingSessionWrite(t, failure) {
  const directory = mkdtempSync(join(tmpdir(), 'factory-session-write-'));
  const real = createConsoleService({ dbPath: join(directory, 'stories.db') });
  t.after(() => {
    real.close();
    rmSync(directory, { recursive: true, force: true });
  });
  real.createStory({ story: 'tl-1', title: 'Add export', detail: 'Export rows.', branch: 'tl-1', worktree: directory, harness: 'Codex' });
  real.recordEvent({ story: 'tl-1', type: 'assign-worker', provisional: true });
  let writes = 0;
  const service = Object.assign(Object.create(real), { recordEvent: event => {
    if (event.type === 'worker-session') {
      writes += 1;
      const error = failure(writes);
      if (error) throw error;
    }
    return real.recordEvent(event);
  } });
  const supervisor = createSupervisor({ service, log: () => {} });
  const story = () => real.snapshot().find(item => item.id === 'tl-1');
  const log = join(directory, 'turn.log');
  writeFileSync(log, '{"type":"thread.started","thread_id":"0199-found"}\n');
  let end;
  const ended = new Promise(resolve => { end = resolve; });
  supervisor.track({ story: 'tl-1', pid: 7201, log, ended });
  end(0);
  await ended;
  await null;
  const history = () => real.store.history('tl-1');
  return { supervisor, story, history, writes: () => writes };
}

async function settles(promise) {
  const outcome = await Promise.race([promise.then(() => 'settled'), new Promise(resolve => setTimeout(() => resolve('pending'), 200))]);
  assert.equal(outcome, 'settled', 'supervisor.session() settles');
}

function assertReleasedWithFoundId({ story, history }) {
  const release = history().find(event => event.type === 'release-worker');
  assert.ok(release, 'the worker is released');
  assert.equal(release.by, 'jarvis');
  assert.ok(release.detail.includes('0199-found'), release.detail);
  assert.match(release.detail, /could not be recorded/);
  assert.doesNotMatch(release.detail, /without reporting a session/);
  assert.equal(story().worker, undefined);
}

test('a Codex worker whose id is in its log but whose session write keeps hitting Story changed is released naming the id, and session() settles', async t => {
  const result = await endedWithFailingSessionWrite(t, () => storyChanged());
  assertReleasedWithFoundId(result);
  assert.ok(result.writes() >= 2, 'the session write is tried again after the turn is recorded as ended');
  await settles(result.supervisor.session('tl-1'));
});

test('a Codex worker whose session write fails once with Story changed keeps the session written again after the turn ends', async t => {
  const result = await endedWithFailingSessionWrite(t, call => (call === 1 ? storyChanged() : undefined));
  const worker = result.story().worker;
  assert.ok(worker, 'the worker is not released');
  assert.equal(worker.session, '0199-found');
  assert.ok(!result.history().some(event => event.type === 'release-worker'));
  await settles(result.supervisor.session('tl-1'));
});

test('a Codex worker whose session write keeps failing with another error is released naming the id, and session() settles', async t => {
  const result = await endedWithFailingSessionWrite(t, () => new Error('database is locked'));
  assertReleasedWithFoundId(result);
  const worker = result.story().worker;
  assert.ok(worker === undefined || worker.session, 'the worker is released or has its session');
  await settles(result.supervisor.session('tl-1'));
});

test('a Codex worker whose session write fails once with another error keeps the session written again after the turn ends', async t => {
  const result = await endedWithFailingSessionWrite(t, call => (call === 1 ? new Error('database is locked') : undefined));
  const worker = result.story().worker;
  assert.ok(worker, 'the worker is not released');
  assert.equal(worker.session, '0199-found');
  assert.ok(!result.history().some(event => event.type === 'release-worker'));
  await settles(result.supervisor.session('tl-1'));
});

const releasedTurn = (service, story, pid, { by } = {}) => {
  const assignment = story().worker.id;
  service.recordEvent({ story: 'tl-1', type: 'turn-started', assignment, pid, log: '/logs/released.log' });
  service.recordEvent({ story: 'tl-1', type: 'release-worker', assignment, detail: 'Handed off from inside the turn.', ...(by ? { by } : {}) });
  return assignment;
};
const endsOf = service => service.store.history('tl-1').filter(event => event.type === 'turn-ended');

test('a released worker\'s turn that fails is recorded with its outcome and wakes Jarvis', async t => {
  const { service, supervisor, story, logged } = fixture(t);
  const running = turn(7200);
  supervisor.track(running);
  const released = story().worker.id;
  service.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: released, detail: 'Handed off from inside the turn.' });
  assert.equal(story().worker, undefined);

  await running.end(1);
  assert.equal(endsOf(service).length, 1, 'the end of the released turn is recorded');
  const [end] = endsOf(service);
  assert.equal(end.worker.id, released);
  assert.match(end.detail, /Worker turn failed \(exit code 1\)/);
  const wake = service.pending().find(event => event.type === 'turn-ended');
  assert.equal(wake.seq, end.seq, 'a failed released turn is news for Jarvis');
  assert.deepEqual(logged, []);
});

test('a released worker\'s turn that ends cleanly is recorded and wakes nobody, whoever released it', async t => {
  const { service, supervisor, story, logged } = fixture(t, { verdict: turnVerdict });
  const worker = turn(7201);
  supervisor.track(worker);
  const released = story().worker.id;
  service.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: released, detail: 'Handed off.' });
  await worker.end(0);
  assert.equal(endsOf(service).length, 1);
  assert.equal(endsOf(service)[0].worker.id, released);
  assert.ok(!service.pending().some(event => event.type === 'turn-ended'), 'the worker\'s own release already said it');

  service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-2' });
  const next = turn(7202);
  supervisor.track(next);
  const second = story().worker.id;
  service.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: second, detail: 'Released by Jarvis.', by: 'jarvis' });
  await next.end(0);
  assert.equal(endsOf(service).length, 2);
  assert.ok(!service.pending().some(event => event.type === 'turn-ended'), 'a turn Jarvis released that ended cleanly is not news, though it recorded nothing');
  assert.deepEqual(logged, []);
});

test('a released turn ending after a new worker was assigned leaves the new worker alone', async t => {
  const { service, supervisor, story, logged } = fixture(t);
  const running = turn(7203);
  supervisor.track(running);
  const released = story().worker.id;
  service.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: released, detail: 'Handed off.' });
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', provisional: true });
  const next = story().worker;

  await running.end(1);
  assert.equal(endsOf(service).length, 1, 'the end of the released turn is recorded');
  assert.deepEqual(story().worker, next, 'no turn, no lastTurn, no session filled, not released as stranded');
  assert.equal(endsOf(service)[0].worker.id, released);
  assert.ok(service.pending().some(event => event.type === 'turn-ended'));
  assert.deepEqual(logged, []);
});

test('a second turn the daemon starts while one is recorded is logged and left untracked', async t => {
  const { service, supervisor, story, logged } = fixture(t);
  const first = turn(7204);
  supervisor.track(first);
  const second = turn(7205);
  supervisor.track(second);
  assert.equal(logged.length, 1, 'the refused start is logged');
  assert.match(logged[0], /A worker turn on tl-1 is running but could not be recorded \(A worker turn is already running\./);
  assert.equal(story().worker.turn.pid, 7204);

  await second.end(1);
  assert.equal(story().worker.turn.pid, 7204, 'the untracked process records nothing');
  assert.equal(endsOf(service).length, 0);
  await first.end(0);
  assert.equal(story().worker.lastTurn.code, 0);
});

test('a replacement waits for a released turn left by an earlier daemon, also once a new worker is assigned', async t => {
  const living = new Set([7206]);
  const { service, supervisor, story } = fixture(t, { alive: pid => living.has(pid), bootedAt: 0, verdict: turnVerdict });
  const released = releasedTurn(service, story, 7206);
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-2' });
  let idle = false;
  const waiting = supervisor.idle('tl-1', 5).then(() => { idle = true; });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(idle, false, 'the released process is still running');
  living.clear();
  await waiting;
  assert.equal(idle, true);
  assert.equal(endsOf(service)[0].worker.id, released, 'the wait recorded the end it was waiting for');
  assert.equal(story().worker.turn, undefined);
});

test('after a restart a released turn whose process is gone is recorded like an assigned one, without waking anyone', t => {
  const { service, supervisor, story, logged } = fixture(t, { alive: () => false, bootedAt: 0, verdict: turnVerdict });
  const released = releasedTurn(service, story, 7207);
  supervisor.sweep();
  assert.equal(endsOf(service).length, 1, 'the sweep records the released turn');
  const [end] = endsOf(service);
  assert.equal(end.worker.id, released);
  assert.match(end.detail, /^Worker ended its turn\./, 'the worker recorded its release, as an assigned turn would');
  assert.ok(!service.pending().some(event => event.type === 'turn-ended'));
  supervisor.sweep();
  assert.equal(endsOf(service).length, 1, 'a released turn is finished once');
  assert.deepEqual(logged, []);
});

test('after a restart a released turn that recorded nothing is lost, and does not wake anyone', t => {
  const { service, supervisor, story } = fixture(t, { alive: () => false, bootedAt: 0, verdict: turnVerdict });
  releasedTurn(service, story, 7208, { by: 'jarvis' });
  supervisor.sweep();
  assert.equal(endsOf(service).length, 1, 'the sweep records the released turn');
  const [end] = endsOf(service);
  assert.match(end.detail, /how it ended is not known/);
  assert.ok(!service.pending().some(event => event.type === 'turn-ended'));
});

test('a released turn that recorded nothing is lost though another event was recorded after the release', t => {
  const { service, supervisor, story } = fixture(t, { alive: () => false, bootedAt: 0, verdict: turnVerdict });
  const released = releasedTurn(service, story, 7212, { by: 'jarvis' });
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', provisional: true });
  supervisor.sweep();
  const [end] = endsOf(service);
  assert.equal(end.worker.id, released);
  assert.match(end.detail, /how it ended is not known/);
});

test('after a restart a released turn started before the machine booted is recorded though its pid is alive', t => {
  const { service, supervisor, story } = fixture(t, { alive: () => true, bootedAt: Date.now() + 60000, verdict: turnVerdict });
  releasedTurn(service, story, 7209);
  supervisor.sweep();
  assert.equal(endsOf(service).length, 1);
});

test('after a restart a live released turn started since boot is adopted and left running', t => {
  const { service, supervisor, story } = fixture(t, { alive: () => true, bootedAt: 0, verdict: turnVerdict });
  releasedTurn(service, story, 7210);
  supervisor.sweep();
  assert.equal(endsOf(service).length, 0);
  supervisor.sweep();
  assert.equal(endsOf(service).length, 0);
});

test('the sweep records a released turn with a new worker assigned and does not touch that worker', t => {
  const { service, supervisor, story } = fixture(t, { alive: () => false, bootedAt: 0, verdict: turnVerdict });
  const released = releasedTurn(service, story, 7211);
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', provisional: true });
  const next = story().worker;
  supervisor.sweep();
  assert.equal(endsOf(service).length, 1, 'the sweep records the released turn');
  assert.equal(endsOf(service)[0].worker.id, released);
  assert.deepEqual(story().worker, next);
});

test('a clean turn that recorded an activity and kept its assignment is recorded as a stall that wakes Jarvis, and a second one does not', async t => {
  const { service, supervisor, story } = fixture(t, { verdict: turnVerdict });
  const first = turn(200);
  supervisor.track(first);
  service.recordEvent({ story: 'tl-1', type: 'activity', assignment: story().worker.id, detail: 'Done; Jarvis, please change the phase.' });
  await first.end(0);
  const woken = service.pending().filter(event => event.type === 'turn-ended');
  assert.equal(woken.length, 1);
  assert.ok(woken[0].detail.startsWith(stallPrefix), woken[0].detail);
  assert.ok(!/recorded nothing/.test(woken[0].detail));

  const second = turn(201);
  supervisor.track(second);
  await second.end(0);
  const ended = service.store.history('tl-1').filter(event => event.type === 'turn-ended').sort((a, b) => a.seq - b.seq);
  assert.equal(ended.length, 2);
  assert.ok(ended[1].detail.startsWith(stallPrefix), 'a stall that does not wake still says it stalled: ' + ended[1].detail);
  assert.ok(ended[1].detail.endsWith('It recorded nothing during the turn.'));
  assert.ok(!ended[1].wake);
  assert.equal(service.pending().filter(event => event.type === 'turn-ended').length, 1, 'Jarvis is told once per assignment');
});

test('a turn that leaves a question open is recorded as an ordinary end that wakes nobody', async t => {
  const { service, supervisor, story } = fixture(t, { verdict: turnVerdict });
  const running = turn(300);
  supervisor.track(running);
  service.recordEvent({ story: 'tl-1', type: 'question', assignment: story().worker.id, question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  await running.end(0);
  const ended = service.store.history('tl-1').find(event => event.type === 'turn-ended');
  assert.ok(!ended.detail.startsWith(stallPrefix), ended.detail);
  assert.ok(!ended.wake);
});

test('a pending worker answer keeps a clean turn from waking Jarvis even when a Done on an action question follows it', () => {
  const verdict = story => turnVerdict({ code: 0, recorded: 1, story, history: [] });
  assert.equal(verdict(idleStory({ pendingDecision: { seq: 7, at: 'now', question: 'format' } })).wake, false, 'the worker answer is the pending decision');
  assert.equal(verdict(idleStory({ pendingDecision: null })).wake, true, 'a Done on an action question waits on nobody');
});

test('a withdrawn question waits on nobody, and an open one still does', () => {
  const withdrawn = { id: 'pr-1-1', answer: undefined, withdrawn: { at: 'now', reason: 'The PR merged.' } };
  assert.equal(waitsOnSomebody(idleStory({ questions: [withdrawn] })), false);
  assert.equal(waitsOnSomebody(idleStory({ questions: [withdrawn, { id: 'pr-1-2', answer: undefined }] })), true);
  const verdict = story => turnVerdict({ code: 0, recorded: 1, story, history: [] });
  assert.equal(verdict(idleStory({ questions: [withdrawn] })).wake, true);
});

test('waitingOn names the process of the running turn of a story, and nothing once it ended or for a story without one', async t => {
  const { supervisor } = fixture(t, { alive: () => false });
  assert.equal(supervisor.waitingOn('tl-1'), undefined, 'no turn yet');
  assert.equal(supervisor.waitingOn('no-such-story'), undefined);
  const running = turn(4242);
  supervisor.track(running);
  assert.equal(supervisor.waitingOn('tl-1'), 4242);
  await running.end(0);
  assert.equal(supervisor.waitingOn('tl-1'), undefined);
});

test('waitingOn names the turn of a released worker, which still holds the story', async t => {
  const { service, supervisor, story } = fixture(t, { alive: () => false });
  const running = turn(4343);
  supervisor.track(running);
  service.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: story().worker.id, detail: 'Done.' });
  assert.equal(story().worker, undefined);
  assert.equal(supervisor.waitingOn('tl-1'), 4343);
  await running.end(0);
  assert.equal(supervisor.waitingOn('tl-1'), undefined);
});

test('waitingOn names a turn left by an earlier daemon while its process lives, and nothing once it is gone', t => {
  const living = new Set([7003]);
  const { service, supervisor, story } = fixture(t, { alive: pid => living.has(pid), bootedAt: 0 });
  service.recordEvent({ story: 'tl-1', type: 'turn-started', assignment: story().worker.id, pid: 7003, log: '/logs/old.log' });
  assert.equal(supervisor.waitingOn('tl-1'), 7003);
  living.clear();
  assert.equal(supervisor.waitingOn('tl-1'), undefined);
});

test('waitingOn names a turn this daemon still owns after its release recorded it as stopped', async t => {
  const { service, supervisor, story } = fixture(t, { alive: () => false });
  const running = turn(4545);
  supervisor.track(running);
  service.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: story().worker.id, stopped: true, by: 'jarvis', detail: 'Stopped.' });
  assert.equal(story().releasedWorker, undefined);
  assert.equal(supervisor.waitingOn('tl-1'), 4545);
  await running.end(0);
  assert.equal(supervisor.waitingOn('tl-1'), undefined);
});

test('waitingOn does not take the turn of a story whose id only starts the same way', t => {
  const { service, supervisor, story, directory } = fixture(t, { alive: () => true, bootedAt: 0 });
  service.createStory({ story: 'tl-10', title: 'Other', detail: 'Other.', branch: 'tl-10', worktree: directory, harness: 'Codex' });
  service.recordEvent({ story: 'tl-10', type: 'assign-worker', session: 'worker-10' });
  supervisor.track({ ...turn(555), story: 'tl-10' });
  service.recordEvent({ story: 'tl-1', type: 'turn-started', assignment: story().worker.id, pid: 7003, log: '/logs/old.log' });
  assert.equal(supervisor.waitingOn('tl-1'), 7003);
});

test('a signalled CI resume fails after activity and wakes Jarvis once', async t => {
  const { service, supervisor, story, directory } = fixture(t, { verdict: turnVerdict });
  const write = (type, fields = {}) => service.recordEvent({ story: 'tl-1', type, ...fields });
  write('release-worker', { assignment: story().worker.id, detail: 'Scout finished.' });
  write('handoff', { detail: 'Context pack.' });
  write('plan', { comparison: false, detail: 'Plan.' });
  write('approve');
  for (const detail of ['Tests ready.', 'Red.', 'Green.', 'Gates passed.', 'Mutation tested.', 'Reviewed.']) {
    write('handoff', { detail, command: 'node --test' });
  }
  write('pr-opened', { url: 'https://github.com/acme/widgets/pull/7' });
  write('assign-worker', { session: 'ci-session' });
  for (const event of service.pending()) service.ack(event.seq);
  const child = Object.assign(new EventEmitter(), { pid: 4444 });
  const send = messageWorker({ harness: 'Codex', session: 'ci-session', phase: 'ci', worktree: directory, prompt: 'Watch checks.' }, {
    settings: { permissions: 'restricted', tools: ['git'] }, env: { AI_SDLC_HOME: directory }, spawnProcess: () => child,
    onTurn: turn => supervisor.track({ ...turn, story: 'tl-1' }),
  });
  await new Promise(done => setImmediate(done));
  child.emit('spawn');
  await new Promise(done => setImmediate(done));
  write('activity', { assignment: story().worker.id, detail: 'Waiting on checks.' });
  child.emit('close', null, 'SIGTERM');
  await assert.rejects(send, /signal SIGTERM/);
  supervisor.sweep();
  assert.equal(story().worker.lastTurn.outcome, 'failed');
  assert.equal(story().worker.lastTurn.signal, 'SIGTERM');
  assert.equal(story().worker.lastTurn.code, undefined);
  assert.deepEqual(service.pending().map(item => item.type), ['turn-ended']);
  assert.match(service.pending()[0].detail, /signal SIGTERM/);
});

test('a deliberately stopped failed startup drops the held signal without a second wake', async t => {
  const { supervisor, service, story } = fixture(t, { verdict: turnVerdict });
  const running = turn();
  const held = supervisor.track(running, { hold: true });
  service.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: story().worker.id, by: 'jarvis', stopped: true, detail: 'Launch failed.' });
  const dropping = held.drop();
  await running.end({ signal: 'SIGKILL' });
  await dropping;
  supervisor.sweep();
  assert.equal(story().worker, undefined);
  assert.equal(story().releasedWorker, undefined);
  assert.ok(!service.pending().some(event => event.type === 'turn-ended'));
});

function stoppable(service, story, changes = {}) {
  const running = turn(8100);
  const stops = [];
  const stop = async () => {
    stops.push({ worker: story().worker });
    return true;
  };
  return { ...running, stop, stops, ...changes };
}

const REASON = 'The pull request conflicts with main.';

for (const [name, exit] of [['an exit code', 1], ['a signal', { signal: 'SIGKILL' }]]) {
  test('stop releases the worker as Jarvis before it stops the process, and the end with ' + name + ' wakes nobody', async t => {
    const { service, supervisor, story } = fixture(t, { verdict: turnVerdict });
    for (const event of service.pending()) service.ack(event.seq);
    const running = stoppable(service, story);
    supervisor.track(running);
    await supervisor.stop('tl-1', REASON);
    assert.equal(running.stops.length, 1);
    assert.equal(running.stops[0].worker, undefined, 'the release is recorded before the process is stopped');
    assert.equal(story().worker, undefined);
    assert.equal(story().releasedWorker?.turn.pid, 8100);
    const released = service.store.history('tl-1').find(event => event.type === 'release-worker');
    assert.equal(released.by, 'jarvis');
    assert.ok(released.detail.includes(REASON), released.detail);
    assert.equal(supervisor.waitingOn('tl-1'), 8100, 'a new start waits for the stopped process');
    await running.end(exit);
    const ended = service.store.history('tl-1').find(event => event.type === 'turn-ended');
    assert.equal(ended.worker.lastTurn.outcome, 'ended');
    assert.equal(ended.worker.lastTurn.code, undefined);
    assert.equal(ended.worker.lastTurn.signal, undefined);
    assert.equal(story().releasedWorker, undefined);
    assert.equal(supervisor.waitingOn('tl-1'), undefined);
    assert.deepEqual(service.pending(), []);
  });
}

test('stop keeps the released turn when the process does not stop', async t => {
  const { service, supervisor, story } = fixture(t);
  const running = stoppable(service, story, { stop: async () => false });
  supervisor.track(running);
  await supervisor.stop('tl-1', REASON);
  assert.equal(story().worker, undefined);
  assert.equal(story().releasedWorker?.turn.pid, 8100);
  assert.equal(supervisor.waitingOn('tl-1'), 8100);
});

test('stop reaches a turn that is tracked on hold and not yet followed', async t => {
  const { service, supervisor, story } = fixture(t);
  const running = stoppable(service, story);
  const held = supervisor.track(running, { hold: true });
  await supervisor.stop('tl-1', REASON);
  assert.equal(running.stops.length, 1);
  assert.equal(story().worker, undefined);
  held.follow();
  await running.end(1);
  assert.equal(story().releasedWorker, undefined);
});

test('stop does nothing for a turn with no handle, an adopted turn, or no turn', async t => {
  const { service, supervisor, story } = fixture(t, { alive: () => true, bootedAt: 0 });
  const assigned = story().worker.id;
  await supervisor.stop('tl-1', REASON);
  assert.equal(story().worker?.id, assigned, 'no turn');
  service.recordEvent({ story: 'tl-1', type: 'turn-started', assignment: assigned, pid: 7003, log: '/logs/old.log' });
  await supervisor.stop('tl-1', REASON);
  assert.equal(story().worker?.id, assigned, 'adopted turn');
  service.recordEvent({ story: 'tl-1', type: 'turn-ended', assignment: assigned, outcome: 'ended', code: 0, detail: 'Done.' });
  const running = turn(8200);
  supervisor.track(running);
  await supervisor.stop('tl-1', REASON);
  assert.equal(story().worker?.id, assigned, 'no handle');
  await running.end(0);
});

test('the end of a stopped turn says the Command Center stopped it and where its log is', async t => {
  const { service, supervisor, story } = fixture(t);
  const running = stoppable(service, story);
  supervisor.track(running);
  await supervisor.stop('tl-1', REASON);
  await running.end(1);
  const ended = service.store.history('tl-1').find(event => event.type === 'turn-ended');
  assert.equal(ended.detail, 'Worker turn was stopped by the Command Center.\nSee /logs/worker-1.log.');
});

test('a stopped turn whose end cannot be recorded is logged, and nothing else is recorded for it', async t => {
  const { service, supervisor, story, logged } = fixture(t);
  const running = stoppable(service, story);
  supervisor.track(running);
  await supervisor.stop('tl-1', REASON);
  const recordEvent = service.recordEvent;
  let refused = 0;
  service.recordEvent = event => {
    if (event.type === 'turn-ended' && !refused++) throw new Error('disk full');
    return recordEvent(event);
  };
  await running.end(1);
  assert.deepEqual(logged, ['The end of a stopped worker turn on tl-1 could not be recorded (disk full).']);
  assert.equal(refused, 1);
  assert.ok(!service.store.history('tl-1').some(event => event.type === 'turn-ended'));
});

test('a second stop, after the first released the worker, does nothing', async t => {
  const { service, supervisor, story } = fixture(t);
  const running = stoppable(service, story);
  supervisor.track(running);
  await supervisor.stop('tl-1', REASON);
  const revision = story().revision;
  await assert.doesNotReject(supervisor.stop('tl-1', REASON));
  assert.equal(story().revision, revision);
  assert.equal(running.stops.length, 1);
  await running.end(1);
});

test('the stop handle of an ended turn does not stop a later adopted turn with the same process id', async t => {
  const { service, supervisor, story } = fixture(t, { alive: () => true, bootedAt: 0 });
  const assigned = story().worker.id;
  const running = stoppable(service, story);
  supervisor.track(running);
  await running.end(0);
  service.recordEvent({ story: 'tl-1', type: 'turn-started', assignment: assigned, pid: 8100, log: '/logs/old.log' });
  await supervisor.stop('tl-1', REASON);
  assert.deepEqual(running.stops, []);
  assert.equal(story().worker?.id, assigned);
});
