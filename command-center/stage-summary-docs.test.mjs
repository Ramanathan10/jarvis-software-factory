import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const urlOf = file => new URL('../' + file, import.meta.url);
const read = file => readFileSync(urlOf(file), 'utf8').replace(/\r\n/g, '\n');
const REFERENCE = 'skills/ai-sdlc/references/stage-summary.md';
const ADR = 'docs/adr/0069-a-stage-summary-is-recorded-on-the-event-that-ends-it.md';

test('one reference gives every role its summary fields', () => {
  assert.ok(existsSync(urlOf(REFERENCE)), REFERENCE);
  const text = read(REFERENCE);
  for (const field of ['summary', 'notes', 'touches', 'finding', 'risks', 'new', 'updated', 'types', 'unit', 'integration', 'e2e', 'docs', 'covers', 'notCovered',
    'asExpected', 'reason', 'changed', 'checks', 'name', 'result', 'note', 'verdict', 'severity', 'differs', 'shows', 'draft', 'feedback', 'lessons', 'followups']) {
    assert.ok(new RegExp('`[^`\\n]*\\b' + field + '\\b[^`\\n]*`').test(text), 'names `' + field + '`');
  }
  for (const value of ['passed', 'failed', 'not-run', 'CLEAN', 'APPROVE', 'ACCEPTED', 'CONCERNS', 'BLOCK', 'critical', 'high', 'medium', 'low']) assert.ok(text.includes(value), value);
});

test('the reference states the wording rules and the length limit, and reuses what the store holds', () => {
  assert.ok(existsSync(urlOf(REFERENCE)), REFERENCE);
  const text = read(REFERENCE);
  for (const pattern of [/five lines/i, /event number/i, /hash/i, /assignment/i, /handoff/i, /background command/i, /skill extraction/i, /one or two lines/i,
    /counts/, /findings/, /threads/, /files/i]) assert.match(text, pattern);
});

const SENDS = {
  Scout: ['`summary`', '`notes`', '`handoff`'],
  'Write and approve the spec': ['`notes`', '`plan`'],
  '2. Test-first handoff': ['`summary`', '`notes`', '`handoff`', 'testing', 'red'],
  '3. Implement': ['`summary`', '`notes`', '`handoff`'],
  '4. Required gates and mutation testing': ['`summary`', '`notes`', '`handoff`', '`return-to-build`', '`return-to-testing`', 'gates', 'mutation'],
  '5. Adversarial code review': ['`summary`', '`notes`', '`handoff`', '`return-to-build`'],
  '6. Before and after': ['`summary`', '`notes`', '`handoff`'],
  '7. Architecture diagram': ['`summary`', '`notes`', '`handoff`'],
  '9. Retro': ['`summary`', '`notes`', '`handoff`', '`release-worker`'],
};

test('each ai-sdlc pointer says what to send and on which event', () => {
  const sections = read('skills/ai-sdlc/SKILL.md').split(/^###? /m);
  const pointing = sections.filter(section => section.includes('stage-summary.md')).map(section => section.split('\n')[0]);
  assert.deepEqual(pointing, Object.keys(SENDS));
  for (const section of sections) {
    const [title] = section.split('\n');
    for (const line of section.split('\n').filter(each => each.includes('stage-summary.md'))) {
      assert.match(line, /\b[Ss]end\b/, title);
      for (const word of SENDS[title]) assert.ok(line.includes(word), title + ' names ' + word);
    }
  }
});

for (const file of ['skills/ai-sdlc/SKILL.md', 'skills/pull-request/SKILL.md', 'skills/jarvis/SKILL.md', 'skills/jarvis/RUNBOOK.md', 'mission-console/README.md']) {
  test(file + ' points to the reference', () => assert.ok(read(file).includes('stage-summary.md')));
}

test('the runbook lists summary and notes among the optional lists on an ending event', () => {
  const line = read('skills/jarvis/RUNBOOK.md').split('\n').find(each => each.includes('optional lists'));
  assert.match(line ?? '', /`summary`/);
  assert.match(line ?? '', /`notes`/);
});

test('an ADR records the summary, supersedes the pane order of 0055, extends 0054 and is indexed', () => {
  assert.ok(existsSync(urlOf(ADR)), ADR);
  const text = read(ADR);
  assert.match(text, /0055/);
  assert.match(text, /0054/);
  assert.match(text, /supersede/i);
  assert.ok(read('docs/adr/README.md').includes('| [0069](' + ADR.slice('docs/adr/'.length) + ') |'));
});

test('the demo sends a summary with each scripted stage ending, and notes', () => {
  const { turns } = JSON.parse(read('demo/stories/LUMEN-12.json'));
  const endings = turns.filter(turn => turn.phase !== 'lessons')
    .flatMap(turn => turn.steps.map(step => step.record).filter(record => record && ['handoff', 'return-to-build', 'pr-opened'].includes(record.type))
      .map(record => ({ phase: turn.phase, record })));
  assert.ok(endings.length > 10);
  assert.deepEqual(endings.filter(({ record }) => !record.summary).map(({ phase, record }) => phase + ' ' + record.type), []);
  assert.ok(turns.some(turn => turn.steps.some(step => step.record?.notes?.length)));
});
