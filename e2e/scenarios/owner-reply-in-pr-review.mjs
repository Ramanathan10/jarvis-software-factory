import { openStore } from '../../mission-console/store.mjs';
import { summarizeAzureReview, watchOnce } from '../../mission-console/watcher.mjs';
import { expect } from '../rig.mjs';

export const title = 'An owner reply on the pull request while Hawkeye\'s PR review turn runs wakes Jarvis only after the turn ends, once, and Jarvis releases the worker without recording pr-review-start';

const story = 'E2E-OWNER-REPLY';
const url = 'https://dev.azure.com/example/greetings/_git/greetings/pullrequest/1';
const head = 'a'.repeat(40);
const holds = ms => ({ run: ['node', '-e', 'setTimeout(() => {}, ' + ms + ')'] });
const person = name => ({ uniqueName: name + '@example.com', displayName: name });
const comment = (id, name) => ({ id, content: 'Comment ' + id, author: person(name), publishedDate: '2026-01-01T12:0' + id + ':00Z' });
const observation = comments => ({
  head, status: 'running', failedCount: 0, failures: [],
  review: summarizeAzureReview({ creationDate: '2026-01-01T12:00:00Z', reviewers: [] },
    [{ id: 1, status: 'active', threadContext: { filePath: '/src/greeting.mjs', rightFileStart: { line: 4 } }, comments }], { canonical: url }),
});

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
    record('pr-observed', { url, observation: observation([comment(1, 'reviewer')]) });
    record('pr-review-start', { detail: 'E2E review comment.' });
    record('question', { question: 'pr-1-1', prompt: 'Rename the helper?', options: ['Rename', 'Keep'], recommended: 0 });
    for (const event of store.pendingFor(story)) store.ack(event.seq);
  } finally {
    store.close();
  }
}

export async function run(rig) {
  const heldFor = rig.quietMs * 12;
  rig.create(story);
  rig.playbook(story, {
    next: 'You are Hawkeye for story ' + story + '.',
    turns: [
      { role: 'watcher', phase: 'pr-review', turn: 'first', steps: [
        { record: { type: 'activity', detail: 'E2E Hawkeye waiting on pr-1-1.' } },
        holds(heldFor),
      ] },
    ],
    jarvis: [{ wake: 1, steps: [
      { record: { type: 'release-worker', detail: 'E2E releasing the PR review worker after the owner reply.' } },
      { ack: ['pr-observed', 'release-worker', 'activity'] },
    ] }],
  });
  await rig.step('a story in pr-review has Hawkeye\'s question open and Hawkeye\'s turn running', async () => {
    seed(rig);
    await rig.start(story, 'You are Hawkeye for story ' + story + '.');
    await rig.until('Hawkeye to record its activity', () => rig.event(story, 'activity', item => /E2E Hawkeye waiting/.test(item.detail)));
    const state = rig.snapshot(story);
    expect(state.phase === 'pr-review' && state.worker?.turn, 'The story is in ' + state.phase + ' without a running PR review turn.');
  });
  const store = openStore(rig.db);
  let reply;
  try {
    await rig.step('the owner replies in the thread while the turn runs, and the watcher records one wake', async () => {
      const poll = () => watchOnce(store, { readPr: async () => observation([comment(1, 'reviewer'), comment(2, 'owner')]) });
      const changes = await poll();
      expect(changes.length === 1 && changes[0].feedback, 'The owner reply did not produce one feedback wake: ' + JSON.stringify(changes.map(item => ({ seq: item.seq, feedback: item.feedback }))));
      reply = changes[0];
      expect(rig.snapshot(story).worker?.turn, 'The turn ended before the reply was read, so this run cannot show the hold.');
      expect((await poll()).length === 0, 'A repeated poll woke Jarvis again.');
    });
  } finally {
    store.close();
  }
  await rig.step('Jarvis is not woken while the turn runs', async () => {
    await new Promise(resolve => setTimeout(resolve, rig.quietMs * 4));
    expect(rig.snapshot(story).worker?.turn, 'The turn ended before the quiet check.');
    expect(rig.jarvisWakes(story).length === 0, 'Jarvis was woken while the PR review turn ran: ' + JSON.stringify(rig.jarvisWakes(story)));
  });
  await rig.step('once the turn ends Jarvis is woken once for the reply, releases the worker and acknowledges the reply', async () => {
    await rig.until('the scripted Jarvis to release the worker', () => rig.event(story, 'release-worker', item => item.seq > reply.seq), 60000);
    await rig.until('the reply to be acknowledged', () => rig.acknowledged(story, reply.seq), 60000);
    const wakes = rig.jarvisWakes(story);
    expect(wakes.length === 1 && Number(/news up to event (\d+)/.exec(wakes[0].detail)?.[1]) >= reply.seq,
      'Jarvis was woken ' + wakes.length + ' times, or not for the reply: ' + JSON.stringify(wakes));
    expect(!rig.event(story, 'pr-review-start', item => item.seq > reply.seq), 'pr-review-start was recorded during the review wake.');
    expect(rig.snapshot(story).phase === 'pr-review' && !rig.snapshot(story).worker, 'The story is ' + rig.snapshot(story).phase + ' with worker ' + JSON.stringify(rig.snapshot(story).worker) + '.');
  });
}
