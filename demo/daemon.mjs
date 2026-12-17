import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { harnesses, messageWorker, startWorker } from '../adapters/harnesses.mjs';
import { loadAdapters, start } from '../command-center/serve.mjs';
import { scripted } from './turn-proof.mjs';

const turns = join(process.env.AI_SDLC_HOME, 'scripted-turns.jsonl');
const [port, quietMs] = process.argv.slice(2).map(Number);
const running = new Set();
let stopping = false;

function spawnProcess(command, args, options) {
  if (stopping) throw new Error('The demo is stopping.');
  const child = spawn(process.execPath, [scripted, command, ...args], options);
  if (child.pid) {
    running.add(child);
    child.once('close', () => running.delete(child));
    appendFileSync(turns, JSON.stringify({ pid: child.pid, event: 'spawned' }) + '\n');
  }
  return child;
}

function kill(child) {
  if (process.platform !== 'win32') {
    try {
      process.kill(-child.pid, 'SIGKILL');
      return;
    } catch {}
  }
  child.kill('SIGKILL');
}

function stopTurn(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise(done => {
    const timer = setTimeout(done, 5000, false);
    child.once('exit', () => {
      clearTimeout(timer);
      done(true);
    });
    kill(child);
  });
}

async function stop() {
  if (stopping) return;
  stopping = true;
  await Promise.all([...running].map(stopTurn));
  process.exit(0);
}

process.on('message', stop);
process.on('disconnect', stop);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, stop);

const settleMs = 500;
const { url } = await start({
  port,
  dbPath: process.env.AI_SDLC_CONSOLE_DB,
  adapters: loadAdapters(harnesses, (message, options) => messageWorker(message, { ...options, spawnProcess, settleMs })),
  launch: (input, options) => startWorker(input, { ...options, spawnProcess, settleMs, waitMs: 3000, stopProcess: stopTurn }),
  quietMs,
  checkout: join(process.env.AI_SDLC_HOME, 'no-checkout'),
  turnPollMs: 250,
  ran: () => undefined,
});
process.send({ url });
