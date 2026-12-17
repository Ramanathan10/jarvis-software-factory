import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { format, ranges, record } from './mutation-ranges.mjs';

const script = fileURLToPath(new URL('./mutation-ranges.mjs', import.meta.url));
const identity = ['-c', 'user.name=Factory Test', '-c', 'user.email=factory-test@example.test', '-c', 'core.autocrlf=false'];
const git = (dir, ...args) => execFileSync('git', [...identity, '-C', dir, ...args], { encoding: 'utf8' }).trim();
const passRef = branch => 'refs/worktree/ai-sdlc/mutation-pass/' + branch;
const refValue = (dir, branch) => git(dir, 'rev-parse', passRef(branch));
const refs = dir => git(dir, 'for-each-ref', 'refs/worktree');
const head = dir => git(dir, 'rev-parse', 'HEAD');

const lines = (count, prefix = 'line') => Array.from({ length: count }, (_, index) => prefix + ' ' + (index + 1));
const edit = (content, changes) => content.map((text, index) => changes[index + 1] ?? text);
const put = (dir, file, content) => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), content.join('\n') + '\n');
};
const read = (dir, file) => readFileSync(join(dir, file), 'utf8').split('\n').slice(0, -1);
const at = (dir, file, text) => read(dir, file).indexOf(text) + 1;
const commit = (dir, message) => {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', message);
  return head(dir);
};
const printed = result => format(result).replace(/\n+$/, '').split('\n').map(line => line.trimEnd());

function story(t, files, branch = 'story/feature') {
  const dir = mkdtempSync(join(tmpdir(), 'mutation-ranges-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  git(dir, 'init', '-q', '-b', 'main');
  for (const [file, content] of Object.entries(files)) put(dir, file, content);
  commit(dir, 'base');
  git(dir, 'checkout', '-q', '-b', branch);
  return dir;
}

function moveMain(dir, file, changes, branch = 'story/feature') {
  git(dir, 'checkout', '-q', 'main');
  put(dir, file, edit(read(dir, file), changes));
  commit(dir, 'main moves');
  git(dir, 'checkout', '-q', branch);
}

const sample = { 'a.txt': lines(30), 'a.test.txt': lines(20, 'test'), 'm.txt': lines(10, 'm') };

function passed(t) {
  const dir = story(t, sample);
  put(dir, 'a.txt', edit(lines(30), { 20: 'story 20' }));
  put(dir, 'a.test.txt', edit(lines(20, 'test'), { 5: 'story test 5' }));
  const first = commit(dir, 'story');
  record(dir);
  return { dir, first };
}

test('criterion 1: with no last pass the run is full, the ranges are the added or changed lines of the story, and a renamed file shows only its changed lines', t => {
  const dir = story(t, { 'a.txt': lines(30), 'old.txt': lines(20, 'old') });
  put(dir, 'a.txt', edit(lines(30), { 5: 'story 5', 6: 'story 6', 20: 'story 20' }));
  git(dir, 'mv', 'old.txt', 'new.txt');
  put(dir, 'new.txt', edit(lines(20, 'old'), { 3: 'story 3' }));
  commit(dir, 'story');
  const result = ranges(dir, 'main');
  assert.equal(result.run, 'full');
  assert.equal(result.reason, 'no last pass');
  assert.deepEqual(result.ranges, ['a.txt:5-6', 'a.txt:20-20', 'new.txt:3-3']);
  assert.equal(result.lines, 4);
  assert.deepEqual(result.removed, []);
  assert.deepEqual(printed(result), [
    'run: full (no last pass)',
    'ranges: a.txt:5-6,a.txt:20-20,new.txt:3-3',
    'lines: 4',
    'removed:',
  ]);
  assert.equal(refs(dir), '');
});

test('a full run lists the removal-only hunks of the story after the line they follow', t => {
  const dir = story(t, { 'f.txt': lines(20) });
  const content = edit(lines(20), { 3: 'story 3' }).filter((_, index) => index !== 9 && index !== 14 && index !== 15);
  put(dir, 'f.txt', content);
  commit(dir, 'story');
  const result = ranges(dir, 'main');
  assert.deepEqual(result.ranges, ['f.txt:3-3']);
  assert.deepEqual(result.removed, ['f.txt:9', 'f.txt:13']);
  assert.deepEqual(printed(result), [
    'run: full (no last pass)',
    'ranges: f.txt:3-3',
    'lines: 1',
    'removed: f.txt:9,f.txt:13',
  ]);
});

test('criterion 2: after record and one more changed line the run is incremental, names both full heads and lists only that line', t => {
  const { dir, first } = passed(t);
  put(dir, 'a.txt', edit(read(dir, 'a.txt'), { 20: 'story 20 again' }));
  const second = commit(dir, 'fix');
  assert.equal(first.length, 40);
  const result = ranges(dir, 'main');
  assert.equal(result.run, 'incremental');
  assert.equal(result.from, first);
  assert.equal(result.to, second);
  assert.deepEqual(result.ranges, ['a.txt:20-20']);
  assert.equal(result.lines, 1);
  assert.deepEqual(result.removed, []);
  assert.deepEqual(result.changed, ['a.txt']);
  assert.deepEqual(printed(result), [
    `run: incremental from ${first} to ${second}`,
    'ranges: a.txt:20-20',
    'lines: 1',
    'removed:',
    'changed: a.txt',
  ]);
});

test('record moves a per-branch ref under refs/worktree to HEAD and returns the head', t => {
  const dir = story(t, sample);
  put(dir, 'a.txt', edit(lines(30), { 20: 'story 20' }));
  const first = commit(dir, 'story');
  assert.equal(record(dir), first);
  assert.equal(refValue(dir, 'story/feature'), first);
  assert.equal(refs(dir), `${first} commit\t${passRef('story/feature')}`);
  put(dir, 'a.txt', edit(read(dir, 'a.txt'), { 21: 'story 21' }));
  const second = commit(dir, 'more');
  assert.equal(record(dir), second);
  assert.equal(refValue(dir, 'story/feature'), second);
});

test('criterion 3: after a merge of the base that adds and removes lines, none of the base lines appear on ranges, removed or changed', t => {
  const dir = story(t, { 'a.txt': lines(30, 'a'), 'b.txt': lines(10, 'b') });
  put(dir, 'a.txt', edit(lines(30, 'a'), { 20: 'story 20' }));
  const first = commit(dir, 'story');
  record(dir);
  git(dir, 'checkout', '-q', 'main');
  put(dir, 'a.txt', [...edit(lines(30, 'a'), { 1: 'main 1' }).filter((_, index) => index !== 9), 'main end']);
  put(dir, 'b.txt', edit(lines(10, 'b'), { 3: 'main b3' }));
  commit(dir, 'main moves');
  git(dir, 'checkout', '-q', 'story/feature');
  git(dir, 'merge', '-q', '--no-edit', 'main');
  put(dir, 'a.txt', edit(read(dir, 'a.txt'), { [at(dir, 'a.txt', 'a 25')]: 'story 25' }));
  const second = commit(dir, 'after merge');
  const later = at(dir, 'a.txt', 'story 25');
  const earlier = at(dir, 'a.txt', 'story 20');
  const incremental = ranges(dir, 'main');
  assert.deepEqual(printed(incremental), [
    `run: incremental from ${first} to ${second}`,
    `ranges: a.txt:${later}-${later}`,
    'lines: 1',
    'removed:',
    'changed: a.txt',
  ]);
  const full = ranges(dir, 'main', { full: 'check' });
  assert.deepEqual(printed(full), [
    'run: full (check)',
    `ranges: a.txt:${earlier}-${earlier},a.txt:${later}-${later}`,
    'lines: 2',
    'removed:',
  ]);
});

for (const [name, tail] of [['trailing spaces', 'end  '], ['a trailing tab', 'end\t'], ['a carriage return', 'end\r']]) {
  test(`a story file whose last changed line ends in ${name} stays off changed when only the base moved it since the pass`, t => {
    const dir = story(t, { 'a.js': lines(8) });
    put(dir, 'a.js', [...lines(8), tail]);
    commit(dir, 'story');
    record(dir);
    moveMain(dir, 'a.js', { 1: 'main 1' });
    git(dir, 'merge', '-q', '--no-edit', 'main');
    put(dir, 'z.js', ['z']);
    const second = commit(dir, 'add z');
    const result = ranges(dir, 'main');
    assert.equal(result.to, second);
    assert.deepEqual(result.changed, ['z.js']);
  });
}

test('criterion 4: a rebased branch runs in full because the last pass is not an ancestor of the head', t => {
  const { dir, first } = passed(t);
  moveMain(dir, 'a.txt', { 1: 'main 1' });
  git(dir, 'rebase', 'main');
  const now = head(dir);
  assert.notEqual(now, first);
  const result = ranges(dir, 'main');
  assert.equal(result.run, 'full');
  assert.equal(result.reason, `last pass ${first} is not an ancestor of ${now}`);
  assert.deepEqual(printed(result), [
    `run: full (last pass ${first} is not an ancestor of ${now})`,
    'ranges: a.test.txt:5-5,a.txt:20-20',
    'lines: 2',
    'removed:',
  ]);
  assert.equal(refValue(dir, 'story/feature'), first);
});

test('criterion 4: a ref that names a blob gives a full run because the last pass is not a commit', t => {
  const dir = story(t, sample);
  put(dir, 'a.txt', edit(lines(30), { 20: 'story 20' }));
  const now = commit(dir, 'story');
  const blob = execFileSync('git', ['-C', dir, 'hash-object', '-w', '--stdin'], { input: 'not a commit', encoding: 'utf8' }).trim();
  git(dir, 'update-ref', passRef('story/feature'), blob);
  const result = ranges(dir, 'main');
  assert.equal(result.reason, `last pass ${blob} is not a commit`);
  assert.deepEqual(printed(result), [
    `run: full (last pass ${blob} is not a commit)`,
    'ranges: a.txt:20-20',
    'lines: 1',
    'removed:',
  ]);
  assert.equal(head(dir), now);
});

test('criterion 4: a detached head gives a full run with no branch checked out', t => {
  const { dir } = passed(t);
  git(dir, 'checkout', '-q', '--detach');
  const result = ranges(dir, 'main');
  assert.equal(result.run, 'full');
  assert.deepEqual(printed(result), [
    'run: full (no branch checked out)',
    'ranges: a.test.txt:5-5,a.txt:20-20',
    'lines: 2',
    'removed:',
  ]);
});

test('criterion 5: --full gives the stated reason with a valid last pass and leaves the ref alone', t => {
  const { dir, first } = passed(t);
  const result = ranges(dir, 'main', { full: 'the owner asked for a full run' });
  assert.equal(result.run, 'full');
  assert.deepEqual(printed(result), [
    'run: full (the owner asked for a full run)',
    'ranges: a.test.txt:5-5,a.txt:20-20',
    'lines: 2',
    'removed:',
  ]);
  assert.equal(refValue(dir, 'story/feature'), first);
});

test('criterion 6: a ref recorded for one branch is never read on another, and branch names with a slash keep their own refs', t => {
  const { dir, first } = passed(t);
  git(dir, 'checkout', '-q', '-b', 'story/other', 'main');
  put(dir, 'a.txt', edit(lines(30), { 3: 'other 3' }));
  const other = commit(dir, 'other');
  const unseen = ranges(dir, 'main');
  assert.deepEqual(printed(unseen), [
    'run: full (no last pass)',
    'ranges: a.txt:3-3',
    'lines: 1',
    'removed:',
  ]);
  record(dir);
  assert.equal(refValue(dir, 'story/other'), other);
  assert.equal(refValue(dir, 'story/feature'), first);
  git(dir, 'checkout', '-q', 'story/feature');
  const back = ranges(dir, 'main');
  assert.equal(back.run, 'incremental');
  assert.equal(back.from, first);
  assert.equal(back.to, first);
  assert.equal(refs(dir).split('\n').length, 2);
});

test('criterion 7: a head equal to the last pass is an incremental run with nothing on ranges and changed', t => {
  const { dir, first } = passed(t);
  const result = ranges(dir, 'main');
  assert.equal(result.run, 'incremental');
  assert.equal(result.lines, 0);
  assert.deepEqual(result.ranges, []);
  assert.deepEqual(result.removed, []);
  assert.deepEqual(result.changed, []);
  assert.deepEqual(printed(result), [
    `run: incremental from ${first} to ${first}`,
    'ranges:',
    'lines: 0',
    'removed:',
    'changed:',
  ]);
});

test('criterion 8: a test file that lost a line, or was deleted, since the last pass is on changed even with no range', t => {
  const dir = story(t, { 'a.txt': lines(30), 'c.test.txt': lines(20, 'c'), 'd.test.txt': lines(20, 'd') });
  put(dir, 'c.test.txt', edit(lines(20, 'c'), { 5: 'story c5' }));
  put(dir, 'd.test.txt', edit(lines(20, 'd'), { 5: 'story d5' }));
  put(dir, 'x.test.txt', lines(5, 'x'));
  const first = commit(dir, 'story');
  record(dir);
  put(dir, 'c.test.txt', edit(lines(20, 'c'), { 5: 'story c5' }).filter((_, index) => index !== 9));
  git(dir, 'rm', '-q', 'd.test.txt', 'x.test.txt');
  const second = commit(dir, 'tests lose lines');
  const result = ranges(dir, 'main');
  assert.deepEqual(printed(result), [
    `run: incremental from ${first} to ${second}`,
    'ranges:',
    'lines: 0',
    'removed:',
    'changed: c.test.txt,d.test.txt,x.test.txt',
  ]);
  assert.equal(git(dir, 'diff', '--stat', 'main...HEAD').includes('x.test.txt'), false);
});

test('criterion 9: a line deleted since the last pass inside lines the story added brings the neighbouring story lines onto ranges and the hunk onto removed', t => {
  const dir = story(t, { 'f.mjs': lines(20) });
  const statement = ['const x = foo(', '  a,', '  b,', '  c,', ');'];
  const original = lines(20);
  put(dir, 'f.mjs', [...original.slice(0, 9), ...statement, ...original.slice(9)]);
  const first = commit(dir, 'story');
  record(dir);
  put(dir, 'f.mjs', read(dir, 'f.mjs').filter(text => text !== '  b,'));
  const second = commit(dir, 'drop an argument');
  const result = ranges(dir, 'main');
  assert.deepEqual(printed(result), [
    `run: incremental from ${first} to ${second}`,
    'ranges: f.mjs:11-12',
    'lines: 2',
    'removed: f.mjs:11',
    'changed: f.mjs',
  ]);
});

test('criterion 9: deleting the last line of a story statement brings only the story neighbour', t => {
  const dir = story(t, { 'f.mjs': lines(20) });
  const original = lines(20);
  put(dir, 'f.mjs', [...original.slice(0, 9), 'const x = foo(', '  a,', '  b,', '  c,', ');', ...original.slice(9)]);
  const first = commit(dir, 'story');
  record(dir);
  put(dir, 'f.mjs', read(dir, 'f.mjs').filter(text => text !== ');'));
  const second = commit(dir, 'drop the close');
  assert.deepEqual(printed(ranges(dir, 'main')), [
    `run: incremental from ${first} to ${second}`,
    'ranges: f.mjs:13-13',
    'lines: 1',
    'removed: f.mjs:13',
    'changed: f.mjs',
  ]);
});

test('a removal since the last pass that sits next to no story line is not on removed', t => {
  const dir = story(t, { 'f.mjs': lines(30) });
  put(dir, 'f.mjs', edit(lines(30), { 3: 'story 3' }));
  commit(dir, 'story');
  record(dir);
  put(dir, 'f.mjs', read(dir, 'f.mjs').filter(text => text !== 'line 20'));
  const second = commit(dir, 'story removes unrelated line');
  assert.deepEqual(printed(ranges(dir, 'main')).slice(1), [
    'ranges:',
    'lines: 0',
    'removed:',
    'changed: f.mjs',
  ]);
  assert.equal(ranges(dir, 'main').to, second);
});

test('a rename after the last pass shows only the lines changed since, in the new path', t => {
  const { dir, first } = passed(t);
  git(dir, 'mv', 'a.txt', 'b.txt');
  put(dir, 'b.txt', edit(read(dir, 'b.txt'), { 20: 'story 20 renamed' }));
  const second = commit(dir, 'rename');
  const result = ranges(dir, 'main');
  assert.deepEqual(printed(result).slice(0, 4), [
    `run: incremental from ${first} to ${second}`,
    'ranges: b.txt:20-20',
    'lines: 1',
    'removed:',
  ]);
  assert.ok(result.changed.includes('b.txt'));
});

test('criterion 10: a base that is not a commit is refused by the function and by the command, which prints no ranges', t => {
  const { dir } = passed(t);
  assert.throws(() => ranges(dir, 'no-such-ref'));
  const run = spawnSync(process.execPath, [script, 'ranges', 'no-such-ref'], { cwd: dir, encoding: 'utf8' });
  assert.notEqual(run.status, 0);
  assert.equal(run.stdout, '');
});

test('the command prints what format returns for ranges, passes --full on as the reason, and record moves the ref', t => {
  const { dir, first } = passed(t);
  put(dir, 'a.txt', edit(read(dir, 'a.txt'), { 20: 'story 20 again' }));
  const second = commit(dir, 'fix');
  const incremental = spawnSync(process.execPath, [script, 'ranges', 'main'], { cwd: dir, encoding: 'utf8' });
  assert.equal(incremental.status, 0);
  assert.equal(incremental.stdout.trimEnd(), format(ranges(dir, 'main')).trimEnd());
  assert.equal(incremental.stdout.split('\n')[0], `run: incremental from ${first} to ${second}`);
  const full = spawnSync(process.execPath, [script, 'ranges', 'main', '--full', 'the owner asked for a full run'], { cwd: dir, encoding: 'utf8' });
  assert.equal(full.status, 0);
  assert.equal(full.stdout.split('\n')[0], 'run: full (the owner asked for a full run)');
  assert.equal(full.stdout.trimEnd(), format(ranges(dir, 'main', { full: 'the owner asked for a full run' })).trimEnd());
  const recorded = spawnSync(process.execPath, [script, 'record'], { cwd: dir, encoding: 'utf8' });
  assert.equal(recorded.status, 0);
  assert.equal(refValue(dir, 'story/feature'), second);
});

test('route return-to-testing from gates: a failed run leaves the ref, so the next run covers every line since the last pass', t => {
  const { dir, first } = passed(t);
  put(dir, 'a.test.txt', edit(read(dir, 'a.test.txt'), { 10: 'fix 10' }));
  commit(dir, 'test author fix');
  const failed = ranges(dir, 'main');
  assert.equal(failed.from, first);
  assert.equal(refValue(dir, 'story/feature'), first);
  put(dir, 'a.txt', edit(read(dir, 'a.txt'), { 8: 'build 8' }));
  const second = commit(dir, 'build');
  assert.deepEqual(printed(ranges(dir, 'main')), [
    `run: incremental from ${first} to ${second}`,
    'ranges: a.test.txt:10-10,a.txt:8-8',
    'lines: 2',
    'removed:',
    'changed: a.test.txt,a.txt',
  ]);
  assert.equal(refValue(dir, 'story/feature'), first);
});

test('route return-to-build from gates: the ref is kept and the fix is the only incremental line', t => {
  const { dir, first } = passed(t);
  put(dir, 'a.txt', edit(read(dir, 'a.txt'), { 20: 'fixed 20' }));
  const second = commit(dir, 'fix failing gate');
  assert.deepEqual(printed(ranges(dir, 'main')), [
    `run: incremental from ${first} to ${second}`,
    'ranges: a.txt:20-20',
    'lines: 1',
    'removed:',
    'changed: a.txt',
  ]);
  assert.equal(refValue(dir, 'story/feature'), first);
});

test('route return-to-build from review: a fix with the base merged in stays incremental and shows only the fix', t => {
  const { dir, first } = passed(t);
  moveMain(dir, 'm.txt', { 1: 'main 1' });
  git(dir, 'merge', '-q', '--no-edit', 'main');
  put(dir, 'a.test.txt', edit(read(dir, 'a.test.txt'), { 12: 'review 12' }));
  const second = commit(dir, 'review fix');
  assert.deepEqual(printed(ranges(dir, 'main')), [
    `run: incremental from ${first} to ${second}`,
    'ranges: a.test.txt:12-12',
    'lines: 1',
    'removed:',
    'changed: a.test.txt',
  ]);
});

test('route replan: the ref is kept and the spec files changed since the pass are on ranges', t => {
  const { dir, first } = passed(t);
  put(dir, 'docs/spec.md', ['one', 'two', 'three']);
  put(dir, 'a.txt', edit(read(dir, 'a.txt'), { 3: 'replan 3' }));
  const second = commit(dir, 'replan');
  assert.deepEqual(printed(ranges(dir, 'main')), [
    `run: incremental from ${first} to ${second}`,
    'ranges: a.txt:3-3,docs/spec.md:1-3',
    'lines: 4',
    'removed:',
    'changed: a.txt,docs/spec.md',
  ]);
  assert.equal(refValue(dir, 'story/feature'), first);
});

test('route publishing step 4 with the head unchanged: the same result every time and record at the same head changes nothing', t => {
  const { dir, first } = passed(t);
  const once = format(ranges(dir, 'main'));
  const twice = format(ranges(dir, 'main'));
  assert.equal(once, twice);
  assert.equal(record(dir), first);
  assert.equal(refValue(dir, 'story/feature'), first);
  assert.equal(format(ranges(dir, 'main')), once);
  assert.equal(refs(dir).split('\n').length, 1);
});

test('route publishing step 3 rebased: a commit after the pass and a rebase onto a moved base give a full run and keep the ref', t => {
  const { dir, first } = passed(t);
  put(dir, 'a.txt', edit(read(dir, 'a.txt'), { 8: 'build 8' }));
  commit(dir, 'build');
  moveMain(dir, 'a.txt', { 1: 'main 1' });
  git(dir, 'rebase', 'main');
  const now = head(dir);
  assert.deepEqual(printed(ranges(dir, 'main')), [
    `run: full (last pass ${first} is not an ancestor of ${now})`,
    'ranges: a.test.txt:5-5,a.txt:8-8,a.txt:20-20',
    'lines: 3',
    'removed:',
  ]);
  assert.equal(refValue(dir, 'story/feature'), first);
});

test('route owner asks for a full run: the ref stays until a full run passes and is recorded', t => {
  const { dir, first } = passed(t);
  put(dir, 'a.txt', edit(read(dir, 'a.txt'), { 8: 'build 8' }));
  const second = commit(dir, 'build');
  const full = ranges(dir, 'main', { full: 'the owner asked for a full run' });
  assert.equal(full.run, 'full');
  assert.equal(refValue(dir, 'story/feature'), first);
  assert.equal(ranges(dir, 'main').from, first);
  record(dir);
  const next = ranges(dir, 'main');
  assert.equal(next.from, second);
  assert.equal(next.to, second);
  assert.equal(next.lines, 0);
});

const usageLine = 'Usage: node mutation-ranges.mjs ranges <base> [--full <reason>] | record\n';
const cli = (cwd, ...args) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
const plain = t => {
  const dir = mkdtempSync(join(tmpdir(), 'mutation-ranges-plain-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('a full run reads diff headers for names with spaces, directories named a and b, new, deleted, renamed, mode-only, binary and non-ASCII files, and orders paths bytewise', t => {
  const dir = story(t, {
    'dir with space/x y.txt': lines(10, 's'),
    'a/a.txt': lines(10, 'aa'),
    'b/b.txt': lines(10, 'bb'),
    'a/gone.txt': lines(5, 'g'),
    'ren.txt': lines(20, 'r'),
    'pure.txt': lines(20, 'p'),
    'mode.sh': lines(5, 'm'),
    'B.txt': lines(5, 'B'),
    'a.txt': lines(5, 'a'),
    'a.b': lines(5, 'ab'),
    'a/b': lines(5, 'sb'),
    'é.txt': lines(5, 'e'),
    'big.txt': lines(120, 'big'),
    'r1.txt': lines(30, 'r1'),
    'r2.txt': lines(30, 'r2'),
    'sql.txt': edit(lines(10, 'q'), { 3: '-- sql comment' }),
    '😀.txt': lines(10, 'e'),
    '～.txt': lines(10, 'f'),
  });
  put(dir, 'dir with space/x y.txt', edit(lines(10, 's'), { 2: 'new' }));
  put(dir, 'a/a.txt', edit(lines(10, 'aa'), { 3: 'new' }));
  put(dir, 'b/b.txt', edit(lines(10, 'bb'), { 4: 'new' }));
  git(dir, 'rm', '-q', 'a/gone.txt');
  git(dir, 'mv', 'ren.txt', 'ren2.txt');
  put(dir, 'ren2.txt', edit(lines(20, 'r'), { 2: 'chg' }));
  git(dir, 'mv', 'pure.txt', 'pure2.txt');
  git(dir, 'update-index', '--chmod=+x', 'mode.sh');
  writeFileSync(join(dir, 'bin.dat'), Buffer.from([0, 1, 2, 3]));
  put(dir, 'new.txt', lines(12, 'n'));
  for (const file of ['B.txt', 'a.txt', 'a.b', 'a/b', 'é.txt']) put(dir, file, edit(lines(5), { 1: 'x' }));
  put(dir, 'big.txt', edit(lines(120, 'big'), { 3: 'c', 9: 'c', 10: 'c', 12: 'c', 100: 'c' }));
  put(dir, 'r1.txt', lines(30, 'r1').filter((_, index) => index !== 20));
  put(dir, 'r2.txt', lines(30, 'r2').filter((_, index) => index !== 3));
  put(dir, 'sql.txt', edit(lines(10, 'q'), { 3: '++ plus' }));
  put(dir, '😀.txt', edit(lines(10, 'e'), { 2: 'x' }));
  put(dir, '～.txt', edit(lines(10, 'f'), { 2: 'x' }));
  commit(dir, 'story');
  moveMain(dir, 'sql.txt', { 8: 'main 8' });
  const result = ranges(dir, 'main');
  assert.deepEqual(result.ranges, [
    'B.txt:1-5',
    'a.b:1-5',
    'a.txt:1-5',
    'a/a.txt:3-3',
    'a/b:1-5',
    'b/b.txt:4-4',
    'big.txt:3-3',
    'big.txt:9-10',
    'big.txt:12-12',
    'big.txt:100-100',
    'dir with space/x y.txt:2-2',
    'new.txt:1-12',
    'ren2.txt:2-2',
    'sql.txt:3-3',
    'é.txt:1-5',
    '～.txt:2-2',
    '😀.txt:2-2',
  ]);
  assert.equal(result.lines, 49);
  assert.deepEqual(result.removed, ['a/gone.txt:0', 'r1.txt:20', 'r2.txt:3']);
  assert.equal(printed(result).length, 4);
});

test('an incremental run orders paths bytewise and lines numerically, leaves out uncommitted edits and headers without hunks, and finds a deleted file with spaces', t => {
  const dir = story(t, {
    'a.txt': lines(30, 'a'),
    'b.txt': lines(120, 'b'),
    'c.txt': lines(10, 'c'),
    'pure.txt': lines(20, 'p'),
    'mode.sh': lines(5, 'm'),
    '😀.txt': lines(10, 'e'),
    '～.txt': lines(10, 'f'),
  });
  put(dir, 'a.txt', edit(lines(30, 'a'), { 5: 'story 5', 6: 'story 6' }));
  put(dir, 'b.txt', edit(lines(120, 'b'), { 9: 'story 9', 10: 'story 10', 11: 'story 11', 100: 'story 100' }));
  put(dir, 'c.txt', edit(lines(10, 'c'), { 3: 'story c3' }));
  put(dir, '😀.txt', edit(lines(10, 'e'), { 2: 'story 2' }));
  put(dir, '～.txt', edit(lines(10, 'f'), { 2: 'story 2' }));
  put(dir, 'dir with space/del file.txt', lines(3, 'd'));
  const first = commit(dir, 'story');
  record(dir);
  put(dir, 'a.txt', read(dir, 'a.txt').filter(text => text !== 'story 6'));
  put(dir, 'b.txt', read(dir, 'b.txt').filter(text => text !== 'story 10').map(text => (text === 'story 100' ? 'again 100' : text)));
  put(dir, '😀.txt', edit(read(dir, '😀.txt'), { 2: 'again 2' }));
  put(dir, '～.txt', edit(read(dir, '～.txt'), { 2: 'again 2' }));
  git(dir, 'rm', '-q', 'dir with space/del file.txt');
  git(dir, 'mv', 'pure.txt', 'pure2.txt');
  git(dir, 'update-index', '--chmod=+x', 'mode.sh');
  writeFileSync(join(dir, 'bin.dat'), Buffer.from([0, 1, 2, 3]));
  const second = commit(dir, 'after the pass');
  put(dir, 'c.txt', edit(read(dir, 'c.txt'), { 3: 'dirty c3' }));
  const result = ranges(dir, 'main');
  assert.deepEqual(printed(result), [
    `run: incremental from ${first} to ${second}`,
    'ranges: a.txt:5-5,b.txt:9-10,b.txt:99-99,～.txt:2-2,😀.txt:2-2',
    'lines: 6',
    'removed: a.txt:5,b.txt:9',
    'changed: a.txt,b.txt,dir with space/del file.txt,～.txt,😀.txt',
  ]);
});

test('diff parsing does not depend on the git config of the repository', t => {
  const dir = story(t, { 'b/b.txt': lines(10, 'bb'), 'a/gone.txt': lines(5, 'g'), 'ren.txt': lines(20, 'r') });
  put(dir, 'b/b.txt', edit(lines(10, 'bb'), { 4: 'new' }));
  git(dir, 'rm', '-q', 'a/gone.txt');
  git(dir, 'mv', 'ren.txt', 'ren2.txt');
  put(dir, 'ren2.txt', edit(lines(20, 'r'), { 2: 'chg' }));
  commit(dir, 'story');
  const clean = ranges(dir, 'main');
  assert.deepEqual(clean.ranges, ['b/b.txt:4-4', 'ren2.txt:2-2']);
  assert.deepEqual(clean.removed, ['a/gone.txt:0']);
  git(dir, 'config', 'diff.renames', 'false');
  git(dir, 'config', 'color.diff', 'always');
  git(dir, 'config', 'diff.noprefix', 'true');
  git(dir, 'config', 'diff.external', 'true');
  assert.deepEqual(ranges(dir, 'main'), clean);
});

test('uncommitted edits stay out of an incremental run and a base that moved on without a merge adds nothing to the story', t => {
  const { dir, first } = passed(t);
  moveMain(dir, 'm.txt', { 1: 'main 1' });
  put(dir, 'a.txt', edit(read(dir, 'a.txt'), { 20: 'dirty 20' }));
  const result = ranges(dir, 'main');
  assert.equal(result.from, first);
  assert.deepEqual(result.ranges, []);
  assert.deepEqual(result.changed, []);
  assert.deepEqual(ranges(dir, 'main', { full: 'check' }).ranges, ['a.test.txt:5-5', 'a.txt:20-20']);
});

test('removals are listed by path in byte order and then by line, not by line alone', t => {
  const dir = story(t, { 'a.txt': lines(30), 'b.txt': lines(30) });
  put(dir, 'a.txt', lines(30).filter((_, index) => index !== 20 && index !== 24));
  put(dir, 'b.txt', lines(30).filter((_, index) => index !== 3 && index !== 8));
  commit(dir, 'story');
  assert.deepEqual(ranges(dir, 'main').removed, ['a.txt:20', 'a.txt:23', 'b.txt:3', 'b.txt:7']);
});

test('format prints exact text with no trailing spaces and one final newline', () => {
  assert.equal(
    format({ run: 'full', reason: 'no last pass', ranges: [], lines: 0, removed: [] }),
    'run: full (no last pass)\nranges:\nlines: 0\nremoved:\n',
  );
  assert.equal(
    format({ run: 'full', reason: 'r', ranges: ['a:1-2', 'b:3-3'], lines: 3, removed: ['a:5', 'b:0'] }),
    'run: full (r)\nranges: a:1-2,b:3-3\nlines: 3\nremoved: a:5,b:0\n',
  );
  assert.equal(
    format({ run: 'incremental', from: 'abc', to: 'def', ranges: [], lines: 0, removed: [], changed: [] }),
    'run: incremental from abc to def\nranges:\nlines: 0\nremoved:\nchanged:\n',
  );
  assert.equal(
    format({ run: 'incremental', from: 'abc', to: 'def', ranges: ['a:1-1'], lines: 1, removed: ['a:1'], changed: ['a', 'b'] }),
    'run: incremental from abc to def\nranges: a:1-1\nlines: 1\nremoved: a:1\nchanged: a,b\n',
  );
});

test('a base that is not a commit is named exactly, even when it is a tree', t => {
  const dir = story(t, { 'a.txt': lines(3) });
  const tree = git(dir, 'rev-parse', 'HEAD^{tree}');
  assert.throws(() => ranges(dir, 'no-such-ref'), { message: 'no-such-ref is not a commit' });
  assert.throws(() => ranges(dir, tree), { message: `${tree} is not a commit` });
  const refused = cli(dir, 'ranges', 'no-such-ref');
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout, '');
  assert.equal(refused.stderr, 'no-such-ref is not a commit\n');
  const treeRefused = cli(dir, 'ranges', tree);
  assert.equal(treeRefused.status, 1);
  assert.equal(treeRefused.stderr, `${tree} is not a commit\n`);
});

test('record refuses a detached head with no branch checked out and moves no ref', t => {
  const dir = story(t, sample);
  git(dir, 'checkout', '-q', '--detach');
  assert.throws(() => record(dir), { message: 'no branch checked out' });
  assert.equal(refs(dir), '');
  const run = cli(dir, 'record');
  assert.equal(run.status, 1);
  assert.equal(run.stdout, '');
  assert.equal(run.stderr, 'no branch checked out\n');
  assert.equal(refs(dir), '');
});

test('a git failure names the failed command and trims the git message', t => {
  const dir = plain(t);
  assert.throws(() => record(dir), error => /^git rev-parse HEAD failed: fatal: not a git repository/.test(error.message) && error.message === error.message.trim());
  const run = cli(dir, 'record');
  assert.equal(run.status, 1);
  assert.equal(run.stdout, '');
  assert.match(run.stderr, /^git rev-parse HEAD failed: fatal: not a git repository[^\n]*\n$/);
});

test('a git that cannot be started is reported by its own error, not as a missing commit', t => {
  const dir = story(t, { 'a.txt': lines(3) });
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'path'));
  env.PATH = '';
  const run = spawnSync(process.execPath, [script, 'ranges', 'main'], { cwd: dir, encoding: 'utf8', env });
  assert.equal(run.status, 1);
  assert.equal(run.stdout, '');
  assert.equal(run.stderr, 'spawnSync git ENOENT\n');
});

test('the command prints the usage line and exits 2 for every wrong shape and prints nothing on stdout', t => {
  const dir = plain(t);
  const shapes = [
    [],
    ['bogus'],
    ['ranges'],
    ['ranges', ''],
    ['ranges', 'main', 'extra'],
    ['ranges', 'main', '--full'],
    ['ranges', 'main', '--full', ''],
    ['ranges', 'main', '--nope', 'why'],
    ['ranges', 'main', 'x', 'y'],
    ['ranges', 'main', '--full', 'why', 'extra'],
    ['record', 'extra'],
    ['record', 'main'],
    ['--full', 'why'],
  ];
  for (const args of shapes) {
    const run = cli(dir, ...args);
    assert.equal(run.status, 2, JSON.stringify(args));
    assert.equal(run.stdout, '', JSON.stringify(args));
    assert.equal(run.stderr, usageLine, JSON.stringify(args));
  }
});

test('record with an extra argument moves no ref and record alone prints the head on a line of its own', t => {
  const dir = story(t, { 'a.txt': lines(3) });
  put(dir, 'a.txt', edit(lines(3), { 2: 'story 2' }));
  const first = commit(dir, 'story');
  const refused = cli(dir, 'record', 'extra');
  assert.equal(refused.status, 2);
  assert.equal(refused.stdout, '');
  assert.equal(refused.stderr, usageLine);
  assert.equal(refs(dir), '');
  const recorded = cli(dir, 'record');
  assert.equal(recorded.status, 0);
  assert.equal(recorded.stderr, '');
  assert.equal(recorded.stdout, `${first}\n`);
  assert.equal(refValue(dir, 'story/feature'), first);
});

test('the command accepts ranges with a base and with a base, --full and a reason', t => {
  const dir = story(t, { 'a.txt': lines(3) });
  put(dir, 'a.txt', edit(lines(3), { 2: 'story 2' }));
  commit(dir, 'story');
  const bare = cli(dir, 'ranges', 'main');
  assert.equal(bare.status, 0);
  assert.equal(bare.stderr, '');
  assert.equal(bare.stdout, 'run: full (no last pass)\nranges: a.txt:2-2\nlines: 1\nremoved:\n');
  const full = cli(dir, 'ranges', 'main', '--full', 'because');
  assert.equal(full.status, 0);
  assert.equal(full.stderr, '');
  assert.equal(full.stdout, 'run: full (because)\nranges: a.txt:2-2\nlines: 1\nremoved:\n');
});

test('a story file that only the base touched since the pass is not on changed after a merge, while one the story also edits is', t => {
  const dir = story(t, { 'a.txt': lines(30, 'a'), 'a.test.txt': lines(20, 't'), 'b.test.txt': lines(20, 'u') });
  put(dir, 'a.txt', edit(lines(30, 'a'), { 20: 'story 20' }));
  put(dir, 'a.test.txt', edit(lines(20, 't'), { 5: 'story t5' }));
  put(dir, 'b.test.txt', edit(lines(20, 'u'), { 5: 'story u5' }));
  const first = commit(dir, 'story');
  record(dir);
  git(dir, 'checkout', '-q', 'main');
  put(dir, 'a.test.txt', edit(lines(20, 't'), { 10: 'main t10' }).filter((_, index) => index !== 14));
  put(dir, 'b.test.txt', edit(lines(20, 'u'), { 10: 'main u10' }));
  commit(dir, 'main moves');
  git(dir, 'checkout', '-q', 'story/feature');
  git(dir, 'merge', '-q', '--no-edit', 'main');
  const merged = head(dir);
  assert.deepEqual(printed(ranges(dir, 'main')), [
    `run: incremental from ${first} to ${merged}`,
    'ranges:',
    'lines: 0',
    'removed:',
    'changed:',
  ]);
  put(dir, 'b.test.txt', edit(read(dir, 'b.test.txt'), { [at(dir, 'b.test.txt', 'story u5')]: 'story u5 again' }));
  const second = commit(dir, 'story edits b again');
  const line = at(dir, 'b.test.txt', 'story u5 again');
  assert.deepEqual(printed(ranges(dir, 'main')), [
    `run: incremental from ${first} to ${second}`,
    `ranges: b.test.txt:${line}-${line}`,
    'lines: 1',
    'removed:',
    'changed: b.test.txt',
  ]);
});

test('story code deleted between base lines since the pass leaves ranges and removed empty and names the file on changed', t => {
  const dir = story(t, { 'src.mjs': lines(20) });
  const original = lines(20);
  put(dir, 'src.mjs', [...original.slice(0, 9), 'function added() {', '  return 1;', '}', ...original.slice(9)]);
  const first = commit(dir, 'story');
  record(dir);
  put(dir, 'src.mjs', original);
  const second = commit(dir, 'remove the story function');
  assert.deepEqual(printed(ranges(dir, 'main')), [
    `run: incremental from ${first} to ${second}`,
    'ranges:',
    'lines: 0',
    'removed:',
    'changed: src.mjs',
  ]);
});

test('names that git quotes keep neither the quotes nor the b/ prefix, whether the quoted path is new, changed or deleted', t => {
  const dir = story(t, { 'a.txt': lines(5) });
  const names = ['q"uote.txt', 'tab\there.txt', 'caf\u00e9 "x".txt'];
  const stage = (file, content) => {
    const blob = execFileSync('git', ['-C', dir, 'hash-object', '-w', '--stdin'], { input: content.join('\n') + '\n', encoding: 'utf8' }).trim();
    git(dir, '-c', 'core.protectNTFS=false', 'update-index', '--add', '--cacheinfo', `100644,${blob},${file}`);
  };
  for (const name of names) stage(name, lines(6, 'n'));
  git(dir, 'commit', '-q', '-m', 'story adds quoted names');
  const first = head(dir);
  record(dir);
  const quoted = git(dir, 'diff', '--name-only', 'main...HEAD').split('\n');
  assert.ok(quoted.some(name => name.startsWith('"')), 'git did not quote any name here');
  const full = ranges(dir, 'main', { full: 'check' });
  assert.deepEqual(full.ranges, [...names].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).map(name => name + ':1-6'));
  stage(names[0], lines(7, 'n'));
  git(dir, '-c', 'core.protectNTFS=false', 'update-index', '--force-remove', names[1]);
  git(dir, 'commit', '-q', '-m', 'change one, delete one');
  const second = head(dir);
  const result = ranges(dir, 'main');
  assert.deepEqual(printed(result), [
    `run: incremental from ${first} to ${second}`,
    `ranges: ${names[0]}:7-7`,
    'lines: 1',
    'removed:',
    `changed: ${[names[0], names[1]].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).join(',')}`,
  ]);
});

test('names with control characters that git writes in octal come back whole and byte-exact in ranges and changed, on every platform', t => {
  const dir = story(t, { 'a.txt': lines(5) });
  const names = [
    'mid\u0001dle.txt',
    'end\u0001',
    '\u0001start.txt',
    'both\u0001\tside.txt',
    'pair\u0001\u0002x.txt',
    'digits\u000123.txt',
    'three\u0001\u0002\u0003.txt',
    'tab\t7.txt',
    'late\tb123.txt',
    'back\\123.txt',
    'quote\u0001"q".txt',
  ];
  const byBytes = list => [...list].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  const stage = (file, content) => {
    const blob = execFileSync('git', ['-C', dir, 'hash-object', '-w', '--stdin'], { input: content.join('\n') + '\n', encoding: 'utf8' }).trim();
    git(dir, '-c', 'core.protectNTFS=false', 'update-index', '--add', '--cacheinfo', `100644,${blob},${file}`);
  };
  for (const name of names) stage(name, lines(6, 'n'));
  git(dir, 'commit', '-q', '-m', 'story adds control-character names');
  const first = head(dir);
  record(dir);
  const quoted = git(dir, 'diff', '--name-only', 'main...HEAD').split('\n');
  assert.ok(quoted.some(name => name.includes('\\001')), 'git did not write any name in octal here');
  const full = ranges(dir, 'main', { full: 'check' });
  assert.deepEqual(full.ranges, byBytes(names).map(name => name + ':1-6'));
  for (const name of names) stage(name, lines(7, 'n'));
  git(dir, 'commit', '-q', '-m', 'change every name');
  const second = head(dir);
  const result = ranges(dir, 'main');
  assert.deepEqual(result.ranges, byBytes(names).map(name => name + ':7-7'));
  assert.deepEqual(result.changed, byBytes(names));
  assert.deepEqual(printed(result), [
    `run: incremental from ${first} to ${second}`,
    `ranges: ${byBytes(names).map(name => name + ':7-7').join(',')}`,
    `lines: ${names.length}`,
    'removed:',
    `changed: ${byBytes(names).join(',')}`,
  ]);
});

function mergedPass(t) {
  const { dir, first } = passed(t);
  git(dir, 'checkout', '-q', 'main');
  put(dir, 'a.test.txt', edit(read(dir, 'a.test.txt'), { 15: 'main test 15' }));
  put(dir, 'a.txt', edit(read(dir, 'a.txt'), { 25: 'main 25' }));
  commit(dir, 'main moves the same files');
  git(dir, 'checkout', '-q', 'story/feature');
  git(dir, 'merge', '-q', '--no-edit', 'main');
  return { dir, first };
}

test('decision mutinc-test-changes after a merge: deleting a base line of a test file that main also touched is on changed', t => {
  const { dir, first } = mergedPass(t);
  put(dir, 'a.test.txt', read(dir, 'a.test.txt').filter(text => text !== 'test 10'));
  const second = commit(dir, 'delete an assertion');
  assert.deepEqual(printed(ranges(dir, 'main')), [
    `run: incremental from ${first} to ${second}`,
    'ranges:',
    'lines: 0',
    'removed:',
    'changed: a.test.txt',
  ]);
});

test('decision mutinc-test-changes after a merge: deleting a base line of a production file that main also touched is on changed', t => {
  const { dir, first } = mergedPass(t);
  put(dir, 'a.txt', read(dir, 'a.txt').filter(text => text !== 'line 10'));
  const second = commit(dir, 'delete a base line');
  assert.deepEqual(printed(ranges(dir, 'main')), [
    `run: incremental from ${first} to ${second}`,
    'ranges:',
    'lines: 0',
    'removed:',
    'changed: a.txt',
  ]);
});

test('decision mutinc-test-changes after a merge: deleting a test file that main also touched is on changed', t => {
  const { dir, first } = mergedPass(t);
  git(dir, 'rm', '-q', 'a.test.txt');
  const second = commit(dir, 'delete the test file');
  assert.deepEqual(printed(ranges(dir, 'main')), [
    `run: incremental from ${first} to ${second}`,
    'ranges:',
    'lines: 0',
    'removed:',
    'changed: a.test.txt',
  ]);
});

test('the story deleting a file that only main changed since the pass is on changed', t => {
  const { dir, first } = passed(t);
  moveMain(dir, 'm.txt', { 1: 'main 1' });
  git(dir, 'merge', '-q', '--no-edit', 'main');
  git(dir, 'rm', '-q', 'm.txt');
  const second = commit(dir, 'story deletes a file that main changed');
  assert.deepEqual(printed(ranges(dir, 'main')), [
    `run: incremental from ${first} to ${second}`,
    'ranges:',
    'lines: 0',
    'removed:',
    'changed: m.txt',
  ]);
});

test('a file that repeats lines keeps every line the story added since the pass on ranges', t => {
  const base = ['if (a) {', 'x = 1;', '}', 'i++;', '}', 'x = 1;', '}', 'if (a) {'];
  const dir = story(t, { 'a.js': base });
  put(dir, 'a.js', [...base.slice(0, 6), 'if (a) {', '}', ...base.slice(6)]);
  const first = commit(dir, 'story');
  record(dir);
  const after = read(dir, 'a.js').filter(text => text !== 'i++;');
  put(dir, 'a.js', [...after.slice(0, 5), '}', 'if (a) {', ...after.slice(5)]);
  const second = commit(dir, 'fix');
  assert.deepEqual(printed(ranges(dir, 'main')), [
    `run: incremental from ${first} to ${second}`,
    'ranges: a.js:6-7',
    'lines: 2',
    'removed:',
    'changed: a.js',
  ]);
});

const raw = (dir, file, text) => writeFileSync(join(dir, file), text);

test('decision mutinc-test-changes: a story edit since the pass that only adds the final newline of a line the story did not change is on changed', t => {
  const dir = story(t, { 'a.txt': lines(4) });
  raw(dir, 'a.txt', ['line 1', 'story 2', 'line 3', 'line 4'].join('\n'));
  commit(dir, 'story');
  record(dir);
  raw(dir, 'a.txt', ['line 1', 'story 2', 'line 3', 'line 4'].join('\n') + '\n');
  commit(dir, 'newline');
  const result = ranges(dir, 'main');
  assert.deepEqual(result.changed, ['a.txt']);
});

test('decision mutinc-test-changes: a story edit since the pass that only removes the final newline of a line the story did not change is on changed', t => {
  const dir = story(t, { 'a.txt': lines(4) });
  put(dir, 'a.txt', edit(lines(4), { 2: 'story 2' }));
  commit(dir, 'story');
  record(dir);
  raw(dir, 'a.txt', edit(lines(4), { 2: 'story 2' }).join('\n'));
  commit(dir, 'no newline');
  assert.deepEqual(ranges(dir, 'main').changed, ['a.txt']);
});

test('the no-newline marker alone is not a story change: the story edits the last line and a later commit only adds the final newline', t => {
  const dir = story(t, { 'a.txt': lines(3), 'm.txt': lines(3, 'm') });
  raw(dir, 'a.txt', ['line 1', 'line 2', 'story 3'].join('\n'));
  commit(dir, 'story');
  record(dir);
  raw(dir, 'a.txt', ['line 1', 'line 2', 'story 3'].join('\n') + '\n');
  put(dir, 'm.txt', edit(lines(3, 'm'), { 1: 'story m 1' }));
  commit(dir, 'newline and m');
  assert.deepEqual(ranges(dir, 'main').changed, ['m.txt']);
});

test('the no-newline marker alone is not a story change: the story edits the last line and a later commit only removes the final newline', t => {
  const dir = story(t, { 'a.txt': lines(3), 'm.txt': lines(3, 'm') });
  put(dir, 'a.txt', edit(lines(3), { 3: 'story 3' }));
  commit(dir, 'story');
  record(dir);
  raw(dir, 'a.txt', ['line 1', 'line 2', 'story 3'].join('\n'));
  put(dir, 'm.txt', edit(lines(3, 'm'), { 1: 'story m 1' }));
  commit(dir, 'no newline and m');
  assert.deepEqual(ranges(dir, 'main').changed, ['m.txt']);
});

test('the story patch keeps its lines apart: two added lines at the pass and one line holding their text joined at the head are on changed', t => {
  const dir = story(t, { 'a.txt': lines(10) });
  put(dir, 'a.txt', [...lines(10).slice(0, 4), 'a', 'b', ...lines(10).slice(5)]);
  commit(dir, 'story');
  record(dir);
  put(dir, 'a.txt', [...lines(10).slice(0, 4), 'a+b', ...lines(10).slice(5)]);
  commit(dir, 'join');
  assert.deepEqual(ranges(dir, 'main').changed, ['a.txt']);
});

test('the story patch keeps its lines apart: one line at the pass and two added lines holding its text split at the head are on changed', t => {
  const dir = story(t, { 'a.txt': lines(10) });
  put(dir, 'a.txt', [...lines(10).slice(0, 4), 'a+b', ...lines(10).slice(5)]);
  commit(dir, 'story');
  record(dir);
  put(dir, 'a.txt', [...lines(10).slice(0, 4), 'a', 'b', ...lines(10).slice(5)]);
  commit(dir, 'split');
  assert.deepEqual(ranges(dir, 'main').changed, ['a.txt']);
});

test('a source line shaped like a blame header (40 hex digits, then 1 and 2) adds no line to ranges', t => {
  const dir = story(t, { 'a.txt': lines(10) });
  put(dir, 'a.txt', edit(lines(10), { 5: 'story 5' }));
  commit(dir, 'story');
  record(dir);
  moveMain(dir, 'a.txt', { 2: 'main 2' });
  put(dir, 'a.txt', [...read(dir, 'a.txt'), 'deadbeef'.repeat(5) + ' 1 2']);
  const second = commit(dir, 'fix');
  git(dir, 'merge', '-q', '-m', 'merge main', 'main');
  const result = ranges(dir, 'main');
  assert.equal(result.run, 'incremental');
  assert.deepEqual(result.ranges, ['a.txt:11-11']);
  assert.equal(result.lines, 1);
  assert.notEqual(result.to, second);
});

test('two commits after the pass in a file that repeats lines keep the line each of them added on ranges, wherever blame or the diff places it', t => {
  const dir = story(t, { 'f.js': ['start'] });
  put(dir, 'f.js', ['return null;', 'x();']);
  commit(dir, 'story');
  const first = record(dir);
  put(dir, 'f.js', ['y();', 'return null;', 'return null;', 'x();']);
  commit(dir, 'fix one');
  put(dir, 'f.js', ['return null;', 'y();', 'return null;', 'x();']);
  const second = commit(dir, 'fix two');
  assert.deepEqual(printed(ranges(dir, 'main')), [
    `run: incremental from ${first} to ${second}`,
    'ranges: f.js:1-3',
    'lines: 3',
    'removed:',
    'changed: f.js',
  ]);
});

test('two commits after a merge of main in a file that repeats lines keep main copy of the line off ranges and the story lines on', t => {
  const dir = story(t, { 'f.js': ['start', 'tail'] });
  put(dir, 'f.js', ['start', 'return null;', 'tail']);
  commit(dir, 'story');
  const first = record(dir);
  git(dir, 'checkout', '-q', 'main');
  put(dir, 'f.js', ['return null;', 'start', 'tail']);
  commit(dir, 'main adds a copy');
  git(dir, 'checkout', '-q', 'story/feature');
  git(dir, 'merge', '-q', '--no-edit', 'main');
  put(dir, 'f.js', ['return null;', 'start', 'return null;', 'tail', 'z();']);
  commit(dir, 'fix one');
  put(dir, 'f.js', ['return null;', 'start', 'return null;', 'tail', 'z();', 'w();']);
  const second = commit(dir, 'fix two');
  const result = ranges(dir, 'main');
  assert.equal(result.from, first);
  assert.equal(result.to, second);
  assert.deepEqual(result.ranges, ['f.js:5-6']);
});

test('a removal since the pass next to a line blame names as the story own stays on removed when the diff against the base places that line elsewhere', t => {
  const dir = story(t, { 'f.js': ['r;', 'y;', 'x;', 'x;', 'r;'] });
  put(dir, 'f.js', ['y;', 'y;', 'x;', 'x;', 'r;']);
  commit(dir, 'story');
  record(dir);
  put(dir, 'f.js', ['y;', 'y;', 'x;', 'x;', 'x;']);
  commit(dir, 'fix one');
  put(dir, 'f.js', ['y;', 'y;', 'y;', 'x;', 'x;', 'x;']);
  commit(dir, 'fix two');
  assert.deepEqual(ranges(dir, 'main').removed, ['f.js:6']);
});

test('a removal since the pass in the middle of lines the base wrote, from a base commit that is not the root, is neither kept nor on removed', t => {
  const dir = story(t, { 'root.txt': ['root'] });
  git(dir, 'checkout', '-q', 'main');
  put(dir, 'f.js', lines(8, 'base'));
  commit(dir, 'main adds the file');
  git(dir, 'checkout', '-q', 'story/feature');
  git(dir, 'merge', '-q', '--ff-only', 'main');
  put(dir, 'f.js', edit(lines(8, 'base'), { 1: 'story 1' }));
  commit(dir, 'story');
  record(dir);
  put(dir, 'f.js', ['story 1', ...lines(8, 'base').slice(1, 4), ...lines(8, 'base').slice(5)]);
  const second = commit(dir, 'delete a base line');
  const result = ranges(dir, 'main');
  assert.equal(result.to, second);
  assert.deepEqual(result.ranges, []);
  assert.equal(result.lines, 0);
  assert.deepEqual(result.removed, []);
});
