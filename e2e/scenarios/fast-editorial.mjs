import { expect } from '../rig.mjs';

export const title = 'Approval sends a Fast test author the editorial evidence instructions';

export async function run(rig) {
  const story = 'E2E-EDITORIAL';
  rig.create(story, { mode: 'fast' });
  const plan = rig.record(story, 'plan', { detail: 'Correct the heading in the guide.', comparison: false });
  rig.playbook(story, { turns: [
    { role: 'tester', phase: 'testing', turn: 'first', steps: [
      { ack: ['approve'] },
      { record: { type: 'activity', detail: 'Inspected the original wording.' } },
    ] },
  ] });
  await rig.step('the automated test kickoff preserves Fast and leaves the change to the implementer', async () => {
    const approval = await rig.decide({ story, type: 'approve', planSeq: plan.seq, revision: plan.revision });
    await rig.until('the test turn to end', () => rig.turnsEnded(story, 1));
    const prompt = rig.calls().find(call => call.prompt?.includes(story))?.prompt;
    expect(prompt?.includes('Workflow: fast.') && prompt.includes('editorial evidence') && prompt.includes('Do not edit the target text.'), 'Missing Fast evidence instructions.');
    expect(rig.acknowledged(story, approval.seq), 'The tester did not acknowledge approval.');
  });
}
