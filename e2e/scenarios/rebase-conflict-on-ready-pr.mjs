import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openStore } from '../../mission-console/store.mjs';
import { readGitHubPr, watchOnce } from '../../mission-console/watcher.mjs';
import { gh } from '../gh-stand-in.mjs';
import { expect } from '../rig.mjs';

export const title = 'A pull request that Rebase and merge would conflict on is labelled without waking anyone, and wakes Jarvis as a merge conflict where Rebase and merge is the only method';

const story = 'E2E-REBASE';
const url = 'https://github.com/e2e-owner/greetings/pull/1';
const head = 'a'.repeat(40);
const checks = [{ __typename: 'CheckRun', name: 'Tests', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const label = 'Rebase and merge would conflict: use Squash and merge';

function withStore(rig, body) {
  const store = openStore(rig.db);
  const record = (type, input = {}) => {
    const { revision } = store.snapshot().find(item => item.id === story);
    return store.record({ story, type, revision, key: story + '-' + type + '-' + revision, by: 'jarvis', ...input });
  };
  return Promise.resolve(body(store, record)).finally(() => store.close());
}

const seed = rig => withStore(rig, (store, record) => {
  record('plan', { comparison: false, detail: 'E2E plan.' });
  record('approve');
  record('handoff', { detail: 'E2E tests ready.' });
  for (const detail of ['E2E red.', 'E2E green.', 'E2E gates.', 'E2E mutation.']) record('handoff', { detail, command: 'node --test' });
  record('handoff', { detail: 'E2E review.' });
  record('pr-opened', { url });
  record('pr-observed', { url, observation: { head, status: 'passed', failedCount: 0, failures: [], merge: 'clean' } });
  for (const event of store.pendingFor(story)) store.ack(event.seq);
});

export async function run(rig) {
  rig.create(story);
  mkdirSync(rig.github, { recursive: true });
  const pull = extra => writeFileSync(join(rig.github, 'pulls.json'), JSON.stringify([{
    number: 1, url, title: 'E2E pull request', body: 'Body.', base: 'main', head: 'e2e', headAtOpen: head, draft: false, state: 'OPEN', origin: '', comments: [],
    checks, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', ...extra,
  }]));
  const readPr = target => readGitHubPr(target, undefined, [], { run: async (file, args) => ({ stdout: gh(rig.github, args) }) });
  const sweep = () => withStore(rig, async store => {
    const warnings = [];
    await watchOnce(store, { readPr, warn: said => warnings.push(said) });
    expect(warnings.length === 0, 'The watcher could not read the PR through the stand-in: ' + warnings.join(' '));
  });
  const observed = () => rig.snapshot(story).prObservation;
  const labelled = () => rig.history(story).filter(item => item.type === 'pr-observed' && item.detail.includes(label));
  rig.playbook(story, { jarvis: [{ wake: 1, steps: [{ ack: ['pr-observed'] }] }] });

  await rig.step('a clean PR that cannot be rebased is labelled with the safe method and wakes nobody', async () => {
    await seed(rig);
    pull({ canBeRebased: false });
    await sweep();
    expect(labelled().length === 1, 'The pr-observed detail does not say "' + label + '": ' + rig.event(story, 'pr-observed')?.detail);
    expect(observed().merge === 'clean' && observed().rebase === 'conflicting' && observed().safe === 'squash', 'Stored: ' + JSON.stringify(observed()));
    expect(!rig.history(story).some(item => item.type === 'pr-observed' && item.conflict), 'The rebase label woke Jarvis: ' + JSON.stringify(observed()));
  });

  await rig.step('the same head turning rebaseable clears the label, and pr-ready is accepted with the label back', async () => {
    pull({ canBeRebased: true });
    await sweep();
    expect(observed().rebase === 'clean' && observed().safe === undefined, 'The label was not cleared: ' + JSON.stringify(observed()));
    pull({ canBeRebased: false });
    await sweep();
    expect(observed().rebase === 'conflicting', 'The label did not come back: ' + JSON.stringify(observed()));
    await withStore(rig, (store, record) => record('pr-ready', { head, detail: 'E2E ready.' }));
    expect(rig.snapshot(story).phase === 'merge', 'pr-ready did not move the story to merge.');
    expect(rig.jarvisWakes(story).length === 0, 'Jarvis was woken before any merge conflict.');
  });

  await rig.step('where Rebase and merge is the only method, the same PR wakes Jarvis with a merge conflict', async () => {
    pull({ canBeRebased: false, squashMergeAllowed: false });
    await sweep();
    expect(observed().merge === 'conflicting', 'The watcher did not report a conflict: ' + JSON.stringify(observed()));
    expect(rig.event(story, 'pr-observed', item => item.conflict === true), 'No pr-observed event carries conflict: true.');
    expect(observed().rebase === undefined, 'The label survived beside the conflict: ' + JSON.stringify(observed()));
    await rig.until('Jarvis to be woken and end its turn', () => rig.event(story, 'jarvis-turn-ended') && !rig.snapshot(story).jarvis?.turn, 60000);
  });
}
