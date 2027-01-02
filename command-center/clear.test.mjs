import assert from 'node:assert/strict';
import { watchOnce } from '../mission-console/watcher.mjs';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { startWorker } from '../adapters/harnesses.mjs';
import { createClearer } from './clear.mjs';
import { createScoutService as createConsoleService } from '../e2e/scout-story.mjs';

const slash = path => path.replace(/\\/g, '/');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const hasBranch = (repo, branch) => git(repo, 'branch', '--list', branch) !== '';
const listed = (repo, path) => git(repo, 'worktree', 'list', '--porcelain').split(/\r?\n/).some(line => line.startsWith('worktree ') && same(line.slice(9), path));
const real = path => slash(existsSync(path) ? realpathSync.native(path) : resolve(path)).toLowerCase();
const same = (a, b) => real(a) === real(b);

function withUserHome(userHome, build) {
  const names = ['HOME', 'USERPROFILE', 'AI_SDLC_HOME'];
  const saved = names.map(name => [name, process.env[name]]);
  process.env.HOME = process.env.USERPROFILE = userHome;
  delete process.env.AI_SDLC_HOME;
  try {
    assert.equal(homedir(), userHome);
    return build();
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

async function fixture(t, { defaultHome = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ai-sdlc-clear-'));
  const userHome = join(root, 'user');
  const home = defaultHome ? join(userHome, '.ai-sdlc') : join(root, 'home');
  const dbPath = join(root, 'db', 'stories.db');
  const origin = join(root, 'origin.git');
  const main = join(root, 'main');
  mkdirSync(join(home, 'workers'), { recursive: true });
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'init', '-q', '-b', 'main', main);
  git(main, 'config', 'user.name', 'Factory Test');
  git(main, 'config', 'user.email', 'factory-test@example.invalid');
  git(main, 'config', 'core.autocrlf', 'false');
  writeFileSync(join(main, 'README.md'), 'app\n');
  git(main, 'add', '.');
  git(main, 'commit', '-q', '-m', 'Start');
  git(main, 'remote', 'add', 'origin', origin);
  git(main, 'push', '-q', '-u', 'origin', 'main');
  const service = defaultHome ? withUserHome(userHome, () => createConsoleService({ dbPath })) : createConsoleService({ dbPath, home });
  const server = await service.startServer(0);
  t.after(async () => {
    await server.close();
    service.close();
    rmSync(root, { recursive: true, force: true });
  });
  const url = server.url;
  const origin_ = url.slice(0, -1);
  const find = id => service.snapshot().find(story => story.id === id);
  const record = (id, type, input = {}) => service.recordEvent({ story: id, type, ...input });

  function worktree(id, { branch = 'story/' + id.toLowerCase(), push = true } = {}) {
    const path = slash(join(root, 'wt', id));
    git(main, 'worktree', 'add', '-q', '-b', branch, path);
    writeFileSync(join(path, id + '.txt'), id + '\n');
    git(path, 'add', '.');
    git(path, 'commit', '-q', '-m', 'Work on ' + id);
    if (push) git(path, 'push', '-q', '-u', 'origin', branch);
    return { path, branch, head: git(path, 'rev-parse', 'HEAD') };
  }

  function files(id) {
    const made = {
      stories: join(home, 'stories', id),
      notes: join(home, 'notes', id),
      attachments: join(root, 'db', 'attachments', id),
    };
    for (const folder of Object.values(made)) mkdirSync(folder, { recursive: true });
    writeFileSync(join(made.stories, 'context-pack.md'), '# pack\n');
    writeFileSync(join(made.notes, 'notes.md'), '# notes\n');
    writeFileSync(join(made.attachments, 'shot.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    return made;
  }

  function story(id, { branch, path, mode = 'pushed', repo = 'acme/app', phase = 'closed' } = {}) {
    service.createStory({ story: id, title: 'Ship ' + id, detail: 'Brief for ' + id, branch, worktree: path, harness: 'Codex', repo });
    const logs = { tester: slash(join(home, 'workers', id + '-tester.log')), jarvis: slash(join(home, 'workers', id + '-jarvis.log')), outside: slash(join(root, id + '-outside.log')) };
    for (const log of Object.values(logs)) writeFileSync(log, 'turn output\n');
    const turn = (session, log) => {
      record(id, 'assign-worker', { session });
      const assignment = find(id).worker.id;
      record(id, 'turn-started', { assignment, pid: 4242, log });
      record(id, 'turn-ended', { assignment, outcome: 'ended', code: 0, detail: 'Turn ended.' });
      record(id, 'release-worker', { assignment, detail: 'Finished.' });
    };
    const steps = [
      () => record(id, 'handoff', { detail: 'Context pack ready.' }),
      () => record(id, 'plan', { comparison: false, detail: 'Plan for ' + id }),
      () => record(id, 'approve'),
      () => { turn(id + '-tester', logs.tester); record(id, 'handoff', { detail: 'Tests ready.' }); },
      () => record(id, 'handoff', { detail: 'Red observed.', command: 'node --test' }),
      () => { turn(id + '-builder', logs.outside); record(id, 'handoff', { detail: 'Green.', command: 'node --test' }); },
      () => record(id, 'handoff', { detail: 'Gates passed.', command: 'node --test' }),
      () => record(id, 'handoff', { detail: 'No surviving mutants.', command: 'stryker' }),
      () => record(id, 'handoff', { detail: 'Review complete.' }),
      () => record(id, 'pr-opened', { url: 'https://github.com/' + repo + '/pull/' + id.length }),
    ];
    const stopAt = { closed: steps.length, building: 5 }[phase];
    for (const step of steps.slice(0, stopAt)) step();
    if (phase !== 'closed') return { logs };
    const pr = find(id).pr;
    const head = git(path, 'rev-parse', 'HEAD');
    if (mode === 'observed') {
      record(id, 'pr-observed', { url: pr, observation: { head, status: 'passed', failedCount: 0, failures: [] } });
      record(id, 'pr-ready', { head, detail: 'Checks passed for the head.' });
      record(id, 'pr-observed', { url: pr, observation: mergedRead(head) });
    } else if (mode === 'ready') {
      record(id, 'pr-observed', { url: pr, observation: { head, status: 'passed', failedCount: 0, failures: [] } });
      record(id, 'pr-ready', { head, detail: 'Checks passed for the head.' });
    } else {
      record(id, 'pr-ready', { detail: 'Checks passed.' });
    }
    record(id, 'retro-start', { detail: 'Review lessons.' });
    record(id, 'handoff', { detail: 'Lessons logged.' });
    if (mode !== 'observed') record(id, 'pr-observed', { url: pr, observation: mergedRead(mode === 'none' ? 'f'.repeat(40) : head) });
    record(id, 'merged', { detail: 'GitHub reports the PR merged.' });
    record(id, 'jarvis-turn-started', { session: id + '-jarvis', pid: 4343, log: logs.jarvis });
    record(id, 'jarvis-turn-ended', { outcome: 'ended', code: 0, detail: 'Jarvis ended its turn.' });
    assert.equal(find(id).phase, 'closed');
    return { logs };
  }

  async function clear(stories) {
    const response = await fetch(url + 'api/clear', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin_ }, body: JSON.stringify({ stories }),
    });
    const body = await response.json();
    assert.ok(Array.isArray(body.results), 'POST /api/clear answered ' + response.status + ' ' + JSON.stringify(body) + ' with no results list');
    return { status: response.status, results: body.results, of: id => body.results.find(result => result.story === id) };
  }

  async function preview(id) {
    const response = await fetch(url + 'api/clear/preview?story=' + encodeURIComponent(id));
    return { status: response.status, body: await response.json() };
  }

  return { root, home, dbPath, main, url, origin: origin_, service, find, record, worktree, files, story, clear, preview };
}

function assertKept(f, id, { path, branch, made, logs }) {
  const story = f.find(id);
  assert.ok(story, id + ' left the story database');
  assert.equal(story.phase, 'closed');
  if (path) assert.ok(existsSync(path), id + ' worktree was deleted');
  if (branch) assert.ok(hasBranch(f.main, branch), id + ' branch was deleted');
  for (const folder of Object.values(made ?? {})) assert.ok(existsSync(folder), folder + ' was deleted');
  for (const log of Object.values(logs ?? {})) assert.ok(existsSync(log), log + ' was deleted');
}

const NO_COMMIT = 'e'.repeat(40);
const mergedRead = head => ({ head, status: 'merged', failedCount: 0, failures: [], mergedAt: new Date().toISOString(), followed: [] });

async function mergedUnread(f, id, url = 'https://github.com/acme/app/pull/' + id.length) {
  const { path, branch } = f.worktree(id);
  f.story(id, { branch, path, phase: 'building' });
  for (const [type, input] of [['handoff', { detail: 'Green.', command: 'x' }], ['handoff', { detail: 'Gates.', command: 'x' }], ['handoff', { detail: 'Mutants.', command: 'x' }], ['handoff', { detail: 'Review.' }]]) f.record(id, type, input);
  f.record(id, 'pr-opened', { url });
  f.record(id, 'retro-start', { detail: 'Review lessons.' });
  f.record(id, 'handoff', { detail: 'Lessons logged.' });
  f.record(id, 'merged', { detail: 'GitHub reports the PR merged.' });
  assert.equal(f.find(id).phase, 'closed');
  return path;
}

test('a shipped story whose pull request is on a host whose checks are not followed is cleared', async t => {
  const f = await fixture(t);
  await mergedUnread(f, 'S-1', 'https://gitlab.com/acme/app/-/merge_requests/1');
  assert.equal(f.find('S-1').mergedChecks, undefined);
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
});

test('a story whose followed checks are unread, running or failed and unseen is not cleared', async t => {
  const f = await fixture(t);
  const path = await mergedUnread(f, 'S-1');
  const refused = async pattern => {
    const result = (await f.clear(['S-1'])).of('S-1');
    assert.equal(result.result, 'refused', JSON.stringify(result));
    assert.match(result.reason, pattern);
    assert.ok(existsSync(path), 'the worktree was deleted');
  };
  const mergedAt = new Date(Date.now() - 60000).toISOString();
  const read = state => watchOnce(f.service.store, {
    readPr: async () => ({ ...mergedRead(git(path, 'rev-parse', 'HEAD')), mergedAt, followed: [{ name: 'Tests', url: 'https://github.com/acme/app/actions/runs/1', state, id: '1', ...(state === 'failed' ? { endedAt: new Date().toISOString() } : {}) }] }),
    warn: text => assert.fail(text),
  });
  await refused(/^The merge has not been read yet, so its checks are not known\.$/);
  await read('running');
  await refused(/check/i);
  await read('failed');
  await refused(/check|Seen/i);
  f.record('S-1', 'checks-seen');
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
});

test('the fixture builds a closed story on a pushed story branch in its own worktree', async t => {
  const f = await fixture(t);
  const { path, branch } = f.worktree('S-1');
  f.story('S-1', { branch, path });
  assert.ok(listed(f.main, path));
  assert.equal(git(path, 'branch', '--show-current'), branch);
  assert.ok(git(f.main, 'ls-remote', 'origin', branch).length > 0);
});

test('with no home given and no AI_SDLC_HOME, a clear looks for story folders and logs under .ai-sdlc in the user home', async t => {
  const f = await fixture(t, { defaultHome: true });
  const { path, branch } = f.worktree('S-1');
  const made = f.files('S-1');
  f.story('S-1', { branch, path });
  const { status, body } = await f.preview('S-1');
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(body.folders.map(real), [made.stories, made.notes, made.attachments].map(real));
  assert.equal(body.logs, 2);
});

const noPendingFor = (f, id) => assert.deepEqual(f.service.pending().filter(record => record.story === id && ['request-cleanup', 'cleanup-blocked', 'complete-cleanup'].includes(record.type)).map(record => record.type), [], id + ' has pending cleanup events after a clear');

test('a clean story whose branch is pushed is cleared: worktree, branch, folders, attachments and its logs go', async t => {
  const f = await fixture(t);
  const { path, branch } = f.worktree('S-1');
  const made = f.files('S-1');
  const { logs } = f.story('S-1', { branch, path });
  const { status, of } = await f.clear(['S-1']);
  assert.equal(status, 200);
  const result = of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
  assert.ok(!existsSync(path), 'the worktree folder is still there');
  assert.ok(!listed(f.main, path), 'git still lists the worktree');
  assert.ok(!hasBranch(f.main, branch), 'the local branch is still there');
  assert.ok(git(f.main, 'ls-remote', 'origin', branch).length > 0, 'the remote branch was deleted');
  for (const folder of Object.values(made)) assert.ok(!existsSync(folder), folder + ' is still there');
  assert.ok(!existsSync(logs.tester), 'the worker turn log is still there');
  assert.ok(!existsSync(logs.jarvis), 'the Jarvis turn log is still there');
  assert.ok(existsSync(logs.outside), 'a log outside the workers folder was deleted');
  assert.ok(existsSync(join(f.home, 'workers')), 'the workers folder itself was deleted');
  assert.ok(Array.isArray(result.deleted) && result.deleted.some(item => String(item).includes('S-1')), 'the result does not list what was deleted: ' + JSON.stringify(result));
  assert.equal(f.find('S-1'), undefined, 'snapshot still lists the cleared story');
  noPendingFor(f, 'S-1');
});

test('a cleared story keeps only its deletion marker and the completion event in the database', async t => {
  const f = await fixture(t);
  const { path, branch } = f.worktree('S-1');
  f.story('S-1', { branch, path });
  assert.equal((await f.clear(['S-1'])).of('S-1').result, 'cleared');
  f.service.close();
  const db = new DatabaseSync(f.dbPath);
  try {
    const rows = db.prepare('SELECT state FROM stories WHERE id = ?').all('S-1');
    assert.deepEqual(rows.map(row => JSON.parse(row.state)), [{ id: 'S-1', deleted: true }]);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM events WHERE story = ?').get('S-1').n, 1);
  } finally {
    db.close();
  }
});

test('commits in the recorded merged PR head count as pushed after the remote branch is pruned', async t => {
  for (const mode of ['observed', 'ready']) {
    await t.test(mode, async t => {
      const f = await fixture(t);
      const { path, branch } = f.worktree('S-1');
      f.story('S-1', { branch, path, mode });
      git(f.main, 'push', '-q', 'origin', '--delete', branch);
      git(f.main, 'fetch', '-q', '--prune', 'origin');
      const result = (await f.clear(['S-1'])).of('S-1');
      assert.equal(result.result, 'cleared', JSON.stringify(result));
      assert.ok(!existsSync(path));
      assert.ok(!hasBranch(f.main, branch));
    });
  }
});

test('a story with no recorded merged head and a pruned remote branch is blocked and keeps everything', async t => {
  const f = await fixture(t);
  const { path, branch } = f.worktree('S-1');
  const made = f.files('S-1');
  const { logs } = f.story('S-1', { branch, path, mode: 'none' });
  git(f.main, 'push', '-q', 'origin', '--delete', branch);
  git(f.main, 'fetch', '-q', '--prune', 'origin');
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'blocked', JSON.stringify(result));
  assert.match(result.reason, /remote/i);
  assertKept(f, 'S-1', { path, branch, made, logs });
  assert.equal(f.find('S-1').cleanup?.blocked, result.reason, 'the story does not carry the blocked reason');
  noPendingFor(f, 'S-1');
});

test('a commit on the branch that is not pushed blocks the clear, even with a merged head recorded', async t => {
  const f = await fixture(t);
  const { path, branch } = f.worktree('S-1');
  const made = f.files('S-1');
  const { logs } = f.story('S-1', { branch, path, mode: 'observed' });
  writeFileSync(join(path, 'later.txt'), 'later\n');
  git(path, 'add', '.');
  git(path, 'commit', '-q', '-m', 'Later work');
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'blocked', JSON.stringify(result));
  assert.match(result.reason, /push|remote/i);
  assertKept(f, 'S-1', { path, branch, made, logs });
});

test('uncommitted or untracked files block the clear and delete nothing', async t => {
  for (const kind of ['untracked', 'uncommitted']) {
    await t.test(kind, async t => {
      const f = await fixture(t);
      const { path, branch } = f.worktree('S-1');
      const made = f.files('S-1');
      const { logs } = f.story('S-1', { branch, path });
      if (kind === 'untracked') writeFileSync(join(path, 'scratch.txt'), 'scratch\n');
      else writeFileSync(join(path, 'S-1.txt'), 'changed\n');
      const result = (await f.clear(['S-1'])).of('S-1');
      assert.equal(result.result, 'blocked', JSON.stringify(result));
      assert.match(result.reason, /uncommitted|untracked/i);
      assertKept(f, 'S-1', { path, branch, made, logs });
      assert.equal(f.find('S-1').cleanup?.blocked, result.reason);
    });
  }
});

test('the cleanup events of a clear are recorded by jarvis, so none is pending', async t => {
  const f = await fixture(t);
  const { path, branch } = f.worktree('S-1');
  f.story('S-1', { branch, path });
  writeFileSync(join(path, 'scratch.txt'), 'scratch\n');
  assert.equal((await f.clear(['S-1'])).of('S-1').result, 'blocked');
  const cleanup = f.service.store.history('S-1').filter(event => ['request-cleanup', 'cleanup-blocked'].includes(event.type));
  assert.deepEqual(cleanup.map(event => event.type).sort(), ['cleanup-blocked', 'request-cleanup']);
  for (const event of cleanup) assert.equal(event.by, 'jarvis', event.type + ' is not recorded by jarvis');
  noPendingFor(f, 'S-1');
});

test('a blocked story can be cleared again once the cause is fixed', async t => {
  const f = await fixture(t);
  const { path, branch } = f.worktree('S-1');
  f.story('S-1', { branch, path });
  writeFileSync(join(path, 'scratch.txt'), 'scratch\n');
  assert.equal((await f.clear(['S-1'])).of('S-1').result, 'blocked');
  rmSync(join(path, 'scratch.txt'));
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
  assert.ok(!existsSync(path));
  assert.equal(f.find('S-1'), undefined);
});

test('a worktree already removed by hand does not block; the branch is left and named in the result', async t => {
  const f = await fixture(t);
  const { path, branch } = f.worktree('S-1');
  const made = f.files('S-1');
  const { logs } = f.story('S-1', { branch, path });
  git(f.main, 'worktree', 'remove', path);
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
  for (const folder of Object.values(made)) assert.ok(!existsSync(folder), folder + ' is still there');
  assert.ok(!existsSync(logs.tester));
  assert.ok(hasBranch(f.main, branch), 'the branch was deleted although the repository could not be found');
  assert.deepEqual(result.left, ['branch ' + branch + ' in acme/app: the worktree is gone, so the repository cannot be found; delete the branch by hand.']);
  assert.equal(f.find('S-1'), undefined);
});

test('a folder at the worktree path that git no longer lists blocks and is never deleted', async t => {
  const f = await fixture(t);
  const { path, branch } = f.worktree('S-1');
  f.story('S-1', { branch, path });
  git(f.main, 'worktree', 'remove', path);
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, 'left.txt'), 'left\n');
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'blocked', JSON.stringify(result));
  assert.match(result.reason, /by hand/i);
  const said = slash(result.reason).toLowerCase();
  assert.ok(said.includes(real(path)) || said.includes(slash(path).toLowerCase()), 'the reason does not name the folder: ' + result.reason);
  assert.ok(existsSync(join(path, 'left.txt')), 'the unlisted folder was deleted');
  assertKept(f, 'S-1', { branch });
});

test('a worktree on another branch or on a detached HEAD blocks and deletes nothing', async t => {
  for (const kind of ['other-branch', 'detached']) {
    await t.test(kind, async t => {
      const f = await fixture(t);
      const { path, branch } = f.worktree('S-1');
      const made = f.files('S-1');
      const { logs } = f.story('S-1', { branch, path });
      if (kind === 'detached') git(path, 'switch', '-q', '--detach');
      else {
        git(path, 'switch', '-q', '-c', 'story/other');
        git(path, 'push', '-q', '-u', 'origin', 'story/other');
      }
      const result = (await f.clear(['S-1'])).of('S-1');
      assert.equal(result.result, 'blocked', JSON.stringify(result));
      assertKept(f, 'S-1', { path, branch, made, logs });
      if (kind === 'other-branch') assert.ok(hasBranch(f.main, 'story/other'));
    });
  }
});

test('a worktree or branch shared with another live story is not cleared', async t => {
  for (const shared of ['worktree', 'branch']) {
    await t.test(shared, async t => {
      const f = await fixture(t);
      const { path, branch } = f.worktree('S-1');
      const made = f.files('S-1');
      const { logs } = f.story('S-1', { branch, path });
      const other = shared === 'worktree'
        ? { branch: 'story/s-2', worktree: process.platform === 'win32' ? path.toUpperCase() : path + '/' }
        : { branch, worktree: slash(join(f.root, 'wt', 'S-2')) };
      f.service.createStory({ story: 'S-2', title: 'Live work', detail: 'Still open.', harness: 'Codex', repo: 'acme/app', ...other });
      const result = (await f.clear(['S-1'])).of('S-1');
      assert.notEqual(result.result, 'cleared', JSON.stringify(result));
      assertKept(f, 'S-1', { path, branch, made, logs });
      assert.ok(f.find('S-2'));
    });
  }
});

test('a story whose ID aliases another story folder on Windows is not cleared', async t => {
  for (const [id, alias] of [['S-1', 's-1'], ['S-3.', 'S-3']]) {
    await t.test(id + ' beside ' + alias, async t => {
      const f = await fixture(t);
      const { path, branch } = f.worktree(id.replace(/\.$/, '-dot'));
      f.story(id, { branch, path });
      f.service.createStory({ story: alias, title: 'Live work', detail: 'Still open.', branch: 'story/live', worktree: slash(join(f.root, 'wt', 'live')), harness: 'Codex', repo: 'acme/app' });
      const kept = join(f.home, 'stories', alias);
      mkdirSync(kept, { recursive: true });
      writeFileSync(join(kept, 'pack.md'), 'live\n');
      const result = (await f.clear([id])).of(id);
      assert.notEqual(result?.result, 'cleared', JSON.stringify(result));
      assert.ok(existsSync(join(kept, 'pack.md')), 'the live story folder was deleted');
      assert.ok(existsSync(path), 'the worktree was deleted');
      assert.ok(f.find(alias));
    });
  }
});

test('a story that is not closed, is missing, or has a Jarvis turn running is refused and nothing is recorded', async t => {
  const f = await fixture(t);
  const open = f.worktree('S-1');
  f.story('S-1', { ...open, phase: 'building' });
  const busy = f.worktree('S-2');
  f.story('S-2', busy);
  f.record('S-2', 'jarvis-turn-started', { session: 'S-2-jarvis', pid: 5151, log: slash(join(f.home, 'workers', 'S-2-jarvis.log')) });
  const before = ['S-1', 'S-2'].map(id => [f.find(id).revision, f.service.store.history(id).length]);
  const { results, of } = await f.clear(['S-1', 'S-2', 'NOPE-1']);
  assert.equal(results.length, 3);
  for (const id of ['S-1', 'S-2', 'NOPE-1']) assert.equal(of(id)?.result, 'refused', JSON.stringify(results));
  assert.deepEqual(['S-1', 'S-2'].map(id => [f.find(id).revision, f.service.store.history(id).length]), before);
  assert.ok(existsSync(open.path) && existsSync(busy.path));
  assert.equal(f.find('S-1').cleanup, undefined);
  assert.equal(f.find('S-2').cleanup, undefined);
});

test('clear all reports each story and one blocked or refused story does not stop the others', async t => {
  const f = await fixture(t);
  const dirty = f.worktree('S-1');
  f.story('S-1', dirty);
  writeFileSync(join(dirty.path, 'scratch.txt'), 'scratch\n');
  const clean = f.worktree('S-2');
  const made = f.files('S-2');
  f.story('S-2', clean);
  const open = f.worktree('S-3');
  f.story('S-3', { ...open, phase: 'building' });
  const clean2 = f.worktree('S-4');
  f.story('S-4', clean2);
  const { status, results, of } = await f.clear(['S-1', 'NOPE-1', 'S-2', 'S-3', 'S-4']);
  assert.equal(status, 200);
  assert.equal(results.length, 5, JSON.stringify(results));
  assert.equal(of('S-1').result, 'blocked');
  assert.match(of('S-1').reason, /untracked|uncommitted/i);
  assert.equal(of('NOPE-1').result, 'refused');
  assert.equal(of('S-3').result, 'refused');
  assert.equal(of('S-2').result, 'cleared');
  assert.equal(of('S-4').result, 'cleared');
  assert.ok(!existsSync(clean.path) && !existsSync(clean2.path));
  for (const folder of Object.values(made)) assert.ok(!existsSync(folder));
  assert.ok(existsSync(dirty.path) && existsSync(open.path));
  assert.deepEqual(f.service.snapshot().map(story => story.id).sort(), ['S-1', 'S-3']);
});

test('two clears of the same story at once clear it once and refuse the other', async t => {
  const f = await fixture(t);
  const { path, branch } = f.worktree('S-1');
  f.story('S-1', { branch, path });
  const [first, second] = await Promise.all([f.clear(['S-1']), f.clear(['S-1'])]);
  const outcomes = [first.of('S-1').result, second.of('S-1').result].sort();
  assert.deepEqual(outcomes, ['cleared', 'refused']);
  assert.ok(!existsSync(path));
});

test('/api/clear rejects other origins and malformed requests without touching any story', async t => {
  const f = await fixture(t);
  const { path, branch } = f.worktree('S-1');
  f.story('S-1', { branch, path });
  const revision = f.find('S-1').revision;
  const post = (body, origin = f.origin) => fetch(f.url + 'api/clear', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body });
  assert.equal((await post(JSON.stringify({ stories: ['S-1'] }), 'http://evil.example')).status, 403);
  assert.equal((await post('not json')).status, 400);
  assert.equal((await post(JSON.stringify({ stories: 'S-1' }))).status, 400);
  assert.equal((await post(JSON.stringify({}))).status, 400);
  assert.equal((await post(JSON.stringify({ stories: [42] }))).status, 400);
  assert.equal(f.find('S-1').revision, revision);
  assert.ok(existsSync(path));
});

test('the clear preview names the worktree, branch, folders and logs that exist and records nothing', async t => {
  const f = await fixture(t);
  const { path, branch } = f.worktree('S-1');
  const made = f.files('S-1');
  f.story('S-1', { branch, path });
  const revision = f.find('S-1').revision;
  const { status, body } = await f.preview('S-1');
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.story, 'S-1');
  assert.ok(same(body.worktree.path, path) && body.worktree.exists === true, JSON.stringify(body.worktree));
  assert.equal(body.branch.name, branch);
  assert.equal(body.branch.remove, true);
  for (const folder of Object.values(made)) assert.ok(body.folders.some(item => same(item, folder)), folder + ' missing from ' + JSON.stringify(body.folders));
  assert.equal(body.logs, 2);
  assert.equal(body.record, true);
  assert.equal(f.find('S-1').revision, revision);
  assert.ok(existsSync(path));
});

test('the clear preview names the ignored files the worktree removal deletes, and the clear deletes them', async t => {
  const f = await fixture(t);
  const { path, branch } = f.worktree('S-1');
  writeFileSync(join(path, '.gitignore'), '.env\nbuild/\n');
  git(path, 'add', '.gitignore');
  git(path, 'commit', '-q', '-m', 'Ignore local files');
  git(path, 'push', '-q', 'origin', branch);
  f.story('S-1', { branch, path });
  writeFileSync(join(path, '.env'), 'TOKEN=local\n');
  mkdirSync(join(path, 'build'));
  for (const name of ['1', '2', '3', '4', '5', '6']) writeFileSync(join(path, 'build', name + '.js'), name + '\n');
  const { status, body } = await f.preview('S-1');
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(body.ignored, { count: 7, paths: ['.env', 'build/1.js', 'build/2.js', 'build/3.js', 'build/4.js'] });
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
  assert.ok(!existsSync(join(path, '.env')), 'the ignored .env file is still there');
  assert.ok(!existsSync(path), 'the worktree is still there');
});

test('the clear preview lists no ignored files for a worktree without them', async t => {
  const f = await fixture(t);
  const { path, branch } = f.worktree('S-1');
  f.story('S-1', { branch, path });
  const { body } = await f.preview('S-1');
  assert.deepEqual(body.ignored, { count: 0, paths: [] });
});

test('the clear preview says the branch stays when the worktree is already gone', async t => {
  const f = await fixture(t);
  const { path, branch } = f.worktree('S-1');
  f.story('S-1', { branch, path });
  git(f.main, 'worktree', 'remove', path);
  const { status, body } = await f.preview('S-1');
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.worktree.exists, false);
  assert.equal(body.branch.name, branch);
  assert.equal(body.branch.remove, false);
  assert.ok(typeof body.branch.reason === 'string' && body.branch.reason.length > 0);
  assert.deepEqual(body.folders, []);
});

test('the clear preview refuses a story that is not closed or does not exist', async t => {
  const f = await fixture(t);
  const open = f.worktree('S-1');
  f.story('S-1', { ...open, phase: 'building' });
  assert.equal((await f.preview('S-1')).status, 409);
  assert.equal((await f.preview('NOPE-1')).status, 404);
});

test('a branch named like a folder in its worktree is cleared, in either order of clear all', async t => {
  for (const order of [['A-1', 'B-1'], ['B-1', 'A-1']]) {
    await t.test(order.join(' then '), async t => {
      const f = await fixture(t);
      const plain = f.worktree('A-1');
      f.story('A-1', plain);
      const docs = f.worktree('B-1', { branch: 'docs', push: false });
      mkdirSync(join(docs.path, 'docs'));
      writeFileSync(join(docs.path, 'docs', 'guide.md'), '# guide\n');
      git(docs.path, 'add', '.');
      git(docs.path, 'commit', '-q', '-m', 'Docs folder');
      git(docs.path, 'push', '-q', '-u', 'origin', 'docs');
      f.story('B-1', { branch: 'docs', path: docs.path });
      const { status, results, of } = await f.clear(order);
      assert.equal(status, 200);
      assert.equal(results.length, 2);
      assert.equal(of('A-1').result, 'cleared', JSON.stringify(results));
      assert.equal(of('B-1').result, 'cleared', JSON.stringify(results));
      assert.ok(!existsSync(docs.path) && !hasBranch(f.main, 'docs'));
    });
  }
});

test('a story that throws during a clear is blocked and does not stop the batch or lose another story report', async t => {
  for (const order of [['A-1', 'B-1', 'C-1'], ['B-1', 'A-1', 'C-1']]) {
    await t.test(order.join(' then '), async t => {
      const f = await fixture(t);
      const trees = Object.fromEntries(['A-1', 'B-1', 'C-1'].map(id => [id, f.worktree(id)]));
      for (const [id, tree] of Object.entries(trees)) f.story(id, tree);
      const made = f.files('A-1');
      const real = f.service.store;
      const store = {
        snapshot: () => real.snapshot(),
        record: input => real.record(input),
        history: id => {
          if (id === 'B-1') throw new Error('history unreadable');
          return real.history(id);
        },
      };
      const clearer = createClearer({ store, home: f.home, attachmentRoot: join(f.root, 'db', 'attachments'), folderFor: id => String(id).replace(/[^\w-]/g, '_') });
      const results = await clearer.clear(order);
      const of = id => results.find(result => result.story === id);
      assert.equal(results.length, 3, JSON.stringify(results));
      assert.equal(of('A-1').result, 'cleared', JSON.stringify(results));
      assert.ok(of('A-1').deleted.some(item => String(item).includes('A-1')), JSON.stringify(of('A-1')));
      for (const folder of Object.values(made)) assert.ok(!existsSync(folder), folder + ' is still there');
      assert.equal(of('C-1').result, 'cleared', JSON.stringify(results));
      assert.equal(of('B-1').result, 'blocked', JSON.stringify(results));
      assert.match(of('B-1').reason, /history unreadable/);
      assert.ok(of('B-1').deleted.some(item => same(item, trees['B-1'].path)), 'the partial report of B-1 was lost: ' + JSON.stringify(of('B-1')));
      assert.ok(f.service.store.history('B-1').some(event => event.type === 'cleanup-blocked'), 'cleanup-blocked was not recorded for B-1');
      noPendingFor(f, 'B-1');
    });
  }
});

test('a story whose attachments folder is shared with another story through folderFor is not cleared', async t => {
  const f = await fixture(t);
  const { path, branch } = f.worktree('S-1-dot');
  f.story('S.1', { branch, path });
  f.service.createStory({ story: 'S_1', title: 'Live work', detail: 'Still open.', branch: 'story/live', worktree: slash(join(f.root, 'wt', 'live')), harness: 'Codex', repo: 'acme/app' });
  const shared = join(f.root, 'db', 'attachments', 'S_1');
  mkdirSync(shared, { recursive: true });
  writeFileSync(join(shared, 'keep.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const result = (await f.clear(['S.1'])).of('S.1');
  assert.notEqual(result?.result, 'cleared', JSON.stringify(result));
  assert.ok(existsSync(join(shared, 'keep.png')), 'the live story attachments were deleted');
  assert.ok(existsSync(path), 'the worktree was deleted');
  assert.ok(f.find('S_1'));
});

test('every Jarvis turn log of a story is cleared, even when the log is not named after the session', async t => {
  const f = await fixture(t);
  const { path, branch } = f.worktree('S-1');
  f.story('S-1', { branch, path });
  const launch = join(f.home, 'workers', 'launch-7f3a.log');
  writeFileSync(launch, 'turn output\n');
  f.record('S-1', 'jarvis-turn-started', { session: 'S-1-thread', pid: 4545, log: launch });
  f.record('S-1', 'jarvis-turn-ended', { outcome: 'ended', code: 0, detail: 'Jarvis ended its turn.\nSee ' + launch + '.' });
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
  assert.ok(!existsSync(launch), 'a Jarvis turn log named after its launch is still there');
});

test('the turn log of a Jarvis launch that never reported a session is cleared', async t => {
  const f = await fixture(t);
  const { path, branch } = f.worktree('S-1');
  f.story('S-1', { branch, path });
  const spawnProcess = () => {
    const child = new EventEmitter();
    child.pid = 4646;
    child.stdin = { on: () => child.stdin, end: () => {} };
    setImmediate(() => child.emit('spawn'));
    return child;
  };
  const failure = await startWorker({ harness: 'Codex', worktree: path, prompt: 'wake', phase: 'coordinator' },
    { spawnProcess, env: { AI_SDLC_HOME: f.home }, stopProcess: async () => {}, settings: { permissions: 'unrestricted', tools: [] }, settleMs: 0, waitMs: 0 }).then(() => null, error => error);
  assert.ok(failure, 'the launch did not fail');
  const launch = /See (.+)\.$/.exec(failure.message)?.[1];
  assert.ok(launch && existsSync(launch), failure.message);
  f.record('S-1', 'jarvis-woken', { handled: 0 });
  f.record('S-1', 'jarvis-turn-ended', { outcome: 'failed', detail: 'Jarvis could not start.\n' + failure.message });
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
  assert.ok(!existsSync(launch), 'the log of a launch that never reported a session is still there');
});

test('a story whose cleanup events cannot be recorded is reported blocked and the batch goes on', async t => {
  const f = await fixture(t);
  const trees = Object.fromEntries(['A-1', 'B-1'].map(id => [id, f.worktree(id)]));
  for (const [id, tree] of Object.entries(trees)) f.story(id, tree);
  const real = f.service.store;
  const store = {
    snapshot: () => real.snapshot(),
    history: id => real.history(id),
    record: input => {
      if (input.story === 'B-1') throw new Error('store unavailable');
      return real.record(input);
    },
  };
  const clearer = clearerOver(f, store);
  const results = await clearer.clear(['B-1', 'A-1']);
  const of = id => results.find(result => result.story === id);
  assert.equal(of('B-1')?.result, 'blocked', JSON.stringify(results));
  assert.match(of('B-1').reason, /store unavailable/);
  assert.ok(existsSync(trees['B-1'].path), 'B-1 worktree was deleted');
  assert.equal(of('A-1')?.result, 'cleared', JSON.stringify(results));
});

const clearerOver = (f, store) => createClearer({ store, home: f.home, attachmentRoot: join(f.root, 'db', 'attachments'), folderFor: id => String(id).replace(/[^\w-]/g, '_') });

test('a story with no retro or no repository, and lesson entries missing a worktree or a branch, previews and clears', async t => {
  const f = await fixture(t);
  const bare = f.worktree('A-1');
  f.story('A-1', bare);
  const gone = f.worktree('B-1');
  f.story('B-1', gone);
  git(f.main, 'worktree', 'remove', gone.path);
  const real = f.service.store;
  const shape = story => {
    if (story.id === 'A-1') return { ...story, retro: undefined };
    const { repo, ...rest } = story;
    const lessonPrs = [{ branch: 'lesson/no-worktree' }, { worktree: slash(join(f.root, 'wt', 'no-branch')) }, { worktree: gone.path, branch: 'lesson/b' }];
    return { ...rest, retro: { ...story.retro, lessonPrs } };
  };
  const clearer = clearerOver(f, { snapshot: () => real.snapshot().map(shape), record: input => real.record(input), history: id => real.history(id) });
  const preview = await clearer.preview('B-1');
  assert.deepEqual(preview.lessons, []);
  assert.deepEqual(preview.lessonBranches, [{ name: 'lesson/b', remove: false, reason: 'The worktree is gone.' }]);
  const results = await clearer.clear(['B-1', 'A-1']);
  assert.deepEqual(results.map(result => result.result), ['cleared', 'cleared'], JSON.stringify(results));
  const why = ' in its repository: the worktree is gone, so the repository cannot be found; delete the branch by hand.';
  assert.deepEqual(results[0].left, ['branch ' + gone.branch + why, 'branch lesson/b' + why]);
  assert.deepEqual(results[1].left, []);
});

test('another story with the same branch name in another repository does not block the clear', async t => {
  const f = await fixture(t);
  const own = f.worktree('S-1');
  f.story('S-1', own);
  live(f, { branch: own.branch, repo: 'acme/other' });
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
});

function danglingTag(f, name) {
  git(f.main, 'tag', name, git(f.main, 'commit-tree', 'HEAD^{tree}', '-m', 'Only a tag holds this'));
}

function lessonStory(f, id, { path, branch, status }) {
  const { service, record } = f;
  service.createStory({ story: id, title: 'Ship ' + id, detail: 'Brief for ' + id, branch, worktree: path, harness: 'Codex', repo: 'acme/app' });
  record(id, 'handoff', { detail: 'Context pack ready.' });
  record(id, 'plan', { comparison: false, detail: 'Plan for ' + id });
  record(id, 'approve');
  record(id, 'handoff', { detail: 'Tests ready.' });
  for (const detail of ['Red observed.', 'Green.', 'Gates passed.', 'No surviving mutants.']) record(id, 'handoff', { detail, command: 'node --test' });
  record(id, 'handoff', { detail: 'Review complete.' });
  const pr = 'https://github.com/acme/app/pull/' + id.length;
  record(id, 'pr-opened', { url: pr });
  record(id, 'pr-ready', { detail: 'Checks passed.' });
  record(id, 'retro-start', { detail: 'Review lessons.' });
  record(id, 'pr-observed', { url: pr, observation: mergedRead(NO_COMMIT) });
  record(id, 'merged', { detail: 'GitHub reports the PR merged.' });
  git(f.main, 'push', '-q', 'origin', '--delete', branch);
  git(path, 'fetch', '-q', 'origin');
  git(path, 'reset', '-q', '--hard', 'origin/main');
  writeFileSync(join(path, 'lesson.md'), 'lesson\n');
  git(path, 'add', '.');
  git(path, 'commit', '-q', '-m', 'Lessons for ' + id);
  git(path, 'push', '-q', '-u', 'origin', branch);
  const head = git(path, 'rev-parse', 'HEAD');
  const lesson = 'https://github.com/acme/app/pull/90';
  record(id, 'lesson-pr', { url: lesson, by: 'jarvis' });
  record(id, 'handoff', { detail: 'Lessons are in ' + lesson + '.' });
  assert.equal(f.find(id).phase, 'lessons');
  record(id, 'pr-observed', { url: lesson, observation: { head, status, failedCount: 0, failures: [] } });
  record(id, 'handoff', { detail: 'The lesson PR is done.' });
  assert.equal(f.find(id).phase, 'closed');
  git(f.main, 'push', '-q', 'origin', '--delete', branch);
  git(f.main, 'fetch', '-q', '--prune', 'origin');
  return head;
}

test('a story branch reused for a merged lesson PR clears once the host has deleted it', async t => {
  const f = await fixture(t);
  const { path, branch } = f.worktree('S-1');
  lessonStory(f, 'S-1', { path, branch, status: 'merged' });
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
  assert.ok(!existsSync(path));
  assert.ok(!hasBranch(f.main, branch));
});

test('a story branch whose lesson PR was closed unmerged still blocks the clear, keeping the lesson commits', async t => {
  const f = await fixture(t);
  const { path, branch } = f.worktree('S-1');
  lessonStory(f, 'S-1', { path, branch, status: 'closed' });
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'blocked', JSON.stringify(result));
  assert.ok(existsSync(path));
  assert.ok(hasBranch(f.main, branch));
});

function lessonTree(f, name, branch, { repo = f.main, push = true } = {}) {
  const path = slash(join(f.root, 'wt', name));
  git(repo, 'worktree', 'add', '-q', '-b', branch, path, 'main');
  const head = commit(path, name + '.md');
  if (push) git(path, 'push', '-q', '-u', 'origin', branch);
  return { path, branch, head, repo };
}

function commit(path, file) {
  writeFileSync(join(path, file), file + '\n');
  git(path, 'add', '.');
  git(path, 'commit', '-q', '-m', 'Add ' + file);
  return git(path, 'rev-parse', 'HEAD');
}

function hostDeletes({ repo, branch }) {
  git(repo, 'push', '-q', 'origin', '--delete', branch);
  git(repo, 'fetch', '-q', '--prune', 'origin');
}

function secondRepo(f) {
  const origin = join(f.root, 'skills-origin.git');
  const main = slash(join(f.root, 'skills'));
  git(f.root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(f.root, 'init', '-q', '-b', 'main', main);
  git(main, 'config', 'user.name', 'Factory Test');
  git(main, 'config', 'user.email', 'factory-test@example.invalid');
  git(main, 'config', 'core.autocrlf', 'false');
  commit(main, 'SKILL.md');
  git(main, 'remote', 'add', 'origin', origin);
  git(main, 'push', '-q', '-u', 'origin', 'main');
  return main;
}

function retroStory(f, id, { path, branch, lessons, close = true, repo = 'acme/app' }) {
  const { service, record } = f;
  service.createStory({ story: id, title: 'Ship ' + id, detail: 'Brief for ' + id, branch, worktree: path, harness: 'Codex', repo });
  record(id, 'handoff', { detail: 'Context pack ready.' });
  record(id, 'plan', { comparison: false, detail: 'Plan for ' + id });
  record(id, 'approve');
  record(id, 'handoff', { detail: 'Tests ready.' });
  for (const detail of ['Red observed.', 'Green.', 'Gates passed.', 'No surviving mutants.']) record(id, 'handoff', { detail, command: 'node --test' });
  record(id, 'handoff', { detail: 'Review complete.' });
  record(id, 'pr-opened', { url: 'https://github.com/' + repo + '/pull/' + id.length });
  record(id, 'pr-ready', { detail: 'Checks passed.' });
  record(id, 'retro-start', { detail: 'Review lessons.' });
  record(id, 'pr-observed', { url: 'https://github.com/' + repo + '/pull/' + id.length, observation: mergedRead(NO_COMMIT) });
  record(id, 'merged', { detail: 'GitHub reports the PR merged.' });
  const entries = lessons.map((lesson, index) => ({ status: 'merged', ...lesson, url: 'https://github.com/acme/skills/pull/' + (90 + index) }));
  for (const { url, path: worktree, branch: name } of entries) record(id, 'lesson-pr', { url, worktree, branch: name, by: 'jarvis' });
  record(id, 'handoff', { detail: 'Lessons are in their PRs.' });
  if (!close) return;
  for (const { url, head, status } of entries) record(id, 'pr-observed', { url, observation: { head: head ?? '0'.repeat(40), status, failedCount: 0, failures: [] } });
  record(id, 'handoff', { detail: 'The lesson PRs are done.' });
  assert.equal(f.find(id).phase, 'closed');
}

async function lessonFixture(t) {
  const f = await fixture(t);
  return { f, own: f.worktree('S-1') };
}

const flat = text => slash(String(text)).toLowerCase();
const names = (text, path) => flat(text).includes(flat(path)) || flat(text).includes(real(path));

function assertRemoved({ path, branch, repo }) {
  assert.ok(!existsSync(path), path + ' is still there');
  assert.ok(!listed(repo, path), 'git still lists ' + path);
  assert.ok(!hasBranch(repo, branch), 'branch ' + branch + ' is still there');
}

function assertNothingRemoved(f, own, ...lessons) {
  assertKept(f, 'S-1', { path: own.path, branch: own.branch });
  for (const lesson of lessons) {
    assert.ok(existsSync(lesson.path), lesson.path + ' was deleted');
    assert.ok(hasBranch(lesson.repo, lesson.branch), 'branch ' + lesson.branch + ' was deleted');
  }
}

test('#128: a merged lesson PR in its own worktree and branch is removed with the story', async t => {
  const { f, own } = await lessonFixture(t);
  const lesson = lessonTree(f, 'S-1-lessons', 'retro/s-1-lessons');
  retroStory(f, 'S-1', { ...own, lessons: [lesson] });
  hostDeletes(lesson);
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
  assertRemoved(lesson);
  assertRemoved({ ...own, repo: f.main });
  assert.ok(result.deleted.some(item => names(item, lesson.path)), JSON.stringify(result.deleted));
  assert.ok(result.deleted.includes('branch ' + lesson.branch), JSON.stringify(result.deleted));
});

test('a lesson PR worktree of another repository is removed and its branch deleted there', async t => {
  const { f, own } = await lessonFixture(t);
  const lesson = lessonTree(f, 'S-1-skills', 'lesson/s-1-skill', { repo: secondRepo(f) });
  retroStory(f, 'S-1', { ...own, lessons: [lesson] });
  hostDeletes(lesson);
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
  assertRemoved(lesson);
  assert.ok(existsSync(lesson.repo), 'the other repository was deleted');
});

test('an unsafe lesson worktree blocks the whole clear and nothing is removed', async t => {
  const spoil = {
    untracked: lesson => writeFileSync(join(lesson.path, 'scratch.txt'), 'scratch\n'),
    uncommitted: lesson => writeFileSync(join(lesson.path, 'S-1-unsafe.md'), 'changed\n'),
    unpushed: lesson => commit(lesson.path, 'later.md'),
    'closed unmerged and deleted on the host': lesson => hostDeletes(lesson),
  };
  for (const [kind, damage] of Object.entries(spoil)) {
    await t.test(kind, async t => {
      const { f, own } = await lessonFixture(t);
      const safe = lessonTree(f, 'S-1-safe', 'lesson/safe');
      const unsafe = lessonTree(f, 'S-1-unsafe', 'lesson/unsafe');
      const made = f.files('S-1');
      retroStory(f, 'S-1', { ...own, lessons: [safe, { ...unsafe, status: kind.startsWith('closed') ? 'closed' : 'merged' }] });
      damage(unsafe);
      const result = (await f.clear(['S-1'])).of('S-1');
      assert.equal(result.result, 'blocked', JSON.stringify(result));
      assert.equal(result.reason, kind === 'untracked' || kind === 'uncommitted'
        ? 'Uncommitted or untracked files in the lesson worktree ' + unsafe.path + '.'
        : '1 commits in the lesson worktree ' + unsafe.path + ' are on no remote branch and in no merged PR; push them or delete the branch by hand.');
      assert.equal(f.find('S-1').cleanup?.blocked, result.reason);
      assert.deepEqual(result.deleted, []);
      assertNothingRemoved(f, own, safe, unsafe);
      for (const folder of Object.values(made)) assert.ok(existsSync(folder), folder + ' was deleted');
    });
  }
});

const notOurs = {
  'the folder is gone': (f, lesson) => { git(lesson.repo, 'worktree', 'remove', lesson.path); return { gone: true }; },
  'the folder is not a git worktree': (f, lesson) => {
    git(lesson.repo, 'worktree', 'remove', lesson.path);
    mkdirSync(lesson.path, { recursive: true });
    writeFileSync(join(lesson.path, 'left.txt'), 'left\n');
  },
  'the worktree is on another branch': (f, lesson) => { git(lesson.path, 'switch', '-q', '-c', 'story/elsewhere'); },
  'the worktree is on a detached HEAD': (f, lesson) => { git(lesson.path, 'switch', '-q', '--detach'); },
  'the worktree is another story worktree': (f, lesson) => live(f, { worktree: process.platform === 'win32' ? lesson.path.toUpperCase() : lesson.path + '/' }),
  'the branch name is another story branch in any repository': (f, lesson) => live(f, { branch: lesson.branch, repo: 'acme/other' }),
  'the worktree is another story lesson worktree': (f, lesson) => liveWithLesson(f, { path: lesson.path, branch: 'lesson/s-2' }),
  'the branch is another story lesson branch': (f, lesson) => liveWithLesson(f, { path: slash(join(f.root, 'wt', 'S-2-lesson')), branch: lesson.branch }),
};

function live(f, { worktree = slash(join(f.root, 'wt', 'S-2')), branch = 'story/s-2', repo = 'acme/app' }) {
  f.service.createStory({ story: 'S-2', title: 'Live work', detail: 'Still open.', harness: 'Codex', repo, worktree, branch });
}

function liveWithLesson(f, lesson) {
  retroStory(f, 'S-2', { path: slash(join(f.root, 'wt', 'S-2')), branch: 'story/s-2', lessons: [lesson], close: false });
}

const claimedByS2 = 'Story S-2 uses the same worktree or branch.';
const leftReason = {
  'the folder is gone': 'The worktree is gone.',
  'the folder is not a git worktree': 'The folder is not a git worktree.',
  'the worktree is on another branch': 'The worktree is on branch story/elsewhere.',
  'the worktree is on a detached HEAD': 'The worktree is on a detached HEAD.',
  'the worktree is another story worktree': claimedByS2,
  'the branch name is another story branch in any repository': claimedByS2,
  'the worktree is another story lesson worktree': claimedByS2,
  'the branch is another story lesson branch': claimedByS2,
};

test('a lesson entry that cannot be confirmed as this story own is left and named, and the rest clears', async t => {
  for (const [kind, arrange] of Object.entries(notOurs)) {
    await t.test(kind, async t => {
      const { f, own } = await lessonFixture(t);
      const lesson = lessonTree(f, 'S-1-lessons', 'retro/s-1-lessons');
      const ours = lessonTree(f, 'S-1-second', 'lesson/second');
      retroStory(f, 'S-1', { ...own, lessons: [lesson, ours] });
      const { gone } = arrange(f, lesson) ?? {};
      const recorded = [];
      const record = f.service.store.record;
      f.service.store.record = input => { recorded.push(input); return record(input); };
      const result = (await f.clear(['S-1'])).of('S-1');
      assert.equal(result.result, 'cleared', JSON.stringify(result));
      assertRemoved({ ...own, repo: f.main });
      assertRemoved(ours);
      assert.equal(existsSync(lesson.path), !gone, 'the lesson folder was changed');
      assert.ok(hasBranch(f.main, lesson.branch), 'the lesson branch was deleted');
      const line = 'lesson worktree ' + lesson.path + ' (branch ' + lesson.branch + '): ' + leftReason[kind];
      assert.deepEqual(result.left, [line]);
      assert.equal(result.gone.includes(lesson.path), Boolean(gone), JSON.stringify(result.gone));
      const completed = recorded.find(event => event.type === 'complete-cleanup');
      assert.ok(completed?.detail.includes('Left: ') && completed.detail.includes(line), completed?.detail);
      if (kind.includes('another story')) assert.ok(f.find('S-2'), 'the other story left the database');
    });
  }
});

test('a lesson entry on a main checkout is left and named', async t => {
  const { f, own } = await lessonFixture(t);
  const repo = secondRepo(f);
  git(repo, 'switch', '-q', '-c', 'lesson/in-main');
  retroStory(f, 'S-1', { ...own, lessons: [{ path: repo, branch: 'lesson/in-main', head: git(repo, 'rev-parse', 'HEAD') }] });
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
  assert.ok(existsSync(join(repo, 'SKILL.md')) && hasBranch(repo, 'lesson/in-main'));
  assert.deepEqual(result.left, ['lesson worktree ' + repo + ' (branch lesson/in-main): It is the main checkout of its repository.']);
  assert.ok(!result.gone.includes(repo), JSON.stringify(result.gone));
});

test('a lesson entry on the story worktree and branch is removed once', async t => {
  const { f, own } = await lessonFixture(t);
  retroStory(f, 'S-1', { ...own, lessons: [own, own] });
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
  assert.equal(result.deleted.filter(item => item === own.path).length, 1);
  assert.equal(result.deleted.filter(item => item === 'branch ' + own.branch).length, 1);
  assert.deepEqual(result.left, []);
});

function secondBranchOnStory(own) {
  git(own.path, 'switch', '-q', '-c', 'lesson/on-story');
  const head = commit(own.path, 'on-story.md');
  git(own.path, 'push', '-q', '-u', 'origin', 'lesson/on-story');
  git(own.path, 'switch', '-q', own.branch);
  return { path: own.path, branch: 'lesson/on-story', head };
}

test('a lesson branch recorded on the story worktree is deleted with the story', async t => {
  const { f, own } = await lessonFixture(t);
  const other = secondBranchOnStory(own);
  retroStory(f, 'S-1', { ...own, lessons: [other] });
  hostDeletes({ repo: f.main, branch: other.branch });
  live(f, {});
  danglingTag(f, own.branch);
  danglingTag(f, other.branch);
  const { body } = await f.preview('S-1');
  assert.deepEqual(body.lessonBranches, [{ name: other.branch, remove: true }]);
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
  assert.ok(!hasBranch(f.main, other.branch), 'the lesson branch is still there');
  assert.ok(!hasBranch(f.main, own.branch));
});

test('unpushed commits on a lesson branch recorded on the story worktree block the clear', async t => {
  const { f, own } = await lessonFixture(t);
  const other = secondBranchOnStory(own);
  git(own.path, 'switch', '-q', other.branch);
  commit(own.path, 'unpushed.md');
  git(own.path, 'switch', '-q', own.branch);
  git(own.path, 'branch', 'lesson/also', other.branch);
  retroStory(f, 'S-1', { ...own, lessons: [other, { ...other, branch: 'lesson/also' }] });
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'blocked', JSON.stringify(result));
  assert.equal(result.reason, 'Lesson branches ' + other.branch + ', lesson/also of ' + own.path + ' have commits on no remote branch and in no merged PR; push them or delete the branches by hand.');
  assertNothingRemoved(f, own, { ...other, repo: f.main });
});

function twoBranchLesson(f) {
  const first = lessonTree(f, 'S-1-shared', 'lesson/first');
  git(first.path, 'switch', '-q', '-c', 'lesson/next');
  const head = commit(first.path, 'next.md');
  git(first.path, 'push', '-q', '-u', 'origin', 'lesson/next');
  return [first, { ...first, branch: 'lesson/next', head }];
}

test('a lesson branch on the story worktree that another story uses is left and named', async t => {
  const { f, own } = await lessonFixture(t);
  const other = secondBranchOnStory(own);
  retroStory(f, 'S-1', { ...own, lessons: [other] });
  f.service.createStory({ story: 'A-0', title: 'Unrelated work', detail: 'Still open.', harness: 'Codex', repo: 'acme/app', branch: 'story/a-0', worktree: slash(join(f.root, 'wt', 'A-0')) });
  live(f, { branch: other.branch });
  const { body } = await f.preview('S-1');
  assert.deepEqual(body.lessonBranches, [{ name: other.branch, remove: false, reason: claimedByS2 }]);
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
  assert.ok(hasBranch(f.main, other.branch), 'the lesson branch was deleted');
  assert.deepEqual(result.left, ['branch ' + other.branch + ' of ' + own.path + ': ' + claimedByS2]);
});

test('two lesson entries sharing a worktree remove it and both branches', async t => {
  const { f, own } = await lessonFixture(t);
  const [first, next] = twoBranchLesson(f);
  retroStory(f, 'S-1', { ...own, lessons: [first, next] });
  hostDeletes(first);
  hostDeletes(next);
  danglingTag(f, first.branch);
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
  assertRemoved(first);
  assertRemoved(next);
});

test('a lesson branch recorded on the story worktree and checked out in a lesson worktree is removed with both', async t => {
  const { f, own } = await lessonFixture(t);
  const lesson = lessonTree(f, 'S-1-lessons', 'lesson/in-both');
  const first = lessonTree(f, 'S-1-first', 'lesson/listed-first');
  retroStory(f, 'S-1', { ...own, lessons: [first, { ...lesson, path: own.path }, lesson] });
  const { body } = await f.preview('S-1');
  assert.deepEqual(body.lessonBranches, [{ name: lesson.branch, remove: true }]);
  assert.deepEqual(body.lessons.map(item => item.remove), [true, true], JSON.stringify(body.lessons));
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
  assert.deepEqual(result.left, []);
  assertRemoved(first);
  assertRemoved(lesson);
  assertRemoved({ ...own, repo: f.main });
});

test('a lesson worktree entry that also names the story branch is removed with both branches', async t => {
  const { f, own } = await lessonFixture(t);
  const lesson = lessonTree(f, 'S-1-lessons', 'lesson/beside-story');
  retroStory(f, 'S-1', { ...own, lessons: [{ ...own, path: lesson.path }, lesson] });
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
  assertRemoved(lesson);
  assertRemoved({ ...own, repo: f.main });
});

test('unpushed commits on a shared lesson worktree branch that is not checked out block the clear', async t => {
  const { f, own } = await lessonFixture(t);
  const [first, next] = twoBranchLesson(f);
  git(first.path, 'switch', '-q', first.branch);
  commit(first.path, 'unpushed.md');
  git(first.path, 'switch', '-q', next.branch);
  retroStory(f, 'S-1', { ...own, lessons: [first, next] });
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'blocked', JSON.stringify(result));
  assert.ok(names(result.reason, first.path), result.reason);
  assertNothingRemoved(f, own, first, next);
});

test('another story lesson entry naming this story worktree or branch blocks the clear', async t => {
  for (const shared of ['worktree', 'branch']) {
    await t.test(shared, async t => {
      const { f, own } = await lessonFixture(t);
      const made = f.files('S-1');
      f.story('S-1', own);
      liveWithLesson(f, shared === 'worktree'
        ? { path: own.path, branch: 'lesson/s-2' }
        : { path: slash(join(f.root, 'wt', 'S-2-lesson')), branch: own.branch });
      const result = (await f.clear(['S-1'])).of('S-1');
      assert.equal(result.result, 'blocked', JSON.stringify(result));
      assert.match(result.reason, /S-2/);
      assertKept(f, 'S-1', { path: own.path, branch: own.branch, made });
    });
  }
});

test('a git failure while removing blocks with the path or branch and what was already deleted', async t => {
  for (const kind of ['story worktree', 'lesson worktree', 'lesson branch']) {
    await t.test(kind, async t => {
      const { f, own } = await lessonFixture(t);
      const lesson = lessonTree(f, 'S-1-lessons', 'lesson/first');
      const held = lessonTree(f, 'S-1-held', 'lesson/held');
      retroStory(f, 'S-1', { ...own, lessons: kind === 'lesson branch' ? [lesson, { ...held, path: lesson.path }] : [lesson] });
      if (kind !== 'lesson branch') git(f.main, 'worktree', 'lock', kind === 'story worktree' ? own.path : lesson.path);
      else {
        git(f.main, 'worktree', 'remove', held.path);
        writeFileSync(resolve(f.main, git(f.main, 'rev-parse', '--git-path', 'refs/heads/' + held.branch + '.lock')), '');
      }
      const result = (await f.clear(['S-1'])).of('S-1');
      assert.equal(result.result, 'blocked', JSON.stringify(result));
      const storyGone = [own.path, 'branch ' + own.branch];
      const starts = start => assert.ok(result.reason.startsWith(start), result.reason);
      if (kind === 'story worktree') {
        starts('Could not remove the worktree ' + own.path + ': ');
        assert.deepEqual(result.deleted, []);
      } else if (kind === 'lesson worktree') {
        starts('Could not remove the worktree ' + lesson.path + ': ');
        assert.deepEqual(result.deleted, storyGone);
      } else {
        starts('Removed the worktree ' + lesson.path + ', but could not delete branch ' + held.branch + ' in ');
        const [, repo] = / in (.+?); delete it by hand: /.exec(result.reason) ?? [];
        assert.ok(repo && same(repo, f.main), result.reason);
        assert.deepEqual(result.deleted, [...storyGone, lesson.path, 'branch ' + lesson.branch]);
      }
    });
  }
});

async function clearKeeping(f, held) {
  const recorded = [];
  const record = f.service.store.record;
  f.service.store.record = input => { recorded.push(input); return record(input); };
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
  assert.ok(existsSync(held.path) && listed(f.main, held.path), 'the unrecorded worktree was removed');
  assert.ok(hasBranch(f.main, held.branch), 'the checked-out branch was deleted');
  assert.equal(git(held.path, 'branch', '--show-current'), held.branch);
  assert.equal(result.left.length, 1, JSON.stringify(result.left));
  const [, name, repo, at] = /^branch (.+?) of (.+?): checked out in (.+).$/.exec(result.left[0]) ?? [];
  assert.equal(name, held.branch, result.left[0]);
  assert.ok(same(repo, f.main) && same(at, held.path), result.left[0]);
  const completed = recorded.find(event => event.type === 'complete-cleanup');
  assert.ok(completed?.detail.endsWith(' Left: ' + result.left[0]), completed?.detail);
  assert.ok(!result.deleted.includes('branch ' + held.branch), JSON.stringify(result.deleted));
  assert.equal(f.find('S-1'), undefined);
}

test('a lesson branch on the story worktree checked out in an unrecorded worktree is kept and the rest clears', async t => {
  const { f, own } = await lessonFixture(t);
  const held = lessonTree(f, 'S-1-elsewhere', 'lesson/elsewhere');
  const lesson = lessonTree(f, 'S-1-lessons', 'lesson/recorded');
  const made = f.files('S-1');
  retroStory(f, 'S-1', { ...own, lessons: [{ ...held, path: own.path }, lesson] });
  await clearKeeping(f, held);
  assertRemoved({ ...own, repo: f.main });
  assertRemoved(lesson);
  for (const folder of Object.values(made)) assert.ok(!existsSync(folder), folder + ' is still there');
});

test('a lesson worktree branch checked out in an unrecorded worktree is kept and the rest of its group is removed', async t => {
  const { f, own } = await lessonFixture(t);
  const lesson = lessonTree(f, 'S-1-lessons', 'lesson/y');
  const held = lessonTree(f, 'S-1-z', 'lesson/z');
  const made = f.files('S-1');
  retroStory(f, 'S-1', { ...own, lessons: [{ ...held, path: lesson.path }, lesson] });
  await clearKeeping(f, held);
  assertRemoved({ ...own, repo: f.main });
  assertRemoved(lesson);
  for (const folder of Object.values(made)) assert.ok(!existsSync(folder), folder + ' is still there');
});

test('the clear preview says a lesson branch checked out in an unrecorded worktree stays', async t => {
  const { f, own } = await lessonFixture(t);
  const held = lessonTree(f, 'S-1-elsewhere', 'lesson/elsewhere');
  const lesson = lessonTree(f, 'S-1-lessons', 'lesson/recorded');
  retroStory(f, 'S-1', { ...own, lessons: [{ ...held, path: own.path }, lesson] });
  const { status, body } = await f.preview('S-1');
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(body.lessonBranches.map(({ reason, ...rest }) => rest), [{ name: held.branch, remove: false }], JSON.stringify(body.lessonBranches));
  const [, at] = /^Checked out in (.+).$/.exec(body.lessonBranches[0].reason) ?? [];
  assert.ok(at && same(at, held.path), JSON.stringify(body.lessonBranches));
  assert.deepEqual(body.lessons.map(item => item.remove), [true], JSON.stringify(body.lessons));
  await clearKeeping(f, held);
  assertRemoved(lesson);
});

test('the clear preview lists each lesson worktree beyond the story own with its branches and ignored files', async t => {
  const { f, own } = await lessonFixture(t);
  const [first, next] = twoBranchLesson(f);
  const gone = lessonTree(f, 'S-1-gone', 'lesson/gone');
  writeFileSync(join(first.path, '.gitignore'), '.env\n');
  git(first.path, 'add', '.gitignore');
  git(first.path, 'commit', '-q', '-m', 'Ignore local files');
  git(first.path, 'push', '-q', 'origin', next.branch);
  writeFileSync(join(first.path, '.env'), 'TOKEN=local\n');
  retroStory(f, 'S-1', { ...own, lessons: [own, first, next, next, gone, { ...gone, branch: 'lesson/gone-2' }] });
  git(f.main, 'worktree', 'remove', gone.path);
  const { status, body } = await f.preview('S-1');
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.lessons?.length, 2, JSON.stringify(body.lessons));
  const of = path => body.lessons.find(item => same(item.path, path));
  const kept = of(first.path);
  assert.equal(kept.exists, true);
  assert.equal(kept.remove, true);
  assert.deepEqual([...kept.branches].sort((a, b) => String(a.name).localeCompare(String(b.name))), [{ name: first.branch, remove: true }, { name: next.branch, remove: true }]);
  assert.deepEqual(kept.ignored, { count: 1, paths: ['.env'] });
  assert.deepEqual(of(gone.path), { path: gone.path, exists: false, ignored: { count: 0, paths: [] }, branches: [gone.branch, 'lesson/gone-2'].map(name => ({ name, remove: false, reason: 'The worktree is gone.' })), remove: false, reason: 'The worktree is gone.' });
  assert.deepEqual(body.lessonBranches, []);
  assert.ok(existsSync(first.path), 'the preview removed a worktree');
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
  assert.deepEqual(result.left, ['lesson worktree ' + gone.path + ' (branch ' + gone.branch + ', lesson/gone-2): The worktree is gone.']);
  assert.ok(result.gone.includes(gone.path), JSON.stringify(result.gone));
});

test('the clear preview says a lesson worktree another story uses stays', async t => {
  const { f, own } = await lessonFixture(t);
  const lesson = lessonTree(f, 'S-1-lessons', 'retro/s-1-lessons');
  retroStory(f, 'S-1', { ...own, lessons: [lesson] });
  liveWithLesson(f, { path: lesson.path, branch: 'lesson/s-2' });
  const { status, body } = await f.preview('S-1');
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(body.lessons.map(({ remove, reason }) => ({ remove, reason })), [{ remove: false, reason: claimedByS2 }]);
});

const stays = (name, reason) => ({ name, remove: false, reason });
const goes = name => ({ name, remove: true });
const byName = branches => [...branches].sort((a, b) => String(a.name).localeCompare(String(b.name)));

function assertCheckedOutIn(branch, name, path) {
  const { reason, ...rest } = branch;
  assert.deepEqual(rest, { name, remove: false }, JSON.stringify(branch));
  const [, at] = /^Checked out in (.+)\.$/.exec(reason) ?? [];
  assert.ok(at && same(at, path), JSON.stringify(branch));
}

async function previewOf(f, id) {
  const { status, body } = await f.preview(id);
  assert.equal(status, 200, JSON.stringify(body));
  return body;
}

test('the clear preview gives each branch of a left lesson worktree the lesson reason and lists none of its ignored files', async t => {
  const { f, own } = await lessonFixture(t);
  const lesson = lessonTree(f, 'S-1-lessons', 'retro/s-1-lessons');
  writeFileSync(join(lesson.path, '.gitignore'), '.env\n');
  git(lesson.path, 'add', '.gitignore');
  git(lesson.path, 'commit', '-q', '-m', 'Ignore local files');
  git(lesson.path, 'push', '-q', 'origin', lesson.branch);
  writeFileSync(join(lesson.path, '.env'), 'TOKEN=local\n');
  retroStory(f, 'S-1', { ...own, lessons: [lesson] });
  liveWithLesson(f, { path: lesson.path, branch: 'lesson/s-2' });
  const body = await previewOf(f, 'S-1');
  assert.deepEqual(body.lessons, [{ path: lesson.path, exists: true, ignored: { count: 0, paths: [] },
    branches: [stays(lesson.branch, claimedByS2)], remove: false, reason: claimedByS2 }]);
});

test('the clear preview omits a lesson worktree branch whose local ref no longer exists', async t => {
  const { f, own } = await lessonFixture(t);
  const lesson = lessonTree(f, 'S-1-lessons', 'lesson/real');
  retroStory(f, 'S-1', { ...own, lessons: [lesson, { ...lesson, branch: 'lesson/ghost' }] });
  const body = await previewOf(f, 'S-1');
  assert.deepEqual(body.lessons.map(({ remove, branches }) => ({ remove, branches })), [{ remove: true, branches: [goes(lesson.branch)] }]);
});

test('the clear preview says a lesson worktree branch checked out in an unrecorded worktree stays', async t => {
  const { f, own } = await lessonFixture(t);
  const lesson = lessonTree(f, 'S-1-lessons', 'lesson/y');
  const held = lessonTree(f, 'S-1-z', 'lesson/z');
  retroStory(f, 'S-1', { ...own, lessons: [{ ...held, path: lesson.path }, lesson] });
  const body = await previewOf(f, 'S-1');
  assert.deepEqual(body.lessons.map(item => item.remove), [true], JSON.stringify(body.lessons));
  const [gone, kept] = byName(body.lessons[0].branches);
  assert.equal(body.lessons[0].branches.length, 2);
  assert.deepEqual(gone, goes(lesson.branch));
  assertCheckedOutIn(kept, held.branch, held.path);
});

test('the clear preview removes a lesson worktree branch held only by the story worktree Clear removes', async t => {
  const { f, own } = await lessonFixture(t);
  const lesson = lessonTree(f, 'S-1-lessons', 'lesson/beside-story');
  retroStory(f, 'S-1', { ...own, lessons: [{ ...own, path: lesson.path }, lesson] });
  const body = await previewOf(f, 'S-1');
  assert.deepEqual(byName(body.lessons[0].branches), byName([goes(own.branch), goes(lesson.branch)]));
});

test('the clear preview omits a lesson branch recorded on the story worktree whose local ref no longer exists', async t => {
  const { f, own } = await lessonFixture(t);
  retroStory(f, 'S-1', { ...own, lessons: [{ path: own.path, branch: 'lesson/never' }] });
  const body = await previewOf(f, 'S-1');
  assert.deepEqual(body.lessonBranches, []);
});

function secondHolder(f, own) {
  const path = slash(join(f.root, 'wt', 'S-1-again'));
  git(f.main, 'worktree', 'add', '-q', '-f', path, own.branch);
  return { path, branch: own.branch };
}

test('the clear preview says a story branch also checked out in an unrecorded worktree stays', async t => {
  const { f, own } = await lessonFixture(t);
  retroStory(f, 'S-1', { ...own, lessons: [], close: false });
  assert.equal(f.find('S-1').phase, 'closed');
  const held = secondHolder(f, own);
  const body = await previewOf(f, 'S-1');
  assertCheckedOutIn(body.branch, own.branch, held.path);
});

test('a story branch also checked out in an unrecorded worktree is kept and named by the clear', async t => {
  const { f, own } = await lessonFixture(t);
  retroStory(f, 'S-1', { ...own, lessons: [], close: false });
  assert.equal(f.find('S-1').phase, 'closed');
  const held = secondHolder(f, own);
  await clearKeeping(f, held);
  assert.ok(!existsSync(own.path), 'the story worktree is still there');
});

test('another repository story lesson entry on its own default branch of the same name does not block the clear', async t => {
  const f = await fixture(t);
  const own = f.worktree('S-1');
  f.story('S-1', own);
  retroStory(f, 'S-2', { path: slash(join(f.root, 'wt', 'S-2')), branch: own.branch, repo: 'acme/other', lessons: [{}], close: false });
  const [entry] = f.find('S-2').retro.lessonPrs;
  assert.deepEqual([entry.worktree, entry.branch], [f.find('S-2').worktree, own.branch]);
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'cleared', JSON.stringify(result));
  assert.ok(f.find('S-2'), 'the other story left the database');
});

test('the clear preview removes a lesson worktree branch held only by another lesson worktree Clear removes', async t => {
  const { f, own } = await lessonFixture(t);
  const first = lessonTree(f, 'S-1-a', 'lesson/a');
  const next = lessonTree(f, 'S-1-b', 'lesson/b');
  retroStory(f, 'S-1', { ...own, lessons: [first, { ...next, path: first.path }, next] });
  const body = await previewOf(f, 'S-1');
  const of = path => byName(body.lessons.find(item => same(item.path, path)).branches);
  assert.deepEqual(of(first.path), [goes(first.branch), goes(next.branch)]);
  assert.deepEqual(of(next.path), [goes(next.branch)]);
});

test('another repository story lesson entry naming this story branch beside its own blocks the clear', async t => {
  const f = await fixture(t);
  const own = f.worktree('S-1');
  const made = f.files('S-1');
  f.story('S-1', own);
  retroStory(f, 'S-2', { path: slash(join(f.root, 'wt', 'S-2')), branch: 'story/s-2', repo: 'acme/other', lessons: [{ path: slash(join(f.root, 'wt', 'S-2-lesson')), branch: own.branch }], close: false });
  const result = (await f.clear(['S-1'])).of('S-1');
  assert.equal(result.result, 'blocked', JSON.stringify(result));
  assert.match(result.reason, /S-2/);
  assertKept(f, 'S-1', { path: own.path, branch: own.branch, made });
});

test('another story lesson entry sharing only the worktree or only the branch of that story still claims it', async t => {
  const { f, own } = await lessonFixture(t);
  const byBranch = lessonTree(f, 'S-1-a', 'lesson/a');
  const byPath = lessonTree(f, 'S-1-b', 'lesson/b');
  retroStory(f, 'S-1', { ...own, lessons: [byBranch, byPath] });
  const other = { path: slash(join(f.root, 'wt', 'S-2')), branch: 'story/s-2' };
  retroStory(f, 'S-2', { ...other, lessons: [{ path: other.path, branch: byBranch.branch }, { path: byPath.path, branch: other.branch }], close: false });
  const body = await previewOf(f, 'S-1');
  assert.deepEqual(body.lessons.map(({ remove, reason }) => ({ remove, reason })), [{ remove: false, reason: claimedByS2 }, { remove: false, reason: claimedByS2 }]);
});

test('the clear preview says a branch checked out in a recorded lesson worktree that stays also stays', async t => {
  const { f, own } = await lessonFixture(t);
  const held = lessonTree(f, 'S-1-lessons', 'lesson/held');
  retroStory(f, 'S-1', { ...own, lessons: [{ path: own.path, branch: held.branch }, { path: held.path, branch: 'lesson/recorded' }] });
  const body = await previewOf(f, 'S-1');
  assert.deepEqual(body.lessons.map(item => item.remove), [false], JSON.stringify(body.lessons));
  assert.equal(body.lessonBranches.length, 1, JSON.stringify(body.lessonBranches));
  assertCheckedOutIn(body.lessonBranches[0], held.branch, held.path);
});

test('the clear preview names the story branch for removal when the story worktree folder is not a git worktree', async t => {
  const f = await fixture(t);
  const { path, branch } = f.worktree('S-1');
  f.story('S-1', { branch, path });
  git(f.main, 'worktree', 'remove', path);
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, 'left.txt'), 'left\n');
  const body = await previewOf(f, 'S-1');
  assert.equal(body.worktree.exists, true);
  assert.deepEqual(body.branch, goes(branch));
});

test('the clear preview keeps a lesson branch when the story worktree folder is not a git worktree', async t => {
  const { f, own } = await lessonFixture(t);
  git(f.main, 'branch', 'lesson/x');
  retroStory(f, 'S-1', { ...own, lessons: [{ path: own.path, branch: 'lesson/x' }] });
  git(f.main, 'worktree', 'remove', own.path);
  mkdirSync(own.path, { recursive: true });
  writeFileSync(join(own.path, 'left.txt'), 'left\n');
  const body = await previewOf(f, 'S-1');
  assert.deepEqual(body.lessonBranches, [stays('lesson/x', 'The folder is not a git worktree.')]);
});

test('the clear preview keeps a lesson branch when the story worktree is the main checkout of its repository', async t => {
  const f = await fixture(t);
  const repo = secondRepo(f);
  git(repo, 'switch', '-q', '-c', 'story/s-1');
  git(repo, 'branch', 'lesson/x');
  retroStory(f, 'S-1', { path: repo, branch: 'story/s-1', lessons: [{ path: repo, branch: 'lesson/x' }] });
  const body = await previewOf(f, 'S-1');
  assert.deepEqual(body.lessonBranches, [stays('lesson/x', 'It is the main checkout of its repository.')]);
});
