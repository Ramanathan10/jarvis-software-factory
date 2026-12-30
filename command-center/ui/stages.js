export const STAGES = [
  { id: 'scout', phases: ['scout'], planned: () => false },
  { id: 'planning', label: 'Plan', phases: ['planning', 'approval'], passed: 'Approved', passedBy: 'approve' },
  { id: 'testing', phases: ['testing', 'red'] },
  { id: 'building', phases: ['building'] },
  { id: 'gates', label: 'Gates', phases: ['gates', 'mutation'] },
  { id: 'review', phases: ['review'], passed: 'Passed' },
  { id: 'comparison', label: 'Before and after', phases: ['comparison-choice', 'comparison'], planned: story => story.comparisonRequested },
  { id: 'diagram', label: 'Architecture diagram', phases: ['diagram'], planned: story => story.diagramRequested || story.diagram },
  { id: 'publishing', label: 'Pull request', phases: ['publishing', 'ci', 'merge'] },
  { id: 'pr-review', phases: ['pr-review'], planned: story => story.prReview },
  { id: 'retro', phases: ['retro', 'lessons'] },
];

const byPhase = new Map(STAGES.flatMap(stage => stage.phases.map(phase => [phase, stage.id])));
export const stageOf = phase => byPhase.get(phase) ?? '';
export const stageById = id => STAGES.find(stage => stage.id === id);

export const oldestFirst = events => [...events].sort((a, b) => a.seq - b.seq);

const RETURNS = ['return-to-build', 'return-to-testing', 'replan', 'plan-feedback'];
const ENDINGS = ['handoff', 'plan', 'approve', 'comparison-choice', 'pr-opened', 'pr-ready', 'merged', ...RETURNS];
const PLUMBING = new Set(['assign-worker', 'release-worker', 'turn-started', 'turn-ended', 'jarvis-woken', 'jarvis-turn-started', 'jarvis-turn-ended', 'ack']);
export const isReturn = event => RETURNS.includes(event.type);
export const isPlumbing = event => PLUMBING.has(event.type);

export function spansOf(timeline, events) {
  if (!timeline) return [];
  const end = timeline.end ? Date.parse(timeline.end) : Infinity;
  const spans = timeline.steps.map((step, index) => ({
    phase: step.phase, from: Date.parse(step.at), to: index + 1 < timeline.steps.length ? Date.parse(timeline.steps[index + 1].at) : end, first: index === 0,
  }));
  const ordered = oldestFirst(events);
  const merged = ordered.findIndex(event => event.type === 'merged');
  if (!timeline.end || merged < 0) return spans;
  let span = { phase: ordered[merged].phase, from: end, to: Infinity };
  for (const event of ordered.slice(merged + 1)) {
    if (!event.phase || event.phase === span.phase) continue;
    const at = Date.parse(event.at);
    spans.push({ ...span, to: at });
    span = { phase: event.phase, from: at, to: Infinity };
  }
  spans.push(span);
  return spans;
}

export const phaseAt = (spans, at) => {
  const time = Date.parse(at);
  return spans.find(span => (time > span.from || (span.first && time === span.from)) && time <= span.to)?.phase;
};

export const eventsOf = (spans, events, phases) => events.filter(event => phases.includes(phaseAt(spans, event.at)));

export function visitsOf(spans, stage) {
  const visits = [];
  spans.forEach((span, index) => {
    if (stageOf(span.phase) !== stage) return;
    if (index && stageOf(spans[index - 1].phase) === stage) visits.at(-1).to = span.to;
    else visits.push({ from: span.from, to: span.to, before: spans[index - 1]?.phase });
  });
  return visits;
}

export const endingOf = own => oldestFirst(own).findLast(event => ENDINGS.includes(event.type));

export function returnsOf(spans, events, stage) {
  return visitsOf(spans, stage).flatMap(visit => {
    const event = visit.before && events.find(item => isReturn(item) && Date.parse(item.at) === visit.from && stageOf(item.phase) === stage);
    return event ? [{ event, from: visit.before }] : [];
  }).reverse();
}

export function gateResult(own) {
  const ordered = oldestFirst(own).filter(event => event.type === 'handoff');
  const last = { tests: ordered.findLast(event => event.phase === 'mutation'), mutants: ordered.findLast(event => event.phase !== 'mutation') };
  const of = (event, kind) => {
    if (event?.reusedPass) return { kind, reusedPass: event.reusedPass };
    if (event?.notRun) return { kind, notRun: event.notRun };
    if (event?.counts) return { kind, counts: event.counts };
    const earlier = ordered.findLast(item => item.counts && (item.phase === 'mutation') === (kind === 'tests'));
    return earlier && { kind, counts: earlier.counts, earlier: true };
  };
  return [of(last.tests, 'tests'), of(last.mutants, 'mutants')].filter(Boolean);
}

function gateOutcome(own) {
  const results = gateResult(own);
  const skipped = results.filter(result => result.notRun).map(result => result.kind);
  if (skipped.length === 2) return { state: 'not-run', label: 'Not run' };
  if (skipped.length) return { state: 'not-run', label: skipped[0] === 'tests' ? 'Tests not run' : 'Mutation not run' };
  const tests = results.find(result => result.kind === 'tests' && !result.earlier);
  return tests?.counts.failed === 0 ? { state: 'done', label: 'Passed' } : { state: 'done', label: 'Done' };
}

export function outcomeOf(story, stage, spans, events) {
  const entry = stageById(stage);
  if (entry.phases.includes(story.phase)) return { state: 'current', label: 'Current stage' };
  const merged = stage === 'retro' && story.retro?.mergedAt;
  if (!merged && !visitsOf(spans, stage).length) return story.phase === 'closed' ? { state: 'skipped', label: 'Skipped' } : { state: 'todo', label: 'Not started' };
  const own = eventsOf(spans, events, entry.phases);
  const ending = endingOf(own);
  if (ending && isReturn(ending)) return { state: 'returned', label: 'Sent back' };
  if (ending?.type === 'merged' && stage === 'publishing') return { state: 'done', label: 'Merged' };
  if (stage === 'gates') return gateOutcome(own);
  return { state: 'done', label: ending && entry.passed && (!entry.passedBy || ending.type === entry.passedBy) ? entry.passed : 'Done' };
}

export const shownStages = (story, spans) => STAGES.filter(stage => !stage.planned || stage.phases.includes(story.phase)
  || Boolean(stage.planned(story)) || visitsOf(spans, stage.id).length > 0);

export function questionsOf(story, spans, events, stage) {
  const asked = new Map();
  for (const question of story.questions ?? []) {
    const prompt = question.prompt?.trim();
    const event = events.find(item => item.type === 'question' && prompt && item.detail?.trim() === prompt)
      ?? events.find(item => item.type === 'answer' && item.question === question.id);
    asked.set(question, event && stageOf(phaseAt(spans, event.at)));
  }
  return (story.questions ?? []).filter(question => (question.answer !== undefined && question.answer !== null || question.withdrawn) && (!stage || asked.get(question) === stage));
}

export const workersOf = own => oldestFirst(own).filter(event => event.type === 'assign-worker' && event.worker?.id)
  .map(event => ({ id: event.worker.id, role: event.worker.role, at: event.at })).reverse();
