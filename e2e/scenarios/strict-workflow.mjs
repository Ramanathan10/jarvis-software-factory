import { expect } from '../rig.mjs';

export const title = 'A scope upgrade sends Strict instructions to the replacement planner';

export async function run(rig) {
  const story = 'E2E-STRICT';
  rig.create(story, { mode: 'fast' });
  rig.record(story, 'replan', { mode: 'strict', detail: 'Behavior changed.' });
  rig.playbook(story, { turns: [
    { role: 'planner', phase: 'planning', turn: 'first', steps: [
      { record: { type: 'activity', detail: 'Replanning under Strict.' } },
    ] },
  ] });
  await rig.step('the planner receives Strict and the required review method', async () => {
    await rig.start(story, 'You are the scripted worker for story ' + story + '.');
    await rig.until('the end of the turn', () => rig.turnsEnded(story, 1));
    const prompt = rig.calls().find(call => call.prompt?.includes(story))?.prompt;
    expect(prompt?.includes('Workflow: strict.') && prompt.includes('reviewMethod (adversarial)'), 'Missing strict instructions.');
  });
}
