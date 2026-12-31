import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openScoutStore as openStore } from '../e2e/scout-story.mjs';

const cli = fileURLToPath(new URL('jarvis.mjs', import.meta.url));
const killMs = 30000;
const hint = /Send the event as JSON on stdin/;
const timeoutMessage = 'No event arrived on stdin within 5 seconds. Send the event as JSON on stdin, for example: <json> | node jarvis.mjs record <db>.';
const quickMs = 4000;

function scratch(t) {
  const directory = mkdtempSync(join(tmpdir(), 'jarvis-record-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const db = join(directory, 'stories.db');
  openStore(db).close();
  return db;
}

function record(db, feed, nodeArgs = []) {
  return new Promise(resolve => {
    const started = Date.now();
    const child = spawn(process.execPath, [...nodeArgs, cli, 'record', db], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    let killed = false;
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.stdin.on('error', () => {});
    const timer = setTimeout(() => { killed = true; child.kill(); }, killMs);
    child.on('close', code => {
      clearTimeout(timer);
      resolve({ code, killed, stdout, stderr, ms: Date.now() - started });
    });
    feed(child.stdin);
  });
}

const create = title => JSON.stringify({ story: 'R-1', type: 'create', key: 'k1', title, detail: 'scratch brief', branch: 'b', worktree: 'w', harness: 'Codex' });

function events(db) {
  const store = openStore(db);
  try {
    return store.snapshot().flatMap(story => story.events);
  } finally {
    store.close();
  }
}

test('record with stdin open and nothing sent exits 1 on its own and records nothing', async t => {
  const db = scratch(t);
  const result = await record(db, () => {});
  assert.equal(result.killed, false, 'record was still running after ' + killMs + ' ms and had to be killed');
  assert.equal(result.code, 1);
  assert.equal(result.stderr.trim(), timeoutMessage);
  assert.equal(events(db).length, 0);
});

for (const [name, input] of [['nothing', ''], ['only whitespace', ' \r\n\t \n']]) {
  test('record with stdin closed after ' + name + ' exits 1 and records nothing', async t => {
    const db = scratch(t);
    const result = await record(db, stdin => stdin.end(input));
    assert.equal(result.killed, false);
    assert.equal(result.code, 1);
    assert.match(result.stderr, hint);
    assert.equal(events(db).length, 0);
    if (input === '') assert.ok(result.ms < quickMs, 'record took ' + result.ms + ' ms to give up on input that had already ended');
  });
}

test('record keeps an event whose last part arrives after the waiting limit, with a split character intact', async t => {
  const db = scratch(t);
  const bytes = Buffer.from(create('caf\u00e9 au lait'), 'utf8');
  const cut = bytes.indexOf(Buffer.from('\u00e9', 'utf8')) + 1;
  assert.equal(bytes[cut - 1], 0xc3);
  const result = await record(db, stdin => {
    stdin.write(bytes.subarray(0, cut));
    setTimeout(() => stdin.end(bytes.subarray(cut)), 6000);
  });
  assert.equal(result.killed, false);
  assert.equal(result.code, 0, result.stderr);
  const seq = JSON.parse(result.stdout).seq;
  const recorded = events(db);
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].seq, seq);
  assert.equal(recorded[0].detail, 'caf\u00e9 au lait');
});

test('record with an event piped at once exits 0 below the waiting limit', async t => {
  const db = scratch(t);
  const result = await record(db, stdin => stdin.end(create('piped at once')));
  assert.equal(result.killed, false);
  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.ms < quickMs, 'record took ' + result.ms + ' ms');
  assert.equal(events(db).length, 1);
});

test('record reports a stdin error at once, exits 1 and records nothing', async t => {
  const db = scratch(t);
  const preload = join(db, '..', 'break-stdin.mjs');
  writeFileSync(preload, [
    'const stdin = process.stdin;',
    'const on = stdin.on.bind(stdin);',
    'stdin.on = (name, listener) => {',
    '  const result = on(name, listener);',
    "  if (name === 'error') setImmediate(() => stdin.destroy(new Error('stdin broke')));",
    '  return result;',
    '};',
  ].join(' '));
  const result = await record(db, () => {}, ['--import', pathToFileURL(preload).href]);
  assert.equal(result.killed, false);
  assert.equal(result.code, 1);
  assert.equal(result.stderr.trim(), 'stdin broke');
  assert.ok(result.ms < quickMs, 'record took ' + result.ms + ' ms to report a stdin error');
  assert.equal(events(db).length, 0);
});

test('record names the empty input in its message when stdin closes after nothing', async t => {
  const db = scratch(t);
  const result = await record(db, stdin => stdin.end(''));
  assert.equal(result.code, 1);
  assert.equal(result.stderr.trim(), 'The event on stdin is empty. Send the event as JSON on stdin, for example: <json> | node jarvis.mjs record <db>.');
});

test('record accepts an event that starts with a UTF-8 byte order mark', async t => {
  const db = scratch(t);
  const result = await record(db, stdin => stdin.end('﻿' + create('after a mark')));
  assert.equal(result.code, 0, result.stderr);
  const recorded = events(db);
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].detail, 'after a mark');
});

test('record keeps a byte order mark inside a string value', async t => {
  const db = scratch(t);
  const result = await record(db, stdin => stdin.end(create('mark ﻿ inside')));
  assert.equal(result.code, 0, result.stderr);
  const story = openStore(db);
  try {
    assert.equal(story.snapshot()[0].title, 'mark ﻿ inside');
  } finally {
    story.close();
  }
});

const usage = 'Usage: node jarvis.mjs serve <db> [port] | record <db> | snapshot <db> [harness] | pending <db> | handover <db> <story> | ack <db> <seq> | watch <db> [interval-seconds] | watch-once <db> | wait <db> <story> [seconds] | wait-any <db> [after-seq] [seconds]';
const usageOf = command => usage.slice('Usage: node jarvis.mjs '.length).split(' | ').find(part => part.startsWith(command + ' '));
const listening = /Mission Console: http:/;

function folder(t) {
  const directory = mkdtempSync(join(tmpdir(), 'jarvis-cwd-'));
  t.after(() => rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return directory;
}

function run(cwd, args, { openStdin = false, until } = {}) {
  return new Promise(resolve => {
    const started = Date.now();
    const child = spawn(process.execPath, [cli, ...args], { cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    let killed = false;
    let reached = false;
    child.stdout.on('data', chunk => {
      stdout += chunk;
      if (until?.test(stdout)) {
        reached = true;
        child.kill();
      }
    });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.stdin.on('error', () => {});
    if (!openStdin) child.stdin.end();
    const timer = setTimeout(() => { killed = true; child.kill(); }, killMs);
    child.on('close', code => {
      clearTimeout(timer);
      resolve({ code, killed, reached, stdout, stderr, ms: Date.now() - started });
    });
  });
}

function refused(result, ...fragments) {
  assert.equal(result.killed, false, 'the command was still running after ' + killMs + ' ms');
  assert.equal(result.code, 1, 'exit ' + result.code + ', stdout ' + result.stdout + ', stderr ' + result.stderr);
  for (const fragment of fragments) assert.ok(result.stderr.includes(fragment), JSON.stringify(result.stderr) + ' does not name ' + JSON.stringify(fragment));
}

const orderMessage = command => 'The database path comes first: node jarvis.mjs ' + usageOf(command);
const noDatabase = (path, command) => 'No console database at ' + path + '. ' + orderMessage(command);

const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');

test('swapped handover creates no file, leaves the database unchanged and names the argument order', async t => {
  const db = scratch(t);
  const cwd = folder(t);
  const before = hash(db);
  const result = await run(cwd, ['handover', 'HOOK-1', db]);
  assert.deepEqual(readdirSync(cwd), []);
  assert.equal(hash(db), before);
  refused(result, 'HOOK-1', usageOf('handover'));
});

for (const [command, ...args] of [
  ['snapshot'], ['handover', 'S-1'], ['record'], ['pending'], ['ack', '1'], ['watch'], ['watch-once'], ['wait', 'S-1', '0'], ['wait-any', '0', '0'],
]) {
  test(command + ' refuses a database path that does not exist and creates nothing', async t => {
    const cwd = folder(t);
    const result = await run(cwd, [command, 'missing.sqlite', ...args], { openStdin: command === 'record', until: command === 'watch' ? /./ : undefined });
    assert.deepEqual(readdirSync(cwd), []);
    assert.equal(result.reached, false, 'the command ran instead of refusing: ' + result.stdout);
    refused(result, 'missing.sqlite', usageOf(command));
    assert.equal(result.stderr.trim(), noDatabase('missing.sqlite', command));
    if (command === 'record') assert.ok(result.ms < quickMs, 'record took ' + result.ms + ' ms to refuse');
  });
}

for (const [command, ...args] of [['snapshot', '--help'], ['serve', '--help', '0']]) {
  test(command + ' refuses a database path that starts with a dash with the usage line', async t => {
    const cwd = folder(t);
    const result = await run(cwd, [command, ...args], { until: listening });
    assert.deepEqual(readdirSync(cwd), []);
    assert.equal(result.reached, false, 'serve listened on ' + args[0]);
    refused(result, usage);
  });
}

test('serve still creates a new database and listens', async t => {
  const cwd = folder(t);
  const result = await run(cwd, ['serve', 'new.sqlite', '0'], { until: listening });
  assert.equal(result.reached, true, result.stderr);
  assert.ok(existsSync(join(cwd, 'new.sqlite')));
});

test('demo is refused with the usage line and never listens', async t => {
  const cwd = folder(t);
  const result = await run(cwd, ['demo', '0'], { until: listening });
  assert.deepEqual(readdirSync(cwd), []);
  assert.equal(result.reached, false, 'demo listened: ' + result.stdout);
  refused(result, usage);
});

for (const command of ['watch', 'wait-any']) {
  test('swapped ' + command + ' names the database argument, not the number check', async t => {
    const db = scratch(t);
    const cwd = folder(t);
    const result = await run(cwd, [command, 'HOOK-1', db]);
    assert.deepEqual(readdirSync(cwd), []);
    refused(result, 'HOOK-1', usageOf(command));
    assert.equal(result.stderr.trim(), noDatabase('HOOK-1', command));
  });
}

for (const [command, ...args] of [['handover'], ['wait', '0']]) {
  test('swapped ' + command + ' onto a leftover console still names the argument order', async t => {
    const db = scratch(t);
    const cwd = folder(t);
    openStore(join(cwd, 'HOOK-1')).close();
    const result = await run(cwd, [command, 'HOOK-1', db, ...args]);
    refused(result, 'Invalid story ID.', usageOf(command));
    assert.equal(result.stderr.trim(), 'Invalid story ID. ' + orderMessage(command));
  });
}

for (const [command, ...args] of [['handover'], ['wait', '0']]) {
  test(command + ' on a story that does not exist reports only that, without the argument order', async t => {
    const db = scratch(t);
    const cwd = folder(t);
    const result = await run(cwd, [command, db, 'NOPE-1', ...args]);
    refused(result);
    assert.equal(result.stderr.trim(), 'Story does not exist.');
    assert.deepEqual(readdirSync(cwd), []);
  });
}

for (const [command, ...args] of [['handover'], ['wait', '0']]) {
  test(command + ' reports a failure that is not an input error without the argument order', async t => {
    const db = scratch(t);
    const cwd = folder(t);
    const damaged = new DatabaseSync(db);
    damaged.prepare('INSERT INTO stories VALUES (?, ?)').run('R-1', 'not json');
    damaged.close();
    let expected;
    try {
      JSON.parse('not json');
    } catch (error) {
      expected = error.message;
    }
    const result = await run(cwd, [command, db, 'R-1', ...args]);
    refused(result);
    assert.equal(result.stderr.trim(), expected);
  });
}

for (const [name, argsFor] of [
  ['no command', () => []],
  ['an unknown command', db => ['bogus', db]],
  ['an inherited property name as the command', db => ['toString', db]],
  ['snapshot without a database', () => ['snapshot']],
  ['an argument past the last one', db => ['wait-any', db, '0', '0', 'extra']],
  ['seconds on a command that takes none', db => ['snapshot', db, 'Codex', '5']],
  ['an argument on a command that takes none', db => ['pending', db, 'extra']],
  ['ack without a seq', db => ['ack', db]],
  ['handover without a story', db => ['handover', db]],
  ['wait without a story', db => ['wait', db]],
]) {
  test(name + ' gets exactly the usage line and creates nothing', async t => {
    const db = scratch(t);
    const cwd = folder(t);
    const before = hash(db);
    const result = await run(cwd, argsFor(db), { until: listening });
    assert.equal(result.reached, false);
    refused(result);
    assert.equal(result.stderr.trim(), usage);
    assert.deepEqual(readdirSync(cwd), []);
    assert.equal(hash(db), before);
  });
}

test('the other commands still work on an existing database', async t => {
  const db = scratch(t);
  const cwd = folder(t);
  const created = await record(db, stdin => stdin.end(create('existing')));
  assert.equal(created.code, 0, created.stderr);
  const seq = String(JSON.parse(created.stdout).seq);
  for (const args of [['snapshot', db], ['snapshot', db, 'Codex'], ['pending', db], ['handover', db, 'R-1'], ['wait', db, 'R-1', '0'], ['wait-any', db, '0', '0'], ['watch-once', db], ['ack', db, seq]]) {
    const result = await run(cwd, args);
    assert.equal(result.code, 0, args[0] + ': ' + result.stderr);
  }
  assert.deepEqual(readdirSync(cwd), []);
});

function reviewing(t, profile) {
  const db = scratch(t);
  const home = folder(t);
  const setProfile = text => writeFileSync(join(home, 'profile.json'), text);
  if (profile !== undefined) setProfile(profile);
  const using = operation => {
    const store = openStore(db);
    try {
      return operation(store);
    } finally {
      store.close();
    }
  };
  const story = () => using(store => store.snapshot()[0]);
  let keys = 0;
  const event = (type, input = {}) => ({ story: 'R-1', type, key: 'limit-' + (keys += 1), revision: story().revision, ...input });
  const seed = (type, input) => {
    const next = event(type, input);
    using(store => store.record(next));
  };
  const done = { detail: 'Done.', command: 'node --test' };
  using(store => store.record(JSON.parse(create('limited'))));
  seed('handoff', done);
  seed('plan', { comparison: false, detail: 'Plan.' });
  seed('approve');
  const review = () => {
    while (story().phase !== 'review') seed('handoff', done);
  };
  review();
  const send = (type, input) => spawnSync(process.execPath, [cli, 'record', db], {
    input: JSON.stringify(event(type, input)), encoding: 'utf8', env: { ...process.env, AI_SDLC_HOME: home }, windowsHide: true, timeout: killMs,
  });
  const accepted = (type, input) => {
    const result = send(type, input);
    assert.equal(result.status, 0, result.stderr);
  };
  const refusedReturn = pattern => {
    const before = story();
    const result = send('return-to-build', { detail: 'A finding.' });
    assert.equal(result.status, 1, 'the return was accepted: ' + result.stdout);
    assert.match(result.stderr, pattern);
    assert.deepEqual(story(), before);
    return result.stderr;
  };
  const sendBack = () => {
    accepted('return-to-build', { detail: 'A finding.' });
    review();
  };
  return { home, setProfile, story, accepted, refusedReturn, sendBack };
}

for (const [name, profile] of [['no profile', undefined], ['a profile without the field', '{}']]) {
  test('record allows three returns from review with ' + name, t => {
    const review = reviewing(t, profile);
    for (let round = 0; round < 3; round += 1) review.sendBack();
    review.refusedReturn(/The review round limit is 3\./);
  });
}

test('record applies the profile limit, and a changed limit applies to the next return', t => {
  const review = reviewing(t, '{"reviewRoundLimit":1}');
  review.sendBack();
  review.refusedReturn(/The review round limit is 1\./);
  review.setProfile('{"reviewRoundLimit":2}');
  review.sendBack();
  review.refusedReturn(/The review round limit is 2\./);
});

for (const profile of ['{', '{"reviewRoundLimit":null}', '{"reviewRoundLimit":"3"}', '{"reviewRoundLimit":0}', '{"reviewRoundLimit":6}', '{"reviewRoundLimit":2.5}']) {
  test('record refuses a return from review under the profile ' + profile + ', naming its path', t => {
    const review = reviewing(t, profile);
    const said = review.refusedReturn(/profile/i);
    assert.ok(said.includes(join(review.home, 'profile.json')), said);
  });
}

test('record keeps an activity and a review handoff under a broken profile', t => {
  const review = reviewing(t, '{');
  review.accepted('activity', { detail: 'Reviewing.' });
  review.accepted('handoff', { detail: 'Clean.' });
  assert.equal(review.story().phase, 'publishing');
});
