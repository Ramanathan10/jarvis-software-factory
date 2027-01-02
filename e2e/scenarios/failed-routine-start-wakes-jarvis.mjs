import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { seed, toBuilding } from '../routine-story.mjs';
import { expect, quietMs } from '../rig.mjs';

export const title = 'A routine worker start that fails records the reason, wakes Jarvis, and is not retried by the Command Center, also after a restart';

const story = 'E2E-NOSTART';
const failed = item => item.type === 'activity' && item.detail.startsWith('The Command Center could not start');
const card = item => item.id.startsWith('action-jarvis-');

export async function run(rig) {
  const marker = join(rig.home, 'unstartable-workers');
  rig.create(story);
  rig.playbook(story, { turns: [], jarvis: [{ wake: 1, steps: [] }, { wake: 2, steps: [] }] });
  writeFileSync(marker, '');
  await rig.step('a handoff into building cannot start its worker, and Jarvis, which staffs nobody here, leaves the owner a card', async () => {
    seed(rig, story, toBuilding.slice(0, -1));
    rig.record(story, 'handoff', { detail: 'E2E red.', command: 'node --test' });
    await rig.until('the owner\'s card', () => rig.snapshot(story).questions.some(card), 60000);
  });
  await rig.step('the reason is on the story before Jarvis was woken for the handoff and once more for the idle story', () => {
    const recorded = rig.history(story).filter(failed);
    expect(recorded.length === 1 && recorded[0].by === 'jarvis', 'The failure notices are ' + JSON.stringify(recorded) + '.');
    const woken = rig.jarvisWakes(story);
    expect(woken.length === 2 && recorded[0].seq < woken[0].seq, 'Jarvis was woken ' + woken.length + ' times.');
  });
  await rig.step('after a restart with the program back, the Command Center does not try again', async () => {
    rmSync(marker);
    await rig.restart();
    await new Promise(resolve => setTimeout(resolve, quietMs * 4));
    expect(rig.history(story).filter(item => item.type === 'assign-worker').length === 1, 'The Command Center assigned another worker.');
  });
}
