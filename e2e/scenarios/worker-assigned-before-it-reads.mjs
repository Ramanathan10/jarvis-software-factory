import { expect } from '../rig.mjs';

export const title = 'A worker that reads its story once, the moment its program starts, finds its assignment and its turn already recorded';

const story = 'E2E-ASSIGNED-FIRST';

export async function run(rig) {
  rig.create(story);
  rig.playbook(story, { readsOnce: true, turns: [
    { role: 'planner', phase: 'planning', turn: 'first', steps: [
      { record: { type: 'activity', detail: 'E2E worker found its assignment on its first read.' } },
    ] },
  ] });
  const started = await rig.step(rig.harness + ' starts a worker that does not wait for its assignment, and the start succeeds', async () => {
    const result = await rig.start(story, 'You are the scripted worker for story ' + story + '.');
    expect(rig.snapshot(story).worker?.session === result.session, 'The story is not assigned to the session the start call printed.');
    return result;
  });
  await rig.step('the worker found its assignment on its first read and recorded from it, and its turn is recorded as ended', async () => {
    await rig.worker(story, 1, 'the worker\'s record from its assignment', () => rig.event(story, 'activity', item => /found its assignment on its first read/.test(item.detail)));
    await rig.until('the end of the turn', () => rig.turnsEnded(story, 1));
    expect(rig.snapshot(story).worker?.session === started.session, 'The worker did not keep its assignment.');
    expect(rig.history(story).filter(item => item.type === 'assign-worker').length === 1, 'Expected exactly one assignment.');
  });
}
