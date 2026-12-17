import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '../rig.mjs';

export const title = 'An answer whose worker program cannot start is shown on the story and wakes Jarvis once, and reaches the worker once the program starts';

export async function run(rig) {
  const story = 'E2E-UNSTARTABLE';
  const marker = join(rig.env.AI_SDLC_HOME, 'unstartable-workers');
  rig.create(story);
  rig.playbook(story, { turns: [
    { role: 'planner', phase: 'planning', turn: 'first', worker: 1, steps: [
      { record: { type: 'question', question: 'color', prompt: 'Which color?', options: ['red', 'blue'], recommended: 0 } },
    ] },
    { role: 'planner', phase: 'planning', turn: 'resumed', worker: 1, steps: [
      { record: { type: 'activity', detail: 'E2E answer received: {{answer:color}}' } },
      { ack: ['answer'] },
    ] },
  ] });
  await rig.step('start worker 1, which asks and ends its turn', async () => {
    await rig.start(story, 'You are the scripted worker for story ' + story + '.');
    await rig.worker(story, 1, 'the question', () => rig.event(story, 'question'));
    await rig.until('the end of the first turn', () => rig.turnsEnded(story, 1));
  });
  const answer = await rig.step('the worker program stops starting, and the owner answers', () => {
    writeFileSync(marker, '');
    return rig.decide({ story, type: 'answer', question: 'color', answer: 1 });
  });
  await rig.step('the story shows that the answer was not delivered', async () => {
    await rig.until('the not-delivered activity', () => rig.event(story, 'activity', item => /could not deliver/.test(item.detail) && item.detail.includes('(event seq ' + answer.seq + ')')), 30000);
    expect(!rig.acknowledged(story, answer.seq), 'The answer was acknowledged.');
  });
  await rig.step('the background Jarvis is woken once, and told why', async () => {
    const wakes = () => rig.calls().filter(call => call.actor === 'jarvis');
    await rig.until('a Jarvis turn', () => wakes().length, 30000);
    const { prompt } = wakes()[0];
    expect(prompt.includes(story) && prompt.includes(answer.seq + ': answer (not delivered: '), 'The Jarvis kickoff does not say the answer was not delivered:\n' + prompt);
    await rig.until('the Jarvis turn to end', () => !rig.snapshot(story).jarvis?.turn && rig.event(story, 'jarvis-turn-ended'));
    await new Promise(resolve => setTimeout(resolve, rig.quietMs * 2));
    expect(rig.jarvisWakes(story).length === 1, 'Jarvis was woken ' + rig.jarvisWakes(story).length + ' times.');
  });
  await rig.step('once the program starts again, deliver hands the answer to the worker', async () => {
    rmSync(marker);
    const result = await rig.deliver(story);
    expect(result.seqs.includes(answer.seq) && ['worker', 'queued'].includes(result.told), 'deliver replied ' + JSON.stringify(result) + '.');
    await rig.until('the acknowledgement', () => rig.acknowledged(story, answer.seq));
    await rig.until('the end of the resumed turn', () => rig.turnsEnded(story, 2));
    expect(rig.event(story, 'activity', item => /E2E answer received: blue/.test(item.detail)), 'The worker did not act on the answer.');
  });
}
