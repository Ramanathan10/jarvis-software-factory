import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, createReadStream, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { phaseTiers } from '../mission-console/roles.mjs';
import { isMain } from '../mission-console/is-main.mjs';
import { readProfile } from '../mission-console/profile.mjs';
import { readStdin } from '../mission-console/read-stdin.mjs';

const until = (text, pattern) => pattern.exec(text)?.[1]?.trim().replace(/\.$/, '');

function list(folder, recursive = false) {
  try { return readdirSync(folder, { recursive }); } catch { return []; }
}

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return undefined; }
}

const strings = values => [...new Set(values.filter(value => typeof value === 'string' && value))];

function firstDefault(sources, fallback) {
  for (const [from, read] of sources) {
    const model = read();
    if (typeof model === 'string' && model) return { default: model, defaultFrom: from };
  }
  return { default: null, defaultFrom: fallback };
}

function claudeModels({ env = process.env, repository } = {}) {
  const config = env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
  const catalogs = join(config, 'cache', 'model-catalog');
  const names = list(catalogs).filter(file => file.endsWith('-cc.json')).flatMap(file => {
    const catalog = readJson(join(catalogs, file))?.catalog?.config;
    return [...(Array.isArray(catalog?.models) ? catalog.models.map(model => model?.id) : []), ...Object.keys(catalog?.provider_alias_targets ?? {})];
  });
  const settings = [
    ...(repository ? [join(repository, '.claude', 'settings.local.json'), join(repository, '.claude', 'settings.json')] : []),
    join(config, 'settings.json'),
  ];
  return {
    names: strings(names),
    namesFrom: join(catalogs, '*-cc.json'),
    ...firstDefault([
      ['the ANTHROPIC_MODEL environment variable', () => env.ANTHROPIC_MODEL],
      ...settings.map(file => [file, () => readJson(file)?.model]),
    ], "the account's default"),
  };
}

function codexModels({ env = process.env } = {}) {
  const folder = env.CODEX_HOME || join(homedir(), '.codex');
  const cache = join(folder, 'models_cache.json');
  const config = join(folder, 'config.toml');
  const models = readJson(cache)?.models;
  const configured = () => {
    let text = '';
    try { text = readFileSync(config, 'utf8'); } catch {}
    return /^\s*model\s*=\s*(["'])([^"'\n]+)\1/m.exec(text.split(/^\s*\[/m)[0])?.[2];
  };
  return {
    names: strings(Array.isArray(models) ? models.filter(model => model?.visibility !== 'hide').map(model => model?.slug) : []),
    namesFrom: cache,
    ...firstDefault([[config, configured]], "the program's built-in default"),
  };
}

function copilotModels({ env = process.env } = {}) {
  const cache = join(home(env), 'copilot-models.json');
  const models = readJson(cache)?.models;
  return { names: strings(Array.isArray(models) ? models : []), namesFrom: cache, default: null, defaultFrom: "the Jarvis chat's model" };
}

const claudeWorkerTools = 'Agent,Bash,PowerShell,Read,Edit,Write,Glob,Grep,Skill,Monitor,TaskStop,SendMessage,ToolSearch,WebFetch,WebSearch';

export const harnesses = {
  'GitHub Copilot app': {
    id: 'copilot', marker: '.copilot', skills: join('.copilot', 'skills'), install: 'copy',
    extension: join('.copilot', 'extensions', 'ai-sdlc-console'),
    workers: 'in-app', start: 'create_session', message: 'send_session_message',
    model: name => ['kickoff.model', name],
    models: copilotModels,
  },
  Cursor: { id: 'cursor', marker: '.cursor', skills: join('.cursor', 'skills'), install: 'link', workers: 'none' },
  'Claude Code': {
    id: 'claude-code', marker: '.claude', markerEnv: 'CLAUDE_CONFIG_DIR', skills: join('.claude', 'skills'), install: 'link',
    workers: 'command-line',
    command: 'claude',
    start: ({ session }) => ['-p', '--session-id', session],
    message: ({ session }) => ['-p', '--resume', session],
    model: name => ['--model', name],
    env: { CLAUDE_CODE_DISABLE_ADVISOR_TOOL: '1' },
    trim: phase => (phase === 'comparison' ? [] : ['--strict-mcp-config', '--tools', claudeWorkerTools]),
    notes: ["When you start a subagent with the Agent tool, pass run_in_background: false, so the call returns only with the subagent's result. This turn runs headless, and Claude Code stops a background subagent when the turn ends.", "Start a command that can run longer than 10 minutes, such as a whole test or mutation run, with run_in_background: true and a timeout long enough for it, up to 7200000 ms. Claude Code stops a background command at its timeout, which is 10 minutes when you set none."],
    models: claudeModels,
    record: ({ session, env }) => {
      const projects = join(env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects');
      return list(projects).map(project => join(projects, project, session + '.jsonl')).find(file => existsSync(file));
    },
    ran: line => (line.type === 'assistant' && !line.isSidechain && /^[^<]/.test(line.message?.model ?? '')
      ? { model: line.message.model, effort: line.effort } : undefined),
    said: line => (line.type === 'assistant' && !line.isSidechain && /^[^<]/.test(line.message?.model ?? '') && Array.isArray(line.message.content)
      ? line.message.content.filter(part => part.type === 'text').map(part => part.text).join('\n\n') : undefined),
    plainLog: true,
    explain: log => {
      if (/usage limit reached|hit your limit/i.test(log)) {
        const epoch = /usage limit reached\|(\d{9,})/i.exec(log)?.[1];
        const resets = epoch ? new Date(Number(epoch) * 1000).toLocaleString() : until(log, /resets ([^\n]+)/i);
        return { reason: 'Claude Code reached its usage limit' + (resets ? ' (it resets ' + resets + ')' : ''),
          next: 'Wait for the limit to reset, or raise the limit on your Claude plan' };
      }
      if (/failed to authenticate|oauth session expired|invalid api key|please run \/login|not logged in/i.test(log)) {
        return { reason: 'Claude Code is not signed in, or its sign-in has expired', next: 'Run claude in a terminal and sign in again with /login' };
      }
      return undefined;
    },
    permissions: {
      restricted: (tools, readable) => ['--permission-mode', 'acceptEdits', '--allowedTools', ...tools.map(tool => `Bash(${tool} *)`), ...readable.map(readRule)],
      unrestricted: () => ['--permission-mode', 'bypassPermissions'],
    },
  },
  Codex: {
    id: 'codex', marker: '.codex', markerEnv: 'CODEX_HOME', skills: join('.agents', 'skills'), install: 'link',
    workers: 'command-line',
    command: 'codex',
    start: () => ['exec', '--json'],
    message: ({ session }) => ['exec', 'resume', session],
    model: name => ['--model', name],
    models: codexModels,
    record: ({ session, env }) => {
      const sessions = join(env.CODEX_HOME || join(homedir(), '.codex'), 'sessions');
      const file = list(sessions, true).find(name => name.endsWith(session + '.jsonl'));
      return file && join(sessions, file);
    },
    said: line => (line.type === 'response_item' && line.payload?.type === 'message' && line.payload.role === 'assistant' && Array.isArray(line.payload.content)
      ? line.payload.content.filter(part => part.type === 'output_text').map(part => part.text).join('\n\n') : undefined),
    ran: line => (line.type === 'turn_context' && line.payload?.model ? { model: line.payload.model, effort: line.payload.effort } : undefined),
    explain: log => {
      if (/usage limit/i.test(log)) {
        const lifts = until(log, /try again at ([^\n]+)/i);
        return { reason: 'Codex reached its usage limit' + (lifts ? ' until ' + lifts : ''),
          next: lifts ? 'Wait until ' + lifts + ', or add Codex credits' : 'Wait for the limit to lift, or add Codex credits' };
      }
      if (/refresh token|sign in again|not logged in|codex login/i.test(log)) {
        return { reason: 'Codex is not signed in, or its sign-in has expired', next: 'Run codex login in a terminal to sign in again' };
      }
      return undefined;
    },
    promptArgument: '-',
    nativeProgram: (script, arch) => {
      const root = dirname(dirname(script));
      const [name, triple] = arch === 'arm64' ? ['codex-win32-arm64', 'aarch64-pc-windows-msvc'] : ['codex-win32-x64', 'x86_64-pc-windows-msvc'];
      const vendored = holder => join(holder, 'vendor', triple, 'bin', 'codex.exe');
      const places = [join(root, 'node_modules', '@openai', name), join(dirname(root), name), root].map(vendored);
      return { command: places.find(file => existsSync(file)) ?? places.at(-1), env: { CODEX_MANAGED_PACKAGE_ROOT: root, CODEX_MANAGED_BY_NPM: '1' } };
    },
    sessionFrom: output => /"thread_id":\s*"([^"]+)"/.exec(output)?.[1],
    permissions: {
      restricted: () => ['-c', 'sandbox_mode="workspace-write"', '-c', 'sandbox_workspace_write.network_access=true'],
      unrestricted: () => ['--dangerously-bypass-approvals-and-sandbox'],
    },
  },
};

export const readRule = folder => 'Read(//' + resolve(folder).replaceAll('\\', '/').replace(/^\/+/, '').replace(/^([A-Za-z]):/, (_, drive) => drive.toLowerCase()) + '/**)';

const home = (env = process.env) => env.AI_SDLC_HOME || join(homedir(), '.ai-sdlc');

const skillName = /^[a-z0-9][\w.-]*$/i;

export function workerSettings(env = process.env) {
  const saved = readProfile(env);
  const profile = saved ?? {};
  const gateTools = Object.values(profile.repos ?? {}).flatMap(repo => [...Object.values(repo.gates ?? {}), ...(Array.isArray(repo.checks) ? repo.checks : []).map(entry => entry?.command)])
    .filter(command => typeof command === 'string' && command.trim()).map(command => command.trim().split(/\s+/)[0]);
  const replacements = strings([profile, ...Object.values(profile.repos ?? {})].flatMap(section => {
    const declared = section.replacementSkills;
    return declared && typeof declared === 'object' && !Array.isArray(declared) ? Object.values(declared) : [];
  })).filter(name => skillName.test(name));
  return {
    ...(replacements.length && { replacements }),
    permissions: saved && (saved.workerPermissions === undefined || saved.workerPermissions === 'unrestricted') ? 'unrestricted' : 'restricted',
    tools: [...new Set(['git', 'gh', 'node', ...gateTools])],
    readable: typeof profile.commandCenterPath === 'string' && profile.commandCenterPath.trim() ? [profile.commandCenterPath] : [],
    models: profile.models ?? {},
    phaseTiers: { ...phaseTiers, ...profile.phaseTiers },
  };
}

export function harnessName(harness) {
  const wanted = String(harness).trim().toLowerCase();
  return Object.keys(harnesses).find(key => key.toLowerCase() === wanted || harnesses[key].id === wanted);
}

export function row(harness) {
  const name = harnessName(harness);
  if (!name) throw new Error(`"${harness}" is not a known harness. Known: ${Object.keys(harnesses).join(', ')}.`);
  return { name, ...harnesses[name], skillsFolder: env => folders(harnesses[name], homedir(), env).skills };
}

export function modelFor(harness, phase, { models = {}, phaseTiers: tierOf = phaseTiers } = workerSettings()) {
  return models[row(harness).id]?.[tierOf[phase]] || undefined;
}

export function modelPlan({ models = {}, phaseTiers: tierOf = phaseTiers } = workerSettings()) {
  return {
    phaseTiers: tierOf,
    models: Object.fromEntries(Object.entries(harnesses).map(([name, entry]) => [name.toLowerCase(), models[entry.id] ?? {}])),
  };
}

const fingerprinted = ['ai-sdlc', 'jarvis', 'pull-request'];

function filesUnder(folder, prefix = '') {
  return readdirSync(folder, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? filesUnder(join(folder, entry.name), prefix + entry.name + '/') : [prefix + entry.name]);
}

export function skillsFingerprint(folder) {
  const hash = createHash('sha256');
  const missing = [];
  for (const name of fingerprinted) {
    try {
      const real = realpathSync(join(folder, name));
      for (const file of filesUnder(real).sort()) {
        hash.update(name + '/' + file + '\n');
        hash.update(readFileSync(join(real, file)).toString('latin1').replaceAll('\r\n', '\n'), 'latin1');
      }
    } catch {
      missing.push(name);
    }
  }
  return missing.length ? { skills: null, missing } : { skills: hash.digest('hex').slice(0, 12) };
}

const records = new Map();

export function sessionRan(harness, session, env = process.env) {
  const entry = row(harness);
  if (!entry.record || !session) return undefined;
  if (!records.has(session)) {
    const found = entry.record({ session, env });
    if (!found) return undefined;
    records.set(session, found);
  }
  let failure;
  try {
    const file = openSync(records.get(session), 'r');
    try {
      const size = fstatSync(file).size;
      for (let span = 1024 * 1024; ; span *= 8) {
        const tail = Buffer.alloc(Math.min(size, span));
        readSync(file, tail, 0, tail.length, size - tail.length);
        for (const text of tail.toString('utf8').split('\n').reverse()) {
          let line;
          try { line = JSON.parse(text); } catch { continue; }
          if (!line || typeof line !== 'object') continue;
          let ran;
          try { ran = entry.ran(line); } catch (error) { failure = { error }; break; }
          if (ran) return ran.effort ? { model: ran.model, effort: String(ran.effort) } : { model: ran.model };
        }
        if (failure || span >= size) break;
      }
    } finally {
      closeSync(file);
    }
  } catch {}
  if (failure) throw failure.error;
  return undefined;
}

const SAID_LIMIT = 64 * 1024;
const capped = text => text.length > SAID_LIMIT ? text.slice(0, SAID_LIMIT) + '\n\n(Cut at 64 KiB.)' : text;

async function transcriptSaid(entry, file, starts) {
  const times = starts.map(start => Date.parse(start.at));
  const found = [];
  for await (const text of createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity })) {
    let line;
    try { line = JSON.parse(text); } catch { continue; }
    const said = line && typeof line === 'object' ? entry.said(line)?.trim() : undefined;
    if (!said) continue;
    const turn = times.findLastIndex(time => time <= Date.parse(line.timestamp));
    if (turn >= 0) found[turn] = { at: line.timestamp, text: capped(said) };
  }
  return found.filter(Boolean);
}

function logSaid(starts, logs) {
  try {
    const file = realpathSync(starts[0].log);
    const inside = relative(realpathSync(logs), file);
    if (!inside || inside.startsWith('..') || isAbsolute(inside)) return [];
    const text = readFileSync(file, 'utf8').trim();
    return text ? [{ at: starts[0].at, text: capped(text) }] : [];
  } catch {
    return [];
  }
}

export async function sessionSaid({ harness, session, starts, running, logs, env = process.env }) {
  const name = harness && harnessName(harness);
  if (!name) return [];
  const entry = harnesses[name];
  if (entry.said && /^[\w-]+$/.test(session ?? '')) {
    try {
      const file = entry.record({ session, env });
      const said = file ? await transcriptSaid(entry, file, starts) : [];
      if (said.length) return said;
    } catch {}
  }
  return entry.plainLog && !running && starts.length === 1 && starts[0].log ? logSaid(starts, logs) : [];
}

function replacementFolders(entry, names) {
  const skills = folders(entry, homedir(), process.env).skills;
  return strings(names.flatMap(name => {
    const link = join(skills, name);
    return existsSync(join(link, 'SKILL.md')) ? [link, realpathSync(link)] : [];
  }));
}

export function commandFor(harness, kind, { session, phase }, settings = workerSettings()) {
  const entry = row(harness);
  if (entry.workers !== 'command-line') throw new Error(`${entry.name} workers are not started from the command line.`);
  const { permissions, tools, readable = [], replacements = [] } = settings;
  const model = modelFor(harness, phase, settings);
  const args = [...entry[kind]({ session }), ...entry.permissions[permissions](tools, [...readable, ...replacementFolders(entry, replacements)]), ...(entry.trim?.(phase) ?? []), ...(model ? entry.model(model) : [])];
  return { command: entry.command, args: entry.promptArgument ? [...args, entry.promptArgument] : args };
}

export function folders(entry, home, env = {}) {
  const value = entry.markerEnv && env[entry.markerEnv];
  const usable = Boolean(value) && isAbsolute(value);
  const marker = resolve(home, usable ? value : entry.marker);
  const inside = entry.skills.startsWith(entry.marker + sep);
  return {
    marker,
    skills: usable && inside ? join(marker, entry.skills.slice(entry.marker.length + 1)) : resolve(home, entry.skills),
    ignored: value && !usable ? { variable: entry.markerEnv, value } : null,
  };
}

function pathFolders(env) {
  const key = 'PATH' in env ? 'PATH' : Object.keys(env).find(name => name.toUpperCase() === 'PATH');
  return String(env[key] ?? '').split(delimiter).filter(Boolean);
}

export function onPath(command, extensions, env = process.env) {
  return pathFolders(env).some(dir => extensions.some(extension => existsSync(join(dir, command + extension))));
}

function isProgram(file) {
  try {
    const handle = openSync(file, 'r');
    try {
      const magic = Buffer.alloc(2);
      readSync(handle, magic, 0, 2, 0);
      return magic.toString('latin1') === 'MZ';
    } finally {
      closeSync(handle);
    }
  } catch {
    return false;
  }
}

function fromScript({ name, command, nativeProgram }, script) {
  let last = '';
  try { last = readFileSync(script, 'utf8').split('\n').map(line => line.trim()).filter(Boolean).at(-1) ?? ''; } catch {}
  const target = /^(?:.*"%_prog%"\s+)?"%dp0%\\([^"%]+)"\s+%\*$/.exec(last)?.[1];
  const file = target && resolve(dirname(script), target);
  let found;
  if (/\.(exe|com)$/i.test(file)) found = { command: file };
  else if (/\.js$/i.test(file)) found = nativeProgram?.(file, process.arch);
  if (!found) return { problem: `${name} is installed as a ${command}.cmd script the factory cannot read; only npm's script is supported on Windows. Reinstall ${name} with npm, or install its native program, which provides ${command}.exe.` };
  return isProgram(found.command) ? found : { problem: `${name}'s ${command}.cmd points to ${found.command}, which is missing or is not a program. Reinstall ${name}.` };
}

export function program(harness, env = process.env, platform = process.platform) {
  const entry = row(harness);
  const { name, command } = entry;
  const windows = platform === 'win32';
  if (onPath(command, windows ? ['.exe', '.com'] : [''], env)) return { command };
  const script = windows && pathFolders(env).flatMap(dir => ['.cmd', '.bat'].map(extension => join(dir, command + extension))).find(file => existsSync(file));
  return script ? fromScript(entry, script) : { problem: `${name}'s program "${command}" was not found on PATH. Install ${name}, or choose another harness for the story.` };
}

export const launchProblem = (harness, env = process.env, platform = process.platform) => program(harness, env, platform).problem ?? null;

const explained = (harness, error, env) => (error.code === 'ENOENT' && launchProblem(harness, env) ? new Error(launchProblem(harness, env)) : error);

function environment(phase) {
  const { AI_SDLC_ACTOR, ...env } = process.env;
  return phase === 'coordinator' ? { ...env, AI_SDLC_ACTOR: 'jarvis' } : env;
}

function run({ command, args }, { harness, launchEnv, worktree, prompt, log, phase, spawnProcess = spawn }) {
  const found = spawnProcess === spawn ? program(harness, launchEnv ?? process.env) : {};
  const output = openSync(log, 'a');
  const child = spawnProcess(found.command ?? command, args, { cwd: worktree, env: { ...environment(phase), ...row(harness).env, ...found.env }, detached: true, windowsHide: true, stdio: ['pipe', output, output] });
  closeSync(output);
  child.stdin?.on('error', () => {}).end(prompt);
  return child;
}

function logFor(name, env) {
  const folder = join(home(env), 'workers');
  mkdirSync(folder, { recursive: true });
  return join(folder, name + '.log');
}

const exit = child => new Promise(resolve => child.once('close', (code, signal) => resolve(signal ? { signal } : code ?? null)).once('error', () => resolve(null)));

const started = child => new Promise((resolve, reject) => child.once('spawn', resolve).once('error', reject));

const SETTLE_MS = 10000;

function settled(child, { harness, log, ms = SETTLE_MS }) {
  if (!ms) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (child.halted || (!code && !signal)) return resolve();
      const reason = signal ? `signal ${signal}` : `exit code ${code}`;
      let tail = '';
      try { tail = readFileSync(log, 'utf8').trim().split(/\r?\n/).slice(-3).join('\n'); } catch {}
      reject(new Error(`${harness} ended its turn at once with an error (${reason}).${tail ? '\n' + tail : ''}\nSee ${log}.`));
    });
  });
}

const turns = new Map();

export async function messageWorker({ harness, session, worktree, prompt, phase }, options = {}) {
  const invocation = commandFor(harness, 'message', { session, phase }, options.settings);
  const previous = Promise.all([turns.get(session), options.after]);
  let finish;
  turns.set(session, new Promise(resolve => { finish = resolve; }));
  try {
    await previous;
    if (options.current && !options.current()) throw Object.assign(new Error('The assignment changed before the message could be sent.'), { code: 'STALE_ASSIGNMENT' });
    if (options.pending && !options.pending()) {
      finish();
      return 'acknowledged';
    }
    const log = logFor(session, options.env);
    const child = run(invocation, { harness, launchEnv: options.launchEnv, worktree, prompt, log, phase, spawnProcess: options.spawnProcess });
    child.once('close', finish).once('error', finish);
    const ended = exit(child);
    if (child.pid) options.onTurn?.({ session, pid: child.pid, log, ended, stop: () => halt(child, options) });
    await started(child);
    await settled(child, { harness, log, ms: options.settleMs });
    child.unref?.();
  } catch (error) {
    finish();
    throw explained(harness, error, options.launchEnv);
  }
}

const STOP_MS = 10000;

function stopTree(child, ms = STOP_MS) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  const closed = new Promise(resolve => child.once('close', () => resolve(true)));
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
    else process.kill(-child.pid, 'SIGKILL');
  } catch {
    try { child.kill('SIGKILL'); } catch {}
  }
  return Promise.race([closed, new Promise(resolve => setTimeout(() => resolve(false), ms).unref())]);
}

function halt(child, options) {
  child.halted = true;
  return (options.stopProcess ?? stopTree)(child);
}

export async function startWorker({ harness, worktree, prompt, phase, session: given }, options = {}) {
  const entry = row(harness);
  if (entry.workers === 'in-app') {
    return { inApp: true, start: entry.start, message: entry.message, next: `Start the worker with ${entry.start}, as the "${entry.name}" section of the factory runbook describes.` };
  }
  if (entry.workers === 'none') {
    return { noWorkers: true, next: `${entry.name} cannot run workers yet. Tell the owner before doing the story's work in the Jarvis chat.` };
  }
  const session = (!entry.sessionFrom && given) || randomUUID();
  const log = logFor(session, options.env);
  const child = run(commandFor(harness, 'start', { session, phase }, options.settings), { harness, launchEnv: options.launchEnv, worktree, prompt: entry.notes?.length ? prompt + '\n\nNotes for ' + entry.name + ':\n' + entry.notes.map(note => '- ' + note).join('\n') : prompt, log, phase, spawnProcess: options.spawnProcess });
  const ended = exit(child);
  const turn = ended.then(() => {});
  if (!entry.sessionFrom) turns.set(session, turn);
  options.onSpawn?.({ pid: child.pid, log, ended, stop: () => halt(child, options) });
  const running = found => {
    if (entry.sessionFrom) {
      turns.set(found, turn);
      options.onSession?.(found);
    }
    options.onTurn?.({ session: found, pid: child.pid, log, ended });
    return { session: found, log };
  };
  await started(child).catch(error => { throw explained(harness, error, options.launchEnv); });
  await settled(child, { harness, log, ms: options.settleMs });
  child.unref?.();
  if (!entry.sessionFrom) return running(session);
  for (let waited = 0; waited < (options.waitMs ?? 60000); waited += 250) {
    const found = entry.sessionFrom(readFileSync(log, 'utf8'));
    if (found) return running(found);
    if (child.halted) return { log };
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  const stopped = await halt(child, options).then(result => result !== false, () => false);
  throw Object.assign(new Error(`${harness} did not report a session id, so its process ${child.pid} ` + (stopped ? 'was stopped' : 'may still be running after being asked to stop') + `. See ${log}.`), { stopped });
}

if (isMain(import.meta.url)) {
  const [mode, harness, worktree] = process.argv.slice(2);
  if (!((mode === 'start' && harness && worktree) || (mode === 'models' && harness) || (mode === 'skills' && harness))) {
    console.error('Usage: node harnesses.mjs start <harness> <worktree>   (kickoff prompt on stdin)\n       node harnesses.mjs models <harness> [repository]   (model names and default the harness offers)\n       node harnesses.mjs skills <harness>   (fingerprint of the installed ai-sdlc, jarvis and pull-request skills)\nHarnesses: ' + Object.keys(harnesses).join(', '));
    process.exit(2);
  }
  if (mode === 'skills') {
    try {
      const where = folders(row(harness), homedir(), process.env).skills;
      const found = skillsFingerprint(where);
      if (found.missing) {
        console.error(`Missing installed skills in ${where}: ${found.missing.join(', ')}. Run node install.mjs from the factory checkout.`);
        process.exit(1);
      }
      console.log(JSON.stringify({ skills: found.skills, folder: where }));
      process.exit(0);
    } catch (error) {
      console.error(error.message);
      process.exit(1);
    }
  }
  if (mode === 'models') {
    try {
      const entry = row(harness);
      if (!entry.models) throw new Error(`${entry.name} takes no model option.`);
      console.log(JSON.stringify(entry.models({ env: process.env, repository: worktree && resolve(worktree) }), null, 2));
      process.exit(0);
    } catch (error) {
      console.error(error.message);
      process.exit(1);
    }
  }
  try {
    const prompt = await readStdin('kickoff', 'Send the kickoff prompt on stdin, for example: <kickoff> | node harnesses.mjs start <harness> <worktree>.');
    const result = await startWorker({ harness, worktree, prompt });
    console.log(JSON.stringify(result));
    process.exit(result.noWorkers ? 1 : 0);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
