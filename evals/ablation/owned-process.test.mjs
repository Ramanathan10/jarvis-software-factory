import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { npmClaude, npmCodex, npmPrefix } from '../../adapters/npm-shim-fixture.mjs';
import { harnessProcess, runOwned } from './owned-process.mjs';

test('Windows npm shims resolve to runnable native CLIs and preserve the launch environment',
  { skip: process.platform !== 'win32' }, t => {
    const { prefix } = npmPrefix(t);
    const claude = npmClaude(prefix, { copy: process.execPath });
    const codex = npmCodex(prefix, { copy: process.execPath });
    const env = { ...process.env, PATH: prefix, ABLATION_TEST_VALUE: 'kept' };
    const worker = harnessProcess('claude-code', env);
    const grader = harnessProcess('codex', env);
    assert.equal(worker.command, claude);
    assert.equal(grader.command, codex.exe);
    const check = launch => JSON.parse(execFileSync(launch.command, [
      '-e', 'console.log(JSON.stringify([process.env.ABLATION_TEST_VALUE, process.env.CODEX_MANAGED_PACKAGE_ROOT, process.env.CODEX_MANAGED_BY_NPM]))',
    ], { cwd: prefix, env: launch.env, encoding: 'utf8', timeout: 10000 }));
    assert.equal(check(worker)[0], 'kept');
    assert.deepEqual(check(grader), ['kept', codex.root, '1']);
  });

for (const timedOut of [false, true]) {
  test('descendants stop after ' + (timedOut ? 'the deadline' : 'the primary process exits'), { timeout: 27000 }, async t => {
    const folder = mkdtempSync(join(tmpdir(), 'ablation-owned-test-'));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    const heartbeat = join(folder, 'heartbeat');
    const grandchild = "setInterval(() => require('node:fs').appendFileSync(process.argv[1], '.'), 25)";
    const parent = [
      "const { spawn } = require('node:child_process');",
      "const child = spawn(process.execPath, ['-e', process.argv[1], process.argv[2]], { stdio: 'inherit' });",
      "const ready = setInterval(() => {",
      "  if (!require('node:fs').existsSync(process.argv[2])) return;",
      "  clearInterval(ready);",
      "  if (process.argv[3] === 'false') process.exit(7);",
      "}, 25);",
    ].join('\n');
    let errors = '';
    const result = await runOwned(process.execPath, ['-e', parent, grandchild, heartbeat, String(timedOut)], {
      cwd: folder, env: process.env, timeout: 15000, onError: chunk => { errors += chunk; },
    });
    assert.deepEqual(result, { code: timedOut ? null : 7, cleanupIncomplete: false }, errors);
    const stopped = readFileSync(heartbeat, 'utf8');
    assert.ok(stopped.length);
    await delay(250);
    assert.equal(readFileSync(heartbeat, 'utf8'), stopped);
  });
}
