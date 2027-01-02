import { seed, toBuilding } from '../routine-story.mjs';
import { expect, quietMs } from '../rig.mjs';

export const title = 'A daemon restart while the next role\'s start waits behind the handing-off turn gives exactly one next worker, with no Jarvis turn';

const story = 'E2E-QUEUED-ROLE';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function run(rig) {
  rig.create(story);
  rig.playbook(story, { turns: [
    { role: 'implementer', phase: 'building', turn: 'first', steps: [
      { record: { type: 'release-worker', detail: 'E2E built.' } },
      { record: { type: 'handoff', detail: 'E2E green.', command: 'node --test' } },
      { wait: quietMs * 6 },
    ] },
    { role: 'implementer', phase: 'gates', turn: 'first', steps: [
      { record: { type: 'question', question: 'gates', prompt: 'E2E gates worker is ready. Continue?', options: ['Continue', 'Hold'], recommended: 0 } },
    ] },
  ] });
  await rig.step(rig.harness + ' starts the implementer', async () => {
    seed(rig, story, toBuilding);
    await rig.start(story, 'You are the scripted implementer for story ' + story + '.');
  });
  await rig.step('the implementer hands off, and the daemon restarts while its turn still runs', async () => {
    await rig.until('the handoff', () => rig.event(story, 'handoff', item => item.phase === 'gates'));
    await pause(quietMs * 2);
    expect(rig.snapshot(story).worker === undefined && !rig.event(story, 'turn-ended'), 'The implementer turn already ended, or a worker is assigned.');
    await rig.restart();
  });
  await rig.step('one gates worker starts after the implementer turn, and Jarvis is never woken', async () => {
    await rig.worker(story, 2, 'the gates question', () => rig.snapshot(story).questions.some(item => item.id === 'gates'));
    await pause(quietMs * 3);
    const assigned = rig.history(story).filter(item => item.type === 'assign-worker' && item.phase === 'gates');
    expect(assigned.length === 1, assigned.length + ' gates workers were assigned.');
    expect(!rig.jarvisWakes(story).length, 'Jarvis was woken ' + rig.jarvisWakes(story).length + ' times.');
  });
}
