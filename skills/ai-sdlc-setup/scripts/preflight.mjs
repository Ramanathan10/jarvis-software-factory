#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const assets = fileURLToPath(new URL('../assets/', import.meta.url));
const schema = name => JSON.parse(readFileSync(join(assets, name), 'utf8'));

export const phaseTiers = {
  scout: 'standard', planning: 'deep', testing: 'standard', red: 'standard', building: 'standard', gates: 'standard',
  mutation: 'standard', review: 'deep', comparison: 'standard', diagram: 'standard', publishing: 'standard',
  ci: 'standard', retro: 'standard', lessons: 'standard', 'pr-review': 'standard', coordinator: 'standard',
};

export const profileHome = (env = process.env) => env.AI_SDLC_HOME || join(homedir(), '.ai-sdlc');

const typeOf = value => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value);

export const factorySkills = [
  'adversarial-code-review', 'ai-sdlc', 'ai-sdlc-setup', 'before-and-after', 'diagram-design', 'explainer', 'greploop',
  'grill-me', 'jarvis', 'learnings', 'ponytail', 'pull-request', 'self-improvement',
];
const replaceablePhases = ['planInterview', 'testFirst', 'implementation', 'review', 'beforeAndAfter', 'diagram'];
const skillName = /^[a-z0-9][\w.-]*$/i;

function replacementProblem(phase, name, skills, harness) {
  if (!replaceablePhases.includes(phase)) return 'that phase cannot be replaced';
  if (typeof name !== 'string' || !skillName.test(name)) return 'it is not a skill folder name';
  if (factorySkills.includes(name.toLowerCase())) return 'it is a factory skill';
  if (!skills) return harness ? 'an older Command Center names no skills folder for this harness' : 'it was not looked up without a harness';
  try {
    if (statSync(join(skills, name, 'SKILL.md')).isFile()) return null;
  } catch {
  }
  return `it is not installed in ${skills}`;
}

function replacementSkills(machine, repoProfile, env, harness) {
  const declared = section => (typeOf(section?.replacementSkills) === 'object' ? section.replacementSkills : {});
  const skills = harness?.skillsFolder?.(env);
  const replacements = {};
  const warnings = [];
  for (const [phase, name] of Object.entries({ ...declared(machine), ...declared(repoProfile) })) {
    if (name === null) continue;
    const problem = replacementProblem(phase, name, skills, harness);
    if (problem) warnings.push(`The replacement skill ${JSON.stringify(name)} for ${phase} is not used, because ${problem}. The default is used.`);
    else replacements[phase] = { skill: name, path: join(skills, name, 'SKILL.md') };
  }
  return { replacements, warnings };
}

export function validate(value, rules, at = 'profile') {
  if (rules.enum) return rules.enum.includes(value) ? [] : [`${at} must be one of ${JSON.stringify(rules.enum)}`];
  const types = [rules.type ?? []].flat();
  if (types.length && !types.includes(typeOf(value))) return [`${at} must be ${types.join(' or ')}`];
  const problems = [];
  if (typeof value === 'string' && value.length < (rules.minLength ?? 0)) problems.push(`${at} must not be empty`);
  if (typeOf(value) === 'array' && rules.items) value.forEach((item, i) => problems.push(...validate(item, rules.items, `${at}[${i}]`)));
  if (typeOf(value) === 'object') {
    for (const key of rules.required ?? []) if (!(key in value)) problems.push(`${at}.${key} is missing`);
    for (const [key, item] of Object.entries(value)) {
      const rule = rules.properties?.[key] ?? rules.additionalProperties;
      if (rule === false) problems.push(`${at}.${key} is not a known field`);
      else if (rule && rule !== true) problems.push(...validate(item, rule, `${at}.${key}`));
    }
  }
  return problems;
}

export function onPath(command, env = process.env) {
  const extensions = process.platform === 'win32' ? ['', ...(env.PATHEXT || '.EXE;.CMD;.BAT').split(';')] : [''];
  return (env.PATH || env.Path || '').split(delimiter).filter(Boolean)
    .some(dir => extensions.some(ext => existsSync(join(dir, command + ext))));
}

function git(repo, ...args) {
  try {
    return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

function azureSlug(remote) {
  let url;
  try {
    url = new URL(remote.replace(/^(?:[^/@]+@)?(ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com):v3\//i, 'ssh://$1/v3/'));
  } catch {
    return;
  }
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.replace(/\/$/, '').split('/').slice(1);
  if (host === 'ssh.dev.azure.com' || host === 'vs-ssh.visualstudio.com') {
    if (parts.shift() !== 'v3') return null;
  } else {
    if (host.endsWith('.visualstudio.com')) {
      if (parts[0]?.toLowerCase() === 'defaultcollection') parts.shift();
      parts.unshift(host.split('.')[0]);
    } else if (host !== 'dev.azure.com') return;
    if (parts.at(-2)?.toLowerCase() !== '_git') return null;
    parts.splice(-2, 1);
    if (parts.length === 2) parts.push(parts[1]);
  }
  if (parts.length !== 3 || parts.some(part => !part)) return null;
  try {
    return parts.map(part => encodeURIComponent(decodeURIComponent(part).toLowerCase())).join('/');
  } catch {
    return null;
  }
}

export function repoSlug(repo) {
  const remote = git(repo, 'remote', 'get-url', 'origin').replace(/\/$/, '').replace(/\.git$/, '');
  const azure = azureSlug(remote);
  if (azure !== undefined) return azure;
  const match = remote.match(/[/:]([^/:]+\/[^/]+)$/);
  if (match && /^_git\//i.test(match[1])) return null;
  return match ? match[1] : basename(resolve(repo));
}

function readJson(path, problems, label) {
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    problems.push(`${label} at ${path} is not valid JSON: ${error.message}`);
    return undefined;
  }
}

const decoded = text => {
  try {
    return decodeURIComponent(text).toLowerCase();
  } catch {
    return text.toLowerCase();
  }
};

export function loadProfiles(repo, env = process.env) {
  const problems = [];
  let legacy;
  const root = git(repo, 'rev-parse', '--show-toplevel') || resolve(repo);
  const slug = repoSlug(root);
  if (slug?.length > 2048) problems.push('The repository key exceeds the story store limit of 2048 characters.');
  const machinePath = join(profileHome(env), 'profile.json');
  const machine = readJson(machinePath, problems, 'Machine profile');
  const repoProfile = slug && machine?.repos?.[slug];
  if (!slug) problems.push('Cannot identify the Azure DevOps organization, project and repository from origin. Check the remote URL. A self-hosted Azure DevOps Server is not supported.');
  else if (!repoProfile && slug.split('/').length === 3) {
    const [, project, name] = slug.split('/');
    const wanted = [decoded('_git/' + name), decoded(project + '/' + name)];
    const keys = Object.keys(machine?.repos ?? {});
    const old = keys.some(key => decoded(key) === wanted[0]);
    const candidates = keys.filter(key => wanted.includes(decoded(key))
      || (old && key.split('/').length === 3 && decoded(key.split('/')[2]) === decoded(name)));
    if (candidates.length === 1 && decoded(candidates[0]) === wanted[0]) {
      const from = candidates[0];
      const section = machine.repos[from];
      legacy = { from, to: slug, gates: section?.gates ?? {}, requiredPipelines: section?.requiredPipelines ?? [] };
      problems.push(`Legacy profile section ${from} matches ${slug}. It may also have served another repository named ${name}. Show the owner its gates and required pipelines, and on their yes run node "${fileURLToPath(import.meta.url)}" migrate "${root}" to move it to ${slug}, then check again.`);
    } else if (candidates.length) problems.push('Ambiguous legacy profile ' + candidates.join(', ') + '. Confirm the repository with the owner and explicitly save its gates and required pipelines under ' + slug + ' before starting a story.');
  }
  const source = repoProfile ? `${machinePath} repos["${slug}"]` : null;
  return { root, slug, machinePath, machine, repoProfile, source, problems, legacy };
}

export function migrate(repo = '.', env = process.env) {
  const { slug, machinePath, machine, problems, legacy } = loadProfiles(repo, env);
  if (!legacy) throw new Error([`There is no single legacy profile section to move to ${slug}.`, ...problems].join(' '));
  const backup = join(dirname(machinePath), `profile.${new Date().toISOString().replaceAll(':', '')}.json`);
  writeFileSync(backup, readFileSync(machinePath), { flag: 'wx' });
  const { [legacy.from]: section, ...others } = machine.repos;
  writeFileSync(machinePath, JSON.stringify({ ...machine, repos: { ...others, [slug]: section } }, null, 2) + '\n');
  return { from: legacy.from, to: slug, backup, gates: legacy.gates, requiredPipelines: legacy.requiredPipelines };
}

function toolProblem(subject, command, root, env) {
  const tool = command.trim().split(/\s+/)[0];
  if (!tool) return `${subject} has an empty command`;
  const local = /[\\/]/.test(tool);
  const found = local ? existsSync(isAbsolute(tool) ? tool : join(root, tool)) : onPath(tool, env);
  return found ? null : `${subject} needs "${tool}", which was not found${local ? ' in the repository' : ' on PATH'}`;
}

const commandCenterFiles = {
  console: 'mission-console/jarvis.mjs',
  harnesses: 'adapters/harnesses.mjs',
  launcher: 'command-center/serve.mjs',
  reference: 'mission-console/README.md',
  readiness: 'readiness-sync/check-story.mjs',
};
const holdsCommandCenter = folder => Object.values(commandCenterFiles).every(file => existsSync(join(folder, file)));

export function findCommandCenter(script = realpathSync(fileURLToPath(import.meta.url))) {
  const skills = resolve(script, '../../..');
  return [resolve(skills, '..'), resolve(skills, '../extensions/ai-sdlc-console')].find(holdsCommandCenter) ?? null;
}

function commandCenterProblem(saved, found) {
  if (saved && holdsCommandCenter(saved)) return null;
  const fix = found
    ? `Set it to "${found}", where the Command Center is now.`
    : 'Run "node install.mjs" from the software-factory checkout, then the ai-sdlc-setup skill.';
  return saved ? `commandCenterPath "${saved}" does not hold the Command Center. ${fix}` : `profile.commandCenterPath is not set. ${fix}`;
}

export const DEFAULT_BRANCH_PATTERN = 'story/{id}-{slug}';

export function branchPatternProblem(pattern) {
  for (const placeholder of ['{id}', '{slug}']) if (!pattern.includes(placeholder)) return `must contain ${placeholder}`;
  const fixed = pattern.replaceAll('{id}', '').replaceAll('{slug}', '');
  if (/[{}]/.test(fixed)) return 'may use only the {id} and {slug} placeholders';
  if (/[\s~^:?*[\\]|\.\.|\/\/|^[/-]|[/.]$/.test(pattern)) return 'is not a valid git branch name';
  return null;
}

const list = dir => (existsSync(dir) ? readdirSync(dir) : []);

export function components(root, env = process.env, platform = process.platform) {
  const files = list(root);
  const dotnet = files.some(file => /\.(sln|csproj)$/.test(file));
  const azure = /dev\.azure\.com|visualstudio\.com/.test(git(root, 'remote', 'get-url', 'origin'));
  const local = name => onPath(name, env) || existsSync(join(root, 'node_modules', '.bin', name));
  let dotnetTools = '';
  try { dotnetTools = readFileSync(join(root, '.config', 'dotnet-tools.json'), 'utf8'); } catch {}
  const manager = (win, mac) => ({ win32: `winget install ${win}`, darwin: `brew install ${mac}` })[platform] ?? `install ${mac} with the system package manager`;
  return [
    { name: 'git', kind: 'core', neededFor: 'story worktrees and branches', found: onPath('git', env), install: manager('Git.Git', 'git') },
    azure
      ? { name: 'az', kind: 'core', neededFor: 'opening the pull request', found: onPath('az', env), install: manager('Microsoft.AzureCLI', 'azure-cli') }
      : { name: 'gh', kind: 'core', neededFor: 'opening the pull request', found: onPath('gh', env), install: manager('GitHub.cli', 'gh') },
    dotnet
      ? { name: 'stryker', kind: 'gate', neededFor: 'mutation testing', found: onPath('dotnet-stryker', env) || dotnetTools.includes('dotnet-stryker'), install: 'dotnet tool install --global dotnet-stryker' }
      : { name: 'stryker', kind: 'gate', neededFor: 'mutation testing', found: local('stryker'), install: 'npm install --save-dev @stryker-mutator/core' },
    { name: 'gitleaks', kind: 'gate', neededFor: 'secret scanning', found: onPath('gitleaks', env), install: manager('Gitleaks.Gitleaks', 'gitleaks') },
    { name: 'ffmpeg', kind: 'optional', neededFor: 'screen recordings and rendering video', found: onPath('ffmpeg', env), install: manager('Gyan.FFmpeg', 'ffmpeg') },
    { name: 'hyperframes', kind: 'optional', neededFor: 'explainer videos with the explainer skill', found: local('hyperframes'), install: 'npm install --save-dev hyperframes (in the video project)' },
  ];
}

export function componentSeverity(part) {
  if (part.kind === 'gate') return part.usedBy.length ? 'problem' : null;
  if (part.kind === 'optional' && part.declined) return null;
  return part.name === 'git' ? 'problem' : 'warning';
}

const questions = {
  machine: [
    [1, 'Name', 'ownerName'], [2, 'Cross-model sharing', 'crossModelReviewAuthorized'], [3, 'Implementation level', 'implementationLevel'],
    [4, 'Review round limit', 'reviewRoundLimit'], [5, 'Before and after', 'beforeAndAfter'], [6, 'Architecture diagram', 'architectureDiagram'],
    [7, 'Models', 'models'],
  ],
  repository: [
    ...['test', 'lint', 'typecheck', 'build', 'secrets', 'dependencies', 'staticAnalysis'].map(gate => [1, 'Quick gate', 'gates.' + gate]),
    [1, 'Quick gate', 'checks'], [3, 'Mutation testing', 'gates.mutation'], [4, 'Final gate', 'requiredPipelines'], [5, 'Review bot', 'reviewBot'],
    [6, 'Spec location', 'specDir'], [8, 'Branch naming', 'branchPattern'], [9, 'Worktree folder', 'worktreeRoot'],
    [10, 'Team rules', 'teamRules'], [11, 'Work tracker', 'readiness'],
    [12, 'Shared resources', 'sharedResources'], [13, 'Verification environment', 'defaultVerificationEnvironment'],
  ],
};

const answered = (section, field) => {
  const keys = field.split('.');
  const parent = keys.slice(0, -1).reduce((value, key) => value?.[key], section);
  return typeOf(parent) === 'object' && keys.at(-1) in parent;
};

export function unanswered(machine, repoProfile) {
  const missing = (scope, section) => (section ? questions[scope] : []).filter(([, , field]) => !answered(section, field))
    .map(([question, name, field]) => ({ scope, question, name, field }));
  return [...missing('machine', machine), ...missing('repository', repoProfile)];
}

const unansweredWarning = ({ scope, question, name, field }, machine) =>
  `The profile has no answer for the ${name} question (${field}). Ask ai-sdlc-setup ${scope} question ${question}.`
  + (machine[field]?.length ?` The profile's old machine-wide answer was ${JSON.stringify(machine[field])}; offer it.` : '');

const permissionsOf = machine => machine && (machine.workerPermissions === undefined || machine.workerPermissions === 'unrestricted') ? 'unrestricted' : 'restricted';

const planned = value => value === 'ask' ? 'auto' : value;
const plannedFields = ['beforeAndAfter', 'architectureDiagram'];

export function modelWarning(models, tierOf, harness) {
  if (!harness?.model) return null;
  const inUse = new Set(Object.values(tierOf));
  const missing = ['deep', 'standard'].filter(tier => inUse.has(tier) && !answered(models, `${harness.id}.${tier}`));
  if (!missing.length) return null;
  return `${harness.name} has no model choice recorded for ${missing.join(' and ')}. Ask the owner the ai-sdlc-setup Models question for ${harness.name}; "keep the default" is saved as null.`;
}

export function permissionWarning(permissions, harness) {
  if (harness?.workers !== 'in-app' || harness.permissions || permissions === 'unrestricted') return null;
  return `${harness.name} cannot hold a worker to workerPermissions "restricted": a worker there has the permissions of the Jarvis chat that starts it. Set the app's own approvals, or remove workerPermissions from the profile to accept that.`;
}

const staleMarker = ' is not used when the tracker is ';

const trackerOnly = { none: null, github: ['organization', 'project', 'effortField'], linear: ['organization', 'project', 'effortField'] };

export function staleTrackerWarnings(readiness, slug) {
  if (typeOf(readiness) !== 'object' || !Object.hasOwn(trackerOnly, readiness.tracker)) return [];
  const { tracker } = readiness;
  const message = (subject, removal = 'Remove it') =>
    `repos.${slug}.readiness.${subject}${staleMarker}${tracker}. ${removal}, or change the Work tracker answer (ai-sdlc-setup repository question 11).`;
  const unused = trackerOnly[tracker] ?? Object.keys(readiness).filter(field => field !== 'tracker');
  const stale = unused.filter(field => field in readiness).map(field => message(field));
  if (tracker === 'github' && Array.isArray(readiness.checklist) && readiness.checklist.includes('effortSet')) {
    stale.push(message('checklist entry effortSet', 'Remove that entry from the checklist'));
  }
  return stale;
}

export function nextSteps({ problems, warnings, asks = [], notes = [] }) {
  if (problems.length) return ['Follow the ai-sdlc-setup skill to fix each problem, then run the check again.'];
  const stale = warnings.filter(warning => warning.includes(staleMarker));
  return [
    ...(asks.length ? ['Ask the owner each ai-sdlc-setup question that a warning about an unanswered question or a missing model choice names, such as the Models question, one at a time, and save each answer to the profile.'] : []),
    ...(stale.length ? ['Remove each readiness field or checklist entry a warning names from the profile, or change the Work tracker answer (ai-sdlc-setup repository question 11).'] : []),
    ...(warnings.length > asks.length + stale.length + notes.length ? ['Install each missing component with the owner\'s approval, or record it in declinedComponents so it is not raised again.'] : []),
    'Name a feature or bug to start a story with the ai-sdlc skill.',
    'Say "Be Jarvis" to run several stories in parallel and follow them in the Command Center.',
  ];
}

export function check(repo = '.', env = process.env, found = findCommandCenter(), harness = null) {
  const { root, slug, machinePath, machine, repoProfile, source, problems, legacy } = loadProfiles(repo, env);
  if (!git(root, 'remote', 'get-url', 'origin')) {
    problems.push(`${root} has no "origin" remote. Push the repository to its host and add the remote (git remote add origin <url>) before starting a story.`);
  }
  if (!machine && !problems.some(problem => problem.includes('not valid JSON'))) problems.push(`No profile at ${machinePath}. Run the ai-sdlc-setup skill.`);
  if (machine) problems.push(...validate(machine, schema('profile.schema.json')));
  const centerPath = typeof machine?.commandCenterPath === 'string' ? machine.commandCenterPath : null;
  const centerProblem = machine ? commandCenterProblem(centerPath, found) : null;
  if (centerProblem) problems.push(centerProblem);
  if (!repoProfile && !legacy) problems.push(`No repository section for ${slug} in ${machinePath}. Run the ai-sdlc-setup skill.`);
  const branchPattern = repoProfile?.branchPattern ?? DEFAULT_BRANCH_PATTERN;
  const patternProblem = typeof branchPattern === 'string' && branchPatternProblem(branchPattern);
  if (patternProblem) problems.push(`repos.${slug}.branchPattern ${patternProblem}`);

  const gates = {};
  const skippedGates = [];
  for (const [name, command] of Object.entries(repoProfile?.gates ?? {})) {
    if (typeof command !== 'string') { skippedGates.push(name); continue; }
    gates[name] = command;
    const problem = toolProblem(`gate ${name}`, command, root, env);
    if (problem) problems.push(problem);
  }

  const checks = Object.fromEntries(['quick', 'final'].map(stage => [stage,
    (Array.isArray(repoProfile?.checks) ? repoProfile.checks : []).filter(entry => entry?.stage === stage).map(({ name, command }) => ({ name, command }))]));
  for (const stage of Object.keys(checks)) {
    for (const { name, command } of checks[stage]) {
      if (typeof command !== 'string') continue;
      const problem = toolProblem(`check "${name}" (${stage})`, command, root, env);
      if (problem) problems.push(problem);
    }
  }

  const warnings = [];
  const parts = components(root, env).map(part => ({
    ...part,
    usedBy: Object.keys(gates).filter(name => gates[name].toLowerCase().includes(part.name)),
    declined: machine?.declinedComponents?.includes(part.name) ?? false,
  }));
  for (const part of parts.filter(part => !part.found)) {
    const severity = componentSeverity(part);
    const message = `${part.name} is not installed (${part.neededFor}). Suggested install: ${part.install}`;
    if (severity === 'problem') problems.push(message);
    else if (severity === 'warning') warnings.push(message);
  }

  const tiers = { ...phaseTiers, ...machine?.phaseTiers };
  const open = unanswered(machine, repoProfile);
  const asks = [...open.map(entry => unansweredWarning(entry, machine)), machine && modelWarning(machine.models, tiers, harness)].filter(Boolean);
  const { replacements, warnings: unused } = replacementSkills(machine, repoProfile, env, harness);
  const notes = [machine && permissionWarning(permissionsOf(machine), harness), ...unused].filter(Boolean);
  warnings.push(...asks, ...notes, ...staleTrackerWarnings(repoProfile?.readiness, slug));

  return {
    ok: problems.length === 0,
    problems,
    legacy: legacy ?? null,
    warnings,
    nextSteps: nextSteps({ problems, warnings, asks, notes }),
    unanswered: open,
    components: parts,
    owner: machine?.ownerName ?? null,
    crossModelReviewAuthorized: machine?.crossModelReviewAuthorized === true && repoProfile?.crossModelReviewAuthorized !== false,
    implementationLevel: machine?.implementationLevel ?? 'full',
    reviewRoundLimit: machine?.reviewRoundLimit ?? 3,
    beforeAndAfter: planned(machine?.beforeAndAfter ?? 'auto'),
    architectureDiagram: planned(machine?.architectureDiagram ?? 'auto'),
    workerPermissions: permissionsOf(machine),
    models: machine?.models ?? {},
    phaseTiers: tiers,
    replacements,
    commandCenter: machine && !centerProblem
      ? { path: centerPath, ...Object.fromEntries(Object.entries(commandCenterFiles).map(([name, file]) => [name, join(centerPath, file)])) }
      : null,
    adapters: machine?.adapters ?? {},
    repo: {
      root, slug, profileSource: source, gates, skippedGates, branchPattern,
      worktreeRoot: repoProfile?.worktreeRoot ?? resolve(root, '..', basename(root) + '-worktrees'),
      teamRules: repoProfile?.teamRules ?? [],
      sharedResources: repoProfile?.sharedResources ?? [],
      defaultVerificationEnvironment: repoProfile?.defaultVerificationEnvironment ?? '',
      readiness: repoProfile?.readiness ?? { tracker: 'none' },
      checks,
      requiredPipelines: repoProfile?.requiredPipelines ?? [],
      reviewBot: repoProfile?.reviewBot ?? 'none',
      specDir: repoProfile?.specDir === undefined ? 'docs/specs' : repoProfile.specDir,
    },
  };
}

const valueAt = (section, field) => field.split('.').reduce((value, key) => value?.[key], section) ?? null;

export function answers(repo = '.', env = process.env) {
  const { slug, machinePath, machine, repoProfile, problems } = loadProfiles(repo, env);
  const rows = (scope, section, extras, label) => {
    if (section === undefined) return [];
    if (typeOf(section) !== 'object') {
      problems.push(`${label} is not an object. Run the ai-sdlc-setup skill.`);
      return [];
    }
    return [
      ...questions[scope].map(([question, name, field]) => ({ question, name, field, answered: answered(section, field), value: plannedFields.includes(field) ? planned(valueAt(section, field)) : valueAt(section, field) })),
      ...extras.map(([question, name, field, fallback]) => ({
        question, name, field, answered: true, value: field && field in section ? section[field] : fallback,
      })),
    ].sort((a, b) => a.question - b.question);
  };
  const machineRows = rows('machine', machine, [[7, 'Models', 'phaseTiers', {}], [8, 'Missing components', 'declinedComponents', []], [9, 'Replacement skills', 'replacementSkills', {}]], `Machine profile at ${machinePath}`);
  const repositoryRows = rows('repository', repoProfile, [[2, 'Missing tools', null, null], [7, 'Sharing limit', 'crossModelReviewAuthorized', null], [14, 'Replacement skills', 'replacementSkills', {}]], `repos.${slug}`);
  return { profile: machinePath, slug, problems, machine: machineRows, repository: repositoryRows };
}

function defaultBranch(root) {
  const head = git(root, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD').replace(/^origin\//, '');
  if (head) return head;
  const pushed = ['main', 'master'].filter(name => git(root, 'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${name}`));
  return pushed.length === 1 ? pushed[0] : null;
}

export function detect(repo = '.', env = process.env) {
  const { root, slug, machinePath, machine, source } = loadProfiles(repo, env);
  const files = list(root);
  const has = pattern => files.filter(file => pattern.test(file));
  let scripts = {};
  try { scripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts ?? {}; } catch {}
  const tools = Object.fromEntries(
    ['git', 'gh', 'az', 'npm', 'npx', 'dotnet', 'python', 'gitleaks'].map(tool => [tool, onPath(tool, env)]));
  return {
    node: process.version,
    tools,
    components: components(root, env),
    commandCenterPath: findCommandCenter(),
    profiles: { home: profileHome(env), machineProfile: machinePath, machineProfileExists: Boolean(machine), repoProfileSource: source },
    repo: {
      root, slug,
      remote: git(root, 'remote', 'get-url', 'origin') || null,
      defaultBranch: defaultBranch(root),
      packageScripts: scripts,
      manifests: has(/^(package\.json|pyproject\.toml|requirements.*\.txt|go\.mod|Cargo\.toml|pom\.xml|build\.gradle(\.kts)?|.*\.(sln|csproj))$/),
      lockfiles: has(/^(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|poetry\.lock|uv\.lock|go\.sum|Cargo\.lock)$/),
      strykerConfig: has(/^stryker[.-]conf(ig)?\./),
      scannerConfig: has(/^\.gitleaks\.toml$/),
      ci: [...list(join(root, '.github', 'workflows')).map(file => `.github/workflows/${file}`), ...has(/^(azure-pipelines\.ya?ml|\.gitlab-ci\.yml|Jenkinsfile)$/)],
    },
  };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const [mode, repo = '.', harnessName] = process.argv.slice(2);
  if (mode !== 'detect' && mode !== 'check' && mode !== 'answers' && mode !== 'migrate') {
    console.error('Usage: node preflight.mjs detect [repoDir] | check [repoDir] [harness] | answers [repoDir] | migrate [repoDir]');
    process.exit(2);
  }
  if (mode === 'migrate') {
    try {
      console.log(JSON.stringify(migrate(repo), null, 2));
    } catch (error) {
      console.error(error.message);
      process.exit(1);
    }
    process.exit(0);
  }
  if (mode === 'answers') {
    const result = answers(repo);
    console.log(JSON.stringify(result, null, 2));
    for (const problem of result.problems) console.error(problem);
    if (!result.machine.length && !result.problems.length) console.error(`No profile at ${result.profile}. Run the ai-sdlc-setup skill.`);
    process.exit(result.machine.length && !result.problems.length ? 0 : 1);
  }
  let result = mode === 'detect' ? detect(repo) : check(repo);
  if (mode === 'check' && harnessName) {
    const center = result.commandCenter?.path ?? findCommandCenter();
    try {
      if (!center) throw new Error('the Command Center was not found, so its harnesses cannot be read.');
      const { row } = await import(pathToFileURL(join(center, commandCenterFiles.harnesses)).href);
      result = check(repo, process.env, findCommandCenter(), row(harnessName));
    } catch (error) {
      result.problems.push(`Cannot judge harness "${harnessName}": ${error.message}`);
      result.ok = false;
      result.nextSteps = nextSteps(result);
    }
  }
  console.log(JSON.stringify(result, null, 2));
  if (result.ok === false) process.exit(1);
}
