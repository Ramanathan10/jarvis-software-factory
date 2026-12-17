import { expect } from '../rig.mjs';

export const title = 'A scripted Jarvis turn waits for a stray record with no input to fail before it goes on to its next step';

const story = 'E2E-STRAY-JARVIS';

export async function run(rig) {
  rig.create(story, { scouted: false });
  rig.playbook(story, {
    jarvis: [
      { wake: 1, steps: [
        { stray: 'record' },
        { record: { type: 'activity', detail: 'E2E Jarvis went on after the stray record' } },
      ] },
      { wake: 2, steps: [] },
    ],
    turns: [
      { role: 'scout', phase: 'scout', turn: 'first', steps: [
        { record: { type: 'activity', detail: 'E2E scout is done; Jarvis, please move the story to planning.' } },
      ] },
    ] });
  await rig.step(rig.harness + ' starts a scout that ends its turn still assigned and wakes Jarvis', async () => {
    await rig.start(story, 'You are the scripted scout for story ' + story + '.');
    await rig.until('the Jarvis wake', () => rig.jarvisWakes(story).length >= 1, 60000);
  });
  await rig.step('Jarvis records its next step only after the stray record was refused', async () => {
    const after = await rig.until('the step after the stray record', () => rig.event(story, 'activity', item => /E2E Jarvis went on after the stray record/.test(item.detail)), 60000);
    const refused = rig.event(story, 'activity', item => /E2E stray record refused with the input hint/.test(item.detail));
    expect(refused && refused.seq < after.seq, 'The step after the stray record ran before the record was refused.');
  });
}
