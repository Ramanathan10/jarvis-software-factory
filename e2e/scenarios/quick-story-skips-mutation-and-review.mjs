import { expect } from '../rig.mjs';

export const title = 'A plan approved as Quick goes from gates to publishing, and a gates handoff with failed tests is refused';

const story = 'E2E-QUICK';

export async function run(rig) {
  rig.create(story);
  const plan = rig.record(story, 'plan', { detail: 'Fix a typo.', comparison: false });
  rig.playbook(story, { turns: [
    { role: 'tester', phase: 'testing', turn: 'first', steps: [
      { ack: ['approve'] },
      { record: { type: 'release-worker', detail: 'E2E tests ready.' } },
    ] },
  ] });
  const origin = 'http://127.0.0.1:' + rig.port;
  const approve = rigor => ({ story, type: 'approve', rigor, planSeq: plan.seq, revision: rig.snapshot(story).revision });
  const move = (type, fields) => rig.record(story, type, { by: 'jarvis', ...fields });
  await rig.step('the console refuses a rigor it does not know', async () => {
    const response = await fetch(origin + '/api/decision', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(approve('fast')),
    });
    const refusal = (await response.json()).error;
    expect(response.status === 400 && /full or quick/.test(refusal), 'The unknown rigor returned ' + response.status + ': ' + refusal);
    expect(rig.snapshot(story).phase === 'approval', 'The refused approval moved the story to ' + rig.snapshot(story).phase + '.');
  });
  await rig.step('the console records a Quick approval', async () => {
    await rig.decide(approve('quick'));
    await rig.until('the test author turn to end', () => rig.turnsEnded(story, 1));
    expect(rig.snapshot(story).rigor === 'quick', 'The story rigor is ' + rig.snapshot(story).rigor + '.');
  });
  await rig.step('a gates handoff with a failed test is refused and one with none reaches publishing', async () => {
    for (const detail of ['Tests.', 'Red.', 'Green.']) move('handoff', { detail, command: 'node --test' });
    let refusal = '';
    try {
      move('handoff', { detail: 'Gates.', command: 'node --test', counts: { passed: 4, failed: 1 } });
    } catch (error) {
      refusal = error.message;
    }
    expect(/1 failed on the quick gate/.test(refusal), 'The failed gate was not refused: ' + (refusal || 'it was accepted'));
    move('handoff', { detail: 'Gates.', command: 'node --test', counts: { passed: 5, failed: 0 } });
    expect(rig.snapshot(story).phase === 'publishing', 'The story is in ' + rig.snapshot(story).phase + ', not publishing.');
  });
}
