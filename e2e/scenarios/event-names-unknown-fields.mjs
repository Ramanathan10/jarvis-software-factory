import { openStore } from '../../mission-console/store.mjs';
import { phases } from '../../mission-console/roles.mjs';
import { expect } from '../rig.mjs';

export const title = 'A gates handoff or a dashboard decision with a field the store does not know is refused naming it, and the corrected one is accepted';

const story = 'E2E-UNKNOWNFIELD';
const next = 'You are the next scripted worker for story ' + story + '.';
const command = 'node --test';

function seed(rig) {
  const store = openStore(rig.db);
  const record = (type, input = {}) => {
    const { revision } = store.snapshot().find(item => item.id === story);
    return store.record({ story, type, revision, key: story + '-seed-' + revision, ...input });
  };
  try {
    record('plan', { comparison: true, detail: 'E2E plan.' });
    record('approve');
    record('handoff', { detail: 'E2E tests ready.' });
    record('handoff', { detail: 'E2E red.', command });
    record('handoff', { detail: 'E2E green.', command });
    for (const event of store.pendingFor(story)) store.ack(event.seq);
  } finally {
    store.close();
  }
}

export async function run(rig) {
  rig.create(story);
  rig.playbook(story, { next, turns: [
    { role: phases.gates[0], phase: 'gates', turn: 'first', steps: [
      { record: { type: 'release-worker', detail: 'E2E gates ran.' } },
      { refused: { type: 'handoff', detail: 'E2E gates ran.', command, commands: [{ command, result: 'passed' }], result: 'passed' }, match: 'commands, result' },
      { record: { type: 'handoff', command, detail: 'E2E gates passed: node --test.' } },
    ] },
    { role: phases.mutation[0], phase: 'mutation', turn: 'first', steps: [
      { record: { type: 'question', question: 'proceed', prompt: 'Proceed?', options: ['yes', 'no'], recommended: 0 } },
    ] },
    { role: phases.mutation[0], phase: 'mutation', turn: 'resumed', steps: [
      { ack: ['answer'] },
      { record: { type: 'question', question: 'hold', prompt: 'Hold here?', options: ['yes', 'no'], recommended: 0 } },
    ] },
  ] });
  await rig.step('the gates handoff carrying commands and result is refused naming them, and the resend with the result in detail is accepted', async () => {
    seed(rig);
    expect(rig.snapshot(story).phase === 'gates', 'The story is in ' + rig.snapshot(story).phase + ', not in gates.');
    await rig.start(story, 'You are the scripted gates worker for story ' + story + '.');
    const handoff = await rig.worker(story, 1, 'the accepted handoff', () => rig.event(story, 'handoff', item => /E2E gates passed/.test(item.detail)));
    expect(handoff.phase === 'mutation', 'The handoff landed in ' + handoff.phase + ', not in mutation.');
  });
  await rig.step('the next worker asks its question and ends its turn', async () => {
    await rig.until('the question', () => rig.event(story, 'question'), 120000);
    await rig.until('the end of that turn', () => rig.turnsEnded(story, 2));
    await rig.until('the last Jarvis turn to end', () => !rig.snapshot(story).jarvis?.turn && !rig.snapshot(story).jarvis?.waking);
  });
  await rig.step('a dashboard answer with an unknown field is refused with 400 naming it, and the same answer without it is accepted', async () => {
    const origin = 'http://127.0.0.1:' + rig.port;
    const decision = { story, type: 'answer', question: 'proceed', answer: 0 };
    const response = await fetch(origin + '/api/decision', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ ...decision, actor: 'someone' }),
    });
    const { error = '' } = await response.json();
    expect(response.status === 400 && /does not take actor/.test(error), 'The decision was answered ' + response.status + ' ' + error);
    expect(!rig.event(story, 'answer'), 'The refused answer was recorded.');
    const recorded = await rig.decide(decision);
    await rig.worker(story, 3, 'the second question', () => rig.event(story, 'question', item => item.seq > recorded.seq));
    await rig.until('the acknowledgement', () => rig.acknowledged(story, recorded.seq));
    await rig.until('the end of the resumed turn', () => rig.turnsEnded(story, 3));
  });
}
