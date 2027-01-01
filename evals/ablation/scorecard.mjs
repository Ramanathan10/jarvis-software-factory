import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [root, inventoryPath, output] = process.argv.slice(2);
if (!root || !inventoryPath) {
  console.error('Usage: node evals/ablation/scorecard.mjs <run directory> <inventory.json> [scorecard.json]');
  process.exit(2);
}
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const runs = read(join(root, 'runs.json'));
const grades = new Map(read(join(root, 'graded.json')).map(row => [row.id, row]));
const inventory = read(inventoryPath);
const median = values => values.length ? [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] : null;
const present = (path, arm) => arm === 'A' ||
  (arm === 'B' ? !path.startsWith('.agents/') && !path.startsWith('docs/specs/') && path !== 'CONTRIBUTING.md' :
    !path.startsWith('.agents/') && (!path.endsWith('.md') || path === 'AGENTS.md'));
const arms = Object.fromEntries(['A', 'B', 'C'].map(arm => {
  const rows = runs.filter(run => run.arm === arm).map(run => ({ ...run, ...grades.get(run.id) }));
  const tasks = Object.fromEntries(['note', 'review'].map(task => {
    const taskRuns = rows.filter(row => row.task === task);
    const scores = taskRuns.map(row => row.score ?? null);
    const reported = taskRuns.filter(row => row.audit?.usage);
    return [task, {
      scores,
      median: scores.length === 3 && scores.every(Number.isFinite) ? median(scores) : null,
      medianMinutes: median(taskRuns.filter(row => row.code === 0).map(row => row.minutes)),
      medianInputTokens: median(reported.map(row => row.audit.usage.input_tokens)),
      medianUncachedInputTokens: median(reported.map(row => row.audit.usage.input_tokens - row.audit.usage.cached_input_tokens)),
    }];
  }));
  const medians = Object.values(tasks).map(task => task.median);
  const opened = new Set(rows.flatMap(row => row.audit?.opened ?? []));
  const searched = new Set(rows.flatMap(row => row.audit?.searched ?? []));
  const skills = new Set(rows.flatMap(row => row.audit?.skills ?? []));
  return [arm, {
    tasks,
    score: medians.every(Number.isFinite) ? medians.reduce((sum, number) => sum + number, 0) / medians.length : null,
    agentRuns: rows.filter(row => row.code === 0).length,
    gradedRuns: rows.filter(row => Number.isFinite(row.score)).length,
    rootInstructionsAvailableAtStartup: rows.filter(row => row.code === 0).length,
    opened: [...opened].sort(),
    searchHits: [...searched].sort(),
    invokedSkills: [...skills].sort(),
    withoutOpenEvidence: inventory.files.filter(({ path }) => present(path, arm) && !opened.has(path)).map(({ path }) => path),
  }];
}));
const complete = Object.values(arms).every(arm => Number.isFinite(arm.score));
const winnerOfBC = complete && arms.B.score - arms.C.score >= 2 ? 'B' : 'C';
const selected = complete ? (arms.A.score - arms[winnerOfBC].score >= 2 ? 'A' : winnerOfBC) : null;
const failures = runs.flatMap(run => {
  const grade = grades.get(run.id);
  if (!grade) return [{ arm: run.arm, task: run.task, replicate: run.replicate, score: null }];
  const { failed, brokeExisting, verdict, score } = grade;
  if (score === 10) return [];
  return [{ arm: run.arm, task: run.task, replicate: run.replicate, score, failed, brokeExisting, judge: verdict?.why }];
});
const outsideCandidates = [...grades.values()].flatMap(row =>
  row.audit?.outside?.length ? [{ arm: row.arm, task: row.task, replicate: row.replicate, commands: row.audit.outside }] : []);
const result = JSON.stringify({ base: inventory.base, selected, arms, failures, outsideCandidates }, null, 2) + '\n';
if (output) writeFileSync(output, result, { flag: 'wx' });
else process.stdout.write(result);
