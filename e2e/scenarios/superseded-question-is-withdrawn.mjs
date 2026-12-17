import { expect } from '../rig.mjs';

export const title = 'A planner that re-asks a question under a new ID withdraws the old one, so the plan waits only for the replacement and the owner is shown no answer they did not give';

const story = 'E2E-SUPERSEDED';
const ask = (question, prompt) => ({ type: 'question', question, prompt, options: ['All rows', 'Selected rows'], recommended: 0 });

export async function run(rig) {
  rig.create(story);
  rig.playbook(story, { turns: [
    { role: 'planner', phase: 'planning', turn: 'first', steps: [
      { record: ask('q1', 'Which rows?') },
      { record: ask('r1', 'Which rows does the export cover?') },
      { refused: { type: 'plan', detail: 'E2E plan.', comparison: false }, match: 'question' },
      { record: { type: 'withdraw-question', question: 'q1', detail: 'Superseded by r1.' } },
      { refused: { type: 'answer', question: 'q1', answer: 0 }, match: 'Question q1 was withdrawn: Superseded by r1\.' },
    ] },
    { role: 'planner', phase: 'planning', turn: 'resumed', steps: [
      { ack: ['answer'] },
      { record: { type: 'release-worker', detail: 'E2E planning finished.' } },
      { record: { type: 'plan', detail: 'E2E plan for {{answer:r1}}.', comparison: false } },
    ] },
  ] });
  await rig.step(rig.harness + ' starts the planner', () => rig.start(story, 'You are the scripted worker for story ' + story + '.'));
  await rig.step('the planner re-asks its question and withdraws the old one, which leaves one question open', async () => {
    await rig.worker(story, 1, 'the withdrawal', () => rig.event(story, 'withdraw-question'));
    await rig.until('the end of the first turn', () => rig.turnsEnded(story, 1));
    const { questions } = rig.snapshot(story);
    const old = questions.find(item => item.id === 'q1');
    expect(old?.withdrawn?.reason === 'Superseded by r1.' && !old.answer, 'q1 is ' + JSON.stringify(old) + '.');
    expect(questions.filter(item => !item.answer && !item.withdrawn).map(item => item.id).join() === 'r1', 'The open questions are ' + JSON.stringify(questions) + '.');
  });
  await rig.step('the owner answers the replacement, and the plan is recorded with no answer on the withdrawn question', async () => {
    await rig.decide({ story, type: 'answer', question: 'r1', answer: 1 });
    await rig.worker(story, 2, 'the plan', () => rig.event(story, 'plan'));
    const planned = rig.snapshot(story);
    expect(planned.phase === 'approval', 'The story is in ' + planned.phase + ', not approval.');
    expect(rig.history(story).filter(item => item.type === 'answer').length === 1, 'More than the owner\'s one answer was recorded.');
    expect(!planned.questions.find(item => item.id === 'q1').answer, 'The withdrawn question carries an answer.');
  });
}
