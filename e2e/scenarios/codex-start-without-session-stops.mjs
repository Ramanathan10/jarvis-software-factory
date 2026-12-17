import { expect } from '../rig.mjs';

export const title = 'A Codex start that never reports a session id fails, stops its program, and leaves no worker on the story';

export const harnesses = ['Codex'];

const story = 'E2E-NO-SESSION';

export async function run(rig) {
  rig.create(story);
  rig.playbook(story, { withholdSession: true, turns: [], jarvis: [{ wake: 1, steps: [] }, { wake: 2, steps: [] }] });
  const pid = await rig.step('the start fails and the error says the program was stopped, with its process', async () => {
    const message = await rig.start(story, 'You are the scripted worker for story ' + story + '.').then(() => undefined, error => error.message);
    expect(message, 'The start succeeded although Codex printed no session id.');
    const found = /did not report a session id, so its process (\d+) was stopped/.exec(message);
    expect(found, 'The error does not say the program was stopped: ' + message);
    return Number(found[1]);
  });
  await rig.step('the scripted program has ended within a quiet period and the story has no worker', async () => {
    await rig.until('the scripted program to end', () => rig.processEnded(pid), rig.quietMs);
    expect(!rig.snapshot(story).worker, 'The story still has a worker.');
    expect(rig.history(story).some(item => item.type === 'release-worker' && item.by === 'jarvis'), 'The provisional assignment was not released by jarvis.');
  });
  await rig.step('a second start runs exactly one program', async () => {
    rig.playbook(story, { withholdSession: false, jarvis: [{ wake: 1, steps: [] }, { wake: 2, steps: [] }], turns: [
      { role: 'planner', phase: 'planning', turn: 'first', steps: [{ record: { type: 'activity', detail: 'E2E second start ran.' } }] },
    ] });
    const started = await rig.start(story, 'You are the scripted worker for story ' + story + '.');
    await rig.worker(story, 1, 'the second worker\'s record', () => rig.event(story, 'activity', item => /second start ran/.test(item.detail)));
    expect(rig.snapshot(story).worker?.session === started.session, 'The second start is not the assigned worker.');
    expect(rig.calls().filter(call => call.actor !== 'jarvis').length === 2, 'Expected two worker runs in all, saw ' + rig.calls().filter(call => call.actor !== 'jarvis').length + '.');
  });
}
