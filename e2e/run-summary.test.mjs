import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { passedLine, refusal, selectRuns } from './run.mjs';

const runUrl = new URL('./run.mjs', import.meta.url).href;
const only = harnesses => ({ harnesses });

test('selectRuns gives each harness only the scenarios it runs, in the selected order', () => {
  const scenarios = [
    { name: 'a' },
    { name: 'b', ...only(['Codex']) },
    { name: 'c', ...only(['Claude Code']) },
  ];
  assert.deepEqual(selectRuns(['Claude Code', 'Codex'], scenarios), [
    { harness: 'Claude Code', scenarios: ['a', 'c'] },
    { harness: 'Codex', scenarios: ['a', 'b'] },
  ]);
});

test('selectRuns follows the order of the harness names given', () => {
  assert.deepEqual(selectRuns(['Codex', 'Claude Code'], [{ name: 'a' }]), [
    { harness: 'Codex', scenarios: ['a'] },
    { harness: 'Claude Code', scenarios: ['a'] },
  ]);
});

test('selectRuns runs a scenario with an empty harness list nowhere', () => {
  assert.deepEqual(selectRuns(['Claude Code', 'Codex'], [{ name: 'a', ...only([]) }, { name: 'b' }]), [
    { harness: 'Claude Code', scenarios: ['b'] },
    { harness: 'Codex', scenarios: ['b'] },
  ]);
});

test('selectRuns gives a harness with nothing to run an empty list', () => {
  assert.deepEqual(selectRuns(['Claude Code'], [{ name: 'x', ...only(['Codex']) }]), [{ harness: 'Claude Code', scenarios: [] }]);
});

const codexOnly = [{ name: 'codex-start-without-session-stops', ...only(['Codex']) }];

test('refusal lets an in-app-only run through', () => {
  assert.equal(refusal([], ['GitHub Copilot app'], []), '');
});

test('refusal lets a mixed run through when one harness runs something', () => {
  const runs = [{ harness: 'Claude Code', scenarios: [] }, { harness: 'Codex', scenarios: ['codex-start-without-session-stops'] }];
  assert.equal(refusal(runs, ['GitHub Copilot app'], codexOnly), '');
});

test('refusal lets through a run where only one command-line harness has something to run', () => {
  const runs = [{ harness: 'Claude Code', scenarios: [] }, { harness: 'Codex', scenarios: ['codex-start-without-session-stops'] }];
  assert.equal(refusal(runs, [], codexOnly), '');
});

test('refusal names the scenario and the harness it runs on when nothing would run', () => {
  assert.equal(
    refusal([{ harness: 'Claude Code', scenarios: [] }], [], codexOnly),
    'None of the chosen harnesses runs these scenarios: codex-start-without-session-stops runs only on Codex.',
  );
});

test('refusal joins two scenarios with a semicolon and lists several harnesses with commas', () => {
  const scenarios = [{ name: 'one', ...only(['Codex']) }, { name: 'two', ...only(['Claude Code', 'Codex']) }];
  assert.equal(
    refusal([{ harness: 'Other', scenarios: [] }], [], scenarios),
    'None of the chosen harnesses runs these scenarios: one runs only on Codex; two runs only on Claude Code, Codex.',
  );
});

test('refusal says a scenario with an empty harness list runs on no harness', () => {
  assert.equal(
    refusal([{ harness: 'Claude Code', scenarios: [] }], [], [{ name: 'idle', ...only([]) }]),
    'None of the chosen harnesses runs these scenarios: idle runs on no harness.',
  );
});

test('passedLine counts each command-line harness on its own', () => {
  assert.equal(
    passedLine([{ harness: 'Claude Code', scenarios: ['a', 'b'] }, { harness: 'Codex', scenarios: ['a'] }], [], 9),
    'PASSED: Claude Code, 2 scenarios; Codex, 1 scenario, 9 steps',
  );
});

test('passedLine says 0 scenarios for a harness that ran none', () => {
  assert.equal(
    passedLine([{ harness: 'Claude Code', scenarios: [] }, { harness: 'Codex', scenarios: ['x'] }], [], 5),
    'PASSED: Claude Code, 0 scenarios; Codex, 1 scenario, 5 steps',
  );
});

test('passedLine puts the in-app part after the command-line parts', () => {
  assert.equal(
    passedLine([{ harness: 'Claude Code', scenarios: ['a', 'b', 'c'] }, { harness: 'Codex', scenarios: ['a', 'b', 'c', 'd'] }], ['GitHub Copilot app'], 120),
    'PASSED: Claude Code, 3 scenarios; Codex, 4 scenarios; GitHub Copilot app, in-app-story-to-merge, 120 steps',
  );
});

test('passedLine for an in-app-only run is unchanged', () => {
  assert.equal(passedLine([], ['GitHub Copilot app'], 7), 'PASSED: GitHub Copilot app, in-app-story-to-merge, 7 steps');
});

test('passedLine joins several in-app harness names with commas before the scenario name', () => {
  assert.equal(
    passedLine([{ harness: 'Claude Code', scenarios: ['a'] }], ['A', 'B'], 7),
    'PASSED: Claude Code, 1 scenario; A, B, in-app-story-to-merge, 7 steps',
  );
});

test('refusal says a scenario with no harnesses key runs on no harness when nothing ran', () => {
  assert.equal(
    refusal([], [], [{ name: 'bare' }]),
    'None of the chosen harnesses runs these scenarios: bare runs on no harness.',
  );
});

test('importing run.mjs starts no run', () => {
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', 'await import(process.argv[1]); console.log("imported")', runUrl, '--list'], {
    encoding: 'utf8', timeout: 30000, env: process.env,
  });
  assert.equal(run.error, undefined, String(run.error));
  assert.equal(run.stdout, 'imported\n', run.stdout + run.stderr);
  assert.equal(run.status, 0, run.stderr);
});
