import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const skill = read('./skills/ai-sdlc/SKILL.md');
const template = read('./skills/ai-sdlc/references/plan-template.md');
const pullRequest = read('./skills/pull-request/SKILL.md');
const jarvis = read('./skills/jarvis/SKILL.md');
const runbook = read('./skills/jarvis/RUNBOOK.md');
const readme = read('./mission-console/README.md');

function section(heading) {
  const lines = skill.split('\n');
  const start = lines.indexOf(heading);
  assert.notEqual(start, -1, 'ai-sdlc has no "' + heading + '" heading');
  const level = heading.indexOf(' ');
  const length = lines.slice(start + 1).findIndex(line => /^#+ /.test(line) && line.indexOf(' ') <= level);
  return lines.slice(start, length === -1 ? lines.length : start + 1 + length).join('\n');
}

const points = /`Checks by mode`/;
const has = (text, patterns) => assert.deepEqual(patterns.filter(pattern => !pattern.test(text)).map(String), []);

const tableRows = [
  '| Check | Fast | Standard | Strict, or no mode |',
  '| Plan critique | Skip | Only when the plan touches risky code | Always |',
  '| Tests and secret scan | Always | Always | Always |',
  '| Mutation testing | Skip | Only for risky code | Always |',
  '| Local final checks | Skip each one a required pipeline runs | Affected parts | Affected parts |',
  '| Required pipelines | Always | Always | Always |',
];

test('Checks by mode under Story workflow holds the table', () => {
  assert.ok(section('## Story workflow').includes('### Checks by mode'));
  assert.deepEqual(tableRows.filter(row => !section('### Checks by mode').split('\n').includes(row)), []);
});

test('the table is stated nowhere else', () => {
  section('### Checks by mode');
  for (const row of [tableRows[0], tableRows[3]]) assert.equal(skill.split(row).length, 2, row);
  for (const text of [template, pullRequest, jarvis, runbook, readme]) {
    assert.deepEqual(tableRows.filter(row => text.includes(row)), []);
  }
});

test('Checks by mode says what is risky, how a skip is recorded and when a pipeline counts', () => {
  has(section('### Checks by mode'), [
    /risky code/i, /story state/, /permissions/, /parallel work/, /saved data/, /unsure/i,
    /declined/, /not run/, /never as passing/, /`notRun`/, /`pr-opened`/, /reason/,
    /handoff says why/, /pull requests/, /unconditionally/, /default branch/, /cannot be read/,
  ]);
});

test('the phases that run checks point to Checks by mode', () => {
  has(section('## 4. Required gates and mutation testing'), [points]);
  has(section('### Affected final checks'), [points]);
  has(section('### Write and approve the spec'), [points]);
  has(section('### Plan critique'), [points, /\bone\b/]);
  has(pullRequest.split('\n').find(line => line.startsWith('4. Run the quick gate')), [points]);
});

test('the plan critique no longer runs for every plan', () => {
  assert.doesNotMatch(section('### Write and approve the spec'), /Before presenting the plan for approval, run the plan critique below when distinct providers/);
});

test('Planning sequence states the order, the mode question and the rechecks', () => {
  assert.ok(section('## 1. Plan').includes('### Planning sequence'));
  const text = section('### Planning sequence');
  const order = [/scout/i, /draft/i, /\bask/i, /full plan/i, /recheck/i, /critic/i, /finding/i, /submit/i];
  let from = 0;
  for (const step of order) {
    const found = text.slice(from).search(step);
    assert.notEqual(found, -1, String(step) + ' is missing or out of order');
    from += found;
  }
  has(text, [/mode question/i, /Fast, Standard and Strict/, /recommended/i, /one-line reason/i, /already named/i,
    /approved before/i, /no longer fits/i, /\bone critic\b/i, /at the top/i, points, /feedback/i, /replan/i, /risky/i]);
  assert.doesNotMatch(skill.replace(text, ''), /mode question/i);
});

test('Planning sequence step 4 asks again before approval and upgrades to Strict after it', () => {
  const step = section('### Planning sequence').split('\n').find(line => line.startsWith('4. '));
  assert.equal(step, '4. Write the full plan and recheck the mode against it. When it no longer fits, before the first approval ask again with the new recommendation and its reason; after approval, upgrade to Strict as `Story workflow` says.');
});

test('Planning sequence sends a mode after approval only to Strict', () => {
  assert.ok(section('### Planning sequence').includes('Send `mode` on `plan` for a typed answer or a change asked in plan feedback; after approval, only to Strict.'));
});

test('Planning sequence bases the recommendation on the Story workflow bullets', () => {
  assert.match(section('### Planning sequence'), /recommend[^.]*`Story workflow`|`Story workflow`[^.]*recommend/i);
});

test('code review and the other phases follow the mode', () => {
  has(section('## 5. Adversarial code review'), [/only for prose and formatting/, /behaviou?r or policy/i, /`independent`/, /[Ee]levated risk/]);
  assert.doesNotMatch(section('## 5. Adversarial code review'), /critique/i);
  assert.ok(section('## 2. Test-first handoff').includes('Stop for Strict replanning if the change affects behavior the plan did not include, or touches risky code.'));
});

test('the Story workflow bullets describe Fast and Standard by risk', () => {
  const lines = section('## Story workflow').split('\n');
  has(lines.find(line => line.startsWith('- Fast')), [/low-risk/, /touches no risky code/, /independent/, /replan/]);
  has(lines.find(line => line.startsWith('- Standard')), [/risk/, points]);
});

test('both plan skeletons carry the mode line under the work item, and a skipped critique says why', () => {
  const line = 'Mode: <Fast, Standard, Strict or none> (<who chose it>). Touches risky code: <yes or no, and why>.';
  const under = template.split('\n').filter(item => item.trim()).flatMap((item, at, all) => item === line ? [all[at - 1]] : []);
  assert.equal(under.length, 2);
  for (const before of under) assert.match(before, /^Work item: /);
  const critiques = template.split('## Plan critique\n').slice(1).map(part => part.split('```')[0]);
  assert.equal(critiques.length, 2);
  for (const critique of critiques) has(critique, [/skipped/i, /why|reason/i]);
});

test('no file that restates the modes says Fast is for editorial changes only', () => {
  const old = [/Fast \(editorial only\)/, /low-risk editorial changes only/, /low-risk prose and formatting only/,
    /Fast limits optional work for editorial/, /Fast grows beyond editorial/];
  for (const text of [skill, pullRequest, jarvis, runbook, readme, read('./mission-console/workflow.mjs')]) {
    assert.deepEqual(old.filter(pattern => pattern.test(text)).map(String), []);
  }
});

test('Jarvis names a mode only when the owner did and points to Story workflow', () => {
  assert.ok(jarvis.includes('Include lowercase `mode` on `create` only when the owner named one; otherwise the planner asks.'));
  const intake = jarvis.split('\n## 3. Intake\n')[1].split('\n## ')[0];
  has(intake.split('\n').find(line => line.startsWith('4. ')), [/`?Story workflow`?/]);
});

test('the console reference no longer says an omitted mode keeps the full legacy flow', () => {
  assert.doesNotMatch(readme, /Omitting it preserves the full legacy flow/);
});

test('the console reference names the new fields and says the planner asks', () => {
  const row = type => readme.split('\n').find(line => line.startsWith('| `' + type + '` |'));
  assert.match(row('question'), /`modeChoice/);
  assert.match(row('plan'), /`mode`/);
  has(readme, [points, /planner asks/i]);
});
