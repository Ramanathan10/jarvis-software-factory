import { expect } from '../rig.mjs';

export const title = 'A scout releases, keeps running past a quiet period, then hands off; Jarvis is not woken on the release or the handoff, and the Command Center starts the planner once';

const story = 'E2E-RELEASE-HOLD';

export async function run(rig) {
  rig.create(story, { scout: true });
  rig.playbook(story, { next: 'You are the planner for story ' + story + '.', turns: [
    { role: 'scout', phase: 'scout', turn: 'first', steps: [
      { record: { type: 'release-worker', detail: 'Scout finished.' } },
      { run: ['node', '-e', 'setTimeout(() => {}, ' + Math.round(rig.quietMs * 2.5) + ')'] },
      { record: { type: 'handoff', detail: 'E2E context pack ready.' } },
    ] },
    { role: 'planner', phase: 'planning', turn: 'first', steps: [
      { record: { type: 'activity', detail: 'E2E planner staffed' } },
    ] },
  ] });
  await rig.step(rig.harness + ' starts a scout that releases, runs past a quiet period, then hands off', () => rig.start(story, 'You are the scripted scout for story ' + story + '.'));
  const handoff = await rig.step('the handoff lands more than a quiet period after the release', async () => {
    const handed = await rig.until('the handoff', () => rig.event(story, 'handoff'), 60000);
    const released = rig.event(story, 'release-worker');
    expect(released && released.seq < handed.seq, 'The scout did not release before handing off.');
    const gap = Date.parse(handed.at) - Date.parse(released.at);
    expect(gap > rig.quietMs, 'The handoff came ' + gap + ' ms after the release, inside one quiet period.');
    return handed;
  });
  await rig.step('Jarvis was not woken on the release, and no replacement was started for the scout phase', async () => {
    const early = rig.jarvisWakes(story).filter(item => item.seq < handoff.seq);
    expect(!early.length, 'Jarvis was woken on the release alone, before the handoff (' + early.length + ' wakes).');
    const restaffed = rig.history(story).filter(item => item.type === 'assign-worker' && item.seq < handoff.seq && item.worker?.role === 'scout');
    expect(restaffed.length <= 1, 'A replacement scout was assigned before the handoff.');
  });
  await rig.step('the Command Center staffs the planner once, with no Jarvis turn before it', async () => {
    const assigned = await rig.until('the planner to be assigned', () => rig.event(story, 'assign-worker', item => item.seq > handoff.seq && item.worker?.role === 'planner'), 60000);
    expect(!rig.jarvisWakes(story).some(item => item.seq < assigned.seq), 'Jarvis was woken before the planner was assigned.');
    const planners = rig.history(story).filter(item => item.type === 'assign-worker' && item.worker?.role === 'planner');
    expect(planners.length === 1, 'The planner was assigned ' + planners.length + ' times.');
    await rig.worker(story, 2, 'reporting ready', () => rig.event(story, 'activity', item => /E2E planner staffed/i.test(item.detail)));
  });
}
