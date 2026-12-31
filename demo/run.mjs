#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, userInfo } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DEFAULT_DB_PATH } from '../command-center/console-service.mjs';
import { DEFAULT_PORT, requestStart } from '../command-center/serve.mjs';
import { isolate } from '../e2e/rig.mjs';
import { isAlive } from '../command-center/supervisor.mjs';
import { openStore } from '../mission-console/store.mjs';
import { stopTurn } from './turn-proof.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const checkout = join(here, '..');
const marker = '.demo-home';
const usage = 'Usage: node demo/run.mjs [port] [--home <folder>] [--pace <factor>] [--no-open] [--detached]';
const harness = 'Claude Code';
const repo = 'lumen-notes-demo/lumen-notes';
const turnMs = 3 * 60 * 60 * 1000;
const stories = {
  'LUMEN-12': { title: 'Export notes to PDF', detail: 'People want to share a note outside the app as a PDF.' },
  'LUMEN-13': { title: 'Fix search missing notes with accented words', detail: "Searching 'cafe' does not find a note titled 'Café'." },
};
const quietMs = pace => Math.max(250, 1500 * pace);
const kickoff = id => 'You are the next scripted worker for story ' + id + '.';

function real(path) {
  try {
    return realpathSync.native(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(real(parent), basename(path));
  }
}

const same = (a, b) => relative(real(resolve(a)), real(resolve(b))) === '';

const within = (folder, path) => {
  const step = relative(real(folder), path);
  return !step.startsWith('..') && !isAbsolute(step);
};

const free = port => new Promise(done => {
  const probe = createServer().once('error', () => done(false)).listen(port, '127.0.0.1', () => probe.close(() => done(true)));
});

async function options() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { home: { type: 'string' }, pace: { type: 'string' }, 'no-open': { type: 'boolean' }, detached: { type: 'boolean' } },
  });
  const port = Number(positionals[0] ?? 4180);
  const pace = Number(values.pace ?? 1);
  if (positionals.length > 1 || !Number.isInteger(port) || port < 1 || port > 65535 || !(pace >= 0 && pace <= 100)) throw new Error(usage);
  if (port === DEFAULT_PORT) throw new Error('Port ' + DEFAULT_PORT + ' belongs to the live Command Center. Pass another port.');
  const home = resolve(values.home ?? join(checkout, '.demo'));
  const live = [process.env.AI_SDLC_HOME, join(homedir(), '.ai-sdlc')].filter(Boolean);
  const liveDb = real(resolve(process.env.AI_SDLC_CONSOLE_DB || DEFAULT_DB_PATH));
  if (live.some(folder => same(home, folder)) || within(home, liveDb)) {
    throw new Error(home + ' is the AI SDLC home or holds its database. Pass --home with a folder of its own.');
  }
  if (existsSync(home)) {
    if (!statSync(home).isDirectory()) throw new Error(home + ' is not a folder.');
    const marked = existsSync(join(home, marker));
    if (!marked && readdirSync(home).length) {
      throw new Error(home + ' is not empty and has no ' + marker + ' file, so the demo will not delete it.');
    }
    const owner = marked ? Number(readFileSync(join(home, marker), 'utf8')) : 0;
    if (owner > 0 && isAlive(owner)) {
      throw new Error('A demo (process ' + owner + ') is using ' + home + '. Stop it, or delete ' + marker + ' there if that process is something else.');
    }
  }
  if (!await free(port)) throw new Error('Port ' + port + ' is in use. Pass another port.');
  return { port, pace, home, open: !values['no-open'], detached: Boolean(values.detached) };
}

function remove(path) {
  for (let retries = 10; ; retries--) {
    try {
      return rmSync(path, { recursive: true, force: true });
    } catch (error) {
      if (!retries) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    }
  }
}

function removeHome(home) {
  if (!existsSync(home)) return;
  for (const name of readdirSync(home)) if (name !== marker) remove(join(home, name));
  remove(join(home, marker));
  remove(home);
}

function stopRecordedTurns(db) {
  const store = openStore(db);
  try {
    const stopped = new Set();
    const unproven = new Set();
    for (const story of store.snapshot()) {
      for (const holder of [story.worker, story.jarvis, story.releasedWorker]) {
        const turn = holder?.turn;
        if (!turn || stopped.has(turn.pid) || !isAlive(turn.pid)) continue;
        const result = stopTurn(turn.pid, { session: holder.session, at: turn.at });
        if (result === 'stopped') stopped.add(turn.pid);
        else if (result === 'unproven') unproven.add(turn.pid);
      }
    }
    for (const pid of unproven) {
      if (!stopped.has(pid)) console.error('Process ' + pid + ' was left running: it could not be proven to be a turn of this demo, or could not be stopped.');
    }
  } finally {
    store.close();
  }
}

function writePlaybooks({ home, db, port, pace, assets, root }) {
  mkdirSync(join(home, 'playbooks'));
  for (const id of Object.keys(stories)) {
    const { turns } = JSON.parse(readFileSync(join(here, 'stories', id + '.json'), 'utf8')
      .replaceAll('@assets@', () => JSON.stringify(assets).slice(1, -1))
      .replaceAll('@home@', () => JSON.stringify(root).slice(1, -1)));
    writeFileSync(join(home, 'playbooks', id + '.json'), JSON.stringify({
      story: id, db, port, pace, turnMs, turns,
      console: join(checkout, 'mission-console', 'jarvis.mjs'),
      serve: join(checkout, 'command-center', 'serve.mjs'),
      next: kickoff(id),
    }, null, 2));
  }
}

function createStory(db, id, worktree) {
  mkdirSync(worktree, { recursive: true });
  const store = openStore(db);
  try {
    store.record({ story: id, type: 'create', key: id + '-staged-create', ...stories[id], branch: 'story/' + id, worktree, harness, repo });
  } finally {
    store.close();
  }
}

function reviewPassed(db) {
  const store = openStore(db);
  try {
    return store.history('LUMEN-12').some(event => event.type === 'handoff' && event.phase === 'comparison');
  } finally {
    store.close();
  }
}

function openBrowser(url) {
  const [command, args] = process.platform === 'win32' ? ['cmd.exe', ['/d', '/c', 'start', '', url]]
    : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  spawn(command, args, { stdio: 'ignore', windowsHide: true }).on('error', () => console.log('Open ' + url + ' in a browser.'));
}

async function main() {
  const { port, pace, home: asked, open, detached } = await options();
  mkdirSync(asked, { recursive: true });
  const home = realpathSync.native(asked);
  let daemon;
  let closed;
  let stopped;
  const stop = (code = 0) => {
    stopped ??= (async () => {
      if (daemon && daemon.exitCode === null && daemon.signalCode === null) {
        if (daemon.connected) daemon.send('stop', () => {});
        const timer = setTimeout(() => daemon.kill('SIGKILL'), 15000);
        await closed;
        clearTimeout(timer);
      }
      process.stdin.destroy();
      try {
        if (daemon && daemon.exitCode !== 0) stopRecordedTurns(join(home, 'console', 'console.sqlite'));
        removeHome(home);
        process.exitCode = code;
      } catch (error) {
        console.error('The demo could not stop cleanly and delete ' + home + ' (' + error.message + ').');
        process.exitCode = 1;
      }
    })();
    return stopped;
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, () => stop());
  if (!detached) {
    const parent = process.ppid;
    setInterval(() => { if (!isAlive(parent)) stop(); }, Number(process.env.DEMO_PARENT_POLL_MS) || 2000).unref();
  }
  try {
    for (const name of readdirSync(home)) if (name !== marker) remove(join(home, name));
    rmSync(join(home, marker), { force: true });
    writeFileSync(join(home, marker), String(process.pid));
    const { env, home: factory, db } = await isolate(home, {
      home: join(home, 'console'), without: process.platform === 'win32' ? ['gh.exe'] : [],
    });
    const assets = join(home, 'assets');
    mkdirSync(assets);
    for (const name of readdirSync(join(here, 'assets'))) copyFileSync(join(here, 'assets', name), join(assets, name));
    const worktree = id => join(home, 'worktrees', id);
    writePlaybooks({ home: factory, db, port, pace, assets, root: home });

    const name = userInfo().username.toLowerCase();
    if (home.toLowerCase().includes(name) || within(homedir(), home)) {
      console.log('Warning: the live feed shows paths under ' + home + ', which can show your user name. Pass --home with a folder outside your user profile.');
    }
    if (stopped) return stop();
    daemon = spawn(process.execPath, [join(here, 'daemon.mjs'), String(port), String(quietMs(pace))],
      { env, stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true });
    closed = new Promise(done => daemon.once('exit', done));
    const url = await new Promise((done, reject) => {
      daemon.once('message', message => done(message.url));
      daemon.once('error', reject);
      daemon.once('exit', code => reject(new Error('The Command Center stopped before it started (exit code ' + code + ').')));
    });
    daemon.once('exit', code => {
      if (stopped || code === 0) return stop();
      console.error('The Command Center stopped (exit code ' + code + ').');
      return stop(1);
    });

    createStory(db, 'LUMEN-12', worktree('LUMEN-12'));
    let second = false;
    const watch = setInterval(async () => {
      if (stopped || second) return;
      try {
        if (!reviewPassed(db)) return;
        createStory(db, 'LUMEN-13', worktree('LUMEN-13'));
        second = true;
        await requestStart('LUMEN-13', kickoff('LUMEN-13'), port);
      } catch (error) {
        if (!stopped) console.error(second ? 'LUMEN-13 was created but its start failed (' + error.message + ').' : 'LUMEN-13 could not be created yet; trying again (' + error.message + ').');
      }
    }, 1000);
    watch.unref();
    console.log('Command Center demo: ' + url + '\nType q and Enter, or press Ctrl+C, to stop it and delete ' + home + '.');
    let typed = '';
    process.stdin.on('data', chunk => {
      const lines = (typed + chunk).split(/\r?\n/);
      typed = lines.pop();
      if (lines.some(line => line.trim().toLowerCase() === 'q')) stop();
    });
    if (open) openBrowser(url);
    await requestStart('LUMEN-12', kickoff('LUMEN-12'), port).catch(error => {
      if (!stopped) console.error('The planner was not started here; the Command Center will start it (' + error.message + ').');
    });
  } catch (error) {
    if (!stopped) console.error(error.message);
    await stop(stopped ? 0 : 1);
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
