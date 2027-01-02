import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import * as harnesses from '../adapters/harnesses.mjs';
import { createScoutService as createConsoleService } from '../e2e/scout-story.mjs';
import { createConsoleService as createUnseededService } from './console-service.mjs';
import { createCoordinator } from './coordinator.mjs';
import { requestDelivery, requestStart, start } from './serve.mjs';

const QUIET_MS = 300;
const POLL_MS = 50;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const pauseUntil = (at, ms) => pause(Math.max(0, Date.parse(at) + ms - Date.now()));
const changed = () => Object.assign(new Error('Story changed while the event was being recorded. Read it again.'), { status: 409 });
const settle = () => pause(QUIET_MS * 4 + POLL_MS * 4);
const openings = [['', 0], [' when the daemon opens late', QUIET_MS * 1.5]];
const wokenEvents = rig => rig.history().filter(event => event.type === 'jarvis-woken');
const atOf = (rig, recorded) => Date.parse(rig.history().find(event => event.seq === recorded.seq).at);
const elapsed = (rig, woken, recorded) => Date.parse(woken.at) - atOf(rig, recorded);

async function until(what, check, ms = 8000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = check();
    if (found) return found;
    if (Date.now() > deadline) throw new Error('Timed out waiting for ' + what + '.');
    await pause(20);
  }
}

function turnControl() {
  let end;
  const ended = new Promise(resolve => { end = resolve; });
  return { ended, end };
}

const checkouts = new WeakMap();

function coordinated(t, { harness = 'Codex', quietMs = QUIET_MS, wrap, openDelayMs = 0, service = createConsoleService } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'factory-coordinator-'));
  const dbPath = join(directory, 'stories.sqlite');
  const recorder = service({ dbPath });
  const jarvis = [];
  const workers = [];
  const messages = [];
  let failNext;
  let session = 0;
  const turn = (input, options, kind) => {
    const control = turnControl();
    const log = join(directory, 'turn-' + (jarvis.length + workers.length + messages.length) + '.log');
    writeFileSync(log, '');
    const entry = { input, log, ...control };
    kind.push(entry);
    options?.onTurn?.({ session: input.session, pid: process.pid, log, ended: control.ended });
    return entry;
  };
  let gate;
  let releaseGate;
  let startHeldAt;
  const launch = async (input, options) => {
    if (gate && input.phase !== 'coordinator') {
      startHeldAt ??= Date.now();
      await gate;
    }
    if (failNext && input.phase === 'coordinator') {
      const error = failNext;
      failNext = undefined;
      jarvis.push({ input, failed: error });
      throw error;
    }
    session += 1;
    const name = (input.phase === 'coordinator' ? 'jarvis-' : 'worker-') + session;
    const entry = { session: name };
    const control = turnControl();
    const log = join(directory, name + '.log');
    writeFileSync(log, '');
    Object.assign(entry, { input, log, ...control });
    (input.phase === 'coordinator' ? jarvis : workers).push(entry);
    options?.onTurn?.({ session: name, pid: process.pid, log, ended: control.ended });
    return { session: name, log };
  };
  const base = { messageWorker: async (message, options) => turn(message, options, messages) };
  const adapter = wrap ? wrap(base) : base;
  const adapters = new Map([[harness.toLowerCase(), adapter]]);
  let center;
  const closing = [];
  t.after(async () => {
    for (const done of closing) done();
    releaseGate?.();
    for (const entry of [...jarvis, ...workers, ...messages]) entry.end?.(0);
    await center?.close();
    recorder.close();
    rmSync(directory, { recursive: true, force: true });
    for (const root of checkouts.get(t) ?? []) rmSync(root, { recursive: true, force: true });
  });
  recorder.createStory({ story: 'tl-1', title: 'Add export', detail: 'Export selected rows.', branch: 'tl-1', harness, worktree: directory });
  const story = () => recorder.snapshot().find(item => item.id === 'tl-1');
  const history = () => recorder.store.history('tl-1');
  const ackAll = () => { for (const event of recorder.pending()) recorder.ack(event.seq); };
  return {
    directory, dbPath, recorder, story, history, ackAll, jarvis, workers, messages, closing,
    jarvisMessages: () => messages.filter(entry => entry.input.phase === 'coordinator'),
    jarvisTurns: () => jarvis.length + messages.filter(entry => entry.input.phase === 'coordinator').length,
    failNextLaunch: error => { failNext = error; },
    holdWorkerStart: () => {
      gate = new Promise(resolve => { releaseGate = resolve; });
      return releaseGate;
    },
    get startHeldAt() { return startHeldAt; },
    open: async (options = {}) => {
      await pause(openDelayMs);
      center = await start({ port: 0, dbPath, launch, adapters, turnPollMs: POLL_MS, quietMs, ...options });
      return { center, port: Number(new URL(center.url).port) };
    },
    close: async () => { await center?.close(); center = undefined; },
  };
}

const staffed = rig => rig.recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'planner-1' });
const noNews = /No news: nobody is working on tl-1 in planning: no worker, nothing pending, no open question\. Staff it, or record blocked or a question\./;
const stuckPrompt = "Action for you: nobody is working on tl-1 in planning, and Jarvis's turn did not staff it. Start a worker or tell Jarvis what to do, then choose Done.";
const stuckNotice = story => story.questions.find(question => question.id.startsWith('action-jarvis-') && /nobody is working/.test(question.prompt));
const notices = rig => rig.story().questions.filter(question => question.id.startsWith('action-jarvis-'));

function scoutHandedOff(rig) {
  rig.recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'scout-1' });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: rig.story().worker.id, detail: 'Scout finished.' });
  return rig.recorder.recordEvent({ story: 'tl-1', type: 'handoff', detail: 'Context pack ready.' });
}

for (const [late, openDelayMs] of openings) test('news on a story with no worker wakes a background Jarvis once the story has been quiet, in its harness and worktree' + late, async t => {
  const rig = coordinated(t, { openDelayMs });
  const handoff = scoutHandedOff(rig);
  const anchor = Date.parse(rig.story().updatedAt);
  const { port } = await rig.open();
  await pause(QUIET_MS / 3);
  if (Date.now() - anchor < QUIET_MS) assert.equal(rig.jarvisTurns(), 0, 'Jarvis waits for the story to be quiet');
  await until('a background Jarvis turn', () => rig.jarvis.length);
  const [{ input }] = rig.jarvis;
  assert.deepEqual([input.harness, input.worktree, input.phase], ['Codex', rig.directory, 'coordinator']);
  assert.match(input.prompt, /tl-1/);
  assert.ok(input.prompt.includes(String(handoff.seq)), 'the kickoff names the news it carries');
  assert.ok(input.prompt.includes('Console database: ' + rig.dbPath) || input.prompt.includes(rig.dbPath));
  assert.ok(input.prompt.includes(String(port)), 'the kickoff names the daemon it can start workers through');
  const background = input.prompt.match(/\S*BACKGROUND\.md/)?.[0];
  assert.ok(background && existsSync(background), 'the kickoff points at the background Jarvis instructions, which exist: ' + background);
  assert.ok(!rig.workers.length, 'the daemon does not staff the role itself');
  const woken = rig.history().find(event => event.type === 'jarvis-woken');
  assert.ok(woken, 'the wake is recorded before the launch');
  assert.ok(Date.parse(woken.at) - anchor >= QUIET_MS, 'woken before the story had been quiet');
  assert.equal(rig.story().jarvis.handled, handoff.seq);
  await until('the Jarvis turn to be recorded', () => rig.story().jarvis?.turn);
  assert.equal(rig.story().jarvis.session, rig.jarvis[0].session);
});

test('news already given to a finished Jarvis turn does not wake it again', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  staffed(rig);
  rig.jarvis[0].end(0);
  await until('the Jarvis turn to end', () => rig.story().jarvis?.lastTurn);
  assert.equal(rig.story().jarvis.lastTurn.outcome, 'ended');
  await settle();
  assert.equal(rig.jarvisTurns(), 1, 'the unacknowledged handoff was already seen');
});

test('news recorded during a Jarvis turn gets exactly one follow-up turn on the same session, after the first ends', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  const question = rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  const answer = rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 1 });
  await settle();
  assert.equal(rig.jarvisTurns(), 1, 'a story never has two Jarvis turns running');
  rig.jarvis[0].end(0);
  await until('the follow-up turn', () => rig.jarvisMessages().length);
  const [followUp] = rig.jarvisMessages();
  assert.deepEqual([followUp.input.session, followUp.input.phase, followUp.input.worktree], [rig.jarvis[0].session, 'coordinator', rig.directory]);
  assert.ok(followUp.input.prompt.includes(String(question.seq)) && followUp.input.prompt.includes(String(answer.seq)), 'one turn carries every pending news seq');
  assert.equal(rig.story().jarvis.handled, answer.seq);
  staffed(rig);
  followUp.end(0);
  await until('the follow-up to end', () => !rig.story().jarvis?.turn && rig.history()[0].type === 'jarvis-turn-ended');
  await settle();
  assert.equal(rig.jarvisTurns(), 2);
});

test('what Jarvis records itself never wakes it', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0, by: 'jarvis' });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'blocked', detail: 'Needs the owner.', by: 'jarvis' });
  rig.jarvis[0].end(0);
  await until('the Jarvis turn to end', () => rig.story().jarvis?.lastTurn);
  await settle();
  assert.equal(rig.jarvisTurns(), 1);
});

test('a story whose only news came from the owner\'s Jarvis chat is not woken', async t => {
  const rig = coordinated(t);
  rig.ackAll();
  rig.recorder.recordEvent({ story: 'tl-1', type: 'handoff', detail: 'Context pack ready.', by: 'jarvis' });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0, by: 'jarvis' });
  await rig.open();
  await settle();
  assert.equal(rig.jarvisTurns(), 0);
});

test('a decision for a story with no worker is handed to the background Jarvis, and stays pending until it is handled', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  rig.ackAll();
  rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0, by: 'jarvis' });
  const { port } = await rig.open();
  await settle();
  assert.equal(rig.jarvisTurns(), 0);
  const answer = rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 1 });
  assert.deepEqual(await requestDelivery('tl-1', port), { story: 'tl-1', seqs: [answer.seq], told: 'nobody',
    reason: 'No worker is assigned to tl-1, so no worker was told; the decisions stay pending. Staff the phase, then deliver.' });
  await until('a background Jarvis turn', () => rig.jarvis.length);
  assert.ok(rig.jarvis[0].input.prompt.includes(String(answer.seq)));
  assert.ok(rig.recorder.pending().some(event => event.seq === answer.seq));
});

function staleAnswer(t) {
  const attempts = [];
  const coordinatorOptions = [];
  const delivered = [];
  let open;
  const gate = new Promise(resolve => { open = resolve; });
  const rig = coordinated(t, { wrap: base => ({ messageWorker: async (message, options) => {
    if (message.phase === 'coordinator') {
      coordinatorOptions.push(options);
      return base.messageWorker(message, options);
    }
    attempts.push(message.session);
    await gate;
    if (options?.current && !options.current()) throw Object.assign(new Error('The assignment changed.'), { code: 'STALE_ASSIGNMENT' });
    delivered.push(message.session);
  } }) });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'scout-1' });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0, by: 'jarvis' });
  rig.ackAll();
  const seen = () => {
    const released = rig.recorder.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: rig.story().worker.id, detail: 'Scout finished.' });
    rig.recorder.recordEvent({ story: 'tl-1', type: 'jarvis-woken', handled: released.seq });
    rig.recorder.recordEvent({ story: 'tl-1', type: 'jarvis-turn-started', session: 'jarvis-seen', pid: process.pid, log: join(rig.directory, 'seen.log') });
  };
  const endSeen = () => rig.recorder.recordEvent({ story: 'tl-1', type: 'jarvis-turn-ended', outcome: 'ended', code: 0, detail: 'Jarvis ended its turn.' });
  return { rig, attempts, coordinatorOptions, delivered, open, seen, endSeen };
}

test('an answer whose delivery went stale with no worker left wakes Jarvis even though an earlier Jarvis turn already saw it', async t => {
  const stale = staleAnswer(t);
  const { rig } = stale;
  const { port } = await rig.open();
  const answer = rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 1 });
  const delivery = requestDelivery('tl-1', port);
  await until('the message to the worker to wait', () => stale.attempts.length === 1);
  stale.seen();
  stale.endSeen();
  stale.open();
  assert.deepEqual(await delivery, { story: 'tl-1', seqs: [answer.seq], told: 'nobody', reason: 'No worker is assigned to tl-1, so no worker was told; the decisions stay pending. Staff the phase, then deliver.' });
  assert.deepEqual(stale.delivered, [], 'the released session was not resumed');
  await until('a Jarvis turn carrying the answer', () => rig.jarvisMessages().length);
  assert.ok(rig.jarvisMessages()[0].input.prompt.includes(String(answer.seq)), 'the wake names the answer');
  assert.deepEqual(stale.coordinatorOptions.map(options => options?.current), [undefined], 'a Jarvis resume is never held back by a worker assignment');
  assert.ok(rig.recorder.pending().some(event => event.seq === answer.seq), 'the answer stays pending until Jarvis handles it');
});

test('the answer a wake carried does not wake Jarvis again, and reaches the worker Jarvis staffs next', async t => {
  const stale = staleAnswer(t);
  const { rig } = stale;
  const { port } = await rig.open();
  const answer = rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 1 });
  const delivery = requestDelivery('tl-1', port);
  await until('the message to the worker to wait', () => stale.attempts.length === 1);
  stale.seen();
  stale.endSeen();
  stale.open();
  await delivery;
  await until('a Jarvis turn carrying the answer', () => rig.jarvisMessages().length);
  rig.jarvisMessages()[0].end(0);
  await until('the Jarvis turn to end', () => !rig.story().jarvis?.turn);
  await settle();
  assert.equal(rig.jarvisMessages().filter(message => !message.input.prompt.includes('No news:')).length, 1, 'a wake that carried the answer is not repeated for it; only the no-news wake for the unstaffed story may follow');
  rig.recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'scout-2' });
  assert.deepEqual(await requestDelivery('tl-1', port), { story: 'tl-1', seqs: [answer.seq], told: 'worker' });
  assert.deepEqual(stale.delivered, ['scout-2']);
});

test('an answer owed to Jarvis while its turn is still running wakes it when that turn ends', async t => {
  const stale = staleAnswer(t);
  const { rig } = stale;
  const { port } = await rig.open();
  const answer = rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 1 });
  const delivery = requestDelivery('tl-1', port);
  await until('the message to the worker to wait', () => stale.attempts.length === 1);
  stale.seen();
  stale.open();
  assert.equal((await delivery).told, 'nobody');
  await settle();
  assert.equal(rig.jarvisMessages().length, 0, 'Jarvis is still in its turn');
  stale.endSeen();
  await until('a Jarvis turn carrying the answer', () => rig.jarvisMessages().length);
  assert.ok(rig.jarvisMessages()[0].input.prompt.includes(String(answer.seq)));
});

test('a story whose worker is between clean turns is left to that worker', async t => {
  const rig = coordinated(t);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'scout-1' });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  rig.ackAll();
  const { port } = await rig.open();
  rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 0 });
  assert.equal((await requestDelivery('tl-1', port)).told, 'worker');
  await settle();
  assert.equal(rig.jarvisTurns(), 0);
  assert.equal(rig.messages.length, 1);
});

test('a worker turn that failed wakes the background Jarvis even though the worker is still assigned', async t => {
  const rig = coordinated(t);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'scout-1' });
  const assignment = rig.story().worker.id;
  rig.recorder.recordEvent({ story: 'tl-1', type: 'turn-started', assignment, pid: 999999, log: join(rig.directory, 'scout.log') });
  rig.ackAll();
  const failed = rig.recorder.recordEvent({ story: 'tl-1', type: 'turn-ended', assignment, outcome: 'failed', code: 1, wake: true, detail: 'Worker turn failed (exit code 1).' });
  await rig.open();
  await until('a background Jarvis turn', () => rig.jarvis.length);
  assert.ok(rig.jarvis[0].input.prompt.includes(String(failed.seq)));
});

test('a failed Jarvis turn asks the owner in plain words, and no Jarvis turn starts until they answer Done', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  writeFileSync(rig.jarvis[0].log, 'starting\nERROR: You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again at 9:12 PM.\n');
  rig.jarvis[0].end(1);
  const notice = await until('the action question', () => rig.story().questions.find(question => question.id.startsWith('action-jarvis-')));
  assert.match(notice.id, /^action-jarvis-\d+$/);
  assert.match(notice.prompt, /^Action for you: Jarvis could not run for tl-1: /);
  assert.match(notice.prompt, /usage limit/i);
  assert.match(notice.prompt, /9:12 PM/);
  assert.match(notice.prompt, /Then choose Done\.$/);
  assert.equal(notice.prompt, 'Action for you: Jarvis could not run for tl-1: Codex reached its usage limit until 9:12 PM. Wait until 9:12 PM, or add Codex credits. Then choose Done.');
  assert.match(notice.options[0], /^Done/);
  assert.match(notice.options[1], /^Hold/);
  assert.equal(notice.recommended, 0);
  assert.deepEqual([rig.story().jarvis.lastTurn.outcome, rig.story().jarvis.lastTurn.code], ['failed', 1]);

  rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  await settle();
  assert.equal(rig.jarvisTurns(), 1, 'no retry while the owner has not answered');

  rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: notice.id, answer: 0 });
  await until('one new Jarvis turn', () => rig.jarvisTurns() === 2);
  await settle();
  assert.equal(rig.jarvisTurns(), 2);
});

test('answering Hold to the Jarvis failure gives no new turn, and the daemon acknowledges the answer itself', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  rig.jarvis[0].end(1);
  const notice = await until('the action question', () => rig.story().questions.find(question => question.id.startsWith('action-jarvis-')));
  const hold = rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: notice.id, answer: 1 });
  await until('the Hold to be acknowledged', () => !rig.recorder.pending().some(event => event.seq === hold.seq));
  await settle();
  assert.equal(rig.jarvisTurns(), 1);
});

test('a Hold answer sent with a detail still holds', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  rig.jarvis[0].end(1);
  const notice = await until('the action question', () => rig.story().questions.find(question => question.id.startsWith('action-jarvis-')));
  const hold = rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: notice.id, answer: 1, detail: 'The owner said hold in chat.' });
  await until('the Hold to be acknowledged', () => !rig.recorder.pending().some(event => event.seq === hold.seq));
  await settle();
  assert.equal(rig.jarvisTurns(), 1);
});

test('an answer to the Jarvis failure that mentions Hold without starting with it does not hold', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  rig.jarvis[0].end(1);
  const notice = await until('the action question', () => rig.story().questions.find(question => question.id.startsWith('action-jarvis-')));
  rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: notice.id, answer: 'Run it again, no need to Hold' });
  await until('one new Jarvis turn', () => rig.jarvisTurns() === 2);
});

test('a Hold answer to an ordinary question is left for Jarvis, not acknowledged as a held failure', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['Hold the export', 'Export all rows'], recommended: 0 });
  const answer = rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 0 });
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  assert.equal(rig.story().jarvis.handled, answer.seq);
  assert.ok(rig.recorder.pending().some(event => event.seq === answer.seq));
});

test('an ordinary answer after a held Jarvis failure is judged by its own question, so it wakes Jarvis', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  rig.jarvis[0].end(1);
  const notice = await until('the action question', () => notices(rig)[0]);
  const hold = rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: notice.id, answer: 1 });
  await until('the Hold to be acknowledged', () => !rig.recorder.pending().some(event => event.seq === hold.seq));
  rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  const answer = rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 0 });
  await until('one new Jarvis turn', () => rig.jarvisTurns() === 2);
  assert.equal(rig.story().jarvis.handled, answer.seq);
  assert.ok(rig.recorder.pending().some(event => event.seq === answer.seq), 'the daemon does not acknowledge it as held');
});

test('a failure no harness recognises is described with the last log line and the log path', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  writeFileSync(rig.jarvis[0].log, 'reading the handover\nTypeError: something odd happened\n');
  rig.jarvis[0].end(7);
  const notice = await until('the action question', () => rig.story().questions.find(question => question.id.startsWith('action-jarvis-')));
  assert.match(notice.prompt, /Jarvis stopped with an error/);
  assert.ok(notice.prompt.includes('TypeError: something odd happened'));
  assert.ok(notice.prompt.includes(rig.jarvis[0].log));
});

for (const [name, log, code, detail] of [
  ['a signalled Jarvis turn names its signal without an exit code', '', { signal: 'SIGTERM' }, /^Jarvis turn failed \(signal SIGTERM\)\.\nSee [^\n]+\.log\.$/],
  ['a failed Jarvis turn with output records its last line and its log', 'starting\nboom\n', 1, /^Jarvis turn failed \(exit code 1\)\.\nboom\nSee [^\n]+\.log\.$/],
  ['a failed Jarvis turn without output records only its log', '', 1, /^Jarvis turn failed \(exit code 1\)\.\nSee [^\n]+\.log\.$/],
  ['a clean Jarvis turn with output records its log without the output', 'starting\nboom\n', 0, /^Jarvis ended its turn\.\nSee [^\n]+\.log\.$/],
]) test(name, async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  writeFileSync(rig.jarvis[0].log, log);
  rig.jarvis[0].end(code);
  const ended = await until('the turn to end', () => rig.history().find(event => event.type === 'jarvis-turn-ended'));
  assert.match(ended.detail, detail);
  assert.ok(ended.detail.endsWith('\nSee ' + rig.jarvis[0].log + '.'));
});

test('a Jarvis launch that fails at once is recorded as a failed turn with its error, and is not retried', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  rig.failNextLaunch(new Error('Codex ended its turn at once with an error (exit code 1).\nFailed to authenticate: model "no-such-model" does not exist'));
  await rig.open();
  const notice = await until('the action question', () => rig.story().questions.find(question => question.id.startsWith('action-jarvis-')));
  assert.ok(notice.prompt.includes('no-such-model'));
  assert.equal(rig.story().jarvis.lastTurn.outcome, 'failed');
  assert.equal(rig.story().jarvis.turn, undefined);
  await settle();
  assert.equal(rig.jarvis.length, 1);
});

test('a wake that a restart interrupted before its turn was recorded is reported as lost, not launched again', async t => {
  const rig = coordinated(t);
  const handoff = scoutHandedOff(rig);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'jarvis-woken', handled: handoff.seq });
  await rig.open();
  const notice = await until('the action question', () => rig.story().questions.find(question => question.id.startsWith('action-jarvis-')));
  assert.ok(notice);
  assert.equal(rig.story().jarvis.lastTurn.outcome, 'lost');
  await settle();
  assert.equal(rig.jarvisTurns(), 0);
});

test('a Jarvis turn left running by an earlier daemon is adopted, and one whose process is gone is recorded as lost', async t => {
  const rig = coordinated(t);
  const handoff = scoutHandedOff(rig);
  const gone = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  await new Promise(resolve => gone.once('close', resolve));
  rig.recorder.recordEvent({ story: 'tl-1', type: 'jarvis-woken', handled: handoff.seq });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'jarvis-turn-started', session: 'jarvis-old', pid: gone.pid, log: join(rig.directory, 'old.log') });
  await rig.open();
  await until('the lost turn', () => rig.story().jarvis?.lastTurn?.outcome === 'lost');
  assert.ok(rig.story().questions.some(question => question.id.startsWith('action-jarvis-')));
  await settle();
  assert.equal(rig.jarvisTurns(), 0);
});

test('a failed delivery the daemon recorded is not Jarvis\'s own work, so a Jarvis turn gone after a restart is lost', async t => {
  const rig = coordinated(t);
  const handoff = scoutHandedOff(rig);
  const gone = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  await new Promise(resolve => gone.once('close', resolve));
  rig.recorder.recordEvent({ story: 'tl-1', type: 'jarvis-woken', handled: handoff.seq });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'jarvis-turn-started', session: 'jarvis-old', pid: gone.pid, log: join(rig.directory, 'old.log') });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'activity', by: 'jarvis', detail: "The Command Center could not deliver the owner's answer (event seq 4) to this worker: gone. It stays pending, and Jarvis is being woken." });
  await rig.open();
  await until('the lost turn', () => rig.story().jarvis?.lastTurn?.outcome === 'lost');
  assert.ok(rig.story().questions.some(question => question.id.startsWith('action-jarvis-')));
});

async function leftByAnEarlierDaemon(t, record) {
  const rig = coordinated(t);
  const handoff = scoutHandedOff(rig);
  const gone = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  await new Promise(resolve => gone.once('close', resolve));
  rig.recorder.recordEvent({ story: 'tl-1', type: 'jarvis-woken', handled: handoff.seq });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'jarvis-turn-started', session: 'jarvis-old', pid: gone.pid, log: join(rig.directory, 'old.log') });
  record(rig);
  await rig.open();
  await until('the turn to be settled', () => rig.story().jarvis?.lastTurn);
  return rig;
}

test('what others record during a Jarvis turn is not its work, so a turn gone after a restart is lost', async t => {
  const rig = await leftByAnEarlierDaemon(t, staffed);
  assert.equal(rig.story().jarvis.lastTurn.outcome, 'lost');
});

test('only an activity is discounted as a failed delivery notice, so another Jarvis event worded the same is its work', async t => {
  const rig = await leftByAnEarlierDaemon(t, ({ recorder }) => recorder.recordEvent({ story: 'tl-1', type: 'blocked', by: 'jarvis',
    detail: "The Command Center could not deliver the owner's answer, so Jarvis needs the owner." }));
  assert.equal(rig.story().jarvis.lastTurn.outcome, 'ended');
});

test('a Jarvis turn can start the next worker without waiting for itself to end', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  const { port } = await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  const started = requestStart('tl-1', 'You are the planner for tl-1.', port).then(() => 'started', error => error.message);
  assert.equal(await Promise.race([started, pause(3000).then(() => 'still waiting')]), 'started');
  assert.equal(rig.story().worker.role, 'planner');
  assert.equal(rig.workers.length, 1);
});

test('the owner\'s chat and the background Jarvis starting a worker at once produce one worker', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  const { port } = await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  const results = await Promise.allSettled([
    requestStart('tl-1', 'Planner kickoff from the background Jarvis.', port),
    requestStart('tl-1', 'Planner kickoff from the owner\'s chat.', port),
  ]);
  assert.deepEqual(results.map(result => result.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(rig.workers.length, 1);
});

test('a plan approval with no worker starts the test author once and wakes no Jarvis', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'plan', comparison: true, detail: 'Export selected rows.' });
  rig.ackAll();
  const { center, port } = await rig.open();
  const response = await fetch(center.url + 'api/decision', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: center.url.slice(0, -1) },
    body: JSON.stringify({ story: 'tl-1', type: 'approve', planSeq: rig.story().planSeq, revision: rig.story().revision }),
  });
  assert.equal(response.status, 200);
  await pause(QUIET_MS * 2);
  await requestDelivery('tl-1', port);
  await settle();
  assert.equal(rig.workers.length, 1);
  assert.equal(rig.workers[0].input.phase, 'testing');
  assert.equal(rig.jarvisTurns(), 0);
});

test('an approval waiting when the daemon starts starts the test author and wakes no Jarvis', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'plan', comparison: true, detail: 'Export selected rows.' });
  rig.ackAll();
  rig.recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  await rig.open();
  await until('the test author', () => rig.workers.length);
  await settle();
  assert.equal(rig.workers.length, 1);
  assert.equal(rig.jarvisTurns(), 0);
});

test('stories in harnesses that do not start workers from the command line are never woken', async t => {
  for (const harness of ['GitHub Copilot app', 'Cursor']) {
    await t.test(harness, async t => {
      const rig = coordinated(t, { harness });
      rig.recorder.recordEvent({ story: 'tl-1', type: 'handoff', detail: 'Context pack ready.' });
      await rig.open();
      await settle();
      assert.equal(rig.jarvisTurns(), 0);
    });
  }
});

test('a closed story is never woken', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  const write = (type, extra = {}) => rig.recorder.recordEvent({ story: 'tl-1', type, ...extra });
  write('plan', { comparison: false, detail: 'Export selected rows.' });
  write('approve');
  write('handoff', { detail: 'Red verified.', command: 'node --test' });
  write('handoff', { detail: 'Green.', command: 'node --test' });
  write('handoff', { detail: 'Gates pass.', command: 'node --test' });
  write('handoff', { detail: 'Gates pass.', command: 'node --test' });
  write('handoff', { detail: 'Mutation pass.', command: 'npx stryker run' });
  write('handoff', { detail: 'Review clean.' });
  write('pr-opened', { url: 'https://github.com/acme/widgets/pull/1' });
  write('retro-start', { detail: 'Retro before the merge.' });
  write('handoff', { detail: 'Lessons recorded.' });
  write('merged', { detail: 'Merged.' });
  assert.equal(rig.story().phase, 'closed');
  await rig.open();
  await settle();
  assert.equal(rig.jarvisTurns(), 0);
});

test('a merged story whose retro has not finished is woken, since the retro still has to run', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  const write = (type, extra = {}) => rig.recorder.recordEvent({ story: 'tl-1', type, ...extra });
  write('plan', { comparison: false, detail: 'Export selected rows.' });
  write('approve');
  write('handoff', { detail: 'Red verified.', command: 'node --test' });
  write('handoff', { detail: 'Green.', command: 'node --test' });
  write('handoff', { detail: 'Gates pass.', command: 'node --test' });
  write('handoff', { detail: 'Gates pass.', command: 'node --test' });
  write('handoff', { detail: 'Mutation pass.', command: 'npx stryker run' });
  write('handoff', { detail: 'Review clean.' });
  write('pr-opened', { url: 'https://github.com/acme/widgets/pull/1' });
  write('diagram-start', { detail: 'Draw it.' });
  write('merged', { detail: 'Merged.' });
  assert.equal(rig.story().phase, 'retro');
  rig.ackAll();
  write('question', { question: 'keep', prompt: 'Keep the lesson?', options: ['Yes', 'No'], recommended: 0 });
  write('answer', { question: 'keep', answer: 0 });
  await rig.open();
  await until('a background Jarvis turn for the retro', () => rig.jarvis.length);
});

test('the board is told a story is waiting on Jarvis, since when and why, and then that Jarvis is checking it', async t => {
  const rig = coordinated(t, { quietMs: 2000 });
  scoutHandedOff(rig);
  const { center } = await rig.open();
  const shown = async () => (await fetch(center.url + 'api/stories').then(response => response.json())).find(item => item.id === 'tl-1');
  let waiting;
  for (let attempt = 0; !waiting && attempt < 30; attempt += 1) {
    waiting = (await shown()).waitingOnJarvis;
    if (!waiting) await pause(50);
  }
  assert.ok(waiting, 'the story frame says it is waiting on Jarvis');
  assert.ok(Date.parse(waiting.since) <= Date.now());
  assert.match(waiting.why, /handed off/i);
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn, 8000);
  const checking = await shown();
  assert.ok(checking.jarvis?.turn, 'the story frame carries the running Jarvis turn');
  assert.equal(checking.waitingOnJarvis, undefined);
});

async function failedWorkerStory(rig) {
  rig.recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'scout-1' });
  const assignment = rig.story().worker.id;
  rig.recorder.recordEvent({ story: 'tl-1', type: 'turn-started', assignment, pid: 999999, log: join(rig.directory, 'scout.log') });
  rig.ackAll();
  rig.recorder.recordEvent({ story: 'tl-1', type: 'turn-ended', assignment, outcome: 'failed', code: 1, wake: true, detail: 'Worker turn failed (exit code 1).' });
  const { center } = await rig.open();
  await until('a background Jarvis turn', () => rig.jarvis.length);
  rig.jarvis[0].end(1);
  const notice = await until('the action question', () => rig.story().questions.find(question => question.id.startsWith('action-jarvis-')));
  return { center, notice };
}

const answerThroughDashboard = (center, rig, question, answer) => fetch(center.url + 'api/decision', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: center.url.slice(0, -1) },
  body: JSON.stringify({ story: 'tl-1', type: 'answer', question, answer, revision: rig.story().revision }),
});

test('Done to a Jarvis failure on a story whose worker is idle after a failed turn gives Jarvis a new turn and tells the worker nothing', async t => {
  const rig = coordinated(t);
  const { center, notice } = await failedWorkerStory(rig);
  assert.equal((await answerThroughDashboard(center, rig, notice.id, 0)).status, 200);
  await pause(2500);
  await settle();
  assert.equal(rig.messages.filter(entry => entry.input.phase !== 'coordinator').length, 0, 'the answer is not delivered to the worker');
  assert.equal(rig.jarvisTurns(), 2, 'exactly one new Jarvis turn');
});

test('Done to a Jarvis failure gives Jarvis a new turn even when no worker turn-ended is pending', async t => {
  const rig = coordinated(t);
  const { center, notice } = await failedWorkerStory(rig);
  rig.ackAll();
  assert.equal((await answerThroughDashboard(center, rig, notice.id, 0)).status, 200);
  await pause(2500);
  await settle();
  assert.equal(rig.messages.filter(entry => entry.input.phase !== 'coordinator').length, 0, 'the answer is not delivered to the worker');
  assert.equal(rig.jarvisTurns(), 2, 'exactly one new Jarvis turn');
});

test('a testing story with no worker and a pending approval wakes Jarvis once the story is blocked', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'plan', comparison: true, detail: 'Export selected rows.' });
  rig.ackAll();
  rig.recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'blocked', detail: 'Bruce Banner could not start after plan approval: boom' });
  assert.equal(rig.story().phase, 'testing');
  assert.ok(rig.story().blocked);
  await rig.open();
  await settle();
  assert.equal(rig.workers.length, 0);
  assert.equal(rig.jarvisTurns(), 1, 'the blocked story is handed to Jarvis');
});

test('a Jarvis turn an earlier daemon left, whose process is gone but which recorded its own work, is recorded as ended', async t => {
  const rig = coordinated(t);
  const handoff = scoutHandedOff(rig);
  const gone = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  await new Promise(resolve => gone.once('close', resolve));
  rig.recorder.recordEvent({ story: 'tl-1', type: 'jarvis-woken', handled: handoff.seq });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'jarvis-turn-started', session: 'jarvis-old', pid: gone.pid, log: join(rig.directory, 'old.log') });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'activity', detail: 'Jarvis checked the story.', by: 'jarvis' });
  staffed(rig);
  await rig.open();
  await until('the finished turn', () => rig.story().jarvis?.lastTurn);
  assert.equal(rig.story().jarvis.lastTurn.outcome, 'ended');
  assert.ok(!rig.story().questions.some(question => question.id.startsWith('action-jarvis-')));
  await settle();
  assert.equal(rig.jarvisTurns(), 0);
});

test('the turn after a failed Jarvis turn starts a fresh session rather than resuming the failed one', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  assert.ok(rig.story().jarvis.session);
  rig.jarvis[0].end(1);
  const notice = await until('the action question', () => rig.story().questions.find(question => question.id.startsWith('action-jarvis-')));
  rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: notice.id, answer: 0 });
  await until('one new Jarvis turn', () => rig.jarvisTurns() === 2);
  await settle();
  assert.equal(rig.jarvis.length, 2, 'the new turn is launched');
  assert.equal(rig.jarvisMessages().length, 0, 'the failed session is not resumed');
});

test('a failed Jarvis turn is described by its last log line, not by an earlier usage limit line', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  writeFileSync(rig.jarvis[0].log, 'ERROR: You’ve hit your usage limit. Try again at 9:12 PM.\nretrying\nTypeError: boom\n');
  rig.jarvis[0].end(1);
  const notice = await until('the action question', () => rig.story().questions.find(question => question.id.startsWith('action-jarvis-')));
  assert.match(notice.prompt, /Jarvis stopped with an error: TypeError: boom/);
  assert.doesNotMatch(notice.prompt, /usage limit/i);
});

test('a Done a finished Jarvis turn was given does not open the gate for later ordinary worker news', async t => {
  const rig = coordinated(t);
  const { center, notice } = await failedWorkerStory(rig);
  assert.equal((await answerThroughDashboard(center, rig, notice.id, 0)).status, 200);
  await until('the Jarvis turn for Done', () => rig.jarvisTurns() === 2);
  const [turn] = [...rig.jarvis.slice(1), ...rig.jarvisMessages()];
  turn.end(0);
  await until('the Jarvis turn to end', () => !rig.story().jarvis?.turn);
  await pause(2000);
  for (const entry of rig.messages.filter(entry => entry.input.phase !== 'coordinator')) entry.end(0);
  await until('no worker turn running', () => rig.story().worker && !rig.story().worker.turn);
  await settle();
  const before = rig.jarvisTurns();
  rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  await settle();
  assert.equal(rig.jarvisTurns(), before, 'no further Jarvis turn');
});

test('new review feedback wakes the background Jarvis even while the ci worker is assigned and between turns', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  const write = (type, extra = {}) => rig.recorder.recordEvent({ story: 'tl-1', type, ...extra });
  write('plan', { comparison: false, detail: 'Export selected rows.' });
  write('approve');
  write('handoff', { detail: 'Red verified.', command: 'node --test' });
  write('handoff', { detail: 'Green.', command: 'node --test' });
  write('handoff', { detail: 'Gates pass.', command: 'node --test' });
  write('handoff', { detail: 'Gates pass.', command: 'node --test' });
  write('handoff', { detail: 'Mutation pass.', command: 'npx stryker run' });
  write('handoff', { detail: 'Review clean.' });
  const url = 'https://github.com/acme/widgets/pull/1';
  write('pr-opened', { url });
  write('assign-worker', { session: 'hawkeye-1' });
  const assignment = rig.story().worker.id;
  write('turn-started', { assignment, pid: 999999, log: join(rig.directory, 'hawkeye.log') });
  write('turn-ended', { assignment, outcome: 'ended', code: 0, detail: 'Watching checks.' });
  rig.ackAll();
  await rig.open();
  await settle();
  assert.equal(rig.jarvisTurns(), 0, 'nothing is news before the review arrives');
  const observation = (keys, status = 'running') => ({ head: 'a'.repeat(40), status, failedCount: 0, failures: [], review: {
    approvals: [], changesRequested: [], unresolved: keys.length, earlier: 0,
    items: keys.map(key => ({ key, kind: 'thread', author: 'reviewer-a', bot: false, path: 'src/export.mjs', line: 4, excerpt: 'Rename this.', url: url + '#' + key })),
    keys, more: false, lastActivityAt: new Date().toISOString() } });
  const seen = write('pr-observed', { url, observation: observation(['PRRT_1:PRRC_1']) });
  assert.equal(seen.wake, true, 'the store queues the review wake');
  await until('a background Jarvis turn for the review', () => rig.jarvis.length);
  assert.ok(rig.jarvis[0].input.prompt.includes(String(seen.seq)), 'the kickoff carries the review wake');
  assert.ok(rig.story().worker, 'the ci worker stays assigned until Jarvis releases it');
});

test('PRWAKE-1: a new key observed in pr-review while the PR review worker runs wakes Jarvis only after its turn ends', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  const write = (type, extra = {}) => rig.recorder.recordEvent({ story: 'tl-1', type, ...extra });
  write('plan', { comparison: false, detail: 'Export selected rows.' });
  write('approve');
  write('handoff', { detail: 'Red verified.', command: 'node --test' });
  write('handoff', { detail: 'Green.', command: 'node --test' });
  write('handoff', { detail: 'Gates pass.', command: 'node --test' });
  write('handoff', { detail: 'Gates pass.', command: 'node --test' });
  write('handoff', { detail: 'Mutation pass.', command: 'npx stryker run' });
  write('handoff', { detail: 'Review clean.' });
  const url = 'https://github.com/acme/widgets/pull/1';
  write('pr-opened', { url });
  const observation = keys => ({ head: 'a'.repeat(40), status: 'running', failedCount: 0, failures: [], review: {
    approvals: [], changesRequested: [], unresolved: keys.length, earlier: 0,
    items: keys.map(key => ({ key, kind: 'thread', author: 'reviewer-a', bot: false, path: 'src/export.mjs', line: 4, excerpt: 'Rename this.', url: url + '#' + key })),
    keys, more: false, lastActivityAt: new Date().toISOString() } });
  write('pr-observed', { url, observation: observation(['PRRT_1:PRRC_1']) });
  write('pr-review-start', { detail: 'One new thread.' });
  write('assign-worker', { session: 'hawkeye-1' });
  const assignment = rig.story().worker.id;
  write('turn-started', { assignment, pid: process.pid, log: join(rig.directory, 'hawkeye.log') });
  rig.ackAll();
  await rig.open();
  await settle();
  assert.equal(rig.jarvisTurns(), 0, 'nothing is news before the owner replies');
  assert.equal(rig.story().phase, 'pr-review');
  const reply = write('pr-observed', { url, observation: observation(['PRRT_1:PRRC_1', 'PRRT_1:PRRC_2']) });
  assert.equal(reply.wake, true, 'the owner reply is a wake for the store');
  assert.equal(reply.feedback, true, 'it is review feedback');
  assert.ok(rig.recorder.pending().some(event => event.seq === reply.seq), 'the row is pending');
  await settle();
  assert.equal(rig.jarvisTurns(), 0, 'Jarvis is not woken while the PR review worker turn runs');
  write('turn-ended', { assignment, outcome: 'ended', code: 0, detail: 'Waiting on the owner.' });
  await until('a background Jarvis turn for the reply', () => rig.jarvis.length);
  assert.ok(rig.jarvis[0].input.prompt.includes(String(reply.seq)), 'the kickoff carries the pr-observed that held the reply');
});

test('a conflict with main wakes the background Jarvis even while the ci worker is assigned and between turns, and checks that merely pass do not', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  const write = (type, extra = {}) => rig.recorder.recordEvent({ story: 'tl-1', type, ...extra });
  write('plan', { comparison: false, detail: 'Export selected rows.' });
  write('approve');
  write('handoff', { detail: 'Red verified.', command: 'node --test' });
  write('handoff', { detail: 'Green.', command: 'node --test' });
  write('handoff', { detail: 'Gates pass.', command: 'node --test' });
  write('handoff', { detail: 'Gates pass.', command: 'node --test' });
  write('handoff', { detail: 'Mutation pass.', command: 'npx stryker run' });
  write('handoff', { detail: 'Review clean.' });
  const url = 'https://github.com/acme/widgets/pull/1';
  write('pr-opened', { url });
  write('assign-worker', { session: 'hawkeye-1' });
  const assignment = rig.story().worker.id;
  write('turn-started', { assignment, pid: 999999, log: join(rig.directory, 'hawkeye.log') });
  write('turn-ended', { assignment, outcome: 'ended', code: 0, detail: 'Watching checks.' });
  rig.ackAll();
  await rig.open();
  await settle();
  assert.equal(rig.jarvisTurns(), 0, 'nothing is news before the PR is observed');
  const observation = merge => ({ head: 'a'.repeat(40), status: 'passed', failedCount: 0, failures: [], ...(merge ? { merge } : {}) });
  const clean = write('pr-observed', { url, observation: observation('clean') });
  assert.equal(clean.wake, true, 'the first passing observation is a wake for the store');
  await settle();
  assert.equal(rig.jarvisTurns(), 0, 'passing checks with a clean merge do not reach Jarvis past the ci worker');
  const seen = write('pr-observed', { url, observation: observation('conflicting') });
  assert.equal(seen.wake, true, 'the store queues the conflict wake');
  await until('a background Jarvis turn for the conflict', () => rig.jarvis.length);
  assert.ok(rig.jarvis[0].input.prompt.includes(String(seen.seq)), 'the kickoff carries the conflict wake');
  assert.ok(rig.story().worker, 'the ci worker stays assigned until Jarvis releases it');
});

test('a failed check on the story\'s own PR wakes the background Jarvis even while the ci worker is assigned and between turns, and a passing one does not', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  const write = (type, extra = {}) => rig.recorder.recordEvent({ story: 'tl-1', type, ...extra });
  write('plan', { comparison: false, detail: 'Export selected rows.' });
  write('approve');
  write('handoff', { detail: 'Red verified.', command: 'node --test' });
  write('handoff', { detail: 'Green.', command: 'node --test' });
  write('handoff', { detail: 'Gates pass.', command: 'node --test' });
  write('handoff', { detail: 'Gates pass.', command: 'node --test' });
  write('handoff', { detail: 'Mutation pass.', command: 'npx stryker run' });
  write('handoff', { detail: 'Review clean.' });
  const url = 'https://github.com/acme/widgets/pull/1';
  write('pr-opened', { url });
  write('assign-worker', { session: 'hawkeye-1' });
  const assignment = rig.story().worker.id;
  write('turn-started', { assignment, pid: 999999, log: join(rig.directory, 'hawkeye.log') });
  write('turn-ended', { assignment, outcome: 'ended', code: 0, detail: 'Watching checks.' });
  rig.ackAll();
  await rig.open();
  await settle();
  assert.equal(rig.jarvisTurns(), 0, 'nothing is news before the PR is observed');
  const observation = status => ({ head: 'a'.repeat(40), status, failedCount: status === 'failed' ? 1 : 0, failures: status === 'failed' ? ['Tests'] : [], merge: 'clean' });
  const passed = write('pr-observed', { url, observation: observation('passed') });
  assert.equal(passed.wake, true, 'the first passing observation is a wake for the store');
  await settle();
  assert.equal(rig.jarvisTurns(), 0, 'passing checks do not reach Jarvis past the ci worker');
  const seen = write('pr-observed', { url, observation: observation('failed') });
  assert.equal(seen.wake, true, 'the store queues the failed check wake');
  await until('a background Jarvis turn for the failed check', () => rig.jarvis.length);
  assert.ok(rig.jarvis[0].input.prompt.includes(String(seen.seq)), 'the kickoff carries the failed check wake');
  assert.ok(rig.story().worker, 'the ci worker stays assigned until Jarvis releases it');
});

test('a failed check observed during PR review does not wake the background Jarvis past the Hawkeye worker', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  const write = (type, extra = {}) => rig.recorder.recordEvent({ story: 'tl-1', type, ...extra });
  write('plan', { comparison: false, detail: 'Export selected rows.' });
  write('approve');
  write('handoff', { detail: 'Red verified.', command: 'node --test' });
  write('handoff', { detail: 'Green.', command: 'node --test' });
  write('handoff', { detail: 'Gates pass.', command: 'node --test' });
  write('handoff', { detail: 'Gates pass.', command: 'node --test' });
  write('handoff', { detail: 'Mutation pass.', command: 'npx stryker run' });
  write('handoff', { detail: 'Review clean.' });
  const url = 'https://github.com/acme/widgets/pull/1';
  write('pr-opened', { url });
  write('pr-review-start', { detail: 'One new thread from reviewer-a.' });
  write('assign-worker', { session: 'hawkeye-1' });
  const assignment = rig.story().worker.id;
  write('question', { question: 'pr-1-1', prompt: 'Rename the helper?', options: ['Rename it', 'Reply without a change'], recommended: 0 });
  write('turn-started', { assignment, pid: 999999, log: join(rig.directory, 'hawkeye.log') });
  write('turn-ended', { assignment, outcome: 'ended', code: 0, detail: 'Asked the owner.' });
  rig.ackAll();
  await rig.open();
  await settle();
  assert.equal(rig.jarvisTurns(), 0, 'nothing is news while the worker waits on the owner');
  const seen = write('pr-observed', { url, observation: { head: 'a'.repeat(40), status: 'failed', failedCount: 1, failures: ['Tests'] } });
  assert.equal(seen.wake, true, 'the store queues the failed observation');
  assert.equal(rig.story().phase, 'pr-review', 'the failed observation is recorded in PR review');
  await settle();
  assert.equal(rig.jarvisTurns(), 0, 'a failed check in PR review stays with the Hawkeye worker');
  assert.ok(rig.story().worker, 'the worker stays assigned');
});

for (const status of ['merged', 'closed']) {
  test('a ' + status + ' PR observed during PR review wakes the background Jarvis while the Hawkeye worker waits on the owner', async t => {
    const rig = coordinated(t);
    scoutHandedOff(rig);
    const write = (type, extra = {}) => rig.recorder.recordEvent({ story: 'tl-1', type, ...extra });
    write('plan', { comparison: false, detail: 'Export selected rows.' });
    write('approve');
    write('handoff', { detail: 'Red verified.', command: 'node --test' });
    write('handoff', { detail: 'Green.', command: 'node --test' });
    write('handoff', { detail: 'Gates pass.', command: 'node --test' });
    write('handoff', { detail: 'Gates pass.', command: 'node --test' });
    write('handoff', { detail: 'Mutation pass.', command: 'npx stryker run' });
    write('handoff', { detail: 'Review clean.' });
    const url = 'https://github.com/acme/widgets/pull/1';
    write('pr-opened', { url });
    write('pr-review-start', { detail: 'One new thread from reviewer-a.' });
    write('assign-worker', { session: 'hawkeye-1' });
    const assignment = rig.story().worker.id;
    write('question', { question: 'pr-1-1', prompt: 'Rename the helper?', options: ['Rename it', 'Reply without a change'], recommended: 0 });
    write('turn-started', { assignment, pid: 999999, log: join(rig.directory, 'hawkeye.log') });
    write('turn-ended', { assignment, outcome: 'ended', code: 0, detail: 'Asked the owner.' });
    rig.ackAll();
    await rig.open();
    await settle();
    assert.equal(rig.jarvisTurns(), 0, 'nothing is news while the worker waits on the owner');
    const seen = write('pr-observed', { url, observation: { head: 'a'.repeat(40), status, failedCount: 0, failures: [] } });
    assert.equal(seen.wake, true, 'the store queues the ' + status + ' observation');
    await until('a background Jarvis turn for the ' + status + ' PR', () => rig.jarvis.length);
    assert.ok(rig.jarvis[0].input.prompt.includes(String(seen.seq)), 'the kickoff carries the ' + status + ' observation');
  });
}

function stuck(rig) {
  scoutHandedOff(rig);
  rig.ackAll();
}

const rest = rig => until('the Jarvis turn to end', () => rig.story().jarvis?.lastTurn && !rig.story().jarvis.turn);

for (const [late, openDelayMs] of openings) test('a story in a worker phase with no worker and nothing pending wakes Jarvis once it has been quiet, with a kickoff that says nobody is working on it' + late, async t => {
  const rig = coordinated(t, { openDelayMs });
  stuck(rig);
  const anchor = Date.parse(rig.story().updatedAt);
  await rig.open();
  await pause(QUIET_MS / 3);
  if (Date.now() - anchor < QUIET_MS) assert.equal(rig.jarvisTurns(), 0, 'Jarvis waits for the story to be quiet');
  await until('a background Jarvis turn', () => rig.jarvis.length);
  const [{ input }] = rig.jarvis;
  assert.deepEqual([input.harness, input.worktree, input.phase], ['Codex', rig.directory, 'coordinator']);
  assert.match(input.prompt, noNews);
  assert.doesNotMatch(input.prompt, /News \(event seq/);
  assert.ok(input.prompt.includes('BACKGROUND.md'));
  const woken = wokenEvents(rig)[0];
  assert.ok(woken, 'the wake is recorded');
  assert.ok(Date.parse(woken.at) - anchor >= QUIET_MS, 'woken before the story had been quiet');
  assert.equal(rig.story().jarvis.handled ?? 0, 0, 'a wake with no news leaves the handled mark alone');
  assert.ok(!rig.workers.length, 'the daemon does not staff the role itself');
});

test('news the story already carries wakes Jarvis with the news, not the no-news line', async t => {
  const rig = coordinated(t);
  const handoff = scoutHandedOff(rig);
  await rig.open();
  await until('a background Jarvis turn', () => rig.jarvis.length);
  assert.ok(rig.jarvis[0].input.prompt.includes(String(handoff.seq)));
  assert.doesNotMatch(rig.jarvis[0].input.prompt, /No news:/);
  rig.jarvis[0].end(0);
  await rest(rig);
  const ended = rig.history().find(event => event.type === 'jarvis-turn-ended');
  assert.doesNotMatch(ended.detail, /^No-news turn/, 'a turn that carried news is not the no-news turn');
});

test('the turn that ends a no-news wake is marked, and a story it left unstaffed is put to the owner instead of woken again', async t => {
  const rig = coordinated(t);
  stuck(rig);
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  rig.jarvis[0].end(0);
  const ended = await until('the turn to end', () => rig.history().find(event => event.type === 'jarvis-turn-ended'));
  assert.match(ended.detail, /^No-news turn/);
  const notice = await until('the action question', () => stuckNotice(rig.story()));
  assert.match(notice.id, /^action-jarvis-\d+$/);
  assert.equal(notice.prompt, stuckPrompt);
  assert.match(notice.options[0], /^Done/);
  assert.match(notice.options[1], /^Hold/);
  assert.equal(notice.recommended, 0);
  await settle();
  assert.equal(rig.jarvisTurns(), 1, 'one wake per idle spell');
  assert.equal(notices(rig).length, 1, 'one question while the owner has not answered');
});

test('a no-news turn that fails posts the failure question as before, and no stuck question beside it', async t => {
  const rig = coordinated(t);
  stuck(rig);
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  rig.jarvis[0].end(1);
  const notice = await until('the action question', () => notices(rig)[0]);
  assert.match(notice.prompt, /^Action for you: Jarvis could not run for tl-1: /);
  await settle();
  assert.equal(notices(rig).length, 1);
  assert.equal(rig.jarvisTurns(), 1);
  assert.match(rig.history().find(event => event.type === 'jarvis-turn-ended').detail, /^No-news turn/);
});

test('a no-news wake that staffs the story is not followed by a question', async t => {
  const rig = coordinated(t);
  stuck(rig);
  const { port } = await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  await requestStart('tl-1', 'You are the planner for tl-1.', port);
  rig.jarvis[0].end(0);
  await rest(rig);
  await settle();
  assert.equal(notices(rig).length, 0);
  assert.equal(rig.jarvisTurns(), 1);
});

test('a story created and never worked on is woken once and then put to the owner, not woken twice', async t => {
  const rig = coordinated(t);
  assert.equal(rig.story().phase, 'scout');
  assert.equal(rig.history().length, 1, 'the story has only its create event');
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn, 15000);
  rig.jarvis[0].end(0);
  await until('the action question', () => stuckNotice(rig.story()));
  await settle();
  assert.equal(rig.jarvisTurns(), 1);
});

for (const [late, openDelayMs] of openings) test('a freshly created scout story gets a grace of twelve quiet periods before Jarvis is woken' + late, async t => {
  const quietMs = 100;
  const rig = coordinated(t, { quietMs, openDelayMs });
  assert.equal(rig.history().length, 1, 'the story has only its create event');
  const anchor = Date.parse(rig.story().updatedAt);
  await rig.open();
  await pause(quietMs * 3);
  if (Date.now() - anchor < quietMs * 12) assert.equal(rig.jarvisTurns(), 0, 'no wake while the owner may still be starting the daemon');
  await pause(quietMs * 3);
  if (Date.now() - anchor < quietMs * 12) assert.equal(rig.jarvisTurns(), 0, 'still no wake halfway through the grace');
  await until('a background Jarvis turn after the grace', () => rig.jarvis.length, 4000);
  assert.ok(wokenEvents(rig).length === 1);
  assert.ok(Date.parse(wokenEvents(rig)[0].at) - anchor >= quietMs * 12, 'woken before the grace ended');
  assert.equal(rig.jarvisTurns(), 1);
});

for (const [late, openDelayMs] of openings) test('a new story in planning that nobody has staffed wakes Jarvis only after the intake wait' + late, async t => {
  const quietMs = 100;
  const rig = coordinated(t, { quietMs, openDelayMs, service: createUnseededService });
  assert.equal(rig.story().phase, 'planning');
  const anchor = Date.parse(rig.story().updatedAt);
  await rig.open();
  await pause(quietMs * 3);
  if (Date.now() - anchor < quietMs * 12) assert.equal(rig.jarvisTurns(), 0, 'no wake while the owner may still be starting the worker');
  await until('a background Jarvis turn after the wait', () => rig.jarvis.length, 4000);
  assert.ok(Date.parse(wokenEvents(rig)[0].at) - anchor >= quietMs * 12, 'woken before the intake wait ended');
});

test('a scout story whose worker was released keeps the plain quiet period', async t => {
  const quietMs = 100;
  const rig = coordinated(t, { quietMs });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'scout-1' });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: rig.story().worker.id, detail: 'Scout stopped.' });
  assert.equal(rig.story().phase, 'scout');
  rig.ackAll();
  await rig.open();
  await pause(quietMs * 5);
  assert.equal(rig.jarvisTurns(), 1, 'woken well before twelve quiet periods');
});

test('a never staffed scout story with news for Jarvis keeps the plain quiet period', async t => {
  const quietMs = 500;
  const rig = coordinated(t, { quietMs });
  rig.ackAll();
  rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0, by: 'jarvis' });
  const answer = rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 1 });
  assert.equal(rig.story().phase, 'scout');
  await rig.open();
  await until('a background Jarvis turn', () => rig.jarvis.length);
  const [woken] = wokenEvents(rig);
  assert.equal(rig.story().jarvis.handled, answer.seq);
  assert.ok(elapsed(rig, woken, answer) < quietMs * 12, 'news waited out the intake wait');
});

test('a never staffed story past scout and planning keeps the plain quiet period', async t => {
  const quietMs = 500;
  const rig = coordinated(t, { quietMs });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'handoff', detail: 'Context pack ready.' });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'plan', comparison: false, detail: 'Export selected rows.' });
  const approved = rig.recorder.recordEvent({ story: 'tl-1', type: 'approve' });
  rig.ackAll();
  assert.equal(rig.story().phase, 'testing');
  await rig.open();
  await until('a background Jarvis turn', () => rig.jarvis.length);
  assert.ok(elapsed(rig, wokenEvents(rig)[0], approved) < quietMs * 12, 'a testing story waited out the intake wait');
});

test('Hold on the stuck question stops every wake and question until something new happens on the story', async t => {
  const rig = coordinated(t);
  stuck(rig);
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  rig.jarvis[0].end(0);
  const notice = await until('the action question', () => stuckNotice(rig.story()));
  const hold = rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: notice.id, answer: 1 });
  await until('the Hold to be acknowledged', () => !rig.recorder.pending().some(event => event.seq === hold.seq));
  await settle();
  assert.equal(rig.jarvisTurns(), 1, 'no wake after Hold');
  assert.equal(notices(rig).length, 1, 'no new question after Hold');

  rig.recorder.recordEvent({ story: 'tl-1', type: 'activity', detail: 'The owner looked at the story.' });
  await until('a second background Jarvis turn', () => rig.jarvisTurns() === 2);
  const [turn] = rig.jarvisMessages().length ? rig.jarvisMessages() : rig.jarvis.slice(1);
  assert.match(turn.input.prompt, noNews, 'a new event starts a new idle spell with its own wake');
});

test('Done on the stuck question gives Jarvis one more turn, and the question comes back if the story is still unstaffed', async t => {
  const rig = coordinated(t);
  stuck(rig);
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  rig.jarvis[0].end(0);
  const first = await until('the action question', () => stuckNotice(rig.story()));
  rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: first.id, answer: 0 });
  await until('one more Jarvis turn', () => rig.jarvisTurns() === 2);
  rig.ackAll();
  [...rig.jarvisMessages(), ...rig.jarvis.slice(1)][0].end(0);
  const second = await until('the question again', () => notices(rig).find(question => question.id !== first.id && !question.answer));
  assert.equal(second.prompt, stuckPrompt);
  await settle();
  assert.equal(rig.jarvisTurns(), 2, 'one turn for Done, no more until the owner answers again');
});

test('a restart between a no-news wake and the question does not wake Jarvis again', async t => {
  const rig = coordinated(t);
  stuck(rig);
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  rig.jarvis[0].end(0);
  await until('the turn to end', () => rig.history().some(event => event.type === 'jarvis-turn-ended'));
  await rig.close();
  await rig.open();
  await settle();
  assert.equal(rig.jarvisTurns(), 1, 'the mark is a stored event, so the restart does not repeat the wake');
  assert.equal(notices(rig).filter(question => !question.answer).length, 1, 'the owner is asked once');
});

const lessonUrl = 'https://github.com/acme/widgets/pull/2';

function toLessons(rig) {
  scoutHandedOff(rig);
  const write = (type, extra = {}) => rig.recorder.recordEvent({ story: 'tl-1', type, ...extra });
  write('plan', { comparison: false, detail: 'Export selected rows.' });
  write('approve');
  for (const detail of ['Red verified.', 'Green.', 'Gates pass.', 'Gates pass.']) write('handoff', { detail, command: 'node --test' });
  write('handoff', { detail: 'Mutation pass.', command: 'npx stryker run' });
  write('handoff', { detail: 'Review clean.' });
  write('pr-opened', { url: 'https://github.com/acme/widgets/pull/1' });
  write('retro-start', { detail: 'Review lessons.' });
  write('merged', { detail: 'Merged.' });
  write('lesson-pr', { url: lessonUrl, by: 'jarvis' });
  write('handoff', { detail: 'Lessons are in ' + lessonUrl + '.' });
  assert.equal(rig.story().phase, 'lessons');
  rig.ackAll();
  return write;
}

const lessonObservation = (status, extra = {}) => ({ head: 'a'.repeat(40), status, failedCount: status === 'failed' ? 1 : 0, failures: status === 'failed' ? ['Tests'] : [], ...extra });
const lessonReview = keys => ({ approvals: [], changesRequested: [], unresolved: 0, earlier: 0,
  items: keys.map(key => ({ key, kind: 'comment', author: 'reviewer-a', bot: false, excerpt: 'Rename this.', url: lessonUrl + '#' + key })),
  keys, more: false, lastActivityAt: new Date().toISOString() });

test('a lessons story with no worker and nothing pending is not woken with no news, and the owner is not asked', async t => {
  const rig = coordinated(t);
  toLessons(rig);
  await rig.open();
  await settle();
  assert.equal(rig.jarvisTurns(), 0);
  assert.equal(notices(rig).length, 0);
});

for (const [name, observation] of Object.entries({
  'a failed check': lessonObservation('failed'),
  'a comment': lessonObservation('passed', { review: lessonReview(['IC_1']) }),
  'a conflict': lessonObservation('passed', { merge: 'conflicting' }),
  'a merge': lessonObservation('merged'),
  'a closure': lessonObservation('closed'),
})) {
  test('a lesson PR ' + name + ' wakes Jarvis with the lesson observation', async t => {
    const rig = coordinated(t);
    const write = toLessons(rig);
    await rig.open();
    await settle();
    assert.equal(rig.jarvisTurns(), 0, 'nothing is news before the lesson PR changes');
    const seen = write('pr-observed', { url: lessonUrl, observation });
    assert.equal(seen.wake, true);
    await until('a background Jarvis turn for the lesson PR', () => rig.jarvis.length);
    assert.ok(rig.jarvis[0].input.prompt.includes(String(seen.seq)), 'the kickoff carries the lesson PR wake');
  });

  test('a lesson PR ' + name + ' wakes Jarvis even while the lesson worker is assigned and between turns', async t => {
    const rig = coordinated(t);
    const write = toLessons(rig);
    write('assign-worker', { session: 'retro-2' });
    const assignment = rig.story().worker.id;
    write('turn-started', { assignment, pid: 999999, log: join(rig.directory, 'lessons.log') });
    write('turn-ended', { assignment, outcome: 'ended', code: 0, wake: false, detail: 'Replied to the comment.' });
    rig.ackAll();
    await rig.open();
    await settle();
    assert.equal(rig.jarvisTurns(), 0);
    const seen = write('pr-observed', { url: lessonUrl, observation });
    await until('a background Jarvis turn for the lesson PR', () => rig.jarvis.length);
    assert.ok(rig.jarvis[0].input.prompt.includes(String(seen.seq)));
    assert.ok(rig.story().worker, 'the lesson worker stays assigned until Jarvis acts');
  });
}

test('checks that merely pass on a lesson PR do not wake Jarvis', async t => {
  const rig = coordinated(t);
  const write = toLessons(rig);
  await rig.open();
  const seen = write('pr-observed', { url: lessonUrl, observation: lessonObservation('passed') });
  assert.equal(seen.wake, false);
  await settle();
  assert.equal(rig.jarvisTurns(), 0);
});

const lessonStalls = rig => notices(rig).filter(question => /ended its turn in lessons without a phase change/.test(question.prompt));

test('a lesson worker that ends its turn still assigned wakes Jarvis once, and when Jarvis changes nothing the owner is asked', async t => {
  const rig = coordinated(t);
  const write = toLessons(rig);
  write('assign-worker', { session: 'retro-2' });
  const assignment = rig.story().worker.id;
  write('turn-started', { assignment, pid: 999999, log: join(rig.directory, 'lessons.log') });
  write('activity', { assignment, detail: 'Done; Jarvis, please change the phase.' });
  const stall = write('turn-ended', { assignment, outcome: 'ended', code: 0, wake: true, detail: stallDetail + ' It recorded nothing during the turn.' });
  await rig.open();
  await until('a background Jarvis turn', () => rig.jarvis.length);
  assert.ok(rig.jarvis[0].input.prompt.includes(String(stall.seq)), 'the kickoff carries the stall');
  rig.jarvis[0].end(0);
  const notice = await until('the action question', () => lessonStalls(rig)[0]);
  assert.match(notice.options[0], /^Done/);
  await settle();
  assert.equal(rig.jarvisTurns(), 1, 'one wake for the assignment');
});

for (const [name, arrange] of Object.entries({
  'a story in ci': rig => {
    scoutHandedOff(rig);
    const write = (type, extra = {}) => rig.recorder.recordEvent({ story: 'tl-1', type, ...extra });
    write('plan', { comparison: false, detail: 'Export selected rows.' });
    write('approve');
    for (const detail of ['Red verified.', 'Green.', 'Gates pass.', 'Gates pass.']) write('handoff', { detail, command: 'node --test' });
    write('handoff', { detail: 'Mutation pass.', command: 'npx stryker run' });
    write('handoff', { detail: 'Review clean.' });
    write('pr-opened', { url: 'https://github.com/acme/widgets/pull/1' });
    assert.equal(rig.story().phase, 'ci');
  },
  'a story in a phase with no worker': rig => {
    scoutHandedOff(rig);
    rig.recorder.recordEvent({ story: 'tl-1', type: 'plan', comparison: false, detail: 'Export selected rows.' });
    assert.equal(rig.story().phase, 'approval');
  },
  'a story with a worker': rig => staffed(rig),
  'a blocked story': rig => {
    scoutHandedOff(rig);
    rig.recorder.recordEvent({ story: 'tl-1', type: 'blocked', detail: 'Needs the owner.' });
  },
  'a story with an open question': rig => {
    scoutHandedOff(rig);
    rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0, by: 'jarvis' });
  },
  'a story awaiting cleanup': rig => {
    scoutHandedOff(rig);
    rig.recorder.recordEvent({ story: 'tl-1', type: 'request-cleanup' });
  },
})) {
  test(name + ' is not woken with no news', async t => {
    const rig = coordinated(t);
    arrange(rig);
    rig.ackAll();
    await rig.open();
    await settle();
    assert.equal(rig.jarvisTurns(), 0);
    assert.equal(notices(rig).length, 0);
  });
}

for (const [late, openDelayMs] of openings) test('a story whose worker start is in flight is not woken with no news' + late, async t => {
  const rig = coordinated(t, { openDelayMs });
  stuck(rig);
  const release = rig.holdWorkerStart();
  const { port } = await rig.open();
  const started = requestStart('tl-1', 'You are the planner for tl-1.', port).catch(() => {});
  await until('the start to reach the gate', () => rig.startHeldAt);
  if (rig.jarvis.length) {
    rig.jarvis[0].end(0);
    await rest(rig);
  }
  const wokenSinceStart = () => wokenEvents(rig).filter(event => Date.parse(event.at) >= rig.startHeldAt);
  await settle();
  assert.equal(wokenSinceStart().length, 0, 'nobody is idle while a worker is being started');
  release();
  await started;
  await settle();
  assert.equal(wokenSinceStart().length, 0);
  assert.ok(rig.story().worker);
});

test('what Jarvis records while it staffs a story does not make the staffed story look idle', async t => {
  const rig = coordinated(t);
  stuck(rig);
  const { port } = await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  await requestStart('tl-1', 'You are the planner for tl-1.', port);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'activity', detail: 'Jarvis started the planner.', assignment: rig.story().worker.id, by: 'jarvis' });
  rig.jarvis[0].end(0);
  await rest(rig);
  await settle();
  assert.equal(rig.jarvisTurns(), 1);
});

test('a first Codex Jarvis wake is not told to report its program at spawn, and records jarvis-turn-started with the session the launch reports', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  const options = [];
  let entry;
  await rig.open({ launch: async (input, launchOptions) => {
    options.push(launchOptions);
    const control = turnControl();
    entry = { session: '0199-jarvis', ...control };
    launchOptions.onTurn({ session: '0199-jarvis', pid: process.pid, log: join(rig.directory, 'jarvis.log'), ended: control.ended });
    return { session: '0199-jarvis', log: join(rig.directory, 'jarvis.log') };
  } });
  t.after(() => entry?.end(0));
  await until('the Jarvis turn to be recorded', () => rig.story().jarvis?.turn);
  assert.equal(rig.story().jarvis.session, '0199-jarvis');
  assert.equal(options[0].onSpawn, undefined, 'only story-worker starts pass onSpawn');
  assert.ok(rig.history().some(event => event.type === 'jarvis-turn-started'));
  assert.ok(rig.story().jarvis.turn, 'the Jarvis turn is recorded');
});

function releasedThenReplaced(rig) {
  const { recorder } = rig;
  recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'scout-1' });
  const released = rig.story().worker.id;
  recorder.recordEvent({ story: 'tl-1', type: 'turn-started', assignment: released, pid: 999999, log: join(rig.directory, 'scout.log') });
  recorder.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: released, detail: 'Scout finished.' });
  recorder.recordEvent({ story: 'tl-1', type: 'handoff', detail: 'Context pack ready.' });
  recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'planner-1' });
  rig.ackAll();
  return released;
}

test('a released worker\'s failed turn wakes the background Jarvis while a new worker is assigned and idle', async t => {
  const rig = coordinated(t);
  const released = releasedThenReplaced(rig);
  const failed = rig.recorder.recordEvent({ story: 'tl-1', type: 'turn-ended', assignment: released, outcome: 'failed', code: 1, wake: true, detail: 'Worker turn failed (exit code 1).' });
  assert.notEqual(rig.story().worker.id, released);
  await rig.open();
  await until('a background Jarvis turn', () => rig.jarvis.length);
  assert.ok(rig.jarvis[0].input.prompt.includes(String(failed.seq)), 'the kickoff names the failed end');
});

test('a released worker\'s clean turn end does not wake the background Jarvis while a new worker is assigned and idle', async t => {
  const rig = coordinated(t);
  const released = releasedThenReplaced(rig);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'turn-ended', assignment: released, outcome: 'ended', code: 0, wake: false, detail: 'Worker ended its turn.' });
  await rig.open();
  await settle();
  assert.equal(rig.jarvisTurns(), 0);
});

const stallDetail = 'Worker ended its turn without a phase change and is still assigned.';
const stallPrompt = 'Action for you: the scout on tl-1 ended its turn in scout without a phase change and is still assigned, and Jarvis did not move it. Tell the worker what to do, or start another, then choose Done.';
const stallNotices = rig => notices(rig).filter(question => /ended its turn in scout without a phase change/.test(question.prompt));

function assign(rig, session = 'scout-1') {
  rig.recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session });
  return rig.story().worker.id;
}

function turnEnd(rig, assignment, { wake = true, detail = stallDetail + ' It recorded nothing during the turn.' } = {}) {
  const write = (type, extra) => rig.recorder.recordEvent({ story: 'tl-1', type, assignment, ...extra });
  write('turn-started', { pid: 999999, log: join(rig.directory, 'scout.log') });
  write('activity', { detail: 'Done; Jarvis, please change the phase.' });
  return write('turn-ended', { outcome: 'ended', code: 0, wake, detail });
}

test('a worker that ended its turn without a phase change wakes Jarvis once, and when Jarvis changes nothing the owner is asked on the card', async t => {
  const rig = coordinated(t);
  const stall = turnEnd(rig, assign(rig));
  await rig.open();
  await until('a background Jarvis turn', () => rig.jarvis.length);
  assert.ok(rig.jarvis[0].input.prompt.includes(String(stall.seq)), 'the kickoff carries the stall');
  await settle();
  assert.equal(stallNotices(rig).length, 0, 'the owner is not asked while Jarvis is working on it');
  rig.jarvis[0].end(0);
  const notice = await until('the action question', () => stallNotices(rig)[0]);
  assert.match(notice.id, /^action-jarvis-\d+$/);
  assert.equal(notice.prompt, stallPrompt);
  assert.match(notice.options[0], /^Done/);
  assert.match(notice.options[1], /^Hold/);
  assert.equal(notice.recommended, 0);
  await settle();
  assert.equal(rig.jarvisTurns(), 1, 'one wake for the assignment');
  assert.equal(stallNotices(rig).length, 1, 'one question while the owner has not answered');
  assert.ok(rig.story().worker, 'the worker is still assigned');
});

test('a second stall of the same assignment goes to the owner without waking Jarvis', async t => {
  const rig = coordinated(t);
  const assignment = assign(rig);
  turnEnd(rig, assignment);
  rig.ackAll();
  const second = turnEnd(rig, assignment, { wake: false, detail: stallDetail });
  await rig.open();
  const notice = await until('the action question', () => stallNotices(rig)[0]);
  assert.equal(notice.prompt, stallPrompt);
  await settle();
  assert.equal(rig.jarvisTurns(), 0, 'Jarvis already had its one wake for this assignment');
  assert.equal(stallNotices(rig).length, 1);
});

test('a stall more than forty events back still counts for the same assignment', async t => {
  const rig = coordinated(t);
  const assignment = assign(rig);
  turnEnd(rig, assignment);
  rig.ackAll();
  for (let index = 0; index < 45; index += 1) rig.recorder.recordEvent({ story: 'tl-1', type: 'activity', assignment, detail: 'Working ' + index + '.' });
  assert.ok(rig.story().events.length <= 40, 'the snapshot no longer holds the first stall');
  turnEnd(rig, assignment, { wake: false, detail: stallDetail });
  await rig.open();
  await until('the action question', () => stallNotices(rig)[0]);
  await settle();
  assert.equal(rig.jarvisTurns(), 0);
});

test('the first stall of a new assignment wakes Jarvis again, even after an earlier assignment stalled', async t => {
  const rig = coordinated(t);
  const first = assign(rig);
  turnEnd(rig, first);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: first, detail: 'Scout stopped.' });
  rig.ackAll();
  const stall = turnEnd(rig, assign(rig, 'scout-2'));
  await rig.open();
  await until('a background Jarvis turn', () => rig.jarvis.length);
  assert.ok(rig.jarvis[0].input.prompt.includes(String(stall.seq)));
  assert.equal(stallNotices(rig).length, 0);
});

test('a stall of an earlier worker wakes nobody and asks nobody once a new worker is assigned and idle', async t => {
  const rig = coordinated(t);
  const first = assign(rig);
  turnEnd(rig, first);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: first, detail: 'Scout stopped.' });
  assign(rig, 'planner-1');
  await rig.open();
  await settle();
  assert.equal(rig.jarvisTurns(), 0, 'the stalled worker is gone, so its stall is no news');
  assert.equal(notices(rig).length, 0);
});

test('a worker question answered by the owner keeps the stall state, so the next stall goes to the owner', async t => {
  const rig = coordinated(t);
  const assignment = assign(rig);
  turnEnd(rig, assignment);
  rig.ackAll();
  rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0, by: 'jarvis' });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 0 });
  rig.ackAll();
  turnEnd(rig, assignment, { wake: false, detail: stallDetail });
  await rig.open();
  await until('the action question', () => stallNotices(rig)[0]);
  assert.equal(rig.jarvisTurns(), 0);
});

for (const [name, arrange] of Object.entries({
  'an open question': rig => rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0, by: 'jarvis' }),
  'a blocker': rig => rig.recorder.recordEvent({ story: 'tl-1', type: 'blocked', detail: 'Needs a token.' }),
  'a cleanup request': rig => rig.recorder.recordEvent({ story: 'tl-1', type: 'request-cleanup' }),
})) {
  test('a stalled worker is not put to the owner while the story has ' + name, async t => {
    const rig = coordinated(t);
    const assignment = assign(rig);
    turnEnd(rig, assignment);
    rig.ackAll();
    turnEnd(rig, assignment, { wake: false, detail: stallDetail });
    arrange(rig);
    rig.ackAll();
    await rig.open();
    await settle();
    assert.equal(stallNotices(rig).length, 0);
    assert.equal(rig.jarvisTurns(), 0);
  });
}

test('a stall that a later turn of the same worker superseded wakes nobody and asks nobody', async t => {
  const rig = coordinated(t);
  const assignment = assign(rig);
  turnEnd(rig, assignment);
  turnEnd(rig, assignment, { wake: false, detail: 'Worker ended its turn.' });
  await rig.open();
  await settle();
  assert.equal(rig.jarvisTurns(), 0, 'the worker moved on, so the stall is no news');
  assert.equal(stallNotices(rig).length, 0);
});

test('a stall followed only by a later event of the same worker that is not a new turn still wakes Jarvis', async t => {
  const rig = coordinated(t);
  const assignment = assign(rig);
  const stall = turnEnd(rig, assignment);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'activity', assignment, detail: 'Recorded after the turn ended.' });
  await rig.open();
  await until('a background Jarvis turn', () => rig.jarvis.length);
  assert.ok(rig.jarvis[0].input.prompt.includes(String(stall.seq)));
});

test('a failed turn still wakes Jarvis when a resumed turn followed it', async t => {
  const rig = coordinated(t);
  const assignment = assign(rig);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'turn-started', assignment, pid: 999999, log: join(rig.directory, 'scout.log') });
  rig.ackAll();
  const failed = rig.recorder.recordEvent({ story: 'tl-1', type: 'turn-ended', assignment, outcome: 'failed', code: 1, wake: true, detail: 'Worker turn failed (exit code 1).' });
  turnEnd(rig, assignment, { wake: false, detail: 'Worker ended its turn.' });
  await rig.open();
  await until('a background Jarvis turn', () => rig.jarvis.length);
  assert.ok(rig.jarvis[0].input.prompt.includes(String(failed.seq)));
});

test('Hold on the stalled-worker question is silent until a new turn of the worker, and a plain activity is not new', async t => {
  const rig = coordinated(t);
  const assignment = assign(rig);
  turnEnd(rig, assignment);
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  rig.jarvis[0].end(0);
  const notice = await until('the action question', () => stallNotices(rig)[0]);
  const hold = rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: notice.id, answer: 1 });
  await until('the Hold to be acknowledged', () => !rig.recorder.pending().some(event => event.seq === hold.seq));
  rig.recorder.recordEvent({ story: 'tl-1', type: 'activity', assignment, detail: 'Still thinking.' });
  await settle();
  assert.equal(rig.jarvisTurns(), 1, 'no wake after Hold');
  assert.equal(stallNotices(rig).length, 1, 'no new question after Hold');

  turnEnd(rig, assignment, { wake: false, detail: stallDetail });
  await until('a second question', () => stallNotices(rig).find(question => question.id !== notice.id && !question.answer));
  assert.equal(rig.jarvisTurns(), 1);
});

test('Done on the stalled-worker question gives Jarvis one more turn, and the question comes back if the story is still idle', async t => {
  const rig = coordinated(t);
  turnEnd(rig, assign(rig));
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  rig.jarvis[0].end(0);
  const first = await until('the action question', () => stallNotices(rig)[0]);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: first.id, answer: 0 });
  await until('one more Jarvis turn', () => rig.jarvisTurns() === 2);
  rig.ackAll();
  [...rig.jarvisMessages(), ...rig.jarvis.slice(1)][0].end(0);
  const second = await until('the question again', () => stallNotices(rig).find(question => question.id !== first.id && !question.answer));
  assert.equal(second.prompt, stallPrompt);
  await settle();
  assert.equal(rig.jarvisTurns(), 2, 'one turn for Done, no more until the owner answers again');
});

test('Done on the stalled-worker question does not hide the stall when Jarvis leaves the Done unacknowledged', async t => {
  const rig = coordinated(t);
  turnEnd(rig, assign(rig));
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  rig.jarvis[0].end(0);
  const first = await until('the action question', () => stallNotices(rig)[0]);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: first.id, answer: 0 });
  await until('one more Jarvis turn', () => rig.jarvisTurns() === 2);
  [...rig.jarvisMessages(), ...rig.jarvis.slice(1)][0].end(0);
  await until('the question again', () => stallNotices(rig).find(question => question.id !== first.id && !question.answer));
});

test('a pr-observed that changes nothing and a worker-session on a provisional assignment are not new after Hold', async t => {
  const rig = coordinated(t);
  const write = (type, extra = {}) => rig.recorder.recordEvent({ story: 'tl-1', type, ...extra });
  scoutHandedOff(rig);
  write('plan', { comparison: false, detail: 'Export selected rows.' });
  write('approve');
  write('handoff', { detail: 'Red verified.', command: 'node --test' });
  write('handoff', { detail: 'Green.', command: 'node --test' });
  write('handoff', { detail: 'Gates pass.', command: 'node --test' });
  write('handoff', { detail: 'Gates pass.', command: 'node --test' });
  write('handoff', { detail: 'Mutation pass.', command: 'npx stryker run' });
  write('handoff', { detail: 'Review clean.' });
  const url = 'https://github.com/acme/widgets/pull/1';
  write('pr-opened', { url });
  write('pr-review-start', { detail: 'Review feedback.' });
  const observation = { head: 'a'.repeat(40), status: 'running', failedCount: 0, failures: [] };
  write('assign-worker', { provisional: true });
  const assignment = rig.story().worker.id;
  assert.equal(rig.story().worker.session, undefined);
  rig.ackAll();
  turnEnd(rig, assignment);
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  rig.jarvis[0].end(0);
  const notice = await until('the action question', () => notices(rig).find(question => !question.answer));
  const hold = write('answer', { question: notice.id, answer: 1 });
  await until('the Hold to be acknowledged', () => !rig.recorder.pending().some(event => event.seq === hold.seq));
  const turns = rig.jarvisTurns();
  const questions = notices(rig).length;
  write('pr-observed', { url, observation });
  write('worker-session', { assignment, session: 'late-session' });
  await settle();
  assert.equal(rig.jarvisTurns(), turns, 'no wake after Hold');
  assert.equal(notices(rig).length, questions, 'no new question after Hold');
});

test('a restart after the stall wake neither repeats the wake nor drops the question', async t => {
  const rig = coordinated(t);
  turnEnd(rig, assign(rig));
  await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  rig.jarvis[0].end(0);
  await until('the turn to end', () => rig.history().some(event => event.type === 'jarvis-turn-ended'));
  await rig.close();
  await rig.open();
  await until('the action question', () => stallNotices(rig)[0]);
  await settle();
  assert.equal(rig.jarvisTurns(), 1, 'the stall is read from the stored history, so the restart does not wake Jarvis again');
  assert.equal(stallNotices(rig).filter(question => !question.answer).length, 1);
  await rig.close();
  await rig.open();
  await settle();
  assert.equal(rig.jarvisTurns(), 1);
  assert.equal(stallNotices(rig).filter(question => !question.answer).length, 1, 'a second restart leaves the one question');
});

const HOLD_QUIET_MS = 100;
const HOLD_CEILING_MS = HOLD_QUIET_MS * 12;
const handledBy = woken => Number(/event ([0-9]+)/.exec(woken.detail)?.[1]);

function releasedWithTurn(rig, pid = process.pid) {
  const assignment = assign(rig);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'turn-started', assignment, pid, log: join(rig.directory, 'scout.log') });
  const release = rig.recorder.recordEvent({ story: 'tl-1', type: 'release-worker', assignment, detail: 'Scout finished.' });
  for (const event of rig.recorder.pending()) if (event.seq < release.seq) rig.recorder.ack(event.seq);
  return release;
}

function sleeper() {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  const exited = new Promise(resolve => child.once('exit', resolve));
  return { pid: child.pid, stop: async () => { child.kill(); await exited; } };
}

function checked(rig, { alive, bootedAt }) {
  const launched = [];
  const coordinator = createCoordinator({ service: rig.recorder, quietMs: HOLD_QUIET_MS, alive, bootedAt, log: () => {},
    adapters: new Map(), kickoff: () => 'kickoff', launch: async input => { launched.push(input); return { session: 'jarvis-x', log: join(rig.directory, 'x.log') }; } });
  return { coordinator, launched };
}

for (const [late, openDelayMs] of openings) test('a release whose turn still runs does not wake Jarvis before the ceiling of twelve quiet periods, and then wakes it once' + late, async t => {
  const rig = coordinated(t, { quietMs: HOLD_QUIET_MS, openDelayMs });
  const release = releasedWithTurn(rig);
  await rig.open();
  await pause(HOLD_QUIET_MS * 8);
  if (Date.now() - atOf(rig, release) < HOLD_CEILING_MS) {
    assert.equal(wokenEvents(rig).length, 0, 'Jarvis was woken on the release while the released turn runs');
    assert.equal(rig.jarvisTurns(), 0);
  }
  await until('the wake at the ceiling', () => wokenEvents(rig).length, 5000);
  const woken = wokenEvents(rig)[0];
  assert.ok(elapsed(rig, woken, release) >= HOLD_CEILING_MS - HOLD_QUIET_MS, 'woken ' + elapsed(rig, woken, release) + ' ms after the release');
  assert.equal(handledBy(woken), release.seq);
  await pause(HOLD_QUIET_MS * 4);
  assert.equal(wokenEvents(rig).length, 1, 'one wake, not one per check');
});

test('a handoff recorded while the released turn runs wakes Jarvis once, with the handoff in its news and before the ceiling', async t => {
  const rig = coordinated(t, { quietMs: HOLD_QUIET_MS });
  const release = releasedWithTurn(rig);
  const releasedAt = rig.story().updatedAt;
  await rig.open();
  await pauseUntil(releasedAt, HOLD_QUIET_MS * 5);
  assert.equal(wokenEvents(rig).length, 0, 'Jarvis was woken before the handoff landed');
  const handoff = rig.recorder.recordEvent({ story: 'tl-1', type: 'handoff', detail: 'Context pack ready.' });
  await until('a background Jarvis turn', () => rig.jarvis.length);
  assert.ok(rig.jarvis[0].input.prompt.includes(String(handoff.seq)), 'the kickoff carries the handoff');
  const [woken] = wokenEvents(rig);
  assert.ok(handledBy(woken) >= handoff.seq, 'the wake handled ' + handledBy(woken) + ', before the handoff ' + handoff.seq);
  assert.ok(elapsed(rig, woken, release) < HOLD_CEILING_MS, 'the handoff woke Jarvis only at the ceiling');
  await pause(HOLD_QUIET_MS * 4);
  assert.equal(wokenEvents(rig).length, 1);
  assert.equal(rig.jarvisTurns(), 1);
});

test('a release with no handoff wakes Jarvis once the released process exits, well before the ceiling', async t => {
  const rig = coordinated(t, { quietMs: HOLD_QUIET_MS });
  const child = sleeper();
  t.after(() => child.stop());
  const release = releasedWithTurn(rig, child.pid);
  const releasedAt = rig.story().updatedAt;
  await rig.open();
  await pauseUntil(releasedAt, HOLD_QUIET_MS * 4);
  assert.equal(wokenEvents(rig).length, 0, 'Jarvis was woken while the released process runs');
  await child.stop();
  await until('a wake after the process exited', () => wokenEvents(rig).length, 5000);
  assert.ok(elapsed(rig, wokenEvents(rig)[0], release) < HOLD_CEILING_MS, 'the wake waited for the ceiling');
  assert.equal(handledBy(wokenEvents(rig)[0]), release.seq);
});

test('a release whose turn started before the machine booted is not held', async t => {
  const rig = coordinated(t, { quietMs: HOLD_QUIET_MS });
  releasedWithTurn(rig);
  const { coordinator, launched } = checked(rig, { alive: () => true, bootedAt: Date.now() + 60000 });
  await pause(HOLD_QUIET_MS * 2);
  coordinator.check();
  await until('the wake', () => launched.length);
  assert.equal(wokenEvents(rig).length, 1);
});

test('a release whose turn is alive and started after boot is held until the ceiling', async t => {
  const rig = coordinated(t, { quietMs: HOLD_QUIET_MS });
  const release = releasedWithTurn(rig);
  const { coordinator, launched } = checked(rig, { alive: () => true, bootedAt: 0 });
  await pause(HOLD_QUIET_MS * 3);
  coordinator.check();
  assert.equal(launched.length, 0, 'the coordinator woke Jarvis on the release');
  assert.equal(coordinator.waiting(rig.story()), undefined, 'the card shows no wait on Jarvis while the release is held');
  await pause(HOLD_CEILING_MS);
  coordinator.check();
  await until('the wake at the ceiling', () => launched.length);
  assert.equal(handledBy(wokenEvents(rig)[0]), release.seq);
});

test('waiting on a closed command-line story reads no history', t => {
  const rig = coordinated(t, { quietMs: HOLD_QUIET_MS });
  releasedWithTurn(rig);
  const { coordinator } = checked(rig, { alive: () => true, bootedAt: 0 });
  const history = t.mock.method(rig.recorder.store, 'history');
  assert.equal(coordinator.waiting({ ...rig.story(), phase: 'closed' }), undefined);
  assert.equal(history.mock.callCount(), 0);
});

async function checkedTwice(rig, alive) {
  const { coordinator, launched } = checked(rig, { alive, bootedAt: 0 });
  await pause(HOLD_QUIET_MS * 2);
  coordinator.check();
  coordinator.check();
  await until('the wake', () => launched.length);
  return wokenEvents(rig).map(handledBy);
}

test('a released process that exits during a check wakes Jarvis once, for the release', async t => {
  const rig = coordinated(t, { quietMs: HOLD_QUIET_MS });
  const release = releasedWithTurn(rig);
  let reads = 0;
  assert.deepEqual(await checkedTwice(rig, () => ++reads === 1), [release.seq]);
});

test('a ceiling that passes during a check wakes Jarvis once, for the release', async t => {
  const rig = coordinated(t, { quietMs: HOLD_QUIET_MS });
  const release = releasedWithTurn(rig);
  const ceiling = atOf(rig, release) + HOLD_CEILING_MS;
  const sleep = new Int32Array(new SharedArrayBuffer(4));
  let reads = 0;
  const alive = () => {
    if (++reads === 2) while (Date.now() < ceiling) Atomics.wait(sleep, 0, 0, ceiling - Date.now());
    return true;
  };
  assert.deepEqual(await checkedTwice(rig, alive), [release.seq]);
});

for (const [late, openDelayMs] of openings) test('a daemon restart keeps the hold, which is read from the story history' + late, async t => {
  const rig = coordinated(t, { quietMs: HOLD_QUIET_MS, openDelayMs });
  const release = releasedWithTurn(rig);
  await rig.open();
  await pause(HOLD_QUIET_MS * 4);
  await rig.close();
  await rig.open();
  const reopened = Date.now();
  await pause(HOLD_QUIET_MS * 4);
  if (Date.now() - atOf(rig, release) < HOLD_CEILING_MS) assert.equal(wokenEvents(rig).length, 0, 'the restart released the hold');
  await until('the wake at the ceiling, counted from the release', () => wokenEvents(rig).length, 5000);
  const woken = wokenEvents(rig).at(-1);
  assert.ok(elapsed(rig, woken, release) >= HOLD_CEILING_MS - HOLD_QUIET_MS, 'woken ' + elapsed(rig, woken, release) + ' ms after the release');
  assert.ok(Date.parse(woken.at) < Math.max(atOf(rig, release) + HOLD_CEILING_MS, reopened) + HOLD_QUIET_MS * 6, 'the ceiling restarted with the daemon');
});

test('an event from the worker after the release ends the hold even while its process runs', async t => {
  const rig = coordinated(t, { quietMs: HOLD_QUIET_MS });
  const release = releasedWithTurn(rig);
  const releasedAt = rig.story().updatedAt;
  await rig.open();
  await pauseUntil(releasedAt, HOLD_QUIET_MS * 3);
  assert.equal(wokenEvents(rig).length, 0);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'activity', detail: 'Still recording.' });
  await until('the wake after the next event', () => wokenEvents(rig).length, 5000);
  assert.ok(elapsed(rig, wokenEvents(rig)[0], release) < HOLD_CEILING_MS, 'the wake waited for the ceiling');
});

test('a release with no recorded turn wakes after the plain quiet period', async t => {
  const rig = coordinated(t, { quietMs: HOLD_QUIET_MS });
  const assignment = assign(rig);
  const release = rig.recorder.recordEvent({ story: 'tl-1', type: 'release-worker', assignment, detail: 'Scout stopped.' });
  for (const event of rig.recorder.pending()) if (event.seq < release.seq) rig.recorder.ack(event.seq);
  await rig.open();
  await until('the wake', () => wokenEvents(rig).length, 5000);
  assert.ok(elapsed(rig, wokenEvents(rig)[0], release) < HOLD_CEILING_MS / 2, 'a release with no turn was held');
});

test('a hold ends once Jarvis assigns a replacement, so an owner answer to the worker is not held back', async t => {
  const rig = coordinated(t, { quietMs: HOLD_QUIET_MS });
  releasedWithTurn(rig);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'scout-2', by: 'jarvis' });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'action-jarvis-1', by: 'jarvis', recommended: 0, options: ['Done', 'Hold'], prompt: 'Action for you: check the worker. Then choose Done.' });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'action-jarvis-1', answer: 0 });
  await rig.open();
  await pause(HOLD_QUIET_MS * 5);
  assert.ok(rig.story().worker, 'the replacement is assigned');
  assert.equal(wokenEvents(rig).length, 1, 'the answer to the replacement worker was held back by the old release');
});

for (const [late, openDelayMs] of openings) test('the latest release decides the hold, not an earlier one' + late, async t => {
  const rig = coordinated(t, { quietMs: HOLD_QUIET_MS, openDelayMs });
  releasedWithTurn(rig);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'turn-ended', assignment: rig.story().releasedWorker.id, outcome: 'ended', code: 0, detail: 'First scout turn ended.' });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'scout-2', by: 'jarvis' });
  const assignment = rig.story().worker.id;
  rig.recorder.recordEvent({ story: 'tl-1', type: 'turn-started', assignment, pid: process.pid, log: join(rig.directory, 'second.log') });
  const second = rig.recorder.recordEvent({ story: 'tl-1', type: 'release-worker', assignment, detail: 'Second scout finished.' });
  for (const event of rig.recorder.pending()) if (event.seq < second.seq) rig.recorder.ack(event.seq);
  await rig.open();
  await pause(HOLD_QUIET_MS * 8);
  if (Date.now() - atOf(rig, second) < HOLD_CEILING_MS) assert.equal(wokenEvents(rig).length, 0, 'an earlier release, not the latest, decided the hold');
  await until('the wake at the ceiling', () => wokenEvents(rig).length, 5000);
  const woken = wokenEvents(rig)[0];
  assert.ok(elapsed(rig, woken, second) >= HOLD_CEILING_MS - HOLD_QUIET_MS, 'woken ' + elapsed(rig, woken, second) + ' ms after the release');
  assert.equal(handledBy(woken), second.seq);
});

function toHeldRetro(rig, { withdraw, notice }) {
  scoutHandedOff(rig);
  const write = (type, extra = {}) => rig.recorder.recordEvent({ story: 'tl-1', type, ...extra });
  write('plan', { comparison: false, detail: 'Export selected rows.' });
  write('approve');
  for (const detail of ['Red verified.', 'Green.', 'Gates pass.', 'Gates pass.']) write('handoff', { detail, command: 'node --test' });
  write('handoff', { detail: 'Mutation pass.', command: 'npx stryker run' });
  write('handoff', { detail: 'Review clean.' });
  write('pr-opened', { url: 'https://github.com/acme/widgets/pull/1' });
  write('pr-review-start', { detail: 'Comment.' });
  write('question', { question: withdraw ? 'pr-1-1' : 'scope', prompt: 'Rename the helper?', options: ['Rename', 'Keep'], recommended: 0 });
  if (notice) write('question', { question: notice, by: 'jarvis', prompt: 'Action for you: check the worker.', options: ['Done', 'Hold'], recommended: 0 });
  if (withdraw) write('merged', { detail: 'Merged.' });
  else write('handoff', { detail: 'Back to CI.' });
  rig.ackAll();
}

test('a held retro whose only unanswered question was withdrawn by the merge is staffed through a no-news wake', async t => {
  const rig = coordinated(t);
  toHeldRetro(rig, { withdraw: true });
  assert.equal(rig.story().phase, 'retro');
  assert.ok(rig.story().questions[0].withdrawn);
  await rig.open();
  await until('a background Jarvis turn for the held retro', () => rig.jarvis.length);
  assert.match(rig.jarvis[0].input.prompt, /No news: nobody is working on tl-1 in retro/);
});

test('a Jarvis notice withdrawn by the merge does not stop news from waking Jarvis', async t => {
  const rig = coordinated(t);
  toHeldRetro(rig, { withdraw: true, notice: 'action-jarvis-1' });
  assert.ok(rig.story().questions.find(question => question.id === 'action-jarvis-1').withdrawn);
  const news = rig.recorder.recordEvent({ story: 'tl-1', type: 'blocked', detail: 'The retro needs a look.' });
  await rig.open();
  await until('a background Jarvis turn for the news', () => rig.jarvis.length);
  assert.ok(rig.jarvis[0].input.prompt.includes(String(news.seq)));
  assert.equal(rig.story().jarvis.handled, news.seq);
});

test('a story with an open question is not staffed by a no-news wake', async t => {
  const rig = coordinated(t);
  toHeldRetro(rig, { withdraw: false });
  assert.equal(rig.story().questions[0].withdrawn, undefined);
  await rig.open();
  await settle();
  assert.equal(rig.jarvisTurns(), 0);
});

const unmessageable = base => ({ messageWorker: async (message, options) => {
  if (message.phase !== 'coordinator') throw new Error('program missing');
  return base.messageWorker(message, options);
} });

test('a failed delivery during a Jarvis turn wakes Jarvis once, after that turn ends', async t => {
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
  const rig = coordinated(t, { wrap: unmessageable });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'scout-1' });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0, by: 'jarvis' });
  rig.ackAll();
  const assignment = rig.story().worker.id;
  rig.recorder.recordEvent({ story: 'tl-1', type: 'turn-started', assignment, pid: 999999, log: join(rig.directory, 'scout.log') });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'turn-ended', assignment, outcome: 'failed', code: 1, wake: true, detail: 'Worker turn failed (exit code 1).' });
  const { port } = await rig.open();
  await until('a background Jarvis turn', () => rig.story().jarvis?.turn);
  const answer = rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 1 });
  assert.equal((await requestDelivery('tl-1', port)).told, 'nobody');
  await settle();
  assert.equal(rig.jarvisTurns(), 1, 'Jarvis is still in its turn');
  rig.jarvis[0].end(0);
  await until('the follow-up turn', () => rig.jarvisMessages().length, 4000);
  assert.match(rig.jarvisMessages()[0].input.prompt, new RegExp(answer.seq + ': answer \\(not delivered: [^\\n]*program missing'));
  rig.jarvisMessages()[0].end(0);
  await until('the follow-up to end', () => !rig.story().jarvis?.turn);
  await settle();
  assert.equal(rig.jarvisMessages().filter(message => message.input.prompt.includes('not delivered')).length, 1);
});

test('a stale hand with no session still waits the quiet period before it wakes Jarvis', async t => {
  const stale = staleAnswer(t);
  const { rig } = stale;
  const { port } = await rig.open({ quietMs: 2500 });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 1 });
  const delivery = requestDelivery('tl-1', port);
  await until('the message to the worker to wait', () => stale.attempts.length === 1);
  stale.seen();
  stale.endSeen();
  stale.open();
  await delivery;
  await pause(800);
  assert.equal(rig.jarvisTurns(), 0, 'a stale hand does not skip the quiet wait');
  await until('a Jarvis turn carrying the answer', () => rig.jarvisMessages().length);
});

function reporting(t, { fails = () => {}, busy } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'factory-undelivered-'));
  const real = createConsoleService({ dbPath: join(directory, 'stories.sqlite') });
  let attempts = 0;
  const service = Object.assign(Object.create(real), { recordEvent: event => {
    if (event.type === 'activity') fails(attempts += 1);
    return real.recordEvent(event);
  } });
  const logged = [];
  const wakes = [];
  const kickoff = (woken, news) => {
    wakes.push({ story: woken.id, news });
    return 'Wake.';
  };
  const coordinator = createCoordinator({ service, adapters: new Map(), kickoff, busy, quietMs: 60000, log: line => logged.push(line),
    launch: async () => ({ session: 'jarvis-1' }) });
  t.after(async () => {
    await pause(50);
    real.close();
    rmSync(directory, { recursive: true, force: true });
  });
  real.createStory({ story: 'tl-1', title: 'Add export', detail: 'Export rows.', branch: 'tl-1', harness: 'Codex', worktree: directory });
  real.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'scout-1' });
  real.recordEvent({ story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  const answer = real.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 0 });
  const story = () => real.snapshot()[0];
  const report = async (seqs = [answer.seq], reason = 'the worker could not be messaged (gone)') => {
    assert.equal(typeof coordinator.undelivered, 'function', 'the coordinator takes undelivered decisions');
    await coordinator.undelivered({ story: 'tl-1', seqs, types: ['answer'], assignment: story().worker.id, reason });
  };
  const notices = () => real.store.history('tl-1').filter(event => event.type === 'activity');
  return { coordinator, real, directory, answer, report, notices, story, logged, wakes, attempts: () => attempts };
}

test('a Story changed conflict on the undelivered activity is retried until it is recorded', async t => {
  const rig = reporting(t, { fails: attempt => { if (attempt < 3) throw changed(); } });
  await rig.report();
  assert.deepEqual([rig.attempts(), rig.notices().length], [3, 1]);
  assert.equal(rig.coordinator.waiting(rig.story())?.why, 'a decision could not be delivered');
});

test('a refused undelivered activity is logged and the decision still waits on Jarvis', async t => {
  const rig = reporting(t, { fails: () => { throw new Error('The store is full.'); } });
  await rig.report();
  assert.ok(rig.logged.some(line => /The store is full/.test(line)), rig.logged.join('\n'));
  assert.equal(rig.coordinator.waiting(rig.story())?.why, 'a decision could not be delivered');
});

test('only seqs not yet reported for the assignment are recorded, and a long reason is cut to fit', async t => {
  const rig = reporting(t);
  await rig.report([rig.answer.seq], 'x'.repeat(5000));
  await rig.report([rig.answer.seq]);
  assert.equal(rig.notices().length, 1);
  assert.equal(rig.notices()[0].detail.length, 3900);
  const second = ownerAnswer(rig.real, 'tl-1', 'format');
  await rig.report([rig.answer.seq, second.seq]);
  assert.equal(rig.notices().length, 2);
  assert.ok(rig.notices().some(notice => notice.detail.includes('(event seq ' + second.seq + ')')), 'only the new seq is named');
});

const ownerAnswer = (service, story, question) => {
  service.recordEvent({ story, type: 'question', question, prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  return service.recordEvent({ story, type: 'answer', question, answer: 0 });
};

test('the undelivered activity names the types of the new seqs only and ends the reason with exactly one period', async t => {
  const rig = reporting(t);
  const asked = rig.real.store.history('tl-1').find(event => event.type === 'question').seq;
  await rig.report([rig.answer.seq, asked], 'the program is gone');
  const mixed = rig.real.recordEvent({ story: 'tl-1', type: 'question', question: 'format', prompt: 'Which format?', options: ['CSV', 'JSON'], recommended: 0 });
  await rig.report([rig.answer.seq, mixed.seq], 'The program is gone.');
  const detail = (types, seqs, reason) => "The Command Center could not deliver the owner's " + types + ' (event seq ' + seqs +
    ') to this worker: ' + reason + ' It stays pending, and Jarvis is being woken.';
  assert.deepEqual(rig.notices().sort((a, b) => a.seq - b.seq).map(notice => notice.detail), [
    detail('answer, question', rig.answer.seq + ', ' + asked, 'the program is gone.'),
    detail('question', mixed.seq, 'The program is gone.'),
  ]);
});

test('a failed delivery wakes Jarvis at once without a poll, even when its activity is refused', async t => {
  const rig = reporting(t, { fails: () => { throw new Error('The store is full.'); } });
  await rig.report();
  await until('the Jarvis wake', () => rig.wakes.length, 4000);
  assert.deepEqual(rig.logged, ['The failed delivery on tl-1 could not be recorded (The store is full.).']);
  assert.ok(rig.wakes[0].news.some(event => event.seq === rig.answer.seq && event.reason === 'the worker could not be messaged (gone)'));
});

test('a wake lists only the failed decision, not another still pending on the assigned worker', async t => {
  const rig = reporting(t);
  const other = ownerAnswer(rig.real, 'tl-1', 'format');
  await rig.report();
  await until('the Jarvis wake', () => rig.wakes.length, 4000);
  const seqs = rig.wakes[0].news.map(event => event.seq);
  assert.deepEqual([seqs.includes(rig.answer.seq), seqs.includes(other.seq)], [true, false]);
});

test('a wake never carries another story\'s events, failed or not', async t => {
  const rig = reporting(t, { busy: id => id === 'tl-2' });
  rig.real.createStory({ story: 'tl-2', title: 'Add import', detail: 'Import rows.', branch: 'tl-2', harness: 'Codex', worktree: rig.directory });
  rig.real.recordEvent({ story: 'tl-2', type: 'assign-worker', session: 'scout-2' });
  const foreign = ownerAnswer(rig.real, 'tl-2', 'scope');
  await rig.coordinator.undelivered({ story: 'tl-2', seqs: [foreign.seq], types: ['answer'], assignment: rig.real.snapshot().find(item => item.id === 'tl-2').worker.id, reason: 'gone' });
  const others = rig.real.pending().filter(event => event.story === 'tl-2').map(event => event.seq);
  assert.ok(others.includes(foreign.seq) && others.length > 1, 'the other story has a failed and an ordinary pending event');
  await rig.coordinator.undelivered({ story: 'tl-1', seqs: [rig.answer.seq], types: ['answer'], assignment: rig.real.snapshot().find(item => item.id === 'tl-1').worker.id, reason: 'gone' });
  await until('the Jarvis wake', () => rig.wakes.length, 4000);
  assert.equal(rig.wakes[0].story, 'tl-1');
  assert.deepEqual(rig.wakes[0].news.filter(event => others.includes(event.seq)), []);
});

test('news that did not fail is described by its latest event, whether there is one or three', t => {
  const rig = reporting(t);
  rig.real.createStory({ story: 'tl-2', title: 'Add import', detail: 'Import rows.', branch: 'tl-2', harness: 'Codex', worktree: rig.directory });
  const waiting = () => rig.coordinator.waiting(rig.real.snapshot().find(item => item.id === 'tl-2'));
  const news = () => rig.real.store.pendingFor('tl-2').filter(event => event.type !== 'create').map(event => event.type);
  rig.real.recordEvent({ story: 'tl-2', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  assert.deepEqual(news(), ['question']);
  assert.equal(waiting()?.why, 'a question was asked');
  rig.real.recordEvent({ story: 'tl-2', type: 'answer', question: 'scope', answer: 0 });
  rig.real.recordEvent({ story: 'tl-2', type: 'blocked', detail: 'Needs the owner.' });
  assert.deepEqual(news(), ['question', 'answer', 'blocked']);
  assert.equal(waiting()?.why, 'the story is blocked');
});

function openPr(rig) {
  scoutHandedOff(rig);
  const write = (type, extra = {}) => rig.recorder.recordEvent({ story: 'tl-1', type, ...extra });
  write('plan', { comparison: false, detail: 'Export selected rows.' });
  write('approve');
  write('handoff', { detail: 'Red verified.', command: 'node --test' });
  write('handoff', { detail: 'Green.', command: 'node --test' });
  write('handoff', { detail: 'Gates pass.', command: 'node --test' });
  write('handoff', { detail: 'Gates pass.', command: 'node --test' });
  write('handoff', { detail: 'Mutation pass.', command: 'npx stryker run' });
  write('handoff', { detail: 'Review clean.' });
  write('pr-opened', { url: 'https://github.com/acme/widgets/pull/1' });
  return write;
}

async function jarvisFailsAfterClosing(rig, log) {
  const write = openPr(rig);
  write('diagram-start', { detail: 'Draw it.' });
  write('merged', { detail: 'Merged.' });
  assert.equal(rig.story().phase, 'retro');
  rig.ackAll();
  write('question', { question: 'keep', prompt: 'Keep the lesson?', options: ['Yes', 'No'], recommended: 0 });
  write('answer', { question: 'keep', answer: 0 });
  await rig.open();
  await until('a background Jarvis turn for the retro', () => rig.story().jarvis?.turn);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'handoff', by: 'jarvis', detail: 'No lessons.' });
  assert.equal(rig.story().phase, 'closed');
  writeFileSync(rig.jarvis[0].log, log);
  rig.jarvis[0].end(1);
  return until('the action question', () => notices(rig)[0]);
}

const CLOSED_SEEN = ['Seen - nothing more to do', 'Seen - I will follow up myself'];

test('a Jarvis turn that fails after the story closed puts a closed-story notice to the owner, with the recognised reason, the log and no next step', async t => {
  const rig = coordinated(t);
  const notice = await jarvisFailsAfterClosing(rig, 'starting\nERROR: You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again at 9:12 PM.\n');
  assert.match(notice.id, /^action-jarvis-\d+$/);
  assert.match(notice.prompt, /^Action for you: Jarvis failed on tl-1 after it closed: Codex reached its usage limit until 9:12 PM\. See \S+\.log\. The story stays closed and Jarvis will not run for it again\. Check the log, then choose Seen\.$/);
  assert.doesNotMatch(notice.prompt, /Wait until|add Codex credits|Then choose Done/);
  assert.deepEqual(notice.options, CLOSED_SEEN);
  assert.equal(notice.recommended, 0);
  assert.equal(rig.story().phase, 'closed');
  assert.equal(rig.story().jarvis.lastTurn.outcome, 'failed');
});

test('a closed-story notice for a failure the harness does not recognise carries the last log line and the log path', async t => {
  const rig = coordinated(t);
  const notice = await jarvisFailsAfterClosing(rig, 'starting\nboom: the model crashed\n');
  assert.match(notice.prompt, /^Action for you: Jarvis failed on tl-1 after it closed: Jarvis stopped with an error: boom: the model crashed\. See \S+\.log\. The story stays closed and Jarvis will not run for it again\. Check the log, then choose Seen\.$/);
  assert.deepEqual(notice.options, CLOSED_SEEN);
});

for (const [index, choice] of CLOSED_SEEN.entries()) test('the daemon acknowledges "' + choice + '" on a closed story and starts no Jarvis turn or worker', async t => {
  const rig = coordinated(t);
  const notice = await jarvisFailsAfterClosing(rig, 'starting\nboom\n');
  const seen = rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: notice.id, answer: index });
  await until('the answer to be acknowledged', () => !rig.recorder.pending().some(event => event.seq === seen.seq));
  await settle();
  assert.equal(rig.story().questions.find(question => question.id === notice.id).answer, choice);
  assert.equal(rig.story().phase, 'closed');
  assert.equal(rig.jarvisTurns(), 1);
  assert.equal(rig.workers.length, 0);
});

test('answering a closed-story notice leaves an answer to another question pending', async t => {
  const rig = coordinated(t);
  const notice = await jarvisFailsAfterClosing(rig, 'starting\nboom\n');
  const answer = rig.history().find(event => event.type === 'answer' && event.question === 'keep');
  const asked = rig.history().filter(event => event.type === 'question' && event.seq < answer.seq);
  const write = (type, extra = {}) => rig.recorder.recordEvent({ story: 'tl-1', type, ...extra });
  const cleanup = write('request-cleanup');
  const stuck = write('cleanup-blocked', { detail: 'The worktree has local changes.' });
  const others = [...asked.map(event => event.seq), answer.seq, cleanup.seq, stuck.seq];
  const pending = seq => rig.recorder.pending().some(event => event.seq === seq);
  const stillPending = () => rig.recorder.pending().filter(event => others.includes(event.seq)).map(event => event.type);
  const types = ['question', 'answer', 'request-cleanup', 'cleanup-blocked'];
  assert.deepEqual(stillPending(), types);
  const seen = rig.recorder.recordEvent({ story: 'tl-1', type: 'answer', question: notice.id, answer: 0 });
  await until('the notice answer to be acknowledged', () => !pending(seen.seq));
  await settle();
  assert.deepEqual(stillPending(), types);
});

for (const [closing, finish] of [
  ['merged', write => {
    write('retro-start', { detail: 'Retro while the PR is open.' });
    write('handoff', { detail: 'No lessons.' });
    return write('merged', { detail: 'Merged.' });
  }],
  ['handoff', write => {
    write('diagram-start', { detail: 'Draw it.' });
    write('merged', { detail: 'Merged.' });
    return write('handoff', { detail: 'No lessons.' });
  }],
]) test('the daemon leaves the pending ' + closing + ' that closed a story unacknowledged', async t => {
  const rig = coordinated(t);
  const closed = finish(openPr(rig));
  assert.equal(rig.story().phase, 'closed');
  const pending = () => rig.recorder.pending().some(event => event.seq === closed.seq);
  assert.ok(pending());
  await rig.open();
  await settle();
  assert.ok(pending(), closing + ' was acknowledged');
});

const skillNames = ['ai-sdlc', 'jarvis', 'pull-request'];

function skillCheckout(t, names = skillNames) {
  const root = mkdtempSync(join(tmpdir(), 'factory-skills-'));
  checkouts.set(t, [...(checkouts.get(t) ?? []), root]);
  for (const name of names) {
    mkdirSync(join(root, 'skills', name), { recursive: true });
    writeFileSync(join(root, 'skills', name, 'SKILL.md'), name + ' skill\n');
  }
  return root;
}

const paragraphs = prompt => prompt.split('\n\n');
const skillsLine = prompt => prompt.match(/^Skills: (.*)$/m)?.[1];
const changedLine = (old, now) => 'The factory skills changed since your last turn in this session (skills ' + old + ' to ' + now + '), or this Command Center restarted since then. Read BACKGROUND.md again, completely, before acting, and read from the files, not memory, any part of the runbook or ai-sdlc you use.';

function skillsOf(prompt) {
  const line = skillsLine(prompt);
  assert.match(line ?? '', /^[0-9a-f]{12}\.$/, 'the kickoff carries a Skills line with the hash');
  return line.slice(0, -1);
}

function layout(prompt, { changed }) {
  const parts = paragraphs(prompt);
  const background = parts.findIndex(part => /^Read first, completely, and follow: \S*BACKGROUND\.md$/.test(part));
  assert.ok(background > 1, 'the BACKGROUND.md paragraph follows the news');
  assert.match(parts[1], /^(News \(event seq|No news:)/, 'the News paragraph stays second');
  assert.match(parts[background + 1], /^Skills: /, 'the Skills paragraph follows the BACKGROUND.md paragraph');
  assert.equal(parts.filter(part => part.startsWith('Skills: ')).length, 1);
  const marks = parts.map((part, index) => (part.startsWith('The factory skills changed since your last turn') ? index : -1)).filter(index => index >= 0);
  if (!changed) {
    assert.deepEqual(marks, [], 'no changed-skills line');
    assert.equal(background, 2, 'the BACKGROUND.md paragraph directly follows the News paragraph');
    return undefined;
  }
  assert.deepEqual(marks, [2], 'the changed-skills line follows the News paragraph and precedes the BACKGROUND.md paragraph');
  assert.equal(background, 3);
  return parts[2];
}

async function firstTurn(t, checkout) {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  await rig.open({ checkout });
  await until('a background Jarvis turn', () => rig.jarvis.length && rig.story().jarvis?.turn);
  return rig;
}

test('a kickoff that starts a background session carries the hash of the checkout\'s skills and no changed-skills line', async t => {
  const checkout = skillCheckout(t);
  const rig = await firstTurn(t, checkout);
  const { prompt } = rig.jarvis[0].input;
  const hash = skillsOf(prompt);
  layout(prompt, { changed: false });
  assert.equal(hash, harnesses.skillsFingerprint(join(checkout, 'skills')).skills);
});

test('a kickoff that resumes a session whose last wake had the same hash carries the hash and no changed-skills line', async t => {
  const checkout = skillCheckout(t);
  const rig = await firstTurn(t, checkout);
  const hash = skillsOf(rig.jarvis[0].input.prompt);
  rig.jarvis[0].end(0);
  await until('the resumed turn', () => rig.jarvisMessages().length);
  const { prompt } = rig.jarvisMessages()[0].input;
  assert.equal(skillsOf(prompt), hash);
  layout(prompt, { changed: false });
});

test('a kickoff that resumes a session after a skill file changed names the old and new hashes before the BACKGROUND.md paragraph', async t => {
  const checkout = skillCheckout(t);
  const rig = await firstTurn(t, checkout);
  const before = skillsOf(rig.jarvis[0].input.prompt);
  writeFileSync(join(checkout, 'skills', 'jarvis', 'SKILL.md'), 'jarvis skill, edited\n');
  mkdirSync(join(checkout, 'skills', 'ai-sdlc', 'references'), { recursive: true });
  rig.jarvis[0].end(0);
  await until('the resumed turn', () => rig.jarvisMessages().length);
  const { prompt } = rig.jarvisMessages()[0].input;
  const after = skillsOf(prompt);
  assert.notEqual(after, before);
  assert.equal(layout(prompt, { changed: true }), changedLine(before, after));
  assert.equal(after, harnesses.skillsFingerprint(join(checkout, 'skills')).skills);
});

test('a kickoff that resumes a session after a file was added in a skill subfolder says the skills changed', async t => {
  const checkout = skillCheckout(t);
  const rig = await firstTurn(t, checkout);
  const before = skillsOf(rig.jarvis[0].input.prompt);
  mkdirSync(join(checkout, 'skills', 'ai-sdlc', 'references'), { recursive: true });
  writeFileSync(join(checkout, 'skills', 'ai-sdlc', 'references', 'new.md'), 'new\n');
  rig.jarvis[0].end(0);
  await until('the resumed turn', () => rig.jarvisMessages().length);
  const { prompt } = rig.jarvisMessages()[0].input;
  assert.equal(layout(prompt, { changed: true }), changedLine(before, skillsOf(prompt)));
});

test('a Command Center that did not give the session a hash in this run says the skills may have changed, with unknown as the old hash', async t => {
  const checkout = skillCheckout(t);
  const rig = await firstTurn(t, checkout);
  const hash = skillsOf(rig.jarvis[0].input.prompt);
  rig.jarvis[0].end(0);
  await until('the turn to end', () => rig.story().jarvis?.lastTurn?.outcome === 'ended');
  await rig.close();
  assert.equal(rig.jarvisMessages().length, 0, 'the first Command Center did not resume the session before it closed');
  await rig.open({ checkout });
  await until('the resumed turn', () => rig.jarvisMessages().length);
  const { prompt } = rig.jarvisMessages()[0].input;
  assert.equal(skillsOf(prompt), hash, 'the files did not change');
  assert.equal(layout(prompt, { changed: true }), changedLine('unknown', hash));
});

test('with a skill folder missing every kickoff says so, a resume carries the changed-skills line, and no turn is lost or failed', async t => {
  const checkout = skillCheckout(t, ['ai-sdlc', 'jarvis']);
  const rig = await firstTurn(t, checkout);
  const launched = rig.jarvis[0].input.prompt;
  assert.equal(skillsLine(launched), 'unknown (missing pull-request).');
  layout(launched, { changed: false });
  rig.jarvis[0].end(0);
  await until('the resumed turn', () => rig.jarvisMessages().length);
  const { prompt } = rig.jarvisMessages()[0].input;
  assert.equal(skillsLine(prompt), 'unknown (missing pull-request).');
  assert.equal(layout(prompt, { changed: true }), changedLine('unknown', 'unknown'));
  rig.jarvisMessages()[0].end(0);
  await until('the resumed turn to end', () => rig.history().filter(event => event.type === 'jarvis-turn-ended').length === 2);
  assert.equal(rig.story().jarvis.lastTurn.outcome, 'ended');
  assert.deepEqual(notices(rig), []);
});

test('with every skill folder missing the kickoff names all three', async t => {
  const checkout = skillCheckout(t, []);
  const rig = await firstTurn(t, checkout);
  assert.equal(skillsLine(rig.jarvis[0].input.prompt), 'unknown (missing ai-sdlc, jarvis, pull-request).');
});

test('a story whose Jarvis session never recorded an end starts a new session, and its kickoff is not a resume', async t => {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  const launched = [];
  const resumes = [];
  const service = new Proxy(rig.recorder, {
    get: (target, name) => (name === 'snapshot'
      ? () => target.snapshot().map(story => ({ ...story, jarvis: { handled: 0, session: 'jarvis-never-ended' } }))
      : target[name]),
  });
  const adapters = new Map([['codex', { messageWorker: async () => { throw new Error('a session with no recorded end is not resumed'); } }]]);
  const coordinator = createCoordinator({ service, quietMs: HOLD_QUIET_MS, log: () => {}, adapters,
    kickoff: (story, news, options) => { resumes.push(options); return 'kickoff'; },
    launch: async input => { launched.push(input); return { session: 'jarvis-new', log: join(rig.directory, 'x.log') }; } });
  await pause(HOLD_QUIET_MS * 2);
  coordinator.check();
  await until('the new session', () => launched.length);
  assert.equal(launched[0].prompt, 'kickoff');
  assert.deepEqual(resumes, [{ resumed: false }]);
  assert.equal(wokenEvents(rig).length, 1);
});

test('a handoff recorded while the stories are being read does not wake Jarvis on the release alone', async t => {
  const quietMs = 500;
  const rig = coordinated(t);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'scout-1' });
  const scout = rig.story().worker.id;
  rig.recorder.recordEvent({ story: 'tl-1', type: 'turn-started', assignment: scout, pid: process.pid, log: join(rig.directory, 'scout.log') });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: scout, detail: 'Scout finished.' });
  await pause(quietMs + 100);
  let reads = 0;
  let handoff;
  const service = { ...rig.recorder, snapshot: () => {
    const stories = rig.recorder.snapshot();
    reads += 1;
    if (reads === 2) handoff = rig.recorder.recordEvent({ story: 'tl-1', type: 'handoff', detail: 'Context pack ready.' });
    return stories;
  } };
  const coordinator = createCoordinator({ service, adapters: new Map(), kickoff: () => 'news', quietMs, bootedAt: 0,
    launch: async () => ({}) });
  coordinator.check();
  assert.ok(handoff, 'the handoff landed during the check');
  assert.deepEqual(wokenEvents(rig), []);
});

const PR = 'https://github.com/acme/widgets/pull/1';
const HEAD_A = 'a'.repeat(40);
const merged = (merge, head = HEAD_A, extra = {}) => ({ url: PR, observation: { head, status: 'running', failedCount: 0, failures: [], merge, ...extra } });

function openedStory(t) {
  const rig = coordinated(t);
  scoutHandedOff(rig);
  const write = (type, extra = {}) => rig.recorder.recordEvent({ story: 'tl-1', type, ...extra });
  write('plan', { comparison: false, detail: 'Export selected rows.' });
  write('approve');
  for (const detail of ['Red verified.', 'Green.', 'Gates pass.', 'Gates pass.']) write('handoff', { detail, command: 'node --test' });
  write('handoff', { detail: 'Mutation pass.', command: 'npx stryker run' });
  write('handoff', { detail: 'Review clean.' });
  write('pr-opened', { url: PR });
  write('pr-observed', merged('clean'));
  rig.ackAll();
  return { rig, write };
}

function toPhase(write, phase) {
  if (phase === 'pr-review') write('pr-review-start', { detail: 'One new thread.' });
  if (phase === 'publishing') {
    write('return-to-build', { detail: 'A larger change.' });
    write('handoff', { detail: 'Built.', command: 'node --test' });
    write('handoff', { detail: 'Gates pass.', command: 'node --test' });
    write('handoff', { detail: 'Mutation pass.', command: 'npx stryker run' });
    write('handoff', { detail: 'Review clean.' });
  }
}

function workers(rig, { during = false } = {}) {
  const turns = [];
  const halts = [];
  rig.closing.push(() => {
    for (const halt of halts) halt();
    for (const entry of turns) entry.end(0);
  });
  const launch = async (input, options) => {
    const control = turnControl();
    const name = (input.phase === 'coordinator' ? 'jarvis-' : 'worker-') + (rig.jarvis.length + turns.length + 1);
    const log = join(rig.directory, name + '.log');
    writeFileSync(log, '');
    const entry = { input, log, session: input.session ?? name, stops: [], ...control };
    if (input.phase === 'coordinator') {
      rig.jarvis.push(entry);
      options.onTurn({ session: entry.session, pid: process.pid, log, ended: control.ended });
      return { session: entry.session, log };
    }
    turns.push(entry);
    let stopped;
    const halted = new Promise(resolve => { stopped = resolve; });
    halts.push(stopped);
    const stop = async () => {
      entry.stops.push({ worker: rig.story().worker });
      stopped();
      return true;
    };
    options.onSpawn?.({ pid: process.pid, log, ended: control.ended, stop });
    if (during && turns.length === 1) {
      await halted;
      return { session: entry.session, log };
    }
    options.onTurn?.({ session: entry.session, pid: process.pid, log, ended: control.ended, stop });
    return { session: entry.session, log };
  };
  return { turns, launch };
}

const releases = rig => rig.history().filter(event => event.type === 'release-worker' && event.by === 'jarvis');

async function running(t, phase, options) {
  const { rig, write } = openedStory(t);
  toPhase(write, phase);
  rig.ackAll();
  const crew = workers(rig, options);
  const { port } = await rig.open({ launch: crew.launch });
  const started = requestStart('tl-1', 'You are the watcher for tl-1.', port);
  await until('the worker turn', () => rig.story().worker?.turn);
  for (const entry of rig.jarvis) entry.end(0);
  await until('no Jarvis turn', () => !rig.story().jarvis?.turn);
  return { rig, write, crew, port, started };
}

for (const phase of ['ci', 'publishing', 'pr-review']) {
  test('a conflict in ' + phase + ' stops the running worker, releases it, wakes Jarvis, and the next worker waits for the old process', async t => {
    const { rig, write, crew, port, started } = await running(t, phase);
    await started;
    const [first] = crew.turns;
    const earlier = rig.jarvisTurns();
    const seen = write('pr-observed', merged('conflicting'));
    await until('the worker to be stopped', () => first.stops.length);
    assert.equal(first.stops[0].worker, undefined, 'released before the stop');
    assert.equal(releases(rig).length, 1);
    assert.equal(releases(rig)[0].detail, 'The pull request conflicts with main, so the Command Center stopped this worker turn.');
    const woken = await until('Jarvis to be woken', () => [...rig.jarvis, ...rig.jarvisMessages()][earlier]);
    assert.ok(woken.input.prompt.includes(String(seen.seq)), 'the kickoff carries the conflict');
    write('return-to-build', { by: 'jarvis', detail: 'Merge conflict with main: merge origin/main and resolve the conflict.' });
    const next = requestStart('tl-1', 'You are the implementer for tl-1.', port);
    await pause(QUIET_MS);
    assert.equal(crew.turns.length, 1, 'no second process while the stopped one still runs');
    first.end(1);
    await next;
    await until('the implementer to start', () => crew.turns.length === 2);
    assert.notEqual(crew.turns[1].session, first.session);
    assert.equal(first.stops.length, 1);
    assert.equal(releases(rig).length, 1);
    assert.equal(crew.turns[1].stops.length, 0);
  });
}

test('a conflict during the start window stops the worker without a failed start', async t => {
  const { rig, write, crew, started } = await running(t, 'ci', { during: true });
  write('pr-observed', merged('conflicting'));
  await until('the worker to be stopped', () => crew.turns[0].stops.length);
  await started;
  crew.turns[0].end(1);
  await until('the stopped turn to end', () => !rig.story().releasedWorker);
  assert.equal(releases(rig).length, 1);
  assert.ok(!rig.history().some(event => event.type === 'blocked' || /could not|failed/i.test(event.type === 'activity' ? event.detail : '')));
});

test('a conflict stops a resumed turn without a failed delivery', async t => {
  const { rig, write } = openedStory(t);
  write('assign-worker', { session: 'watcher-1' });
  const assignment = rig.story().worker.id;
  const control = turnControl();
  const stops = [];
  let delivered = () => {};
  const adapter = { messageWorker: (message, options) => new Promise(resolve => {
    const log = join(rig.directory, 'resumed.log');
    writeFileSync(log, '');
    delivered = resolve;
    options.onTurn({ session: message.session, pid: process.pid, log, ended: control.ended,
      stop: async () => { stops.push({ worker: rig.story().worker }); control.end(1); resolve(); return true; } });
  }) };
  rig.closing.push(() => { control.end(0); delivered(); });
  const crew = workers(rig);
  const { port } = await rig.open({ launch: crew.launch, adapters: new Map([['codex', adapter]]) });
  write('question', { question: 'scope', assignment, prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  write('answer', { question: 'scope', answer: 0 });
  const sending = requestDelivery('tl-1', port).catch(() => {});
  await until('the resumed turn', () => rig.story().worker?.turn);
  write('pr-observed', merged('conflicting'));
  await until('the worker to be stopped', () => stops.length);
  await sending;
  assert.equal(stops[0].worker, undefined);
  await until('Jarvis to be woken', () => rig.jarvis.length);
  assert.ok(!rig.history().some(event => event.type === 'activity' && /could not deliver/.test(event.detail)));
});

test('a conflict an earlier Jarvis turn already counted still wakes Jarvis after the stop', async t => {
  const { rig, write } = openedStory(t);
  const seen = write('pr-observed', merged('conflicting'));
  write('jarvis-woken', { handled: seen.seq });
  write('jarvis-turn-ended', { outcome: 'ended', code: 0, detail: 'Jarvis ended its turn.' });
  const crew = workers(rig);
  const { port } = await rig.open({ launch: crew.launch });
  await requestStart('tl-1', 'You are the watcher for tl-1.', port);
  await until('the worker to be stopped', () => crew.turns[0].stops.length);
  crew.turns[0].end(1);
  await until('Jarvis to be woken', () => rig.jarvis.length);
  assert.ok(rig.jarvis[0].input.prompt.includes(String(seen.seq)));
});

const spared = {
  'a Rebase and merge conflict alone': ({ write }) => write('pr-observed', merged('clean', HEAD_A, { rebase: 'conflicting', safe: 'squash' })),
  'a conflict that has cleared': ({ write }) => {
    write('pr-observed', merged('conflicting'));
    write('pr-observed', merged('clean'));
  },
  'a blocked story': ({ write }) => {
    write('blocked', { detail: 'Waiting.' });
    write('pr-observed', merged('conflicting'));
  },
  'a story awaiting cleanup': ({ write }) => {
    write('pr-observed', merged('conflicting'));
    write('request-cleanup');
  },
};

for (const [name, news] of Object.entries(spared)) {
  test('a running worker is not stopped for ' + name, async t => {
    const { rig, write, crew, started } = await running(t, 'ci');
    await started;
    news({ rig, write });
    await settle();
    assert.equal(crew.turns[0].stops.length, 0);
    assert.equal(releases(rig).length, 0);
    assert.ok(rig.story().worker?.turn);
  });
}

test('a conflict already returned does not stop the later publisher, and a new conflicting head does', async t => {
  const { rig, write } = openedStory(t);
  write('pr-observed', merged('conflicting'));
  toPhase(write, 'publishing');
  const crew = workers(rig);
  const { port } = await rig.open({ launch: crew.launch });
  await requestStart('tl-1', 'You are the publisher for tl-1.', port);
  write('pr-observed', merged('conflicting'));
  await settle();
  assert.equal(crew.turns[0].stops.length, 0);
  write('pr-observed', merged('conflicting', 'b'.repeat(40)));
  await until('the publisher to be stopped', () => crew.turns[0].stops.length);
});

const HEAD_B = 'b'.repeat(40);

for (const phase of ['ci', 'publishing']) {
  for (const merge of ['clean', 'behind']) {
    test('in ' + phase + ' a ' + merge + ' newer head stops nothing for the old conflict, and that head conflicting later does', async t => {
      const { rig, write, crew, started } = await running(t, phase);
      await started;
      write('pr-observed', merged('conflicting'));
      write('pr-observed', merged(merge, HEAD_B));
      await settle();
      assert.equal(crew.turns[0].stops.length, 0);
      assert.equal(releases(rig).length, 0);
      write('pr-observed', merged('conflicting', HEAD_B));
      await until('the worker to be stopped', () => crew.turns[0].stops.length);
    });
  }

  test('in ' + phase + ' an unknown merge answer on a newer head still stops the worker for the conflict', async t => {
    const { write, crew, started } = await running(t, phase);
    await started;
    write('pr-observed', merged('conflicting'));
    write('pr-observed', merged(undefined, HEAD_B));
    await until('the worker to be stopped', () => crew.turns[0].stops.length);
  });
}

test('a lesson PR conflict does not stop the running lesson worker', async t => {
  const rig = coordinated(t);
  const write = toLessons(rig);
  const crew = workers(rig);
  const { port } = await rig.open({ launch: crew.launch });
  await requestStart('tl-1', 'You are the retro worker for tl-1.', port);
  write('pr-observed', { url: lessonUrl, observation: lessonObservation('passed', { merge: 'conflicting' }) });
  await settle();
  assert.equal(crew.turns[0].stops.length, 0);
  assert.equal(releases(rig).length, 0);
});

function assignedTurn(rig, write) {
  write('assign-worker', { session: 'watcher-1' });
  const assignment = rig.story().worker.id;
  write('turn-started', { assignment, pid: process.pid, log: join(rig.directory, 'watcher.log') });
  return assignment;
}

function halting(rig, { service = rig.recorder, ...options } = {}) {
  const stops = [];
  const logged = [];
  const coordinator = createCoordinator({ service, adapters: new Map(), kickoff: () => 'news', quietMs: 60000, alive: () => true,
    bootedAt: 0, log: line => logged.push(line), launch: async () => ({}),
    stop: async (story, reason) => { stops.push({ story, reason }); }, ...options });
  return { coordinator, stops, logged };
}

test('a release made by a conflict stop does not hold Jarvis back while the stopped process still runs', t => {
  const { rig, write } = openedStory(t);
  const assignment = assignedTurn(rig, write);
  const seen = write('pr-observed', merged('conflicting'));
  const { coordinator } = halting(rig, { stop: async (story, reason) => { write('release-worker', { assignment, by: 'jarvis', detail: reason }); } });
  coordinator.check();
  assert.equal(rig.story().worker, undefined);
  assert.ok(rig.story().releasedWorker, 'the stopped process has not ended');
  assert.equal(coordinator.waiting(rig.story())?.since, rig.history().find(event => event.seq === seen.seq).at);
});

test('a turn that started the moment the machine booted still counts as releasing', t => {
  const rig = coordinated(t, { quietMs: HOLD_QUIET_MS });
  releasedWithTurn(rig);
  const { turn } = rig.history().findLast(event => event.type === 'release-worker').worker;
  const { coordinator } = checked(rig, { alive: () => true, bootedAt: Date.parse(turn.at) });
  assert.equal(coordinator.waiting(rig.story()), undefined);
});

test('a released turn holds Jarvis back until exactly twelve quiet periods after the release', t => {
  const rig = coordinated(t, { quietMs: HOLD_QUIET_MS });
  const release = releasedWithTurn(rig);
  const releasedAt = atOf(rig, release);
  const { coordinator } = checked(rig, { alive: () => true, bootedAt: 0 });
  let now = releasedAt + HOLD_CEILING_MS - 1;
  t.mock.method(Date, 'now', () => now);
  assert.equal(coordinator.waiting(rig.story()), undefined);
  now += 1;
  assert.ok(coordinator.waiting(rig.story()));
});

test('a release followed only by Jarvis events still counts as releasing', t => {
  const rig = coordinated(t, { quietMs: HOLD_QUIET_MS });
  releasedWithTurn(rig);
  rig.recorder.recordEvent({ story: 'tl-1', type: 'jarvis-woken', handled: 0 });
  rig.recorder.recordEvent({ story: 'tl-1', type: 'jarvis-turn-ended', outcome: 'ended', code: 0, detail: 'Jarvis ended its turn.' });
  const { coordinator } = checked(rig, { alive: () => true, bootedAt: 0 });
  assert.equal(coordinator.waiting(rig.story()), undefined);
});

test('a planner on a story replanned after a conflict is not stopped', t => {
  const { rig, write } = openedStory(t);
  write('pr-observed', merged('conflicting'));
  write('replan', { detail: 'Plan again.' });
  assignedTurn(rig, write);
  assert.equal(rig.story().phase, 'planning');
  assert.equal(rig.story().conflictHead, HEAD_A);
  const { coordinator, stops } = halting(rig);
  coordinator.check();
  assert.deepEqual(stops, []);
});

test('a coordinator that cannot stop workers checks a conflicting story with a running turn', t => {
  const { rig, write } = openedStory(t);
  assignedTurn(rig, write);
  write('pr-observed', merged('conflicting'));
  const { coordinator } = halting(rig, { stop: undefined });
  coordinator.check();
  assert.ok(rig.story().worker.turn);
});

test('a pending conflict on another story with the same head does not stop this worker', t => {
  const { rig, write } = openedStory(t);
  const seen = write('pr-observed', merged('conflicting'));
  rig.ackAll();
  assignedTurn(rig, write);
  const other = { ...rig.history().find(event => event.seq === seen.seq), story: 'tl-2', seq: seen.seq + 1000 };
  const service = { ...rig.recorder, pending: () => [...rig.recorder.pending(), other] };
  const { coordinator, stops } = halting(rig, { service });
  coordinator.check();
  assert.deepEqual(stops, []);
});

test('a later observation without a conflict on the same head does not stop the new worker', t => {
  const { rig, write } = openedStory(t);
  write('pr-observed', merged('conflicting'));
  rig.ackAll();
  assignedTurn(rig, write);
  const later = write('pr-observed', merged(undefined, HEAD_A, { status: 'failed', failedCount: 1, failures: ['Tests'] }));
  assert.ok(rig.recorder.pending().some(event => event.seq === later.seq));
  assert.equal(rig.story().conflictHead, HEAD_A);
  const { coordinator, stops } = halting(rig);
  coordinator.check();
  assert.deepEqual(stops, []);
});

test('a conflict in merge stops the running worker turn', t => {
  const { rig, write } = openedStory(t);
  assignedTurn(rig, write);
  write('pr-observed', merged('conflicting'));
  const service = { ...rig.recorder, snapshot: () => rig.recorder.snapshot().map(story => ({ ...story, phase: 'merge' })) };
  const { coordinator, stops } = halting(rig, { service });
  coordinator.check();
  assert.deepEqual(stops.map(stop => stop.story), ['tl-1']);
});

test('a worker that could not be stopped is logged with the reason', async t => {
  const { rig, write } = openedStory(t);
  assignedTurn(rig, write);
  write('pr-observed', merged('conflicting'));
  const { coordinator, logged } = halting(rig, { stop: async () => { throw new Error('access denied'); } });
  coordinator.check();
  await until('the failed stop to be logged', () => logged.length);
  assert.deepEqual(logged, ['The worker on tl-1 could not be stopped (access denied).']);
});

test('a stop that leaves the worker assigned does not owe Jarvis a conflict it already handled', t => {
  const { rig, write } = openedStory(t);
  const seen = write('pr-observed', merged('conflicting'));
  write('jarvis-woken', { handled: seen.seq });
  write('jarvis-turn-ended', { outcome: 'ended', code: 0, detail: 'Jarvis ended its turn.' });
  const assignment = assignedTurn(rig, write);
  const { coordinator, stops } = halting(rig);
  coordinator.check();
  assert.equal(stops.length, 1);
  write('turn-ended', { assignment, outcome: 'ended', code: 0, wake: false, detail: 'Worker ended its turn.' });
  assert.equal(coordinator.waiting(rig.story()), undefined);
});

test('closing the coordinator waits for a stop that is still in flight', async t => {
  const { rig, write } = openedStory(t);
  assignedTurn(rig, write);
  write('pr-observed', merged('conflicting'));
  let finishStop;
  const inFlight = new Promise(resolve => { finishStop = resolve; });
  rig.closing.push(() => finishStop());
  const { coordinator } = halting(rig, { stop: () => inFlight });
  const close = coordinator.start(60000);
  let closed = false;
  const closing = close().then(() => { closed = true; });
  await pause(POLL_MS);
  assert.equal(closed, false);
  finishStop();
  await until('the coordinator to close', () => closed);
  await closing;
});
