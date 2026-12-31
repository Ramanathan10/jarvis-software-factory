import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { createServer } from 'node:net';
import { delimiter, isAbsolute, join, relative } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { requestStart } from '../command-center/serve.mjs';
import { openScoutStore as openStore } from '../e2e/scout-story.mjs';
import { alive, freePort, runner, sandbox, sleep } from './test-demo.mjs';

const pathKey = env => Object.keys(env).find(key => key.toUpperCase() === 'PATH') ?? 'PATH';
const inside = (root, path) => {
  const step = relative(root, path);
  return Boolean(step) && !step.startsWith('..') && !isAbsolute(step);
};

function refused(box, args, message, env = {}) {
  const result = spawnSync(process.execPath, [runner, ...args, '--no-open'], { env: { ...box.env, ...env }, encoding: 'utf8', timeout: 30000, input: 'q\n', windowsHide: true });
  const said = result.stdout + result.stderr;
  assert.doesNotMatch(said, /MODULE_NOT_FOUND|Cannot find module/);
  assert.notEqual(result.status, null, 'the demo was still running after 30 s:\n' + said);
  assert.notEqual(result.status, 0, said);
  assert.match(result.stderr, message);
  assert.doesNotMatch(said, /http:\/\/127\.0\.0\.1:\d+/);
}

function kept(folder) {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'keep.txt'), 'mine');
  return () => {
    assert.deepEqual(readdirSync(folder), ['keep.txt']);
    assert.equal(readFileSync(join(folder, 'keep.txt'), 'utf8'), 'mine');
  };
}

test('port 4174 is refused by name and nothing is created', t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  refused(box, ['4174', '--home', home], /live Command Center/);
  assert.equal(existsSync(home), false);
  assert.ok(box.untouched());
});

test('a home that is AI_SDLC_HOME is refused and nothing in it is deleted', async t => {
  const box = sandbox(t);
  refused(box, [String(await freePort()), '--home', box.factory], /AI.SDLC/i);
  assert.ok(box.untouched());
});

test('a home that is the default ~/.ai-sdlc is refused and nothing in it is deleted', async t => {
  const box = sandbox(t);
  const home = join(box.user, '.ai-sdlc');
  const same = kept(home);
  refused(box, [String(await freePort()), '--home', home], /AI.SDLC/i, { AI_SDLC_HOME: undefined, AI_SDLC_CONSOLE_DB: undefined });
  same();
});

const marked = [
  ['an empty', []],
  ['a marked', ['.demo-home']],
];

for (const [name, files] of marked) {
  const fill = folder => {
    mkdirSync(folder, { recursive: true });
    for (const file of files) writeFileSync(join(folder, file), '');
    return () => assert.deepEqual(readdirSync(folder), files);
  };

  test(name + ' home that is AI_SDLC_HOME is refused when the database is elsewhere', async t => {
    const box = sandbox(t);
    const home = join(box.root, 'sdlc-home');
    const same = fill(home);
    refused(box, [String(await freePort()), '--home', home], /is the AI SDLC home/, { AI_SDLC_HOME: home });
    same();
  });

  test(name + ' home that is the default ~/.ai-sdlc is refused with AI_SDLC_HOME ' + 'unset or elsewhere', async t => {
    const box = sandbox(t);
    const home = join(box.user, '.ai-sdlc');
    const same = fill(home);
    for (const factory of [undefined, box.factory]) {
      refused(box, [String(await freePort()), '--home', home], /is the AI SDLC home/, { AI_SDLC_HOME: factory });
      same();
    }
    assert.ok(box.untouched());
  });
}

test('a link to AI_SDLC_HOME is refused as the same folder', async t => {
  const box = sandbox(t);
  const home = join(box.root, 'sdlc-home');
  const link = join(box.root, 'another-name');
  mkdirSync(home);
  symlinkSync(home, link, 'junction');
  refused(box, [String(await freePort()), '--home', link], /is the AI SDLC home/, { AI_SDLC_HOME: home });
  assert.deepEqual(readdirSync(home), []);
});

for (const port of [1, 65535]) {
  test('port ' + port + ' is inside the accepted range', async t => {
    const box = sandbox(t);
    const home = join(box.root, 'demo-home');
    const server = createServer();
    await new Promise(done => server.once('error', done).listen(port, '127.0.0.1', done));
    t.after(() => server.close());
    refused(box, [String(port), '--home', home], new RegExp('Port ' + port + ' is in use'));
    assert.equal(existsSync(home), false);
  });
}

test('a marked home that holds the live console database is refused and the database is kept', async t => {
  const box = sandbox(t);
  const home = join(box.root, 'live');
  const db = join(home, 'console', 'jarvis-missions.sqlite');
  mkdirSync(join(home, 'console'), { recursive: true });
  writeFileSync(join(home, '.demo-home'), '');
  writeFileSync(db, 'live');
  refused(box, [String(await freePort()), '--home', home], /holds its database/, { AI_SDLC_CONSOLE_DB: db });
  assert.equal(readFileSync(db, 'utf8'), 'live');
});

test('a link to a marked home that holds the live console database is refused and the database is kept', async t => {
  const box = sandbox(t);
  const home = join(box.root, 'live');
  const link = join(box.root, 'linked-home');
  const db = join(home, 'console', 'jarvis-missions.sqlite');
  mkdirSync(join(home, 'console'), { recursive: true });
  writeFileSync(join(home, '.demo-home'), '');
  writeFileSync(db, 'live');
  symlinkSync(home, link, 'junction');
  refused(box, [String(await freePort()), '--home', link], /holds its database/, { AI_SDLC_CONSOLE_DB: db });
  assert.equal(readFileSync(db, 'utf8'), 'live');
});

test('a non-empty folder without the marker file is refused and nothing in it is deleted', async t => {
  const box = sandbox(t);
  const home = join(box.root, 'someones-folder');
  const same = kept(home);
  refused(box, [String(await freePort()), '--home', home], /\.demo-home/);
  same();
});

async function start(box, home, extra) {
  const demo = box.launch([String(await freePort()), '--home', home, '--pace', '3', '--no-open'], extra);
  await demo.ready;
  return demo;
}

test('a home under the user\'s home folder gets the marker file and a warning naming --home', async t => {
  const box = sandbox(t);
  const home = join(box.user, 'demo-home');
  const demo = await start(box, home);
  assert.match(demo.output, /--home/);
  assert.ok(existsSync(join(home, '.demo-home')));
  assert.equal(await demo.stop(), 0, demo.output);
  assert.equal(existsSync(home), false);
  assert.ok(box.untouched());
});

test('a home given as a Windows short path still gets the warning', { skip: process.platform !== 'win32' && 'short paths are a Windows form' }, async t => {
  const box = sandbox(t);
  const home = join(box.user, 'a-long-demo-home-name');
  mkdirSync(home);
  const short = spawnSync('cmd.exe', ['/d', '/c', 'for %I in ("' + home + '") do @echo %~sI'], { encoding: 'utf8', windowsVerbatimArguments: true }).stdout.trim();
  if (!short || short.toLowerCase() === home.toLowerCase()) return t.skip('this volume makes no short names');
  const demo = await start(box, short);
  assert.match(demo.output, /--home/);
  assert.equal(await demo.stop(), 0, demo.output);
});

test('a leftover demo home with the marker file is wiped and the marker then names the new demo', async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  mkdirSync(join(home, 'old', 'nested'), { recursive: true });
  writeFileSync(join(home, '.demo-home'), '');
  writeFileSync(join(home, 'leftover.txt'), 'old');
  writeFileSync(join(home, 'old', 'nested', 'leftover.txt'), 'old');
  const demo = await start(box, home);
  assert.equal(existsSync(join(home, 'leftover.txt')), false);
  assert.equal(existsSync(join(home, 'old')), false);
  assert.equal(readFileSync(join(home, '.demo-home'), 'utf8'), String(demo.child.pid));
  assert.equal(await demo.stop(), 0, demo.output);
});

test('a marker that is a link out of the home is replaced by a regular file and the file it pointed at is kept', async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  const outside = join(box.root, 'outside.txt');
  mkdirSync(home);
  writeFileSync(outside, 'mine');
  try {
    symlinkSync(outside, join(home, '.demo-home'), 'file');
  } catch (error) {
    if (error.code === 'EPERM' || error.code === 'EACCES') return t.skip('symlinks need privilege here');
    throw error;
  }
  const demo = await start(box, home);
  assert.equal(readFileSync(outside, 'utf8'), 'mine');
  const marker = lstatSync(join(home, '.demo-home'));
  assert.equal(marker.isSymbolicLink(), false);
  assert.equal(marker.isFile(), true);
  assert.equal(readFileSync(join(home, '.demo-home'), 'utf8'), String(demo.child.pid));
  assert.equal(await demo.stop(), 0, demo.output);
  assert.equal(readFileSync(outside, 'utf8'), 'mine');
});

function removals(box) {
  const log = join(box.root, 'removed.jsonl');
  const flag = join(box.root, 'fail-delete');
  const file = join(box.root, 'delete-preload.mjs');
  writeFileSync(file, [
    'import fs from "node:fs";',
    'import { syncBuiltinESMExports } from "node:module";',
    'if (/demo[\\\\/]run\\.mjs$/.test(process.argv[1] ?? "")) {',
    '  const rm = fs.rmSync;',
    '  fs.rmSync = function (path, options) {',
    '    fs.appendFileSync(' + JSON.stringify(log) + ', JSON.stringify(String(path)) + "\\n");',
    '    if (fs.existsSync(' + JSON.stringify(flag) + ') && /(^|[\\\\/])worktrees$/.test(String(path))) throw Object.assign(new Error("in use, refused by the test"), { code: "EBUSY" });',
    '    return rm.apply(this, arguments);',
    '  };',
    '  syncBuiltinESMExports();',
    '}',
  ].join('\n'));
  return {
    env: { NODE_OPTIONS: '--import=' + pathToFileURL(file).href },
    fail: () => writeFileSync(flag, ''),
    mend: () => rmSync(flag),
    done: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []),
  };
}

test('a clean stop deletes the marker file after the rest of the home, and the home last', async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  const deletes = removals(box);
  const demo = await start(box, home, deletes.env);
  const before = deletes.done().length;
  assert.equal(await demo.stop(), 0, demo.output);
  const order = deletes.done().slice(before).map(path => relative(home, path));
  assert.ok(order.length > 2, order.join());
  assert.deepEqual(order.slice(-2), ['.demo-home', '']);
  assert.equal(order.filter(name => name === '.demo-home').length, 1);
  assert.equal(existsSync(home), false);
});

test('a delete that fails leaves the marker file, so the next start still wipes the home', async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  const deletes = removals(box);
  const first = await start(box, home, deletes.env);
  const stale = join(home, 'worktrees', 'LUMEN-12', 'stale.txt');
  writeFileSync(stale, 'old');
  deletes.fail();
  assert.equal(await first.stop(), 1, first.output);
  assert.match(first.output, /could not stop cleanly and delete .*demo-home/);
  assert.ok(existsSync(join(home, '.demo-home')), 'the marker file went before the rest of the home');
  assert.ok(existsSync(stale));
  deletes.mend();
  const second = await start(box, home, deletes.env);
  assert.equal(existsSync(stale), false);
  assert.equal(readFileSync(join(home, '.demo-home'), 'utf8'), String(second.child.pid));
  assert.equal(await second.stop(), 0, second.output);
  assert.equal(existsSync(home), false);
});

test('a stop deletes the home when its marker file is already gone', async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  const demo = await start(box, home);
  rmSync(join(home, '.demo-home'));
  assert.equal(await demo.stop(), 0, demo.output);
  assert.equal(existsSync(home), false);
});

function programs(root) {
  const folders = ['claude', 'codex', 'gh'].map(name => {
    const folder = join(root, 'fake-' + name);
    mkdirSync(folder);
    for (const file of [name, name + '.exe', name + '.cmd']) writeFileSync(join(folder, file), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    return folder;
  });
  return folders.join(delimiter);
}

function assertIsolated(path, root) {
  const folders = path.split(delimiter).filter(Boolean);
  const first = names => folders.flatMap(folder => names.map(name => join(folder, name))).find(file => existsSync(file));
  const forms = name => (process.platform === 'win32' ? ['.exe', '.com', '.cmd', '.bat', '.ps1'].map(extension => name + extension) : [name]);
  assert.equal(first(forms('claude')), undefined);
  assert.equal(first(forms('codex')), undefined);
  if (process.platform === 'win32') assert.equal(first(['gh.exe']), undefined);
  else assert.ok(inside(root, first(['gh'])), 'gh resolves to ' + first(['gh']) + ', not the stand-in');
}

test('the demo\'s Command Center gets a PATH with no model program and no real gh', async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  const seen = join(box.root, 'seen.jsonl');
  const probe = join(box.root, 'probe.mjs');
  writeFileSync(probe, 'import { appendFileSync } from "node:fs";\n' +
    'appendFileSync(' + JSON.stringify(seen) + ', JSON.stringify({ script: process.argv[1], path: process.env.PATH ?? process.env.Path }) + "\\n");\n');
  const key = pathKey(box.env);
  const demo = await start(box, home, { [key]: programs(box.root) + delimiter + box.env[key], NODE_OPTIONS: '--import=' + pathToFileURL(probe).href });
  const daemon = readFileSync(seen, 'utf8').trim().split('\n').map(line => JSON.parse(line)).find(item => /demo[\\/]daemon\.mjs$/.test(item.script ?? ''));
  assert.ok(daemon, 'demo/daemon.mjs did not run');
  assertIsolated(daemon.path, realpathSync.native(home));
  assert.equal(await demo.stop(), 0, demo.output);
});

for (const git of [true, false]) {
  test('the shared isolation setup ' + (git ? 'runs git init for the rig' : 'creates no repository for the demo'), async t => {
    const rig = await import('../e2e/rig.mjs');
    assert.equal(typeof rig.isolate, 'function', 'e2e/rig.mjs exports no isolate function');
    const box = realpathSync.native(mkdtempSync(join(tmpdir(), 'stage-isolate-')));
    const root = join(box, 'root');
    mkdirSync(root);
    const key = pathKey(process.env);
    const tokens = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'];
    const before = Object.fromEntries([key, ...tokens].map(name => [name, process.env[name]]));
    t.after(() => {
      for (const [name, value] of Object.entries(before)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      rmSync(box, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    });
    process.env[key] = programs(box) + delimiter + before[key];
    for (const name of tokens) process.env[name] = 'invented';
    const { env } = await rig.isolate(root, { git, without: process.platform === 'win32' ? ['gh.exe'] : [] });
    assertIsolated(env[pathKey(env)], root);
    for (const name of ['AI_SDLC_HOME', 'AI_SDLC_CONSOLE_DB', 'GH_CONFIG_DIR']) assert.ok(inside(root, env[name]), name + ' is ' + env[name]);
    for (const name of tokens) assert.equal(env[name], undefined, name);
    assert.equal(env.AI_SDLC_HOME, join(root, 'work', '.factory-e2e'));
    assert.deepEqual(readdirSync(root, { recursive: true }).filter(path => /(^|[\\/])\.git$/.test(path)), git ? [join('work', '.git')] : []);
  });
}

for (const [name, args] of [
  ['two ports', ['4300', '4301']],
  ['a port that is not a number', ['abc']],
  ['a fractional port', ['4300.5']],
  ['port 0', ['0']],
  ['a port above 65535', ['65536']],
  ['a negative pace', ['--pace=-1']],
  ['a pace above 100', ['--pace', '101']],
  ['a pace that is not a number', ['--pace', 'fast']],
]) {
  test(name + ' is refused with the usage line and nothing is created', t => {
    const box = sandbox(t);
    const home = join(box.root, 'demo-home');
    refused(box, [...args, '--home', home], /Usage: node demo\/run\.mjs \[port\]/);
    assert.equal(existsSync(home), false);
  });
}

test('a home that is a file is refused and the file is kept', async t => {
  const box = sandbox(t);
  const home = join(box.root, 'notes.txt');
  writeFileSync(home, 'mine');
  refused(box, [String(await freePort()), '--home', home], /is not a folder/);
  assert.equal(readFileSync(home, 'utf8'), 'mine');
});

test('a port already in use is refused and nothing is created', async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  const server = createServer();
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  refused(box, [String(server.address().port), '--home', home], /is in use/);
  assert.equal(existsSync(home), false);
});

test('a home another running demo marks as its own is refused and kept', async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  mkdirSync(home);
  writeFileSync(join(home, '.demo-home'), String(process.pid));
  writeFileSync(join(home, 'keep.txt'), 'mine');
  refused(box, [String(await freePort()), '--home', home], new RegExp('A demo \\(process ' + process.pid + '\\) is using'));
  assert.deepEqual(readdirSync(home).toSorted(), ['.demo-home', 'keep.txt']);
});

const userName = userInfo().username.toLowerCase();

test('a home outside the home folder whose path holds the user name gets the warning', async t => {
  const box = sandbox(t);
  const demo = await start(box, join(box.root, userName + '-demo'));
  assert.match(demo.output, /Warning: .*--home/);
  assert.equal(await demo.stop(), 0, demo.output);
});

test('a home outside the home folder without the user name gets no warning', async t => {
  const box = sandbox(t);
  if (box.root.toLowerCase().includes(userName)) return t.skip('the temporary folder holds the user name');
  const demo = await start(box, join(box.root, 'demo-home'));
  assert.doesNotMatch(demo.output, /Warning/);
  assert.equal(await demo.stop(), 0, demo.output);
});

async function within(ms, what, check) {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = await check();
    if (found) return found;
    assert.ok(Date.now() < deadline, 'Timed out waiting for ' + what);
    await sleep(200);
  }
}

const script = (box, file) => box.started().filter(item => (item.args[0] ?? '').replaceAll('\\', '/').endsWith(file));

for (const [pace, quiet] of [['0', '250'], ['100', '150000']]) {
  test('at pace ' + pace + ' the Command Center gets a Jarvis quiet period of ' + quiet + ' ms', async t => {
    const box = sandbox(t);
    const port = String(await freePort());
    const demo = box.launch([port, '--home', join(box.root, 'demo-home'), '--pace', pace, '--no-open']);
    await demo.ready;
    assert.deepEqual(script(box, 'demo/daemon.mjs').map(item => item.args.slice(1)), [[port, quiet]]);
    assert.equal(await demo.stop(), 0, demo.output);
  });
}

test('only a line holding q stops the demo, in either case and sent in pieces', async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  const demo = await start(box, home);
  assert.ok(demo.output.includes('Type q and Enter'), demo.output);
  demo.child.stdin.write('qu');
  await sleep(500);
  assert.equal(demo.child.exitCode, null, 'input with no newline stopped the demo\n' + demo.output);
  demo.child.stdin.write('it\nx\nq');
  await sleep(1500);
  assert.equal(demo.child.exitCode, null, demo.output);
  assert.equal((await fetch(demo.origin + '/api/stories')).status, 200);
  demo.child.stdin.write('uit\n Q');
  await sleep(500);
  assert.equal(demo.child.exitCode, null, demo.output);
  demo.child.stdin.write(' \r\n');
  assert.equal(await Promise.race([demo.closed, sleep(60000).then(() => 'still running')]), 0, demo.output);
  assert.equal(existsSync(home), false);
});

function foreign(t, box) {
  const env = { ...box.env, NODE_OPTIONS: process.env.NODE_OPTIONS };
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { env, stdio: 'ignore', detached: true, windowsHide: true });
  t.after(() => child.kill());
  return child;
}

function write(db, story, type, fields) {
  const store = openStore(db);
  try {
    for (let attempt = 0; ; attempt += 1) {
      const found = store.snapshot().find(item => item.id === story);
      try {
        return store.record({ story, type, revision: found.revision, key: 'test-' + type + '-' + story + '-' + attempt, ...fields(found) });
      } catch (error) {
        if (attempt === 20 || !/Story changed/.test(error.message)) throw error;
      }
    }
  } finally {
    store.close();
  }
}

function watched(box, program, throws) {
  const log = join(box.root, 'signals.jsonl');
  const file = join(box.root, 'signal-preload.mjs');
  writeFileSync(file, [
    'import { ChildProcess } from "node:child_process";',
    'import { appendFileSync } from "node:fs";',
    'if (/demo[\\\\/]' + program + '\\.mjs$/.test(process.argv[1] ?? "")) {',
    '  const note = entry => appendFileSync(' + JSON.stringify(log) + ', JSON.stringify(entry) + "\\n");',
    '  const kill = process.kill;',
    '  process.kill = function guardedKill(pid, signal) {',
    '    if (signal !== 0) {',
    '      note({ pid, signal });',
    '      if (pid < 0 && ' + JSON.stringify(Boolean(throws)) + ') throw Object.assign(new Error("refused by the test"), { code: ' + JSON.stringify(throws ?? '') + ' });',
    '    }',
    '    return kill.apply(this, arguments);',
    '  };',
    '  const held = ChildProcess.prototype.kill;',
    '  ChildProcess.prototype.kill = function (signal) {',
    '    note({ handle: this.pid, signal });',
    '    return held.apply(this, arguments);',
    '  };',
    '}',
  ].join('\n'));
  return {
    env: { NODE_OPTIONS: '--import=' + pathToFileURL(file).href },
    sent: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []),
  };
}

const leftRunning = output => [...output.matchAll(/Process (\d+) was left running: it could not be proven to be a turn of this demo, or could not be stopped\./g)].map(found => Number(found[1]));

async function park(demo, home, id) {
  const playbooks = join(home, 'console', 'playbooks');
  const book = JSON.parse(readFileSync(join(playbooks, 'LUMEN-12.json'), 'utf8'));
  writeFileSync(join(playbooks, id + '.json'), JSON.stringify({ ...book, story: id, turns: [{ role: 'scout', phase: 'scout', turn: 'first', steps: [{ wait: 100000 }] }] }));
  mkdirSync(join(home, 'worktrees', id), { recursive: true });
  const store = openStore(join(home, 'console', 'console.sqlite'));
  try {
    store.record({ story: id, type: 'create', key: id + '-create', title: id, detail: 'Parked.', branch: 'story/' + id, worktree: join(home, 'worktrees', id), harness: 'Claude Code', repo: 'lumen-notes-demo/lumen-notes' });
  } finally {
    store.close();
  }
  await requestStart(id, 'You are the next scripted worker for story ' + id + '.', Number(new URL(demo.origin).port));
  return within(60000, 'the scout of ' + id + ' to be working', async () => {
    const story = (await demo.stories()).find(item => item.id === id);
    return story?.phase === 'scout' && !story.jarvis?.turn && story.worker?.turn;
  });
}

async function parked(box, extra) {
  const home = join(box.root, 'demo-home');
  const demo = box.launch([String(await freePort()), '--home', home, '--pace', '3', '--no-open'], extra);
  await demo.ready;
  const turn = await park(demo, home, 'PARK-1');
  return { demo, pid: turn.pid };
}

const posixOnly = { skip: process.platform === 'win32' && 'process groups and these signals are POSIX', timeout: 180000 };

for (const [code, named] of [['EPERM', true], ['ESRCH', false]]) {
  test('a proven turn whose stop fails with ' + code + (named ? ' is named as left running' : ' is not named'), posixOnly, async t => {
    const box = sandbox(t);
    const signals = watched(box, 'run', code);
    const { demo, pid } = await parked(box, signals.env);
    box.end(script(box, 'demo/daemon.mjs')[0].pid);
    assert.equal(await Promise.race([demo.closed, sleep(60000).then(() => 'still running')]), 1, demo.output);
    assert.ok(signals.sent().some(item => item.pid === -pid && item.signal === 'SIGKILL'), 'no group stop was tried for ' + pid);
    assert.equal(leftRunning(demo.output).includes(pid), named, demo.output);
    assert.equal(existsSync(join(box.root, 'demo-home')), false);
  });
}

for (const [name, code] of [['its process group', undefined], ['the handle it holds when the group cannot be signalled', 'ESRCH']]) {
  test('q makes the Command Center stop a turn that would not end by itself through ' + name, posixOnly, async t => {
    const box = sandbox(t);
    const signals = watched(box, 'daemon', code);
    const { demo, pid } = await parked(box, signals.env);
    const [daemon] = script(box, 'demo/daemon.mjs');
    demo.child.stdin.write('q\n');
    assert.equal(await Promise.race([demo.closed, sleep(4500).then(() => 'still running')]), 0, demo.output);
    assert.ok(signals.sent().some(item => item.pid === -pid && item.signal === 'SIGKILL'), 'no SIGKILL to the group of ' + pid);
    if (code) {
      assert.ok(signals.sent().some(item => item.handle === pid && item.signal === 'SIGKILL'), 'no SIGKILL through the handle of ' + pid);
    } else {
      assert.ok(box.kills().some(kill => kill.from === daemon.pid && kill.target === pid && kill.tree && kill.owned), 'the group of ' + pid + ' was not stopped');
    }
    await within(5000, 'the turn to stop', () => !alive(pid));
  });
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  test(signal + ' stops the demo with success and deletes the home', posixOnly, async t => {
    const box = sandbox(t);
    const home = join(box.root, 'demo-home');
    const demo = await start(box, home);
    await within(60000, 'a worker turn that the kill guard has registered', async () => {
      const turns = (await demo.stories()).map(story => story.worker?.turn?.pid);
      return box.started().some(item => turns.includes(item.pid));
    });
    demo.child.kill(signal);
    assert.equal(await Promise.race([demo.closed, sleep(60000).then(() => 'still running')]), 0, demo.output);
    assert.equal(existsSync(home), false);
    assert.deepEqual(box.leftovers(t), []);
    await assert.rejects(fetch(demo.origin + '/api/stories'));
  });
}

test('when the Command Center is killed, proven worker, released and Jarvis turns are stopped and an unproven pid is left alone', { timeout: 360000 }, async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  const signals = watched(box, 'run');
  const demo = box.launch([String(await freePort()), '--home', home, '--pace', '3', '--no-open'], signals.env);
  await demo.ready;
  const busy = story => story.worker?.turn && !story.jarvis?.turn && !story.jarvis?.waking;
  await park(demo, home, 'PARK-1');
  await park(demo, home, 'PARK-2');
  const asked = story => story.questions?.length === 2 && !story.worker?.turn && !story.releasedWorker?.turn && !story.jarvis?.turn && !story.jarvis?.waking;
  const list = await within(120000, 'LUMEN-12 to wait on its two questions and both parked stories to record a worker turn', async () => {
    const stories = await demo.stories();
    return asked(stories.find(story => story.id === 'LUMEN-12')) &&
      ['PARK-1', 'PARK-2'].every(id => busy(stories.find(story => story.id === id))) && stories;
  });
  const db = join(home, 'console', 'console.sqlite');
  const { worker } = list.find(story => story.id === 'PARK-1');
  const other = list.find(story => story.id === 'PARK-2').worker;
  const decoy = foreign(t, box);
  write(db, 'PARK-1', 'turn-ended', () => ({ assignment: worker.id, outcome: 'ended', detail: 'The turn now stands for Jarvis.' }));
  write(db, 'PARK-1', 'jarvis-turn-started', () => ({ session: worker.session, pid: worker.turn.pid, log: join(home, 'jarvis.log') }));
  write(db, 'PARK-2', 'release-worker', () => ({ assignment: other.id, detail: 'Released while its turn runs.' }));
  write(db, 'PARK-2', 'jarvis-turn-started', () => ({ session: 'invented-first', pid: other.turn.pid, log: join(home, 'jarvis.log') }));
  write(db, 'LUMEN-12', 'jarvis-turn-started', () => ({ session: 'invented-jarvis', pid: decoy.pid, log: join(home, 'jarvis.log') }));
  const proven = [worker.turn.pid, other.turn.pid];
  for (const pid of proven) assert.ok(box.leftovers(t).some(found => found.pid === pid), pid + ' is not running');
  const [daemon] = script(box, 'demo/daemon.mjs');
  box.end(daemon.pid);
  assert.equal(await Promise.race([demo.closed, sleep(60000).then(() => 'still running')]), 1, demo.output);
  assert.match(demo.output, /The Command Center stopped \(exit code/);
  await within(5000, 'the proven turns to stop', () => proven.every(pid => !alive(pid)));
  assert.deepEqual(box.kills().filter(kill => kill.target === decoy.pid), [], 'the demo tried to kill a process it cannot prove is its turn');
  assert.equal(decoy.exitCode, null);
  assert.equal(decoy.signalCode, null);
  if (process.platform === 'win32') {
    assert.deepEqual(box.kills().filter(kill => kill.caller.endsWith('run.mjs') && kill.tree), [], 'a tree kill reaches processes nobody proved');
    const own = box.kills().filter(kill => kill.caller.endsWith('run.mjs'));
    assert.deepEqual(own.filter(kill => kill.via !== 'powershell'), [], 'the demo stopped a turn some way other than its one PowerShell call');
    assert.deepEqual(own.map(kill => kill.target).toSorted((a, b) => a - b), proven.toSorted((a, b) => a - b));
  }
  assert.deepEqual(leftRunning(demo.output), [decoy.pid], 'only the unproven turn is named\n' + demo.output);
  if (process.platform !== 'win32') {
    for (const pid of proven) assert.deepEqual(signals.sent().filter(item => Math.abs(item.pid) === pid), [{ pid: -pid, signal: 'SIGKILL' }]);
  }
  assert.deepEqual(box.leftovers(t), []);
  assert.equal(existsSync(home), false);
});

test('q ends the demo at once and the Command Center kills only turns it still holds', { timeout: 120000 }, async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  const demo = await start(box, home);
  await within(60000, 'a running worker turn', async () => (await demo.stories()).some(story => story.worker?.turn));
  const [daemon] = script(box, 'demo/daemon.mjs');
  demo.child.stdin.write('q\n');
  assert.equal(await Promise.race([demo.closed, sleep(8000).then(() => 'still running')]), 0, demo.output);
  assert.deepEqual(box.kills().filter(kill => kill.target === daemon.pid), [], 'the Command Center had to be forced');
  const sent = box.kills().filter(kill => kill.from === daemon.pid);
  assert.deepEqual(sent.filter(kill => !kill.owned), [], 'the Command Center killed a pid it does not hold');
  if (process.platform === 'win32') assert.deepEqual(sent.filter(kill => kill.tree), [], 'a tree kill reaches processes nobody proved');
  assert.deepEqual(box.leftovers(t), []);
});

test('the Command Center stops when the demo drops its channel to it', { timeout: 120000 }, async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  const flag = join(box.root, 'drop-now');
  const preload = join(box.root, 'run-preload.mjs');
  writeFileSync(preload, [
    'import childProcess from "node:child_process";',
    'import { existsSync } from "node:fs";',
    'import { syncBuiltinESMExports } from "node:module";',
    'if (/demo[\\\\/]run\\.mjs$/.test(process.argv[1] ?? "")) {',
    '  const spawn = childProcess.spawn;',
    '  childProcess.spawn = function (command, args, options) {',
    '    const child = spawn.apply(this, arguments);',
    '    if (options?.stdio?.includes?.("ipc")) {',
    '      const watch = setInterval(() => { if (!existsSync(' + JSON.stringify(flag) + ')) return; clearInterval(watch); child.disconnect(); }, 100);',
    '      watch.unref();',
    '    }',
    '    return child;',
    '  };',
    '  syncBuiltinESMExports();',
    '}',
  ].join('\n'));
  const demo = await start(box, home, { NODE_OPTIONS: '--import=' + pathToFileURL(preload).href });
  writeFileSync(flag, '');
  assert.equal(await Promise.race([demo.closed, sleep(30000).then(() => 'still running')]), 0, demo.output);
  await assert.rejects(fetch(demo.origin + '/api/stories'));
  assert.equal(existsSync(home), false);
});

function daemonPreload(box, body) {
  const file = join(box.root, 'daemon-preload.mjs');
  writeFileSync(file, 'if (/demo[\\\\/]daemon\\.mjs$/.test(process.argv[1] ?? "")) {\n' + body + '\n}\n');
  return { NODE_OPTIONS: '--import=' + pathToFileURL(file).href };
}

test('a Command Center that exits before it starts fails the demo and deletes the home', async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  const demo = box.launch([String(await freePort()), '--home', home, '--no-open'], daemonPreload(box, 'process.exit(3);'));
  assert.equal(await demo.closed, 1, demo.output);
  assert.match(demo.output, /stopped before it started \(exit code 3\)/);
  assert.equal(existsSync(home), false);
});

function refusedPlanner(box, first = '') {
  const file = join(box.root, 'refused-start-preload.mjs');
  writeFileSync(file, [
    'if (/demo[\\\\/]run\\.mjs$/.test(process.argv[1] ?? "")) {',
    '  const real = globalThis.fetch;',
    '  globalThis.fetch = async (url, options) => {',
    '    if (!String(url).endsWith("/api/worker/start")) return real(url, options);',
    '    ' + first,
    '    throw new Error("refused by the test");',
    '  };',
    '}',
  ].join('\n'));
  return { NODE_OPTIONS: '--import=' + pathToFileURL(file).href };
}

const notStarted = /^The planner was not started here; the Command Center will start it \(refused by the test\)\.\r?$/m;

test('a planner the demo could not start is left to the Command Center and said so', async t => {
  const box = sandbox(t);
  const demo = await start(box, join(box.root, 'demo-home'), refusedPlanner(box));
  await within(30000, 'the demo to say the planner was not started', () => notStarted.test(demo.output));
  assert.equal(await demo.stop(), 0, demo.output);
});

test('a planner start that fails because the demo was stopped is not reported', async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  const demo = box.launch([String(await freePort()), '--home', home, '--no-open'], refusedPlanner(box, 'process.emit("SIGINT");'));
  assert.equal(await Promise.race([demo.closed, sleep(60000).then(() => 'still running')]), 0, demo.output);
  assert.doesNotMatch(demo.output, /The planner was not started here/);
  assert.equal(existsSync(home), false);
});

test('a Command Center that stops on its own signal ends the demo with success and deletes the home', async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  const flag = join(box.root, 'end-now');
  const demo = await start(box, home, daemonPreload(box,
    'const { existsSync } = await import("node:fs");\n' +
    'const watch = setInterval(() => { if (!existsSync(' + JSON.stringify(flag) + ')) return; clearInterval(watch); process.emit("SIGINT"); }, 100);\n' +
    'watch.unref();'));
  writeFileSync(flag, '');
  assert.equal(await Promise.race([demo.closed, sleep(60000).then(() => 'still running')]), 0, demo.output);
  assert.doesNotMatch(demo.output, /The Command Center stopped/);
  assert.equal(existsSync(home), false);
});

test('a home that cannot be deleted is named and the demo exits non-zero', { skip: process.platform !== 'win32' && 'only Windows keeps a folder in use' }, async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  const demo = await start(box, home);
  const holder = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: join(home, 'worktrees', 'LUMEN-12'), stdio: 'ignore', windowsHide: true });
  const gone = new Promise(done => holder.once('exit', done));
  try {
    assert.equal(await demo.stop(), 1, demo.output);
    assert.match(demo.output, /could not stop cleanly and delete .*demo-home/);
    assert.ok(existsSync(join(home, '.demo-home')), 'the marker file went before the rest of the home');
  } finally {
    holder.kill();
    await gone;
  }
});

const lockOnly = { skip: process.platform !== 'win32' && 'only Windows keeps a folder in use', timeout: 120000 };

async function lockedThrough(folder, first, act) {
  const holder = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: folder, stdio: 'ignore', windowsHide: true });
  const gone = new Promise(done => holder.once('exit', done));
  try {
    const result = act();
    const deadline = Date.now() + 60000;
    while (existsSync(first)) {
      assert.ok(Date.now() < deadline, 'Timed out waiting for the delete to start at ' + first);
      await sleep(20);
    }
    await sleep(1500);
    holder.kill();
    await gone;
    return await result;
  } finally {
    holder.kill();
    await gone;
  }
}

test('a stop waits out a short lock on a folder in the home and deletes the home', lockOnly, async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  const demo = await start(box, home);
  const code = await lockedThrough(join(home, 'console'), join(home, 'assets'), () => demo.stop());
  assert.equal(code, 0, demo.output);
  assert.equal(existsSync(home), false);
});

test('a start waits out a short lock on a folder in a leftover home', lockOnly, async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  const first = join(home, 'assets', 'leftover.txt');
  mkdirSync(join(home, 'assets'), { recursive: true });
  mkdirSync(join(home, 'console'));
  writeFileSync(join(home, '.demo-home'), '');
  writeFileSync(first, 'old');
  const port = String(await freePort());
  let demo;
  await lockedThrough(join(home, 'console'), first, () => {
    demo = box.launch([port, '--home', home, '--pace', '3', '--no-open']);
    return demo.ready;
  });
  assert.equal(await demo.stop(), 0, demo.output);
  assert.equal(existsSync(home), false);
});

for (const open of [true, false]) {
  test(open ? 'the demo opens its URL in the browser' : '--no-open opens no browser', async t => {
    const box = sandbox(t);
    const demo = box.launch([String(await freePort()), '--home', join(box.root, 'demo-home'), '--pace', '3', ...(open ? [] : ['--no-open'])]);
    await demo.ready;
    await sleep(1000);
    const url = /http:\/\/127\.0\.0\.1:\d+\/?/.exec(demo.output)[0];
    const command = process.platform === 'win32' ? ['cmd.exe', '/d', '/c', 'start', '', url]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', url];
    assert.deepEqual(box.opened(), open ? [command] : []);
    assert.equal(await demo.stop(), 0, demo.output);
  });
}

function startedBy(t, box, args) {
  const code = 'const { spawn } = require("node:child_process"); spawn(process.execPath, ' + JSON.stringify([runner, ...args, '--no-open']) +
    ', { stdio: "ignore", windowsHide: true, detached: true }); setInterval(() => {}, 1000);';
  const starter = spawn(process.execPath, ['-e', code], { env: { ...box.env, DEMO_PARENT_POLL_MS: '200' }, stdio: 'ignore', windowsHide: true });
  t.after(() => { if (starter.exitCode === null && starter.signalCode === null) starter.kill('SIGKILL'); });
  return starter;
}

const serving = port => fetch('http://127.0.0.1:' + port + '/api/stories').then(response => response.status === 200, () => false);

test('the demo stops and deletes its home when the process that started it goes away', { timeout: 150000 }, async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  const port = String(await freePort());
  const starter = startedBy(t, box, [port, '--home', home]);
  await within(60000, 'the demo to serve', () => serving(port));
  await sleep(1000);
  assert.equal(await serving(port), true, 'the demo stopped while its parent was running');
  starter.kill('SIGKILL');
  await within(60000, 'the demo to delete its home', () => !existsSync(home));
  assert.equal(await serving(port), false);
});

test('a detached demo keeps running after the process that started it goes away', { timeout: 150000 }, async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  const port = String(await freePort());
  const starter = startedBy(t, box, [port, '--home', home, '--detached']);
  await within(60000, 'the demo to serve', () => serving(port));
  starter.kill('SIGKILL');
  await sleep(3000);
  assert.equal(await serving(port), true);
  assert.ok(existsSync(home));
});
