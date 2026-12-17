import { expect } from '../rig.mjs';

export const title = 'A start and a deliver issued while a turn of the story is still running reply queued within seconds instead of holding the reply, a repeat start is refused as already queued, and the daemon assigns the worker and delivers the answer once when the turn ends';

const story = 'E2E-QUEUED-START';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const holds = ms => ({ run: ['node', '-e', 'setTimeout(() => {}, ' + ms + ')'] });

export async function run(rig) {
  const heldFor = rig.quietMs * 12;
  rig.create(story, { scouted: false });
  rig.playbook(story, { next: 'You are the planner for story ' + story + '.',
    jarvis: [{ wake: 1, steps: [{ ack: ['release-worker', 'handoff', 'question'] }] }],
    turns: [
      { role: 'scout', phase: 'scout', turn: 'first', steps: [
        { record: { type: 'release-worker', detail: 'Scout finished.' } },
        { record: { type: 'handoff', detail: 'E2E context pack ready.' } },
        { record: { type: 'draft-plan', detail: 'E2E working plan from the scout.' } },
        { record: { type: 'question', question: 'color', prompt: 'Which color?', options: ['red', 'blue'], recommended: 0 } },
        holds(heldFor),
      ] },
      { role: 'planner', phase: 'planning', turn: 'first', steps: [
        { record: { type: 'activity', detail: 'E2E planner staffed' } },
        holds(rig.quietMs * 8),
      ] },
      { role: 'planner', phase: 'planning', turn: 'resumed', steps: [
        { record: { type: 'activity', detail: 'E2E planner received: {{answer:color}}' } },
        { ack: ['answer'] },
      ] },
    ] });
  await rig.step(rig.harness + ' starts a scout that releases and keeps running, so a turn of the story is still running', async () => {
    await rig.start(story, 'You are the scripted scout for story ' + story + '.');
    await rig.until('the scout to release and ask', () => rig.event(story, 'question') && rig.snapshot(story).releasedWorker?.turn);
    expect(!rig.snapshot(story).worker, 'The scout is still assigned.');
    expect(rig.snapshot(story).releasedWorker?.turn, 'The released scout has no running turn, so the run cannot show the bug.');
  });
  const scoutPid = rig.snapshot(story).releasedWorker.turn.pid;
  await rig.step('a start replies queued within a few quiet periods, naming the running turn, and the turn is still running', async () => {
    const began = Date.now();
    const reply = await rig.start(story, 'You are the planner for story ' + story + '.');
    const took = Date.now() - began;
    expect(reply.queued === true && reply.behind?.pid === scoutPid, 'start replied ' + JSON.stringify(reply) + ', not queued behind ' + scoutPid + '.');
    expect(took < rig.quietMs * 4, 'start took ' + took + ' ms to reply, so it held the reply.');
    expect(!rig.processEnded(scoutPid), 'The scout turn had ended before start replied.');
    expect(!rig.snapshot(story).worker, 'The planner was assigned before the turn ended.');
  });
  await rig.step('a second start is refused as already queued and launches nothing', async () => {
    const refused = await rig.start(story, 'You are another planner for story ' + story + '.').then(() => 'started', error => error.message);
    expect(/already queued behind the running turn/.test(refused) && /This kickoff was not used/.test(refused), 'The second start was ' + refused + '.');
    expect(rig.history(story).filter(item => item.type === 'assign-worker').length === 1, 'Only the scout was assigned; a worker was assigned for the refused start.');
  });
  await rig.step('when the turn ends the daemon assigns the planner and its turn runs', async () => {
    const assigned = await rig.until('the planner to be assigned', () => rig.event(story, 'assign-worker', item => item.worker?.role === 'planner'), heldFor + 60000);
    expect(rig.processEnded(scoutPid), 'The planner was assigned while the scout turn ran.');
    await rig.worker(story, 2, 'the planner staffed', () => rig.event(story, 'activity', item => /E2E planner staffed/.test(item.detail) && item.seq > assigned.seq));
  });
  const answer = await rig.step('the owner answers while the planner turn runs, and deliver reports it queued at once', async () => {
    const recorded = await rig.decide({ story, type: 'answer', question: 'color', answer: 1, revision: rig.snapshot(story).revision });
    await sleep(rig.quietMs);
    expect(rig.snapshot(story).worker?.turn, 'The planner turn ended before deliver, so this run cannot show the bug.');
    const began = Date.now();
    const reply = await rig.deliver(story);
    expect(reply.told === 'queued' && reply.seqs.includes(recorded.seq), 'deliver replied ' + JSON.stringify(reply) + ', not queued with the answer.');
    expect(Date.now() - began < rig.quietMs * 4, 'deliver held the reply.');
    return recorded;
  });
  await rig.step('after the turn ends the answer reaches the planner once, which acknowledges it', async () => {
    const received = await rig.until('the planner acting on the answer', () => rig.event(story, 'activity', item => /E2E planner received: blue/.test(item.detail)), rig.quietMs * 20);
    await rig.until('the acknowledgement', () => rig.acknowledged(story, answer.seq));
    await rig.until('the end of the resumed turn', () => rig.turnsEnded(story, 3));
    const planner = rig.history(story).filter(item => item.type === 'assign-worker').at(-1).worker.session ?? received.worker.session;
    const resumes = rig.calls().filter(call => call.session === planner && call.actor !== 'jarvis').length;
    expect(resumes === 2, 'The planner session ran ' + resumes + ' turns, not a kickoff and one resumed turn.');
  });
}
