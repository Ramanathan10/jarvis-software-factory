import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readGitHubPr, reviewQuery } from '../mission-console/watcher.mjs';
import { fileURLToPath } from 'node:url';
import { gh, parse } from './gh-stand-in.mjs';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

function repository(t) {
  const root = mkdtempSync(join(tmpdir(), 'gh-stand-in-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const origin = join(root, 'remote', 'acme', 'tools.git');
  const work = join(root, 'work');
  mkdirSync(origin, { recursive: true });
  mkdirSync(work);
  git(origin, 'init', '-q', '--bare', '--initial-branch=main');
  git(work, 'init', '-q', '--initial-branch=main');
  git(work, 'config', 'user.name', 'Test');
  git(work, 'config', 'user.email', 'test@example.invalid');
  writeFileSync(join(work, 'a.txt'), 'a\n');
  git(work, 'add', '.');
  git(work, 'commit', '-q', '-m', 'Start');
  git(work, 'remote', 'add', 'origin', origin.replaceAll('\\', '/'));
  git(work, 'push', '-q', 'origin', 'main');
  git(work, 'switch', '-q', '-c', 'story/one');
  return { state: join(root, 'github'), work };
}

test('parse reads long, joined, short, and boolean flags', () => {
  assert.deepEqual(parse(['create', '--title=Add it', '-b', 'Body', '--draft', '--base', 'main']),
    { values: { title: 'Add it', body: 'Body', draft: true, base: 'main' }, positionals: ['create'] });
});

test('a pull request opens only for a pushed branch, once, and reads back with its live head', t => {
  const { state, work } = repository(t);
  const create = ['pr', 'create', '--title', 'Add it', '--body', 'Runs node --test.'];
  assert.throws(() => gh(state, create, { cwd: work }), /must first push the current branch/);
  git(work, 'push', '-q', 'origin', 'story/one');
  assert.equal(gh(state, create, { cwd: work }), 'https://github.com/acme/tools/pull/1');
  assert.throws(() => gh(state, create, { cwd: work }), /already exists:\nhttps:\/\/github.com\/acme\/tools\/pull\/1/);
  writeFileSync(join(work, 'b.txt'), 'b\n');
  git(work, 'add', '.');
  git(work, 'commit', '-q', '-m', 'More');
  git(work, 'push', '-q', 'origin', 'story/one');
  const viewed = JSON.parse(gh(state, ['pr', 'view', 'https://github.com/acme/tools/pull/1', '--json', 'url,state,headRefName,baseRefName,headRefOid,statusCheckRollup'], { cwd: work }));
  assert.deepEqual(viewed, {
    url: 'https://github.com/acme/tools/pull/1', state: 'OPEN', headRefName: 'story/one', baseRefName: 'main',
    headRefOid: git(work, 'rev-parse', 'HEAD'), statusCheckRollup: [],
  });
});

test('a pull request merges once, and then reads back as merged and no longer open', t => {
  const { state, work } = repository(t);
  git(work, 'push', '-q', 'origin', 'story/one');
  const url = gh(state, ['pr', 'create', '--title', 'Add it', '--body', 'Body'], { cwd: work });
  assert.match(gh(state, ['pr', 'merge', url], { cwd: work }), /Merged pull request #1/);
  assert.equal(JSON.parse(gh(state, ['pr', 'view', url, '--json', 'state'], { cwd: work })).state, 'MERGED');
  assert.deepEqual(JSON.parse(gh(state, ['pr', 'list', '--state', 'open', '--json', 'number'], { cwd: work })), []);
  assert.throws(() => gh(state, ['pr', 'merge', url], { cwd: work }), /already merged/);
});

test('a pull request is marked ready only while it is open, and only by gh pr ready', t => {
  const { state, work } = repository(t);
  git(work, 'push', '-q', 'origin', 'story/one');
  const url = gh(state, ['pr', 'create', '--draft', '--title', 'Add it', '--body', 'Body'], { cwd: work });
  const draft = () => JSON.parse(readFileSync(join(state, 'pulls.json'), 'utf8'))[0].draft;
  assert.throws(() => gh(state, ['issue', 'ready', '1'], { cwd: work }), /does not support "gh issue ready 1"/);
  assert.equal(draft(), true);
  assert.equal(gh(state, ['pr', 'ready', url], { cwd: work }), '✓ Pull request #1 is marked as "ready for review"');
  assert.equal(draft(), false);
  gh(state, ['pr', 'merge', url], { cwd: work });
  assert.throws(() => gh(state, ['pr', 'ready', url], { cwd: work }), error => error.message === 'Pull request #1 is already merged.');
});

test('a closed pull request is refused when marked ready', t => {
  const { state, work } = repository(t);
  git(work, 'push', '-q', 'origin', 'story/one');
  const url = gh(state, ['pr', 'create', '--title', 'Add it', '--body', 'Body'], { cwd: work });
  const file = join(state, 'pulls.json');
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  saved[0].state = 'CLOSED';
  writeFileSync(file, JSON.stringify(saved));
  assert.throws(() => gh(state, ['pr', 'ready', url], { cwd: work }), error => error.message === 'Pull request #1 is already closed.');
});

test('the body can come from a file, and an edit replaces it', t => {
  const { state, work } = repository(t);
  git(work, 'push', '-q', 'origin', 'story/one');
  writeFileSync(join(work, 'body.md'), 'From a file.');
  gh(state, ['pr', 'create', '-t', 'Add it', '-F', 'body.md'], { cwd: work });
  assert.equal(JSON.parse(gh(state, ['pr', 'view', '--json', 'body'], { cwd: work })).body, 'From a file.');
  gh(state, ['pr', 'edit', '1', '--body', 'Edited.'], { cwd: work });
  assert.equal(JSON.parse(gh(state, ['pr', 'view', '1', '--json', 'body'], { cwd: work })).body, 'Edited.');
});

test('a body file given by absolute path is read from that path', t => {
  const { state, work } = repository(t);
  git(work, 'push', '-q', 'origin', 'story/one');
  const outside = join(state, '..', 'pr-body.md');
  writeFileSync(outside, 'From an absolute path.');
  gh(state, ['pr', 'create', '--title', 'Add it', '--body-file', outside], { cwd: work });
  assert.equal(JSON.parse(gh(state, ['pr', 'view', '--json', 'body'], { cwd: work })).body, 'From an absolute path.');
});

test('only a local origin is accepted, so the stand-in never contacts a remote host', t => {
  const { state, work } = repository(t);
  git(work, 'push', '-q', 'origin', 'story/one');
  for (const remote of ['https://github.com/acme/tools.git', 'git@github.com:acme/tools.git', '//host/share/acme/tools.git']) {
    git(work, 'remote', 'set-url', 'origin', remote);
    assert.throws(() => gh(state, ['pr', 'create', '--title', 'Add it', '--body', 'Body'], { cwd: work }), /works only with a local origin/, remote);
  }
  assert.ok(!existsSync(join(state, 'pulls.json')), 'No pull request was recorded.');
});

test('anything it cannot stand in for is refused rather than sent to GitHub', t => {
  const { state, work } = repository(t);
  assert.throws(() => gh(state, ['api', 'user'], { cwd: work }), /does not support "gh api user"/);
  assert.throws(() => gh(state, ['pr', 'view'], { cwd: work }), /no pull requests found for branch "story\/one"/);
});

test('the stand-in answers the review query the watcher sends, with that pull request\'s rebase answer and merge methods', async t => {
  const { state, work } = repository(t);
  mkdirSync(state, { recursive: true });
  const url = 'https://github.com/acme/tools/pull/1';
  const head = 'a'.repeat(40);
  const pull = extra => writeFileSync(join(state, 'pulls.json'), JSON.stringify([{ number: 1, url, state: 'OPEN', head: 'story/one', headAtOpen: head, origin: '', comments: [], ...extra }]));
  const sent = [];
  const run = async (file, args) => {
    sent.push(args);
    return { stdout: gh(state, args, { cwd: work }) };
  };
  const answered = () => JSON.parse(gh(state, sent.at(-1), { cwd: work })).data.repository;
  const flags = ({ mergeCommitAllowed, squashMergeAllowed, rebaseMergeAllowed, pullRequest }) =>
    [mergeCommitAllowed, squashMergeAllowed, rebaseMergeAllowed, pullRequest.canBeRebased];

  pull({});
  const found = await readGitHubPr(url, undefined, [], { run });
  assert.deepEqual([found.head, found.merge, found.review.keys], [head, 'clean', []]);
  assert.deepEqual(sent.at(-1).slice(0, 2), ['api', 'graphql']);
  assert.deepEqual(flags(answered()), [false, true, true, true], 'the defaults');

  pull({ canBeRebased: false, mergeCommitAllowed: true, squashMergeAllowed: false, rebaseMergeAllowed: true });
  assert.deepEqual(flags(answered()), [true, false, true, false]);

  const other = sent.at(-1).map(argument => argument.startsWith('query=') ? 'query={ viewer { login } }' : argument);
  assert.throws(() => gh(state, other, { cwd: work }), /does not support "gh api graphql/);
});

function twoPulls(t) {
  const { state, work } = repository(t);
  mkdirSync(state, { recursive: true });
  const pull = (number, head, extra) => ({ number, url: 'https://github.com/acme/tools/pull/' + number, state: 'OPEN', head, headAtOpen: 'a'.repeat(40), origin: '', comments: [], ...extra });
  writeFileSync(join(state, 'pulls.json'), JSON.stringify([pull(1, 'story/one'), pull(2, 'story/two', { canBeRebased: false })]));
  return args => gh(state, args, { cwd: work });
}

test('the stand-in answers the review query for the numbered pull request with exactly the empty review', t => {
  const call = twoPulls(t);
  const none = { pageInfo: { hasNextPage: false }, nodes: [] };
  assert.deepEqual(JSON.parse(call(['api', 'graphql', '-f', 'query=' + reviewQuery, '-F', 'number=2'])), { data: { repository: {
    mergeCommitAllowed: false, squashMergeAllowed: true, rebaseMergeAllowed: true,
    pullRequest: { headRefOid: 'a'.repeat(40), createdAt: '2026-01-01T00:00:00.000Z', canBeRebased: false,
      latestOpinionatedReviews: none, reviews: none, reviewThreads: none, comments: none },
  } } });
});

test('the review query is answered only for gh api graphql with the query sent as a field', t => {
  const call = twoPulls(t);
  const fields = ['-f', 'query=' + reviewQuery, '-F', 'number=1'];
  for (const args of [['api', 'user', ...fields], ['issue', 'graphql', ...fields], ['api', 'graphql', 'query=' + reviewQuery, '-F', 'number=1']]) {
    assert.throws(() => call(args), /does not support/, args.slice(0, 3).join(' ').slice(0, 40));
  }
});

test('a query that reads the pull request without its review threads is refused', t => {
  const call = twoPulls(t);
  const query = 'query($number: Int!) { repository { pullRequest(number: $number) { canBeRebased } } }';
  assert.throws(() => call(['api', 'graphql', '-f', 'query=' + query, '-F', 'number=1']), /does not support "gh api graphql/);
});

test('a query that reads review threads without the numbered pull request is refused', t => {
  const call = twoPulls(t);
  const query = '{ repository { pullRequests(first: 1) { nodes { reviewThreads(first: 1) { nodes { id } } } } } }';
  assert.throws(() => call(['api', 'graphql', '-f', 'query=' + query, '-F', 'number=1']), /does not support "gh api graphql/);
});

const stdinKillMs = 30000;

function piped(args, { feed = () => {}, env = process.env, cwd } = {}) {
  return new Promise(resolve => {
    const started = Date.now();
    const child = spawn(process.execPath, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    let killed = false;
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.stdin.on('error', () => {});
    const timer = setTimeout(() => { killed = true; child.kill(); }, stdinKillMs);
    child.on('close', code => {
      clearTimeout(timer);
      resolve({ code, killed, stdout, stderr, ms: Date.now() - started });
    });
    feed(child.stdin);
  });
}

function gaveUp(result, message) {
  assert.equal(result.killed, false, 'still running after ' + stdinKillMs + ' ms and had to be killed');
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.ok(result.stderr.includes(message), JSON.stringify(result.stderr) + ' does not say ' + JSON.stringify(message));
  assert.ok(result.ms < 15000, 'took ' + result.ms + ' ms to give up');
}

for (const flags of [['--body-file', '-'], ['--body-file=-'], ['-F', '-']]) {
  test('pr comment ' + flags.join(' ') + ' with stdin open and nothing sent exits 1 and changes no state', async t => {
    const state = mkdtempSync(join(tmpdir(), 'gh-stand-in-stdin-'));
    t.after(() => rmSync(state, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
    const pulls = JSON.stringify([{ number: 1, url: 'https://github.com/acme/tools/pull/1', title: 't', body: 'b', base: 'main', head: 'x', state: 'OPEN', comments: [] }]);
    const calls = '{"args":["earlier"]}\n';
    writeFileSync(join(state, 'pulls.json'), pulls);
    writeFileSync(join(state, 'calls.log'), calls);
    const result = await piped([fileURLToPath(new URL('./gh-stand-in.mjs', import.meta.url)), state, 'pr', 'comment', '1', ...flags], { cwd: state });
    gaveUp(result, 'Send the body on stdin');
    assert.match(result.stderr, /No body arrived on stdin within 5 seconds\./);
    assert.equal(readFileSync(join(state, 'pulls.json'), 'utf8'), pulls);
    assert.equal(readFileSync(join(state, 'calls.log'), 'utf8'), calls);
  });
}

const standIn = fileURLToPath(new URL('./gh-stand-in.mjs', import.meta.url));
const stored = { number: 1, url: 'https://github.com/acme/tools/pull/1', title: 't', body: 'b', base: 'main', head: 'x', state: 'OPEN', comments: [] };

function oneStoredPull(t) {
  const state = mkdtempSync(join(tmpdir(), 'gh-stand-in-stdin-'));
  t.after(() => rmSync(state, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  writeFileSync(join(state, 'pulls.json'), JSON.stringify([stored]));
  return state;
}

test('a call that takes no body from stdin succeeds while stdin stays open', async t => {
  const state = oneStoredPull(t);
  const result = await piped([standIn, state, 'pr', 'view', '1', '--json', 'state'], { cwd: state });
  assert.equal(result.killed, false);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { state: 'OPEN' });
});

test('a body flag where the command name belongs is refused without reading stdin', async t => {
  const state = oneStoredPull(t);
  const result = await piped([standIn, state, 'pr', '--body-file', '-'], { cwd: state });
  assert.equal(result.killed, false);
  assert.equal(result.code, 1, result.stdout);
  assert.match(result.stderr, /does not support "gh pr --body-file -"/);
});

test('a body piped for --body-file - is the body that gets recorded', async t => {
  const state = oneStoredPull(t);
  const result = await piped([standIn, state, 'pr', 'comment', '1', '--body-file', '-'], { cwd: state, feed: stdin => stdin.end('Piped body.') });
  assert.equal(result.killed, false);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(state, 'pulls.json'), 'utf8'))[0].comments, [{ body: 'Piped body.' }]);
});

test('pr ready clears the draft flag that pr create --draft set, and refuses an unknown or closed pull request', t => {
  const { state, work } = repository(t);
  git(work, 'push', '-q', 'origin', 'story/one');
  const url = gh(state, ['pr', 'create', '--draft', '--title', 'Add it', '--body', 'Body'], { cwd: work });
  const draft = () => JSON.parse(gh(state, ['pr', 'view', url, '--json', 'isDraft'], { cwd: work })).isDraft;
  assert.equal(draft(), true);
  gh(state, ['pr', 'ready', '1'], { cwd: work });
  assert.equal(draft(), false);
  assert.throws(() => gh(state, ['pr', 'ready', '9'], { cwd: work }), /no pull requests found/);
});

test('a pull request created without --draft is not a draft', t => {
  const { state, work } = repository(t);
  git(work, 'push', '-q', 'origin', 'story/one');
  const url = gh(state, ['pr', 'create', '--title', 'Add it', '--body', 'Body'], { cwd: work });
  assert.equal(JSON.parse(gh(state, ['pr', 'view', url, '--json', 'isDraft'], { cwd: work })).isDraft, false);
});
