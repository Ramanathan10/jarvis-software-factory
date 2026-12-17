import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openStore } from '../../mission-console/store.mjs';
import { PR_VIEW_FIELDS, summarizePr, watchOnce } from '../../mission-console/watcher.mjs';
import { gh } from '../gh-stand-in.mjs';
import { expect } from '../rig.mjs';

export const title = 'A required check that fails on the story\'s own PR while Hawkeye is assigned in ci is seen by the watcher; Jarvis releases Hawkeye and returns the story to build with no readiness';

const story = 'E2E-FAILED-CHECK';
const url = 'https://github.com/e2e-owner/greetings/pull/1';
const head = 'a'.repeat(40);
const passing = [{ __typename: 'CheckRun', name: 'Tests', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const failing = [{ __typename: 'CheckRun', name: 'Tests', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/e2e-owner/greetings/actions/runs/1' }];

function seed(rig) {
  const store = openStore(rig.db);
  const record = (type, input = {}) => {
    const { revision } = store.snapshot().find(item => item.id === story);
    return store.record({ story, type, revision, key: story + '-seed-' + revision, ...input });
  };
  try {
    record('plan', { comparison: false, detail: 'E2E plan.' });
    record('approve');
    record('handoff', { detail: 'E2E tests ready.' });
    record('handoff', { detail: 'E2E red.', command: 'node --test' });
    record('handoff', { detail: 'E2E green.', command: 'node --test' });
    record('handoff', { detail: 'E2E gates.', command: 'node --test' });
    record('handoff', { detail: 'E2E mutation.', command: 'node --test' });
    record('handoff', { detail: 'E2E review.' });
    record('pr-opened', { url });
    record('pr-observed', { url, observation: { head, status: 'passed', failedCount: 0, failures: [], merge: 'clean' } });
    for (const event of store.pendingFor(story)) store.ack(event.seq);
  } finally {
    store.close();
  }
}

const readPr = rig => async target => summarizePr(JSON.parse(gh(rig.github, ['pr', 'view', target, '--json', PR_VIEW_FIELDS])));

export async function run(rig) {
  rig.create(story);
  mkdirSync(rig.github, { recursive: true });
  const file = join(rig.github, 'pulls.json');
  const pull = checks => [{
    number: 1, url, title: 'E2E pull request', body: 'Body.', base: 'main', head: 'e2e', headAtOpen: head, draft: false, state: 'OPEN', origin: '', comments: [],
    checks, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
  }];
  writeFileSync(file, JSON.stringify(pull(passing)));
  rig.playbook(story, {
    turns: [
      { role: 'watcher', phase: 'ci', turn: 'first', steps: [
        { record: { type: 'activity', detail: 'E2E watching the checks.' } },
      ] },
    ],
    jarvis: [{ wake: 1, steps: [
      { record: { type: 'release-worker', detail: 'The Tests check fails on the story\'s own PR; Hawkeye is idle and released.' } },
      { record: { type: 'return-to-build', detail: 'Required check Tests failed on the story\'s PR: fix the failing test.' } },
      { ack: ['pr-observed'] },
    ] }],
  });
  await rig.step('a story in ci has a passed PR and Hawkeye assigned between turns', async () => {
    seed(rig);
    const seeded = rig.snapshot(story);
    expect(seeded.phase === 'ci' && seeded.pr === url && seeded.prObservation?.status === 'passed',
      'The story is in ' + seeded.phase + ', not in ci with a passed observation.');
    await rig.start(story, 'You are the scripted Hawkeye for story ' + story + '.');
    await rig.worker(story, 1, 'the checks watch', () => rig.event(story, 'activity', item => /E2E watching/.test(item.detail)));
    await rig.until('the Hawkeye turn to end', () => rig.turnsEnded(story, 1));
    expect(rig.snapshot(story).worker?.role === 'watcher', 'Hawkeye did not keep its assignment between turns.');
  });
  await rig.step('the watcher reads passing checks, then sees the required check fail, and reports the failure', async () => {
    const store = openStore(rig.db);
    try {
      const quiet = await watchOnce(store, { readPr: readPr(rig) });
      expect(quiet.length === 0, 'The watcher reported a change for an unchanged PR: ' + JSON.stringify(quiet.map(change => [change.story, change.status])));
      writeFileSync(file, JSON.stringify(pull(failing)));
      const changes = await watchOnce(store, { readPr: readPr(rig) });
      expect(changes.length === 1 && changes[0].story === story && changes[0].status === 'failed',
        'The watcher did not report the failed check of ' + story + ': ' + JSON.stringify(changes.map(change => [change.story, change.status])));
    } finally {
      store.close();
    }
    const seen = rig.event(story, 'pr-observed', item => item.observation?.status === 'failed');
    expect(seen && seen.phase === 'ci', 'No failed pr-observed event was recorded in ci.');
  });
  await rig.step('a background Jarvis is woken past the assigned worker, releases Hawkeye, and returns the story to build', async () => {
    await rig.until('Jarvis to record the return to build', () => rig.event(story, 'return-to-build'), 60000);
    const returned = rig.event(story, 'return-to-build');
    const released = rig.event(story, 'release-worker', item => item.worker?.role === 'watcher');
    expect(released && released.seq < returned.seq, 'Jarvis did not release Hawkeye before returning the story to build.');
    const now = rig.snapshot(story);
    expect(now.phase === 'building' && !now.readyHead && !now.worker, 'The story is in ' + now.phase + ' with readyHead ' + now.readyHead + ' and worker ' + now.worker?.role + ', not in building with neither.');
    expect(rig.jarvisWakes(story).some(wake => wake.seq < returned.seq), 'Jarvis was not woken before the return to build.');
    expect(!now.prObservation, 'The stale observation survived the return to build: ' + JSON.stringify(now.prObservation));
  });
  await rig.step('after the rebuild and republish, pr-ready on the old head is refused until Hawkeye observes the new head', async () => {
    await rig.until('the Jarvis turn to end', () => rig.event(story, 'jarvis-turn-ended') && !rig.snapshot(story).jarvis?.turn && !rig.snapshot(story).jarvis?.waking);
    const store = openStore(rig.db);
    try {
      const record = (type, input = {}) => {
        const { revision } = store.snapshot().find(item => item.id === story);
        return store.record({ story, type, revision, key: story + '-rebuild-' + revision, ...input });
      };
      record('handoff', { detail: 'E2E failing test fixed.', command: 'node --test' });
      record('handoff', { detail: 'E2E gates.', command: 'node --test' });
      record('handoff', { detail: 'E2E mutation.', command: 'node --test' });
      record('handoff', { detail: 'E2E review.' });
      record('pr-opened', { url });
      expect(rig.snapshot(story).phase === 'ci', 'The story did not return to ci after pr-opened.');
      let refusal = '';
      try {
        record('pr-ready', { head, detail: 'E2E ready.' });
      } catch (error) {
        refusal = error.message;
      }
      expect(/has not observed this pull request yet/.test(refusal), 'pr-ready was not refused for the missing observation: ' + (refusal || 'accepted'));
      expect(rig.snapshot(story).phase === 'ci', 'The refused pr-ready moved the story out of ci.');
    } finally {
      store.close();
    }
  });
}
