import { expect } from '../rig.mjs';

export const title = 'An answer sent from the board opened at localhost is accepted and resumes the worker, while a foreign origin is refused and records nothing';

const story = 'E2E-LOCALHOST';

export async function run(rig) {
  rig.create(story);
  rig.playbook(story, { turns: [
    { role: 'planner', phase: 'planning', turn: 'first', steps: [
      { record: { type: 'question', question: 'color', prompt: 'Which color?', options: ['red', 'blue'], recommended: 0 } },
    ] },
    { role: 'planner', phase: 'planning', turn: 'resumed', steps: [
      { record: { type: 'activity', detail: 'E2E answer received: {{answer:color}}' } },
      { ack: ['answer'] },
    ] },
  ] });
  const first = await rig.step(rig.harness + ' starts a worker and the daemon assigns it', () => rig.start(story, 'You are the scripted worker for story ' + story + '.'));
  await rig.step('the worker asks its question, keeps its assignment, and its first turn ends', async () => {
    await rig.worker(story, 1, 'the question', () => rig.event(story, 'question'));
    await rig.until('the end of the first turn', () => rig.turnsEnded(story, 1));
    expect(rig.snapshot(story).worker?.session === first.session, 'The worker released its assignment.');
  });
  await rig.step('an answer sent with a foreign origin is refused, records nothing and starts no turn', async () => {
    let refusal = '';
    await rig.decide({ story, type: 'answer', question: 'color', answer: 1 }, 'http://evil.example').catch(error => { refusal = error.message; });
    expect(/refused/.test(refusal), 'The foreign origin was not refused: ' + (refusal || 'the decision was recorded'));
    expect(!rig.event(story, 'answer'), 'The refused answer was recorded.');
    expect(rig.history(story).filter(item => item.type === 'turn-started').length === 1, 'The refused answer started a turn.');
  });
  const answer = await rig.step('the owner answers through the board opened at localhost, and it is recorded', async () => {
    const recorded = await rig.decide({ story, type: 'answer', question: 'color', answer: 1 }, 'localhost');
    expect(rig.event(story, 'answer', item => item.seq === recorded.seq), 'The localhost answer was not recorded.');
    return recorded;
  });
  await rig.step('the daemon resumes the same session, which acts on the answer and acknowledges it, with no Jarvis wake', async () => {
    const acted = await rig.worker(story, 2, 'acting on the answer', () => rig.event(story, 'activity', item => /E2E answer received: blue/i.test(item.detail)));
    expect(acted.worker.session === first.session, 'A different session acted on the answer.');
    await rig.until('the acknowledgement', () => rig.acknowledged(story, answer.seq));
    await rig.until('the end of the second turn', () => rig.turnsEnded(story, 2));
    expect(rig.history(story).filter(item => item.type === 'turn-started').length === 2, 'Expected exactly two turns on the session.');
    expect(!rig.jarvisWakes(story).length, 'Jarvis was woken.');
  });
}
