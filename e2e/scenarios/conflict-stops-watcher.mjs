import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openStore } from '../../mission-console/store.mjs';
import { readGitHubPr, watchOnce } from '../../mission-console/watcher.mjs';
import { gh } from '../gh-stand-in.mjs';
import { expect } from '../rig.mjs';

export const title = 'A Rebase and merge conflict leaves a hanging CI watcher running; a merge conflict stops it and the implementer starts without waiting for the watched run';

const story = 'E2E-STOP';
const url = 'https://github.com/e2e-owner/greetings/pull/1';
const head = 'a'.repeat(40);
const checks = [{ __typename: 'CheckRun', name: 'Tests', status: 'IN_PROGRESS', conclusion: '' }];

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
    for (const detail of ['E2E red.', 'E2E green.', 'E2E gates.', 'E2E mutation.']) record('handoff', { detail, command: 'node --test' });
    record('handoff', { detail: 'E2E review.' });
    record('pr-opened', { url });
    record('pr-observed', { url, observation: { head, status: 'running', failedCount: 0, failures: [], merge: 'clean' } });
    for (const event of store.pendingFor(story)) store.ack(event.seq);
  } finally {
    store.close();
  }
}

const readPr = rig => target => readGitHubPr(target, undefined, [], { run: async (file, args) => ({ stdout: gh(rig.github, args) }) });

export async function run(rig) {
  rig.create(story);
  mkdirSync(rig.github, { recursive: true });
  const file = join(rig.github, 'pulls.json');
  writeFileSync(file, JSON.stringify([{
    number: 1, url, title: 'E2E pull request', body: 'Body.', base: 'main', head: 'e2e', headAtOpen: head, draft: false, state: 'OPEN', origin: '', comments: [],
    checks, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
  }]));
  const change = async changes => {
    const pulls = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify(pulls.map(pull => ({ ...pull, ...changes }))));
    const store = openStore(rig.db);
    try {
      return await watchOnce(store, { readPr: readPr(rig) });
    } finally {
      store.close();
    }
  };
  rig.playbook(story, {
    next: 'You are the scripted implementer for story ' + story + '.',
    turns: [
      { role: 'watcher', phase: 'ci', turn: 'first', steps: [
        { record: { type: 'activity', detail: 'E2E watching the run.' } },
        { wait: rig.turnMs },
      ] },
      { role: 'implementer', phase: 'building', turn: 'first', steps: [
        { record: { type: 'activity', detail: 'E2E implementer merging main.' } },
      ] },
    ],
    jarvis: [{ wake: 1, steps: [
      { record: { type: 'return-to-build', detail: 'Merge conflict with main: merge origin/main and resolve the conflict.' } },
      { ack: ['pr-observed'] },
    ] }],
  });
  let watcher;
  await rig.step('a CI watcher hangs on a running check', async () => {
    seed(rig);
    await rig.start(story, 'You are the scripted Hawkeye for story ' + story + '.');
    await rig.worker(story, 1, 'the run watch', () => rig.event(story, 'activity', item => /E2E watching/.test(item.detail)));
    watcher = rig.snapshot(story).worker;
  });
  await rig.step('a Rebase and merge conflict does not stop it', async () => {
    await change({ canBeRebased: false });
    const seen = rig.event(story, 'pr-observed', item => item.observation?.rebase === 'conflicting');
    expect(seen && !seen.conflict, 'The rebase conflict was not observed apart from a merge conflict.');
    await new Promise(resolve => setTimeout(resolve, rig.quietMs * 2));
    expect(rig.snapshot(story).worker?.id === watcher.id && rig.snapshot(story).worker.turn, 'The watcher was stopped for a Rebase and merge conflict.');
  });
  await rig.step('a merge conflict stops it, returns the story to build, and the implementer starts', async () => {
    await change({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' });
    await rig.until('the implementer to start', () => rig.event(story, 'activity', item => /E2E implementer/.test(item.detail)), 45000);
    const released = rig.event(story, 'release-worker', item => item.worker?.id === watcher.id);
    const ended = rig.event(story, 'turn-ended', item => item.worker?.id === watcher.id);
    const built = rig.event(story, 'assign-worker', item => item.worker?.id !== watcher.id);
    expect(released?.by === 'jarvis', 'The watcher was not released by the Command Center.');
    expect(ended && built && ended.seq < built.seq, 'The implementer started before the watcher process ended.');
    expect(built.worker.session !== watcher.session, 'The implementer shares the watcher session.');
    expect(rig.snapshot(story).phase === 'building', 'The story is in ' + rig.snapshot(story).phase + '.');
    await rig.until('the turns to settle', () => !rig.snapshot(story).worker?.turn && !rig.snapshot(story).jarvis?.turn);
  });
}
