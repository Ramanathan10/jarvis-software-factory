import { openStore } from '../../mission-console/store.mjs';
import { readAzurePr, watchOnce } from '../../mission-console/watcher.mjs';
import { expect } from '../rig.mjs';

export const title = 'An Azure DevOps story with a required pipeline and no Build or Status policy wakes Jarvis on its first no-checks observation, and the CI worker Jarvis starts records the run and moves the story to merge';

const story = 'E2E-AZURE-WAKE';
const url = 'https://dev.azure.com/e2e-org/E2E/_git/greetings/pullrequest/1';
const head = 'a'.repeat(40);
const older = 'b'.repeat(40);
const runUrl = 'https://dev.azure.com/e2e-org/E2E/_build/results?buildId=';
const projectId = '0a1b2c3d-1111-2222-3333-444455556666';
const repositoryId = 'aabbccdd-7777-8888-9999-000011112222';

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
    record('pr-opened', { url, requiredPipelines: ['Release'] });
    for (const event of store.pendingFor(story)) store.ack(event.seq);
  } finally {
    store.close();
  }
}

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

const runOf = (id, onHead) => ({ name: 'Release', id, head: onHead, result: 'passed', url: runUrl + id });

export async function run(rig) {
  rig.create(story);
  rig.playbook(story, {
    turns: [
      { role: 'watcher', phase: 'ci', turn: 'first', steps: [
        { record: { type: 'activity', detail: 'E2E Release passed on an earlier head.', run: runOf('76', older) } },
        { refused: { type: 'pr-ready', head, detail: 'E2E ready.' }, match: 'No run of Release on the observed head\.' },
        { record: { type: 'activity', detail: 'E2E Release passed on the observed head.', run: runOf('77', head) } },
        { record: { type: 'release-worker', detail: 'E2E Release passed on the observed head; the CI worker is idle.' } },
        { record: { type: 'pr-ready', head, detail: 'E2E ready.' } },
      ] },
    ],
  });
  await rig.step('a story in ci has an Azure DevOps PR whose profile requires Release, no worker, and nothing pending', () => {
    seed(rig);
    const seeded = rig.snapshot(story);
    expect(seeded.phase === 'ci' && seeded.pr === url && seeded.requiredPipelines?.join() === 'Release' && !seeded.worker,
      'The story is in ' + seeded.phase + ' with required pipelines ' + JSON.stringify(seeded.requiredPipelines) + ' and worker ' + seeded.worker?.role + ', not in ci with Release required and no worker.');
    expect(!seeded.prObservation, 'The story already has an observation: ' + JSON.stringify(seeded.prObservation));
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
  await rig.step('Jarvis is woken by that observation, not before it', async () => {
    const seen = rig.event(story, 'pr-observed', item => item.observation?.status === 'no-checks');
    expect(seen, 'No no-checks pr-observed event was recorded.');
    await rig.until('Jarvis to be woken after the no-checks observation', () => rig.jarvisWakes(story).some(wake => wake.seq > seen.seq), rig.turnMs);
    expect(!rig.jarvisWakes(story).some(wake => wake.seq < seen.seq), 'Jarvis was woken before the observation, so the observation is not what woke it.');
  });
  await rig.step('the CI worker Jarvis starts records the runs and moves the story to merge on the observed head', async () => {
    await rig.until('the story to reach merge', () => rig.snapshot(story).phase === 'merge', rig.turnMs);
    await rig.until('the CI worker turn to end', () => rig.turnsEnded(story, 1), rig.turnMs);
    const now = rig.snapshot(story);
    expect(now.phase === 'merge' && now.readyHead === head, 'The story is in ' + now.phase + ' with readyHead ' + now.readyHead + ', not in merge on ' + head + '.');
    const runs = (now.pipelineRuns ?? []).map(item => item.id + ':' + item.head.slice(0, 1)).join();
    expect(runs === '76:b,77:a', 'The recorded runs are ' + runs + ', not the earlier-head and observed-head Release runs.');
    const worker = rig.event(story, 'assign-worker');
    expect(worker?.worker?.role === 'watcher', 'Jarvis did not start a CI worker: ' + JSON.stringify(worker?.worker));
  });
}
