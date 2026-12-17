import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./check-story.mjs', import.meta.url));

function run(t, profile, extra = [], input = '', id = '14') {
  const directory = mkdtempSync(join(tmpdir(), 'factory-check-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  if (profile !== undefined) writeFileSync(join(directory, 'profile.json'), profile);
  const result = spawnSync(process.execPath, [script, id, '--repo', 'owner/name', ...extra], {
    encoding: 'utf8', input, timeout: 15000, env: { ...process.env, AI_SDLC_HOME: directory },
  });
  return { ...result, path: join(directory, 'profile.json') };
}

const answer = result => {
  try { return JSON.parse(result.stdout); } catch { assert.fail('stdout is not JSON: ' + result.stdout + result.stderr); }
};

test('with no profile the check still says no tracker is set, and exits 0', t => {
  const result = run(t);
  assert.equal(result.status, 0, result.stderr);
  assert.match(answer(result).skipped, /No tracker is set for owner\/name/);
});

test('a profile that does not parse is a problem naming its path and the parse error, exit 1, no skip', t => {
  const text = '{ "workerPermissions": "unrestricted", }';
  let parseMessage;
  try { JSON.parse(text); } catch (error) { parseMessage = error.message; }
  const result = run(t, text);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  const body = answer(result);
  assert.equal(body.skipped, undefined);
  assert.ok(body.problem.includes(result.path), body.problem);
  assert.ok(body.problem.includes(parseMessage), body.problem);
});

test('with --snapshot a broken profile answers without reading stdin', t => {
  const result = run(t, '{ nope', ['--snapshot'], 'this is not a snapshot');
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.ok(answer(result).problem.includes(result.path));
  assert.doesNotMatch(result.stderr, /The story could not be read/);
});

test('a profile holding null is a problem, not no profile', t => {
  const result = run(t, 'null');
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(answer(result).problem, /must hold a JSON object/);
});

test('a valid profile still reaches the tracker checks', t => {
  const result = run(t, JSON.stringify({ repos: { 'owner/name': { readiness: { tracker: 'bogus' } } } }));
  assert.equal(result.status, 1);
  assert.match(answer(result).problem, /"bogus" is not a known tracker/);
});

test('the command keeps a Linear team prefix through its arguments and refuses a bare number', t => {
  const profile = JSON.stringify({ repos: { 'owner/name': { readiness: { tracker: 'linear' } } } });
  const keyed = run(t, profile, [], '', 'TEAM-14');
  assert.equal(keyed.status, 0, keyed.stdout + keyed.stderr);
  assert.equal(answer(keyed).inApp, true);
  const bare = run(t, profile);
  assert.equal(bare.status, 1, bare.stdout + bare.stderr);
  assert.match(answer(bare).problem, /team prefix/);
  const snapshot = JSON.stringify({ user: 'u', story: { id: 'OTHER-14', assignee: 'u', effort: 1 }, tasks: [], prs: [] });
  const other = run(t, profile, ['--snapshot'], snapshot, 'TEAM-14');
  assert.equal(other.status, 1, other.stdout + other.stderr);
  assert.match(answer(other).problem, /Snapshot story does not match requested story TEAM-14/);
});

test('both readers take the profile from the shared reader and hold no read of their own', () => {
  for (const file of ['../adapters/harnesses.mjs', './check-story.mjs']) {
    const source = readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');
    assert.ok(/from '\.\.\/mission-console\/profile\.mjs'/.test(source), file + ' imports the shared reader');
    assert.ok(!/profile\.json/.test(source), file + ' reads no profile.json itself');
  }
});

const stdinKillMs = 30000;

function piped(args, { feed = () => {}, env = process.env, cwd } = {}) {
  return new Promise(resolve => {
    const started = Date.now();
    const child = spawn(process.execPath, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    let killed = false;
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.stdin.on('error', () => {});
    const timer = setTimeout(() => { killed = true; child.kill(); }, stdinKillMs);
    child.on('close', code => {
      clearTimeout(timer);
      resolve({ code, killed, stdout, stderr, ms: Date.now() - started });
    });
    feed(child.stdin);
  });
}

function gaveUp(result, message) {
  assert.equal(result.killed, false, 'still running after ' + stdinKillMs + ' ms and had to be killed');
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.ok(result.stderr.includes(message), JSON.stringify(result.stderr) + ' does not say ' + JSON.stringify(message));
  assert.ok(result.ms < 15000, 'took ' + result.ms + ' ms to give up');
}

for (const [name, input, message] of [
  ['stdin open and nothing sent', undefined, 'No snapshot arrived on stdin within 5 seconds.'],
  ['stdin closed after nothing', '', 'The snapshot on stdin is empty.'],
  ['stdin closed after only whitespace', ' \r\n\t \n', 'The snapshot on stdin is empty.'],
]) {
  test('--snapshot with ' + name + ' exits 1 and says what to send', async t => {
    const directory = mkdtempSync(join(tmpdir(), 'factory-check-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const result = await piped([script, '14', '--repo', 'owner/name', '--snapshot'], { env: { ...process.env, AI_SDLC_HOME: directory }, feed: input === undefined ? () => {} : stdin => stdin.end(input) });
    gaveUp(result, 'The story could not be read: ' + message + ' Send the snapshot as JSON on stdin');
    assert.equal(result.stdout, '');
  });
}
