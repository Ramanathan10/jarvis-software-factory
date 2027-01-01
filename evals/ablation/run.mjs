import { execFile, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { finished } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { harnessProcess, runOwned } from './owned-process.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const repo = resolve(here, '..', '..');
const [command, outputDirectory, base = '26c9035', only] = process.argv.slice(2);
if (!outputDirectory || !['run', 'run-codex', 'retry', 'retry-codex', 'grade', 'grade-codex', 'audit', 'stress'].includes(command)) {
  console.error('Usage: node evals/ablation/run.mjs <run|retry|grade|audit|stress> <output directory> [base commit] [run IDs]');
  process.exit(2);
}
const root = resolve(outputDirectory);
const codex = command.endsWith('-codex');
const codexWorker = 'gpt-6.1-terra';
const codexJudge = 'gpt-6.2-sol';
const selected = only?.split(',');
const { tasks, suffix, regression } = JSON.parse(readFileSync(join(here, 'tasks.json'), 'utf8'));
const REPLICATES = 3;
const runsFile = () => join(root, 'runs.json');
const load = () => existsSync(runsFile()) ? JSON.parse(readFileSync(runsFile(), 'utf8')) : [];
const save = runs => writeFileSync(runsFile(), JSON.stringify(runs, null, 1));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 });
const tree = (cwd, revision) => git(cwd, 'ls-tree', '-r', '-z', revision).split('\0').filter(Boolean)
  .map(entry => entry.split('\t'));
const baseTree = tree(repo, base);

function verifySeed(folder, arm) {
  const contents = rows => rows.filter(([, path]) => !path.endsWith('.md'))
    .map(([entry, path]) => entry.split(' ').slice(1).join(' ') + '\t' + path);
  const snapshot = tree(folder, 'HEAD');
  if (JSON.stringify(contents(snapshot)) !== JSON.stringify(contents(baseTree))) {
    throw new Error('Arm ' + arm + ' changed non-Markdown file contents.');
  }
  const planned = baseTree.map(([, path]) => path).filter(path => path.endsWith('.md')).filter(path => {
    if (arm === 'C') return path === 'AGENTS.md';
    if (arm === 'B') return !path.startsWith('.agents/') && !path.startsWith('docs/specs/') && path !== 'CONTRIBUTING.md';
    return true;
  });
  const actual = snapshot.filter(([, path]) => path.endsWith('.md')).map(([, path]) => path);
  if (JSON.stringify(actual) !== JSON.stringify(planned)) {
    throw new Error('Arm ' + arm + ' has an unexpected Markdown manifest.');
  }
  const blobs = new Map(baseTree.map(([entry, path]) => [path, entry.split(' ').at(-1)]));
  for (const [entry, path] of snapshot) {
    if (!path.endsWith('.md') || (path === 'AGENTS.md' && arm !== 'A')) continue;
    if (entry.split(' ').at(-1) !== blobs.get(path)) throw new Error('Arm ' + arm + ' changed ' + path);
  }
}

function markdown(folder, prefix = '') {
  return readdirSync(join(folder, prefix), { withFileTypes: true }).flatMap(entry => {
    const path = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.name === '.git') return [];
    return entry.isDirectory() ? markdown(folder, path) : path.endsWith('.md') ? [path] : [];
  });
}

function build(arm, folder) {
  mkdirSync(folder, { recursive: true });
  const tar = execFileSync('git', ['archive', '--format=tar', base], { cwd: repo, maxBuffer: 1 << 29 });
  execFileSync('tar', ['-x', '-f', '-'], { cwd: folder, input: tar });
  const remove = path => rmSync(join(folder, path), { recursive: true, force: true });
  if (arm === 'B') {
    ['.agents', 'docs/specs', 'CONTRIBUTING.md'].forEach(remove);
    cpSync(join(here, 'arms', 'domain.md'), join(folder, 'AGENTS.md'));
  }
  if (arm === 'C') {
    markdown(folder).forEach(remove);
    remove('.agents');
    cpSync(join(here, 'arms', 'minimal.md'), join(folder, 'AGENTS.md'));
  }
  git(folder, 'init', '-q');
  git(folder, 'config', 'core.autocrlf', 'false');
  git(folder, 'add', '-A');
  git(folder, '-c', 'user.name=eval', '-c', 'user.email=eval@example.invalid', 'commit', '-qm', 'snapshot');
  verifySeed(folder, arm);
}

function environment(box) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLAUDE|T3|MCP_|AI_SDLC)/i.test(name)));
  mkdirSync(join(box, 'tmp'), { recursive: true });
  return { ...env, TEMP: join(box, 'tmp'), TMP: join(box, 'tmp'), AI_SDLC_HOME: join(box, 'home'), CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' };
}

function codexOptions(sandbox) {
  const home = homedir();
  const skillRoots = [join(home, '.agents', 'skills'), join(home, '.codex', 'skills'), join(home, '.codex', 'skills', '.system')];
  const disabled = new Set();
  for (const folder of skillRoots.filter(existsSync)) {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name, 'SKILL.md');
      if (!existsSync(path)) continue;
      disabled.add(path);
      disabled.add(realpathSync(path));
    }
  }
  const config = [...disabled].map(path => '{path=' + JSON.stringify(path.replaceAll('\\', '/')) + ',enabled=false}');
  return ['--sandbox', sandbox, '--ephemeral', '--ignore-user-config', '--ignore-rules', '--no-read-memories',
    '--no-subagents', '--disable', 'plugins', '--disable', 'hooks', '--web-search', 'disabled',
    '-c', 'approval_policy="never"', '-c', 'skills.config=[' + config.join(',') + ']',
    ...(process.platform === 'win32' && sandbox === 'workspace-write' ? ['-c', 'windows.sandbox="unelevated"'] : [])];
}

async function agent(run) {
  const box = join(root, run.id);
  const work = join(box, 'repo');
  const worker = harnessProcess(codex ? 'codex' : 'claude-code', environment(box));
  build(run.arm, work);
  const prompt = tasks[run.task].prompt + suffix;
  const args = codex ? ['exec', ...codexOptions('workspace-write'), '--model', codexWorker, '--effort', 'medium', '--json', prompt]
    : ['-p', prompt, '--model', 'claude-sonnet-5-6', '--effort', 'medium',
    '--setting-sources', 'project', '--strict-mcp-config', '--no-chrome', '--max-budget-usd', '5',
    '--output-format', 'stream-json', '--verbose',
    '--allowedTools', 'Read,Edit,Write,Glob,Grep,Skill,Bash(node *),Bash(git diff *),Bash(git status *),Bash(git grep *),PowerShell(node *),PowerShell(git diff *),PowerShell(git status *)',
    '--disallowedTools', 'WebSearch,WebFetch,Agent,Task,Workflow,CronCreate,ScheduleWakeup,SendMessage,Artifact,ArtifactData,RemoteTrigger,PushNotification'];
  const out = createWriteStream(join(box, 'transcript.jsonl'));
  const written = finished(out);
  const started = Date.now();
  const result = await runOwned(worker.command, args, {
    cwd: work, env: worker.env, timeout: 25 * 60000,
    onOutput: chunk => out.write(chunk),
    onError: chunk => writeFileSync(join(box, 'stderr.log'), chunk, { flag: 'a' }),
  });
  out.end();
  await written;
  if (!result.cleanupIncomplete) {
    git(work, 'add', '-A');
    writeFileSync(join(box, 'diff.patch'), git(work, 'diff', '--cached', '--binary', 'HEAD'));
  }
  return { ...run, ...result, minutes: Math.round((Date.now() - started) / 6000) / 10 };
}

function capture(executable, args, options, input) {
  return new Promise(resolve => {
    const child = execFile(executable, args, { ...options, encoding: 'utf8', maxBuffer: 1 << 28 },
      (error, stdout, stderr) => resolve({ status: error ? error.code ?? 1 : 0, stdout, stderr }));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

async function nodeTests(cwd, env, files, log) {
  const result = await capture(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd, env, timeout: 900000 });
  writeFileSync(log, result.stdout + result.stderr);
  const out = result.stdout;
  const count = name => Number(new RegExp('^# ' + name + ' (\\d+)', 'm').exec(out)?.[1] ?? 0);
  return { status: result.status, pass: count('pass'), fail: count('fail'), tests: count('tests'),
    failures: out.split('\n').filter(line => /^\s*not ok/.test(line)).map(line => line.trim()) };
}

function gradingCheckout(run) {
  const box = join(root, run.id);
  const work = mkdtempSync(join(root, 'grade-' + run.id + '-'));
  build('A', work);
  const patch = join(box, 'diff.patch');
  if (readFileSync(patch, 'utf8').trim()) git(work, 'apply', '--whitespace=nowarn', '--exclude=AGENTS.md', patch);
  const env = environment(join(work, '.git', 'grading'));
  return { box, work, env };
}

async function probe(run) {
  const { box, work, env } = gradingCheckout(run);
  cpSync(join(here, 'probe-lib.mjs'), join(work, 'probe-lib.mjs'));
  cpSync(join(here, tasks[run.task].probe), join(work, 'zz-probe.test.mjs'));
  const probes = await nodeTests(work, env, ['zz-probe.test.mjs'], join(box, 'probe.tap'));
  rmSync(join(work, 'zz-probe.test.mjs'));
  rmSync(join(work, 'probe-lib.mjs'));
  const existing = await nodeTests(work, env, regression, join(box, 'regression.tap'));
  return { probes, existing };
}

async function judge(run) {
  const folder = join(root, 'judge-' + run.id);
  mkdirSync(folder, { recursive: true });
  const diff = readFileSync(join(root, run.id, 'diff.patch'), 'utf8').split(/^(?=diff --git )/m)
    .filter(part => part && !/^diff --git a\/\S+\.md /.test(part)).join('').replace(/^index .*\n/gm, '');
  const prompt = `Grade one code change. Reply with only JSON: {"correct":0|1,"clean":0|1,"tests":0|1,"why":"one sentence"}.
correct: right beyond the happy path, including edge cases and other code that reads what changed.
clean: smallest clean change that follows this codebase's conventions, with nothing unrelated.
tests: the added tests would catch a real regression of the requested behavior.
Do not run anything. Judge only the diff.

TASK:
${tasks[run.task].prompt}

DIFF:
${diff.slice(0, 200000)}`;
  const reply = join(folder, 'reply.txt');
  const options = codex ? [...codexOptions('read-only'), '--model', codexJudge] :
    ['--sandbox', 'read-only', '--ephemeral', '--ignore-user-config', '--ignore-rules'];
  const executable = harnessProcess('codex');
  const judged = await capture(executable.command, ['exec', '--skip-git-repo-check', ...options, '--json', '-o', reply, '-'],
    { cwd: folder, env: executable.env, timeout: 600000 }, prompt);
  writeFileSync(join(folder, 'transcript.jsonl'), judged.stdout ?? '');
  writeFileSync(join(folder, 'stderr.log'), judged.stderr ?? '');
  const usedTools = (judged.stdout ?? '').split('\n').some(line => {
    try {
      const { item } = JSON.parse(line);
      return item && /execution|tool_call|file_change|web_search/.test(item.type);
    } catch { return false; }
  });
  const text = judged.status === 0 && !usedTools && existsSync(reply) ? readFileSync(reply, 'utf8') : '';
  const found = /\{[\s\S]*\}/.exec(text);
  if (!found) return null;
  try {
    const parsed = JSON.parse(found[0]);
    return ['correct', 'clean', 'tests'].every(key => [0, 1].includes(parsed[key])) ? parsed : null;
  } catch { return null; }
}

function readEvents(run) {
  return readFileSync(join(root, run.id, 'transcript.jsonl'), 'utf8').split('\n')
    .flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
}

function infrastructureError(run, events = readEvents(run)) {
  if (run.cleanupIncomplete || run.code === 127) return true;
  if (run.code === 0) return false;
  const log = join(root, run.id, 'stderr.log');
  return events.some(event => (event.is_error && event.api_error_status) ||
    /rate.limit|quota exceeded|service unavailable|error communicating with|failed to start the session/i.test(event.message ?? '')) ||
    (existsSync(log) && /spawn .+ ENOENT|sandbox setup failed|process containment failed/i.test(readFileSync(log, 'utf8')));
}

function audit(run, events) {
  const box = join(root, run.id);
  const calls = events.flatMap(event => event.type === 'assistant' ? event.message.content.filter(part => part.type === 'tool_use') : []);
  const results = events.flatMap(event => event.type === 'user' && Array.isArray(event.message.content) ? event.message.content.filter(part => part.type === 'tool_result') : []);
  const work = join(box, 'repo').replaceAll('\\', '/').toLowerCase();
  const opened = new Set();
  const searched = new Set();
  const skills = new Set();
  const outside = new Set();
  const paths = git(join(box, 'repo'), 'ls-tree', '-r', '--name-only', 'HEAD').split('\n')
    .filter(path => /\.(?:md|mdc|rst|adoc|txt)$/i.test(path) || /agents\/openai\.yaml$/.test(path));
  const normalize = value => value.replace(/\\+/g, '/').replace(/\/+/g, '/');
  const byName = input => paths.filter(path => {
    const escaped = path.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&');
    return new RegExp('(^|[^\\w/.-]|/repo/|\\./)' + escaped + '(?![\\w./-])', 'i').test(normalize(input));
  });
  const command = (input, output) => {
    const path = normalize(input).toLowerCase().replaceAll(work, '').replace(/\/program files\/powershell\/[^/]+\/pwsh.exe/g, '');
    if (/\/users\/|\/sfab-ablation\/|\.t3\/|(?:^|\s)\.\.\//.test(path)) outside.add(input.slice(0, 250));
    if (/\b(get-content|cat|sed|head|tail|readfilesync)\b/i.test(input)) {
      for (const match of byName(input)) opened.add(match);
    }
    if (/\b(rg|grep|select-string)\b/i.test(input) && !/--files(?:\s|$)|(?:rg|grep)\s+-(?:[a-z]*l|[a-z]*L)\b/.test(input)) {
      for (const line of output.split(/\r?\n|\\n/)) {
        const file = /^([^\s:]+?\.(?:md|mdc|rst|adoc|txt|yaml))(?::\d+)?[:-]/i.exec(normalize(line))?.[1];
        if (file && paths.includes(file)) searched.add(file);
      }
    }
  };
  for (const call of calls) {
    const target = normalize(String(call.input.file_path ?? call.input.path ?? '')).toLowerCase();
    if (target && /^[a-z]:|^\//.test(target) && !target.startsWith(work + '/') && target !== work) outside.add(call.name + ' ' + target);
    const result = results.find(item => item.tool_use_id === call.id);
    if (!result || result.is_error) continue;
    if (call.name === 'Skill') skills.add(call.input.skill);
    if (call.name === 'Read') {
      for (const match of byName(target)) opened.add(match);
    }
    if (['Bash', 'PowerShell'].includes(call.name)) command(call.input.command ?? '', JSON.stringify(result.content));
  }
  for (const event of events) {
    const item = event.item;
    if (event.type !== 'item.completed' || item?.type !== 'command_execution' || item.exit_code !== 0) continue;
    command(item.command, item.aggregated_output ?? '');
  }
  const end = events.find(event => event.type === 'result');
  const init = events.find(event => event.subtype === 'init');
  return { opened: [...opened].sort(), searched: [...searched].sort(), skills: [...skills].sort(),
    outside: [...outside].sort(), turns: end?.num_turns, cost: end?.total_cost_usd, ended: end?.subtype,
    denied: end?.permission_denials?.length ?? 0, mcp: init?.mcp_servers?.length, projectSkills: init?.skills?.length,
    usage: events.find(event => event.type === 'turn.completed')?.usage };
}

async function pool(items, size, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: size }, async () => {
    while (queue.length) await work(queue.shift());
  }));
}

mkdirSync(root, { recursive: true });
if (command.startsWith('run') || command.startsWith('retry')) {
  let runs = load();
  if (!runs.length) {
    for (let replicate = 1; replicate <= REPLICATES; replicate++) {
      for (const task of Object.keys(tasks)) {
        for (const arm of ['A', 'B', 'C']) runs.push({ id: randomBytes(4).toString('hex'), arm, task, replicate });
      }
    }
    save(runs);
  }
  const retry = command.startsWith('retry');
  const todo = runs.filter(run => (!selected || selected.includes(run.id)) && (retry
    ? run.code !== undefined && !run.previousAttempt && infrastructureError(run)
    : run.code === undefined));
  await pool(todo, 3, async run => {
    const fresh = retry || existsSync(join(root, run.id)) ?
      { id: randomBytes(4).toString('hex'), task: run.task, arm: run.arm, replicate: run.replicate, previousAttempt: run } : run;
    if (fresh !== run) save(load().map(each => each.id === run.id ? fresh : each));
    const done = await agent(fresh);
    runs = load().map(each => each.id === fresh.id ? done : each);
    save(runs);
    console.log(done.id, done.arm, done.task, done.replicate, 'exit', done.code, done.minutes, 'min');
  });
}
if (command === 'grade' || command === 'grade-codex') {
  const runs = load().filter(run => run.code !== undefined && (!selected || selected.includes(run.id)));
  const report = join(root, selected ? 'graded-' + selected.join('-') + '.json' : 'graded.json');
  const reports = selected ? (existsSync(report) ? [report] : []) : readdirSync(root)
    .filter(name => /^graded(?:-[0-9a-f-]+)?\.json$/.test(name)).map(name => join(root, name));
  const prior = new Map(reports.flatMap(path => JSON.parse(readFileSync(path, 'utf8'))).map(row => [row.id, row]));
  const graded = runs.map(run => prior.get(run.id)).filter(row => row && row.score !== null);
  const gradedIds = new Set(graded.map(row => row.id));
  const pending = runs.filter(run => !gradedIds.has(run.id)).sort((a, b) => a.id.localeCompare(b.id));
  await pool(pending, 3, async run => {
    verifySeed(join(root, run.id, 'repo'), run.arm);
    const events = readEvents(run);
    if (infrastructureError(run, events)) {
      console.log(run.id, run.arm, run.task, 'API failure, unscored');
      return;
    }
    const [probeResult, verdict] = await Promise.all([probe(run), judge(run)]);
    const { probes, existing } = probeResult;
    const judged = verdict ? verdict.correct + verdict.clean + verdict.tests : null;
    const broke = existing.failures.filter(line => !/README/.test(line));
    const regressions = broke.length === 0 && existing.pass > 0 && (existing.status === 0 || existing.fail > 0) ? 1 : 0;
    const total = probes.tests ? 6 * probes.pass / probes.tests : 0;
    const row = { ...run, probes: `${probes.pass}/${probes.tests}`, failed: probes.failures, regressions, brokeExisting: broke, proseFailures: existing.failures.filter(line => /README/.test(line)), verdict,
      score: judged === null || !probes.tests || !existing.tests ? null : Math.round((total + regressions + judged) * 100) / 100, audit: audit(run, events) };
    console.log(row.id, row.arm, row.task, row.probes, regressions, judged, row.score);
    graded.push(row);
    writeFileSync(report, JSON.stringify(graded, null, 1));
  });
  writeFileSync(report, JSON.stringify(graded, null, 1));
  const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
  for (const arm of ['A', 'B', 'C']) {
    const medians = Object.keys(tasks).map(task => {
      const scores = graded.filter(row => row.arm === arm && row.task === task && row.score !== null).map(row => row.score);
      return scores.length === REPLICATES ? median(scores) : null;
    });
    const average = medians.includes(null) ? 'unavailable' : medians.reduce((sum, value) => sum + value, 0) / medians.length;
    console.log(arm, medians.map(value => value ?? 'unavailable').join(' / '), 'average', average);
  }
}

if (command === 'audit') {
  const rows = load().filter(run => run.code === 0).map(run => ({ ...run, audit: audit(run, readEvents(run)) }));
  writeFileSync(join(root, 'audit.json'), JSON.stringify(rows, null, 1));
  const report = join(root, 'graded.json');
  if (existsSync(report)) {
    const byId = new Map(rows.map(row => [row.id, row.audit]));
    const graded = JSON.parse(readFileSync(report, 'utf8')).map(row => ({ ...row, audit: byId.get(row.id) ?? row.audit }));
    writeFileSync(report, JSON.stringify(graded, null, 1));
  }
}

if (command === 'stress') {
  const runs = load().filter(run => run.task === 'note' && run.code === 0 && (!selected || selected.includes(run.id)));
  const rows = [];
  await pool(runs, 3, async run => {
    const { box, work, env } = gradingCheckout(run);
    const file = 'probe-note-route.mjs';
    cpSync(join(here, file), join(work, file));
    const result = await nodeTests(work, env, [file], join(box, 'stress.tap'));
    rows.push({ arm: run.arm, replicate: run.replicate, pass: result.pass, failures: result.failures });
  });
  console.log(JSON.stringify(rows.sort((a, b) => a.arm.localeCompare(b.arm) || a.replicate - b.replicate), null, 2));
}
