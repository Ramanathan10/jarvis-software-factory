import { expect } from '../rig.mjs';

export const title = 'A scout runs handover with its arguments swapped, which is refused with the argument order and creates no database; it then releases and hands off';

const story = 'E2E-SWAPPED-HANDOVER';

export async function run(rig) {
  rig.create(story, { scouted: false });
  rig.playbook(story, { next: 'You are the planner for story ' + story + '.', turns: [
    { role: 'scout', phase: 'scout', turn: 'first', steps: [
      { stray: 'handover' },
      { record: { type: 'release-worker', detail: 'Scout finished.' } },
      { record: { type: 'handoff', detail: 'E2E context pack ready.' } },
    ] },
    { role: 'planner', phase: 'planning', turn: 'first', steps: [
      { record: { type: 'activity', detail: 'E2E planner staffed' } },
    ] },
  ] });
  await rig.step(rig.harness + ' starts a scout that runs a swapped handover', () => rig.start(story, 'You are the scripted scout for story ' + story + '.'));
  await rig.step('the swapped handover is refused, then the scout releases and hands off', async () => {
    const handed = await rig.worker(story, 1, 'handing off', () => rig.event(story, 'handoff'));
    const refused = rig.event(story, 'activity', item => /E2E swapped handover refused/.test(item.detail));
    expect(refused && refused.seq < handed.seq, 'The swapped handover was not refused before the handoff.');
  });
  await rig.step('the planner is staffed after the handoff', async () => {
    await rig.worker(story, 2, 'reporting ready', () => rig.event(story, 'activity', item => /E2E planner staffed/.test(item.detail)));
  });
}
