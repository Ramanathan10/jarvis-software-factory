import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { notGit } from '../../git-checkout.mjs';

const root = new URL('../../', import.meta.url);
const skip = notGit(fileURLToPath(root));
const text = path => readFileSync(new URL(path, root), 'utf8').replace(/\s+/g, ' ');
const says = (path, ...phrases) => {
  const body = text(path);
  const missing = phrases.filter(phrase => !body.includes(phrase.replace(/\s+/g, ' ')));
  assert.deepEqual(missing, [], path + ' does not say it');
};
const skill = 'skills/ai-sdlc/SKILL.md';
const runbook = 'skills/jarvis/RUNBOOK.md';
const section = (path, from, to) => {
  const body = readFileSync(new URL(path, root), 'utf8');
  const start = body.indexOf(from);
  return body.slice(start, body.indexOf(to, start)).replace(/\s+/g, ' ');
};

test('phase 4 runs the mutation command on the lines the story changed, committed first, never lines a merge brought in', () => {
  says(skill,
    '`mutation`: run the profile\'s command on the lines this story changed, never lines a merge brought in. Commit the story\'s work first, because `git diff {base}...HEAD` sees only commits.');
});

test('phase 4 keeps the placeholder sentence, the {ranges} item format, the {tests} naming rule and the {tests}-less rule', () => {
  says(skill,
    'Replace each placeholder the command contains.',
    '`{ranges}` is the lines the story changes',
    'as `path:start-end` items separated by commas with no spaces, for a tool that takes line ranges, such as StrykerJS.',
    'in the repository\'s own test-naming convention, such as `foo.test.mjs` for `foo.mjs`',
    'as paths from the repository root separated by spaces.',
    '`{files}` is the production files the story changes, each whole; the script in the next bullet names them on its `ranges:` line.',
    'A command without `{tests}` is run on `{files}` or `{ranges}` alone.');
});

test('phase 4 has the worker call the script for {ranges}, with --full and the owner\'s reason, and take {ranges} from its ranges: line', () => {
  says(skill,
    'node <this skill>/scripts/mutation-ranges.mjs ranges {base}',
    '--full "<reason>"',
    '`{ranges}` from the production files on its `ranges:` line');
});

test('phase 4 names {files} as the production files on the ranges: line and counts only survivors on those lines', () => {
  says(skill,
    '`{files}` names the production files on the `ranges:` line',
    'only survivors on the `ranges:` lines count');
});

test('phase 4 keeps the {tests} rule: the test beside each production file in {ranges} and every test file the story changed', () => {
  says(skill,
    'the test beside each production file in `{ranges}` and every test file the story changed');
});

test('phase 4 gives every test file on the changed: line the hand-break check, including one that lost lines or was deleted, whether or not production lines changed too', () => {
  says(skill,
    'every test file on the `changed:` line',
    'including one that lost lines or was deleted',
    'whether or not production lines changed too');
});

test('phase 4 states the result of an incremental run for each case and whether it records', () => {
  says(skill,
    'A production file on `changed:` with nothing of it on `ranges:` lost lines since the pass: list it in the verification notes as a removal; a removal alone never changes the result below.',
    'Result of an incremental run, by what the script printed.',
    'With nothing on `changed:` and nothing on `ranges:`, report mutation as "passing: nothing changed since the last pass <sha>, at <head>".',
    'With a production file on `ranges:`, run the command on those files: the result follows its survivors and the hand-break checks of the test files on `changed:`, and a removal in another file is only listed.',
    'With no production file on `ranges:`, `{files}` and `{ranges}` are empty: never run the command; a test file on `changed:` that passes its hand-break check is a passing result, a failing one is a surviving mutant, and with no test file on `changed:` but a production file on it, report mutation as not applicable, listing the removals.',
    'With only files that are neither production code nor tests on `changed:`, such as docs or skill text, report "passing: no code changed since the last pass <sha>, at <head>" and name the files, after the guarded wording check below for any test that guards them.',
    'A passing result is recorded like any other; not applicable records nothing.');
  assert.ok(!text(skill).includes('does not move the ref'));
  assert.ok(!text(skill).includes('and report mutation as not applicable. A passing result is recorded like any other.'));
});

test('phase 4 records the pass with mutation-ranges.mjs record before the handoff, only when the quick gate passed', () => {
  says(skill,
    'run `mutation-ranges.mjs record` before the handoff (in publishing step 4, before the final checks)',
    'also when the result is "nothing changed" and HEAD moved only by commits that are not the story',
    'A survivor not explained under the equivalent-mutant rule',
    'a failing gate, a gate not run, or mutation reported not applicable moves nothing',
    'Explained survivors and caught hand mutations count as passing',
    '`record` stores HEAD at the time it runs, so note `git rev-parse HEAD` before running `ranges` and record only while HEAD is still that head: when a commit came after the run, such as a dead-code removal, run `ranges` and the mutation again first.');
});

test('phase 4 asks the mutation result for full or incremental, both heads or the full run\'s reason, the line count after growing and the minutes', () => {
  says(skill,
    'full or incremental, both heads or the full run\'s reason, how many lines `{ranges}` held after growing, and the minutes the mutation run took');
});

test('phase 4 keeps the growing, both-ends and quoting rules for {ranges}', () => {
  says(skill,
    'To work out `{ranges}`',
    'When a changed line is part of an expression or statement that spans several lines, grow the range to all of it, but never to a block or a function body; a statement that holds a block grows only to the part outside it, such as an `if` to its condition.',
    'A tool drops, without saying so, a mutant that is not wholly inside one range.',
    'Write both ends of every range, even for one line, as `path:175-175`: StrykerJS reads `path:175` as a file name and mutates nothing on that line.',
    'Put the list in quotes: PowerShell turns unquoted commas into spaces, and the tool then matches no file.');
});

test('phase 4 leaves the hunk header arithmetic to the script instead of the worker', () => {
  const body = text(skill);
  for (const arithmetic of [
    'A hunk header `@@ ... +start,count @@` gives `path:start-end`, where end is start + count - 1; a missing count means 1.',
    'and read the hunks of the production files.',
  ]) assert.ok(!body.includes(arithmetic), arithmetic + ' is still in phase 4');
});

test('phase 4 reports mutation as not applicable when no production file changed or when only lines were removed, and keeps the empty {tests} and guarded wording sentences', () => {
  says(skill,
    'When the story changed no production code file, `{files}` and `{ranges}` are empty and the gate does not apply: report mutation as not applicable, naming the changed files, never as passing.',
    'When `ranges:` holds no production file but `removed:` lists hunks of production files or the story renamed one, the story only removed lines or renamed files: do not run a command containing `{ranges}`, and report mutation as not applicable, listing those hunks or files.',
    'When a test guards wording the story changed, revert each guarded passage in a scratch copy, run the test and confirm it fails; a passage that can be reverted unnoticed needs a phrase found only there.',
    'When the command contains `{tests}`, `{files}` names a file and `{tests}` is empty, do not run the command, because a test command given no files can run the whole suite: mutate the changed lines by hand as below and record why in the verification notes.');
});

test('phase 4 has a story that changed no production file but changed tests break by hand what each test guards, on every variant', () => {
  says(skill,
    'never as passing. When such a story adds or changes tests, break by hand the production behaviour each of those tests guards, on every variant or setting the story runs it under, and confirm the test fails; a test that still passes is a surviving mutant. When `ranges:` holds no production file but');
});

test('phase 4 never reports a run that made no mutants as passing', () => {
  says(skill,
    'A run that made no mutants is never passing, whatever its exit code. When the tool warns that a pattern matched nothing, or instruments fewer files than the command names, the command is wrong: correct it and rerun, and until then report the gate as not run. When it made 0 mutants and every changed line holds no code, only comments or blank lines, report mutation as not applicable, naming the lines. When it made 0 mutants and a changed line holds code, mutate that line by hand as below, unless the next point only lists it.');
});

test('phase 4 finds changed lines no mutant covers from a JSON report and lists import, export and valueless declaration lines instead', () => {
  says(skill,
    'When the run writes a JSON report, use it to find each changed line of code that no mutant covers, not counting a mutant of a whole block or function body, and mutate that line by hand as below. A line that holds only an import, an export, a declaration without a value, or, with no operator, condition, literal or call, only punctuation, a block keyword such as `else` or `try`, or a function or class signature, is listed instead, because it holds nothing to change by hand or breaking it fails every test and shows nothing; when every changed line of code is such a line and the run made 0 mutants, report mutation as not applicable. A line to mutate by hand that holds no operator, condition, literal or call, such as `return total;` or `break;`, has its statement removed or one value replaced, in place of the change named below. With no JSON report, say in the verification notes that this check was not made.');
});

test('phase 4 reruns every timed-out mutant on a changed line with fewer runners and a longer limit, counts a survivor whose span covers a changed line, and sets no score threshold', () => {
  says(skill,
    'A tool counts a timed-out mutant as caught, but on a loaded machine unmutated code times out too. Rerun every mutant on a changed line that timed out, by its own lines where the tool takes them, with fewer runners and a time limit at least three times what the tests take unmutated with that many copies running (for StrykerJS, `--concurrency` and `--timeoutMS`). Of these, only a mutant that a test kills on the rerun or that times out again counts as caught, and until the rerun the run is not a result. When the tool cannot set these, make those mutants by hand as below.',
    'Read surviving mutants from the tool\'s clear-text output and list each one on a changed line, with its file, line and mutator, in the verification notes. A survivor is on a changed line when its span covers one, even if it starts on an unchanged line. No mutation score passes or fails a story.');
});

test('phase 4 counts a timed-out mutant that removes a loop exit as caught without a rerun', () => {
  says(skill,
    "A timed-out mutant that removes a loop's only exit, such as its deadline, its condition or its whole body, cannot end under any load, so a rerun could only time out again: it counts as caught without the rerun, listed with that reason in the verification notes.");
});

test('phase 4 splits a run that would outlast the harness limit into one run per changed file', () => {
  says(skill,
    'When a run, or its timeout rerun, would outlast the harness\'s limit on one command, split it into one run per changed file, each with that file\'s own tests.');
});

test('phase 4 allows the runner and time-limit flags of a timeout rerun without a profile change', () => {
  says(skill,
    'Do not add a gate\'s tool or change a gate\'s command on your own, beyond the runner and time-limit flags of a timeout rerun; that is a profile change through `ai-sdlc-setup`.');
});

test('setup defines {ranges} beside {files} and recommends it for JavaScript and TypeScript', () => {
  says('skills/ai-sdlc-setup/SKILL.md',
    'Recommend Stryker on what the story changed where it supports the language (`npx stryker run --reporters "clear-text,progress,json" --mutate "{ranges}"` for JavaScript and TypeScript, `dotnet stryker --mutate {files}` for C#). `{files}` is replaced with the changed production files at run time, and `{ranges}` with the lines changed in them, as `path:start-end` items separated by commas; use `{ranges}`, in quotes, only with a tool that takes line ranges.');
});

test('the profile schema describes {ranges} and the example profile uses the recommended JavaScript command', () => {
  const schema = JSON.parse(readFileSync(new URL('skills/ai-sdlc-setup/assets/profile.schema.json', root), 'utf8'));
  const descriptions = [];
  const walk = node => {
    if (node && typeof node === 'object') {
      if (typeof node.description === 'string') descriptions.push(node.description);
      Object.values(node).forEach(walk);
    }
  };
  walk(schema);
  assert.ok(descriptions.includes('Checks that must pass before a pull request opens. A command string makes the gate required; null means the owner decided it is not required. {files} is replaced with the changed production files, {ranges} with the lines changed in them as path:start-end items separated by commas (for a tool that takes line ranges), and {base} with the remote default branch the story was cut from, such as origin/main.'));
  const example = JSON.stringify(JSON.parse(readFileSync(new URL('skills/ai-sdlc-setup/assets/profile.example.json', root), 'utf8')));
  assert.ok(example.includes('"npx stryker run --reporters \\"clear-text,progress,json\\" --mutate \\"{ranges}\\""'));
});

test('git ignores the folders Stryker writes at the repository root', { skip }, () => {
  const paths = ['.stryker-tmp/x', 'reports/x'];
  const run = spawnSync('git', ['check-ignore', ...paths], { cwd: root, encoding: 'utf8' });
  assert.deepEqual(run.stdout.split(/\r?\n/).filter(Boolean).sort(), paths.slice().sort());
});

test('git does not ignore folders of the same names below the root', { skip }, () => {
  const run = spawnSync('git', ['check-ignore', 'docs/reports/x', 'docs/.stryker-tmp/x'], { cwd: root, encoding: 'utf8' });
  assert.equal(run.stdout.trim(), '');
});

test('Publishing step 4 runs the quick gate as phase 4 says, including recording a pass', () => {
  says('skills/pull-request/SKILL.md',
    'The quick gate is the profile\'s required gates and quick checks, run as phase 4 of `ai-sdlc` says, including recording a pass.');
});

test('the Jarvis runbook kickoff template carries the owner\'s full mutation run request to every gates and publishing kickoff until a full run passes', () => {
  const kickoff = section(runbook, '## Story worker kickoff template', '## Hawkeye event chain');
  for (const phrase of [
    'full mutation run',
    'records it as an `activity` if it came in chat',
    'every gates and publishing kickoff quotes it',
    'tells the worker to pass it as `--full`',
    'until a `handoff` or `pr-opened` reports a passing full run for that request',
    "older than `handover`'s last 10 events, find it by reading that story's `activity` and `answer` events in the console database, read-only",
  ]) assert.ok(kickoff.includes(phrase), phrase + ' is missing from the kickoff template');
});

test('the runbook kickoff template keeps its Gates bullet', () => {
  const kickoff = section(runbook, '## Story worker kickoff template', '## Hawkeye event chain');
  assert.ok(kickoff.includes('Gates: no tests or code before plan approval; test-first by a separate subagent; no PR, work-tracker write or handoff unless the phase and the owner allow it.'));
});

test('files that keep their text still say it: Jarvis phase row, background brief, console README, setup placeholders and profile schema', () => {
  says('skills/jarvis/SKILL.md',
    '`handoff` with each gate\'s and quick check\'s command and result in the detail, naming the stage and head');
  says('skills/jarvis/BACKGROUND.md',
    'check its evidence against that phase\'s gate in the `ai-sdlc` skill');
  says('mission-console/README.md',
    'Provide `command` for verified red, build, gate, or mutation checks, and put each result in `detail`.');
  says('skills/ai-sdlc-setup/SKILL.md',
    '`{ranges}` with the lines changed in them');
  assert.ok(readFileSync(new URL('skills/ai-sdlc-setup/assets/profile.schema.json', root), 'utf8').includes('{ranges} with the lines changed in them'));
});

test('e2e/README.md and the lifecycle verification skill do not describe mutation ranges', () => {
  for (const path of ['e2e/README.md', '.agents/skills/verify-story-lifecycle/SKILL.md']) {
    assert.ok(!text(path).includes('{ranges}'), path);
    assert.ok(!text(path).includes('mutation-ranges'), path);
  }
});

test('the story\'s new files are staged and the script carries no comments', { skip }, () => {
  const tracked = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).stdout.split('\0');
  assert.ok(tracked.includes('skills/ai-sdlc/scripts/mutation-ranges.test.mjs'), 'the script test is not staged');
  assert.ok(tracked.includes('skills/ai-sdlc/scripts/mutation-ranges.mjs'), 'the script is not staged');
  const code = readFileSync(new URL('skills/ai-sdlc/scripts/mutation-ranges.mjs', root), 'utf8');
  assert.doesNotMatch(code, /^\s*(\/\/|\/\*|\*)/m);
  assert.doesNotMatch(code, /\s\/\/\s/);
});

test('phase 4 describes what the script prints, when a run is incremental, what removed: is for, and names the equivalent-mutant rule the record step reads', () => {
  says(skill,
    'It prints `run:` (full with its reason, or incremental from the last passing quick gate\'s head to this one), `ranges:`, `lines:`, `removed:` and, for an incremental run, `changed:`.',
    'An incremental run lists only the story\'s lines changed since the last pass, plus the story lines next to a removal since then; a branch with no last pass, a last pass that is no longer an ancestor of HEAD, or an owner\'s request gives a full run.',
    'List the `removed:` hunks in the verification notes.',
    'stay alive with a one-line reason in the verification notes (the equivalent-mutant rule).');
});

test('ADR 0051 and the MUTINC-1 spec say an incremental run keeps the union of blame and the since-pass diff and finds a removal\'s neighbour by the diff or by blame', () => {
  says('docs/adr/0051-the-last-mutation-pass-is-a-git-ref-in-the-worktree.md',
    'An incremental run lists the union of two placements of the story\'s lines since the pass: `git blame` against the pass and the base, and the diff since the pass kept where blame against the base only names the story.',
    'the union never drops one; lines main brought in are in neither.',
    'a line the story changed and then reverted to the base text can appear on `ranges:` where a full run would not: it errs toward more mutation, never fewer');
  says('docs/specs/story/mutinc-1-incremental-mutation-after-return.md',
    'Incremental: every line that either `git blame HEAD ^<last pass> ^<base>` names (a commit after the last pass that the base does not hold) or `git diff -U0 -M <last pass> HEAD` adds and `git blame HEAD ^<base>` attributes to the story',
    'never loses one; and where a removal since the last pass sits next to a story line by the diff against the base or by blame, that line');
});
