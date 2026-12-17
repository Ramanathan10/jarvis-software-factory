import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { takeSlot } from './run-slot.mjs';

const scratch = t => {
  const folder = mkdtempSync(join(tmpdir(), 'run-slot-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
};
const quiet = { log() {}, wait: 20 };

test('a run waits while every slot is held and starts when one is released', async t => {
  const env = { RUN_SLOT_DIR: scratch(t), RUN_SLOTS: '2' };
  const first = await takeSlot({ env, ...quiet });
  const second = await takeSlot({ env, ...quiet });
  const said = [];
  let third;
  const waiting = takeSlot({ env, wait: 20, log: line => said.push(line) }).then(release => { third = release; });
  await sleep(150);
  assert.equal(third, undefined);
  assert.equal(said.length, 1);
  assert.match(said[0], /2 heavy runs/);
  first();
  await waiting;
  assert.equal(readdirSync(env.RUN_SLOT_DIR).length, 2);
  second();
  third();
  assert.deepEqual(readdirSync(env.RUN_SLOT_DIR), []);
});

test('a slot whose holder is no longer running is taken over', async t => {
  const env = { RUN_SLOT_DIR: scratch(t), RUN_SLOTS: '1' };
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  writeFileSync(join(env.RUN_SLOT_DIR, '0.pid'), String(gone));
  const release = await takeSlot({ env, ...quiet });
  release();
  assert.equal(existsSync(join(env.RUN_SLOT_DIR, '0.pid')), false);
});

test('a run started by a run that holds a slot takes none', async t => {
  const env = { RUN_SLOT_DIR: scratch(t), RUN_SLOTS: '1', RUN_SLOT_HELD: '1' };
  (await takeSlot({ env, ...quiet }))();
  assert.deepEqual(readdirSync(env.RUN_SLOT_DIR), []);
});

test('one slot is the least a machine can have', async t => {
  const env = { RUN_SLOT_DIR: scratch(t), RUN_SLOTS: '0' };
  const release = await takeSlot({ env, ...quiet });
  assert.deepEqual(readdirSync(env.RUN_SLOT_DIR), ['0.pid']);
  release();
});
