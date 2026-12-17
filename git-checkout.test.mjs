import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { notGit } from './git-checkout.mjs';

const repo = fileURLToPath(new URL('.', import.meta.url));
const reason = 'not a git checkout, so this check of the repository did not run.';

test('the repository itself is a git checkout', { skip: notGit(repo) }, () => {
  assert.equal(notGit(repo), false);
});

test('a folder inside a checkout is not its own checkout', { skip: notGit(repo) }, () => {
  assert.equal(notGit(join(repo, 'adapters')), reason);
});

test('a folder outside any checkout gives the reason to skip', t => {
  const folder = mkdtempSync(join(tmpdir(), 'not-git-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  assert.equal(notGit(folder), reason);
});

test('git is asked for the top folder, from the folder, and a failure or a missing git skips', () => {
  const calls = [];
  const run = status => (command, args, options) => {
    calls.push([command, args, options]);
    return { status, stdout: repo + '\n' };
  };
  assert.equal(notGit(repo, run(0)), false);
  assert.deepEqual(calls[0], ['git', ['rev-parse', '--show-toplevel'], { cwd: repo, encoding: 'utf8', windowsHide: true }]);
  assert.equal(notGit(repo, run(128)), reason);
  assert.equal(notGit(repo, run(null)), reason);
  assert.equal(notGit(repo, () => ({ status: 0, stdout: join(repo, 'no-such-folder') })), reason);
});
