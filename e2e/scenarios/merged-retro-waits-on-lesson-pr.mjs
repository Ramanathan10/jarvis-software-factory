import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openStore } from '../../mission-console/store.mjs';
import { PR_VIEW_FIELDS, summarizePr, watchOnce } from '../../mission-console/watcher.mjs';
import { gh } from '../gh-stand-in.mjs';
import { expect } from '../rig.mjs';

export const title = 'A merged retro records its lesson PR and waits in lessons with no worker and no owner question; the watcher reads the lesson PR, its merge wakes Jarvis, and Jarvis closes the story';

const story = 'E2E-LESSONS';
const main = 'https://github.com/e2e-owner/greetings/pull/1';
const lesson = 'https://github.com/e2e-owner/greetings/pull/2';
const head = 'a'.repeat(40);
const pull = (number, url, state) => ({
  number, url, title: 'E2E pull request ' + number, body: 'Body.', base: 'main', head: 'e2e-' + number, headAtOpen: head, draft: false, state, origin: '', comments: [],
  checks: [{ __typename: 'CheckRun', name: 'Tests', status: 'COMPLETED', conclusion: 'SUCCESS' }], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
});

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
    record('merged', { detail: 'E2E merged.', by: 'jarvis' });
    for (const event of store.pendingFor(story)) store.ack(event.seq);
  } finally {
    store.close();
  }
}

const readPr = rig => async target => summarizePr(JSON.parse(gh(rig.github, ['pr', 'view', target, '--json', PR_VIEW_FIELDS])));

export async function run(rig) {
  rig.create(story);
  mkdirSync(rig.github, { recursive: true });
  const file = join(rig.github, 'pulls.json');
  writeFileSync(file, JSON.stringify([pull(1, main, 'MERGED'), pull(2, lesson, 'OPEN')]));
  rig.playbook(story, {
    turns: [
      { role: 'coordinator', phase: 'retro', turn: 'first', steps: [
        { record: { type: 'activity', detail: 'E2E opened the lesson PR.' } },
        { record: { type: 'lesson-pr', url: lesson } },
        { record: { type: 'release-worker', detail: 'E2E lesson PR opened.' } },
      ] },
    ],
    jarvis: [
      { wake: 1, steps: [
        { record: { type: 'handoff', detail: 'E2E lessons are in ' + lesson + '.' } },
        { ack: ['lesson-pr', 'release-worker'] },
      ] },
      { wake: 2, steps: [
        { record: { type: 'handoff', detail: 'E2E the lesson PR merged.' } },
        { ack: ['pr-observed'] },
      ] },
    ],
  });
  await rig.step('a story whose PR merged is in its retro, and the retro worker records the lesson PR and releases', async () => {
    seed(rig);
    const held = rig.snapshot(story);
    expect(held.phase === 'retro' && held.retro?.mergedAt, 'The story is in ' + held.phase + ', not in a merged retro.');
    await rig.start(story, 'You are the scripted retro worker for story ' + story + '.');
    await rig.worker(story, 1, 'the lesson PR', () => rig.event(story, 'lesson-pr'));
    await rig.until('the retro worker to release', () => rig.event(story, 'release-worker'));
  });
  await rig.step('Jarvis records the closing handoff and the story waits in lessons with no worker and no owner question', async () => {
    await rig.until('the story to reach lessons', () => rig.snapshot(story).phase === 'lessons', 60000);
    await new Promise(resolve => setTimeout(resolve, rig.quietMs * 4));
    const waiting = rig.snapshot(story);
    expect(waiting.phase === 'lessons' && !waiting.worker, 'The story is in ' + waiting.phase + ' with worker ' + waiting.worker?.role + '.');
    expect(waiting.retro.lessonPrs?.length === 1 && waiting.retro.lessonPrs[0].url === lesson, 'The lesson PR was not recorded on the story: ' + JSON.stringify(waiting.retro));
    expect(!waiting.questions.some(question => !question.answer), 'The story asked the owner while it waits: ' + JSON.stringify(waiting.questions));
    expect(rig.jarvisWakes(story).length === 1, 'Jarvis was woken ' + rig.jarvisWakes(story).length + ' times while the story waits on its lesson PR.');
  });
  await rig.step('the watcher reads the lesson PR, ignores the quiet poll, and reports its merge', async () => {
    const store = openStore(rig.db);
    try {
      const quiet = await watchOnce(store, { readPr: readPr(rig) });
      expect(quiet.length === 0, 'The watcher reported a change for an open, unchanged lesson PR: ' + JSON.stringify(quiet));
      const pulls = JSON.parse(readFileSync(file, 'utf8'));
      writeFileSync(file, JSON.stringify(pulls.map(item => item.url === lesson ? { ...item, state: 'MERGED' } : item)));
      const changes = await watchOnce(store, { readPr: readPr(rig) });
      expect(changes.length === 1 && changes[0].story === story && changes[0].status === 'merged', 'The watcher did not report the lesson merge: ' + JSON.stringify(changes));
    } finally {
      store.close();
    }
    const seen = rig.event(story, 'pr-observed', item => item.observation?.status === 'merged');
    expect(seen?.url === lesson && seen.observation?.status === 'merged', 'The wake does not carry the lesson PR: ' + JSON.stringify(seen));
  });
  await rig.step('Jarvis is woken by the merge and closes the story', async () => {
    await rig.until('the story to close', () => rig.snapshot(story).phase === 'closed', 60000);
    const closed = rig.snapshot(story);
    expect(closed.retro.lessonPrs.length === 1 && closed.retro.completedAt, 'The retro is not complete: ' + JSON.stringify(closed.retro));
    expect(rig.jarvisWakes(story).length === 2, 'Jarvis was woken ' + rig.jarvisWakes(story).length + ' times, not twice.');
  });
}
