import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseNumstat, storyDiff, withPatches } from './diff.mjs';
import { rowsOf } from './ui/diff.js';

const lines = (count, name = 'line') => Array.from({ length: count }, (_, index) => name + ' ' + (index + 1)).join('\n') + '\n';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'story-diff-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const main = join(root, 'main');
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  execFileSync('git', ['init', '-q', '-b', 'main', main]);
  git(main, 'config', 'core.autocrlf', 'false');
  writeFileSync(join(main, 'a.txt'), lines(6));
  writeFileSync(join(main, 'old name.txt'), lines(20, 'kept'));
  writeFileSync(join(main, 'gone.txt'), 'bye\n');
  git(main, 'add', '.');
  git(main, 'commit', '-qm', 'start');
  const publish = () => git(main, 'update-ref', 'refs/remotes/origin/main', 'main');
  publish();
  const base = git(main, 'rev-parse', 'HEAD');
  const worktree = id => {
    const path = join(root, id);
    git(main, 'worktree', 'add', '-q', '-b', 'story/' + id, path);
    return path;
  };
  const change = path => {
    writeFileSync(join(path, 'a.txt'), lines(6).replace('line 2', 'line two').replace('line 5\n', ''));
    git(path, 'add', '.');
    git(path, 'commit', '-qm', 'change');
    return git(path, 'rev-parse', 'HEAD');
  };
  const story = (id, more = {}) => ({ id, repo: 'acme/widgets', phase: 'building', branch: 'story/' + id, worktree: join(root, id), ...more });
  return { root, main, git, base, worktree, change, story, publish };
}
const brief = diff => diff.files.map(file => [file.path, file.status, file.added, file.removed]);

test('an open story shows committed and uncommitted work against the commit it started from, and names untracked files', async t => {
  const { main, git, base, worktree, change, story, publish } = fixture(t);
  const path = worktree('one');
  const head = change(path);
  writeFileSync(join(main, 'later.txt'), 'main moved\n');
  git(main, 'add', '.');
  git(main, 'commit', '-qm', 'later');
  publish();
  const clean = await storyDiff(story('one'));
  assert.deepEqual([clean.base, clean.head, clean.uncommitted, clean.untracked], [base, head, false, []]);
  assert.deepEqual(brief(clean), [['a.txt', 'modified', 1, 2]]);
  appendFileSync(join(path, 'a.txt'), 'more\n');
  writeFileSync(join(path, 'new file.txt'), 'new\n');
  const dirty = await storyDiff(story('one'));
  assert.deepEqual(brief(dirty), [['a.txt', 'modified', 2, 2]]);
  assert.equal(dirty.uncommitted, true);
  assert.deepEqual(dirty.untracked, ['new file.txt']);
});

test('renamed, added, deleted and binary files each say what happened', async t => {
  const { git, worktree, story } = fixture(t);
  const path = worktree('kinds');
  renameSync(join(path, 'old name.txt'), join(path, 'new näme.txt'));
  rmSync(join(path, 'gone.txt'));
  writeFileSync(join(path, 'fresh.txt'), 'diff --git a/x b/x\n@@ -1 +1 @@\n');
  writeFileSync(join(path, 'image.bin'), Buffer.from([0, 1, 2, 0, 255]));
  writeFileSync(join(path, 'empty.txt'), '');
  git(path, 'add', '-A');
  git(path, 'commit', '-qm', 'kinds');
  const diff = await storyDiff(story('kinds'));
  const by = Object.fromEntries(diff.files.map(file => [file.path, file]));
  assert.deepEqual([by['new näme.txt'].status, by['new näme.txt'].from, by['new näme.txt'].patch], ['renamed', 'old name.txt', '']);
  assert.deepEqual([by['gone.txt'].status, by['gone.txt'].removed], ['deleted', 1]);
  assert.deepEqual([by['fresh.txt'].status, by['fresh.txt'].added], ['added', 2]);
  assert.deepEqual(rowsOf(by['fresh.txt'].patch).filter(row => row.right).map(row => row.right.text), ['diff --git a/x b/x', '@@ -1 +1 @@']);
  assert.deepEqual([by['image.bin'].status, by['image.bin'].binary], ['added', true]);
  assert.deepEqual([by['empty.txt'].status, by['empty.txt'].patch], ['added', '']);
});

test('a merged story whose worktree is gone is read from another story of the same repository only', async t => {
  const { main, git, base, worktree, change, story } = fixture(t);
  const path = worktree('done');
  const head = change(path);
  worktree('other');
  git(main, 'worktree', 'remove', '--force', path);
  const merged = story('done', { phase: 'closed', retro: { mergedAt: 'x' }, prObservation: { head, status: 'merged' } });
  const diff = await storyDiff(merged, [story('other')]);
  assert.deepEqual([diff.base, diff.head, diff.uncommitted], [base, head, undefined]);
  assert.deepEqual(brief(diff), [['a.txt', 'modified', 1, 2]]);
  const gone = { files: [], reason: 'The commits of this story are no longer on this machine.' };
  assert.deepEqual(await storyDiff(merged, [story('other', { repo: 'acme/elsewhere' })]), gone);
  assert.deepEqual(await storyDiff({ ...merged, repo: undefined }, [story('other', { repo: undefined })]), gone);
  assert.deepEqual(await storyDiff({ ...merged, prObservation: { head: 'f'.repeat(40) } }, [story('other')]), gone);
});

test('a story merged with a merge commit still shows its own changes', async t => {
  const { main, git, base, worktree, change, story, publish } = fixture(t);
  const head = change(worktree('merged'));
  writeFileSync(join(main, 'later.txt'), 'main moved\n');
  git(main, 'add', '.');
  git(main, 'commit', '-qm', 'later');
  git(main, 'merge', '-q', '--no-ff', '-m', 'merge', 'story/merged');
  writeFileSync(join(main, 'after.txt'), 'after\n');
  git(main, 'add', '.');
  git(main, 'commit', '-qm', 'after');
  publish();
  const diff = await storyDiff(story('merged', { phase: 'closed', prObservation: { head, status: 'merged' } }));
  assert.equal(diff.base, base);
  assert.deepEqual(brief(diff), [['a.txt', 'modified', 1, 2]]);
});

test('a story git cannot answer for gets a plain reason', async t => {
  const { root, git, main, worktree, story } = fixture(t);
  const path = worktree('odd');
  assert.equal((await storyDiff(story('never'))).reason, 'The story has no worktree yet.');
  assert.equal((await storyDiff(story('never', { phase: 'closed' }))).reason, 'No commit was recorded for this story.');
  assert.equal((await storyDiff(story('never', { phase: 'closed', prObservation: { head: '--output=x' } }))).reason, 'No commit was recorded for this story.');
  mkdirSync(join(path, 'sub'));
  assert.equal((await storyDiff(story('odd', { worktree: join(path, 'sub') }))).reason, 'The story has no worktree yet.');
  assert.equal((await storyDiff(story('odd', { worktree: root }))).reason, 'The story has no worktree yet.');
  assert.equal((await storyDiff(story('odd', { branch: 'story/else' }))).reason, "The story's worktree is on another branch.");
  git(main, 'update-ref', '-d', 'refs/remotes/origin/main');
  assert.equal((await storyDiff(story('odd'))).reason, 'The commit this work started from could not be found.');
});

test('reading a diff runs no program the repository configures and leaves the index alone', async t => {
  const { root, git, main, worktree, change, story } = fixture(t);
  const path = worktree('safe');
  change(path);
  const mark = join(root, 'ran').replaceAll('\\', '/');
  git(main, 'config', 'diff.external', 'touch ' + mark);
  git(main, 'config', 'diff.mark.textconv', 'touch ' + mark + ' && cat');
  writeFileSync(join(path, '.gitattributes'), '*.txt diff=mark\n');
  const diff = await storyDiff(story('safe'));
  assert.deepEqual(brief(diff), [['a.txt', 'modified', 1, 2]]);
  assert.equal(existsSync(mark), false);
});

test('a long file is cut with the number of lines left out, and a change too large to read lists its files', async t => {
  const { git, worktree, story } = fixture(t);
  const path = worktree('big');
  writeFileSync(join(path, 'long.txt'), lines(4000));
  git(path, 'add', '.');
  git(path, 'commit', '-qm', 'long');
  const [long] = (await storyDiff(story('big'))).files;
  assert.equal(long.added, 4000);
  assert.equal(long.patch.split('\n').length, 3000);
  assert.equal(long.cut, 1001);
  writeFileSync(join(path, 'huge.txt'), ('x'.repeat(99) + '\n').repeat(60000));
  git(path, 'add', '.');
  git(path, 'commit', '-qm', 'huge');
  const huge = await storyDiff(story('big'));
  assert.equal(huge.listOnly, true);
  assert.deepEqual(huge.files.map(file => [file.path, file.added, file.patch]), [['huge.txt', 60000, undefined], ['long.txt', 4000, undefined]]);
});

test('the file list reads renames and binary files, and patches that do not match it are dropped', () => {
  assert.deepEqual(parseNumstat('1\t2\ta b.txt\0-\t-\tx.png\0' + '0\t0\t\0from.txt\0to.txt\0'), [
    { path: 'a b.txt', added: 1, removed: 2, binary: false }, { path: 'x.png', added: 0, removed: 0, binary: true }, { path: 'to.txt', added: 0, removed: 0, binary: false, from: 'from.txt' }]);
  assert.deepEqual(parseNumstat(''), []);
  assert.equal(withPatches([{ path: 'a' }], ''), null);
  assert.equal(withPatches([{ path: 'a' }], 'diff --git a/a b/a\nold mode 100644\nnew mode 100755\n')[0].status, 'mode');
});

test('rows put each removed line beside the added line that replaced it, and pad the shorter side', () => {
  const rows = rowsOf('@@ -1,5 +1,4 @@ function one() {\n same\r\n-old a\n-old b\n-old c\n+new a\n+new b\n end\n@@ -20 +19 @@\n-x\n\\ No newline at end of file\n+y');
  assert.deepEqual(rows, [
    { hunk: 'function one() {' },
    { same: true, left: { line: 1, text: 'same' }, right: { line: 1, text: 'same' } },
    { left: { line: 2, text: 'old a' }, right: { line: 2, text: 'new a' } },
    { left: { line: 3, text: 'old b' }, right: { line: 3, text: 'new b' } },
    { left: { line: 4, text: 'old c' }, right: undefined },
    { same: true, left: { line: 5, text: 'end' }, right: { line: 4, text: 'end' } },
    { hunk: 'Lines 19 on' },
    { left: { line: 20, text: 'x', noNewline: true }, right: { line: 19, text: 'y' } },
  ]);
  assert.deepEqual(rowsOf('@@ -1,2 +0,0 @@\n-a\n-b')[0], { hunk: 'Lines 1 on' });
  assert.deepEqual(rowsOf(''), []);
});
