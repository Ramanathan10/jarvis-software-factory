import { openStore } from '../../mission-console/store.mjs';
import { phases } from '../../mission-console/roles.mjs';
import { expect } from '../rig.mjs';

export const title = 'A reviewer at the review round limit cannot return the story until the owner answers its marked question';

export const profile = () => ({ reviewRoundLimit: 1 });

const story = 'E2E-ROUNDLIMIT';
const next = 'You are the next scripted worker for story ' + story + '.';
const command = 'node --test';
const back = { type: 'return-to-build', detail: 'E2E the second round finds a bug.' };

function seed(rig) {
  const store = openStore(rig.db);
  const record = (type, input = {}) => {
    const { revision } = store.snapshot().find(item => item.id === story);
    return store.record({ story, type, revision, key: story + '-seed-' + revision, ...input });
  };
  const handoffs = count => {
    for (let done = 0; done < count; done += 1) record('handoff', { detail: 'E2E phase done.', command });
  };
  try {
    record('plan', { comparison: false, detail: 'E2E plan.' });
    record('approve');
    handoffs(5);
    record('return-to-build', { detail: 'E2E first round finding.' });
    handoffs(3);
    for (const event of store.pendingFor(story)) store.ack(event.seq);
  } finally {
    store.close();
  }
}

export async function run(rig) {
  rig.create(story);
  rig.playbook(story, { next, turns: [
    { role: phases.review[0], phase: 'review', turn: 'first', steps: [
      { refused: back, match: 'review round limit is 1' },
      { record: { type: 'question', question: 'round-limit', prompt: 'One finding remains. Fix it?', options: ['Fix it', 'Accept it'], recommended: 0, reviewLimit: true } },
    ] },
    { role: phases.review[0], phase: 'review', turn: 'resumed', steps: [
      { ack: ['answer'] },
      { record: { type: 'release-worker', detail: 'E2E the owner allowed one more round.' } },
      { record: back },
    ] },
    { role: phases.building[0], phase: 'building', turn: 'first', steps: [
      { record: { type: 'activity', detail: 'E2E implementer fixing the finding.' } },
    ] },
  ] });
  const session = await rig.step('the reviewer at the limit is refused, asks its marked question and keeps its assignment', async () => {
    seed(rig);
    expect(rig.snapshot(story).phase === 'review' && rig.snapshot(story).reviewRounds === 1, 'The story is not in review with one return counted.');
    await rig.start(story, 'You are the scripted reviewer for story ' + story + '.');
    await rig.worker(story, 1, 'the round-limit question', () => rig.event(story, 'question'));
    await rig.until('the end of the first turn', () => rig.turnsEnded(story, 1));
    expect(!rig.event(story, 'return-to-build', item => item.detail === back.detail), 'The return past the limit was recorded.');
    const held = rig.snapshot(story).worker?.session;
    expect(held, 'The reviewer released its assignment.');
    return held;
  });
  await rig.step('the owner answers in the console, and the same session resumes and returns the story', async () => {
    await rig.decide({ story, type: 'answer', question: 'round-limit', answer: 0 });
    const returned = await rig.worker(story, 2, 'the return to build', () => rig.event(story, 'return-to-build', item => item.detail === back.detail));
    const released = rig.event(story, 'release-worker', item => item.worker?.role === phases.review[0]);
    expect(released && released.worker.session === session && released.seq < returned.seq, 'A different session returned the story.');
    expect(rig.snapshot(story).reviewRounds === 2, 'The count is ' + rig.snapshot(story).reviewRounds + ', not 2.');
  });
  await rig.step('the implementer is staffed and the Command Center goes quiet', async () => {
    await rig.worker(story, 3, 'the implementer reporting', () => rig.event(story, 'activity', item => /E2E implementer fixing/.test(item.detail)));
    await rig.until('the owner question about the stalled implementer', () => rig.snapshot(story).questions.find(question => question.id.startsWith('action-jarvis-')), 120000);
    await rig.until('the last Jarvis turn to end', () => !rig.snapshot(story).jarvis?.turn && !rig.snapshot(story).jarvis?.waking);
  });
}
