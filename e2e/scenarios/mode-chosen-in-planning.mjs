import { expect } from '../rig.mjs';

export const title = 'The owner chooses the mode in planning, the test author gets it, and approval locks it';

const story = 'E2E-MODE';

export async function run(rig) {
  rig.create(story);
  rig.playbook(story, { turns: [
    { role: 'planner', phase: 'planning', turn: 'first', steps: [
      { record: { type: 'question', question: 'mode', modeChoice: true, prompt: 'Which mode?', options: ['Standard', 'Fast', 'Strict'], recommended: 0 } },
    ] },
    { role: 'planner', phase: 'planning', turn: 'resumed', steps: [
      { ack: ['answer'] },
      { record: { type: 'release-worker', detail: 'Plan ready.' } },
      { record: { type: 'plan', detail: 'Export selected rows.', comparison: false } },
    ] },
    { role: 'tester', phase: 'testing', turn: 'first', steps: [
      { ack: ['approve'] },
      { record: { type: 'activity', detail: 'Writing tests.' } },
    ] },
  ] });
  await rig.step('the owner answers the mode question over HTTP and the story takes the mode', async () => {
    await rig.start(story, 'You are the scripted worker for story ' + story + '.');
    await rig.worker(story, 1, 'the mode question', () => rig.event(story, 'question'));
    await rig.until('the question turn to end', () => rig.turnsEnded(story, 1));
    await rig.decide({ story, type: 'answer', question: 'mode', answer: 0 });
    await rig.worker(story, 2, 'the plan', () => rig.event(story, 'plan'));
    await rig.until('the planning turn to end', () => rig.turnsEnded(story, 2));
    expect(rig.snapshot(story).mode === 'standard', 'The answer did not set the mode.');
  });
  await rig.step('the test author kickoff carries the chosen mode', async () => {
    const { planSeq, revision } = rig.snapshot(story);
    await rig.decide({ story, type: 'approve', planSeq, revision });
    await rig.until('the test turn to end', () => rig.turnsEnded(story, 3));
    const prompt = rig.calls().find(call => call.prompt?.includes(story) && call.prompt.includes('Approved plan'))?.prompt;
    expect(prompt?.includes('Workflow: standard.'), 'The test author kickoff does not carry the chosen mode.');
  });
  await rig.step('a lower mode after approval is refused and Strict is accepted', async () => {
    rig.record(story, 'release-worker', { assignment: rig.snapshot(story).worker.id, detail: 'Scope changed.' });
    rig.record(story, 'replan', { detail: 'Scope changed.' });
    let refusal = '';
    try {
      rig.record(story, 'plan', { detail: 'Lower it.', comparison: false, mode: 'fast' });
    } catch (error) {
      refusal = error.message;
    }
    expect(refusal && !/does not take/.test(refusal), 'A lower mode was not refused on its merits: ' + refusal);
    rig.record(story, 'plan', { detail: 'Raise it.', comparison: false, mode: 'strict' });
    expect(rig.snapshot(story).mode === 'strict', 'Strict was not accepted.');
  });
}
