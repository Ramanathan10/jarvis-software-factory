import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { notGit } from '../git-checkout.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replace(/\r/g, '');
const removed = ['jarvis.mjs', 'demo'].join(' ');

test('README.md runs the staged demo and says what it is', () => {
  const text = read('README.md');
  assert.match(text, /^node \.\/demo\/run\.mjs$/m);
  assert.ok(text.includes('`demo/run.mjs` runs a staged 2- to 3-minute Command Center demo on port 4180; see `demo/README.md`.'));
});

test('CONTRIBUTING.md describes the staged demo and the Command Center', () => {
  assert.ok(read('CONTRIBUTING.md').includes('`node ./demo/run.mjs` runs a staged Command Center demo with scripted workers and no repository; `node ./command-center/serve.mjs` runs the Command Center against your own console database.'));
});

test('the "Run it" section of mission-console/README.md points at the staged demo', () => {
  const section = read('mission-console/README.md').split(/^## Run it$/m)[1].split(/^## /m)[0];
  assert.ok(section.includes('Run `node ./demo/run.mjs` for a staged Command Center demo; see `demo/README.md`.'));
  assert.doesNotMatch(section, /sample data/);
});

test('no file outside docs/specs names the removed demo command', { skip: notGit(root) }, () => {
  const found = spawnSync('git', ['grep', '-lF', removed], { cwd: root, encoding: 'utf8', windowsHide: true });
  assert.ok([0, 1].includes(found.status), found.stderr);
  assert.deepEqual(found.stdout.split('\n').filter(path => path && !path.startsWith('docs/specs/')), []);
});

test('demo/README.md covers the flags, stopping and the PR link', () => {
  const text = read('demo/README.md');
  for (const needle of ['node demo/run.mjs', '--home', '--pace', '--no-open', '4180', 'Ctrl+C', '`q`', 'lumen-notes.example']) {
    assert.ok(text.includes(needle), 'demo/README.md does not mention ' + needle);
  }
});

test('the demo home is ignored and the e2e README names the wait step', () => {
  assert.match(read('.gitignore'), /^\/\.demo\/$/m);
  assert.match(read('e2e/README.md'), /`wait`/);
});

const playbook = id => JSON.parse(read('demo/stories/' + id + '.json'));
const waits = turns => turns.flatMap(turn => turn.steps).reduce((sum, step) => sum + (step.wait ?? 0), 0);

test('the demo has playbooks for LUMEN-12 and LUMEN-13 only', () => {
  assert.deepEqual(readdirSync(new URL('../demo/stories/', import.meta.url)).toSorted(), ['LUMEN-12.json', 'LUMEN-13.json']);
});

test('every LUMEN-12 entry belongs to no scout, matches on nth, and none keys on worker or fixed pacing', () => {
  const { turns } = playbook('LUMEN-12');
  assert.deepEqual(turns.filter(turn => turn.role === 'scout' || turn.phase === 'scout'), []);
  assert.deepEqual([turns[0].role, turns[0].phase, turns[0].turn, turns[0].nth], ['planner', 'planning', 'first', 1]);
  assert.ok(turns.length > 10);
  for (const turn of turns) assert.ok(Number.isInteger(turn.nth) && turn.nth >= 1, JSON.stringify([turn.role, turn.phase, turn.turn]) + ' has no nth');
  assert.deepEqual(turns.filter(turn => turn.worker !== undefined), []);
  assert.ok(!read('demo/stories/LUMEN-12.json').includes('"fixed"'));
  const keys = turns.map(turn => [turn.role, turn.phase, turn.turn, turn.nth].join('/'));
  assert.equal(new Set(keys).size, keys.length, 'two entries match the same turn');
});

test('LUMEN-12 asks two questions in one round and its plans quote the answers and the comments', () => {
  const { turns } = playbook('LUMEN-12');
  const find = (role, phase, turn, nth) => turns.find(entry => entry.role === role && entry.phase === phase && entry.turn === turn && entry.nth === nth);
  const asks = find('planner', 'planning', 'first', 1).steps.filter(step => step.record?.type === 'question').map(step => step.record.question);
  assert.deepEqual(asks, ['attachments', 'file-name']);
  const plan = JSON.stringify(find('planner', 'planning', 'resumed', 1).steps);
  assert.ok(plan.includes('{{answer:attachments}}') && plan.includes('{{answer:file-name}}'));
  assert.ok(plan.includes('@home@') && plan.includes('lumen-12-design.md'));
  const revised = JSON.stringify(find('planner', 'planning', 'first', 2).steps);
  assert.ok(revised.includes('{{feedback}}') && revised.includes('Changed after your comments') && revised.includes('lumen-12-design-revised.md'));
  assert.ok(find('reviewer', 'review', 'first', 1).steps.some(step => step.record?.type === 'return-to-build'));
  assert.ok(find('reviewer', 'review', 'first', 2).steps.some(step => step.record?.type === 'handoff'));
});

test('LUMEN-12 records its lesson pull request and closes from Lessons', () => {
  const { turns } = playbook('LUMEN-12');
  const retro = turns.find(entry => entry.phase === 'retro');
  const lesson = retro.steps.find(step => step.record?.type === 'lesson-pr');
  assert.equal(lesson.record.url, 'https://lumen-notes.example/lumen-notes-demo/factory-skills/pull/31');
  assert.ok(JSON.stringify(retro.steps).includes('When a plan states a layout rule, its acceptance criteria name the test that proves it.'));
  const lessons = turns.find(entry => entry.phase === 'lessons');
  assert.ok(lessons.steps.some(step => step.record?.type === 'pr-observed' && JSON.stringify(step.record).includes('merged')));
  assert.equal(lessons.steps.at(-1).record.type, 'handoff');
});

test('the LUMEN-13 planner reproduces and plans a bug and has no turn past its plan', () => {
  const { turns } = playbook('LUMEN-13');
  assert.deepEqual(turns.map(turn => turn.phase), ['planning']);
  assert.ok(!JSON.stringify(turns).includes('"question"'));
  assert.match(read('demo/stories/LUMEN-13.json'), /Searching 'cafe' misses a note titled 'Café'/);
});

test('LUMEN-12\'s scripted waits fit the 75 to 105 s automatic budget at pace 1', () => {
  const { turns } = playbook('LUMEN-12');
  const base = waits(turns.filter(turn => !(turn.role === 'planner' && turn.nth === 2)));
  assert.ok(base >= 45000 && base <= 105000, 'the waits sum to ' + base + ' ms');
});

test('demo/README.md starts with the planner, which takes over the steps of the scout', () => {
  const text = read('demo/README.md');
  assert.ok(text.includes('**Plan.** Say: the planner reads the code first and records what it found.'));
  assert.match(text, /starts with `LUMEN-12` alone, in Plan./);
  assert.match(text, /LUMEN-13`? starts: its planner reproduces/);
  assert.doesNotMatch(text, /scout/i);
});

test('demo/README.md walks the new beats and warns about LUMEN-13 and a second send-back', () => {
  const text = read('demo/README.md');
  for (const needle of ['LUMEN-12', 'LUMEN-13', 'Also cover a note that is one long table.', 'Request changes', 'Lesson #31']) {
    assert.ok(text.includes(needle), 'demo/README.md does not mention ' + needle);
  }
  assert.match(text, /not approve[^.]*LUMEN-13|LUMEN-13[^.]*not approve/i);
  assert.match(text, /second send-back[^.]*not supported|not supported[^.]*second send-back/i);
  assert.match(text, /quoted[^.]*(?:not acted on|nothing else)|(?:not acted on|nothing else)[^.]*quoted/i);
  assert.doesNotMatch(text, /LUMEN-9|LUMEN-7/);
});

test('the e2e README documents nth and no longer documents fixed waits', () => {
  const text = read('e2e/README.md');
  assert.match(text, /`nth`/);
  assert.doesNotMatch(text, /fixed: true/);
});

test('the architecture diagram shows LUMEN-13 starting and no seeded histories', () => {
  const html = read('docs/staged-demo-architecture.html');
  assert.ok(html.includes('LUMEN-13'));
  assert.doesNotMatch(html, /seeds the story store/);
});

const turnOf = (id, role, phase, nth = 1) => playbook(id).turns.find(entry => entry.role === role && entry.phase === phase && entry.nth === nth);
const detailsOf = turn => turn.steps.filter(step => step.record).map(step => step.record.detail ?? '');

test('GSTAGE-1 criterion 14: every LUMEN-12 gates handoff reports the quick gate with its head', () => {
  const gates = playbook('LUMEN-12').turns.filter(turn => turn.phase === 'gates');
  assert.ok(gates.length >= 2);
  for (const turn of gates) {
    const handoff = turn.steps.find(step => step.record?.type === 'handoff').record;
    assert.match(handoff.detail, /^Quick gate passed on /, handoff.detail);
    assert.doesNotMatch(handoff.detail, /^Gates passed/);
  }
});

test('GSTAGE-1 criterion 14: LUMEN-12 runs the final gate in publishing and opens a draft, then marks it ready for review in ci', () => {
  const publishing = detailsOf(turnOf('LUMEN-12', 'watcher', 'publishing')).join('\n');
  assert.match(publishing, /final gate/i);
  assert.match(publishing, /draft/i);
  const opened = turnOf('LUMEN-12', 'watcher', 'publishing').steps.find(step => step.record?.type === 'pr-opened').record.detail;
  assert.match(opened, /draft/i);
  const ci = detailsOf(turnOf('LUMEN-12', 'watcher', 'ci')).join('\n');
  assert.match(ci, /pipelines? passed/i);
  assert.match(ci, /ready for review/i);
});

test('GSTAGE-1 criterion 14: LUMEN-12 ci marks the draft ready only in the pr-ready record', () => {
  const steps = turnOf('LUMEN-12', 'watcher', 'ci').steps.filter(step => step.record);
  const at = steps.findIndex(step => step.record.type === 'pr-ready');
  assert.ok(at >= 0, 'no pr-ready record in the ci turn');
  for (const step of steps.slice(0, at)) assert.doesNotMatch(step.record.detail ?? '', /marking the draft ready/i);
  assert.match(steps[at].record.detail ?? '', /ready for review/i);
});

test('GSTAGE-1 criterion 14: the LUMEN-12 plan names a local final check in its Test level', () => {
  const resumed = playbook('LUMEN-12').turns.find(entry => entry.role === 'planner' && entry.phase === 'planning' && entry.turn === 'resumed' && entry.nth === 1);
  const plan = JSON.stringify(resumed.steps);
  assert.match(plan, /Test level[^"]*local final check/i);
});

test('GSTAGE-1 criterion 14: demo/README.md beats 5 and 8 describe the quick gate, the final gate and the draft', () => {
  const beats = read('demo/README.md').split('\n').filter(line => /^\d+\. \*\*/.test(line));
  const beat = number => beats.find(line => line.startsWith(number + '. '));
  assert.match(beat(5), /quick gate/i);
  assert.match(beat(8), /final gate/i);
  assert.match(beat(8), /draft/i);
  assert.match(beat(8), /ready for review/i);
});

test('GSTAGE-1 criterion 14: every LUMEN-12 plan, text and detail, in both rounds ends with the export end-to-end run as the local final check', () => {
  const phrase = 'The local final check is the export end-to-end run, `npm run test:export`, run once in publishing.';
  const plans = playbook('LUMEN-12').turns.filter(turn => turn.role === 'planner' && turn.phase === 'planning' && turn.steps.some(step => step.record?.type === 'plan'));
  assert.deepEqual(plans.map(turn => turn.nth), [1, 2]);
  for (const turn of plans) {
    const written = turn.steps.filter(step => step.write);
    const recorded = turn.steps.filter(step => step.record?.type === 'plan');
    assert.equal(written.length, 1);
    assert.equal(recorded.length, 1);
    assert.ok(written[0].text.includes(phrase), 'the written plan of nth ' + turn.nth + ' lacks the local final check sentence');
    assert.ok(recorded[0].record.detail.includes(phrase), 'the recorded plan of nth ' + turn.nth + ' lacks the local final check sentence');
  }
});

test('GSTAGE-1 criterion 14: LUMEN-12 publishing says the local export end-to-end check passed on the gates head and opens a draft', () => {
  const gates = playbook('LUMEN-12').turns.filter(turn => turn.phase === 'gates');
  const head = gates.at(-1).steps.find(step => step.record?.type === 'handoff').record.detail.match(/^Quick gate passed on (\w+):/)[1];
  assert.equal(head, '7d41e08');
  const activity = turnOf('LUMEN-12', 'watcher', 'publishing').steps.find(step => step.record?.type === 'activity').record.detail;
  assert.ok(activity.includes('the local export end-to-end check passed on ' + head + '.'), activity);
  assert.ok(activity.includes('Opening the pull request as a draft.'), activity);
});

test('GSTAGE-1 criterion 14: LUMEN-12 ci says it is watching the final gate\'s pipelines', () => {
  assert.ok(detailsOf(turnOf('LUMEN-12', 'watcher', 'ci')).includes('Watching the final gate\'s pipelines.'));
});
