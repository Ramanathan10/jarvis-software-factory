import { openStore } from '../../mission-console/store.mjs';
import { readAzurePr, watchOnce } from '../../mission-console/watcher.mjs';
import { expect } from '../rig.mjs';

export const title = 'An Azure DevOps PR with no Build or Status policy and a required pipeline is refused as ready until a passed run of that pipeline on the observed head is recorded';

const story = 'E2E-AZURE-REQUIRED';
const url = 'https://dev.azure.com/e2e-org/E2E/_git/greetings/pullrequest/1';
const head = 'a'.repeat(40);
const projectId = '0a1b2c3d-1111-2222-3333-444455556666';
const repositoryId = 'aabbccdd-7777-8888-9999-000011112222';

const readPr = (target, signal, posted) => readAzurePr(target, signal, posted, {
  run: async (_command, args) => {
    if (args.includes('show')) {
      return { stdout: JSON.stringify({
        pullRequestId: 1, status: 'active', mergeStatus: 'succeeded', creationDate: new Date(0).toISOString(), lastMergeSourceCommit: { commitId: head }, reviewers: [],
        repository: { id: repositoryId, name: 'greetings', webUrl: 'https://dev.azure.com/e2e-org/E2E/_git/greetings', project: { id: projectId, name: 'E2E' } },
      }) };
    }
    if (args.includes('policy')) return { stdout: JSON.stringify([]) };
    return { stdout: JSON.stringify({ value: [] }) };
  },
});

const refusal = work => {
  try {
    work();
  } catch (error) {
    return error.message;
  }
  return null;
};

export async function run(rig) {
  rig.create(story);
  rig.playbook(story, {
    turns: [
      { role: 'watcher', phase: 'ci', turn: 'first', steps: [
        { record: { type: 'activity', detail: 'E2E watching the checks.' } },
      ] },
    ],
  });
  await rig.step('a story in ci has an Azure DevOps PR whose profile requires the Release pipeline', async () => {
    rig.record(story, 'plan', { comparison: false, detail: 'E2E plan.' });
    rig.record(story, 'approve');
    rig.record(story, 'handoff', { detail: 'E2E tests ready.' });
    rig.record(story, 'handoff', { detail: 'E2E red.', command: 'node --test' });
    rig.record(story, 'handoff', { detail: 'E2E green.', command: 'node --test' });
    rig.record(story, 'handoff', { detail: 'E2E gates.', command: 'node --test' });
    rig.record(story, 'handoff', { detail: 'E2E mutation.', command: 'node --test' });
    rig.record(story, 'handoff', { detail: 'E2E review.' });
    rig.record(story, 'pr-opened', { url, requiredPipelines: ['Release'] });
    const seeded = rig.snapshot(story);
    expect(seeded.phase === 'ci' && seeded.pr === url && seeded.requiredPipelines?.join() === 'Release',
      'The story is in ' + seeded.phase + ' with required pipelines ' + JSON.stringify(seeded.requiredPipelines) + ', not in ci with Release required.');
    await rig.start(story, 'You are the scripted Hawkeye for story ' + story + '.');
    await rig.worker(story, 1, 'the checks watch', () => rig.event(story, 'activity', item => /E2E watching/.test(item.detail)));
    await rig.until('the Hawkeye turn to end', () => rig.turnsEnded(story, 1));
  });
  await rig.step('the watcher reads the PR through the Azure reader, which has no Build or Status policy, and records no-checks', async () => {
    const store = openStore(rig.db);
    try {
      await watchOnce(store, { readPr });
    } finally {
      store.close();
    }
    const observed = rig.snapshot(story).prObservation;
    expect(observed?.status === 'no-checks' && observed.head === head, 'The observation is ' + JSON.stringify(observed) + ', not no-checks on ' + head + '.');
  });
  await rig.step('pr-ready is refused for the missing Release run, and accepted once a passed run on that head is recorded', async () => {
    rig.record(story, 'release-worker', { assignment: rig.snapshot(story).worker.id, detail: 'E2E Hawkeye released.' });
    const said = refusal(() => rig.record(story, 'pr-ready', { head, detail: 'E2E ready.' }));
    expect(said === 'No run of Release on the observed head.', 'pr-ready was not refused for the missing run: ' + said);
    expect(rig.snapshot(story).phase === 'ci', 'The story left ci without a Release run.');
    rig.record(story, 'activity', { detail: 'E2E Release run passed.', run: { name: 'Release', id: '77', head, result: 'passed', url: 'https://dev.azure.com/e2e-org/E2E/_build/results?buildId=77' } });
    rig.record(story, 'pr-ready', { head, detail: 'E2E ready.' });
    const now = rig.snapshot(story);
    expect(now.phase === 'merge' && now.readyHead === head, 'The story is in ' + now.phase + ' with readyHead ' + now.readyHead + ', not in merge on ' + head + '.');
  });
}
