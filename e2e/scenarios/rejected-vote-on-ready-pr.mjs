import { openStore } from '../../mission-console/store.mjs';
import { summarizeAzureReview, watchOnce } from '../../mission-console/watcher.mjs';
import { expect } from '../rig.mjs';

export const title = 'An Azure vote against a ready pull request with no new comment clears readiness and wakes Jarvis once';

const story = 'E2E-VOTE';
const url = 'https://dev.azure.com/example/greetings/_git/greetings/pullrequest/1';
const head = 'a'.repeat(40);
const observation = vote => ({
  head, status: 'passed', failedCount: 0, failures: [],
  review: summarizeAzureReview({ creationDate: '2026-01-01T12:00:00Z', reviewers: [{ vote, uniqueName: 'reviewer' }] }, [], { canonical: url }),
});

export async function run(rig) {
  rig.create(story);
  rig.playbook(story, { jarvis: [{ wake: 1, steps: [
    { record: { type: 'pr-review-start', detail: 'Review the rejection.' } },
    { ack: ['pr-observed', 'pr-review-start'] },
  ] }] });
  const store = openStore(rig.db);
  try {
    const record = (type, input) => rig.record(story, type, input);
    record('plan', { comparison: false, detail: 'Plan.' });
    record('approve');
    record('handoff', { detail: 'Tests ready.' });
    for (const detail of ['Red.', 'Green.', 'Gates.', 'Mutation.']) record('handoff', { detail, command: 'node --test' });
    record('handoff', { detail: 'Review complete.' });
    record('pr-opened', { url });
    record('pr-observed', { url, observation: observation(10) });
    record('pr-ready', { head, detail: 'Checks passed and reviewer approved.' });
    for (const event of store.pendingFor(story)) store.ack(event.seq);
    await rig.step('the vote changes and clears readiness on the same head', async () => {
      const poll = () => watchOnce(store, { readPr: async () => observation(-10) });
      const changes = await poll();
      expect(changes.length === 1 && changes[0].feedback, 'The rejection did not wake Jarvis with feedback.');
      const event = rig.event(story, 'pr-observed', item => item.seq === changes[0].seq);
      expect(event.phase === 'ci' && !rig.snapshot(story).readyHead, 'The story kept its readiness after the rejection.');
      expect((await poll()).length === 0, 'A repeated poll woke Jarvis again.');
    });
    await rig.step('Jarvis starts PR review once', async () => {
      await rig.until('Jarvis to finish the review kickoff', () => rig.event(story, 'jarvis-turn-ended') && !rig.snapshot(story).jarvis?.turn, 60000);
      expect(rig.snapshot(story).phase === 'pr-review' && rig.jarvisWakes(story).length === 1, 'Jarvis did not start review exactly once.');
    });
  } finally {
    store.close();
  }
}
