import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

const title = 'Proven harnesses and operating systems';
const heading = new RegExp('^## ' + title + '\\r?$', 'm');

const section = () => {
  const runbook = read('skills/jarvis/RUNBOOK.md');
  const found = heading.exec(runbook);
  assert.ok(found, 'the runbook has no "## ' + title + '" section');
  return runbook.slice(found.index).split(/\r?\n## /)[0].split(/\r?\n/);
};

const holds = line => assert.ok(section().includes(line), 'the section lacks the line: ' + line);

test('the runbook states the proven pairs after the harness result table and before the command-line harnesses', () => {
  const runbook = read('skills/jarvis/RUNBOOK.md');
  const at = runbook.search(heading);
  const table = runbook.indexOf('| `noWorkers` |');
  const next = runbook.indexOf('## Harnesses driven from the command line');
  assert.ok(table >= 0 && next >= 0);
  assert.ok(at > table, 'the section is missing or comes before the "It prints" table');
  assert.ok(at < next, 'the section comes after "Harnesses driven from the command line"');
});

test('the runbook says what makes a harness and operating system pair proven', () => {
  holds('A harness and operating system pair is proven once a story, run by a model in that harness on that system, has gone the full loop: the worker starts, records its progress on the story, commits in its worktree, and resumes after the owner answers a decision. Scripted tests alone do not prove a pair. As of December 2026:');
});

test('the proven table says what has run for each harness on Windows, macOS and Linux', () => {
  const table = [
    '| Harness | Windows | macOS | Linux |',
    '|---|---|---|---|',
    '| Claude Code | Proven | Unproven | Unproven |',
    '| Codex | Unproven: ran one story end to end in November 2026 on an older version; not run live since the start path changed | Unproven | Unproven |',
    '| GitHub Copilot app | Proven: two stories ran end to end through retro on an Azure DevOps repository in December 2026 | Unproven | Unproven |',
  ];
  assert.deepEqual(section().filter(line => line.startsWith('|')), table);
});

test('the runbook says what the tests cover and what to expect on an unproven pair', () => {
  holds('For Claude Code and Codex, the Command Center, the story store and the worker start path are tested on Windows and Linux: the Tests workflow runs every test and the scripted end-to-end scenarios, which start workers through both harness rows without a model, on those two systems for each pull request when GitHub Actions runs. No automated run covers macOS. No scripted test starts a GitHub Copilot app worker; one scripted scenario runs the watch its extension starts, from the intake of a story to its merge. No test covers a real model session on any pair: its sign-in, its sandbox, its usage limits and how it runs the worker\'s commands.');
  holds('On an unproven pair, expect to be the first to try it. Start with a small story and watch its first worker turn on the board. In Claude Code or Codex, a sign-in, model or argument problem makes the start call fail within ten seconds and print the program\'s last lines; a turn that fails later is recorded on the story as a `turn-ended` event with its log. Open an issue with that output, the harness and the operating system.');
});

test('the runbook tells a Codex owner to check model access before the first story', () => {
  holds('In Codex, check before the first story that your account can use each model the profile names for Codex, by running one short Codex prompt with it: `node <harnesses> models codex` lists the models Codex knows, not the ones your account may use. In the November 2026 story the account refused the profile\'s models and usage limits ended several worker turns.');
});

test('the runbook says it is not known whether a Codex Jarvis chat wakes on its own', () => {
  holds('Whether a Codex Jarvis chat wakes on its own when a worker\'s turn ends is not known. The design does not rely on it: the daemon wakes the story\'s background Jarvis in the story\'s harness (see "Background Jarvis"), and the Jarvis chat reads the console feed at the start of each turn. In the November 2026 Codex story, on that older version, the background Jarvis woke on a worker\'s release and staffed the next role; that has not been seen on the current version.');
});

test('the runbook says how a pair becomes proven and who updates the table', () => {
  holds('A pair becomes proven when a story on it completes that loop; the story that proves it updates this table.');
});

test('the README Install section ends by pointing to the runbook section', () => {
  const anchor = title.toLowerCase().replaceAll(' ', '-');
  const pointer = 'Which harness and operating system pairs have run a real story, and what to expect on one that has not, is in the [factory runbook](skills/jarvis/RUNBOOK.md#' + anchor + ').';
  const readme = read('README.md');
  const restart = readme.indexOf('Then restart the harness');
  const at = readme.indexOf(pointer);
  const next = readme.indexOf('## State and the profile');
  assert.ok(restart >= 0 && next >= 0);
  assert.ok(at > restart, 'the pointer is missing or comes before "Then restart the harness"');
  assert.ok(at < next, 'the pointer comes after the Install section');
  assert.match(read('skills/jarvis/RUNBOOK.md'), heading);
});
