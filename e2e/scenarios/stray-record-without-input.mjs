import { expect } from '../rig.mjs';

export const title = 'A scout runs record with no input, which fails at once instead of holding its turn; it then releases and hands off, and the planner is staffed';

const story = 'E2E-STRAY-RECORD';

export async function run(rig) {
  rig.create(story, { scouted: false });
  rig.playbook(story, { next: 'You are the planner for story ' + story + '.', turns: [
    { role: 'scout', phase: 'scout', turn: 'first', steps: [
      { stray: 'record' },
      { record: { type: 'release-worker', detail: 'Scout finished.' } },
      { record: { type: 'handoff', detail: 'E2E context pack ready.' } },
    ] },
    { role: 'planner', phase: 'planning', turn: 'first', steps: [
      { record: { type: 'activity', detail: 'E2E planner staffed' } },
    ] },
  ] });
  await rig.step(rig.harness + ' starts a scout that runs record with no input', () => rig.start(story, 'You are the scripted scout for story ' + story + '.'));
  const handoff = await rig.step('the scout\'s turn goes on past the stray record, then releases and hands off', async () => {
    const handed = await rig.until('the handoff', () => rig.event(story, 'handoff'));
    const released = rig.event(story, 'release-worker');
    expect(released && released.seq < handed.seq, 'The scout did not release before handing off.');
    const refused = rig.event(story, 'activity', item => /E2E stray record refused with the input hint/.test(item.detail));
    expect(refused && refused.seq < released.seq, 'The stray record was not refused before the scout released.');
    return handed;
  });
  await rig.step('the planner is staffed within 60 seconds of the handoff', async () => {
    const assigned = await rig.until('the planner to be assigned', () => rig.event(story, 'assign-worker', item => item.seq > handoff.seq), 60000);
    expect(assigned.worker.role === 'planner', 'The next worker is a ' + assigned.worker.role + ', not the planner.');
    await rig.worker(story, 2, 'reporting ready', () => rig.event(story, 'activity', item => /E2E planner staffed/i.test(item.detail)));
  });
}
