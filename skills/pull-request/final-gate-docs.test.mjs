import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const raw = path => {
  const url = new URL(path, root);
  return existsSync(url) ? readFileSync(url, 'utf8').replace(/\r\n/g, '\n') : '';
};
const flat = path => raw(path).replace(/\s+/g, ' ');
const pullRequest = 'skills/pull-request/SKILL.md';
const paragraph = (path, start) => raw(path).split('\n\n').find(block => block.trimStart().startsWith(start))?.replace(/\s+/g, ' ') ?? '';
const step = (number, from) => {
  const text = raw(pullRequest);
  const at = text.indexOf(from);
  return text.slice(at).split('\n').find(line => line.startsWith(number + '. '))?.replace(/\s+/g, ' ') ?? '';
};

test('GSTAGE-1 criterion 11: the pull-request intro no longer reruns "the gates the update affects"', () => {
  assert.ok(!flat(pullRequest).includes('rerun the gates the update affects'));
  const intro = paragraph(pullRequest, 'Fetch the remote');
  assert.match(intro, /quick gate/i);
  assert.match(intro, /local final checks?/i);
  assert.match(intro, /phase 4/);
  assert.match(intro, /final gate/i);
});

test('GSTAGE-1 criterion 7: Publishing step 4 runs the quick gate, then the local final checks, and names stage and head', () => {
  const four = step(4, '### Publishing');
  assert.ok(four, 'Publishing step 4 is missing');
  assert.match(four, /quick gate/i);
  assert.match(four, /local final checks?/i);
  assert.ok(four.search(/quick gate/i) < four.search(/local final checks?/i), 'the quick gate comes first');
  assert.match(four, /every final check in the profile in full/);
  assert.match(four, /stage and head/);
  assert.match(four, /`return-to-build`/);
  assert.match(four, /unchanged `origin\/main`/);
});

test('GSTAGE-1 criterion 8: Publishing step 6 opens a draft only when the profile lists final-gate pipelines', () => {
  const six = step(6, '### Publishing');
  assert.ok(six, 'Publishing step 6 is missing');
  assert.ok(six.includes('with `--draft` when the profile lists final-gate pipelines, as `gh pr create --draft`, or `--draft true` beside the `az repos pr create` command below on Azure DevOps; with none, the pull request opens ready, not a draft,'));
  assert.match(six, /--draft true/);
  assert.match(six, /az repos pr create/);
  assert.match(six, /pipelines/);
  assert.ok(six.search(/when the profile lists final-gate pipelines/) < six.search(/with none, the pull request opens ready, not a draft/), 'the draft rule comes before the ready-otherwise rule');
  assert.match(six, /refuses a draft/);
  assert.match(six, /`pr-opened`/);
});

test('GSTAGE-1 criterion 8: the required-pipeline paragraph marks the draft ready after pr-ready, and a skipped run is not a pass', () => {
  const text = flat(pullRequest);
  for (const phrase of ['only when none exists', '`gh pr ready', '`az repos pr update --id', '--draft false', 'skipped run is not a pass']) {
    assert.ok(text.includes(phrase), phrase + ' is missing');
  }
  const required = paragraph(pullRequest, 'When the profile lists required pipelines');
  assert.match(required, /draft/);
  assert.match(required, /Once `pr-ready` is accepted on a draft, mark it ready for review right after/);
  assert.match(required, /`question`/);
  assert.match(required, /started by hand/);
});

test('GSTAGE-1 criterion 13: Greptile reviews only a pull request open for review, and the skill says when it runs on a draft', () => {
  const greptile = paragraph(pullRequest, 'When the profile names Greptile');
  assert.match(greptile, /Greptile reviews only a pull request open for review/i);
  assert.match(greptile, /draft/);
  assert.match(greptile, /marked ready/);
  assert.match(greptile, /PR review/i);
  assert.match(greptile, /`activity`/);
});

test('GSTAGE-1 criterion 9: PR review step 5 fixes nothing in place and sends every chosen fix back to build', () => {
  const five = step(5, '### PR review');
  assert.ok(five, 'PR review step 5 is missing');
  assert.ok(!/apply the chosen fixes on the PR branch/.test(five), 'step 5 still fixes in place');
  assert.match(five, /fix nothing in place/);
  assert.doesNotMatch(five, /on the PR branch|push/);
  assert.match(five, /run steps 6 and 7 for the threads that need no change, then go to step 8/);
  assert.match(five, /step 8/);
  assert.match(five, /every (chosen )?fix/);
  const six = step(6, '### PR review');
  assert.match(six, /except a thread going back to build in step 8, with why nothing changed/);
  assert.doesNotMatch(six, /going back to build[^.]*resolve/i);
  const eight = step(8, '### PR review');
  assert.match(eight, /Leave those threads unresolved until the rebuild lands/);
  assert.match(eight, /every fix/);
  assert.match(eight, /`return-to-build`/);
});

test('GSTAGE-1 criterion 9: a lesson PR still takes its fixes in place', () => {
  const lesson = paragraph(pullRequest, '**A lesson PR.**');
  assert.ok(lesson, 'the lesson PR paragraph is missing');
  assert.match(lesson, /steps 1 to 7/);
  assert.match(lesson, /Step 5 runs the gates the lesson change affects/);
  assert.ok(lesson.includes('after it applies the chosen fixes in place on the lesson PR\'s branch, then commits and pushes'));
});

for (const [path, why] of [
  ['skills/jarvis/SKILL.md', 'row 8 and PR review'],
  ['skills/jarvis/RUNBOOK.md', 'Required pipeline'],
  ['skills/jarvis/BACKGROUND.md', 'step 2'],
  ['mission-console/README.md', 'the pr-opened and pr-review-start rows'],
  ['e2e/README.md', 'the scenarios'],
  ['.agents/skills/verify-story-lifecycle/SKILL.md', 'the final gate in publishing'],
  ['docs/adr/0026-hawkeye-opens-the-pull-request.md', 'the draft rule'],
  ['docs/adr/0020-pr-review-is-a-detour-run-by-hawkeye.md', 'fixes go back to build'],
]) {
  test('GSTAGE-1 criterion 11: ' + path + ' states the draft and stage rule (' + why + ')', () => {
    const text = flat(path);
    assert.ok(text, path + ' is missing');
    assert.match(text, /final[- ]gate|required pipelines/i);
    assert.match(text, /draft(?!-plan)/i);
  });
}

test('GSTAGE-1 criterion 11: the old wording is gone', () => {
  assert.ok(!flat('skills/jarvis/RUNBOOK.md').includes('Open the PR only after the run succeeds'));
  assert.ok(!flat('docs/adr/0020-pr-review-is-a-detour-run-by-hawkeye.md').includes('a fix pushes a new head'));
  assert.ok(!flat('mission-console/README.md').includes('applies the chosen fixes'));
});

const conditions = [
  ['skills/jarvis/RUNBOOK.md', /[Ww]ith no required pipelines in the profile the PR opens ready/],
  ['skills/jarvis/BACKGROUND.md', /Required pipelines keep the PR a draft[^.]*with no required pipelines the PR opens ready/],
  ['skills/jarvis/SKILL.md', /a draft when the profile lists final-gate pipelines[^.]*with no required pipelines the PR opens ready/],
  ['mission-console/README.md', /With required pipelines the PR opens as a draft/],
  ['.agents/skills/verify-story-lifecycle/SKILL.md', /pull request is a draft until `pr-ready`.*A story with no required pipelines opens ready/],
  ['docs/adr/0026-hawkeye-opens-the-pull-request.md', /a draft when the profile lists final-gate pipelines/],
  ['docs/adr/0020-pr-review-is-a-detour-run-by-hawkeye.md', /required pipelines run \(a draft PR is marked ready after they pass\)/],
  ['e2e/README.md', /required pipeline `Tests`[^|]*opens a draft/],
];

test('GSTAGE-1 criterion 11: each file ties the draft to the profile having required pipelines', () => {
  for (const [path, condition] of conditions) assert.match(flat(path), condition, path);
});

test('GSTAGE-1 criterion 8: Jarvis row 8, the runbook and the background brief say that with no required pipelines and no reported checks a pull request waits in ci for the owner\'s merge', () => {
  for (const path of ['skills/jarvis/SKILL.md', 'skills/jarvis/RUNBOOK.md', 'skills/jarvis/BACKGROUND.md']) {
    const text = flat(path);
    assert.match(text, /no required pipelines[^.]*when the host reports no checks either it waits in `?ci`? for the owner's merge/i, path);
    assert.doesNotMatch(text, /with no CI/i, path);
  }
  assert.match(flat('skills/jarvis/RUNBOOK.md'), /Greptile reviews after the (PR|pull request) is marked ready/);
});

test('GSTAGE-1 criterion 8: whoever records pr-ready marks the draft ready, Jarvis included', () => {
  const who = /whoever records (`pr-ready`|it), Jarvis included, marks (the draft|it|the PR)? ?(ready|ready for review)/;
  for (const path of ['skills/jarvis/RUNBOOK.md', 'skills/jarvis/BACKGROUND.md', 'skills/jarvis/SKILL.md']) {
    assert.match(flat(path), who, path);
  }
  assert.match(flat('mission-console/README.md'), /marked ready after `pr-ready` is accepted, by whoever records it/);
  for (const path of ['skills/jarvis/RUNBOOK.md', 'skills/jarvis/BACKGROUND.md', 'skills/jarvis/SKILL.md', 'mission-console/README.md']) {
    const text = flat(path);
    assert.doesNotMatch(text, /the worker that records `pr-ready`/, path);
    assert.doesNotMatch(text, /the `pr-ready` worker/, path);
    assert.doesNotMatch(text, /that worker marks it ready/, path);
  }
});

test('GSTAGE-1: the mission-console README scopes "does not fix in place" to PR review and says drafts need required pipelines', () => {
  const text = flat('mission-console/README.md');
  assert.match(text, /does not fix in place during PR review \(GrepLoop on a ready PR still commits its own fixes\)/);
  assert.match(text, /With required pipelines the PR opens as a draft[^.]*the publisher runs no GrepLoop on a draft/);
});

test('GSTAGE-1: the Jarvis PR review row says nothing is fixed in place and the publisher runs no GrepLoop on a draft', () => {
  const text = flat('skills/jarvis/SKILL.md');
  assert.match(text, /nothing is fixed in place during PR review \(GrepLoop on a ready PR still commits its own fixes\), and the publisher runs no GrepLoop on a draft/);
});

test('GSTAGE-1: on a lesson PR a small fix is made in place, replied to, resolved, and never returned to build', () => {
  const lesson = paragraph(pullRequest, '**A lesson PR.**');
  assert.match(lesson, /Step 5's rule against fixing in place is the story PR's only/);
  assert.match(lesson, /on a lesson PR a small fix is made in place, step 6 replies in its thread with what changed and resolves it, and nothing goes to `return-to-build`/);
});

test('GSTAGE-1: PR review step 6 resolves each thread it replied to and each thread the owner answered', () => {
  const six = step(6, '### PR review');
  assert.match(six, /resolve each thread you replied to and each thread the owner answered/);
  assert.match(six, /Post no reply in a thread the owner answered/);
});

test('GSTAGE-1: PR review step 5 withdraws a settled question before waiting and runs steps 6 and 7, then goes to step 9, when no answer asks for a fix', () => {
  const five = step(5, '### PR review');
  assert.match(five, /An owner reply on the PR during your turn wakes Jarvis only after the turn ends, so before you wait on a question read the threads it covers again and withdraw it as step 6 says when the owner settled them all/);
  assert.match(five, /When no answer asks for a fix, run steps 6 and 7, then go to step 9./);
  assert.doesNotMatch(five, /When no answer asks for a fix, go to step 9/);
});

test('GSTAGE-1: PR review step 8 sends return-to-build with every answer, not only a larger fix', () => {
  const eight = step(8, '### PR review');
  assert.match(eight, /record `return-to-build` with every answer/);
  assert.doesNotMatch(eight, /or for more than a small one/);
  assert.doesNotMatch(flat(pullRequest), /or for more than a small one/);
});

test('GSTAGE-1: the Jarvis phase 4 row asks for each gate\'s and quick check\'s command and result, naming the stage and head', () => {
  const row = raw('skills/jarvis/SKILL.md').split('\n').find(line => line.startsWith('| 4. Required gates and mutation'))?.replace(/\s+/g, ' ') ?? '';
  assert.ok(row, 'the phase 4 row is missing');
  assert.ok(row.includes('`handoff` with each gate\'s and quick check\'s command and result in the detail, naming the stage and head;'));
  assert.ok(!row.includes('each gate\'s command, and its result in the detail'));
});

test('GSTAGE-1: the background brief says gates list each gate\'s and quick check\'s command and result, naming the stage and head', () => {
  const text = flat('skills/jarvis/BACKGROUND.md');
  assert.ok(text.includes('gates list each gate\'s and quick check\'s command and result, naming the stage and head'));
  assert.ok(!text.includes('gates list each command and result,'));
});

test('GSTAGE-1 decision 10: the phase table adds no new backticked phase for the final gate', () => {
  assert.ok(!/`final-gate`/.test(raw('skills/jarvis/SKILL.md')));
  assert.ok(!/final-gate/.test(raw('mission-console/roles.mjs')));
});

test('GSTAGE-1: the required-pipeline paragraph says a passed observation can hide a skipped required run and asks the owner with a question', () => {
  const required = paragraph(pullRequest, 'When the profile lists required pipelines');
  assert.match(required, /a passed observation can hide a skipped required run/);
  assert.match(required, /report the skipped run and record a `question` to the owner/);
  assert.ok(required.search(/report the skipped run/) < required.search(/Once `pr-ready` is accepted/), 'the question comes before pr-ready');
});

test('GSTAGE-1: Publishing step 6 says the owner merges from ci when the host reports no checks', () => {
  assert.ok(step(6, '### Publishing').includes('when the host reports no checks either the owner merges it from `ci`'));
});

test('GSTAGE-1: Jarvis row 8, the runbook pipeline bullet and the background brief say a passed observation can hide a skipped required run and ask the owner with a question', () => {
  const row = raw('skills/jarvis/SKILL.md').split('\n').find(line => line.startsWith('| 8. Pull request'))?.replace(/\s+/g, ' ') ?? '';
  const bullet = raw('skills/jarvis/RUNBOOK.md').split('\n').find(line => line.startsWith('- **Required pipeline:**'))?.replace(/\s+/g, ' ') ?? '';
  const brief = raw('skills/jarvis/BACKGROUND.md').split('\n').find(line => /skipped required run/.test(line))?.replace(/\s+/g, ' ') ?? '';
  for (const [name, text] of [['row 8', row], ['Required pipeline bullet', bullet], ['background brief', brief]]) {
    assert.ok(text, name + ' is missing');
    assert.match(text, /a passed observation can hide a skipped required run/i, name);
    assert.match(text, /skipped required run[^.]*question/i, name);
  }
});

test('GSTAGE-1: both plan skeletons narrow a local final check only when the profile lists required pipelines, and the skill bullets agree', () => {
  const template = flat('skills/ai-sdlc/references/plan-template.md');
  const skeletons = template.split(/(?=each local final check)/).slice(1);
  assert.equal(skeletons.length, 2, 'the feature and the bug skeleton each name the local final checks');
  for (const skeleton of skeletons) {
    assert.match(skeleton, /as its exact command[^.]*narrowed[^.]*only when the profile lists required pipelines; otherwise the full command/);
  }
  const gate = flat('skills/ai-sdlc/SKILL.md').match(/The final gate runs in publishing[^\n]*?(?=- Model review)/)?.[0] ?? '';
  assert.match(gate, /pipelines always run in full/);
  assert.match(gate, /a local check is narrowed to what the story changes only when the profile lists required pipelines/);
  const four = step(4, '### Publishing');
  assert.match(four, /the spec names each local final check as the full command when the profile lists no final-gate pipeline, so running it as given runs it in full/);
});

test('GSTAGE-1: the background brief keeps the skipped required run sentence on the line before any pr-ready, not the refused pr-ready bullet', () => {
  const line = raw('skills/jarvis/BACKGROUND.md').split('\n').find(text => /skipped required run/.test(text))?.replace(/\s+/g, ' ') ?? '';
  assert.ok(line, 'no line names a skipped required run');
  assert.ok(line.includes('Before recording any `pr-ready`'));
  assert.match(line, /report a skipped required run and ask the owner with a `question`/);
  assert.ok(!line.includes('No run of'));
});

test('GSTAGE-1: the runbook limits the Greptile sentence to a PR that opened as a draft and says a PR that opened ready was reviewed at once', () => {
  const bullet = raw('skills/jarvis/RUNBOOK.md').split('\n').find(line => line.startsWith('- **Required pipeline:**'))?.replace(/\s+/g, ' ') ?? '';
  assert.match(bullet, /for a PR that opened as a draft, that Greptile reviews after the PR is marked ready/);
  assert.match(bullet, /a PR that opened ready was reviewed at once/);
});
