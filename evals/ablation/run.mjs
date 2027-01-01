import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const repo = resolve(here, '..', '..');
const [command, root, base = '26c9035', only] = process.argv.slice(2);
const { tasks, suffix, regression } = JSON.parse(readFileSync(join(here, 'tasks.json'), 'utf8'));
const REPLICATES = 3;
const runsFile = () => join(root, 'runs.json');
const load = () => existsSync(runsFile()) ? JSON.parse(readFileSync(runsFile(), 'utf8')) : [];
const save = runs => writeFileSync(runsFile(), JSON.stringify(runs, null, 1));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 });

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
}

function environment(box) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLAUDE|T3|MCP_|AI_SDLC)/i.test(name)));
  mkdirSync(join(box, 'tmp'), { recursive: true });
  return { ...env, TEMP: join(box, 'tmp'), TMP: join(box, 'tmp'), AI_SDLC_HOME: join(box, 'home'), CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' };
}

function agent(run) {
  const box = join(root, run.id);
  const work = join(box, 'repo');
  build(run.arm, work);
  const args = ['-p', tasks[run.task].prompt + suffix, '--model', 'claude-sonnet-5-6', '--effort', 'medium',
    '--setting-sources', 'project', '--strict-mcp-config', '--no-chrome', '--max-budget-usd', '5',
    '--output-format', 'stream-json', '--verbose',
    '--allowedTools', 'Read,Edit,Write,Glob,Grep,Skill,Bash(node *),Bash(git diff *),Bash(git status *),Bash(git grep *),PowerShell(node *),PowerShell(git diff *),PowerShell(git status *)',
    '--disallowedTools', 'WebSearch,WebFetch,Agent,Task,Workflow,CronCreate,ScheduleWakeup,SendMessage,Artifact,ArtifactData,RemoteTrigger,PushNotification'];
  return new Promise(done => {
    const out = createWriteStream(join(box, 'transcript.jsonl'));
    const started = Date.now();
    const child = spawn('claude', args, { cwd: work, env: environment(box), stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => child.kill(), 25 * 60000);
    child.stdout.pipe(out);
    child.stderr.on('data', chunk => writeFileSync(join(box, 'stderr.log'), chunk, { flag: 'a' }));
    child.on('close', code => {
      clearTimeout(timer);
      git(work, 'add', '-A');
      writeFileSync(join(box, 'diff.patch'), git(work, 'diff', '--cached', '--binary', 'HEAD'));
      done({ ...run, code, minutes: Math.round((Date.now() - started) / 6000) / 10 });
    });
  });
}

function nodeTests(cwd, env, files) {
  const out = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd, env, encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 28 }).stdout ?? '';
  const count = name => Number(new RegExp('^# ' + name + ' (\\d+)', 'm').exec(out)?.[1] ?? 0);
  return { pass: count('pass'), fail: count('fail'), tests: count('tests'), failures: out.split('\n').filter(line => /^\s*not ok/.test(line)).map(line => line.trim()) };
}

function probe(run) {
  const box = join(root, run.id);
  const work = join(root, 'grade-' + run.id, 'repo');
  rmSync(work, { recursive: true, force: true });
  build('A', work);
  const patch = join(box, 'diff.patch');
  if (readFileSync(patch, 'utf8').trim()) git(work, 'apply', '--whitespace=nowarn', '--exclude=AGENTS.md', patch);
  const env = environment(box);
  cpSync(join(here, 'probe-lib.mjs'), join(work, 'probe-lib.mjs'));
  cpSync(join(here, tasks[run.task].probe), join(work, 'zz-probe.test.mjs'));
  const probes = nodeTests(work, env, ['zz-probe.test.mjs']);
  rmSync(join(work, 'zz-probe.test.mjs'));
  rmSync(join(work, 'probe-lib.mjs'));
  const existing = nodeTests(work, env, regression);
  return { probes, existing };
}

function judge(run) {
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
  spawnSync('codex', ['exec', '--skip-git-repo-check', '--sandbox', 'read-only', '--ephemeral', '--ignore-user-config', '--ignore-rules', '-o', reply, '-'], { cwd: folder, input: prompt, encoding: 'utf8', timeout: 600000, shell: false });
  const text = existsSync(reply) ? readFileSync(reply, 'utf8') : '';
  const found = /\{[\s\S]*\}/.exec(text);
  return found ? JSON.parse(found[0]) : null;
}

function audit(run) {
  const box = join(root, run.id);
  const events = readFileSync(join(box, 'transcript.jsonl'), 'utf8').split('\n').flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
  const calls = events.flatMap(event => event.type === 'assistant' ? event.message.content.filter(part => part.type === 'tool_use') : []);
  const results = events.flatMap(event => event.type === 'user' && Array.isArray(event.message.content) ? event.message.content.filter(part => part.type === 'tool_result') : []);
  const work = join(box, 'repo').replaceAll('\\', '/').toLowerCase();
  const docs = new Set();
  const outside = new Set();
  for (const call of calls) {
    const text = JSON.stringify(call.input).replaceAll('\\\\', '/');
    const target = String(call.input.file_path ?? call.input.path ?? '').replaceAll('\\', '/').toLowerCase();
    if (target && /^[a-z]:|^\//.test(target) && !target.startsWith(work)) outside.add(call.name + ' ' + target);
    if (/C:\/Users|\/c\/Users|\.t3\/|\.claude\//i.test(text) && !['Edit', 'Write'].includes(call.name)) outside.add(call.name + ' ' + text.slice(0, 200));
    if (call.name === 'Skill') docs.add('skill:' + call.input.skill);
    if (['Read', 'Bash', 'PowerShell'].includes(call.name)) {
      for (const match of text.matchAll(/[\w./-]+\.md\b/g)) docs.add(match[0].replace(work + '/', '').replace(new RegExp('^.*/repo/', 'i'), ''));
    }
  }
  for (const result of results) {
    for (const match of JSON.stringify(result.content).matchAll(/(?:^|\\n|")((?:[\w.-]+\/)+[\w.-]+\.md):\d+[:-]/g)) docs.add('grep-hit:' + match[1]);
  }
  const end = events.find(event => event.type === 'result');
  const init = events.find(event => event.subtype === 'init');
  return { docs: [...docs].sort(), outside: [...outside], turns: end?.num_turns, cost: end?.total_cost_usd, ended: end?.subtype,
    denied: end?.permission_denials?.length ?? 0, mcp: init?.mcp_servers?.length, projectSkills: init?.skills?.length };
}

async function pool(items, size, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: size }, async () => {
    while (queue.length) await work(queue.shift());
  }));
}

mkdirSync(root, { recursive: true });
if (command === 'run') {
  let runs = load();
  if (!runs.length) {
    for (let replicate = 1; replicate <= REPLICATES; replicate++) {
      for (const task of Object.keys(tasks)) {
        for (const arm of ['A', 'B', 'C']) runs.push({ id: randomBytes(4).toString('hex'), arm, task, replicate });
      }
    }
    save(runs);
  }
  const todo = runs.filter(run => run.code === undefined && (!only || run.id === only));
  await pool(todo, 3, async run => {
    const done = await agent(run);
    runs = load().map(each => each.id === done.id ? done : each);
    save(runs);
    console.log(done.id, done.arm, done.task, done.replicate, 'exit', done.code, done.minutes, 'min');
  });
}
if (command === 'grade') {
  const runs = load().filter(run => run.code !== undefined);
  const graded = [...runs].sort((a, b) => a.id.localeCompare(b.id)).map(run => {
    const { probes, existing } = probe(run);
    const verdict = judge(run);
    const judged = verdict ? verdict.correct + verdict.clean + verdict.tests : null;
    const broke = existing.failures.filter(line => !/README/.test(line));
    const regressions = broke.length === 0 && existing.pass > 0 ? 1 : 0;
    const total = probes.tests ? 6 * probes.pass / probes.tests : 0;
    const row = { ...run, probes: `${probes.pass}/${probes.tests}`, failed: probes.failures, regressions, brokeExisting: broke, proseFailures: existing.failures.filter(line => /README/.test(line)), verdict,
      score: judged === null ? null : Math.round((total + regressions + judged) * 100) / 100, audit: audit(run) };
    console.log(row.id, row.arm, row.task, row.probes, regressions, judged, row.score);
    return row;
  });
  writeFileSync(join(root, 'graded.json'), JSON.stringify(graded, null, 1));
  const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
  for (const arm of ['A', 'B', 'C']) {
    const medians = Object.keys(tasks).map(task => median(graded.filter(row => row.arm === arm && row.task === task).map(row => row.score)));
    console.log(arm, medians.join(' / '), 'average', medians.reduce((sum, value) => sum + value, 0) / medians.length);
  }
}
