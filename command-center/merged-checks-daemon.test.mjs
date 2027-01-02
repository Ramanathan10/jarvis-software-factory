import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HEAD, PR, check, closeMerged, merged, toPublished, writer } from '../e2e/merged-checks.mjs';
import { createScoutService } from '../e2e/scout-story.mjs';
import { watchOnce } from '../mission-console/watcher.mjs';
import { createCoordinator } from './coordinator.mjs';
import { createInAppWatch } from './in-app.mjs';
import { createSupervisor } from './supervisor.mjs';

const ID = 'CHECKS-1';
const QUIET = 60000;
const HOLD = ['Done - Jarvis can run again', 'Hold - not now'];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function fixture(t, { harness = 'Codex' } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'merged-daemon-'));
  const service = createScoutService({ dbPath: join(directory, 'stories.sqlite') });
  t.after(() => {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  service.createStory({ story: ID, title: 'Story', detail: 'Brief.', branch: 'story/checks', worktree: directory, harness });
  service.recordEvent({ story: ID, type: 'handoff', detail: 'Context pack ready.' });
  const record = (type, input) => writer(service.store, ID)(type, input);
  toPublished(record);
  record('retro-start', { detail: 'Review lessons.' });
  record('merged', { detail: 'Merged at 1234abc.' });
  for (const event of service.pending()) service.ack(event.seq);
  const story = () => service.snapshot().find(item => item.id === ID);
  const read = async (...states) => {
    await watchOnce(service.store, {
      readPr: async () => merged(states.map((state, n) => check('check ' + n, state, state === 'running' ? undefined : new Date().toISOString())), story().mergedChecks?.mergedAt),
      warn: text => assert.fail(text),
    });
    assert.deepEqual(story().mergedChecks?.checks.map(item => item.state), states, 'the background read was not recorded');
  };
  const hold = () => {
    record('question', { question: 'action-jarvis-1', by: 'jarvis', prompt: 'Action for you.', options: HOLD, recommended: 0 });
    return record('answer', { question: 'action-jarvis-1', answer: 1 });
  };
  return { directory, service, record, story, read, hold };
}

test('background check results do not cancel the owner\'s Hold on a command-line story', async t => {
  const f = fixture(t);
  f.hold();
  await f.read('running');
  await f.read('failed');
  f.record('checks-seen');
  const woken = [];
  const coordinator = createCoordinator({
    service: f.service, adapters: new Map(), kickoff: () => 'kickoff', quietMs: 0, log: () => {},
    launch: async input => { woken.push(input); },
  });
  await pause(20);
  coordinator.check();
  await pause(50);
  assert.deepEqual(woken, []);
  assert.deepEqual(f.story().questions.filter(question => !question.answer), []);
});

test('merged-checks and checks-seen are never pending', async t => {
  const f = fixture(t);
  const before = f.service.pending().length;
  await f.read('running');
  await f.read('failed');
  f.record('checks-seen');
  const added = f.service.pending().slice(before).filter(event => ['merged-checks', 'checks-seen'].includes(event.type));
  assert.deepEqual(added, []);
});

function inAppWatch(f, state) {
  return createInAppWatch({
    service: f.service, quietMs: QUIET, askMs: 5 * QUIET, stallMs: 30 * QUIET, busy: false, log: () => {},
    now: () => Date.now() + state.ahead, wake: async sent => { state.wakes.push(sent); },
  });
}

test('background check results do not cancel the owner\'s Hold on an in-app story', async t => {
  const f = fixture(t, { harness: 'GitHub Copilot app' });
  f.hold();
  await f.read('running');
  await f.read('passed');
  const state = { ahead: 40 * QUIET, wakes: [] };
  await inAppWatch(f, state).check();
  assert.deepEqual(state.wakes, []);
});

test('background check results do not make the in-app watch send its message again', async t => {
  const f = fixture(t, { harness: 'GitHub Copilot app' });
  await f.read('running');
  const state = { ahead: 2 * QUIET, wakes: [] };
  const watch = inAppWatch(f, state);
  await watch.check();
  assert.equal(state.wakes.length, 1);
  await f.read('failed');
  state.ahead = 4 * QUIET;
  await watch.check();
  assert.equal(state.wakes.length, 1);
  assert.ok(watch.waiting(f.story()), 'the story no longer shows as waiting on Jarvis');
});

test('background check results are not something the worker recorded during its turn', async t => {
  const f = fixture(t);
  f.record('assign-worker', { session: 'retro-1' });
  const seen = [];
  const supervisor = createSupervisor({ service: f.service, verdict: input => { seen.push(input); return { outcome: 'ended', wake: false }; }, log: () => {} });
  let end;
  const ended = new Promise(resolve => { end = resolve; });
  supervisor.track({ story: ID, pid: 4242, log: join(f.directory, 'turn.log'), ended });
  await f.read('running');
  await f.read('failed');
  end(0);
  await ended;
  await null;
  assert.equal(seen.length, 1);
  assert.equal(seen[0].recorded, 0);
});

test('the console accepts the owner\'s Seen on a closed story, and wakes nobody', async t => {
  const f = fixture(t);
  await f.read('running');
  f.record('handoff', { detail: 'Lessons recorded.' });
  await f.read('failed');
  assert.equal(f.story().phase, 'closed');
  const server = await f.service.startServer(0);
  const pending = f.service.pending().length;
  try {
    const response = await fetch(server.url + 'api/decision', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: server.url.slice(0, -1) },
      body: JSON.stringify({ story: ID, type: 'checks-seen', key: 'seen-1', revision: f.story().revision }),
    });
    assert.equal(response.status, 200, await response.text());
  } finally {
    await server.close();
  }
  assert.equal(f.service.pending().length, pending);
  assert.equal(f.story().phase, 'closed');
});

test('the check list on the pull request follows the results read after the merge', async t => {
  const f = fixture(t);
  for (const [result, state] of [['running', 'running'], ['failed', 'failed']]) {
    await watchOnce(f.service.store, {
      readPr: async () => ({
        ...merged([check('Tests', state, state === 'running' ? undefined : new Date().toISOString())], f.story().mergedChecks?.mergedAt),
        checks: [{ name: 'test', result }], moreChecks: 2,
      }),
      warn: text => assert.fail(text),
    });
    assert.deepEqual(f.story().prObservation.checks, [{ name: 'test', result }]);
    assert.equal(f.story().prObservation.moreChecks, 2);
    assert.deepEqual(f.story().mergedChecks.checks.map(item => item.state), [state]);
  }
});
