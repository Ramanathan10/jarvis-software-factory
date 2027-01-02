import { openStore } from '../../mission-console/store.mjs';
import { summarizeReview, watchOnce } from '../../mission-console/watcher.mjs';
import { expect } from '../rig.mjs';

export const title = 'A sent-back thread the fix made outdated refuses pr-ready until Hawkeye sees the reply, and then pr-ready is accepted';

const story = 'E2E-OWED-REPLY';
const url = 'https://github.com/e2e-owner/greetings/pull/1';
const head = 'a'.repeat(40);
const at = minutes => new Date(Date.UTC(2026, 0, 1, 12, minutes)).toISOString();
const comment = (id, login, minutes, viewerDidAuthor) => ({ id, body: 'Comment ' + id, createdAt: at(minutes), url: url + '#' + id, viewerDidAuthor, author: { __typename: 'User', login } });
const page = nodes => ({ pageInfo: { hasNextPage: false }, nodes });
const observation = (comments, outdated, owed, posted) => ({
  head, status: 'passed', failedCount: 0, failures: [],
  review: summarizeReview({ createdAt: at(0), latestOpinionatedReviews: page([]), reviews: page([]), comments: page([]),
    reviewThreads: page([{ id: 'PRRT_e2e', isResolved: false, isOutdated: outdated, path: 'src/greeting.mjs', line: outdated ? null : 4, comments: { nodes: comments } }]) },
  { head, owed, posted }),
});
const asked = comment('PRRC_1', 'reviewer', 1, false);
const replied = comment('PRRC_2', 'owner', 30, true);

export async function run(rig) {
  rig.create(story);
  rig.playbook(story, { jarvis: [{ wake: 1, steps: [
    { record: { type: 'pr-review-start', detail: 'One thread.' } },
    { ack: ['pr-observed', 'pr-review-start'] },
  ] }] });
  const store = openStore(rig.db);
  const settle = () => { for (const event of store.pendingFor(story)) store.ack(event.seq); };
  const record = (type, input) => {
    rig.record(story, type, input);
    settle();
  };
  const poll = async (comments, outdated, posted = []) => {
    await watchOnce(store, { readPr: async (_url, _signal, _posted, options) => observation(comments, outdated, options?.owed, posted) });
    settle();
  };
  const rebuild = () => {
    for (const detail of ['Green.', 'Gates.', 'Mutation.']) record('handoff', { detail, command: 'node --test' });
    record('handoff', { detail: 'Review complete.' });
    record('pr-opened', { url });
  };
  try {
    await rig.step('a thread is sent back for a fix and the fix is published, leaving the thread outdated', async () => {
      record('plan', { comparison: false, detail: 'Plan.' });
      record('approve');
      record('handoff', { detail: 'Tests ready.' });
      record('handoff', { detail: 'Red.', command: 'node --test' });
      rebuild();
      await watchOnce(store, { readPr: async () => observation([asked], false, [], []) });
      await rig.until('Jarvis to start PR review', () => rig.event(story, 'jarvis-turn-ended') && !rig.snapshot(story).jarvis?.turn, 60000);
      settle();
      record('return-to-build', { detail: 'Rename the greeting.', threads: [{ author: 'reviewer', path: 'src/greeting.mjs', line: 4, comment: 'Comment PRRC_1', outcome: 'to-build', thread: 'PRRT_e2e' }] });
      rebuild();
      await poll([asked], true);
    });
    await rig.step('pr-ready is refused, naming the thread', () => {
      let refusal = '';
      try {
        record('pr-ready', { head, detail: 'Checks passed.' });
      } catch (error) {
        refusal = error.message;
      }
      expect(['src/greeting.mjs:4', 'reviewer', 'PRRT_e2e'].every(part => refusal.includes(part)), 'pr-ready was not refused naming the thread: ' + JSON.stringify(refusal));
    });
    await rig.step('once Hawkeye sees the posted reply, pr-ready is accepted', async () => {
      await poll([asked, replied], true, ['PRRC_2']);
      record('pr-ready', { head, detail: 'Checks passed; the thread has its reply.' });
      expect(rig.snapshot(story).phase === 'merge', 'The story is in ' + rig.snapshot(story).phase + '.');
    });
  } finally {
    store.close();
  }
}
