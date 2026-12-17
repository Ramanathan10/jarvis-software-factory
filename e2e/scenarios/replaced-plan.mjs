import { openStore } from '../../mission-console/store.mjs';
import { expect } from '../rig.mjs';

export const title = 'Approval and feedback belong to the displayed plan, even after unrelated activity';

const story = 'E2E-PLAN';

export async function run(rig) {
  rig.create(story);
  const first = rig.record(story, 'plan', { detail: 'Export selected rows.', comparison: false });
  rig.record(story, 'plan-feedback', { note: 'Add the comparison.' });
  const next = rig.record(story, 'plan', { detail: 'Export selected rows.', comparison: true });
  rig.record(story, 'assign-worktree', { branch: 'e2e', worktree: rig.snapshot(story).worktree });
  const store = openStore(rig.db);
  try {
    for (const event of store.pendingFor(story)) store.ack(event.seq);
  } finally {
    store.close();
  }
  rig.playbook(story, { turns: [
    { role: 'tester', phase: 'testing', turn: 'first', steps: [
      { ack: ['approve'] },
      { record: { type: 'question', question: 'scope', prompt: 'Which test?', options: ['All', 'Selected'], recommended: 0 } },
    ] },
  ] });
  await rig.step('the old reader can neither approve nor comment on the new plan', async () => {
    const origin = 'http://127.0.0.1:' + rig.port;
    for (const event of [{ type: 'approve' }, { type: 'plan-feedback', note: 'Wrong plan.' }]) {
      const response = await fetch(origin + '/api/decision', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ story, ...event, planSeq: first.seq, revision: rig.snapshot(story).revision }),
      });
      expect(response.status === 409 && /plan changed/i.test((await response.json()).error), 'Stale ' + event.type + ' returned ' + response.status);
    }
    expect(rig.snapshot(story).planSeq === next.seq, 'The old reader altered the pending plan.');
  });
  await rig.step('a worktree update does not stop approval of the displayed plan or the test author kickoff', async () => {
    const approval = await rig.decide({ story, type: 'approve', planSeq: next.seq, revision: next.revision });
    await rig.worker(story, 1, 'the test author question', () => rig.event(story, 'question'));
    await rig.until('the test turn to end', () => rig.turnsEnded(story, 1));
    expect(rig.acknowledged(story, approval.seq), 'The tester never acknowledged the decision.');
  });
}
