import { expect } from '../rig.mjs';

export const title = 'A worker that ends its turn with only an activity and keeps its assignment wakes Jarvis once, and when Jarvis does nothing the owner is asked once on the card';

const story = 'E2E-STALL';
const asks = () => question => question.id.startsWith('action-jarvis-');

export async function run(rig) {
  rig.create(story, { scouted: false });
  rig.playbook(story, {
    jarvis: [
      { wake: 1, steps: [{ ack: ['turn-ended'] }] },
      { wake: 2, steps: [] },
    ],
    turns: [
      { role: 'scout', phase: 'scout', turn: 'first', steps: [
        { record: { type: 'activity', detail: 'E2E scout is done; Jarvis, please move the story to planning.' } },
      ] },
    ] });
  await rig.step(rig.harness + ' starts a scout that records one activity and ends its turn still assigned', async () => {
    const started = await rig.start(story, 'You are the scripted scout for story ' + story + '.');
    await rig.worker(story, 1, 'the activity', () => rig.event(story, 'activity', item => /E2E scout is done/.test(item.detail)));
    expect(rig.snapshot(story).worker?.session === started.session, 'The scout released its assignment.');
  });
  await rig.step('the turn end is recorded as a stall that wakes Jarvis exactly once', async () => {
    const ended = await rig.until('the stall turn-ended', () => rig.event(story, 'turn-ended'), 60000);
    expect(ended.detail.startsWith('Worker ended its turn without a phase change and is still assigned.'), 'The detail reads: ' + ended.detail);
    await rig.until('the Jarvis turn to end', () => rig.jarvisWakes(story).length >= 1 && rig.snapshot(story).jarvis?.lastTurn && !rig.snapshot(story).jarvis.turn, 60000);
    expect(rig.snapshot(story).worker, 'Jarvis changed the assignment.');
  });
  await rig.step('when Jarvis does nothing the card shows one owner question with Done and Hold', async () => {
    const asked = await rig.until('the stalled-worker question', () => rig.snapshot(story).questions.find(asks()), 60000);
    expect(/^Action for you: the scout on E2E-STALL ended its turn in scout without a phase change and is still assigned, and Jarvis did not move it\. /.test(asked.prompt), 'The question reads: ' + asked.prompt);
    expect(/then choose Done\.$/.test(asked.prompt), 'The question does not end with what to choose: ' + asked.prompt);
    expect(/^Done/.test(asked.options[0]) && /^Hold/.test(asked.options[1]), 'The options are ' + JSON.stringify(asked.options) + '.');
  });
  await rig.step('no second wake and no second question come while the owner has not answered', async () => {
    await new Promise(resolve => setTimeout(resolve, rig.quietMs * 6));
    expect(rig.jarvisWakes(story).length === 1, 'Jarvis was woken ' + rig.jarvisWakes(story).length + ' times, not once.');
    expect(rig.snapshot(story).questions.filter(asks()).length === 1, 'The owner was asked more than once.');
  });
}
