import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync, rmSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { followsChecks, InputError, unseenFailures } from '../mission-console/store.mjs';

const run = promisify(execFile);
const git = async (cwd, ...args) => (await run('git', args, { cwd, encoding: 'utf8', windowsHide: true })).stdout.trim();
const validId = id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(id);

export function samePath(a, b) {
  const norm = path => {
    let full = resolve(path);
    try { full = realpathSync.native(full); } catch {}
    full = full.replace(/\\/g, '/').replace(/\/+$/, '');
    return process.platform === 'win32' ? full.toLowerCase() : full;
  };
  return norm(a) === norm(b);
}

const inside = (root, path) => {
  const rel = relative(resolve(root), resolve(path));
  return Boolean(rel) && !rel.startsWith('..') && !isAbsolute(rel);
};

async function ignoredIn(path) {
  try {
    const { stdout } = await run('git', ['ls-files', '--others', '--ignored', '--exclude-standard', '-z'], { cwd: path, encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024 });
    const paths = stdout.split('\0').filter(Boolean);
    return { count: paths.length, paths: paths.slice(0, 5) };
  } catch {
    return null;
  }
}

async function worktrees(cwd) {
  const listing = await git(cwd, 'worktree', 'list', '--porcelain');
  return listing.split(/\r?\n\r?\n/).map(block => block.split(/\r?\n/)).map(lines => ({
    path: lines.find(line => line.startsWith('worktree '))?.slice(9),
    branch: lines.find(line => line.startsWith('branch '))?.slice(7).replace(/^refs\/heads\//, ''),
    detached: lines.includes('detached'),
  })).filter(entry => entry.path);
}

async function locate(path) {
  if (!existsSync(path)) return { gone: true };
  let entries;
  try {
    entries = await worktrees(path);
  } catch {
    return { stray: true };
  }
  const at = entries.findIndex(entry => samePath(entry.path, path));
  if (at < 0) return { stray: true };
  if (at === 0) return { main: true };
  return { repo: entries[0].path, ...entries[at] };
}

async function mergedHead(cwd, story) {
  const heads = [story.prObservation?.status === 'merged' ? story.prObservation.head : story.readyHead,
    ...(story.retro?.lessonPrs ?? []).map(item => item.observation?.status === 'merged' ? item.observation.head : undefined)];
  const found = [];
  for (const head of new Set(heads.filter(Boolean))) {
    try {
      await git(cwd, 'cat-file', '-e', head + '^{commit}');
      found.push(head);
    } catch {}
  }
  return found;
}

function lessonGroups(story) {
  const extra = new Set();
  const groups = [];
  for (const { worktree, branch } of story.retro?.lessonPrs ?? []) {
    if (!worktree || !branch) continue;
    if (samePath(worktree, story.worktree)) {
      if (branch !== story.branch) extra.add(branch);
      continue;
    }
    let group = groups.find(item => samePath(item.path, worktree));
    if (!group) groups.push(group = { path: worktree, branches: new Set() });
    group.branches.add(branch);
  }
  return { extra: [...extra], groups: groups.map(group => ({ path: group.path, branches: [...group.branches] })) };
}

const claims = others => others.flatMap(other => [{ id: other.id, path: other.worktree, branch: other.branch, repo: other.repo },
  ...(other.retro?.lessonPrs ?? [])
    .filter(item => !(item.branch === other.branch && item.worktree && other.worktree && samePath(item.worktree, other.worktree)))
    .map(item => ({ id: other.id, path: item.worktree, branch: item.branch, lesson: true }))]);

const claimedBy = claim => 'Story ' + claim.id + ' uses the same worktree or branch.';

async function classify(group, claimed) {
  const left = (reason, gone = false) => ({ ...group, remove: false, reason, gone });
  const claim = claimed.find(item => (item.path && samePath(item.path, group.path)) || group.branches.includes(item.branch));
  if (claim) return left(claimedBy(claim), !existsSync(group.path));
  const where = await locate(group.path);
  if (where.gone) return left('The worktree is gone.', true);
  if (where.stray) return left('The folder is not a git worktree.');
  if (where.main) return left('It is the main checkout of its repository.');
  if (where.detached) return left('The worktree is on a detached HEAD.');
  if (!group.branches.includes(where.branch)) return left('The worktree is on branch ' + where.branch + '.');
  return { ...group, remove: true, where };
}

async function existing(cwd, branches) {
  const local = (await git(cwd, 'for-each-ref', '--format=%(refname)', 'refs/heads/')).split(/\r?\n/);
  return branches.filter(name => local.includes('refs/heads/' + name));
}

const checkedOutIn = (cwd, branch) => git(cwd, 'for-each-ref', '--format=%(worktreepath)', 'refs/heads/' + branch);

async function branchLines(cwd, names, removed) {
  const present = await existing(cwd, names);
  const entries = await worktrees(cwd);
  return present.map(name => {
    const held = entries.find(entry => entry.branch === name && !removed.some(path => samePath(path, entry.path)));
    return held ? { name, remove: false, reason: 'Checked out in ' + held.path + '.' } : { name, remove: true };
  });
}

async function unpushedOn(cwd, story, revs) {
  return Number(await git(cwd, 'rev-list', '--count', ...revs, '--not', '--remotes', ...await mergedHead(cwd, story), '--'));
}

export function createClearer({ store, home, attachmentRoot, folderFor, legacyFolder = folderFor }) {
  const workers = join(home, 'workers');
  const clearing = new Set();
  const live = () => store.snapshot();

  const folders = id => [join(home, 'stories', id), join(home, 'notes', id), ...[...new Set([folderFor(id), legacyFolder(id)])].map(key => join(attachmentRoot, key))];

  function logs(story, others) {
    const found = new Set();
    const add = path => path && found.add(resolve(path));
    const session = name => name && add(join(workers, name + '.log'));
    for (const event of store.history(story.id)) {
      add(event.worker?.turn?.log);
      session(event.worker?.session);
      if (event.type === 'jarvis-turn-ended') add(/\sSee (.+)\.$/.exec(event.detail ?? '')?.[1]);
    }
    session(story.jarvis?.session);
    const used = new Set(others.flatMap(other => [other.worker?.turn?.log, other.worker?.session && join(workers, other.worker.session + '.log'),
      other.jarvis?.session && join(workers, other.jarvis.session + '.log')]).filter(Boolean).map(path => resolve(path)));
    return [...found].filter(path => inside(workers, path) && !used.has(path));
  }

  function closedStory(id) {
    if (!validId(id)) throw new InputError('Invalid story ID.');
    const story = live().find(item => item.id === id);
    if (!story) throw new InputError('Story does not exist.', 404);
    if (story.phase !== 'closed') throw new InputError('Only shipped stories can be cleared.', 409);
    return story;
  }

  async function preview(id) {
    const story = closedStory(id);
    const others = live().filter(item => item.id !== id);
    const exists = existsSync(story.worktree);
    const { extra, groups } = lessonGroups(story);
    const claimed = claims(others);
    const classified = [];
    for (const group of groups) classified.push(await classify(group, claimed));
    const here = await locate(story.worktree);
    const removed = [...(here.repo ? [story.worktree] : []), ...classified.filter(item => item.remove).map(item => item.path)];
    const lessons = [];
    for (const { path, branches, remove, reason } of classified) {
      const there = existsSync(path);
      lessons.push({ path, exists: there, ignored: remove ? await ignoredIn(path) : { count: 0, paths: [] },
        branches: remove ? await branchLines(path, branches, removed) : branches.map(name => ({ name, remove, reason })), remove, reason });
    }
    const lessonBranches = [];
    for (const name of extra) {
      const claim = claimed.find(item => item.branch === name);
      const reason = claim ? claimedBy(claim) : here.gone ? 'The worktree is gone.'
        : here.stray ? 'The folder is not a git worktree.' : here.main ? 'It is the main checkout of its repository.' : undefined;
      if (reason) lessonBranches.push({ name, remove: false, reason });
      else lessonBranches.push(...await branchLines(story.worktree, [name], removed));
    }
    const [storyBranch] = here.repo ? await branchLines(story.worktree, [story.branch], removed) : [];
    return {
      lessons,
      lessonBranches,
      ignored: exists ? await ignoredIn(story.worktree) : { count: 0, paths: [] },
      story: id,
      worktree: { path: story.worktree, exists },
      branch: exists ? storyBranch ?? { name: story.branch, remove: true }
        : { name: story.branch, remove: false, reason: 'The worktree is gone, so the repository cannot be found; delete the branch by hand.' },
      folders: folders(id).filter(existsSync),
      logs: logs(story, others).filter(existsSync).length,
      record: true,
    };
  }

  async function clearOne(id) {
    const result = { story: id, result: 'refused', reason: '', deleted: [], gone: [], left: [] };
    const refuse = reason => ({ ...result, reason });
    if (!validId(id)) return refuse('Invalid story ID.');
    const story = live().find(item => item.id === id);
    if (!story) return refuse('Story does not exist.');
    if (story.phase !== 'closed') return refuse('Only shipped stories can be cleared.');
    if (story.mergedChecks?.read === false) return refuse('The merge has not been read yet, so its checks are not known.');
    if (followsChecks(story.mergedChecks)) return refuse('Checks left running at the merge are still followed.');
    if (unseenFailures(story.mergedChecks).length) return refuse('A check failed after the merge. Choose Seen on it first.');
    if (story.worker) return refuse('A worker is still assigned.');
    if (story.jarvis?.turn) return refuse('A Jarvis turn is running.');
    if (clearing.has(id)) return refuse('This story is already being cleared.');
    clearing.add(id);
    try {
      return await clearClosed(story, result);
    } catch (error) {
      return blockFor(id, result, 'Could not finish the clear: ' + error.message);
    } finally {
      clearing.delete(id);
    }
  }

  const recordFor = (id, type, detail) => store.record({ story: id, type, by: 'jarvis', key: randomUUID(),
    revision: live().find(item => item.id === id).revision, ...(detail ? { detail } : {}) });

  function blockFor(id, result, reason) {
    let text = reason.replace(/\s+/g, ' ').trim().slice(0, 4000);
    try {
      recordFor(id, 'cleanup-blocked', text);
    } catch (error) {
      text = (text + ' The block could not be recorded: ' + error.message).slice(0, 4000);
    }
    return { ...result, result: 'blocked', reason: text };
  }

  async function clearClosed(story, result) {
    const { id } = story;
    const record = (type, detail) => recordFor(id, type, detail);
    const block = reason => blockFor(id, result, reason);
    if (!story.cleanup) record('request-cleanup');
    const others = live().filter(item => item.id !== id);
    const folder = legacyFolder(id).toLowerCase();
    const alias = others.find(other => other.id.toLowerCase() === id.toLowerCase() || (existsSync(join(attachmentRoot, legacyFolder(id))) && legacyFolder(other.id).toLowerCase() === folder));
    if (alias || id.endsWith('.')) return block('Story ID ' + id + ' shares its folder name with ' + (alias?.id ?? id.replace(/\.+$/, '')) + ' on Windows; clear it by hand.');
    const claimed = claims(others);
    const { extra, groups } = lessonGroups(story);
    const twin = claimed.find(item => (item.path && samePath(item.path, story.worktree))
      || (item.branch === story.branch && (item.lesson || item.repo === story.repo)));
    if (twin) return block('Story ' + twin.id + ' uses the same worktree or branch; clear it by hand.');
    const where = await locate(story.worktree);
    if (where.stray) return block('A folder at ' + story.worktree + ' is not a git worktree any more; remove ' + story.worktree + ' by hand.');
    if (where.main) return block(story.worktree + ' is the main checkout of its repository, not a story worktree.');
    let extras = [];
    const ownExtra = extra.filter(name => !claimed.some(item => item.branch === name));
    for (const name of extra.filter(name => !ownExtra.includes(name))) {
      result.left.push('branch ' + name + ' of ' + story.worktree + ': ' + claimedBy(claimed.find(item => item.branch === name)));
    }
    if (!where.gone) {
      if (where.detached || where.branch !== story.branch) {
        return block('The worktree at ' + story.worktree + ' is on ' + (where.detached ? 'a detached HEAD' : 'branch ' + where.branch) + ', not ' + story.branch + '.');
      }
      if (await git(story.worktree, 'status', '--porcelain', '--untracked-files=all')) {
        return block('Uncommitted or untracked files in ' + story.worktree + '.');
      }
      const unpushed = await unpushedOn(story.worktree, story, ['HEAD', 'refs/heads/' + story.branch]);
      if (unpushed > 0) {
        return block(unpushed + ' commits on ' + story.branch + ' are on no remote branch and not in the merged PR; push them or delete the branch by hand.');
      }
      extras = await existing(story.worktree, ownExtra);
      if (extras.length && await unpushedOn(story.worktree, story, extras.map(name => 'refs/heads/' + name)) > 0) {
        return block('Lesson branches ' + extras.join(', ') + ' of ' + story.worktree + ' have commits on no remote branch and in no merged PR; push them or delete the branches by hand.');
      }
    }
    const lessons = [];
    for (const group of groups) {
      const lesson = await classify(group, claimed);
      if (lesson.remove) {
        if (await git(lesson.path, 'status', '--porcelain', '--untracked-files=all')) {
          return block('Uncommitted or untracked files in the lesson worktree ' + lesson.path + '.');
        }
        lesson.branches = await existing(lesson.path, lesson.branches);
        const unpushed = await unpushedOn(lesson.path, story, ['HEAD', ...lesson.branches.map(name => 'refs/heads/' + name)]);
        if (unpushed > 0) {
          return block(unpushed + ' commits in the lesson worktree ' + lesson.path + ' are on no remote branch and in no merged PR; push them or delete the branch by hand.');
        }
      }
      lessons.push(lesson);
    }

    const remove = async (repo, path, branches) => {
      try {
        await git(repo, 'worktree', 'remove', path);
        result.deleted.push(path);
      } catch (error) {
        return 'Could not remove the worktree ' + path + ': ' + error.message;
      }
      for (const branch of branches) {
        if (!(await existing(repo, [branch])).length) continue;
        const held = await checkedOutIn(repo, branch);
        if (held) {
          if (!lessons.some(item => item.remove && samePath(item.path, held))) result.left.push('branch ' + branch + ' of ' + repo + ': checked out in ' + held + '.');
          continue;
        }
        try {
          await git(repo, 'branch', '-D', branch);
          result.deleted.push('branch ' + branch);
        } catch (error) {
          return 'Removed the worktree ' + path + ', but could not delete branch ' + branch + ' in ' + repo + '; delete it by hand: ' + error.message;
        }
      }
    };
    if (!where.gone) {
      const failed = await remove(where.repo, story.worktree, [story.branch, ...extras]);
      if (failed) return block(failed);
    } else {
      result.gone.push(story.worktree);
      for (const branch of [story.branch, ...ownExtra]) {
        result.left.push('branch ' + branch + ' in ' + (story.repo ?? 'its repository') + ': the worktree is gone, so the repository cannot be found; delete the branch by hand.');
      }
    }
    for (const lesson of lessons) {
      if (!lesson.remove) {
        if (lesson.gone) result.gone.push(lesson.path);
        result.left.push('lesson worktree ' + lesson.path + ' (branch ' + lesson.branches.join(', ') + '): ' + lesson.reason);
        continue;
      }
      const failed = await remove(lesson.where.repo, lesson.path, lesson.branches);
      if (failed) return block(failed);
    }
    for (const path of [...folders(id), ...logs(story, others)]) {
      if (!existsSync(path)) { result.gone.push(path); continue; }
      try {
        rmSync(path, { recursive: true });
        result.deleted.push(path);
      } catch (error) {
        return block('Could not delete ' + path + ': ' + error.message);
      }
    }
    record('complete-cleanup', ('Cleared from the Command Center. Deleted: ' + (result.deleted.join(', ') || 'nothing') + '.' + (result.left.length ? ' Left: ' + result.left.join('; ') : '')).slice(0, 4000));
    return { ...result, result: 'cleared' };
  }

  return {
    preview,
    async clear(ids) {
      const results = [];
      for (const id of ids) results.push(await clearOne(id));
      return results;
    },
  };
}
