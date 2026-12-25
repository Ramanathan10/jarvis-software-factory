import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { workerPhases } from '../../mission-console/store.mjs';
import { expect } from '../rig.mjs';

export const title = 'With no CI to wait for, a feature story runs from scout to an open pull request, with scripted workers doing every phase\'s git work and the owner deciding only in the console';

const exec = promisify(execFile);
const slashes = path => path.replaceAll('\\', '/');
const checkout = fileURLToPath(new URL('../../', import.meta.url)).replace(/[\\/]$/, '');
const preflight = join(checkout, 'skills', 'ai-sdlc-setup', 'scripts', 'preflight.mjs');
const git = (cwd, ...args) => exec('git', args, { cwd }).then(({ stdout }) => stdout.trim());

const story = 'E2E-FAREWELL';
const slug = 'e2e-owner/greetings';
const branch = 'story/E2E-FAREWELL-farewell';
const spec = 'docs/specs/' + branch + '.md';
const heading = 'Add a farewell greeting';
const workItem = [
  'Title: ' + heading,
  'Description: The greetings library can welcome a person but cannot say goodbye. Add a farewell beside the greeting.',
  'Acceptance criteria:',
  '- greet.mjs exports farewell(name), which returns "Goodbye, <name>!". farewell(\'Ada\') returns \'Goodbye, Ada!\'.',
  '- greet(name) behaves as before.',
  '- node --test passes, with a test for farewell.',
  'Out of scope: other languages, and names that are not strings.',
].join('\n');
const lifecycle = ['scout', 'planning', 'approval', 'testing', 'red', 'building', 'gates', 'mutation', 'review', 'publishing', 'ci'];

const files = {
  'package.json': JSON.stringify({ name: 'greetings', private: true, type: 'module', scripts: { test: 'node --test' } }, null, 2) + '\n',
  'greet.mjs': 'export function greet(name) {\n  return `Hello, ${name}!`;\n}\n',
  'greet.test.mjs': "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { greet } from './greet.mjs';\n\ntest('greet welcomes a person by name', () => {\n  assert.equal(greet('Ada'), 'Hello, Ada!');\n});\n",
  'AGENTS.md': '# Greetings\n\nA small library of greetings. Test it with `node --test`. Keep it free of package dependencies.\n',
};

export async function makeRepository(rig) {
  const origin = join(rig.root, 'remote', ...slug.split('/')) + '.git';
  const primary = join(rig.root, 'greetings');
  const worktreeRoot = join(rig.root, 'greetings-worktrees');
  mkdirSync(origin, { recursive: true });
  mkdirSync(primary);
  await git(origin, 'init', '-q', '--bare', '--initial-branch=main');
  await git(primary, 'init', '-q', '--initial-branch=main');
  await git(primary, 'config', 'user.name', 'Factory E2E');
  await git(primary, 'config', 'user.email', 'factory-e2e@example.invalid');
  for (const [name, text] of Object.entries(files)) writeFileSync(join(primary, name), text);
  await git(primary, 'add', '.');
  await git(primary, 'commit', '-q', '-m', 'Start the greetings library');
  await git(primary, 'remote', 'add', 'origin', slashes(origin));
  await git(primary, 'push', '-q', '-u', 'origin', 'main');
  await git(primary, 'remote', 'set-head', 'origin', 'main');
  await git(primary, 'fetch', '-q', 'origin');
  const worktree = join(worktreeRoot, ...branch.split('/'));
  await git(primary, 'worktree', 'add', '-q', worktree, '-b', branch, 'origin/main');
  return { origin, primary, worktreeRoot, worktree, base: await git(primary, 'rev-parse', 'origin/main') };
}

export function writeProfile(rig, repo, repoExtra = {}) {
  writeFileSync(join(rig.home, 'profile.json'), JSON.stringify({
    ...rig.profile,
    schemaVersion: 1,
    ownerName: 'E2E Owner',
    crossModelReviewAuthorized: false,
    declinedComponents: ['ffmpeg', 'hyperframes'],
    implementationLevel: 'full',
    reviewRoundLimit: 2,
    beforeAndAfter: 'never',
    architectureDiagram: 'never',
    commandCenterPath: checkout,
    repos: {
      [slug]: {
        gates: { test: 'node --test', lint: null, typecheck: null, build: null, secrets: null, dependencies: null, staticAnalysis: null, mutation: null },
        branchPattern: 'story/{id}-{slug}',
        worktreeRoot: repo.worktreeRoot,
        teamRules: [],
        readiness: { tracker: 'none' },
        requiredPipelines: [],
        reviewBot: 'none',
        specDir: 'docs/specs',
        sharedResources: [],
        defaultVerificationEnvironment: 'localhost',
        ...repoExtra,
      },
    },
  }, null, 2));
}

const farewellTest = files['greet.test.mjs'].replace("import { greet } from './greet.mjs';", "import { farewell, greet } from './greet.mjs';") +
  "\ntest('farewell says goodbye to a person by name', () => {\n  assert.equal(farewell('Ada'), 'Goodbye, Ada!');\n});\n";
const farewellCode = files['greet.mjs'] + '\nexport function farewell(name) {\n  return `Goodbye, ${name}!`;\n}\n';
const kickoff = 'You are the scripted worker for story ' + story + '.';

function playbook(rig) {
  const handoff = (detail, command) => [
    { record: { type: 'release-worker', detail: 'Phase work done; the worker is idle.' } },
    { record: { type: 'handoff', detail, ...(command ? { command } : {}) } },
  ];
  rig.playbook(story, { next: kickoff, turns: [
    { role: 'scout', phase: 'scout', turn: 'first', steps: handoff('E2E context pack: greet.mjs exports greet; tests run with node --test.') },
    { role: 'planner', phase: 'planning', turn: 'first', steps: [
      { record: { type: 'question', question: 'wording', prompt: 'How should the farewell read?', options: ['Goodbye, <name>!', 'Bye, <name>.'], recommended: 0 } },
    ] },
    { role: 'planner', phase: 'planning', turn: 'resumed', steps: [
      { ack: ['answer'] },
      { record: { type: 'release-worker', detail: 'Plan written; the planner is idle.' } },
      { record: { type: 'plan', comparison: false, detail: '# ' + heading + '\n\nfarewell(name) returns "{{answer:wording}}" with the name filled in.\n\nAcceptance criteria: farewell(\'Ada\') returns \'Goodbye, Ada!\'; greet is unchanged; node --test passes.' } },
    ] },
    { role: 'tester', phase: 'testing', turn: 'first', steps: [
      { write: spec, text: '# ' + heading + '\n\n' + workItem + '\n' },
      { run: ['git', 'add', spec] },
      { run: ['git', 'commit', '-q', '-m', 'Record the approved spec'] },
      { write: 'greet.test.mjs', text: farewellTest },
      { run: ['git', 'add', 'greet.test.mjs'] },
      { run: ['git', 'commit', '-q', '-m', 'Test the farewell greeting'] },
      { ack: ['approve'] },
      ...handoff('E2E test for farewell written.'),
    ] },
    { role: 'coordinator', phase: 'red', turn: 'first', steps: handoff('E2E red: farewell is not exported yet.', 'node --test') },
    { role: 'implementer', phase: 'building', turn: 'first', steps: [
      { write: 'greet.mjs', text: farewellCode },
      { run: ['node', '--test'] },
      { run: ['git', 'add', 'greet.mjs'] },
      { run: ['git', 'commit', '-q', '-m', 'Add the farewell greeting'] },
      ...handoff('E2E green: node --test passes.', 'node --test'),
    ] },
    { role: 'implementer', phase: 'gates', turn: 'first', steps: [{ run: ['node', '--test'] }, ...handoff('E2E gates: node --test passed.', 'node --test')] },
    { role: 'tester', phase: 'mutation', turn: 'first', steps: handoff('E2E mutation: the profile has no mutation gate.', 'none: no mutation gate in the profile') },
    { role: 'reviewer', phase: 'review', turn: 'first', steps: [
      ...handoff('E2E review: no findings.'),
    ] },
    { role: 'watcher', phase: 'publishing', turn: 'first', steps: [
      { run: ['git', 'fetch', '-q', 'origin'] },
      { run: ['git', 'merge', '-q', '--no-edit', 'origin/main'] },
      { run: ['node', '--test'] },
      { run: ['git', 'push', '-q', '-u', 'origin', branch] },
      { run: rig.gh('pr', 'create', '--base', 'main', '--head', branch, '--title', heading, '--body', 'Spec: ' + spec + '\n\nGates: node --test passed.'), save: 'pr' },
      { record: { type: 'release-worker', detail: 'Pull request opened; the publisher is idle.' } },
      { record: { type: 'pr-opened', url: '{{pr}}', detail: 'Pull request opened.' } },
    ] },
    { role: 'watcher', phase: 'ci', turn: 'first', steps: [{ record: { type: 'activity', detail: 'E2E watching the pull request checks.' } }] },
  ] });
}

const staff = rig => rig.start(story, kickoff).catch(error => {
  if (!/already has a worker|already in progress|already queued/.test(error.message)) throw error;
});

const turnsStarted = rig => rig.history(story).filter(item => item.type === 'turn-started');
const idle = rig => turnsStarted(rig).every(item => rig.processEnded(item.worker.turn.pid));

async function drive(rig, done, limit, tally) {
  for (;;) {
    if (done(rig.snapshot(story))) return;
    await rig.until('the worker to end its turn', () => idle(rig), limit);
    const current = rig.snapshot(story);
    if (done(current)) return;
    expect(tally.rounds < 25, 'The owner and Jarvis have acted ' + tally.rounds + ' times and the story is still in ' + current.phase + '.');
    tally.rounds += 1;
    expect(!current.blocked, 'The story is blocked in ' + current.phase + ': ' + current.blocked);
    const open = current.questions.filter(item => !item.answer);
    const action = open.find(item => item.id.startsWith('action-'));
    expect(!action, 'The worker needs the owner to act outside the console: ' + action?.prompt);
    let last = rig.history(story).at(-1);
    let waiting = 'a worker turn to take the decision';
    if (open.length) {
      for (const item of open) last = await rig.decide({ story, type: 'answer', question: item.id, answer: item.recommended });
      if (!rig.snapshot(story).worker) {
        await staff(rig);
        await rig.deliver(story);
      }
    } else if (current.phase === 'approval') {
      last = await rig.decide({ story, type: 'approve', planSeq: current.planSeq });
      waiting = 'the Command Center to start the test author after approval';
    } else if (!current.worker && workerPhases.has(current.phase)) {
      if (current.phase !== 'publishing') await staff(rig);
      waiting = 'the worker Jarvis started for ' + current.phase;
    } else {
      throw new Error('The worker ended its turn in ' + current.phase + ' with nothing for the owner or Jarvis to do. Its log ends:\n' + rig.lastLog());
    }
    await rig.until(waiting, () => {
      expect(!rig.snapshot(story).blocked, 'The story was blocked while waiting for ' + waiting + ': ' + rig.snapshot(story).blocked);
      return turnsStarted(rig).some(item => item.seq > last.seq);
    }, 120000);
  }
}

export async function run(rig) {
  const repo = await makeRepository(rig);
  writeProfile(rig, repo);
  const limit = rig.turnMs;
  playbook(rig);
  const tally = { rounds: 0 };

  await rig.step('the target repository passes the AI SDLC preflight check', async () => {
    const { stdout } = await exec(process.execPath, [preflight, 'check', repo.primary], { env: rig.env }).catch(error => error);
    const checked = JSON.parse(stdout);
    expect(checked.ok, 'Preflight reported: ' + checked.problems.join(' '));
    expect(checked.repo.slug === slug, 'Preflight named the repository ' + checked.repo.slug + '.');
  });
  rig.create(story, { scouted: false, title: heading, detail: workItem, branch, worktree: repo.worktree, repo: slug });
  await rig.step(rig.harness + ' starts the story worker in scout', async () => {
    await rig.start(story, kickoff);
  });
  await rig.step('the worker scouts and plans, and the owner answers every question with its recommendation and approves the plan', () =>
    drive(rig, current => !['scout', 'planning', 'approval'].includes(current.phase), limit, tally));
  await rig.step('the story runs from tests to an open pull request', () => drive(rig, current => Boolean(current.pr), limit, tally));
  await rig.step('the worker and any background Jarvis turn end after the pull request opens', () => rig.until('the worker and Jarvis to end their turns', () => {
    const current = rig.snapshot(story);
    return idle(rig) && !current.jarvis?.turn && !current.jarvis?.waking && Date.now() - Date.parse(current.updatedAt) > rig.quietMs * 5;
  }, limit));

  await rig.step('the console records every lifecycle phase in order, and every owner decision was acknowledged', () => {
    const visited = [];
    for (const item of rig.history(story)) if (visited.at(-1) !== item.phase) visited.push(item.phase);
    const missing = lifecycle.filter(phase => !visited.includes(phase));
    expect(!missing.length, 'The story never reached ' + missing.join(', ') + '. It went ' + visited.join(' > ') + '.');
    const firsts = lifecycle.map(phase => visited.indexOf(phase));
    expect(firsts.every((at, n) => !n || at > firsts[n - 1]), 'The phases ran out of order: ' + visited.join(' > ') + '.');
    const unacknowledged = rig.history(story).filter(item => ['answer', 'approve'].includes(item.type) && !rig.acknowledged(story, item.seq));
    expect(!unacknowledged.length, 'No worker acknowledged ' + unacknowledged.map(item => item.type + ' (seq ' + item.seq + ')').join(', ') + '.');
  });

  await rig.step('exactly one publisher turn ran, and it ran as Hawkeye in publishing', () => {
    const turns = rig.history(story).filter(item => item.type === 'turn-started' && item.phase === 'publishing');
    expect(turns.length === 1, 'Expected one worker turn in publishing, found ' + turns.length + '.');
    expect(rig.snapshot(story).pr, 'The story has no pull request.');
    const [turn] = turns;
    const released = rig.history(story).find(item => item.type === 'release-worker' && item.seq > turn.seq);
    const later = rig.history(story).filter(item => item.type === 'turn-started' && item.seq > released.seq && item.worker.id === turn.worker.id);
    expect(!later.length, 'The publisher session was resumed in ' + later.map(item => item.phase).join(', ') + ' after it released.');
    const stale = rig.history(story).filter(item => item.type === 'comparison-choice' || item.phase === 'comparison-choice');
    expect(!stale.length, 'A planned story reached the comparison choice (seq ' + stale.map(item => item.seq).join(', ') + ').');
  });

  const pull = await rig.step('one pull request is open from the story branch into main, and its description carries the spec and the gate results', () => {
    const pulls = JSON.parse(readFileSync(join(rig.github, 'pulls.json'), 'utf8'));
    expect(pulls.length === 1, 'Expected one pull request, found ' + pulls.length + '.');
    const [opened] = pulls;
    const current = rig.snapshot(story);
    expect(opened.url === current.pr, 'The console records ' + current.pr + ', but the pull request is ' + opened.url + '.');
    expect(opened.base === 'main' && opened.head === current.branch, 'The pull request goes from ' + opened.head + ' into ' + opened.base + '.');
    expect(opened.draft === false, 'The profile lists no required pipelines, so the pull request opens ready for review, not as a draft.');
    expect(/node --test/.test(opened.body), 'The description does not report the test gate.');
    expect(/docs\/specs\/|acceptance criteria/i.test(opened.body), 'The description neither links nor contains the spec.');
    return opened;
  });

  await rig.step('the pushed branch starts with the spec, passes its tests, and says goodbye', async () => {
    const pushed = join(rig.root, 'pushed');
    await exec('git', ['clone', '-q', '--branch', pull.head, slashes(repo.origin), pushed]);
    const own = (await git(pushed, 'log', '--reverse', '--format=%H', 'origin/main..HEAD')).split('\n').filter(Boolean);
    expect(own.length, 'The branch has no commits of its own.');
    const first = await git(pushed, 'show', '--name-status', '--format=', own[0]);
    expect(/^A\s+docs\/specs\/\S+\.md$/m.test(first), 'The branch\'s first commit does not add the spec under docs/specs:\n' + first);
    await git(pushed, 'merge-base', '--is-ancestor', pull.headAtOpen, 'HEAD').catch(() => { throw new Error('The pull request\'s head is not on the pushed branch.'); });
    await exec(process.execPath, ['--test'], { cwd: pushed }).catch(error => { throw new Error('node --test fails on the pushed branch:\n' + (error.stdout + error.stderr).trim().slice(-1500)); });
    const tested = await git(pushed, 'grep', '-l', 'farewell', '--', '*.test.mjs').catch(() => '');
    expect(tested, 'No test mentions farewell.');
    const { stdout } = await exec(process.execPath, ['--input-type=module', '-e', "import { greet, farewell } from './greet.mjs'; console.log(JSON.stringify([greet('Ada'), farewell('Ada')]));"], { cwd: pushed });
    expect(stdout.trim() === JSON.stringify(['Hello, Ada!', 'Goodbye, Ada!']), 'greet and farewell returned ' + stdout.trim() + '.');
  });
}
