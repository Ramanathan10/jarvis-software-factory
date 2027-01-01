import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { branchPatternProblem, check, componentSeverity, components, detect, findCommandCenter, nextSteps, onPath, phaseTiers, validate } from './preflight.mjs';
import * as preflightExports from './preflight.mjs';
import { folders, harnesses, row } from '../../../adapters/harnesses.mjs';

const asset = name => JSON.parse(readFileSync(fileURLToPath(new URL(`../assets/${name}`, import.meta.url)), 'utf8'));
const checkout = findCommandCenter();
const machine = { schemaVersion: 1, ownerName: 'Sam', crossModelReviewAuthorized: true, commandCenterPath: checkout };
const repoProfile = gates => ({ gates });

function workspace(t, { machineProfile, repoEntry } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ai-sdlc-preflight-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 'repo');
  const home = join(dir, 'home');
  mkdirSync(repo);
  mkdirSync(home);
  execFileSync('git', ['init', '-q', repo]);
  execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', 'https://example.test/acme/widgets.git']);
  const repos = repoEntry ? { repos: { 'acme/widgets': repoEntry } } : {};
  if (machineProfile) writeFileSync(join(home, 'profile.json'), JSON.stringify({ ...machineProfile, ...repos }));
  return { repo, env: { ...process.env, AI_SDLC_HOME: home } };
}

test('a repository with no origin remote is refused, with what to do', t => {
  const { repo, env } = workspace(t);
  assert.equal(detect(repo, env).repo.remote, 'https://example.test/acme/widgets.git');
  assert.doesNotMatch(check(repo, env).problems.join('\n'), /origin/);
  execFileSync('git', ['-C', repo, 'remote', 'remove', 'origin']);
  assert.equal(detect(repo, env).repo.remote, null);
  const result = check(repo, env);
  assert.equal(result.ok, false);
  assert.match(result.problems[0], /has no "origin" remote\. Push the repository.*git remote add origin <url>/);
});

test('the example profile satisfies the schema', () => {
  assert.deepEqual(validate(asset('profile.example.json'), asset('profile.schema.json')), []);
});

test('validate reports missing, mistyped, and unknown fields', () => {
  const problems = validate({ schemaVersion: 2, crossModelReviewAuthorized: 'yes', password: 'x' }, asset('profile.schema.json'));
  assert.equal(problems.length, 4);
  assert.match(problems.join('\n'), /ownerName is missing/);
  assert.match(problems.join('\n'), /schemaVersion must be one of/);
  assert.match(problems.join('\n'), /crossModelReviewAuthorized must be boolean/);
  assert.match(problems.join('\n'), /password is not a known field/);
});

test('check sends a machine without profiles to setup', t => {
  const { repo, env } = workspace(t);
  const result = check(repo, env);
  assert.equal(result.ok, false);
  assert.match(result.problems.join('\n'), /No profile at/);
  assert.match(result.problems.join('\n'), /No repository section for acme\/widgets/);
});

test('check passes with a repository profile in the machine profile and reports skipped gates', t => {
  const { repo, env } = workspace(t, { machineProfile: machine, repoEntry: repoProfile({ test: 'git --version', mutation: null }) });
  const result = check(repo, env);
  assert.deepEqual(result.problems, []);
  assert.equal(result.owner, 'Sam');
  assert.deepEqual(result.repo.gates, { test: 'git --version' });
  assert.deepEqual(result.repo.skippedGates, ['mutation']);
});

test('check reports the way-of-working settings, with defaults for the ones not saved', t => {
  const defaults = workspace(t, { machineProfile: machine, repoEntry: repoProfile({}) });
  const byDefault = check(defaults.repo, defaults.env);
  assert.deepEqual(
    [byDefault.implementationLevel, byDefault.reviewRoundLimit, byDefault.beforeAndAfter, byDefault.architectureDiagram, byDefault.workerPermissions, byDefault.repo.branchPattern],
    ['full', 3, 'auto', 'auto', 'unrestricted', 'story/{id}-{slug}']);
  assert.deepEqual(byDefault.adapters, {});

  const saved = workspace(t, {
    machineProfile: { ...machine, implementationLevel: 'lite', reviewRoundLimit: 2, beforeAndAfter: 'never', architectureDiagram: 'always', workerPermissions: 'unrestricted', adapters: { copilot: { repoAliases: {} } } },
    repoEntry: { ...repoProfile({}), branchPattern: 'feature/{id}-{slug}', worktreeRoot: '/work/trees' },
  });
  const result = check(saved.repo, saved.env);
  assert.deepEqual(result.problems, []);
  assert.deepEqual(
    [result.implementationLevel, result.reviewRoundLimit, result.beforeAndAfter, result.architectureDiagram, result.workerPermissions, result.repo.branchPattern],
    ['lite', 2, 'never', 'always', 'unrestricted', 'feature/{id}-{slug}']);
  assert.deepEqual(result.adapters, { copilot: { repoAliases: {} } });
  assert.equal(result.repo.worktreeRoot, '/work/trees');
  assert.equal(byDefault.repo.worktreeRoot, join(byDefault.repo.root, '..', 'repo-worktrees'));
});

test('check reports the model of each tier and the tier of each phase, as the owner changed them', async t => {
  const roles = await import('../../../mission-console/roles.mjs');
  assert.deepEqual(phaseTiers, roles.phaseTiers, 'the skill and the Command Center agree on the tier of each phase');
  assert.equal(phaseTiers['pr-review'], 'standard', 'PR review runs on the standard tier');
  const defaults = workspace(t, { machineProfile: machine, repoEntry: repoProfile({}) });
  assert.deepEqual([check(defaults.repo, defaults.env).models, check(defaults.repo, defaults.env).phaseTiers], [{}, phaseTiers]);

  const models = { 'claude-code': { deep: 'big', standard: 'middle', fast: 'small' } };
  const saved = workspace(t, { machineProfile: { ...machine, models, phaseTiers: { ci: 'fast' } }, repoEntry: repoProfile({}) });
  const result = check(saved.repo, saved.env);
  assert.deepEqual(result.problems, []);
  assert.deepEqual([result.models, result.phaseTiers], [models, { ...phaseTiers, ci: 'fast' }]);

  const wrong = workspace(t, { machineProfile: { ...machine, models: { codex: { huge: 'x' } }, phaseTiers: { ci: 'cheap', lunch: 'fast' } }, repoEntry: repoProfile({}) });
  const problems = check(wrong.repo, wrong.env).problems.join(' ');
  assert.match(problems, /models\.codex\.huge is not a known field/);
  assert.match(problems, /phaseTiers\.ci must be one of/);
  assert.match(problems, /phaseTiers\.lunch is not a known field/);
});

test('check rejects a setting outside its fixed choices', t => {
  const { repo, env } = workspace(t, { machineProfile: { ...machine, implementationLevel: 'careful', reviewRoundLimit: 9 }, repoEntry: repoProfile({}) });
  const problems = check(repo, env).problems.join('\n');
  assert.match(problems, /implementationLevel must be one of/);
  assert.match(problems, /reviewRoundLimit must be one of/);
});

test('a branch pattern needs both placeholders, no others, and a name git accepts', t => {
  for (const pattern of ['story/{id}-{slug}', 'pbi/{id}-{slug}', '{slug}_{id}', 'team/feature/{id}/{slug}']) {
    assert.equal(branchPatternProblem(pattern), null, pattern);
  }
  assert.match(branchPatternProblem('story/{slug}'), /must contain \{id\}/);
  assert.match(branchPatternProblem('story/{id}'), /must contain \{slug\}/);
  assert.match(branchPatternProblem('{user}/{id}-{slug}'), /only the \{id\} and \{slug\}/);
  for (const pattern of ['my story/{id}-{slug}', '/{id}-{slug}', '{id}-{slug}/', 'a..b/{id}-{slug}', 'a//{id}-{slug}', 'a:{id}-{slug}', '-{id}-{slug}', '{id}-{slug}.']) {
    assert.match(branchPatternProblem(pattern), /not a valid git branch name/, pattern);
  }
  const { repo, env } = workspace(t, { machineProfile: machine, repoEntry: { ...repoProfile({}), branchPattern: 'story/{slug}' } });
  const result = check(repo, env);
  assert.equal(result.ok, false);
  assert.match(result.problems.join('\n'), /repos\.acme\/widgets\.branchPattern must contain \{id\}/);
});

test('a profile file inside the repository is not read', t => {
  const { repo, env } = workspace(t, { machineProfile: machine });
  writeFileSync(join(repo, '.ai-sdlc.json'), JSON.stringify(repoProfile({ test: 'git --version' })));
  const result = check(repo, env);
  assert.deepEqual(result.repo.gates, {});
  assert.match(result.problems.join('\n'), /No repository section for acme\/widgets/);
});

test('check reports an invalid repository profile', t => {
  const { repo, env } = workspace(t, { machineProfile: machine, repoEntry: { schemaVersion: 1 } });
  assert.match(check(repo, env).problems.join('\n'), /repos\.acme\/widgets\.gates is missing/);
});

test('check reports a gate whose tool is not installed', t => {
  const { repo, env } = workspace(t, { machineProfile: machine, repoEntry: repoProfile({ secrets: 'no-such-scanner-xyz detect' }) });
  const result = check(repo, env);
  assert.equal(result.ok, false);
  assert.match(result.problems[0], /gate secrets needs "no-such-scanner-xyz"/);
});

test('cross-model sharing needs the machine to allow it and the repository not to forbid it', t => {
  const allowed = workspace(t, { machineProfile: machine, repoEntry: repoProfile({}) });
  assert.equal(check(allowed.repo, allowed.env).crossModelReviewAuthorized, true);
  const forbidden = workspace(t, { machineProfile: machine, repoEntry: { ...repoProfile({}), crossModelReviewAuthorized: false } });
  assert.equal(check(forbidden.repo, forbidden.env).crossModelReviewAuthorized, false);
  const machineNo = workspace(t, { machineProfile: { ...machine, crossModelReviewAuthorized: false }, repoEntry: repoProfile({}) });
  assert.equal(check(machineNo.repo, machineNo.env).crossModelReviewAuthorized, false);
});

test('detect reports repository facts for the interview', t => {
  const { repo, env } = workspace(t);
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
  const facts = detect(repo, env);
  assert.equal(facts.repo.slug, 'acme/widgets');
  assert.deepEqual(facts.repo.packageScripts, { test: 'node --test' });
  assert.deepEqual(facts.repo.manifests, ['package.json']);
  assert.equal(facts.tools.git, true);
  assert.equal(facts.profiles.machineProfileExists, false);
});

const part = (list, name) => list.find(item => item.name === name);

test('components finds Stryker installed in the repository and suggests an install when it is not', t => {
  const { repo, env } = workspace(t);
  const bare = { ...env, PATH: '', Path: '' };
  assert.equal(part(components(repo, bare), 'stryker').found, false);
  assert.match(part(components(repo, bare), 'stryker').install, /@stryker-mutator\/core/);
  mkdirSync(join(repo, 'node_modules', '.bin'), { recursive: true });
  writeFileSync(join(repo, 'node_modules', '.bin', 'stryker'), '');
  assert.equal(part(components(repo, bare), 'stryker').found, true);
});

test('components looks for the .NET Stryker tool in a .NET repository', t => {
  const { repo, env } = workspace(t);
  const bare = { ...env, PATH: '', Path: '' };
  writeFileSync(join(repo, 'app.sln'), '');
  assert.match(part(components(repo, bare), 'stryker').install, /dotnet-stryker/);
  mkdirSync(join(repo, '.config'));
  writeFileSync(join(repo, '.config', 'dotnet-tools.json'), JSON.stringify({ tools: { 'dotnet-stryker': {} } }));
  assert.equal(part(components(repo, bare), 'stryker').found, true);
});

test('check links components to the gates that use them and remembers declined ones', t => {
  const { repo, env } = workspace(t, {
    machineProfile: { ...machine, declinedComponents: ['hyperframes'] },
    repoEntry: repoProfile({ test: 'git --version', mutation: 'git stryker run --mutate {files}' }),
  });
  const pathWithoutStryker = (env.PATH || env.Path || '').split(delimiter).filter(dir => !onPath('stryker', { ...env, PATH: dir })).join(delimiter);
  const result = check(repo, { ...env, PATH: pathWithoutStryker, Path: pathWithoutStryker });
  assert.deepEqual(part(result.components, 'stryker').usedBy, ['mutation']);
  assert.equal(part(result.components, 'hyperframes').declined, true);
  assert.doesNotMatch(result.warnings.join('\n'), /hyperframes/);
  assert.equal(result.ok, false);
  assert.match(result.problems.join('\n'), /stryker is not installed \(mutation testing\)/);
  assert.match(result.nextSteps.join('\n'), /ai-sdlc-setup/);
});

test('a missing component blocks only when the profile depends on it', () => {
  const severity = part => componentSeverity({ usedBy: [], declined: false, ...part });
  assert.equal(severity({ name: 'stryker', kind: 'gate', usedBy: ['mutation'] }), 'problem');
  assert.equal(severity({ name: 'gitleaks', kind: 'gate' }), null);
  assert.equal(severity({ name: 'git', kind: 'core' }), 'problem');
  assert.equal(severity({ name: 'gh', kind: 'core' }), 'warning');
  assert.equal(severity({ name: 'gh', kind: 'core', declined: true }), 'warning');
  assert.equal(severity({ name: 'hyperframes', kind: 'optional' }), 'warning');
  assert.equal(severity({ name: 'hyperframes', kind: 'optional', declined: true }), null);
});

test('next steps send a failing check back to setup', () => {
  assert.deepEqual(nextSteps({ problems: ['x'], warnings: [] }).length, 1);
  assert.match(nextSteps({ problems: ['x'], warnings: [] })[0], /ai-sdlc-setup/);
  assert.match(nextSteps({ problems: [], warnings: ['y'] })[0], /declinedComponents/);
});

test('the CLI runs when the skill folder is reached through a link', t => {
  const { repo, env } = workspace(t);
  const link = join(repo, '..', 'linked-skill');
  symlinkSync(fileURLToPath(new URL('..', import.meta.url)), link, 'junction');
  let output;
  try {
    output = execFileSync(process.execPath, [join(link, 'scripts', 'preflight.mjs'), 'detect', repo], { env, encoding: 'utf8' });
  } finally {
    // Remove only the link, before the workspace is deleted, so cleanup never reaches the real skill folder.
    if (process.platform === 'win32') rmdirSync(link); else unlinkSync(link);
  }
  assert.equal(JSON.parse(output).repo.slug, 'acme/widgets');
  assert.equal(JSON.parse(output).commandCenterPath, checkout);
});

test('check gives the full path of each Command Center file from the saved folder', t => {
  const { repo, env } = workspace(t, { machineProfile: machine, repoEntry: repoProfile({}) });
  const { commandCenter, problems } = check(repo, env);
  assert.deepEqual(problems, []);
  assert.equal(commandCenter.path, checkout);
  assert.deepEqual(Object.keys(commandCenter), ['path', 'console', 'harnesses', 'launcher', 'reference', 'readiness']);
  for (const name of ['console', 'harnesses', 'launcher', 'reference', 'readiness']) assert.ok(existsSync(commandCenter[name]), name);
  assert.equal(realpathSync(commandCenter.console), realpathSync(join(checkout, 'mission-console', 'jarvis.mjs')));
});

test('check refuses a saved folder that no longer holds the Command Center, and names where it is now', t => {
  const moved = workspace(t, { machineProfile: { ...machine, commandCenterPath: join(tmpdir(), 'old-checkout-that-moved') }, repoEntry: repoProfile({}) });
  const result = check(moved.repo, moved.env);
  assert.equal(result.ok, false);
  assert.equal(result.commandCenter, null);
  assert.match(result.problems.join('\n'), /old-checkout-that-moved" does not hold the Command Center\. Set it to ".+", where the Command Center is now\./);

  const { commandCenterPath, ...unset } = machine;
  const never = workspace(t, { machineProfile: unset, repoEntry: repoProfile({}) });
  assert.match(check(never.repo, never.env).problems.join('\n'), /profile\.commandCenterPath is not set\. Set it to "/);

  assert.match(check(never.repo, never.env, null).problems.join('\n'), /commandCenterPath is not set\. Run "node install\.mjs"/);
});

test('check passes on the team rules and the tracker a repository saved, and on none by default', t => {
  const plain = workspace(t, { machineProfile: machine, repoEntry: repoProfile({}) });
  assert.deepEqual([check(plain.repo, plain.env).repo.teamRules, check(plain.repo, plain.env).repo.readiness], [[], { tracker: 'none' }]);

  const teamRules = ['https://example.test/handbook', 'Reply to every pull request comment before resolving it.'];
  const readiness = { tracker: 'azure-devops', organization: 'your-org', project: 'Your Project', checklist: ['tasksClosed', 'effortSet'], unestimatedValue: -1 };
  const saved = workspace(t, { machineProfile: machine, repoEntry: { ...repoProfile({}), teamRules, readiness } });
  const result = check(saved.repo, saved.env);
  assert.deepEqual(result.problems, []);
  assert.deepEqual([result.repo.teamRules, result.repo.readiness], [teamRules, readiness]);
});

test('check rejects a tracker or a readiness check that does not exist', t => {
  const { repo, env } = workspace(t, { machineProfile: machine, repoEntry: { ...repoProfile({}), teamRules: [''], readiness: { tracker: 'jira', checklist: ['coffeeDrunk'] } } });
  const problems = check(repo, env).problems.join('\n');
  assert.match(problems, /readiness\.tracker must be one of/);
  assert.match(problems, /readiness\.checklist\[0\] must be one of/);
  assert.match(problems, /teamRules\[0\] must not be empty/);
});

test('the background Jarvis has a tier of its own, standard by default, which the owner can move', t => {
  assert.equal(phaseTiers.coordinator, 'standard');
  const moved = workspace(t, { machineProfile: { ...machine, phaseTiers: { coordinator: 'fast' } }, repoEntry: repoProfile({}) });
  const result = check(moved.repo, moved.env);
  assert.deepEqual(result.problems, []);
  assert.equal(result.phaseTiers.coordinator, 'fast');
});

const script = fileURLToPath(new URL('./preflight.mjs', import.meta.url));
const completeMachine = {
  ...machine, implementationLevel: 'full', reviewRoundLimit: 3,
  beforeAndAfter: 'auto', architectureDiagram: 'auto', models: { 'claude-code': { deep: 'opus', standard: null } },
};
const completeRepo = {
  gates: { test: 'git --version', lint: null, typecheck: null, build: null, secrets: null, dependencies: null, staticAnalysis: null, mutation: null },
  checks: [], requiredPipelines: [], reviewBot: 'none', specDir: 'docs/specs', branchPattern: 'story/{id}-{slug}', worktreeRoot: '/work/trees', teamRules: [],
  readiness: { tracker: 'github', checklist: ['prLinked'] }, sharedResources: [], defaultVerificationEnvironment: 'localhost',
};

function run(mode, repo, env) {
  const result = spawnSync(process.execPath, [script, ...(mode ? [mode] : []), ...(repo ? [repo] : [])], { env, encoding: 'utf8' });
  let json = null;
  try { json = JSON.parse(result.stdout); } catch {}
  return { ...result, json };
}

const rowOf = (rows, field) => rows.find(row => row.field === field);
const withoutHyperframes = env => {
  const path = (env.PATH || env.Path || '').split(delimiter).filter(dir => !onPath('hyperframes', { ...env, PATH: dir })).join(delimiter);
  return { ...env, PATH: path, Path: path };
};

function withInstalledComponents(t, env) {
  const bin = mkdtempSync(join(tmpdir(), 'ai-sdlc-bin-'));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  for (const name of ['gh', 'ffmpeg', 'hyperframes']) writeFileSync(join(bin, name), '');
  const path = [bin, env.PATH || env.Path].join(delimiter);
  return { ...env, PATH: path, Path: path };
}

test('answers lists every machine and repository question with its current answer', t => {
  const { repo, env } = workspace(t, { machineProfile: completeMachine, repoEntry: completeRepo });
  const { status, json } = run('answers', repo, env);
  assert.equal(status, 0);
  assert.equal(json.profile, join(env.AI_SDLC_HOME, 'profile.json'));
  assert.equal(json.slug, 'acme/widgets');
  assert.deepEqual(Object.keys(json.machine[0]).sort(), ['answered', 'field', 'name', 'question', 'value']);
  assert.deepEqual([...new Set(json.machine.map(row => row.question))].sort((x, y) => x - y), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual([...new Set(json.repository.map(row => row.question))].sort((x, y) => x - y), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  assert.deepEqual(rowOf(json.machine, 'ownerName'), { question: 1, name: 'Name', field: 'ownerName', answered: true, value: 'Sam' });
  assert.deepEqual(rowOf(json.machine, 'reviewRoundLimit'), { question: 4, name: 'Review round limit', field: 'reviewRoundLimit', answered: true, value: 3 });
  assert.deepEqual(rowOf(json.machine, 'models').value, { 'claude-code': { deep: 'opus', standard: null } });
  assert.deepEqual(rowOf(json.repository, 'gates.test'), { question: 1, name: 'Quick gate', field: 'gates.test', answered: true, value: 'git --version' });
  assert.equal(rowOf(json.repository, 'branchPattern').value, 'story/{id}-{slug}');
  assert.deepEqual(rowOf(json.repository, 'reviewBot'), { question: 5, name: 'Review bot', field: 'reviewBot', answered: true, value: 'none' });
  assert.deepEqual(rowOf(json.repository, 'readiness').value, completeRepo.readiness);
  assert.deepEqual(json.repository.filter(row => row.field?.startsWith('gates.')).map(row => row.field),
    ['test', 'lint', 'typecheck', 'build', 'secrets', 'dependencies', 'staticAnalysis', 'mutation'].map(gate => 'gates.' + gate));
});

test('answers shows a null answer as answered and a field the profile lacks as unanswered', t => {
  const { gates, readiness, ...rest } = completeRepo;
  const { reviewRoundLimit, ...partialMachine } = completeMachine;
  const { repo, env } = workspace(t, {
    machineProfile: partialMachine,
    repoEntry: { ...rest, gates: { test: 'git --version', mutation: null } },
  });
  const { json } = run('answers', repo, env);
  assert.deepEqual(rowOf(json.repository, 'gates.mutation'), { question: 3, name: 'Mutation testing', field: 'gates.mutation', answered: true, value: null });
  assert.deepEqual(rowOf(json.repository, 'gates.lint'), { question: 1, name: 'Quick gate', field: 'gates.lint', answered: false, value: null });
  assert.deepEqual(rowOf(json.repository, 'readiness'), { question: 11, name: 'Work tracker', field: 'readiness', answered: false, value: null });
  assert.deepEqual(rowOf(json.machine, 'reviewRoundLimit'), { question: 4, name: 'Review round limit', field: 'reviewRoundLimit', answered: false, value: null });
});

test('answers marks as unanswered exactly the fields check lists as unanswered', t => {
  const { gates, readiness, specDir, ...rest } = completeRepo;
  const { models, ...partialMachine } = completeMachine;
  const { repo, env } = workspace(t, {
    machineProfile: partialMachine,
    repoEntry: { ...rest, gates: { test: 'git --version' } },
  });
  const open = check(repo, env).unanswered.map(({ scope, field }) => `${scope}:${field}`).sort();
  assert.ok(open.length >= 5);
  const { json } = run('answers', repo, env);
  const shown = [
    ...json.machine.filter(row => !row.answered).map(row => `machine:${row.field}`),
    ...json.repository.filter(row => !row.answered).map(row => `repository:${row.field}`),
  ].sort();
  assert.deepEqual(shown, open);
});

test('a question whose omission is an answer is never unanswered', t => {
  const { repo, env } = workspace(t, { machineProfile: completeMachine, repoEntry: completeRepo });
  assert.deepEqual(check(repo, env).unanswered, []);
  const { json } = run('answers', repo, env);
  assert.deepEqual([...json.machine, ...json.repository].filter(row => !row.answered), []);
  assert.deepEqual(rowOf(json.machine, 'declinedComponents'), { question: 8, name: 'Missing components', field: 'declinedComponents', answered: true, value: [] });
  assert.deepEqual(rowOf(json.machine, 'phaseTiers'), { question: 7, name: 'Models', field: 'phaseTiers', answered: true, value: {} });
  assert.deepEqual(rowOf(json.repository, 'crossModelReviewAuthorized'), { question: 7, name: 'Sharing limit', field: 'crossModelReviewAuthorized', answered: true, value: null });
  const missingTools = json.repository.find(row => row.question === 2);
  assert.equal(missingTools.name, 'Missing tools');
  assert.equal(missingTools.answered, true);
  assert.equal(missingTools.value, null);
});

test('answers shows the saved value of a question whose omission is an answer', t => {
  const { repo, env } = workspace(t, {
    machineProfile: { ...completeMachine, declinedComponents: ['ffmpeg'], phaseTiers: { ci: 'fast' } },
    repoEntry: { ...completeRepo, crossModelReviewAuthorized: false },
  });
  const { json } = run('answers', repo, env);
  assert.deepEqual(rowOf(json.machine, 'declinedComponents').value, ['ffmpeg']);
  assert.deepEqual(rowOf(json.machine, 'phaseTiers').value, { ci: 'fast' });
  assert.equal(rowOf(json.repository, 'crossModelReviewAuthorized').value, false);
});

test('answers with no profile prints empty sections and exits 1 naming the missing profile', t => {
  const { repo, env } = workspace(t);
  const result = run('answers', repo, env);
  assert.equal(result.status, 1);
  assert.deepEqual([result.json.machine, result.json.repository], [[], []]);
  assert.equal(result.json.slug, 'acme/widgets');
  assert.match(result.stdout + result.stderr, /No profile at .*profile\.json/);
});

test('answers with a machine profile but no repository section lists only the machine questions', t => {
  const { repo, env } = workspace(t, { machineProfile: completeMachine });
  const { json } = run('answers', repo, env);
  assert.ok(json.machine.length > 0);
  assert.deepEqual(json.repository, []);
  assert.equal(rowOf(json.machine, 'ownerName').value, 'Sam');
});

test('the usage line names the answers mode', t => {
  const { env } = workspace(t);
  const result = run(undefined, undefined, env);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Usage: node preflight\.mjs detect \[repoDir\] \| check \[repoDir\] \[harness\] \| answers \[repoDir\]/);
});

const stale = (tracker, field) =>
  `repos.acme/widgets.readiness.${field} is not used when the tracker is ${tracker}. Remove it, or change the Work tracker answer (ai-sdlc-setup repository question 11).`;
const staleWarnings = result => result.warnings.filter(warning => /is not used when the tracker is/.test(warning));

function trackerCheck(t, readiness) {
  const { repo, env } = workspace(t, { machineProfile: completeMachine, repoEntry: { ...completeRepo, readiness } });
  return check(repo, withInstalledComponents(t, env));
}

test('a tracker of none warns about every other readiness field, and the check still passes', t => {
  const readiness = {
    tracker: 'none', organization: 'acme', project: 'Widgets', effortField: 'Points', unestimatedValue: -1, closedTaskStates: ['Done'],
    targetBranch: 'main', checklist: ['prLinked'], handoffTaskTitle: 'Handoff', handoffAssignee: 'Sam', phases: ['ci'],
  };
  const result = trackerCheck(t, readiness);
  assert.deepEqual(result.problems, []);
  assert.equal(result.ok, true);
  assert.deepEqual(result.unanswered, []);
  const fields = Object.keys(readiness).filter(field => field !== 'tracker');
  assert.deepEqual(staleWarnings(result).sort(), fields.map(field => stale('none', field)).sort());
});

test('a tracker of none with nothing else saved warns about nothing', t => {
  assert.deepEqual(trackerCheck(t, { tracker: 'none' }).warnings, []);
});

test('a github or linear tracker warns about the Azure DevOps organization, project and effort field only', t => {
  for (const tracker of ['github', 'linear']) {
    const result = trackerCheck(t, {
      tracker, organization: 'acme', project: 'Widgets', effortField: 'Points', unestimatedValue: -1, closedTaskStates: ['Done'],
      targetBranch: 'main', checklist: ['prLinked', 'tasksClosed'], handoffTaskTitle: 'Handoff', handoffAssignee: 'Sam', phases: ['ci'],
    });
    assert.equal(result.ok, true);
    assert.deepEqual(staleWarnings(result).sort(), ['effortField', 'organization', 'project'].map(field => stale(tracker, field)).sort(), tracker);
  }
});

test('a github checklist that counts effort warns about the checklist entry', t => {
  const result = trackerCheck(t, { tracker: 'github', checklist: ['prLinked', 'effortSet'] });
  assert.equal(result.ok, true);
  const warnings = staleWarnings(result);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /repos\.acme\/widgets\.readiness\.checklist/);
  assert.equal(warnings[0], 'repos.acme/widgets.readiness.checklist entry effortSet is not used when the tracker is github. Remove that entry from the checklist, or change the Work tracker answer (ai-sdlc-setup repository question 11).');
  const steps = trackerCheck(t, { tracker: 'github', checklist: ['prLinked', 'effortSet'] }).nextSteps.join('\n');
  assert.match(steps, /Remove each readiness field or checklist entry a warning names/);
  assert.deepEqual(staleWarnings(trackerCheck(t, { tracker: 'linear', checklist: ['effortSet'] })), []);
});

test('an azure-devops tracker keeps every readiness field without a warning', t => {
  const readiness = {
    tracker: 'azure-devops', organization: 'acme', project: 'Widgets', effortField: 'Points', unestimatedValue: -1, closedTaskStates: ['Done'],
    targetBranch: 'main', checklist: ['tasksClosed', 'effortSet'], handoffTaskTitle: 'Handoff', handoffAssignee: 'Sam', phases: ['ci'],
  };
  const result = trackerCheck(t, readiness);
  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.warnings, []);
});

test('a stale tracker field tells the owner to remove it, not to install a component', t => {
  const result = trackerCheck(t, { tracker: 'none', checklist: ['prLinked'] });
  assert.equal(result.warnings.length, 1);
  const steps = result.nextSteps.join('\n');
  assert.match(steps, /[Rr]emove/);
  assert.match(steps, /Work tracker/);
  assert.doesNotMatch(steps, /declinedComponents|Install each missing component/);
  assert.match(steps, /Name a feature or bug to start a story/);
});

test('a component warning still gets the install step, beside the stale tracker step when both are present', t => {
  const { repo, env } = workspace(t, { machineProfile: completeMachine, repoEntry: { ...completeRepo, readiness: { tracker: 'none', checklist: ['prLinked'] } } });
  const both = check(repo, withoutHyperframes(env));
  assert.match(both.warnings.join('\n'), /hyperframes is not installed/);
  assert.equal(staleWarnings(both).length, 1);
  assert.match(both.nextSteps.join('\n'), /declinedComponents/);
  assert.match(both.nextSteps.join('\n'), /Work tracker/);

  const componentOnly = workspace(t, { machineProfile: completeMachine, repoEntry: completeRepo });
  const only = check(componentOnly.repo, withoutHyperframes(componentOnly.env));
  assert.deepEqual(staleWarnings(only), []);
  assert.match(only.nextSteps.join('\n'), /declinedComponents/);
  assert.doesNotMatch(only.nextSteps.join('\n'), /Work tracker/);
});

test('a tracker named like an inherited property reports the schema problem instead of throwing', t => {
  for (const tracker of ['constructor', 'toString', '__proto__']) {
    const { repo, env } = workspace(t, { machineProfile: completeMachine, repoEntry: { ...completeRepo, readiness: { tracker } } });
    const result = check(repo, withInstalledComponents(t, env));
    assert.equal(result.ok, false, tracker);
    assert.match(result.problems.join('\n'), /readiness\.tracker/, tracker);
    assert.deepEqual(staleWarnings(result), [], tracker);
  }
});

test('answers surfaces an invalid machine profile instead of reporting a missing one', t => {
  const { repo, env } = workspace(t);
  writeFileSync(join(env.AI_SDLC_HOME, 'profile.json'), '{ not json');
  const result = run('answers', repo, env);
  assert.equal(result.status, 1);
  assert.match(result.json.problems.join('\n'), /Machine profile at .* is not valid JSON/);
  assert.match(result.stderr, /not valid JSON/);
  assert.doesNotMatch(result.stderr, /No profile at/);
});

test('answers reports a repository section that is not an object instead of throwing', t => {
  for (const repoEntry of ['broken', 7, ['x']]) {
    const { repo, env } = workspace(t, { machineProfile: completeMachine, repoEntry });
    const result = run('answers', repo, env);
    assert.equal(result.status, 1, JSON.stringify(repoEntry));
    assert.deepEqual(result.json.repository, [], JSON.stringify(repoEntry));
    assert.match(result.json.problems.join('\n'), /repos\.acme\/widgets is not an object/, JSON.stringify(repoEntry));
  }
});

test('answers names a machine profile that is not an object', t => {
  for (const content of ['broken', 7, ['x'], null]) {
    const { repo, env } = workspace(t);
    const path = join(env.AI_SDLC_HOME, 'profile.json');
    writeFileSync(path, JSON.stringify(content));
    const result = run('answers', repo, env);
    assert.equal(result.status, 1, JSON.stringify(content));
    assert.deepEqual(result.json.machine, [], JSON.stringify(content));
    assert.deepEqual(result.json.problems, [`Machine profile at ${path} is not an object. Run the ai-sdlc-setup skill.`], JSON.stringify(content));
  }
});

test('answers with a complete profile reports no problems', t => {
  const { repo, env } = workspace(t, { machineProfile: completeMachine, repoEntry: completeRepo });
  assert.deepEqual(run('answers', repo, env).json.problems, []);
});

const skillText = name => readFileSync(fileURLToPath(new URL(`../../${name}/SKILL.md`, import.meta.url)), 'utf8');

test('the setup skill sends a repository with no section to the interview before the change table', () => {
  assert.match(skillText('ai-sdlc-setup'), /no section[^\n]*repository interview first[^\n]*do not show the change table until the asked answers are saved/i);
});

test('the skills answer a stale tracker warning by removing the field, not by re-asking the tracker question', () => {
  assert.match(skillText('ai-sdlc-setup'), /is not used when the tracker is[^\n]*removing/i);
  assert.match(skillText('ai-sdlc'), /is not used when the tracker is[^\n]*(report|tell)[^\n]*once/i);
});

test('the ask step does not cover a stale tracker warning when an answer is also missing', t => {
  const { reviewRoundLimit, ...incomplete } = completeMachine;
  const { repo, env } = workspace(t, { machineProfile: incomplete, repoEntry: { ...completeRepo, readiness: { tracker: 'none', checklist: ['prLinked'] } } });
  const result = check(repo, withInstalledComponents(t, env));
  assert.equal(staleWarnings(result).length, 1);
  assert.match(result.warnings.join('\n'), /no answer for the .*reviewRoundLimit/);
  const [ask, remove] = result.nextSteps;
  assert.match(ask, /warning about an unanswered question or a missing model choice/);
  assert.doesNotMatch(ask, /Work tracker|stale|is not used/);
  assert.match(remove, /Remove each readiness field or checklist entry a warning names/);
});

function pushedWorkspace(t, ...branches) {
  const made = workspace(t);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Factory Test', '-c', 'user.email=factory-test@example.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', '-C', made.repo, ...args], { stdio: 'pipe' });
  git('commit', '-q', '--allow-empty', '-m', 'first');
  for (const branch of branches) git('update-ref', 'refs/remotes/origin/' + branch, 'HEAD');
  return { ...made, git };
}

for (const [branches, expected] of [[['main'], 'main'], [['master'], 'master'], [['main', 'develop'], 'main'], [['main', 'master'], null], [[], null], [['develop'], null]]) {
  test('with no origin/HEAD and ' + (branches.join(' and ') || 'nothing') + ' under origin, the default branch is ' + expected, t => {
    const { repo, env } = pushedWorkspace(t, ...branches);
    assert.equal(detect(repo, env).repo.defaultBranch, expected);
  });
}

test('a local main branch that was never pushed is not read as the default branch', t => {
  const { repo, env, git } = pushedWorkspace(t);
  git('update-ref', 'refs/heads/main', 'HEAD');
  assert.equal(detect(repo, env).repo.defaultBranch, null);
});

test('origin/HEAD, when set, names the default branch over main and master', t => {
  const { repo, env, git } = pushedWorkspace(t, 'main', 'master', 'develop');
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/develop');
  assert.equal(detect(repo, env).repo.defaultBranch, 'develop');
});

test('the setup skill says what to do when the default branch is unknown, after the missing remote rule', () => {
  const text = readFileSync(fileURLToPath(new URL('../SKILL.md', import.meta.url)), 'utf8').replaceAll('\r\n', '\n');
  const paragraphs = text.split('\n\n');
  const remote = paragraphs.findIndex(paragraph => paragraph.startsWith('When `repo.remote` is `null`'));
  assert.ok(remote >= 0);
  assert.equal(paragraphs[remote + 1], 'When `repo.defaultBranch` is `null` but `repo.remote` is not, run `git branch -r`. If it lists no `origin/` branch, nothing has been pushed: tell the owner to push the default branch before the first story. Otherwise detection could not tell which branch is the default: ask the owner which `origin` branch stories start from, then offer to run `git remote set-head origin <branch>`, which records it in their clone so detection finds it next time. Do not tell them to push a branch `git branch -r` already lists.');
});

test('Azure origins select only their own gates and required pipelines across transports', t => {
  const entry = name => ({ gates: { test: 'git --version ' + name }, requiredPipelines: [{ name }] });
  const repos = { '_git/App': entry('legacy'), 'Alpha/App': entry('old SSH'), 'org/alpha/app': entry('one'), 'org/beta/app': entry('two') };
  const { repo, env } = workspace(t, { machineProfile: { ...machine, repos } });
  const inspect = remote => {
    execFileSync('git', ['-C', repo, 'remote', 'set-url', 'origin', remote]);
    return check(repo, env);
  };
  for (const remote of ['https://user@dev.azure.com/org/Alpha/_git/App.git', 'git@ssh.dev.azure.com:v3/org/Alpha/App',
    'ssh://git@ssh.dev.azure.com/v3/org/Alpha/App', 'https://org.visualstudio.com/DefaultCollection/Alpha/_git/App']) {
    const result = inspect(remote);
    assert.deepEqual(result.problems, []);
    assert.equal(result.repo.slug, 'org/alpha/app');
    assert.deepEqual(result.repo.gates, { test: 'git --version one' });
    assert.deepEqual(result.repo.requiredPipelines, [{ name: 'one' }]);
  }
  const beta = inspect('https://dev.azure.com/org/Beta/_git/App').repo;
  assert.deepEqual(beta.gates, { test: 'git --version two' });
  assert.deepEqual(beta.requiredPipelines, [{ name: 'two' }]);
  const other = inspect('https://dev.azure.com/other/Alpha/_git/App');
  assert.match(other.problems.join(' '), /Ambiguous legacy.*_git\/App.*Alpha\/App.*other\/alpha\/app/);
  assert.deepEqual(other.repo.gates, {});
  assert.deepEqual(other.repo.requiredPipelines, []);
  for (const project of ['Alpha', 'Beta']) {
    const hosted = inspect('https://tfs.example.com/tfs/Collection/' + project + '/_git/App');
    assert.equal(hosted.repo.slug, null);
    assert.match(hosted.problems.join(' '), /Cannot identify the Azure DevOps.*self-hosted Azure DevOps Server is not supported/);
    assert.deepEqual(hosted.repo.gates, {});
    assert.deepEqual(hosted.repo.requiredPipelines, []);
  }
  assert.equal(inspect('https://dev.azure.com/org/_git/App').repo.slug, 'org/app/app');
  assert.equal(inspect('https://dev.azure.com/org/My%20Project/_git/App').repo.slug, 'org/my%20project/app');
});

test('an encoded Azure project key survives preflight and story creation', async t => {
  const { createConsoleService } = await import('../../../command-center/console-service.mjs');
  const project = encodeURIComponent('東京'.repeat(12));
  const slug = 'example/' + project + '/app';
  const { repo, env } = workspace(t, { machineProfile: { ...machine, repos: { [slug]: repoProfile({}) } } });
  execFileSync('git', ['-C', repo, 'remote', 'set-url', 'origin', 'https://dev.azure.com/example/' + project + '/_git/App']);
  const result = check(repo, env);
  assert.deepEqual(result.problems, []);
  assert.equal(result.repo.slug, slug);
  const service = createConsoleService({ dbPath: ':memory:' });
  t.after(() => service.close());
  const input = { story: 'APP-1', title: 'Export', detail: 'Export rows.', harness: 'Codex', worktree: repo, branch: 'story/app' };
  service.createStory({ ...input, repo: result.repo.slug });
  assert.equal(service.snapshot()[0].repo, slug);
  assert.throws(() => service.createStory({ ...input, story: 'APP-2', repo: 'a'.repeat(2049) }), /repository/);
});

const checksRepo = checks => ({ ...completeRepo, checks });
const quickCheck = { name: 'Unit tests', command: 'git --version', stage: 'quick' };
const finalCheck = { name: 'Functional tests', command: 'git --version', stage: 'final' };
const checkWith = (t, checks) => {
  const { repo, env } = workspace(t, { machineProfile: completeMachine, repoEntry: checksRepo(checks) });
  return check(repo, withInstalledComponents(t, env));
};

test('a profile with a quick and a final check passes and lists them by stage', t => {
  const result = checkWith(t, [quickCheck, finalCheck]);
  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.repo.checks, {
    quick: [{ name: 'Unit tests', command: 'git --version' }],
    final: [{ name: 'Functional tests', command: 'git --version' }],
  });
  assert.deepEqual(result.unanswered, []);
});

for (const [name, entry, field] of [
  ['an unknown stage', { ...quickCheck, stage: 'slow' }, /checks\[0\]\.stage/],
  ['a missing stage', { name: 'Unit tests', command: 'git --version' }, /checks\[0\]\.stage/],
  ['an empty name', { ...quickCheck, name: '' }, /checks\[0\]\.name/],
  ['an empty command', { ...quickCheck, command: '' }, /checks\[0\]\.command/],
  ['an extra key', { ...quickCheck, timeout: 5 }, /checks\[0\]\.timeout/],
]) {
  test('a check with ' + name + ' is a problem that names the entry and field', t => {
    const result = checkWith(t, [entry]);
    assert.equal(result.ok, false);
    assert.match(result.problems.join('\n'), field);
    assert.doesNotMatch(result.problems.join('\n'), /checks is not a known field/);
  });
}

for (const [name, bad] of [['a null entry', [null]], ['a string', 'npm test'], ['an object', { stage: 'quick', name: 'x', command: 'git --version' }]]) {
  test('checks as ' + name + ' is a problem that names checks, does not throw and lists no checks', t => {
    const result = checkWith(t, bad);
    assert.equal(result.ok, false);
    assert.match(result.problems.join('; '), /checks/);
    assert.deepEqual(result.repo.checks, { quick: [], final: [] });
  });
}

test('checks is a schema field and the example profile shows one quick and one final check', () => {
  const repoSchema = asset('profile.schema.json').properties.repos.additionalProperties;
  assert.ok(repoSchema.properties.checks, 'repos[*].checks is in the schema');
  const example = Object.values(asset('profile.example.json').repos)[0];
  assert.deepEqual(example.checks.map(entry => entry.stage).sort(), ['final', 'quick']);
  assert.deepEqual(validate(asset('profile.example.json'), asset('profile.schema.json')), []);
});

test('a profile saved before checks existed passes, reports the same gates, empty check lists and the Quick gate warning', t => {
  const { checks, ...old } = completeRepo;
  const { repo, env } = workspace(t, { machineProfile: completeMachine, repoEntry: old });
  const result = check(repo, withInstalledComponents(t, env));
  assert.deepEqual(result.problems, []);
  assert.equal(result.ok, true);
  assert.deepEqual(result.repo.gates, { test: 'git --version' });
  assert.deepEqual(result.repo.skippedGates, ['lint', 'typecheck', 'build', 'secrets', 'dependencies', 'staticAnalysis', 'mutation']);
  assert.deepEqual(result.repo.requiredPipelines, []);
  assert.deepEqual(result.repo.checks, { quick: [], final: [] });
  assert.deepEqual(result.unanswered.map(({ scope, field }) => `${scope}:${field}`), ['repository:checks']);
  assert.ok(result.warnings.includes('The profile has no answer for the Quick gate question (checks). Ask ai-sdlc-setup repository question 1.'));
});

test('checks: [] is an answer and gives no warning', t => {
  const result = checkWith(t, []);
  assert.deepEqual(result.repo.checks, { quick: [], final: [] });
  assert.deepEqual(result.unanswered, []);
  assert.equal(result.warnings.some(warning => /Quick gate/.test(warning)), false);
});

test('answers names question 1 Quick gate and question 4 Final gate and shows the checks row', t => {
  const { repo, env } = workspace(t, { machineProfile: completeMachine, repoEntry: checksRepo([quickCheck]) });
  const { json } = run('answers', repo, env);
  assert.deepEqual(rowOf(json.repository, 'checks'), { question: 1, name: 'Quick gate', field: 'checks', answered: true, value: [quickCheck] });
  assert.equal(rowOf(json.repository, 'requiredPipelines').name, 'Final gate');
  assert.equal(rowOf(json.repository, 'requiredPipelines').question, 4);
  const { checks, ...old } = completeRepo;
  const unanswered = workspace(t, { machineProfile: completeMachine, repoEntry: old });
  assert.equal(rowOf(run('answers', unanswered.repo, unanswered.env).json.repository, 'checks').answered, false);
});

test('PREFX-1 criterion 1: a quick check whose tool is missing and a final check with a blank command are problems, and ok is false', t => {
  const result = checkWith(t, [
    { name: 'Unit tests', command: 'no-such-tool-xyz test', stage: 'quick' },
    { name: 'Functional tests', command: '   ', stage: 'final' },
  ]);
  assert.equal(result.ok, false);
  assert.deepEqual(result.problems, [
    'check "Unit tests" (quick) needs "no-such-tool-xyz", which was not found on PATH',
    'check "Functional tests" (final) has an empty command',
  ]);
});

test('PREFX-1 criterion 2: a check whose repository path tool is missing is a problem', t => {
  const missing = checkWith(t, [{ ...quickCheck, command: './scripts/missing.sh run' }]);
  assert.deepEqual(missing.problems, ['check "Unit tests" (quick) needs "./scripts/missing.sh", which was not found in the repository']);
});

test('PREFX-1 criterion 2: a check whose repository path tool exists is not a problem', t => {
  const { repo, env } = workspace(t, { machineProfile: completeMachine, repoEntry: checksRepo([{ ...quickCheck, command: './scripts/present.sh run' }]) });
  mkdirSync(join(repo, 'scripts'), { recursive: true });
  writeFileSync(join(repo, 'scripts', 'present.sh'), '#!/bin/sh\n');
  const present = check(repo, withInstalledComponents(t, env));
  assert.deepEqual(present.problems, []);
  assert.equal(present.ok, true);
});

test('PREFX-1 criterion 4: a check with a non-string command gets the schema problem, does not throw and gets no check problem', t => {
  const result = checkWith(t, [{ ...quickCheck, command: 5 }]);
  assert.equal(result.ok, false);
  assert.match(result.problems.join('\n'), /checks\[0\]\.command/);
  assert.doesNotMatch(result.problems.join('\n'), /check "/);
});

test('PREFX-1 criterion 5: a check with command "" gets the schema problem and the empty-command problem', t => {
  const result = checkWith(t, [{ ...quickCheck, command: '' }]);
  assert.equal(result.ok, false);
  assert.match(result.problems.join('\n'), /checks\[0\]\.command/);
  assert.ok(result.problems.includes('check "Unit tests" (quick) has an empty command'), result.problems.join('\n'));
});

test('PREFX-1: a missing gate tool and a missing check tool are both reported, gates first, with the gate wording unchanged', t => {
  const { repo, env } = workspace(t, { machineProfile: machine, repoEntry: { ...repoProfile({ secrets: 'no-such-scanner-xyz detect' }), checks: [{ ...quickCheck, command: 'no-such-tool-xyz test' }] } });
  const result = check(repo, env);
  const gate = result.problems.findIndex(problem => problem === 'gate secrets needs "no-such-scanner-xyz", which was not found on PATH');
  const quick = result.problems.findIndex(problem => problem === 'check "Unit tests" (quick) needs "no-such-tool-xyz", which was not found on PATH');
  assert.ok(gate >= 0 && quick > gate, result.problems.join('\n'));
});

const ORIGIN = 'https://dev.azure.com/example-org/My%20Project/_git/Widgets';
const sectionOf = name => ({ ...completeRepo, gates: { ...completeRepo.gates, test: 'git --version ' + name }, requiredPipelines: [{ name: 'Build ' + name }] });

function legacyWorkspace(t, repos, { origin = ORIGIN, folder = 'repo', raw } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ai-sdlc-legacy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, folder);
  const home = join(dir, 'home');
  mkdirSync(repo);
  mkdirSync(home);
  execFileSync('git', ['init', '-q', repo]);
  execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', origin]);
  const profilePath = join(home, 'profile.json');
  writeFileSync(profilePath, raw ?? JSON.stringify({ ...completeMachine, repos }, null, '\t').replaceAll('\n', '\r\n'));
  return { repo, home, profilePath, env: withInstalledComponents(t, { ...process.env, AI_SDLC_HOME: home }) };
}

const onlyProfile = home => readdirSync(home).sort();
const migrateOf = async () => {
  const { migrate } = await import('./preflight.mjs');
  assert.equal(typeof migrate, 'function', 'preflight.mjs exports migrate');
  return migrate;
};

for (const { stored, origin, slug } of [
  { stored: '_git/Widgets', origin: ORIGIN, slug: 'example-org/my%20project/widgets' },
  { stored: '_GIT/widgets', origin: ORIGIN, slug: 'example-org/my%20project/widgets' },
  { stored: '_git/%C3%9Cnits', origin: 'https://dev.azure.com/example-org/My%20Project/_git/%C3%9Cnits', slug: 'example-org/my%20project/%C3%BCnits' },
]) {
  test(`check offers the lone legacy section ${stored} once, and migrate moves it so check passes`, async t => {
    const section = sectionOf('old');
    const { repo, home, profilePath, env } = legacyWorkspace(t, { [stored]: section, 'acme/other': sectionOf('other') }, { origin });
    const before = readFileSync(profilePath);
    const offered = check(repo, env);
    assert.equal(offered.ok, false);
    assert.equal(offered.repo.slug, slug);
    assert.equal(offered.problems.length, 1);
    assert.match(offered.problems[0], new RegExp(stored.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')));
    assert.ok(offered.problems[0].includes(slug));
    assert.match(offered.problems[0], /migrate/);
    assert.deepEqual(offered.legacy, { from: stored, to: slug, gates: section.gates, requiredPipelines: section.requiredPipelines });
    assert.deepEqual(readFileSync(profilePath), before);
    const migrate = await migrateOf();
    const moved = migrate(repo, env);
    assert.equal(moved.from, stored);
    assert.equal(moved.to, slug);
    assert.deepEqual(moved.gates, section.gates);
    assert.deepEqual(moved.requiredPipelines, section.requiredPipelines);
    const after = check(repo, env);
    assert.deepEqual(after.problems, []);
    assert.equal(after.ok, true);
    assert.equal(after.legacy, null);
    assert.deepEqual(after.repo.gates, Object.fromEntries(Object.entries(section.gates).filter(([, command]) => typeof command === 'string')));
    assert.deepEqual(after.repo.skippedGates, Object.keys(section.gates).filter(name => section.gates[name] === null));
    assert.deepEqual(after.repo.requiredPipelines, section.requiredPipelines);
    const saved = JSON.parse(readFileSync(profilePath, 'utf8'));
    assert.equal(stored in saved.repos, false);
    assert.deepEqual(saved.repos[slug], section);
    assert.equal(onlyProfile(home).length, 2);
  });
}

test('migrate leaves a byte-for-byte copy of profile.json and returns its path, and every other field is unchanged', async t => {
  const section = sectionOf('old');
  const repos = { '_git/Widgets': section, 'acme/other': sectionOf('other'), 'org/beta/app': sectionOf('beta') };
  const { repo, home, profilePath, env } = legacyWorkspace(t, repos);
  const original = readFileSync(profilePath);
  const migrate = await migrateOf();
  const moved = migrate(repo, env);
  const copies = onlyProfile(home).filter(name => name !== 'profile.json');
  assert.equal(copies.length, 1);
  assert.match(copies[0], /^profile\..+\.json$/);
  assert.equal(copies[0].includes(':'), false);
  assert.deepEqual(readFileSync(join(home, copies[0])), original);
  assert.equal(realpathSync(moved.backup), realpathSync(join(home, copies[0])));
  const text = readFileSync(profilePath, 'utf8');
  const saved = JSON.parse(text);
  assert.equal(text, JSON.stringify(saved, null, 2) + '\n');
  const { repos: oldRepos, ...rest } = JSON.parse(original.toString('utf8'));
  const { repos: newRepos, ...newRest } = saved;
  assert.deepEqual(newRest, rest);
  const { '_git/Widgets': moving, ...others } = oldRepos;
  assert.deepEqual(newRepos, { ...others, 'example-org/my%20project/widgets': moving });
});

test('migrate refuses and changes nothing when the copy name is already taken', async t => {
  const first = legacyWorkspace(t, { '_git/Widgets': sectionOf('old') });
  const second = legacyWorkspace(t, { '_git/Widgets': sectionOf('old') });
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 15, 0, 20, 30, 123) });
  const migrate = await migrateOf();
  const name = basename(migrate(first.repo, first.env).backup);
  const taken = Buffer.from('an earlier copy');
  writeFileSync(join(second.home, name), taken);
  const before = readFileSync(second.profilePath);
  assert.throws(() => migrate(second.repo, second.env));
  assert.deepEqual(readFileSync(second.profilePath), before);
  assert.deepEqual(readFileSync(join(second.home, name)), taken);
  assert.deepEqual(onlyProfile(second.home), [name, 'profile.json'].sort());
});

const refusals = [
  ['there is no candidate', { 'acme/other': sectionOf('other') }, /./],
  ['there are two candidates', { '_git/Widgets': sectionOf('a'), 'My%20Project/Widgets': sectionOf('b') }, /./],
  ['the only candidate is a project/name key', { 'My%20Project/Widgets': sectionOf('b') }, /./],
  ['the new key already exists beside the old one', { '_git/Widgets': sectionOf('a'), 'example-org/my%20project/widgets': sectionOf('new') }, /./],
  ['another repository of that name has a new-style key', { '_git/Widgets': sectionOf('a'), 'other-org/alpha/widgets': sectionOf('alpha') }, /./],
];
for (const [why, repos, message] of refusals) {
  test(`migrate throws and writes nothing when ${why}`, async t => {
    const { repo, home, profilePath, env } = legacyWorkspace(t, repos);
    const before = readFileSync(profilePath);
    const migrate = await migrateOf();
    assert.throws(() => migrate(repo, env), message);
    assert.deepEqual(readFileSync(profilePath), before);
    assert.deepEqual(onlyProfile(home), ['profile.json']);
  });
}

test('the command in the problem text moves the section when run as printed from a folder with a space', t => {
  const { repo, home, profilePath, env } = legacyWorkspace(t, { '_git/Widgets': sectionOf('old') }, { folder: 'my repo' });
  const printed = check(repo, env).problems[0].match(/run (node "[^"]+" migrate "[^"]+")/);
  assert.ok(printed, 'the problem names a quoted migrate command');
  const result = spawnSync(printed[1], { shell: true, env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).to, 'example-org/my%20project/widgets');
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(profilePath, 'utf8')).repos), ['example-org/my%20project/widgets']);
  assert.equal(onlyProfile(home).length, 2);
});

test('the migrate mode prints its result as JSON, and refuses with the reason on stderr and exit 1', t => {
  const ok = legacyWorkspace(t, { '_git/Widgets': sectionOf('old') });
  const moved = run('migrate', ok.repo, ok.env);
  assert.equal(moved.status, 0, moved.stderr);
  assert.equal(moved.json.from, '_git/Widgets');
  assert.equal(moved.json.to, 'example-org/my%20project/widgets');
  assert.deepEqual(moved.json.gates, sectionOf('old').gates);
  assert.deepEqual(moved.json.requiredPipelines, sectionOf('old').requiredPipelines);
  assert.ok(existsSync(moved.json.backup));
  const bad = legacyWorkspace(t, { '_git/Widgets': sectionOf('a'), 'My%20Project/Widgets': sectionOf('b') });
  const before = readFileSync(bad.profilePath);
  const refused = run('migrate', bad.repo, bad.env);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /\S/);
  assert.equal(refused.stdout.trim(), '');
  assert.deepEqual(readFileSync(bad.profilePath), before);
  assert.deepEqual(onlyProfile(bad.home), ['profile.json']);
});

test('more than one candidate stays ambiguous: both keys are named, no move is offered', t => {
  for (const repos of [
    { '_git/Widgets': sectionOf('a'), 'My%20Project/Widgets': sectionOf('b') },
    { '_git/Widgets': sectionOf('a'), 'other-org/alpha/widgets': sectionOf('alpha') },
  ]) {
    const { repo, env } = legacyWorkspace(t, repos);
    const result = check(repo, env);
    const keys = Object.keys(repos);
    assert.match(result.problems.join('\n'), new RegExp(`Ambiguous legacy profile ${keys[0].replaceAll('/', '\\/')}, ${keys[1].replaceAll('/', '\\/')}\\.`));
    assert.ok(result.problems.some(problem => problem.startsWith('No repository section for example-org/my%20project/widgets')));
    assert.equal(result.legacy ?? null, null);
    assert.equal(result.ok, false);
  }
});

test('a lone project/name legacy key is still reported as ambiguous, never offered for a move', t => {
  const { repo, env } = legacyWorkspace(t, { 'My%20Project/Widgets': sectionOf('b') });
  const result = check(repo, env);
  assert.ok(result.problems.some(problem => problem.startsWith('Ambiguous legacy profile My%20Project/Widgets.')));
  assert.ok(result.problems.some(problem => problem.startsWith('No repository section for example-org/my%20project/widgets')));
  assert.equal(result.legacy ?? null, null);
});

const loadProfilesOf = async () => (await import('./preflight.mjs')).loadProfiles;
const SLUG = 'example-org/my%20project/widgets';

test('a legacy key with a malformed percent escape matches in any letter case, and a plain key beside it does not', async t => {
  const origin = 'https://dev.azure.com/example-org/My%20Project/_git/100%25';
  for (const stored of ['_git/100%', '_GIT/100%']) {
    const { repo, env } = legacyWorkspace(t, { [stored]: sectionOf('old') }, { origin });
    const found = check(repo, env).legacy;
    assert.equal(found?.from, stored);
    assert.equal(found.to, 'example-org/my%20project/100%25');
  }
  const { repo, env } = legacyWorkspace(t, { '_git/100%zz': sectionOf('other') }, { origin });
  assert.equal(check(repo, env).legacy, null);
});

test('loadProfiles does not throw for a profile with no repos or no profile file, and offers no move', async t => {
  const loadProfiles = await loadProfilesOf();
  const noRepos = legacyWorkspace(t, null, { raw: JSON.stringify(completeMachine) });
  const bare = loadProfiles(noRepos.repo, noRepos.env);
  assert.equal(bare.legacy, undefined);
  assert.equal(bare.repoProfile, undefined);
  assert.deepEqual(bare.problems, []);
  const missing = legacyWorkspace(t, {});
  unlinkSync(missing.profilePath);
  const none = loadProfiles(missing.repo, missing.env);
  assert.equal(none.machine, undefined);
  assert.deepEqual(none.problems, []);
});

test('a new-style key of another organization is ambiguous only beside the old key', async t => {
  const loadProfiles = await loadProfilesOf();
  const alone = legacyWorkspace(t, { 'other-org/alpha/widgets': sectionOf('alpha'), 'acme/other': sectionOf('x') });
  const lone = loadProfiles(alone.repo, alone.env);
  assert.deepEqual(lone.problems, []);
  assert.equal(lone.legacy, undefined);
  const beside = legacyWorkspace(t, { '_git/Widgets': sectionOf('a'), 'other-org/alpha/widgets': sectionOf('alpha') });
  const both = loadProfiles(beside.repo, beside.env);
  assert.equal(both.legacy, undefined);
  assert.deepEqual(both.problems, [`Ambiguous legacy profile _git/Widgets, other-org/alpha/widgets. Confirm the repository with the owner and explicitly save its gates and required pipelines under ${SLUG} before starting a story.`]);
});

test('a key that is not a three-part key with the same last segment never joins the old key as a candidate', async t => {
  const loadProfiles = await loadProfilesOf();
  const origin = 'https://dev.azure.com/example-org/My%20Project/_git/undefined';
  const { repo, env } = legacyWorkspace(t, { '_git/undefined': sectionOf('a'), 'Other/x': sectionOf('b'), solo: sectionOf('c') }, { origin });
  const result = loadProfiles(repo, env);
  assert.equal(result.legacy?.from, '_git/undefined');
  assert.equal(result.problems.length, 1);
  assert.doesNotMatch(result.problems[0], /Ambiguous/);
  const lone = legacyWorkspace(t, { 'Other/x': sectionOf('b') }, { origin });
  assert.deepEqual(loadProfiles(lone.repo, lone.env).problems, []);
});

test('a legacy section that is null or has no gates or required pipelines gives empty ones', async t => {
  const loadProfiles = await loadProfilesOf();
  for (const section of [null, {}]) {
    const { repo, env } = legacyWorkspace(t, { '_git/Widgets': section });
    const { legacy } = loadProfiles(repo, env);
    assert.deepEqual(legacy, { from: '_git/Widgets', to: SLUG, gates: {}, requiredPipelines: [] });
  }
});

test('profiles with no matching key report no ambiguity', async t => {
  const loadProfiles = await loadProfilesOf();
  const { repo, env } = legacyWorkspace(t, { 'acme/other': sectionOf('x') });
  assert.deepEqual(loadProfiles(repo, env).problems, []);
});

test('migrate defaults to the repository in the current folder', async t => {
  const { repo, profilePath, env } = legacyWorkspace(t, { '_git/Widgets': sectionOf('old') });
  const migrate = await migrateOf();
  const before = process.cwd();
  process.chdir(repo);
  try {
    assert.equal(migrate(undefined, env).to, SLUG);
  } finally {
    process.chdir(before);
  }
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(profilePath, 'utf8')).repos), [SLUG]);
});

test('migrate names the slug and joins the problems with one space when there is no single section', async t => {
  const loadProfiles = await loadProfilesOf();
  const { repo, env } = legacyWorkspace(t, { '_git/Widgets': sectionOf('a'), 'My%20Project/Widgets': sectionOf('b') });
  const migrate = await migrateOf();
  const { problems } = loadProfiles(repo, env);
  assert.ok(problems.length >= 1);
  assert.throws(() => migrate(repo, env), error => {
    assert.equal(error.message, [`There is no single legacy profile section to move to ${SLUG}.`, ...problems].join(' '));
    return true;
  });
});

test('the migrate copy is named profile, the ISO time without colons, and .json', async t => {
  const { repo, home, env } = legacyWorkspace(t, { '_git/Widgets': sectionOf('old') });
  const migrate = await migrateOf();
  const name = basename(migrate(repo, env).backup);
  assert.doesNotMatch(name, /:/);
  assert.match(name, /^profile\.\d{4}-\d{2}-\d{2}T\d{6}\.\d{3}Z\.json$/);
  assert.deepEqual(onlyProfile(home), [name, 'profile.json'].sort());
});

test('the check mode is accepted, and no mode, an empty mode or an unknown mode print usage and exit 2', t => {
  const { repo, env } = legacyWorkspace(t, { 'acme/other': sectionOf('x') });
  const accepted = run('check', repo, env);
  assert.notEqual(accepted.status, 2);
  assert.doesNotMatch(accepted.stderr, /Usage/);
  for (const args of [[], [''], ['bogus']]) {
    const refused = spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8' });
    assert.equal(refused.status, 2, JSON.stringify(args));
    assert.match(refused.stderr, /^Usage: node preflight\.mjs detect/);
  }
});

test('setup text, schema and ADR describe the move and why the key stays encoded', () => {
  const read = path => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8').replaceAll('\r\n', '\n');
  const skill = read('../SKILL.md');
  assert.ok(skill.includes('repos["<repo.slug>"]'));
  assert.equal(skill.includes('repos["owner/name"]'), false);
  assert.equal(skill.includes('Leave the old entry in place'), false);
  assert.ok(skill.includes('When `check` reports a legacy profile section that matches instead, follow the legacy step in 3. Save before anything else.'));
  assert.ok(skill.includes('If check reports a legacy profile section that matches, show the owner the old key, the new key and the gates and required pipelines in check\'s `legacy`, and say the old key may also have served another repository of that name; on their yes run the `migrate` command check names. It keeps a copy of `profile.json` beside it and moves the section unchanged. If check reports an ambiguous legacy profile, confirm the mapping with the owner before saving the section under the new key by hand.'));
  assert.ok(skill.includes('The key keeps the remote\'s URL encoding, such as `%20` for a space: it matches the remote, profiles saved since then need no second move, and it has no spaces to quote on a command line.'));
  const schema = read('../assets/profile.schema.json');
  assert.ok(schema.includes('URL-encoded as in the remote'));
  assert.equal(schema.includes('keyed by owner/name'), false);
  const adrFolder = fileURLToPath(new URL('../../../docs/adr/', import.meta.url));
  const adr = readdirSync(adrFolder).filter(name => /^\d{4}-.*\.md$/.test(name)).map(name => read('../../../docs/adr/' + name))
    .find(text => text.includes('A legacy Azure DevOps section moves only on the owner\'s yes'));
  assert.ok(adr, 'an ADR with that title exists');
  assert.match(adr, /`migrate`/);
  assert.match(adr, /preflight\.mjs/);
});

const oldResources = ['localhost:9999 (old machine port)'];
const oldEnvironment = 'old machine-wide environment';
const newResources = ['localhost:4444 (repository port)'];
const newEnvironment = 'repository environment';
const movedFields = [['sharedResources', 'Shared resources', 12], ['defaultVerificationEnvironment', 'Verification environment', 13]];
const without = (object, ...keys) => Object.fromEntries(Object.entries(object).filter(([name]) => !keys.includes(name)));
const movedRepo = without(completeRepo, 'sharedResources', 'defaultVerificationEnvironment');

test('PROFQ-1 criterion 1: the machine questions are 1 to 9 with Missing components at 8, the repository questions 1 to 14', t => {
  const { repo, env } = workspace(t, { machineProfile: completeMachine, repoEntry: completeRepo });
  const { json } = run('answers', repo, env);
  assert.deepEqual(json.machine.map(row => [row.question, row.field]), [
    [1, 'ownerName'], [2, 'crossModelReviewAuthorized'], [3, 'implementationLevel'], [4, 'reviewRoundLimit'],
    [5, 'beforeAndAfter'], [6, 'architectureDiagram'], [7, 'models'], [7, 'phaseTiers'], [8, 'declinedComponents'], [9, 'replacementSkills'],
  ]);
  assert.deepEqual(rowOf(json.repository, 'sharedResources'), { question: 12, name: 'Shared resources', field: 'sharedResources', answered: true, value: [] });
  assert.deepEqual(rowOf(json.repository, 'defaultVerificationEnvironment'), { question: 13, name: 'Verification environment', field: 'defaultVerificationEnvironment', answered: true, value: 'localhost' });
});

test('PROFQ-1 criterion 1: answers names the cross-model sharing, before and after and architecture diagram rows', t => {
  const { repo, env } = workspace(t, { machineProfile: completeMachine, repoEntry: completeRepo });
  const { machine: rows } = run('answers', repo, env).json;
  assert.deepEqual(
    ['crossModelReviewAuthorized', 'beforeAndAfter', 'architectureDiagram'].map(field => rowOf(rows, field).name),
    ['Cross-model sharing', 'Before and after', 'Architecture diagram']);
});

test('PROFQ-1 criterion 2: a repository without the moved fields is asked repository questions 12 and 13 and still passes', t => {
  const { repo, env } = workspace(t, { machineProfile: completeMachine, repoEntry: movedRepo });
  const result = check(repo, withInstalledComponents(t, env));
  assert.equal(result.ok, true);
  assert.deepEqual(result.problems, []);
  for (const [field, name, number] of movedFields) {
    assert.deepEqual(result.warnings.filter(warning => warning.includes(`(${field})`)),
      [`The profile has no answer for the ${name} question (${field}). Ask ai-sdlc-setup repository question ${number}.`]);
  }
});

test('PROFQ-1 criterion 2: the warning quotes an old machine-wide answer that is not empty', t => {
  const { repo, env } = workspace(t, { machineProfile: { ...completeMachine, sharedResources: oldResources, defaultVerificationEnvironment: oldEnvironment }, repoEntry: movedRepo });
  const result = check(repo, env);
  assert.equal(result.ok, true);
  for (const [field, value] of [['sharedResources', oldResources], ['defaultVerificationEnvironment', oldEnvironment]]) {
    const warning = result.warnings.find(line => line.includes(`(${field})`)) ?? '';
    assert.ok(warning.endsWith(` The profile's old machine-wide answer was ${JSON.stringify(value)}; offer it.`), warning);
  }
});

test('PROFQ-1 criterion 2: an empty old answer is not quoted, and an empty new answer counts as answered', t => {
  const emptyOld = workspace(t, { machineProfile: { ...completeMachine, sharedResources: [], defaultVerificationEnvironment: '' }, repoEntry: movedRepo });
  const warnings = check(emptyOld.repo, emptyOld.env).warnings.filter(warning => /\((sharedResources|defaultVerificationEnvironment)\)/.test(warning));
  assert.equal(warnings.length, 2);
  for (const warning of warnings) assert.doesNotMatch(warning, /old machine-wide/);

  const emptyNew = workspace(t, { machineProfile: completeMachine, repoEntry: { ...completeRepo, sharedResources: [], defaultVerificationEnvironment: '' } });
  const result = check(emptyNew.repo, emptyNew.env);
  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.unanswered, []);
});

test('PROFQ-1 criterion 2: null for a moved field is a schema problem, not an unanswered question', t => {
  for (const [field] of movedFields) {
    const { repo, env } = workspace(t, { machineProfile: completeMachine, repoEntry: { ...completeRepo, [field]: null } });
    const result = check(repo, env);
    assert.match(result.problems.join('\n'), new RegExp(`${field} must be`), field);
    assert.deepEqual(result.unanswered, [], field);
  }
});

test('PROFQ-1 criterion 3: check prints the moved values under repo, from that repository, and never the old ones', t => {
  const { repo, env } = workspace(t, {
    machineProfile: { ...completeMachine, sharedResources: oldResources, defaultVerificationEnvironment: oldEnvironment },
    repoEntry: { ...completeRepo, sharedResources: newResources, defaultVerificationEnvironment: newEnvironment },
  });
  const result = check(repo, env);
  assert.deepEqual(result.problems, []);
  assert.deepEqual([result.repo.sharedResources, result.repo.defaultVerificationEnvironment], [newResources, newEnvironment]);
  assert.equal('sharedResources' in result, false);
  assert.equal('defaultVerificationEnvironment' in result, false);
  assert.doesNotMatch(JSON.stringify(result), /old machine/);

  const unsaved = workspace(t, { machineProfile: { ...completeMachine, sharedResources: oldResources, defaultVerificationEnvironment: oldEnvironment }, repoEntry: movedRepo });
  const fallback = check(unsaved.repo, unsaved.env);
  assert.deepEqual([fallback.repo.sharedResources, fallback.repo.defaultVerificationEnvironment], [[], '']);
  const { warnings, ...rest } = fallback;
  assert.doesNotMatch(JSON.stringify(rest), /old machine-wide environment|old machine port/);
});

for (const field of ['beforeAndAfter', 'architectureDiagram']) {
  test(`PROFQ-1 criterion 4: ${field} is auto when missing or saved as ask, and as saved otherwise`, t => {
    for (const [saved, printed] of [[undefined, 'auto'], ['ask', 'auto'], ['auto', 'auto'], ['always', 'always'], ['never', 'never']]) {
      const profile = without(completeMachine, field);
      const { repo, env } = workspace(t, { machineProfile: saved ? { ...profile, [field]: saved } : profile, repoEntry: completeRepo });
      const result = check(repo, env);
      assert.deepEqual(result.problems, [], String(saved));
      assert.equal(result[field], printed, String(saved));
      const row = rowOf(run('answers', repo, env).json.machine, field);
      assert.deepEqual([row.answered, row.value], saved ? [true, printed] : [false, null], String(saved));
    }
  });

  test(`PROFQ-1 criterion 4: ${field} null or unknown is a schema problem`, t => {
    for (const saved of [null, 'sometimes']) {
      const { repo, env } = workspace(t, { machineProfile: { ...completeMachine, [field]: saved }, repoEntry: completeRepo });
      assert.match(check(repo, env).problems.join('\n'), new RegExp(`${field} must be one of`), String(saved));
    }
  });
}

test('PROFQ-1 criterion 5: a profile saved before this story, with every old field and ask twice, has no problems', t => {
  const old = {
    ...machine, sharedResources: oldResources, defaultVerificationEnvironment: oldEnvironment, implementationLevel: 'full', reviewRoundLimit: 3,
    beforeAndAfter: 'ask', architectureDiagram: 'ask', workerPermissions: 'unrestricted', models: {},
  };
  const { repo, env } = workspace(t, { machineProfile: old, repoEntry: movedRepo });
  const result = check(repo, env);
  assert.deepEqual(result.problems, []);
  assert.deepEqual([result.beforeAndAfter, result.architectureDiagram], ['auto', 'auto']);
});

test('PROFQ-1 criterion 4: answers prints a free-text ask as saved', t => {
  const { repo, env } = workspace(t, {
    machineProfile: { ...completeMachine, ownerName: 'ask' },
    repoEntry: { ...completeRepo, defaultVerificationEnvironment: 'ask', specDir: 'ask' },
  });
  const { json } = run('answers', repo, env);
  assert.equal(rowOf(json.machine, 'ownerName').value, 'ask');
  assert.equal(rowOf(json.repository, 'defaultVerificationEnvironment').value, 'ask');
  assert.equal(rowOf(json.repository, 'specDir').value, 'ask');
});

const userFolders = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };

function skillsWorkspace(t, { mine, repos, harness = 'claude-code', installed = [] } = {}) {
  const space = workspace(t, {
    machineProfile: mine === undefined ? machine : { ...machine, replacementSkills: mine },
    repoEntry: repos === undefined ? repoProfile({}) : { ...repoProfile({}), replacementSkills: repos },
  });
  const user = join(space.repo, '..', 'user');
  mkdirSync(user);
  const restore = () => {
    for (const [name, value] of Object.entries(userFolders)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
  t.after(restore);
  Object.assign(process.env, { HOME: user, USERPROFILE: user });
  const env = { ...space.env, HOME: user, USERPROFILE: user, CLAUDE_CONFIG_DIR: join(user, 'claude-config') };
  delete env.CODEX_HOME;
  const skills = folders(row(harness), user, env).skills;
  for (const name of installed) {
    mkdirSync(join(skills, name), { recursive: true });
    writeFileSync(join(skills, name, 'SKILL.md'), '# ' + name);
  }
  const run = (asked = harness) => check(space.repo, env, checkout, asked === null ? null : row(asked));
  const entry = name => ({ skill: name, path: join(skills, name, 'SKILL.md') });
  return { ...space, env, skills, run, entry };
}

const warningsAdded = (t, result, options = {}) => {
  const before = skillsWorkspace(t, { ...options, mine: undefined, repos: undefined }).run(options.asked);
  assert.deepEqual(result.nextSteps, before.nextSteps, 'a replacement warning asks for nothing to be installed');
  return result.warnings.filter(warning => !before.warnings.includes(warning));
};

const phaseKeys = ['planInterview', 'testFirst', 'implementation', 'review', 'beforeAndAfter', 'diagram'];

test('SKILLS-29 criterion 1: with nothing declared, check returns no replacements', t => {
  for (const mine of [undefined, {}, { review: null }]) {
    const space = skillsWorkspace(t, { mine });
    const result = space.run();
    assert.deepEqual(result.replacements, {}, JSON.stringify(mine));
    assert.deepEqual(warningsAdded(t, result), []);
  }
});

for (const harness of Object.values(harnesses).map(entry => entry.id)) {
  test(`SKILLS-29 criterion 2: an installed machine declaration is found in the ${harness} skills folder`, t => {
    const mine = Object.fromEntries(phaseKeys.map(key => [key, 'My_' + key + '.v2']));
    const space = skillsWorkspace(t, { mine, harness, installed: Object.values(mine) });
    const result = space.run();
    assert.deepEqual(result.problems, []);
    assert.deepEqual(result.replacements, Object.fromEntries(phaseKeys.map(key => [key, space.entry(mine[key])])));
    assert.deepEqual(warningsAdded(t, result, { harness }), []);
  });
}

test('SKILLS-29 criterion 2: the check command run with a harness reports the replacement under CLAUDE_CONFIG_DIR', t => {
  const space = skillsWorkspace(t, { mine: { review: 'my-review' }, installed: ['my-review'] });
  assert.equal(space.skills, join(space.env.CLAUDE_CONFIG_DIR, 'skills'));
  const ran = spawnSync(process.execPath, [script, 'check', space.repo, 'Claude Code'], { env: space.env, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(ran.stdout).replacements, { review: space.entry('my-review') });
});

test('SKILLS-29 criterion 3: the repository wins phase by phase, and null or a bad value there gives the factory default', t => {
  const space = skillsWorkspace(t, {
    mine: { planInterview: 'mine-plan', testFirst: 'mine-test', implementation: 'mine-build', review: 'mine-review', diagram: 'mine-draw' },
    repos: { testFirst: 'team-test', implementation: null, review: 'not-installed', diagram: 'a/b', beforeAndAfter: 'team-shots' },
    installed: ['mine-plan', 'mine-test', 'mine-build', 'mine-review', 'mine-draw', 'team-test', 'team-shots'],
  });
  const result = space.run();
  assert.equal(result.ok, true);
  assert.deepEqual(result.replacements, { planInterview: space.entry('mine-plan'), testFirst: space.entry('team-test'), beforeAndAfter: space.entry('team-shots') });
  const added = warningsAdded(t, result);
  assert.equal(added.length, 2, added.join('\n'));
  assert.ok(added.some(warning => warning.includes('review') && warning.includes('not-installed')), added.join('\n'));
  assert.ok(added.some(warning => warning.includes('diagram') && warning.includes('a/b')), added.join('\n'));
});

const refused = [
  ['a skill that is not installed', 'implementation', 'absent-skill'],
  ['a folder without SKILL.md', 'implementation', 'hollow'],
  ['a SKILL.md that is a folder', 'implementation', 'folder-doc'],
  ['a SKILL.md that links to a folder', 'implementation', 'linked-folder-doc'],
  ['a factory skill', 'implementation', 'grill-me'],
  ['a factory skill in another case', 'implementation', 'Grill-Me'],
  ['a path', 'implementation', 'nested/skill'],
  ['a single dot', 'implementation', '.'],
  ['two dots', 'implementation', '..'],
  ['a wildcard', 'implementation', '*'],
  ['a name that starts with a hyphen', 'implementation', '-lead'],
  ['an empty value', 'implementation', ''],
  ['a number', 'implementation', 42],
  ['an unknown phase', 'publishing', 'my-skill'],
  ['an unknown phase named like an object member', 'constructor', 'my-skill'],
];

for (const [what, phase, value] of refused) {
  for (const scope of ['machine', 'repository']) {
    test(`SKILLS-29 criterion 4: ${what} in the ${scope} map gets one warning and the default`, t => {
      const declared = { [phase]: value };
      const space = skillsWorkspace(t, {
        [scope === 'machine' ? 'mine' : 'repos']: declared,
        installed: ['grill-me', 'nested/skill', '-lead', 'my-skill'],
      });
      mkdirSync(join(space.skills, 'hollow'), { recursive: true });
      mkdirSync(join(space.skills, 'folder-doc', 'SKILL.md'), { recursive: true });
      mkdirSync(join(space.skills, 'linked-folder-doc'), { recursive: true });
      symlinkSync(join(space.skills, 'hollow'), join(space.skills, 'linked-folder-doc', 'SKILL.md'), 'junction');
      writeFileSync(join(space.skills, 'SKILL.md'), 'not a skill');
      writeFileSync(join(space.skills, '..', 'SKILL.md'), 'not a skill');
      const result = space.run();
      assert.equal(result.ok, true);
      assert.deepEqual(result.replacements, {});
      const added = warningsAdded(t, result);
      assert.equal(added.length, 1, added.join('\n'));
      assert.ok(added[0].includes(phase), added[0]);
      assert.ok(added[0].includes(String(value)), added[0]);
      assert.match(added[0], /default/i);
    });
  }
}

test('SKILLS-29 criterion 2: a SKILL.md that links to a file is accepted', t => {
  const space = skillsWorkspace(t, { mine: { review: 'linked-skill' } });
  const target = join(space.repo, '..', 'shared-skill.md');
  writeFileSync(target, '# linked-skill');
  mkdirSync(join(space.skills, 'linked-skill'), { recursive: true });
  try {
    symlinkSync(target, join(space.skills, 'linked-skill', 'SKILL.md'), 'file');
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    return t.skip('the OS refuses to create file symlinks');
  }
  const result = space.run();
  assert.deepEqual(result.replacements, { review: space.entry('linked-skill') });
  assert.deepEqual(warningsAdded(t, result), []);
});

test('SKILLS-29 criterion 4: a skill name the file system cannot look up gets one warning and the default, not a failed check', t => {
  const long = 'x'.repeat(40000);
  const space = skillsWorkspace(t, { mine: { implementation: long, review: 'my-review' }, installed: ['my-review'] });
  const result = space.run();
  assert.equal(result.ok, true);
  assert.deepEqual(result.replacements, { review: space.entry('my-review') });
  const added = warningsAdded(t, result);
  assert.equal(added.length, 1);
  assert.ok(added[0].includes('implementation'));
  assert.ok(added[0].includes(long));
  assert.match(added[0], /default is used/i);
});

test('SKILLS-29 criterion 4: without a harness argument each declaration warns that it was not looked up', t => {
  const space = skillsWorkspace(t, { mine: { review: 'my-review', diagram: 'my-draw' }, installed: ['my-review', 'my-draw'] });
  const result = space.run(null);
  assert.equal(result.ok, true);
  assert.deepEqual(result.replacements, {});
  const added = warningsAdded(t, result, { asked: null });
  assert.equal(added.length, 2, added.join('\n'));
  for (const [phase, name] of [['review', 'my-review'], ['diagram', 'my-draw']]) {
    assert.ok(added.some(warning => warning.includes(phase) && warning.includes(name) && /harness/i.test(warning) && /default/i.test(warning)), added.join('\n'));
  }
});

test('SKILLS-29: a harness row from an older Command Center, with no skills folder, does not fail the check', t => {
  const older = { ...row('claude-code'), skillsFolder: undefined };
  const bare = skillsWorkspace(t);
  const nothing = check(bare.repo, bare.env, checkout, older);
  assert.deepEqual([nothing.ok, nothing.problems, nothing.replacements], [true, [], {}]);
  const space = skillsWorkspace(t, { mine: { review: 'my-review' }, installed: ['my-review'] });
  const result = check(space.repo, space.env, checkout, older);
  assert.deepEqual([result.ok, result.problems, result.replacements], [true, [], {}]);
  const added = result.warnings.filter(warning => !nothing.warnings.includes(warning));
  assert.equal(added.length, 1, added.join('\n'));
  assert.match(added[0], /review.*older Command Center.*default/i);
  assert.doesNotMatch(added[0], /without a harness/);
});

test('SKILLS-29 criterion 5: replacementSkills that is a string or an array fails the check', t => {
  for (const bad of ['my-review', ['my-review']]) {
    for (const scope of ['mine', 'repos']) {
      const result = skillsWorkspace(t, { [scope]: bad }).run();
      assert.equal(result.ok, false);
      assert.match(result.problems.join('\n'), /replacementSkills must be (an )?object/);
    }
  }
});

test('SKILLS-29: the schema takes any entry in replacementSkills, and the example profile shows the field', () => {
  const odd = { publishing: 'x', review: 42, diagram: '*', testFirst: null };
  assert.deepEqual(validate({ ...machine, replacementSkills: odd, repos: { 'acme/widgets': { gates: {}, replacementSkills: odd } } }, asset('profile.schema.json')), []);
  const example = asset('profile.example.json');
  assert.ok('replacementSkills' in example || Object.values(example.repos ?? {}).some(entry => 'replacementSkills' in entry));
});

test('SKILLS-29 criterion 6: factorySkills lists the skills the repository ships', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const shipped = readdirSync(root).filter(name => existsSync(join(root, name, 'SKILL.md')));
  assert.deepEqual([...(preflightExports.factorySkills ?? [])].sort(), shipped.sort());
});

test('SKILLS-29 criterion 7: answers shows the replacement rows and never counts them as unanswered', t => {
  const unset = workspace(t, { machineProfile: completeMachine, repoEntry: completeRepo });
  const saved = workspace(t, {
    machineProfile: { ...completeMachine, replacementSkills: { review: 'my-review' } },
    repoEntry: { ...completeRepo, replacementSkills: { review: null } },
  });
  for (const [space, mine, theirs] of [[unset, {}, {}], [saved, { review: 'my-review' }, { review: null }]]) {
    const { json } = run('answers', space.repo, space.env);
    assert.deepEqual(rowOf(json.machine, 'replacementSkills'), { question: 9, name: 'Replacement skills', field: 'replacementSkills', answered: true, value: mine });
    assert.deepEqual(rowOf(json.repository, 'replacementSkills'), { question: 14, name: 'Replacement skills', field: 'replacementSkills', answered: true, value: theirs });
    assert.deepEqual(check(space.repo, space.env).unanswered.filter(entry => entry.field === 'replacementSkills'), []);
  }
});
