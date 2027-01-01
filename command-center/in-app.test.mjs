import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { check, merged, toPublished, writer } from '../e2e/merged-checks.mjs';
import { createScoutService as createConsoleService } from '../e2e/scout-story.mjs';
import { watchOnce } from '../mission-console/watcher.mjs';
import { createInAppWatch, inApp } from './in-app.mjs';

const QUIET = 60000;
const ASK = 300000;
const STALL = 1800000;

function rig(t, { harness = 'GitHub Copilot app', observe, notifyDecision, failing = false, saved = false, busy = false } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'factory-in-app-'));
  const service = createConsoleService({ dbPath: join(directory, 'stories.sqlite') });
  t.after(() => {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const state = { ahead: 0, wakes: [], logs: [], failing };
  const file = join(directory, 'in-app-wakes.json');
  const build = () => createInAppWatch({
    service, observe, notifyDecision, quietMs: QUIET, askMs: ASK, stallMs: STALL, now: () => Date.now() + state.ahead, log: text => state.logs.push(text),
    busy, ...(saved ? { file } : {}),
    wake: async sent => {
      if (state.failing) throw new Error('the chat refused the message');
      state.wakes.push(sent);
    },
  });
  const watch = build();
  service.createStory({ story: 'APP-1', title: 'A story', detail: 'A brief', branch: 'story/one', worktree: 'one', harness });
  const story = () => service.snapshot().find(item => item.id === 'APP-1');
  const write = (type, extra = {}) => service.recordEvent({ story: 'APP-1', type, ...extra });
  return { service, watch, state, story, write, file, build, directory };
}

test('inApp is true only for a harness whose workers run inside the app', () => {
  assert.equal(inApp({ harness: 'GitHub Copilot app' }), true);
  assert.equal(inApp({ harness: 'Codex' }), false);
  assert.equal(inApp({ harness: 'Cursor' }), false);
  assert.equal(inApp({ harness: 'No such harness' }), false);
});

test('an unstaffed story is left alone until it has been quiet', async t => {
  const { watch, state } = rig(t);
  state.ahead = QUIET - 5000;
  await watch.check();
  assert.deepEqual(state.wakes, []);
});

test('an unstaffed quiet story wakes Jarvis once and shows as waiting on Jarvis', async t => {
  const { watch, state, story } = rig(t);
  state.ahead = QUIET;
  await watch.check();
  await watch.check();
  assert.equal(state.wakes.length, 1);
  assert.equal(state.wakes[0].story, 'APP-1');
  assert.match(state.wakes[0].text, /^Story APP-1 is in scout with no worker assigned and nothing waiting on the owner\./);
  const waiting = watch.waiting(story());
  assert.equal(waiting.why, 'nobody is working on it');
  assert.ok(Math.abs(Date.parse(waiting.since) - (Date.now() + QUIET)) < 5000);
});

test('a story on a command-line harness is never woken here', async t => {
  const { watch, state, story } = rig(t, { harness: 'Codex' });
  state.ahead = STALL * 2;
  await watch.check();
  assert.deepEqual(state.wakes, []);
  assert.equal(watch.waiting(story()), undefined);
});

test('a story that Jarvis leaves unstaffed is put to the owner once, as Done or Hold', async t => {
  const { watch, state, story } = rig(t);
  state.ahead = QUIET;
  await watch.check();
  state.ahead = QUIET + ASK - 5000;
  await watch.check();
  assert.equal(story().questions.length, 0);
  state.ahead = QUIET + ASK;
  await watch.check();
  await watch.check();
  const questions = story().questions;
  assert.equal(questions.length, 1);
  assert.match(questions[0].id, /^action-jarvis-\d+$/);
  assert.deepEqual(questions[0].options, ['Done - Jarvis can run again', 'Hold - not now']);
  assert.match(questions[0].prompt, /^Action for you: nobody is working on APP-1 in scout, and Jarvis did not staff it\./);
  assert.equal(state.wakes.length, 1);
  assert.equal(watch.waiting(story()), undefined);
});

test('a Hold answer is acknowledged and keeps Jarvis asleep until something else happens', async t => {
  const { service, watch, state, story, write } = rig(t);
  state.ahead = QUIET;
  await watch.check();
  state.ahead = QUIET + ASK;
  await watch.check();
  const question = story().questions[0].id;
  const answer = write('answer', { question, answer: 1 });
  assert.equal(watch.holds('APP-1', [answer.seq]), true);
  assert.equal(watch.holds('APP-1', []), false);
  assert.equal(watch.holds('APP-9', [answer.seq]), false);
  state.ahead = STALL * 3;
  await watch.check();
  assert.ok(!service.pending().some(event => event.seq === answer.seq));
  assert.equal(state.wakes.length, 1);
  write('assign-worker', { session: 'worker-1' });
  write('release-worker', { assignment: story().worker.id, detail: 'Stopped for the day.' });
  state.ahead = STALL * 6;
  await watch.idle();
  assert.equal(state.wakes.length, 2);
});

test('a Done answer is not a hold', async t => {
  const { watch, state, story, write } = rig(t);
  state.ahead = QUIET;
  await watch.check();
  state.ahead = QUIET + ASK;
  await watch.check();
  const answer = write('answer', { question: story().questions[0].id, answer: 0 });
  assert.equal(watch.holds('APP-1', [answer.seq]), false);
  state.ahead = STALL * 3;
  await watch.idle();
  assert.equal(state.wakes.length, 2);
});

test('a story with an open question is not unstaffed', async t => {
  const { watch, state, write } = rig(t);
  write('question', { question: 'q1', prompt: 'Which way?', options: ['Left', 'Right'], recommended: 0 });
  state.ahead = STALL * 2;
  await watch.check();
  assert.deepEqual(state.wakes, []);
});

test('a worker that records nothing for the stall time wakes Jarvis once, naming its session', async t => {
  const { watch, state, story, write } = rig(t);
  write('assign-worker', { session: 'worker-session-42' });
  state.ahead = STALL - 5000;
  await watch.check();
  assert.deepEqual(state.wakes, []);
  state.ahead = STALL;
  await watch.check();
  await watch.check();
  assert.equal(state.wakes.length, 1);
  assert.match(state.wakes[0].text, /^The scout on story APP-1 has recorded nothing for 30 minutes in scout\. Check its session worker-session-42:/);
  assert.equal(watch.waiting(story()).why, 'the worker has gone quiet');
});

test('a worker waiting on the owner is not stalled', async t => {
  const { watch, state, story, write } = rig(t);
  write('assign-worker', { session: 'worker-session-42' });
  write('question', { question: 'q1', prompt: 'Which way?', options: ['Left', 'Right'], recommended: 0, assignment: story().worker.id });
  state.ahead = STALL * 2;
  await watch.check();
  assert.deepEqual(state.wakes, []);
});

test('a wake that fails is logged and tried again on the next check', async t => {
  const { watch, state, story } = rig(t, { failing: true });
  state.ahead = QUIET;
  await watch.check();
  assert.deepEqual(state.wakes, []);
  assert.deepEqual(state.logs, ['Jarvis could not be woken for APP-1 (the chat refused the message).']);
  assert.equal(watch.waiting(story()), undefined);
  state.failing = false;
  await watch.check();
  assert.equal(state.wakes.length, 1);
});

test('a closed or removed story drops its waiting mark', async t => {
  const { watch, state, story } = rig(t);
  state.ahead = QUIET;
  await watch.check();
  assert.ok(watch.waiting(story()));
  assert.equal(watch.waiting({ ...story(), revision: story().revision + 1 }), undefined);
});

test('look tells Jarvis what Hawkeye observed on an in-app story only', async t => {
  const calls = [];
  const observe = async (store, options) => calls.push(options);
  const { service, watch, state, write, story } = rig(t, { observe });
  service.createStory({ story: 'OTHER-1', title: 'Another', detail: 'A brief', branch: 'story/two', worktree: 'two', harness: 'Codex' });
  const other = (type, extra) => service.recordEvent({ story: 'OTHER-1', type, ...extra });
  toCi(other);
  toCi(write);
  const observation = { head: HEAD, status: 'failed', failedCount: 1, failures: ['Tests'], merge: 'conflicting', review: comment('IC_1') };
  other('pr-observed', { url: PULL, observation });
  const first = write('pr-observed', { url: PULL, observation });
  const signal = new AbortController().signal;
  await watch.look(signal);
  assert.equal(calls[0].signal, signal);
  const text = index => state.wakes[index].text.replace(/sent \S+Z/, 'sent THEN');
  const raised = () => ' Raised at story revision ' + story().revision + ', sent THEN.';
  assert.equal(text(0), 'Hawkeye observed the pull request on story APP-1 (event seq ' + first.seq + '): failed, new review feedback, a merge conflict. ' +
    'Read the pending events and act on it as the Jarvis runbook says.' + raised());
  const url = 'https://github.com/acme/widgets/pull/2';
  write('merged', { detail: 'Merged.' });
  write('lesson-pr', { by: 'jarvis', url });
  write('handoff', { detail: 'Lessons.' });
  const second = write('pr-observed', { url, observation: { head: HEAD, status: 'merged', failedCount: 0, failures: [] } });
  await watch.look();
  assert.deepEqual(state.wakes.map(sent => sent.story), ['APP-1', 'APP-1']);
  assert.equal(text(1), 'Hawkeye observed the lesson pull request ' + url + ' on story APP-1 (event seq ' + second.seq + '): merged. ' +
    'Read the pending events and act on it as the Jarvis runbook says.' + raised());
  assert.equal(watch.warning(), undefined);
});

test('a failed read becomes a warning the console can show, and clears on the next good read', async t => {
  let round = 0;
  const observe = async (store, { warn }) => {
    round += 1;
    if (round === 1) {
      warn('Hawkeye could not observe APP-1.');
      warn('Hawkeye could not observe APP-2.');
    }
    if (round === 2) throw new Error('no store');
    return [];
  };
  const { watch } = rig(t, { observe });
  await watch.look();
  assert.equal(watch.warning(), 'Hawkeye could not observe APP-1. Hawkeye could not observe APP-2.');
  await watch.look();
  assert.equal(watch.warning(), 'Hawkeye could not observe pull requests (no store).');
  await watch.look();
  assert.equal(watch.warning(), undefined);
});

test('a wake that fails after an observation is logged', async t => {
  const { watch, state, write } = rig(t, { failing: true, observe: async () => [] });
  toCi(write);
  write('pr-observed', { url: PULL, observation: { head: HEAD, status: 'passed', failedCount: 0, failures: [] } });
  await watch.look();
  assert.deepEqual(state.logs, ['Jarvis could not be told about the pull request on APP-1 (the chat refused the message).']);
});

test('start observes at once and on its timer, and stopping aborts the read and ends both', async t => {
  const signals = [];
  const directory = mkdtempSync(join(tmpdir(), 'factory-in-app-'));
  const service = createConsoleService({ dbPath: join(directory, 'stories.sqlite') });
  t.after(() => {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  service.createStory({ story: 'APP-1', title: 'A story', detail: 'A brief', branch: 'story/one', worktree: 'one', harness: 'GitHub Copilot app' });
  const wakes = [];
  const watch = createInAppWatch({
    service, wake: async sent => { wakes.push(sent); }, watchSeconds: 0.05, pollMs: 20, quietMs: 0, busy: false,
    observe: async (store, { signal }) => { signals.push(signal); return []; },
  });
  const stop = watch.start();
  assert.equal(signals.length, 1);
  await new Promise(done => setTimeout(done, 300));
  assert.ok(signals.length > 2, 'the timer never observed again');
  assert.equal(wakes.length, 1);
  await stop();
  assert.equal(signals[0].aborted, true);
  const after = signals.length;
  await new Promise(done => setTimeout(done, 200));
  assert.equal(signals.length, after);
});

test('start with no watch seconds checks stories and never observes', async t => {
  let observed = 0;
  const directory = mkdtempSync(join(tmpdir(), 'factory-in-app-'));
  const service = createConsoleService({ dbPath: join(directory, 'stories.sqlite') });
  t.after(() => {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  service.createStory({ story: 'APP-1', title: 'A story', detail: 'A brief', branch: 'story/one', worktree: 'one', harness: 'GitHub Copilot app' });
  const wakes = [];
  const watch = createInAppWatch({ service, wake: async sent => { wakes.push(sent); }, watchSeconds: 0, pollMs: 20, quietMs: 0, busy: false,
    observe: async () => { observed += 1; return []; } });
  const stop = watch.start();
  await new Promise(done => setTimeout(done, 100));
  await stop();
  assert.equal(observed, 0);
  assert.equal(wakes.length, 1);
});

const saved = file => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {});
const entry = (revision = 1) => ({ revision, at: Date.now(), why: 'nobody is working on it', asked: false });

test('while the chat is busy inside the bound, check sends no wake and records nothing for any story', async t => {
  const { service, build, state, story, file } = rig(t, { saved: true, busy: true });
  service.createStory({ story: 'APP-2', title: 'Another', detail: 'A brief', branch: 'story/two', worktree: 'two', harness: 'GitHub Copilot app' });
  state.ahead = STALL * 2;
  const watch = build();
  await watch.check();
  await watch.check();
  assert.deepEqual(state.wakes, []);
  assert.equal(story().questions.length, 0);
  assert.equal(watch.waiting(story()), undefined);
  assert.equal(watch.waiting(service.snapshot().find(item => item.id === 'APP-2')), undefined);
  assert.equal(watch.warning(), undefined);
  assert.deepEqual(saved(file), {});
});

test('a story that is staffed while the chat is busy gets no stale no-worker wake when the chat goes idle', async t => {
  const { build, state, write } = rig(t, { saved: true, busy: true });
  state.ahead = QUIET;
  const watch = build();
  await watch.check();
  write('assign-worker', { session: 'worker-session-42' });
  await watch.idle();
  assert.deepEqual(state.wakes.filter(sent => /no worker assigned/.test(sent.text)), []);
});

test('a worker that records something while the chat is busy gets no stale quiet-worker wake', async t => {
  const { build, state, story, write } = rig(t, { busy: true });
  write('assign-worker', { session: 'worker-session-42' });
  state.ahead = STALL;
  const watch = build();
  await watch.check();
  assert.deepEqual(state.wakes, []);
  write('activity', { detail: 'Still going.', assignment: story().worker.id });
  state.ahead = 1000;
  await watch.idle();
  assert.deepEqual(state.wakes, []);
});

test('a story that still has no worker when the chat goes idle gets exactly one wake', async t => {
  const { build, state } = rig(t, { busy: true });
  state.ahead = QUIET;
  const watch = build();
  await watch.check();
  assert.deepEqual(state.wakes, []);
  await watch.idle();
  await watch.idle();
  assert.equal(state.wakes.length, 1);
  assert.match(state.wakes[0].text, /^Story APP-1 is in scout with no worker assigned/);
});

test('check holds while the chat is busy, and the idle sends one wake and the idle after it sends nothing', async t => {
  const { build, state } = rig(t, { busy: true });
  state.ahead = QUIET;
  const watch = build();
  await watch.check();
  assert.deepEqual(state.wakes, []);
  await watch.idle();
  assert.equal(state.wakes.length, 1);
  await watch.idle();
  assert.equal(state.wakes.length, 1);
});

test('idle logs a failed check instead of throwing', async t => {
  const { service, watch, state } = rig(t);
  service.pending = () => {
    throw new Error('no store');
  };
  await watch.idle();
  assert.deepEqual(state.logs, ['In-app stories could not be checked (no store).']);
});

test('the owner is still asked about a story Jarvis left unstaffed while the chat is busy', async t => {
  const { watch, state, story } = rig(t);
  state.ahead = QUIET;
  await watch.check();
  state.ahead = QUIET + ASK;
  await watch.check();
  assert.equal(story().questions.length, 1);
  assert.equal(state.wakes.length, 1);
});

test('look and the Hawkeye wake are sent whether or not the chat is busy', async t => {
  const { watch, state, write } = rig(t, { observe: async () => [], busy: true });
  toCi(write);
  write('pr-observed', { url: PULL, observation: { head: HEAD, status: 'passed', failedCount: 0, failures: [] } });
  await watch.look();
  assert.equal(state.wakes.length, 1);
  assert.match(state.wakes[0].text, /^Hawkeye observed the pull request on story APP-1 \(event seq \d+\): passed\./);
});

test('a sent wake is written to the file with its revision, time, reason and asked flag', async t => {
  const { watch, state, story, file } = rig(t, { saved: true });
  state.ahead = QUIET;
  await watch.check();
  const wrote = saved(file);
  assert.deepEqual(Object.keys(wrote), ['APP-1']);
  assert.equal(wrote['APP-1'].revision, story().revision);
  assert.equal(wrote['APP-1'].why, 'nobody is working on it');
  assert.equal(wrote['APP-1'].asked, false);
  assert.ok(Math.abs(wrote['APP-1'].at - (Date.now() + QUIET)) < 5000);
  state.ahead = QUIET + ASK;
  await watch.check();
  assert.equal(saved(file)['APP-1'].asked, true);
});

test('a wake that fails leaves nothing in the file', async t => {
  const { watch, state, file } = rig(t, { saved: true, failing: true });
  state.ahead = QUIET;
  await watch.check();
  assert.deepEqual(saved(file), {});
  state.failing = false;
  await watch.check();
  assert.deepEqual(Object.keys(saved(file)), ['APP-1']);
});

test('a second watch on the same file sends no wake for a revision the first already woke', async t => {
  const { build, watch, state, story } = rig(t, { saved: true });
  state.ahead = QUIET;
  await watch.check();
  assert.equal(state.wakes.length, 1);
  const restarted = build();
  await restarted.check();
  await restarted.check();
  assert.equal(state.wakes.length, 1);
  const waiting = restarted.waiting(story());
  assert.equal(waiting.why, 'nobody is working on it');
  assert.ok(Math.abs(Date.parse(waiting.since) - (Date.now() + QUIET)) < 5000);
});

test('a second watch raises no second Done or Hold card or wake when the file says the owner was already asked', async t => {
  const { build, state, story, file } = rig(t, { saved: true });
  writeFileSync(file, JSON.stringify({ 'APP-1': { revision: story().revision, at: Date.now(), why: 'nobody is working on it', asked: true } }));
  state.ahead = QUIET + ASK * 3;
  await build().check();
  assert.equal(story().questions.length, 0);
  assert.deepEqual(state.wakes, []);
});

test('a second watch carries on the ask clock from the file and raises the card once', async t => {
  const { build, state, story, file } = rig(t, { saved: true });
  writeFileSync(file, JSON.stringify({ 'APP-1': { revision: story().revision, at: Date.now(), why: 'nobody is working on it', asked: false } }));
  state.ahead = ASK;
  const restarted = build();
  await restarted.check();
  await restarted.check();
  assert.equal(story().questions.length, 1);
  assert.deepEqual(state.wakes, []);
});

test('a second watch wakes again when the story has moved to a new revision', async t => {
  const { build, watch, state, story, write } = rig(t, { saved: true });
  state.ahead = QUIET;
  await watch.check();
  write('assign-worker', { session: 'worker-session-42' });
  write('release-worker', { assignment: story().worker.id, detail: 'Stopped.' });
  state.ahead = QUIET * 3;
  await build().check();
  assert.equal(state.wakes.length, 2);
});

for (const [name, content] of [
  ['missing', undefined],
  ['empty', ''],
  ['invalid JSON', '{not json'],
  ['an array', '[1,2]'],
  ['a string', '"text"'],
  ['null', 'null'],
]) {
  test('a file that is ' + name + ' loads as empty and the next send writes a valid file', async t => {
    const { build, state, file } = rig(t, { saved: true });
    if (content !== undefined) writeFileSync(file, content);
    const watch = build();
    state.ahead = QUIET;
    await watch.check();
    assert.equal(state.wakes.length, 1);
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, 'utf8'))), ['APP-1']);
  });
}

test('a failed save leaves the previous record intact and a normal save leaves no temporary file', async t => {
  const { watch, state, file, write } = rig(t, { saved: true });
  state.ahead = QUIET;
  await watch.check();
  assert.equal(existsSync(file + '.tmp'), false);
  const before = readFileSync(file, 'utf8');
  mkdirSync(file + '.tmp');
  write('assign-worker', { session: 'worker-session-42' });
  await watch.check();
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.ok(state.logs.length >= 1, 'the failed write was not logged');
});

test('a file path that cannot be read or written is logged and the watch still wakes Jarvis', async t => {
  const { watch, state, file } = rig(t, { saved: true });
  mkdirSync(file);
  state.ahead = QUIET;
  await watch.check();
  assert.equal(state.wakes.length, 1);
  assert.ok(state.logs.length >= 1, 'the failed write was not logged');
});

test('entries for stories that are not in-app or not in the snapshot are removed on the next check', async t => {
  const { service, state, file } = rig(t, { saved: true });
  service.createStory({ story: 'CLI-1', title: 'A command-line story', detail: 'A brief', branch: 'story/cli', worktree: 'cli', harness: 'Codex' });
  writeFileSync(file, JSON.stringify({ 'GONE-1': entry(), 'CLI-1': entry() }));
  const later = createInAppWatch({ service, wake: async sent => { state.wakes.push(sent); }, quietMs: QUIET, askMs: ASK, stallMs: STALL, file, busy: false,
    now: () => Date.now() + state.ahead, log: text => state.logs.push(text) });
  state.ahead = QUIET;
  await later.check();
  assert.deepEqual(Object.keys(saved(file)), ['APP-1']);
});

test('the entry for a story whose revision has moved on is removed once it needs no wake', async t => {
  const { watch, state, write, file } = rig(t, { saved: true });
  state.ahead = QUIET;
  await watch.check();
  assert.deepEqual(Object.keys(saved(file)), ['APP-1']);
  write('assign-worker', { session: 'worker-session-42' });
  await watch.check();
  assert.deepEqual(saved(file), {});
});

const asked = () => ({ revision: 1, at: Date.now(), why: 'nobody is working on it', asked: false });

test('only well-formed entries are restored from the file', t => {
  const { build, file } = rig(t, { saved: true });
  writeFileSync(file, JSON.stringify({
    NULL: null,
    NOAT: { revision: 1 },
    STRAT: { revision: 1, at: '123' },
    NOREV: { at: 1 },
    STRREV: { revision: '1', at: 1 },
    TEXT: 'text',
    NUMBER: 7,
    HUGE: { revision: 1, at: 1e20 },
    NEGHUGE: { revision: 1, at: -1e20 },
    GOOD: { revision: 1, at: 1000, why: 'nobody is working on it', asked: false },
  }));
  const watch = build();
  assert.deepEqual(watch.waiting({ id: 'GOOD', revision: 1 }), { since: new Date(1000).toISOString(), why: 'nobody is working on it' });
  for (const id of ['NULL', 'NOAT', 'STRAT', 'TEXT', 'NUMBER', 'HUGE', 'NEGHUGE']) assert.equal(watch.waiting({ id, revision: 1 }), undefined, id);
  assert.equal(watch.waiting({ id: 'NOREV', revision: undefined }), undefined);
  assert.equal(watch.waiting({ id: 'STRREV', revision: '1' }), undefined);
});

test('a file holding an array of valid-looking entries restores none of them', t => {
  const { build, file } = rig(t, { saved: true });
  writeFileSync(file, JSON.stringify([asked(), asked()]));
  const watch = build();
  assert.equal(watch.waiting({ id: '0', revision: 1 }), undefined);
  assert.equal(watch.waiting({ id: '1', revision: 1 }), undefined);
});

test('a file that cannot be written logs the exact reason', t => {
  const { service, directory, state } = rig(t);
  const blocker = join(directory, 'blocker');
  writeFileSync(blocker, 'x');
  const file = join(blocker, 'sub', 'in-app-wakes.json');
  let reason;
  try {
    mkdirSync(join(blocker, 'sub'), { recursive: true });
  } catch (error) {
    reason = error.message;
  }
  assert.ok(reason, 'the folder could be made under a regular file');
  const watch = createInAppWatch({ service, wake: async () => {}, quietMs: QUIET, askMs: ASK, stallMs: STALL, file, busy: false,
    now: () => Date.now() + QUIET, log: text => state.logs.push(text) });
  return watch.check().then(() => {
    assert.deepEqual(state.logs, ['The in-app wake record could not be saved (' + reason + ').']);
  });
});

test('a story that has gone from the snapshot is forgotten while a story that is still there stays remembered', async t => {
  const { service, state, story, file, build } = rig(t, { saved: true });
  service.createStory({ story: 'APP-2', title: 'Another', detail: 'A brief', branch: 'story/two', worktree: 'two', harness: 'GitHub Copilot app' });
  writeFileSync(file, JSON.stringify({
    'APP-1': { revision: story().revision, at: Date.now(), why: 'nobody is working on it', asked: false },
    'GONE-1': { revision: 1, at: Date.now(), why: 'nobody is working on it', asked: false },
  }));
  state.ahead = QUIET;
  await build().check();
  assert.deepEqual(state.wakes.map(sent => sent.story), ['APP-2']);
  assert.deepEqual(Object.keys(saved(file)).sort(), ['APP-1', 'APP-2']);
});

test('a story quiet for exactly the quiet time is woken and one millisecond less is not', async t => {
  const { service, story, state } = rig(t);
  const at = Date.parse(story().updatedAt);
  const make = offset => createInAppWatch({ service, wake: async sent => { state.wakes.push(sent); }, quietMs: QUIET, askMs: ASK, stallMs: STALL, busy: false,
    now: () => at + offset });
  await make(QUIET - 1).check();
  assert.deepEqual(state.wakes, []);
  await make(QUIET).check();
  assert.equal(state.wakes.length, 1);
});

test('a worker quiet for exactly the stall time is woken and one millisecond less is not', async t => {
  const { service, story, state, write } = rig(t);
  write('assign-worker', { session: 'worker-session-42' });
  const at = Date.parse(story().updatedAt);
  const make = offset => createInAppWatch({ service, wake: async sent => { state.wakes.push(sent); }, quietMs: QUIET, askMs: ASK, stallMs: STALL, busy: false,
    now: () => at + offset });
  await make(STALL - 1).check();
  assert.deepEqual(state.wakes, []);
  await make(STALL).check();
  assert.equal(state.wakes.length, 1);
});

const PULL = 'https://github.com/acme/widgets/pull/7';
const HEAD = 'c'.repeat(40);

function toCi(write) {
  write('handoff', { detail: 'Context pack.' });
  write('plan', { comparison: false, detail: 'Plan.' });
  write('approve');
  write('handoff', { detail: 'Tests ready.' });
  write('handoff', { detail: 'Valid red.', command: 'node --test' });
  write('handoff', { detail: 'Verified green.', command: 'node --test' });
  write('handoff', { detail: 'Gates passed.', command: 'node --test' });
  write('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  write('handoff', { detail: 'Reviewed.' });
  write('pr-opened', { url: PULL });
}

const comment = key => ({
  approvals: [], changesRequested: [], unresolved: 1, earlier: 0, keys: [key], more: false, lastActivityAt: '2026-01-01T12:00:00.000Z',
  items: [{ key, kind: 'thread', author: 'reviewer-a', bot: false, excerpt: 'Please rename this.', url: PULL + '#' + key }],
});

test('through the real store and watcher, new review feedback and a new merge conflict are named in the wake', async t => {
  const reads = [];
  const readPr = async () => reads.shift();
  const observe = (store, options) => watchOnce(store, { ...options, readPr });
  const { watch, state, write } = rig(t, { observe });
  toCi(write);
  const base = { head: HEAD, status: 'passed', failedCount: 0, failures: [], merge: 'clean' };
  reads.push(base);
  await watch.look();
  assert.equal(state.wakes.length, 1);
  assert.match(state.wakes[0].text, /: passed\. /);
  reads.push({ ...base, review: comment('IC_1') });
  await watch.look();
  assert.equal(state.wakes.length, 2);
  assert.match(state.wakes[1].text, /: passed, new review feedback\. /);
  assert.doesNotMatch(state.wakes[1].text, /merge conflict/);
  reads.push({ ...base, merge: 'conflicting', review: comment('IC_1') });
  await watch.look();
  assert.equal(state.wakes.length, 3);
  assert.match(state.wakes[2].text, /: passed, a merge conflict\. /);
  assert.doesNotMatch(state.wakes[2].text, /review feedback/);
});

test('a failed feedback notification survives restart and is sent once on an unchanged poll', async t => {
  const readPr = async () => ({ head: HEAD, status: 'passed', failedCount: 0, failures: [], review: comment('IC_1') });
  const { watch, state, write, build, service } = rig(t, { failing: true, observe: (store, options) => watchOnce(store, { ...options, readPr }) });
  toCi(write);
  await watch.look();
  assert.match(watch.warning(), /Retrying/);
  const event = service.pending().find(event => event.feedback);
  assert.equal(service.store.delivery(event.seq).state, 'failed');
  state.failing = false;
  const restarted = build();
  await Promise.all([restarted.look(), watch.look()]);
  await build().look();
  assert.equal(restarted.warning(), undefined);
  assert.equal(state.wakes.length, 1);
  assert.match(state.wakes[0].text, /new review feedback/);
  assert.equal(service.store.delivery(event.seq).attempts, 2);
  assert.ok(service.pending().some(item => item.seq === event.seq));
});

test('a newer PR observation or acknowledgement suppresses a failed notification across restart', async t => {
  const { watch, state, write, build, service } = rig(t, { failing: true, observe: async () => [] });
  toCi(write);
  const observe = status => write('pr-observed', { url: PULL, observation: { head: HEAD, status, failedCount: 0, failures: [] } });
  observe('passed');
  await watch.look();
  state.failing = false;
  const latest = observe('merged');
  await build().look();
  service.ack(latest.seq);
  await build().look();
  assert.equal(state.wakes.length, 1);
  assert.match(state.wakes[0].text, /: merged/);
});

test('editing a comment without a new wake retains the failed feedback notification', async t => {
  const { watch, state, write, service } = rig(t, { failing: true, observe: async () => [] });
  toCi(write);
  const review = comment('IC_1');
  const observe = () => write('pr-observed', { url: PULL, observation: { head: HEAD, status: 'passed', failedCount: 0, failures: [], review } });
  const first = observe();
  await watch.look();
  review.items[0].excerpt = 'Edited request.';
  assert.equal(observe().wake, false);
  state.failing = false;
  await watch.look();
  await watch.look();
  assert.equal(state.wakes.length, 1);
  assert.equal(service.store.delivery(first.seq).attempts, 2);
});

test('a closed story retries failed cleanup without ordinary idle wakes', async t => {
  let attempts = 0;
  const { watch, state, write, story } = rig(t, { notifyDecision: async () => { if (++attempts === 1) throw new Error('offline'); } });
  toCi(write);
  write('merged', { detail: 'Merged.' });
  write('handoff', { detail: 'Retro complete.' });
  assert.equal(story().phase, 'closed');
  const { seq } = write('request-cleanup');
  assert.equal(await watch.decision({ story: 'APP-1', seqs: [seq] }), 'nobody');
  state.ahead = QUIET * 2;
  await watch.check();
  await watch.check();
  assert.equal(attempts, 2);
  assert.equal(watch.warning(), undefined);
  assert.deepEqual(state.wakes, []);
});

test('failed approvals back off across reconnect, surface an owner action and stop after acknowledgement', async t => {
  let attempts = 0;
  const { watch, state, write, service, build } = rig(t, { notifyDecision: async () => { attempts++; throw new Error('offline'); } });
  write('handoff', { detail: 'Context pack.' });
  write('plan', { comparison: false, detail: 'Plan.' });
  const { seq } = write('approve');
  assert.equal(await watch.decision({ story: 'APP-1', seqs: [seq] }), 'nobody');
  const restarted = build();
  await restarted.check(true);
  assert.equal(attempts, 1);
  state.ahead = 1000;
  await restarted.check();
  assert.equal(attempts, 2);
  state.ahead = 1500;
  await restarted.check();
  assert.equal(attempts, 2);
  state.ahead = 3100;
  await restarted.check();
  assert.equal(attempts, 3);
  assert.match(restarted.warning(), /Ask Jarvis in chat/);
  service.ack(seq);
  state.ahead = 10000;
  await restarted.check();
  assert.equal(attempts, 3);
  assert.equal(restarted.warning(), undefined);
});

test('a manual deliver of a decision the chat already accepted sends nothing and says so', async t => {
  let sends = 0;
  const { watch, write } = rig(t, { notifyDecision: async () => { sends++; } });
  write('handoff', { detail: 'Context pack.' });
  write('plan', { comparison: false, detail: 'Plan.' });
  const { seq } = write('approve');
  assert.equal(await watch.decision({ story: 'APP-1', seqs: [seq] }), 'coordinator');
  const again = await watch.decision({ story: 'APP-1', seqs: [seq] });
  assert.equal(again.told, 'nobody');
  assert.equal(again.reason, 'Jarvis already accepted event ' + seq + ' on APP-1, so nothing was sent again. Ask Jarvis in chat to read the pending decision.');
  assert.equal(sends, 1);
});

test('a board decision that was recorded but never attempted is sent once it is overdue, and an unmarked one never is', async t => {
  const sent = [];
  const { watch, write, state, service, build } = rig(t, { notifyDecision: async decision => { sent.push(decision); } });
  write('handoff', { detail: 'Context pack.' });
  const asked = write('question', { question: 'scope', prompt: 'Which?', options: ['A', 'B'], recommended: 0 });
  write('question', { question: 'format', prompt: 'Which format?', options: ['A', 'B'], recommended: 0 });
  write('assign-worker', { session: 'planner' });
  const board = write('answer', { question: 'scope', answer: 0 });
  const chat = write('answer', { question: 'format', answer: 1 });
  watch.queued({ story: 'APP-1', seq: board.seq });
  watch.queued({ story: 'NO-SUCH', seq: chat.seq });
  assert.deepEqual({ ...service.store.delivery(board.seq) }, { attempts: 0, state: 'queued', retryAt: service.store.delivery(board.seq).retryAt });
  assert.equal(service.store.delivery(chat.seq), undefined);
  state.ahead = 4000;
  await build().check(true);
  assert.deepEqual(sent, []);
  assert.equal(watch.warning(), undefined);
  state.ahead = 5100;
  await watch.check();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].seqs, [board.seq]);
  assert.ok(!sent[0].seqs.includes(asked.seq));
  assert.deepEqual(sent[0].types, ['answer']);
  assert.equal(sent[0].session, 'planner');
  assert.deepEqual({ ...service.store.delivery(board.seq) }, { attempts: 1, state: 'sent', retryAt: 0 });
  state.ahead = 600000;
  await build().check(true);
  assert.equal(sent.length, 1);
});

test('a queued decision is sent at once by its own hand, and queueing it again changes nothing', async t => {
  let sends = 0;
  const { watch, write, service } = rig(t, { notifyDecision: async () => { sends++; } });
  write('handoff', { detail: 'Context pack.' });
  write('plan', { comparison: false, detail: 'Plan.' });
  const { seq } = write('approve');
  watch.queued({ story: 'APP-1', seq });
  assert.equal(await watch.decision({ story: 'APP-1', seqs: [seq] }), 'coordinator');
  assert.equal(sends, 1);
  watch.queued({ story: 'APP-1', seq });
  assert.equal(service.store.delivery(seq).state, 'sent');
  assert.equal(service.store.delivery(seq).attempts, 1);
});

test('a decision on a story another harness runs is never queued for the chat', t => {
  const { watch, write, service } = rig(t, { harness: 'Codex', notifyDecision: async () => {} });
  write('handoff', { detail: 'Context pack.' });
  write('plan', { comparison: false, detail: 'Plan.' });
  const { seq } = write('approve');
  watch.queued({ story: 'APP-1', seq });
  assert.equal(service.store.delivery(seq), undefined);
});

test('a slow successful approval send stays exclusive past the retry deadline', async t => {
  const first = Promise.withResolvers();
  let sends = 0;
  const { watch, write, service, state, build } = rig(t, { notifyDecision: async () => {
    if (++sends === 1) await first.promise;
  } });
  write('handoff', { detail: 'Context pack.' });
  write('plan', { comparison: false, detail: 'Plan.' });
  const { seq } = write('approve');
  const message = { story: 'APP-1', seqs: [seq] };
  const sending = watch.decision(message);
  try {
    state.ahead = 65000;
    await watch.check();
    await build().check(true);
    const repeat = await watch.decision(message);
    assert.equal(sends, 1);
    assert.equal(repeat.told, 'nobody');
    assert.match(repeat.reason, /in progress/);
  } finally {
    first.resolve();
    await sending;
  }
  assert.equal(service.store.delivery(seq).attempts, 1);
  assert.equal(service.store.delivery(seq).state, 'sent');
});

test('a slow PR wake is not sent twice by overlapping polls after a minute', async t => {
  const first = Promise.withResolvers();
  const { watch, state, write, service, build } = rig(t, { observe: async () => [] });
  toCi(write);
  const { seq } = write('pr-observed', { url: PULL, observation: { head: HEAD, status: 'passed', failedCount: 0, failures: [] } });
  const slow = createInAppWatch({ service, observe: async () => [], wake: () => first.promise });
  const sending = slow.look();
  await Promise.resolve();
  try {
    assert.equal(service.store.delivery(seq).state, 'sending');
    state.ahead = 65000;
    await Promise.all([watch.look(), build().look()]);
    assert.deepEqual(state.wakes, []);
  } finally {
    first.resolve();
    await sending;
  }
  assert.equal(service.store.delivery(seq).attempts, 1);
});

const CARD = /^Action for you: nobody is working on APP-1 in scout, and the Jarvis chat has been busy for 31 minutes with no idle, so it has not been told\. Start a worker or tell Jarvis what to do, then choose Done\.$/;
const cards = story => story().questions.filter(question => question.id.startsWith('action-jarvis-'));

test('past the bound a busy chat is sent nothing: an unstaffed quiet story gets one Done or Hold card, once, and a notice names it', async t => {
  const { watch, state, story, file } = rig(t, { busy: true, saved: true });
  state.ahead = STALL + QUIET;
  await watch.check();
  await watch.check();
  assert.deepEqual(state.wakes, []);
  assert.equal(cards(story).length, 1);
  assert.match(cards(story)[0].id, /^action-jarvis-\d+$/);
  assert.deepEqual(cards(story)[0].options, ['Done - Jarvis can run again', 'Hold - not now']);
  assert.match(cards(story)[0].prompt, CARD);
  assert.equal(watch.waiting(story()), undefined);
  assert.deepEqual(saved(file), {});
  assert.equal(watch.warning(), 'The Jarvis chat has been busy for 31 minutes with no idle, so it has not been told about APP-1.');
  watch.turnStarted();
  await watch.check();
  assert.equal(cards(story).length, 1);
  assert.equal(watch.warning(), undefined);
  state.ahead += STALL + QUIET;
  await watch.check();
  assert.equal(cards(story).length, 1);
  assert.deepEqual(state.wakes, []);
  assert.match(watch.warning(), /has not been told about APP-1\.$/);
  await watch.idle();
  assert.equal(watch.warning(), undefined);
  assert.equal(cards(story).length, 1);
});

test('the bound is the stall time exactly: one millisecond less still holds without a card', async t => {
  const { service, story, state } = rig(t);
  let clock = Date.parse(story().updatedAt) + QUIET;
  const watch = createInAppWatch({ service, wake: async sent => { state.wakes.push(sent); }, quietMs: QUIET, askMs: ASK, stallMs: STALL, busy: true,
    now: () => clock, log: text => state.logs.push(text) });
  clock += STALL - 1;
  await watch.check();
  assert.deepEqual(state.wakes, []);
  assert.equal(cards(story).length, 0);
  assert.equal(watch.warning(), undefined);
  clock += 1;
  await watch.check();
  assert.deepEqual(state.wakes, []);
  assert.equal(cards(story).length, 1);
});

test('past the bound a story with an open question gets no card, and another story nobody works on does', async t => {
  const { service, watch, state, story, write } = rig(t, { busy: true });
  service.createStory({ story: 'APP-2', title: 'Another', detail: 'A brief', branch: 'story/two', worktree: 'two', harness: 'GitHub Copilot app' });
  write('question', { question: 'q1', prompt: 'Which way?', options: ['Left', 'Right'], recommended: 0 });
  state.ahead = STALL + QUIET;
  await watch.check();
  const other = () => service.snapshot().find(item => item.id === 'APP-2');
  assert.equal(cards(story).length, 0);
  assert.equal(cards(other).length, 1);
  assert.match(cards(other)[0].prompt, /^Action for you: nobody is working on APP-2 in scout, and the Jarvis chat has been busy for 31 minutes/);
  assert.deepEqual(state.wakes, []);
  assert.match(watch.warning(), /has not been told about APP-2.$/);
});

test('past the bound a Hold answer keeps the next idle from waking the story', async t => {
  const { watch, state, service, story, write } = rig(t, { busy: true });
  state.ahead = STALL + QUIET;
  await watch.check();
  assert.equal(cards(story).length, 1);
  const answer = write('answer', { question: cards(story)[0].id, answer: 1 });
  state.ahead = STALL * 3;
  await watch.idle();
  assert.deepEqual(state.wakes, []);
  assert.ok(!service.pending().some(event => event.seq === answer.seq));
  assert.equal(watch.warning(), undefined);
});

test('past the bound a Done answer raises no second card, and the idle at least the quiet time later wakes the story once', async t => {
  const { watch, state, story, write } = rig(t, { busy: true });
  state.ahead = STALL + QUIET;
  await watch.check();
  assert.equal(cards(story).length, 1);
  write('answer', { question: cards(story)[0].id, answer: 0 });
  state.ahead = STALL * 3;
  await watch.check();
  assert.equal(cards(story).length, 1);
  assert.deepEqual(state.wakes, []);
  await watch.idle();
  await watch.idle();
  assert.equal(state.wakes.length, 1);
  assert.match(state.wakes[0].text, /^Story APP-1 is in scout with no worker assigned/);
});

test('past the bound a stalled worker is sent nothing and gets no card, and the idle wakes Jarvis only if it is still quiet', async t => {
  const { watch, state, story, write } = rig(t, { busy: true });
  write('assign-worker', { session: 'worker-session-42' });
  state.ahead = STALL;
  await watch.check();
  await watch.check();
  assert.deepEqual(state.wakes, []);
  assert.equal(story().questions.length, 0);
  assert.match(watch.warning(), /^The Jarvis chat has been busy for 30 minutes with no idle, so it has not been told about APP-1\.$/);
  await watch.idle();
  assert.equal(state.wakes.length, 1);
  assert.match(state.wakes[0].text, /^The scout on story APP-1 has recorded nothing for 30 minutes/);
  assert.equal(watch.warning(), undefined);
});

test('past the bound a worker that recorded something is not woken at the idle', async t => {
  const { watch, state, story, write } = rig(t, { busy: true });
  write('assign-worker', { session: 'worker-session-42' });
  state.ahead = STALL;
  await watch.check();
  write('activity', { detail: 'Still going.', assignment: story().worker.id });
  state.ahead = 1000;
  await watch.idle();
  assert.deepEqual(state.wakes, []);
});

test('one idle sends one wake and the second unstaffed story goes at the next idle', async t => {
  const { service, watch, state } = rig(t, { busy: true });
  service.createStory({ story: 'APP-2', title: 'Another', detail: 'A brief', branch: 'story/two', worktree: 'two', harness: 'GitHub Copilot app' });
  state.ahead = QUIET;
  await watch.check();
  assert.deepEqual(state.wakes, []);
  await watch.idle();
  assert.equal(state.wakes.length, 1);
  await watch.check();
  assert.equal(state.wakes.length, 1);
  await watch.idle();
  assert.deepEqual(state.wakes.map(sent => sent.story).sort(), ['APP-1', 'APP-2']);
  await watch.idle();
  assert.equal(state.wakes.length, 2);
});

test('a Hawkeye wake marks the chat busy, so a story nobody works on waits for the next idle', async t => {
  const { service, watch, state, write } = rig(t, { observe: async () => [] });
  service.createStory({ story: 'APP-2', title: 'Another', detail: 'A brief', branch: 'story/two', worktree: 'two', harness: 'GitHub Copilot app' });
  toCi(write);
  write('pr-observed', { url: PULL, observation: { head: HEAD, status: 'passed', failedCount: 0, failures: [] } });
  state.ahead = QUIET;
  await watch.look();
  assert.deepEqual(state.wakes.map(sent => sent.story), ['APP-1']);
  await watch.check();
  assert.deepEqual(state.wakes.map(sent => sent.story), ['APP-1']);
  await watch.idle();
  assert.deepEqual(state.wakes.map(sent => sent.story), ['APP-1', 'APP-2']);
});

test('an owner-decision forward marks the chat busy, so a story nobody works on waits for the next idle', async t => {
  const sent = [];
  const { service, watch, state, write } = rig(t, { notifyDecision: async decision => { sent.push(decision); } });
  service.createStory({ story: 'APP-2', title: 'Another', detail: 'A brief', branch: 'story/two', worktree: 'two', harness: 'GitHub Copilot app' });
  write('handoff', { detail: 'Context pack.' });
  write('plan', { comparison: false, detail: 'Plan.' });
  const { seq } = write('approve');
  state.ahead = QUIET;
  assert.equal(await watch.decision({ story: 'APP-1', seqs: [seq] }), 'coordinator');
  assert.equal(sent.length, 1);
  await watch.check();
  assert.deepEqual(state.wakes, []);
  await watch.idle();
  assert.equal(state.wakes.length, 1);
});

test('a forward that fails leaves the chat as it was, so the next check still wakes a story nobody works on', async t => {
  const { service, watch, state, write } = rig(t, { notifyDecision: async () => { throw new Error('offline'); } });
  service.createStory({ story: 'APP-2', title: 'Another', detail: 'A brief', branch: 'story/two', worktree: 'two', harness: 'GitHub Copilot app' });
  write('handoff', { detail: 'Context pack.' });
  write('plan', { comparison: false, detail: 'Plan.' });
  const { seq } = write('approve');
  state.ahead = QUIET;
  assert.equal(await watch.decision({ story: 'APP-1', seqs: [seq] }), 'nobody');
  await watch.check();
  assert.deepEqual(state.wakes.map(sent => sent.story), ['APP-2']);
});

test('a wake that fails after a turn started meanwhile leaves the chat busy', async t => {
  const { service, state } = rig(t);
  let attempts = 0;
  const watch = createInAppWatch({ service, wake: async () => { attempts += 1; throw new Error('the chat refused the message'); }, quietMs: QUIET,
    askMs: ASK, stallMs: STALL, busy: false, now: () => Date.now() + state.ahead, log: text => state.logs.push(text) });
  state.ahead = QUIET;
  const sending = watch.check();
  watch.turnStarted();
  await sending;
  assert.equal(attempts, 1);
  await watch.check();
  assert.equal(attempts, 1);
  await watch.idle();
  assert.equal(attempts, 2);
});

test('a poll tick while the chat is busy sends no stuck-story or quiet-worker wake, and leaves the chat busy for the next idle', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-in-app-'));
  const service = createConsoleService({ dbPath: join(directory, 'stories.sqlite') });
  service.createStory({ story: 'APP-1', title: 'A story', detail: 'A brief', branch: 'story/one', worktree: 'one', harness: 'GitHub Copilot app' });
  const wakes = [];
  const watch = createInAppWatch({ service, wake: async sent => { wakes.push(sent); }, watchSeconds: 0, pollMs: 20, quietMs: 0 });
  const stop = watch.start();
  t.after(async () => {
    await stop();
    service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  await new Promise(done => setTimeout(done, 200));
  assert.deepEqual(wakes, []);
  await watch.idle();
  assert.equal(wakes.length, 1);
});

const twoStories = (t, options) => {
  const made = rig(t, options);
  made.service.createStory({ story: 'APP-2', title: 'Another', detail: 'A brief', branch: 'story/two', worktree: 'two', harness: 'GitHub Copilot app' });
  made.other = () => made.service.snapshot().find(item => item.id === 'APP-2');
  return made;
};

const approved = write => {
  write('handoff', { detail: 'Context pack.' });
  write('plan', { comparison: false, detail: 'Plan.' });
  return write('approve');
};

test('a decision forward that fails while the chat is already busy leaves it busy and keeps how long it has been busy', async t => {
  const { watch, state, write, other } = twoStories(t, { busy: true, notifyDecision: async () => { throw new Error('offline'); } });
  const { seq } = approved(write);
  state.ahead = QUIET;
  assert.equal(await watch.decision({ story: 'APP-1', seqs: [seq] }), 'nobody');
  await watch.check();
  assert.deepEqual(state.wakes, []);
  state.ahead = STALL + QUIET;
  await watch.check();
  assert.deepEqual(state.wakes, []);
  assert.equal(cards(other).length, 1);
  assert.match(cards(other)[0].prompt, /has been busy for 31 minutes with no idle/);
});

test('a decision forward that succeeds while the chat is already busy does not restart the bound', async t => {
  const { watch, state, write, other } = twoStories(t, { busy: true, notifyDecision: async () => {} });
  const { seq } = approved(write);
  state.ahead = STALL - 1000;
  assert.equal(await watch.decision({ story: 'APP-1', seqs: [seq] }), 'coordinator');
  state.ahead = STALL + QUIET;
  await watch.check();
  assert.deepEqual(state.wakes, []);
  assert.equal(cards(other).length, 1);
});

test('a forward that fails after the chat went busy and idle again meanwhile leaves the chat idle', async t => {
  let fail;
  const { watch, state, write } = twoStories(t, { busy: true, notifyDecision: () => new Promise((resolve, reject) => { fail = reject; }) });
  const { seq } = approved(write);
  state.ahead = QUIET;
  const forwarding = watch.decision({ story: 'APP-1', seqs: [seq] });
  watch.turnStarted();
  watch.chatIdle();
  fail(new Error('offline'));
  assert.equal(await forwarding, 'nobody');
  await watch.check();
  assert.deepEqual(state.wakes.map(sent => sent.story), ['APP-2']);
});

test('a wake sent to an idle chat starts the clock on how long it has been busy', async t => {
  const { watch, state, other } = twoStories(t);
  state.ahead = QUIET;
  await watch.check();
  assert.deepEqual(state.wakes.map(sent => sent.story), ['APP-1']);
  state.ahead = QUIET + STALL;
  await watch.check();
  assert.equal(cards(other).length, 1);
  assert.match(cards(other)[0].prompt, /has been busy for 30 minutes with no idle/);
  assert.match(watch.warning(), /^The Jarvis chat has been busy for 30 minutes with no idle/);
});

test('a turn that starts on an idle chat starts the clock on how long it has been busy', async t => {
  const { watch, state, story } = rig(t);
  watch.turnStarted();
  state.ahead = STALL + QUIET;
  await watch.check();
  assert.equal(cards(story).length, 1);
  assert.match(cards(story)[0].prompt, /has been busy for 31 minutes with no idle/);
  assert.match(watch.warning(), /busy for 31 minutes/);
});

test('a turn that starts on a busy chat restarts the bound but not how long the chat has been busy', async t => {
  const { watch, state, story } = rig(t, { busy: true });
  state.ahead = STALL / 2;
  watch.turnStarted();
  state.ahead = STALL * 1.5;
  await watch.check();
  assert.equal(cards(story).length, 1);
  assert.match(cards(story)[0].prompt, /has been busy for 45 minutes with no idle/);
  assert.match(watch.warning(), /busy for 45 minutes/);
});

test('the Done or Hold card is named after the newest event on the story', async t => {
  const { service, watch, state, story } = rig(t, { busy: true });
  service.recordEvent({ story: 'APP-1', type: 'handoff', detail: 'Context pack.' });
  const seqs = service.store.history('APP-1').map(event => event.seq);
  assert.ok(seqs.length > 1);
  state.ahead = STALL + QUIET;
  await watch.check();
  assert.equal(cards(story).length, 1);
  assert.equal(cards(story)[0].id, 'action-jarvis-' + Math.max(...seqs));
});

test('a busy chat past the bound gives no notice while no story is waiting to be told', async t => {
  const { watch, state } = rig(t, { busy: true });
  state.ahead = STALL * 2;
  assert.equal(watch.warning(), undefined);
});

test('the notice lists every story the chat has not been told about, separated by commas', async t => {
  const { watch, state } = twoStories(t, { busy: true });
  state.ahead = STALL + QUIET;
  await watch.check();
  assert.equal(watch.warning(), 'The Jarvis chat has been busy for 31 minutes with no idle, so it has not been told about APP-1, APP-2.');
});

test('a quiet worker seen inside the bound is not named once the bound passes', async t => {
  const { service, story, state, write } = rig(t);
  write('assign-worker', { session: 'worker-session-42' });
  let clock = Date.parse(story().updatedAt) + STALL - 1000;
  const watch = createInAppWatch({ service, wake: async sent => { state.wakes.push(sent); }, quietMs: QUIET, askMs: ASK, stallMs: STALL, busy: true,
    now: () => clock, log: text => state.logs.push(text) });
  clock += 1000;
  await watch.check();
  clock += STALL;
  assert.deepEqual(state.wakes, []);
  assert.equal(watch.warning(), undefined);
});

test('a quiet worker with no session recorded is named as having none', async t => {
  const { watch, state, write } = rig(t);
  write('assign-worker', { provisional: true });
  state.ahead = STALL;
  await watch.check();
  assert.equal(state.wakes.length, 1);
  assert.match(state.wakes[0].text, /Check its session \(none recorded\): message it if it is idle/);
});

test('a Hawkeye wake that fails leaves the chat as it was, so the next check still wakes a story nobody works on', async t => {
  const { service, watch, state, write } = rig(t, { observe: async () => [] });
  service.createStory({ story: 'APP-2', title: 'Another', detail: 'A brief', branch: 'story/two', worktree: 'two', harness: 'GitHub Copilot app' });
  toCi(write);
  write('pr-observed', { url: PULL, observation: { head: HEAD, status: 'passed', failedCount: 0, failures: [] } });
  state.failing = true;
  state.ahead = QUIET;
  await watch.look();
  assert.deepEqual(state.wakes, []);
  state.failing = false;
  await watch.check();
  assert.deepEqual(state.wakes.map(sent => sent.story), ['APP-2']);
});

test('start checks once as a reconnect, so an approval that was never attempted is sent at once', async t => {
  const sent = [];
  const { service, state, write } = rig(t);
  approved(write);
  const watch = createInAppWatch({ service, wake: async () => {}, notifyDecision: async decision => { sent.push(decision); }, watchSeconds: 0,
    pollMs: 100000000, quietMs: QUIET, askMs: ASK, stallMs: STALL, log: text => state.logs.push(text) });
  const stop = watch.start();
  for (let tries = 0; !sent.length && tries < 100; tries++) await new Promise(done => setTimeout(done, 20));
  await stop();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].types, ['approve']);
});

const forwards = t => {
  const made = twoStories(t, { notifyDecision: ({ story }) => new Promise((resolve, reject) => { made.open[story] = { resolve, reject }; }) });
  made.open = {};
  made.service.createStory({ story: 'APP-3', title: 'Third', detail: 'A brief', branch: 'story/three', worktree: 'three', harness: 'GitHub Copilot app' });
  const seqs = {};
  for (const id of ['APP-1', 'APP-2']) {
    made.service.recordEvent({ story: id, type: 'handoff', detail: 'Context pack.' });
    made.service.recordEvent({ story: id, type: 'plan', comparison: false, detail: 'Plan.' });
    seqs[id] = made.service.recordEvent({ story: id, type: 'approve' }).seq;
  }
  made.state.ahead = QUIET;
  made.send = id => made.watch.decision({ story: id, seqs: [seqs[id]] });
  return made;
};

for (const order of [['APP-1', 'APP-2'], ['APP-2', 'APP-1']]) {
  test('two forwards in one pass that both fail, ' + order.join(' then ') + ', leave the chat idle so the next check wakes a story nobody works on', async t => {
    const { watch, state, open, send } = forwards(t);
    const first = send('APP-1');
    const second = send('APP-2');
    for (const id of order) open[id].reject(new Error('offline'));
    assert.deepEqual(await Promise.all([first, second]), ['nobody', 'nobody']);
    await watch.check();
    assert.deepEqual(state.wakes.map(sent => sent.story), ['APP-3']);
  });
}

for (const [failer, deliverer, failsFirst] of [['APP-1', 'APP-2', true], ['APP-1', 'APP-2', false], ['APP-2', 'APP-1', true]]) {
  test('a forward that fails while another is delivered, ' + failer + (failsFirst ? ' failing first' : ' failing second') + ', leaves the chat busy so a story nobody works on waits', async t => {
    const { watch, state, open, send } = forwards(t);
    const results = { 'APP-1': send('APP-1'), 'APP-2': send('APP-2') };
    const fail = () => open[failer].reject(new Error('offline'));
    const deliver = () => open[deliverer].resolve();
    if (failsFirst) {
      fail();
      deliver();
    } else {
      deliver();
      fail();
    }
    assert.equal(await results[failer], 'nobody');
    assert.equal(await results[deliverer], 'coordinator');
    await watch.check();
    assert.deepEqual(state.wakes, []);
  });
}

test('a forward that fails while another is still in flight does not reopen the chat until that one fails too', async t => {
  const { watch, state, open, send } = forwards(t);
  const first = send('APP-1');
  const second = send('APP-2');
  open['APP-1'].reject(new Error('offline'));
  await first;
  await watch.check();
  assert.deepEqual(state.wakes, []);
  open['APP-2'].reject(new Error('offline'));
  await second;
  await watch.check();
  assert.deepEqual(state.wakes.map(sent => sent.story), ['APP-3']);
});

test('a send from an earlier stretch that never settles does not stop a later failed send reopening the chat', async t => {
  const { watch, state, open, send } = forwards(t);
  send('APP-1');
  watch.chatIdle();
  const second = send('APP-2');
  open['APP-2'].reject(new Error('offline'));
  assert.equal(await second, 'nobody');
  await watch.check();
  assert.deepEqual(state.wakes.map(sent => sent.story), ['APP-3']);
});

test('a card that cannot be recorded is tried again on the next check of the same busy stretch', async t => {
  const { service, watch, state, story } = rig(t, { busy: true });
  state.ahead = STALL + QUIET;
  const record = service.recordEvent;
  let failures = 1;
  service.recordEvent = event => {
    if (event.type === 'question' && failures-- > 0) throw new Error('database is locked');
    return record(event);
  };
  await watch.check();
  assert.equal(cards(story).length, 0);
  assert.match(state.logs.join(' '), /could not be put to the owner \(database is locked\)/);
  await watch.check();
  assert.equal(cards(story).length, 1);
  await watch.check();
  assert.equal(cards(story).length, 1);
});

function mergedInRetro(r) {
  r.write('handoff', { detail: 'Context pack ready.' });
  const record = writer(r.service.store, 'APP-1');
  toPublished(record);
  record('retro-start', { detail: 'Review lessons.' });
  record('merged', { detail: 'Merged at 1234abc.' });
  for (const event of r.service.pending()) r.service.ack(event.seq);
  return async state => {
    await watchOnce(r.service.store, { readPr: async () => merged([check('Tests', state)], r.story().mergedChecks.mergedAt ?? undefined), warn: () => {} });
    assert.equal(r.story().events[0].type, 'merged-checks');
  };
}

test('a background check result does not restart the quiet time', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const r = rig(t);
  const read = mergedInRetro(r);
  t.mock.timers.tick(QUIET);
  await read('running');
  await r.watch.check();
  assert.equal(r.state.wakes.length, 1);
});

test('the first background result after a message leaves the story waiting on Jarvis', async t => {
  const r = rig(t);
  const read = mergedInRetro(r);
  r.state.ahead = QUIET * 2;
  await r.watch.check();
  assert.equal(r.state.wakes.length, 1);
  await read('running');
  assert.equal(r.watch.waiting(r.story())?.why, 'nobody is working on it');
});

test('quiet time counts from the last update when every listed event is a background result', async t => {
  const r = rig(t);
  const real = r.service.snapshot;
  r.service.snapshot = () => real().map(story => ({ ...story, events: [{ type: 'merged-checks', at: story.updatedAt }] }));
  r.state.ahead = QUIET;
  await r.watch.check();
  assert.equal(r.state.wakes.length, 1);
});

test('the message says background check results alone do not make it stale', async t => {
  const r = rig(t);
  r.state.ahead = QUIET;
  await r.watch.check();
  assert.ok(r.state.wakes[0].text.endsWith(' If the handover shows a later revision, this message is stale: ignore it, unless only merged-checks or checks-seen moved it.'), r.state.wakes[0].text);
});

test('what Jarvis records after a Hold answer does not cancel the Hold', async t => {
  const r = rig(t);
  r.state.ahead = QUIET;
  await r.watch.check();
  r.state.ahead = QUIET + ASK;
  await r.watch.check();
  r.write('answer', { question: r.story().questions[0].id, answer: 1 });
  r.write('activity', { by: 'jarvis', detail: 'Held as asked.' });
  r.state.ahead = STALL * 3;
  await r.watch.idle();
  assert.equal(r.state.wakes.length, 1);
});
