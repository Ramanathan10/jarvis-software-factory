import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const run = fileURLToPath(new URL('./run.mjs', import.meta.url));
const readme = readFileSync(new URL('./README.md', import.meta.url), 'utf8');
const repo = fileURLToPath(new URL('..', import.meta.url));

function runRunner(t, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [run, ...args], { cwd: repo, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const timer = setTimeout(() => child.kill(), timeoutMs);
    t.after(() => { clearTimeout(timer); child.kill(); });
    child.on('error', reject);
    child.on('close', (status, signal) => {
      clearTimeout(timer);
      resolve({ status, signal, stdout, stderr });
    });
  });
}

const lines = text => text.split(/\r?\n/).filter(Boolean);

test('naming only a scenario that none of the chosen harnesses runs is refused before anything starts', async t => {
  const result = await runRunner(t, ['Claude Code', 'codex-start-without-session-stops'], 30000);
  assert.equal(result.signal, null, 'the runner was stopped by ' + result.signal);
  assert.ok(!/PASSED:/.test(result.stdout), result.stdout);
  assert.equal(result.status, 2, 'exit ' + result.status + '\n' + result.stdout + result.stderr);
  assert.equal(result.stdout.trim(), '', 'nothing starts, so nothing prints: ' + result.stdout);
  const [first, second] = lines(result.stderr);
  assert.equal(first, 'None of the chosen harnesses runs these scenarios: codex-start-without-session-stops runs only on Codex.');
  assert.ok(second.startsWith('Usage: node e2e/run.mjs'), second);
});

test('the usage text says a scenario can leave harnesses out', async t => {
  const result = await runRunner(t, ['Claude Code', 'codex-start-without-session-stops'], 30000);
  const line = lines(result.stderr).find(text => text.startsWith('Without a harness'));
  assert.equal(line, 'Without a harness, every scenario runs once for each harness whose workers start from the command line (Claude Code, Codex), except those its harnesses export leaves out');
});

test('a Codex-only scenario run for every harness counts Claude Code as 0 and Codex as 1', async t => {
  const result = await runRunner(t, ['codex-start-without-session-stops'], 150000);
  assert.equal(result.signal, null, 'the runner was stopped by ' + result.signal + '\n' + result.stdout + result.stderr);
  assert.equal(result.status, 0, 'exit ' + result.status + '\n' + result.stdout + result.stderr);
  const output = lines(result.stdout);
  assert.match(output.at(-1), /^PASSED: Claude Code, 0 scenarios; Codex, 1 scenario, \d+ steps$/, output.at(-1));
  assert.ok(!output.some(line => line.startsWith('# Claude Code:')), 'Claude Code ran a scenario:\n' + result.stdout);
  assert.ok(output.some(line => line.startsWith('# Codex: codex-start-without-session-stops:')), result.stdout);
});

test('a failing scenario ends the run with a FAILED line naming it, and exits 1', async t => {
  const result = await runRunner(t, ['Codex', 'codex-start-without-session-stops', '--turn-seconds', '0.001'], 60000);
  const kept = /^# Kept for inspection: (.+)$/m.exec(result.stdout)?.[1];
  if (kept) t.after(() => rmSync(kept, { recursive: true, force: true }));
  assert.equal(result.signal, null, 'the runner was stopped by ' + result.signal);
  assert.equal(result.status, 1, 'exit ' + result.status + '\n' + result.stdout + result.stderr);
  assert.equal(lines(result.stdout).at(-1), 'FAILED: Codex: codex-start-without-session-stops');
  assert.ok(!/PASSED:/.test(result.stdout), result.stdout);
});

test('a failing run names every failed scenario, separated by commas', async t => {
  const result = await runRunner(t, ['--turn-seconds', '0.001', 'answer-before-release'], 90000);
  for (const match of result.stdout.matchAll(/^# Kept for inspection: (.+)$/gm)) t.after(() => rmSync(match[1], { recursive: true, force: true }));
  assert.equal(result.signal, null, 'the runner was stopped by ' + result.signal);
  assert.equal(result.status, 1, 'exit ' + result.status + '\n' + result.stdout + result.stderr);
  assert.equal(lines(result.stdout).at(-1), 'FAILED: Claude Code: answer-before-release, Codex: answer-before-release');
});

test('an in-app run prints the app harness and its scenario in the PASSED line', async t => {
  const result = await runRunner(t, ['in-app-story-to-merge'], 90000);
  assert.equal(result.signal, null, 'the runner was stopped by ' + result.signal);
  assert.equal(result.status, 0, 'exit ' + result.status + '\n' + result.stdout + result.stderr);
  assert.match(lines(result.stdout).at(-1), /^PASSED: GitHub Copilot app, in-app-story-to-merge, \d+ steps$/);
});

test('the README says each harness runs the scenarios that name it, and what the last line reports', () => {
  assert.ok(readme.includes('Without it, every scenario runs once as a story in each harness whose workers start from the command line, Claude Code and Codex, except a scenario that names its harnesses (step 1 of "A bug becomes a scenario"), and `in-app-story-to-merge` runs once as a GitHub Copilot app story.'));
  assert.ok(readme.includes('Its last line is `PASSED:` with how many scenarios each harness ran and the step count, or `FAILED:` naming each failed scenario. Naming only scenarios that none of the chosen harnesses runs exits 2 before anything starts.'));
  assert.ok(!readme.includes('every scenario runs once as a Claude Code story and once as a Codex story'));
});
