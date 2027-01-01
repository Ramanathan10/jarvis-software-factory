import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openStore } from '../../mission-console/store.mjs';
import { PR_VIEW_FIELDS, summarizePr, watchOnce } from '../../mission-console/watcher.mjs';
import { gh } from '../gh-stand-in.mjs';
import { closeMerged, toPublished } from '../merged-checks.mjs';
import { expect } from '../rig.mjs';

export const title = 'A pull request that merges with checks running closes its story; after a daemon restart one check fails and one passes, nobody is woken, and the owner marks the failure Seen';

const story = 'E2E-MERGED-CHECKS';
const url = 'https://github.com/e2e-owner/greetings/pull/1';
const head = 'a'.repeat(40);
const link = name => 'https://github.com/e2e-owner/greetings/actions/runs/1/job/' + name;
const checkRun = (name, conclusion) => ({
  __typename: 'CheckRun', workflowName: 'Tests', name, status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion: conclusion ?? '',
  completedAt: conclusion ? new Date().toISOString() : '0001-01-01T00:00:00Z', detailsUrl: link(name),
});

export async function run(rig) {
  rig.create(story);
  mkdirSync(rig.github, { recursive: true });
  const file = join(rig.github, 'pulls.json');
  const mergedAt = new Date().toISOString();
  const publish = (windows, ubuntu) => writeFileSync(file, JSON.stringify([{
    number: 1, url, title: 'E2E pull request', body: 'Body.', base: 'main', head: 'e2e', headAtOpen: head, draft: false, state: 'MERGED', origin: '', comments: [],
    checks: [checkRun('windows', windows), checkRun('ubuntu', ubuntu)], mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN', mergedAt,
  }]));
  const withStore = async action => {
    const store = openStore(rig.db);
    try {
      return await action(store, (type, input = {}) => {
        const { revision } = store.snapshot().find(item => item.id === story);
        return store.record({ story, type, revision, key: story + '-' + type + '-' + revision, ...input });
      });
    } finally {
      store.close();
    }
  };
  const poll = () => withStore(store => watchOnce(store, { readPr: async target => summarizePr(JSON.parse(gh(rig.github, ['pr', 'view', target, '--json', PR_VIEW_FIELDS]))) }));
  const states = () => Object.fromEntries((rig.snapshot(story).mergedChecks?.checks ?? []).map(item => [item.url.split('/').at(-1), item.state]));

  await rig.step('the pull request merges with both checks running, and the story closes', async () => {
    publish();
    await withStore((store, record) => {
      toPublished(record, url);
      record('retro-start', { detail: 'E2E retro.' });
    });
    await poll();
    await withStore((store, record) => {
      record('merged', { detail: 'E2E merged.' });
      record('handoff', { detail: 'E2E lessons.' });
      for (const event of store.pendingFor(story)) store.ack(event.seq);
    });
    expect(rig.snapshot(story).phase === 'closed', 'The story is in ' + rig.snapshot(story).phase + ', not closed.');
    expect(states().windows === 'running' && states().ubuntu === 'running', 'The checks are not followed: ' + JSON.stringify(states()));
    const named = rig.event(story, 'merged');
    expect(named.detail.includes('windows') && named.detail.includes(head.slice(0, 12)), 'The merge event does not name the checks: ' + named.detail);
  });
  await rig.step('after a daemon restart the watcher records one failure and one pass, and wakes nobody', async () => {
    await rig.restart();
    publish('FAILURE', 'SUCCESS');
    const changes = await poll();
    expect(changes.length === 0, 'The watcher reported news: ' + JSON.stringify(changes));
    expect(states().windows === 'failed' && states().ubuntu === 'passed', 'The results were not recorded: ' + JSON.stringify(states()));
    expect(rig.snapshot(story).phase === 'closed', 'The story was reopened.');
    await new Promise(resolve => setTimeout(resolve, rig.quietMs * 3));
    expect(rig.jarvisWakes(story).length === 0, 'Jarvis was woken for a check result.');
  });
  await rig.step('the owner marks the failure Seen, which delivers nothing', async () => {
    const recorded = await rig.decide({ story, type: 'checks-seen' });
    expect(recorded.seq, 'Seen was refused: ' + JSON.stringify(recorded));
    await new Promise(resolve => setTimeout(resolve, rig.quietMs * 3));
    expect(rig.jarvisWakes(story).length === 0, 'Jarvis was woken for Seen.');
    expect(rig.snapshot(story).phase === 'closed', 'Seen moved the story.');
  });
}
