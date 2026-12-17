import { expect } from '../rig.mjs';

export const title = 'A worker that releases and then has its turn exit 1 still gets that failed end recorded, and its replacement starts only after the turn has ended';

export async function run(rig) {
  const story = 'E2E-RELEASED-FAILS';
  rig.create(story);
  rig.expectFailedTurns(story, 1);
  rig.playbook(story, { next: 'You replace a worker that released and then failed on story ' + story + '.', turns: [
    { role: 'planner', phase: 'planning', turn: 'first', worker: 1, steps: [
      { record: { type: 'release-worker', detail: 'Handing off from inside the turn.' } },
      { run: ['node', '-e', `setTimeout(() => process.exit(1), ${rig.quietMs * 3})`] },
    ] },
    { role: 'planner', phase: 'planning', turn: 'first', worker: 2, steps: [
      { record: { type: 'activity', detail: 'E2E replacement started.' } },
    ] },
  ] });
  await rig.step('start worker 1', () => rig.start(story, 'You are the scripted worker for story ' + story + '.'));
  const released = await rig.step('the worker releases from inside its running turn', () =>
    rig.until('the release', () => rig.event(story, 'release-worker')));
  await rig.step('the turn then fails, and the store records that end for the released worker', async () => {
    const ended = await rig.until('the end of the released turn', () => rig.event(story, 'turn-ended', item => item.worker?.id === released.worker.id), 30000);
    expect(/failed \(exit code 1\)/.test(ended.detail), 'The end was recorded as: ' + ended.detail);
    expect(ended.seq > released.seq, 'The end came before the release.');
  });
  await rig.step('the replacement is assigned and starts only after the released turn has ended', async () => {
    const replacement = await rig.until('the replacement to be assigned', () => rig.event(story, 'assign-worker', item => item.seq > released.seq), 120000);
    const ended = rig.event(story, 'turn-ended', item => item.worker?.id === released.worker.id);
    expect(replacement.seq > ended.seq, 'The replacement was assigned at event ' + replacement.seq + ', before the released turn ended at ' + ended.seq + '.');
    await rig.until('the replacement kickoff', () => rig.event(story, 'activity', item => /E2E replacement started/.test(item.detail)), 90000);
  });
}
