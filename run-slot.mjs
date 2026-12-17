import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const SLOTS = 2;
const UNWRITTEN = 5000;

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function claim(path) {
  try {
    writeFileSync(path, String(process.pid), { flag: 'wx' });
    return true;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  let holder;
  let age;
  try {
    holder = readFileSync(path, 'utf8');
    age = Date.now() - statSync(path).mtimeMs;
  } catch {
    return false;
  }
  if (holder ? alive(Number(holder)) : age < UNWRITTEN) return false;
  const aside = path + '.' + process.pid;
  try {
    renameSync(path, aside);
    if (readFileSync(aside, 'utf8') !== holder) {
      renameSync(aside, path);
      return false;
    }
    rmSync(aside, { force: true });
  } catch {
    return false;
  }
  return claim(path);
}

export async function takeSlot({ env = process.env, log = console.log, wait = 2000 } = {}) {
  if (env.RUN_SLOT_HELD) return () => {};
  const count = Math.max(1, Math.floor(Number(env.RUN_SLOTS ?? SLOTS)) || 0);
  const folder = env.RUN_SLOT_DIR || join(tmpdir(), 'run-slots');
  mkdirSync(folder, { recursive: true });
  let told = false;
  for (;;) {
    for (let slot = 0; slot < count; slot++) {
      const path = join(folder, slot + '.pid');
      if (!claim(path)) continue;
      const release = () => {
        process.off('exit', release);
        rmSync(path, { force: true });
      };
      process.once('exit', release);
      return release;
    }
    if (!told) log(`Waiting: ${count} heavy runs are already going on this machine (RUN_SLOTS sets the limit).`);
    told = true;
    await sleep(wait);
  }
}
