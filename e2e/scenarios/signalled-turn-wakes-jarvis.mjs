import { expect } from '../rig.mjs';

export const title = 'A worker terminated by a signal after recording activity is recorded as failed, not as a stall, and wakes Jarvis once';

const story = 'E2E-SIGNAL';

export async function run(rig) {
  rig.create(story, { scouted: false });
  rig.expectFailedTurns(story, 1);
  rig.playbook(story, {
    jarvis: [{ wake: 1, steps: [{ ack: ['turn-ended'] }] }],
    turns: [
      { role: 'scout', phase: 'scout', turn: 'first', steps: [
        { record: { type: 'activity', detail: 'E2E scout is reading the repository.' } },
        { wait: rig.quietMs * 3 },
        { signal: 'SIGTERM' },
      ] },
    ] });
  await rig.step(rig.harness + ' starts a scout that records an activity and is then terminated', async () => {
    await rig.start(story, 'You are the scripted scout for story ' + story + '.');
    await rig.worker(story, 1, 'the activity', () => rig.event(story, 'activity', item => /E2E scout is reading/.test(item.detail)));
  });
  await rig.step('the turn end is recorded as a failure that keeps the worker assigned', async () => {
    const ended = await rig.until('the failed turn-ended', () => rig.event(story, 'turn-ended'), 60000);
    const last = rig.snapshot(story).worker?.lastTurn;
    expect(last?.outcome === 'failed', 'The turn was recorded as ' + last?.outcome + ': ' + ended.detail);
    expect(ended.detail.startsWith('Worker turn failed'), 'The detail reads: ' + ended.detail);
    if (process.platform !== 'win32') {
      expect(last.signal === 'SIGTERM' && last.code === undefined, 'The last turn holds ' + JSON.stringify(last) + '.');
      expect(ended.detail.startsWith('Worker turn failed (signal SIGTERM).'), 'The detail reads: ' + ended.detail);
    }
  });
  await rig.step('Jarvis is woken exactly once for it', async () => {
    await rig.until('the Jarvis turn to end', () => rig.jarvisWakes(story).length >= 1 && rig.snapshot(story).jarvis?.lastTurn && !rig.snapshot(story).jarvis.turn, 60000);
    await new Promise(resolve => setTimeout(resolve, rig.quietMs * 6));
    expect(rig.jarvisWakes(story).length === 1, 'Jarvis was woken ' + rig.jarvisWakes(story).length + ' times, not once.');
  });
}
