import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openStore } from '../../mission-console/store.mjs';
import { expect } from '../rig.mjs';

export const title = 'A comment on a lesson PR wakes Jarvis, who starts a retro worker; the worker asks the owner an lpr- question and keeps the story in lessons; the owner\'s answer resumes the same session, which replies and releases';

const story = 'E2E-LPRQ';
const main = 'https://github.com/e2e-owner/greetings/pull/1';
const lesson = 'https://github.com/e2e-owner/greetings/pull/2';
const head = 'a'.repeat(40);
const question = 'lpr-2-1-1';

function seed(rig) {
  const store = openStore(rig.db);
  const record = (type, input = {}) => {
    const { revision } = store.snapshot().find(item => item.id === story);
    return store.record({ story, type, revision, key: story + '-seed-' + revision, ...input });
  };
  try {
    record('plan', { comparison: false, detail: 'E2E plan.' });
    record('approve');
    for (const detail of ['E2E tests ready.', 'E2E red.', 'E2E green.', 'E2E gates.', 'E2E mutation.', 'E2E review.']) {
      record('handoff', { detail, ...(/red|green|gates|mutation/.test(detail) ? { command: 'node --test' } : {}) });
    }
    record('pr-opened', { url: main });
    record('retro-start', { detail: 'E2E retro.' });
    record('merged', { detail: 'E2E merged.', by: 'jarvis' });
    for (const event of store.pendingFor(story)) store.ack(event.seq);
  } finally {
    store.close();
  }
}

export async function run(rig) {
  let askedSession;
  rig.create(story);
  mkdirSync(rig.github, { recursive: true });
  writeFileSync(join(rig.github, 'pulls.json'), JSON.stringify([]));
  rig.playbook(story, {
    turns: [
      { role: 'coordinator', phase: 'retro', turn: 'first', steps: [
        { record: { type: 'lesson-pr', url: lesson } },
        { record: { type: 'release-worker', detail: 'E2E lesson PR opened.' } },
      ] },
      { role: 'coordinator', phase: 'lessons', turn: 'first', steps: [
        { record: { type: 'question', question, prompt: 'Lesson PR 2: reword the setup lesson?', options: ['Reword it', 'Leave it'], recommended: 0 } },
      ] },
      { role: 'coordinator', phase: 'lessons', turn: 'resumed', steps: [
        { record: { type: 'activity', detail: 'E2E answer received: {{answer:' + question + '}}', posted: ['e2e-thread-1'], url: lesson } },
        { ack: ['answer'] },
        { record: { type: 'release-worker', detail: 'E2E lesson PR comment handled: {{answer:' + question + '}}' } },
      ] },
    ],
    jarvis: [
      { wake: 1, steps: [
        { record: { type: 'handoff', detail: 'E2E lessons are in ' + lesson + '.' } },
        { ack: ['lesson-pr', 'release-worker'] },
      ] },
      { wake: 3, steps: [{ ack: ['release-worker', 'pr-observed'] }] },
    ],
  });
  await rig.step('a merged retro records its lesson PR, and Jarvis moves the story to lessons with no worker', async () => {
    seed(rig);
    await rig.start(story, 'You are the scripted retro worker for story ' + story + '.');
    await rig.worker(story, 1, 'the lesson PR', () => rig.event(story, 'lesson-pr'));
    await rig.until('the story to reach lessons', () => rig.snapshot(story).phase === 'lessons', 60000);
    await rig.until('the retro worker to be released', () => !rig.snapshot(story).worker);
    await new Promise(resolve => setTimeout(resolve, rig.quietMs * 4));
    const waiting = rig.snapshot(story);
    expect(waiting.phase === 'lessons' && !waiting.worker, 'The story is in ' + waiting.phase + ' with worker ' + waiting.worker?.role + '.');
  });
  await rig.step('a review comment on the lesson PR wakes Jarvis, who starts one retro worker, which asks the owner an lpr- question', async () => {
    const store = openStore(rig.db);
    try {
      const { revision } = store.snapshot().find(item => item.id === story);
      store.record({ story, type: 'pr-observed', revision, key: story + '-comment', url: lesson, observation: { head, status: 'passed', failedCount: 0, failures: [], review: { approvals: [], changesRequested: [], unresolved: 1, earlier: 0, more: false, keys: ['e2e-thread-1'], items: [{ key: 'e2e-thread-1', kind: 'thread', author: 'reviewer', bot: false, excerpt: 'Reword this lesson.', url: lesson + '#discussion_r1' }] } } });
    } finally {
      store.close();
    }
    await rig.worker(story, 2, 'the lesson PR question', () => rig.event(story, 'question', item => /reword the setup lesson/.test(item.detail)));
    await rig.until('the end of the second turn', () => rig.turnsEnded(story, 2));
    const asked = rig.snapshot(story);
    askedSession = asked.worker?.session;
    expect(askedSession, 'The asking worker has no session: ' + JSON.stringify(asked.worker));
    expect(asked.phase === 'lessons' && asked.worker, 'The retro worker is not assigned in lessons: ' + asked.phase + ' ' + JSON.stringify(asked.worker));
    expect(asked.questions.some(item => item.id === question && !item.answer), 'The lpr- question is not open.');
    expect(rig.history(story).filter(item => item.type === 'assign-worker' && item.phase === 'lessons').length === 1, 'Not exactly one retro worker was assigned in lessons.');
  });
  await rig.step('the closing handoff is refused while the lpr- question is open', () => {
    const store = openStore(rig.db);
    try {
      const { revision } = store.snapshot().find(item => item.id === story);
      let message = '';
      try {
        store.record({ story, type: 'handoff', revision, key: story + '-closing-refused', detail: 'E2E closing too early.', by: 'jarvis' });
      } catch (error) {
        message = error.message;
      }
      expect(message === 'The story has open questions.', 'The closing handoff was not refused for the open question: ' + JSON.stringify(message));
    } finally {
      store.close();
    }
  });
  await rig.step('the owner answers, the same session replies in the thread and releases, and the story stays in lessons', async () => {
    await rig.decide({ story, type: 'answer', question, answer: 0 });
    const acted = await rig.worker(story, 3, 'acting on the answer', () => rig.event(story, 'activity', item => /E2E answer received: Reword it/.test(item.detail)));
    expect(acted.worker.session === askedSession, 'A different session acted on the answer.');
    const entry = rig.snapshot(story).retro.lessonPrs.find(item => item.url === lesson);
    expect(entry?.posted?.includes('e2e-thread-1'), 'The reply is not on the posted list of the lesson PR: ' + JSON.stringify(entry));
    await rig.until('the retro worker to release', () => rig.event(story, 'release-worker', item => /lesson PR comment handled/.test(item.detail)));
    await rig.until('the worker to be released', () => !rig.snapshot(story).worker);
    await new Promise(resolve => setTimeout(resolve, rig.quietMs * 4));
    const waiting = rig.snapshot(story);
    expect(waiting.phase === 'lessons' && !waiting.worker, 'The story is in ' + waiting.phase + ' with worker ' + waiting.worker?.role + '.');
    expect(rig.history(story).filter(item => item.type === 'assign-worker' && item.phase === 'lessons').length === 1, 'Not exactly one retro worker was assigned in lessons.');
  });
}
