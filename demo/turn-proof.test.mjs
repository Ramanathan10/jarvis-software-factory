import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { isTurn, readProcess, scripted, stopTurn } from './turn-proof.mjs';

const quoted = text => (process.platform === 'win32' && /[ \t]/.test(text) ? '"' + text + '"' : text);
const program = quoted(process.execPath) + ' ' + quoted(scripted);
const at = '2026-01-02T03:04:05.000Z';
const found = (line, created = Date.parse(at) - 1000) => ({ line, created });

for (const flag of ['--session-id', '--resume']) {
  test('a scripted turn named by ' + flag + ' is the recorded turn', () => {
    assert.equal(isTurn(found(program + ' claude ' + flag + ' abc-1'), { session: 'abc-1', at }), true);
    assert.equal(isTurn(found(program + ' claude ' + flag + ' abc-1 --model x'), { session: 'abc-1', at }), true);
  });
}

for (const [name, line] of [
  ['the scripted program with another session', program + ' claude --resume other'],
  ['the session under another program', '/usr/bin/other claude --resume abc'],
  ['a script whose name only starts like the scripted one', program + '.bak claude --resume abc'],
  ['the session without a session flag', program + ' claude --other abc'],
  ['a longer session that starts the same', program + ' claude --resume abcd'],
]) {
  test(name + ' is not the recorded turn', () => {
    assert.equal(isTurn(found(line), { session: 'abc', at }), false);
  });
}

test('a process created after the turn was recorded is not that turn, one created at that instant is', () => {
  const line = program + ' claude --resume abc';
  assert.equal(isTurn(found(line, Date.parse(at)), { session: 'abc', at }), true);
  assert.equal(isTurn(found(line, Date.parse(at) + 1), { session: 'abc', at }), false);
});

test('a process that could not be read is not a turn', () => {
  assert.equal(isTurn(undefined, { session: 'abc', at }), false);
});

for (const [name, session, named] of [
  ['no session', undefined, 'undefined'],
  ['a numeric session', 123, '123'],
  ['a session that is a pattern at its start', '.*-1', 'abc-1'],
  ['a session that is a pattern at its end', 'a.*', 'abc'],
]) {
  test(name + ' proves nothing', () => {
    assert.equal(isTurn(found(program + ' claude --resume ' + named), { session, at }), false);
  });
}

function listing(t, stdout, status = 0) {
  const mocked = t.mock.method(childProcess, 'spawnSync', () => ({ status, stdout }));
  syncBuiltinESMExports();
  t.after(() => {
    mocked.mock.restore();
    syncBuiltinESMExports();
  });
  return mocked.mock;
}

test('a pid that is not a positive whole number is never looked up', t => {
  const calls = listing(t, '');
  for (const pid of [0, -1, 1.5, NaN, '12', undefined]) assert.equal(readProcess(pid), undefined, String(pid));
  assert.equal(calls.callCount(), 0);
});

const posix = { skip: process.platform === 'win32' && 'reads a ps line' };
const started = 'Sat Oct 31 12:00:00 2026';

test('a ps line dated with a two-digit day is read', posix, t => {
  listing(t, '  ' + started + '  node turn.mjs --resume abc  \n');
  assert.deepEqual(readProcess(12), { line: 'node turn.mjs --resume abc', created: Date.parse(started) });
});

test('a failed ps listing is not read, whatever it printed', posix, t => {
  listing(t, started + ' node turn.mjs\n', 1);
  assert.equal(readProcess(12), undefined);
});

test('a ps line that does not begin with its date is not read', posix, t => {
  listing(t, 'warning ' + started + ' node turn.mjs\n');
  assert.equal(readProcess(12), undefined);
});

function onPlatform(t, name) {
  const original = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: name, configurable: true, enumerable: true });
  t.after(() => Object.defineProperty(process, 'platform', original));
}

function signals(t, code) {
  const sent = [];
  t.mock.method(process, 'kill', (pid, signal) => {
    sent.push([pid, signal]);
    if (code) throw Object.assign(new Error('refused by the test'), { code });
    return true;
  });
  return sent;
}

const prefix = () => quoted(process.execPath) + ' ' + quoted(scripted) + ' ';
const recorded = { session: 'abc-1', at };

for (const [status, result] of [[0, 'stopped'], [3, 'gone'], [4, 'unproven'], [5, 'unproven'], [1, 'unproven'], [null, 'unproven']]) {
  test('on Windows a PowerShell exit code of ' + status + ' is ' + result + ' and no process is signalled from node', t => {
    onPlatform(t, 'win32');
    const sent = signals(t);
    const calls = listing(t, '', status);
    assert.equal(stopTurn(4242, recorded), result);
    assert.equal(calls.callCount(), 1);
    assert.deepEqual(sent, []);
  });
}

test('on Windows the proof and the stop are one PowerShell call that carries the pid, session, time and program', t => {
  onPlatform(t, 'win32');
  signals(t);
  const calls = listing(t, '', 0);
  stopTurn(4242, recorded);
  const [command, args, options] = calls.calls[0].arguments;
  assert.equal(command, 'powershell.exe');
  assert.deepEqual(args.slice(0, 3), ['-NoProfile', '-NonInteractive', '-Command']);
  assert.equal(args.length, 4);
  assert.equal(options.env.DEMO_PID, '4242');
  assert.equal(options.env.DEMO_SESSION, 'abc-1');
  assert.equal(options.env.DEMO_AT, at);
  assert.equal(options.env.DEMO_PREFIX, prefix());
  const script = args[3];
  assert.doesNotMatch(command + ' ' + script, /taskkill|Stop-Process| \/T\b/i);
  assert.equal(script.split('.Kill(').length, 2);
  for (const proof of ['StartsWith($env:DEMO_PREFIX', '$env:DEMO_SESSION', '-gt $at', '$p.StartTime', '$c.CreationDate']) {
    assert.ok(script.includes(proof), 'the script does not check ' + proof);
    assert.ok(script.indexOf(proof) < script.indexOf('.Kill('), proof + ' is checked after the kill');
  }
  assert.ok(script.lastIndexOf('exit 4') < script.indexOf('.Kill('), 'the last refusal comes after the kill');
  const handle = script.indexOf('$p.Handle');
  assert.ok(handle > 0, 'the script never reads $p.Handle to pin the process');
  for (const later of ['$p.StartTime', '$c.CreationDate', '.Kill(']) {
    assert.ok(handle < script.indexOf(later), '$p.Handle is read after ' + later);
  }
  assert.ok(script.includes('try { $null = $p.Handle } catch { exit 4 }'), 'a failed Handle read does not exit 4');
  assert.ok(script.includes('$started = $started.AddTicks(-($started.Ticks % 10000))'), 'the start time is not cut to the millisecond');
  assert.ok(!script.includes('"'), 'the script holds a double quote, which Windows argument parsing would eat');
});

for (const [name, pid, proof] of [
  ['a pid of zero', 0, recorded],
  ['a negative pid', -1, recorded],
  ['a fractional pid', 1.5, recorded],
  ['a pid that is not a number', NaN, recorded],
  ['a pid given as text', '4242', recorded],
  ['no session', 4242, { session: undefined, at }],
  ['a session with a space', 4242, { session: 'abc 1', at }],
  ['a session that is a pattern', 4242, { session: '.*', at }],
  ['an empty session', 4242, { session: '', at }],
  ['a time that is not a date', 4242, { session: 'abc-1', at: 'later' }],
  ['no time', 4242, { session: 'abc-1', at: undefined }],
]) {
  test('on Windows ' + name + ' proves nothing, starts no PowerShell and signals nothing', t => {
    onPlatform(t, 'win32');
    const sent = signals(t);
    const calls = listing(t, '', 0);
    assert.equal(stopTurn(pid, proof), 'unproven');
    assert.equal(calls.callCount(), 0);
    assert.deepEqual(sent, []);
  });
}

const later = '2026-12-31T00:00:00.000Z';
const turnLine = (session = 'abc-1', program = prefix()) => started + ' ' + program + 'claude --resume ' + session + '\n';

test('off Windows a turn that ps proves is stopped through its process group', t => {
  onPlatform(t, 'linux');
  const sent = signals(t);
  const calls = listing(t, turnLine());
  assert.equal(stopTurn(4242, { session: 'abc-1', at: later }), 'stopped');
  assert.equal(calls.callCount(), 1);
  assert.deepEqual(sent, [[-4242, 'SIGKILL']]);
});

for (const [name, code, result] of [
  ['already gone (ESRCH)', 'ESRCH', 'gone'],
  ['not allowed (EPERM)', 'EPERM', 'unproven'],
  ['refused for another reason', 'EINVAL', 'unproven'],
]) {
  test('off Windows a proven turn whose group is ' + name + ' is ' + result, t => {
    onPlatform(t, 'linux');
    const sent = signals(t, code);
    listing(t, turnLine());
    assert.equal(stopTurn(4242, { session: 'abc-1', at: later }), result);
    assert.deepEqual(sent, [[-4242, 'SIGKILL']]);
  });
}

for (const [name, output, status, proof] of [
  ['another program', () => turnLine('abc-1', '/usr/bin/other '), 0, { session: 'abc-1', at: later }],
  ['another session', () => turnLine('other'), 0, { session: 'abc-1', at: later }],
  ['a process created after the turn was recorded', () => turnLine(), 0, { session: 'abc-1', at: '2026-10-01T00:00:00.000Z' }],
  ['a ps listing that failed', () => turnLine(), 1, { session: 'abc-1', at: later }],
  ['a ps listing with no process', () => '', 0, { session: 'abc-1', at: later }],
]) {
  test('off Windows ' + name + ' is unproven and no process group is signalled', t => {
    onPlatform(t, 'linux');
    const sent = signals(t);
    listing(t, output(), status);
    assert.equal(stopTurn(4242, proof), 'unproven');
    assert.deepEqual(sent, []);
  });
}

test('off Windows a pid that is not a positive whole number is not looked up or signalled', t => {
  onPlatform(t, 'linux');
  const sent = signals(t);
  const calls = listing(t, turnLine());
  for (const pid of [0, -1, 1.5, NaN, '4242', undefined]) assert.equal(stopTurn(pid, { session: 'abc-1', at: later }), 'unproven', String(pid));
  assert.equal(calls.callCount(), 0);
  assert.deepEqual(sent, []);
});
