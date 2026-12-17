import { openStore } from '../../mission-console/store.mjs';
import { expect } from '../rig.mjs';

export const title = 'A Jarvis turn that closes the story and then fails puts a closed-story notice to the owner; the Command Center refuses any other answer on the closed story, accepts the owner\'s Seen, and acknowledges it';

const story = 'E2E-CLOSED-FAILS';
const main = 'https://github.com/e2e-owner/greetings/pull/1';

function seed(rig) {
  const store = openStore(rig.db);
  const record = (type, input = {}) => {
    const { revision } = store.snapshot().find(item => item.id === story);
    return store.record({ story, type, revision, key: story + '-seed-' + revision, ...input });
  };
  try {
    record('plan', { comparison: false, detail: 'E2E plan.' });
    record('approve');
    record('handoff', { detail: 'E2E tests ready.' });
    record('handoff', { detail: 'E2E red.', command: 'node --test' });
    record('handoff', { detail: 'E2E green.', command: 'node --test' });
    record('handoff', { detail: 'E2E gates.', command: 'node --test' });
    record('handoff', { detail: 'E2E mutation.', command: 'node --test' });
    record('handoff', { detail: 'E2E review.' });
    record('pr-opened', { url: main });
    record('retro-start', { detail: 'E2E retro.' });
    record('merged', { detail: 'E2E merged.' });
  } finally {
    store.close();
  }
}

export async function run(rig) {
  rig.create(story);
  rig.playbook(story, {
    jarvis: [
      { wake: 1, steps: [
        { record: { type: 'handoff', detail: 'E2E no lessons.' } },
        { exit: 1 },
      ] },
    ],
  });
  const notice = await rig.step('Jarvis closes the merged retro and then its turn fails, and the owner is asked on the closed story', async () => {
    seed(rig);
    const held = rig.snapshot(story);
    expect(held.phase === 'retro' && held.retro?.mergedAt && !held.worker, 'The story is in ' + held.phase + ', not in a merged retro with no worker.');
    const asked = await rig.until('the action question', () => rig.snapshot(story).questions.find(question => question.id.startsWith('action-jarvis-')), 90000);
    const closed = rig.snapshot(story);
    expect(closed.phase === 'closed', 'The story is in ' + closed.phase + ', not closed.');
    expect(closed.jarvis?.lastTurn?.outcome === 'failed', 'The Jarvis turn is recorded as ' + closed.jarvis?.lastTurn?.outcome + ', not failed.');
    expect(/^Action for you: Jarvis failed on E2E-CLOSED-FAILS after it closed: .+ The story stays closed and Jarvis will not run for it again\. Check the log, then choose Seen\.$/s.test(asked.prompt), 'The question reads: ' + asked.prompt);
    expect(asked.options.length === 2 && asked.options[0] === 'Seen - nothing more to do' && asked.options[1] === 'Seen - I will follow up myself', 'The options are ' + JSON.stringify(asked.options) + '.');
    expect(asked.recommended === 0, 'The recommended option is ' + asked.recommended + '.');
    return asked;
  });
  await rig.step('an answer to a question that is not the notice is refused on the closed story', async () => {
    let refusal = '';
    await rig.decide({ story, type: 'answer', question: 'not-the-notice', answer: 0, revision: rig.snapshot(story).revision }).catch(error => { refusal = error.message; });
    expect(/The story is closed\./.test(refusal), 'The refusal reads: ' + JSON.stringify(refusal));
    expect(!rig.snapshot(story).questions.find(question => question.id === notice.id)?.answer, 'The notice was answered by the refused request.');
  });
  await rig.step('the owner answers Seen, the Command Center acknowledges it, the story stays closed and no turn follows', async () => {
    const recorded = await rig.decide({ story, type: 'answer', question: notice.id, answer: 0, revision: rig.snapshot(story).revision });
    await rig.until('the Seen answer to be acknowledged', () => rig.acknowledged(story, recorded.seq), 30000);
    await new Promise(resolve => setTimeout(resolve, rig.quietMs * 4));
    const after = rig.snapshot(story);
    expect(after.phase === 'closed', 'The story is in ' + after.phase + ', not closed.');
    expect(after.questions.find(question => question.id === notice.id)?.answer === 'Seen - nothing more to do', 'The notice answer is ' + after.questions.find(question => question.id === notice.id)?.answer + '.');
    expect(rig.jarvisWakes(story).length === 1, 'Jarvis was woken ' + rig.jarvisWakes(story).length + ' times.');
    expect(!rig.history(story).some(item => item.type === 'turn-started'), 'A worker turn started on the closed story.');
  });
}
