import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openStore } from '../../mission-console/store.mjs';
import { expect } from '../rig.mjs';

export const title = 'A pull request cannot open while the diagram the approved plan asked for is undrawn: the publisher is refused, Rocket draws it, and then it opens';

const story = 'E2E-PLANNED-DIAGRAM';
const url = 'https://github.com/e2e-owner/greetings/pull/1';
const scope = 'E2E plan to pr-opened';

function seed(rig) {
  const store = openStore(rig.db);
  const record = (type, input = {}) => {
    const { revision } = store.snapshot().find(item => item.id === story);
    return store.record({ story, type, revision, key: story + '-seed-' + revision, ...input });
  };
  try {
    record('plan', { comparison: false, detail: 'E2E plan with an architecture diagram.', diagram: scope });
    record('approve');
    record('handoff', { detail: 'E2E tests ready.' });
    record('handoff', { detail: 'E2E red.', command: 'node --test' });
    record('handoff', { detail: 'E2E green.', command: 'node --test' });
    record('handoff', { detail: 'E2E gates.', command: 'node --test' });
    record('handoff', { detail: 'E2E mutation.', command: 'node --test' });
    record('handoff', { detail: 'E2E review.' });
    for (const event of store.pendingFor(story)) store.ack(event.seq);
  } finally {
    store.close();
  }
}

export async function run(rig) {
  rig.create(story);
  mkdirSync(rig.github, { recursive: true });
  writeFileSync(join(rig.github, 'pulls.json'), JSON.stringify([{
    number: 1, url, title: 'E2E pull request', body: 'Body.', base: 'main', head: 'e2e', headAtOpen: 'a'.repeat(40), draft: false, state: 'OPEN', origin: '', comments: [],
  }]));
  rig.playbook(story, { turns: [
    { role: 'watcher', phase: 'publishing', turn: 'first', worker: 1, steps: [
      { record: { type: 'release-worker', detail: 'E2E publisher skips the diagram.' } },
      { refused: { type: 'pr-opened', url, detail: 'Pull request opened.' }, match: 'Record diagram-start' },
      { record: { type: 'diagram-start', detail: scope } },
    ] },
    { role: 'diagrammer', phase: 'diagram', turn: 'first', steps: [
      { record: { type: 'release-worker', detail: 'E2E diagram drawn.' } },
      { record: { type: 'handoff', detail: 'E2E architecture diagram.' } },
    ] },
    { role: 'watcher', phase: 'publishing', turn: 'first', worker: 3, steps: [
      { record: { type: 'release-worker', detail: 'E2E publisher is idle.' } },
      { record: { type: 'pr-opened', url, detail: 'Pull request opened.' } },
    ] },
    { role: 'watcher', phase: 'ci', turn: 'first', steps: [{ record: { type: 'activity', detail: 'E2E watching the pull request checks.' } }] },
  ] });

  await rig.step('a story whose plan asked for a diagram is in publishing with none drawn', async () => {
    seed(rig);
    const seeded = rig.snapshot(story);
    expect(seeded.phase === 'publishing' && !seeded.diagram, 'The story is in ' + seeded.phase + ' with diagram ' + JSON.stringify(seeded.diagram) + '.');
  });
  await rig.step('the publisher\'s pr-opened is refused naming diagram-start, and it starts the diagram', async () => {
    await rig.start(story, 'You are the scripted publisher for story ' + story + '.');
    await rig.worker(story, 1, 'diagram-start after the refused pr-opened', () => rig.event(story, 'diagram-start'));
    expect(!rig.event(story, 'pr-opened'), 'pr-opened was recorded before the diagram was drawn.');
  });
  await rig.step('Rocket draws the diagram, and the next publisher\'s pr-opened reaches ci', async () => {
    await rig.until('the pull request to be recorded', () => rig.event(story, 'pr-opened'), 120000);
    const drawn = rig.event(story, 'handoff', item => /E2E architecture diagram/.test(item.detail));
    const opened = rig.event(story, 'pr-opened');
    expect(drawn && drawn.seq < opened.seq, 'The pull request was recorded before Rocket handed off the diagram.');
    expect(rig.snapshot(story).phase === 'ci' && rig.snapshot(story).pr === url, 'The story is in ' + rig.snapshot(story).phase + ' with pr ' + rig.snapshot(story).pr + '.');
    await rig.until('the ci watcher to report', () => rig.event(story, 'activity', item => /E2E watching/.test(item.detail)), 60000);
    await rig.until('the ci watcher\'s turn to end', () => !rig.snapshot(story).worker?.turn);
  });
}
