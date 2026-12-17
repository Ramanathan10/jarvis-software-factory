import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore } from '../../mission-console/store.mjs';
import { expect } from '../rig.mjs';

export const title = 'A story approved before the choice moved to the plan still stops at the comparison choice; recording it starts exactly one publisher turn and leaves no comparison choice pending';

const story = 'E2E-LEGACY-CHOICE';
const url = 'https://github.com/e2e-owner/greetings/pull/1';

function withoutRecordedChoice(rig) {
  const raw = new DatabaseSync(rig.db);
  try {
    const row = raw.prepare('SELECT state FROM stories WHERE id = ?').get(story);
    const state = JSON.parse(row.state);
    delete state.comparisonRequested;
    raw.prepare('UPDATE stories SET state = ? WHERE id = ?').run(JSON.stringify(state), story);
  } finally {
    raw.close();
  }
}

function seedToComparisonChoice(rig) {
  const store = openStore(rig.db);
  const record = (type, input = {}) => {
    const { revision } = store.snapshot().find(item => item.id === story);
    return store.record({ story, type, revision, key: story + '-seed-' + revision, ...input });
  };
  try {
    record('plan', { comparison: true, detail: 'E2E plan approved before the choice moved to the plan.' });
    record('approve');
    record('handoff', { detail: 'E2E tests ready.' });
    record('handoff', { detail: 'E2E red.', command: 'node --test' });
    record('handoff', { detail: 'E2E green.', command: 'node --test' });
    record('handoff', { detail: 'E2E gates.', command: 'node --test' });
    record('handoff', { detail: 'E2E mutation.', command: 'node --test' });
    for (const event of store.pendingFor(story)) store.ack(event.seq);
  } finally {
    store.close();
  }
  withoutRecordedChoice(rig);
  const after = openStore(rig.db);
  try {
    const { revision } = after.snapshot().find(item => item.id === story);
    after.record({ story, type: 'handoff', revision, key: story + '-seed-review', detail: 'E2E review.' });
  } finally {
    after.close();
  }
}

export async function run(rig) {
  rig.create(story);
  mkdirSync(rig.github, { recursive: true });
  writeFileSync(join(rig.github, 'pulls.json'), JSON.stringify([{
    number: 1, url, title: 'E2E pull request', body: 'Body.', base: 'main', head: 'e2e', headAtOpen: 'a'.repeat(40), draft: false, state: 'OPEN', origin: '', comments: [],
  }]));
  rig.playbook(story, { next: 'You are the scripted publisher for story ' + story + '.', turns: [
    { role: 'watcher', phase: 'publishing', turn: 'first', steps: [
      { record: { type: 'release-worker', detail: 'E2E publisher is idle.' } },
      { record: { type: 'pr-opened', url, detail: 'Pull request opened.' } },
    ] },
    { role: 'watcher', phase: 'ci', turn: 'first', steps: [{ record: { type: 'activity', detail: 'E2E watching the pull request checks.' } }] },
  ] });

  await rig.step('a story with no recorded choice leaves review for the comparison choice', async () => {
    seedToComparisonChoice(rig);
    const seeded = rig.snapshot(story);
    expect(seeded.phase === 'comparison-choice', 'The story is in ' + seeded.phase + ', not comparison-choice.');
    expect(seeded.comparisonRequested === undefined, 'The story has a recorded choice: ' + seeded.comparisonRequested + '.');
  });
  await rig.step('the owner declines before-and-after and the story moves to publishing', async () => {
    rig.record(story, 'comparison-choice', { run: false, detail: 'The profile says never.' });
    const now = rig.snapshot(story);
    expect(now.phase === 'publishing' && now.comparisonRequested === false, 'The story is in ' + now.phase + ' with choice ' + now.comparisonRequested + '.');
  });
  await rig.step('exactly one publisher turn runs and opens the pull request', async () => {
    await rig.until('the pull request to be recorded', () => rig.event(story, 'pr-opened'), 120000);
    await rig.until('the ci watcher to report', () => rig.event(story, 'activity', item => /E2E watching/.test(item.detail)), 60000);
    await rig.until('the ci watcher\'s turn to end', () => !rig.snapshot(story).worker?.turn);
    const turns = rig.history(story).filter(item => item.type === 'turn-started' && item.phase === 'publishing');
    expect(turns.length === 1, 'Expected one worker turn in publishing, found ' + turns.length + '.');
    expect(rig.snapshot(story).phase === 'ci' && rig.snapshot(story).pr === url, 'The story is in ' + rig.snapshot(story).phase + ' with pr ' + rig.snapshot(story).pr + '.');
  });
  await rig.step('no comparison choice is left pending', async () => {
    const choices = rig.history(story).filter(item => item.type === 'comparison-choice');
    expect(choices.length === 1, 'Expected one comparison-choice, found ' + choices.length + '.');
    const stale = choices.filter(item => !rig.acknowledged(story, item.seq));
    expect(!stale.length, 'The comparison choice (seq ' + stale.map(item => item.seq).join(', ') + ') is still pending.');
  });
}
