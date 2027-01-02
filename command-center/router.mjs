import { row } from '../adapters/harnesses.mjs';
import { pullRequestUrl } from '../mission-console/pull-request-url.mjs';

export const startFailure = 'The Command Center could not start';

const nextRole = new Set(['planning', 'testing', 'building', 'gates', 'review', 'comparison', 'diagram', 'publishing']);
const entries = new Set(['handoff', 'return-to-build', 'return-to-testing', 'diagram-start', 'plan-feedback']);
const owner = new Set(['answer', 'comparison-choice']);
const watchedHosts = new Set(['github', 'azure-devops']);

export function route({ story, history, pending, tracker, failed, releasing }) {
  const left = { action: 'jarvis' };
  const observed = pending.filter(event => event.type === 'pr-observed');
  if (row(story.harness).workers !== 'command-line' || !pending.length || story.blocked || story.cleanup || story.questions.some(question => !question.answer && !question.withdrawn) ||
    pending.some(event => failed.has(event.seq) || event.type === 'turn-ended' || owner.has(event.type))) return left;
  if (observed.length) {
    const merged = !story.worker && tracker === 'none' && ['ci', 'merge'].includes(story.phase) && story.prObservation?.status === 'merged' &&
      observed.some(event => event.url === undefined && event.observation.status === 'merged');
    return merged ? { action: 'merge' } : left;
  }
  if (story.worker) return left;
  if (releasing && ['red', 'mutation'].includes(story.phase)) return { action: 'wait' };
  const ordered = [...history].sort((a, b) => a.seq - b.seq);
  let at = ordered.length - 1;
  while (at > 0 && ordered[at - 1].phase === story.phase) at -= 1;
  const entry = ordered[at];
  const quiet = !pending.some(event => event.seq > entry.seq);
  if (quiet && story.phase === 'approval' && entry.type === 'plan') return { action: 'acknowledge' };
  if (quiet && story.phase === 'ci' && entry.type === 'pr-opened' && tracker === 'none' && watchedHosts.has(pullRequestUrl(story.pr)?.kind)) return { action: 'acknowledge' };
  const tried = ordered.slice(at + 1).some(event => event.type === 'assign-worker' || (event.by === 'jarvis' && event.detail?.startsWith(startFailure)));
  return nextRole.has(story.phase) && entries.has(entry.type) && entry.by !== 'jarvis' && !tried ? { action: 'start' } : left;
}
