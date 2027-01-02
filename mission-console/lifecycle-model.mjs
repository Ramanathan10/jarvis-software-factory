import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from './store.mjs';

const ID = 's';
const WORKER = 'W';
const RELEASED = 'R';
const PR = 'https://github.com/acme/widgets/pull/1';
const LESSONS = ['https://github.com/acme/widgets/pull/2', 'https://github.com/acme/widgets/pull/3'];
const HEADS = ['a'.repeat(40), 'b'.repeat(40)];
const THREAD = 'PRRT_1';
const SENT_BACK = [{ author: 'reviewer-a', path: 'src/a.mjs', line: 1, comment: 'Rename.', outcome: 'to-build', thread: THREAD }];

export const guarded = ['mode', 'approved', 'phase', 'harness', 'branch', 'questions', 'worker', 'releasedWorker', 'blocked', 'cleanup', 'pr', 'prObservation', 'readyHead', 'requiredPipelines', 'pipelineRuns', 'diagram', 'diagramRequested', 'comparisonRequested', 'comparisonDecision', 'retro', 'prReview', 'prOwed', 'jarvis', 'deleted'];
export const unguarded = ['id', 'title', 'brief', 'worktree', 'revision', 'createdAt', 'updatedAt', 'activity', 'draftPlan', 'plan', 'planSeq',
  'feedback', 'reviewRounds', 'reviewLimitAnswer', 'files', 'artifacts', 'pipeline', 'repo', 'prPosted', 'prSeen', 'conflictFresh', 'conflictHead', 'conflictCleared', 'feedbackKeys'];

const blocking = review => review.changesRequested.length > 0 || review.unresolved > 0 || Boolean(review.moreThreads || review.moreOpinions);

function review(blocked) {
  return { approvals: [], changesRequested: blocked ? ['reviewer-a'] : [], unresolved: blocked ? 1 : 0, earlier: blocked ? 0 : 1,
    items: [], keys: blocked ? ['PRRT_1:PRRC_1'] : [], more: false, lastActivityAt: '2026-01-01T00:00:00.000Z' };
}

export function abstract(story) {
  if (story.deleted) return { deleted: true };
  const state = { ...(story.mode ? { mode: story.mode } : {}), ...(story.approved ? { approved: true } : {}), phase: story.phase, harness: story.harness, branch: story.branch,
    questions: story.questions.map(question => ({ id: question.id, ...(question.modeChoice ? { modeChoice: true, options: question.options } : {}),
      ...(question.answer || question.withdrawn ? { answer: 'Settled.' } : {}) })) };
  if (story.comparisonDecision) state.comparisonDecision = story.comparisonDecision;
  if (story.prOwed?.length) state.prOwed = true;
  if (story.worker) state.worker = story.worker.session === undefined ? { id: WORKER, sessionless: true } : { id: WORKER, ...(story.worker.turn ? { turn: { pid: story.worker.turn.pid } } : {}) };
  if (story.releasedWorker) state.releasedWorker = true;
  if (story.blocked) state.blocked = true;
  if (story.cleanup) state.cleanup = true;
  if (story.pr) state.pr = story.pr;
  else if (story.comparisonRequested !== undefined && !story.diagram) state.comparisonRequested = story.comparisonRequested;
  const waiting = Boolean(story.retro?.lessonPrs?.length) && story.phase !== 'closed';
  if (story.prObservation && waiting) state.prObservation = { status: story.prObservation.status };
  else if (story.prObservation && !story.cleanup) state.prObservation = { head: story.prObservation.head, status: story.prObservation.status,
    ...(story.prObservation.review ? { blocking: blocking(story.prObservation.review) } : {}),
    ...(story.prObservation.merge === 'conflicting' && story.prObservation.status === 'passed' && !story.prObservation.review ? { conflicting: true } : {}) };
  if (story.readyHead && !waiting) state.readyHead = story.readyHead;
  if (story.requiredPipelines) state.requiredPipelines = story.requiredPipelines;
  if (story.pipelineRuns) state.pipelineRuns = story.pipelineRuns.map(({ name, head, result }) => ({ name, head, result }));
  if (story.diagram && !waiting) state.diagram = { returnPhase: story.diagram.returnPhase };
  const redrawing = story.phase === 'diagram' && story.diagram.returnPhase !== 'publishing';
  if (story.diagramRequested && !story.diagram?.completedAt && !redrawing && !story.retro?.mergedAt && story.phase !== 'closed' && !waiting) state.diagramDue = true;
  const lessons = story.phase === 'closed' ? [] : story.retro?.lessonPrs ?? [];
  if (story.retro) state.retro = { ...(story.retro.returnPhase && !story.retro.completedAt ? { returnPhase: story.retro.returnPhase } : {}), ...(story.retro.completedAt ? { completed: true } : {}), ...(story.retro.mergedAt ? { merged: true } : {}),
    ...(lessons.length ? { lessons: Object.fromEntries(lessons.map(item => [item.url.split('/').pop(), ['merged', 'closed'].includes(item.observation?.status) ? item.observation.status : 'open']).sort()) } : {}) };
  if (story.prReview && !waiting) state.prReview = { returnPhase: story.prReview.returnPhase };
  if (story.jarvis?.turn) state.jarvis = { turn: { pid: story.jarvis.turn.pid } };
  else if (story.jarvis?.waking) state.jarvis = { waking: true };
  return state;
}

function concrete(state) {
  if (state.deleted) return { id: ID, deleted: true };
  const { diagramDue, prOwed, ...kept } = state;
  const story = { id: ID, title: 'Story', brief: 'Brief.', worktree: '/worktrees/story', revision: 1, files: [], ...kept,
    ...(diagramDue ? { diagramRequested: 'Scope.' } : {}),
    questions: state.questions.map(question => ({ prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0, ...question })) };
  if (prOwed) story.prOwed = [{ thread: THREAD, author: 'reviewer-a', path: 'src/a.mjs', line: 1 }];
  if (state.comparisonDecision) story.questions[0].options = ['Accept', 'Request changes'];
  if (state.worker) {
    const { sessionless, ...worker } = state.worker;
    story.worker = { ...worker, role: 'scout', ...(sessionless ? {} : { session: 'session-1' }), ...(worker.turn ? { turn: { ...worker.turn, log: 'turn.log' } } : {}) };
  }
  if (state.releasedWorker) story.releasedWorker = { id: RELEASED, role: 'scout', session: 'session-0', turn: { pid: 4141, log: 'released.log', at: 'then' } };
  if (state.blocked) story.blocked = 'Blocked.';
  if (state.cleanup) story.cleanup = {};
  if (state.retro) story.retro = { ...(state.retro.returnPhase ? { returnPhase: state.retro.returnPhase } : {}), startedAt: 'then', detail: 'Retro.', ...(state.retro.completed ? { completedAt: 'then' } : {}), ...(state.retro.merged ? { mergedAt: '2026-01-01T00:00:00.000Z' } : {}),
    ...(state.retro.lessons ? { lessonPrs: Object.entries(state.retro.lessons).map(([number, status]) => ({ url: 'https://github.com/acme/widgets/pull/' + number, worktree: '/worktrees/story', branch: 'story', at: 'then',
      ...(status === 'open' ? {} : { observation: { head: HEADS[0], status, failedCount: 0, failures: [] } }) })) } : {}) };
  if (state.jarvis) story.jarvis = { session: 'jarvis-1', handled: 1, ...(state.jarvis.turn ? { turn: { ...state.jarvis.turn, log: 'jarvis.log' } } : { waking: 'now' }) };
  if (state.prObservation) {
    const { blocking: blocked, conflicting, ...observed } = state.prObservation;
    story.prObservation = { ...observed, ...(conflicting ? { merge: 'conflicting' } : {}), failedCount: observed.status === 'failed' ? 1 : 0,
      failures: observed.status === 'failed' ? ['test'] : [], ...(blocked === undefined ? {} : { review: review(blocked) }) };
  }
  return story;
}

export function eventInputs(evidence) {
  const detail = { detail: 'Evidence.' };
  const worker = { assignment: WORKER };
  return [
    ['select-harness', { harness: 'Codex' }],
    ['question', { question: 'q1', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 }],
    ['question', { question: 'q1', comparison: true, prompt: 'Accept?', options: ['Accept', 'Request changes'], recommended: 0 }],
    ['answer', { question: 'q1', answer: 0 }],
    ['answer', { question: 'q1', answer: 1 }],
    ['withdraw-question', { question: 'q1', detail: 'Superseded.' }],
    ['draft-plan', { ...worker, detail: 'Draft.' }],
    ['plan', { detail: 'Plan.' }],
    ['plan', { detail: 'Plan.', comparison: false }],
    ['plan', { detail: 'Plan.', comparison: true, diagram: 'Scope.' }],
    ['approve', {}],
    ['plan-feedback', { note: 'Change it.' }],
    ['activity', { ...worker, ...detail }],
    ['activity', detail],
    ['artifact', { ...worker, kind: 'after', path: evidence, ...detail }],
    ['assign-worker', { session: 'session-1' }],
    ['assign-worker', { provisional: true }],
    ['worker-session', { ...worker, session: 'session-1' }],
    ['release-worker', { ...worker, ...detail }],
    ['turn-started', { ...worker, pid: 4242, log: 'turn.log' }],
    ['turn-ended', { ...worker, outcome: 'ended', ...detail }],
    ['turn-ended', { assignment: RELEASED, outcome: 'ended', ...detail }],
    ['handoff', { ...detail, command: 'node --test' }],
    ['diagram-start', detail],
    ['retro-start', detail],
    ['pr-review-start', detail],
    ...LESSONS.flatMap(url => [['lesson-pr', { ...worker, url }], ['lesson-pr', { by: 'jarvis', url }]]),
    ['return-to-build', detail],
    ['return-to-build', { ...detail, threads: SENT_BACK }],
    ['return-to-testing', detail],
    ['replan', detail],
    ['assign-worktree', { branch: 'story', worktree: '/worktrees/story' }],
    ['blocked', detail],
    ['resume', detail],
    ['comparison-choice', { run: true }],
    ['comparison-choice', { run: false }],
    ['pr-opened', { url: PR }],
    ['pr-opened', { url: PR + '/files' }],
    ['pr-opened', { url: 'https://GitHub.com/acme/widgets/pull/1#discussion_r1' }],
    ['pr-ready', detail],
    ...HEADS.map(head => ['pr-ready', { ...detail, head }]),
    ['pr-recheck', detail],
    ['merged', detail],
    ...HEADS.flatMap(head => ['failed', 'passed', 'merged', 'running', 'no-checks', 'closed'].map(status => ['pr-observed', {
      url: PR, observation: { head, status, failedCount: status === 'failed' ? 1 : 0, failures: status === 'failed' ? ['test'] : [] },
    }])),
    ...HEADS.flatMap(head => [true, false].map(blocked => ['pr-observed', {
      url: PR, observation: { head, status: 'passed', failedCount: 0, failures: [], review: review(blocked) },
    }])),
    ['pr-observed', {
      url: PR, observation: { head: HEADS[0], status: 'passed', failedCount: 0, failures: [], review: { ...review(false), more: true, moreThreads: true } },
    }],
    ['pr-observed', {
      url: PR, observation: { head: HEADS[0], status: 'passed', failedCount: 0, failures: [], review: { ...review(false), answered: [THREAD] } },
    }],
    ...HEADS.map(head => ['pr-observed', {
      url: PR, observation: { head, status: 'passed', failedCount: 0, failures: [], merge: 'conflicting' },
    }]),
    ...LESSONS.flatMap(url => ['running', 'merged', 'closed'].map(status => ['pr-observed', {
      url, observation: { head: HEADS[0], status, failedCount: 0, failures: [] },
    }])),
    ['request-cleanup', {}],
    ['cleanup-blocked', detail],
    ['complete-cleanup', detail],
  ];
}

export function modeInputs(evidence) {
  const around = new Set(['question', 'answer', 'withdraw-question', 'approve', 'plan-feedback', 'assign-worker', 'release-worker', 'blocked', 'resume',
    'return-to-build', 'return-to-testing', 'replan', 'retro-start', 'pr-review-start', 'pr-opened', 'pr-ready', 'merged']);
  const done = { detail: 'Evidence.', command: 'node --test' };
  return [
    ...eventInputs(evidence).filter(([type, input]) => around.has(type) && !input.comparison),
    ['question', { question: 'q1', modeChoice: true, prompt: 'Which mode?', options: ['Fast', 'Standard', 'Strict'], recommended: 0 }],
    ['answer', { question: 'q1', answer: 2 }],
    ['plan', { detail: 'Plan.', comparison: false }],
    ...['fast', 'standard', 'strict'].map(mode => ['plan', { detail: 'Plan.', comparison: false, mode }]),
    ['replan', { detail: 'Evidence.', mode: 'strict' }],
    ['handoff', done],
    ['handoff', { ...done, reviewMethod: 'adversarial' }],
    ['handoff', { ...done, counts: { passed: 1, failed: 0 } }],
    ['handoff', { ...done, counts: { killed: 1, total: 1 } }],
  ];
}

export const jarvisEvents = ['jarvis-woken', 'jarvis-turn-started', 'jarvis-turn-ended'];

export function jarvisInputs(evidence) {
  const around = new Set(['question', 'answer', 'assign-worker', 'worker-session', 'release-worker', 'turn-started', 'turn-ended', 'blocked', 'resume', 'request-cleanup', 'cleanup-blocked', 'complete-cleanup']);
  return [
    ...eventInputs(evidence).filter(([type]) => around.has(type)),
    ['question', { question: 'action-jarvis-1', prompt: 'Action for you: Jarvis could not run.', options: ['Done', 'Hold'], recommended: 0 }],
    ['answer', { question: 'action-jarvis-1', answer: 1 }],
    ['jarvis-woken', { handled: 1 }],
    ['jarvis-turn-started', { session: 'jarvis-1', pid: 4343, log: 'jarvis.log' }],
    ['jarvis-turn-ended', { outcome: 'failed', code: 1, detail: 'Evidence.' }],
  ];
}

export function explore({ open = openStore, limit = 600000, mode, inputs: choose = eventInputs, progress, every = 25000 } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'lifecycle-model-'));
  const evidence = join(folder, 'after.png');
  writeFileSync(evidence, 'png');
  const path = 'file:lifecycle-' + process.pid + '-' + Date.now() + '?mode=memory&cache=shared';
  const raw = new DatabaseSync(path);
  const store = open(path);
  const put = raw.prepare('INSERT INTO stories VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET state = excluded.state');
  const get = raw.prepare('SELECT state FROM stories WHERE id = ?');
  const forget = raw.prepare('DELETE FROM events WHERE story = ?');
  const inputs = choose(evidence);
  let key = 0;
  try {
    store.record({ story: ID, key: 'k' + key++, type: 'create', mode, title: 'Story', detail: 'Brief.', branch: 'story', worktree: '/worktrees/story', harness: 'Codex' });
    const first = abstract(JSON.parse(get.get(ID).state));
    const states = new Map();
    for (const [state, path] of [[first, []], [{ ...first, phase: 'scout' }, ['create-in-scout']]]) {
      const id = JSON.stringify(state);
      states.set(id, { id, state, path, edges: [] });
      if (progress && states.size > 1 && states.size % every === 0) progress({ states: states.size, done: 0 });
    }
    const queue = [...states.keys()];
    for (let at = 0; at < queue.length; at += 1) {
      const id = queue[at];
      const node = states.get(id);
      if (node.state.deleted) continue;
      for (const [type, input] of inputs) {
        put.run(ID, JSON.stringify(concrete(node.state)));
        forget.run(ID);
        try {
          store.record({ ...input, story: ID, type, key: 'k' + key++, revision: 1 });
        } catch (error) {
          if (!error.status) throw error;
          continue;
        }
        const next = abstract(JSON.parse(get.get(ID).state));
        let target = states.get(JSON.stringify(next));
        if (!target) {
          if (states.size >= limit) throw new Error('More than ' + limit + ' story states: the abstraction no longer bounds the store.');
          target = { id: JSON.stringify(next), state: next, path: [...node.path, type], edges: [] };
          states.set(target.id, target);
          queue.push(target.id);
          if (progress && states.size % every === 0) progress({ states: states.size, done: at });
        }
        node.edges.push({ type, input, to: target.id });
      }
    }
    return states;
  } finally {
    raw.close();
    store.close();
    rmSync(folder, { recursive: true, force: true });
  }
}

export function canReach(states, goal) {
  const into = new Map([...states.keys()].map(id => [id, []]));
  for (const [id, node] of states) for (const edge of node.edges) into.get(edge.to).push(id);
  const reached = new Set([...states].filter(([, node]) => goal(node.state)).map(([id]) => id));
  const queue = [...reached];
  while (queue.length) for (const from of into.get(queue.shift())) if (!reached.has(from)) { reached.add(from); queue.push(from); }
  return reached;
}

export function follow(states, id, types) {
  for (const type of types) {
    const edge = states.get(id).edges.find(item => item.type === type);
    if (!edge) return null;
    id = edge.to;
  }
  return states.get(id).state;
}

export function jarvisTable(markdown) {
  const rows = markdown.split('\n').filter(line => /^\| \d+\. /.test(line));
  const names = text => [...text.matchAll(/`([a-z-]+)`/g)].map(match => match[1]);
  return rows.map(line => {
    const [, row, phases, record] = line.split('|').map(cell => cell.trim());
    return { row, phases: names(phases), events: names(record) };
  });
}
