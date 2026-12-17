import { openStore } from '../../mission-console/store.mjs';
import { expect } from '../rig.mjs';

export const title = 'A pull request merges while Hawkeye\'s question is open in pr-review; the question is withdrawn, the scripted Jarvis staffs the held retro, and the retro closes with no open question';

const story = 'E2E-WITHDRAW';
const url = 'https://github.com/e2e-owner/greetings/pull/1';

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
    record('pr-review-start', { detail: 'E2E review comment.' });
    record('question', { question: 'pr-1-1', prompt: 'Rename the helper?', options: ['Rename', 'Keep'], recommended: 0 });
    for (const event of store.pendingFor(story)) store.ack(event.seq);
  } finally {
    store.close();
  }
}

export async function run(rig) {
  rig.create(story);
  rig.playbook(story, {
    turns: [
      { role: 'coordinator', phase: 'retro', turn: 'first', steps: [
        { record: { type: 'activity', detail: 'E2E running the retro after the merge.' } },
        { record: { type: 'release-worker', detail: 'E2E retro finished.' } },
      ] },
    ],
    jarvis: [
      { wake: 2, steps: [
        { record: { type: 'handoff', detail: 'E2E lessons recorded after the merge.' } },
        { ack: ['release-worker'] },
      ] },
    ],
  });
  await rig.step('a story in pr-review has Hawkeye\'s question open', () => {
    seed(rig);
    const seeded = rig.snapshot(story);
    expect(seeded.phase === 'pr-review' && seeded.questions.some(item => item.id === 'pr-1-1' && !item.answer), 'The story is in ' + seeded.phase + ' without the open pr-1-1.');
  });
  await rig.step('Jarvis records the merge, which withdraws the question and holds the story in the retro', () => {
    rig.record(story, 'merged', { detail: 'GitHub reports the registered PR merged.', by: 'jarvis' });
    const held = rig.snapshot(story);
    expect(held.phase === 'retro' && held.retro?.mergedAt, 'The story is in ' + held.phase + ', not in a merged retro.');
    const question = held.questions.find(item => item.id === 'pr-1-1');
    expect(question?.withdrawn && !question.answer, 'The merge left pr-1-1 as ' + JSON.stringify(question) + '.');
    expect(/Withdrawn because the PR merged: pr-1-1\./.test(rig.event(story, 'merged')?.detail ?? ''), 'The merge event does not name the question: ' + rig.event(story, 'merged')?.detail);
  });
  await rig.step('the scripted Jarvis staffs the held retro, and the retro worker releases', async () => {
    await rig.worker(story, 1, 'the retro turn', () => rig.event(story, 'activity', item => /E2E running the retro/.test(item.detail)));
    await rig.until('the retro worker to release', () => rig.event(story, 'release-worker'));
  });
  await rig.step('Jarvis records the closing handoff and the story closes with no open question', async () => {
    await rig.until('the story to close', () => rig.snapshot(story).phase === 'closed', 60000);
    const closed = rig.snapshot(story);
    expect(closed.questions.every(item => item.answer || item.withdrawn), 'The closed story holds an open question: ' + JSON.stringify(closed.questions));
    expect(closed.retro.completedAt, 'The retro is not complete: ' + JSON.stringify(closed.retro));
  });
}
