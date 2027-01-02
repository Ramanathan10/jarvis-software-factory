import { openStore } from '../../mission-console/store.mjs';
import { phases } from '../../mission-console/roles.mjs';
import { expect } from '../rig.mjs';

export const title = 'An implementer that finds an invalid test releases and returns the story to testing, and the next test author is staffed and starts';

const story = 'E2E-INVALIDTEST';
const next = 'You are the next scripted test author for story ' + story + '.';
const firstStartMarker = 'Starting an independent Bruce Banner session after plan approval.';

function seed(rig) {
  const store = openStore(rig.db);
  const record = (type, input = {}) => {
    const { revision } = store.snapshot().find(item => item.id === story);
    return store.record({ story, type, revision, key: story + '-seed-' + revision, ...input });
  };
  try {
    record('plan', { comparison: true, detail: 'E2E plan.' });
    record('approve');
    record('assign-worker', { session: 'e2e-first-test-author' });
    record('release-worker', { assignment: store.handover(story).story.worker.id, detail: 'E2E first tests written.' });
    record('handoff', { detail: 'E2E tests ready.' });
    record('handoff', { detail: 'E2E red.', command: 'node --test' });
    for (const event of store.pendingFor(story)) store.ack(event.seq);
  } finally {
    store.close();
  }
}

export async function run(rig) {
  rig.create(story);
  rig.playbook(story, { next, turns: [
    { role: phases.building[0], phase: 'building', turn: 'first', steps: [
      { record: { type: 'release-worker', detail: 'E2E a test asserts the old contract.' } },
      { record: { type: 'return-to-testing', detail: 'E2E greetings.test asserts the old contract the plan changes.' } },
    ] },
    { role: phases.testing[0], phase: 'testing', turn: 'first', steps: [
      { record: { type: 'activity', detail: 'E2E test author correcting the test.' } },
    ] },
  ] });
  await rig.step('the implementer releases and returns the story from building to testing', async () => {
    seed(rig);
    expect(rig.snapshot(story).phase === 'building', 'The story is in ' + rig.snapshot(story).phase + ', not in building.');
    await rig.start(story, 'You are the scripted implementer for story ' + story + '.');
    const returned = await rig.worker(story, 1, 'the return to testing', () => rig.event(story, 'return-to-testing'));
    const released = rig.event(story, 'release-worker', item => item.worker?.role === phases.building[0]);
    expect(released && released.seq < returned.seq, 'The implementer did not release before returning the story to testing.');
    expect(returned.phase === 'testing', 'The return landed in ' + returned.phase + ', not in testing.');
  });
  await rig.step('the Command Center starts the next test author, whose turn starts after the implementer turn ended', async () => {
    const returned = rig.event(story, 'return-to-testing');
    const started = await rig.until('the test author turn to start', () => rig.event(story, 'turn-started', item => item.seq > returned.seq), 120000);
    expect(started.phase === 'testing' && started.worker.role === phases.testing[0], 'The turn started in ' + started.phase + ' as ' + started.worker.role + ', not as the test author in testing.');
    const ended = rig.event(story, 'turn-ended', item => item.worker?.role === phases.building[0]);
    expect(ended && ended.seq < started.seq, 'The test author turn started before the implementer turn ended.');
    expect(!rig.jarvisWakes(story).some(wake => wake.seq > returned.seq && wake.seq < started.seq), 'Jarvis was woken to staff the test author.');
    await rig.worker(story, 2, 'the test author reporting', () => rig.event(story, 'activity', item => /E2E test author correcting/.test(item.detail)));
    expect(rig.calls().some(call => call.actor !== 'jarvis' && call.prompt.includes('E2E greetings.test asserts the old contract')), 'The test author\'s kickoff does not carry the return\'s finding.');
    expect(!rig.event(story, 'activity', item => item.seq > returned.seq && item.detail.startsWith(firstStartMarker)),
      'The daemon treated the return as the first test start after approval.');
  });
  await rig.step('the stalled test author turn wakes Jarvis once and the Command Center goes quiet', async () => {
    await rig.until('the owner question about the stalled test author', () => rig.snapshot(story).questions.find(question => question.id.startsWith('action-jarvis-')), 120000);
    await rig.until('the last Jarvis turn to end', () => !rig.snapshot(story).jarvis?.turn && !rig.snapshot(story).jarvis?.waking);
  });
}
