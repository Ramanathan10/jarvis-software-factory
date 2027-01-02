import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openStore } from '../../mission-console/store.mjs';
import { summarizePr, watchOnce } from '../../mission-console/watcher.mjs';
import { gh } from '../gh-stand-in.mjs';
import { seed, slug, toPublishing } from '../routine-story.mjs';
import { expect } from '../rig.mjs';

export const title = 'A merge Hawkeye observes on a pull request with no tracker is recorded, and the retro worker starts, with no Jarvis turn';

const story = 'E2E-MERGED';
const url = 'https://github.com/' + slug + '/pull/1';

export async function run(rig) {
  writeFileSync(join(rig.home, 'profile.json'), JSON.stringify({ ...rig.profile, repos: { [slug]: { readiness: { tracker: 'none' } } } }));
  mkdirSync(rig.github, { recursive: true });
  writeFileSync(join(rig.github, 'pulls.json'), JSON.stringify([{ number: 1, url, title: 'E2E', body: 'E2E', base: 'main', head: 'e2e', headAtOpen: 'a'.repeat(40), draft: false, state: 'OPEN', origin: '', comments: [] }]));
  rig.create(story, { repo: slug });
  rig.playbook(story, { turns: [
    { role: 'coordinator', phase: 'retro', turn: 'first', steps: [
      { record: { type: 'question', question: 'lessons', prompt: 'Keep the E2E lesson?', options: ['Keep', 'Drop'], recommended: 0 } },
    ] },
  ] });
  await rig.step('a story waits in ci with its pull request open and no worker', () => {
    seed(rig, story, [...toPublishing, ['pr-opened', { url, detail: 'E2E pull request.' }]]);
    expect(rig.snapshot(story).phase === 'ci', 'The story is in ' + rig.snapshot(story).phase + '.');
  });
  await rig.step('the owner merges the pull request, and the retro worker starts', async () => {
    gh(rig.github, ['pr', 'merge', url]);
    const readPr = async target => summarizePr(JSON.parse(gh(rig.github, ['pr', 'view', target, '--json', 'url,state,headRefOid,statusCheckRollup'])));
    const store = openStore(rig.db);
    try {
      await watchOnce(store, { readPr });
    } finally {
      store.close();
    }
    await rig.worker(story, 1, 'the retro question', () => rig.snapshot(story).questions.some(item => item.id === 'lessons'));
  });
  await rig.step('the merge is recorded once, one retro worker was assigned, and Jarvis was never woken', () => {
    const merged = rig.history(story).filter(item => item.type === 'merged');
    expect(merged.length === 1 && merged[0].by === 'jarvis', 'The merge events are ' + JSON.stringify(merged) + '.');
    const assigned = rig.history(story).filter(item => item.type === 'assign-worker');
    expect(assigned.length === 1 && assigned[0].phase === 'retro', 'The assignments are ' + JSON.stringify(assigned.map(item => item.phase)) + '.');
    expect(!rig.jarvisWakes(story).length, 'Jarvis was woken ' + rig.jarvisWakes(story).length + ' times.');
  });
}
