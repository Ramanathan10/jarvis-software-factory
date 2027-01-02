import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { phases, roles } from '../mission-console/roles.mjs';

const factoryFile = path => fileURLToPath(new URL('../' + path, import.meta.url));
const daemonNotice = /^The Command Center could not /;

function runbookRules(phase) {
  const runbook = readFileSync(factoryFile('skills/jarvis/RUNBOOK.md'), 'utf8').replace(/\r\n/g, '\n');
  const bullets = from => (from.split(/\n(?:#{1,4} |\|)/)[0].match(/^- .+/gm) ?? []).join('\n');
  const after = marker => runbook.slice(runbook.indexOf(marker) + marker.length);
  const row = runbook.split('\n').find(line => line.startsWith('|') && line.split('|')[2]?.includes('`' + phase + '`'));
  return {
    sections: row.split('|')[3].trim(),
    limit: /^The limit, quoted in the kickoff: "(.+)"$/m.exec(runbook)[1],
    exceptions: bullets(after('The exceptions, quoted in the kickoff:')),
    rules: bullets(after('# Rules quoted in the kickoff\n')),
  };
}

export function workerKickoff({ story, history, dbPath }) {
  const ordered = [...history].sort((a, b) => a.seq - b.seq);
  let at = ordered.length - 1;
  while (at > 0 && ordered[at - 1].phase === story.phase) at -= 1;
  const testing = ['gates', 'publishing'].includes(story.phase) ? ordered.filter(event => event.type === 'handoff' && event.phase === 'red') : [];
  const { sections, limit, exceptions, rules } = runbookRules(story.phase);
  const answers = story.questions.filter(question => question.answer && !question.id.startsWith('action-jarvis-'));
  const notes = ordered.filter(event => event.type === 'activity' && event.by === 'jarvis' && !daemonNotice.test(event.detail));
  return [
    'You are ' + roles[phases[story.phase][0]].alias + ', the dedicated worker for console story ' + story.id + ' in ' + story.phase +
      '. Jarvis directs; you do this phase through the ai-sdlc skill.',
    'Work item, verbatim:\n' + story.brief,
    'What moved the story here (event seq ' + ordered[at].seq + '). Verify what it says is done rather than redoing it:\n' + ordered[at].detail,
    ...testing.map(event => 'The testing handoff (event seq ' + event.seq + '). Cover each test it says it could not run:\n' + event.detail),
    ...(answers.length ? ['Owner\'s answers, verbatim:\n' + answers.map(question => question.prompt + '\n=> ' + question.answer).join('\n\n')] : []),
    ...(notes.length ? ['Notes from Jarvis:\n' + notes.map(event => event.detail).join('\n')] : []),
    'Repository: ' + (story.repo ?? '(read the worktree remote)') + '\nWorktree: ' + story.worktree + '\nBranch: ' + story.branch +
      '\nFetch first, and record assign-worktree if the story does not have it.',
    'Console CLI: node ' + factoryFile('mission-console/jarvis.mjs') + ' snapshot|record <db>, or handover <db> ' + story.id +
      '\nConsole database: ' + dbPath + '\nUse the current revision and a fresh key on every write. The approved plan is the spec and `story.plan` in the handover.',
    'AI SDLC skill: ' + factoryFile('skills/ai-sdlc/SKILL.md') + '\nSections to read: ' + sections + '\n' + limit + '\nExceptions:\n' + exceptions,
    ...(story.phase === 'publishing' ? ['Publish through the pull-request skill: ' + factoryFile('skills/pull-request/SKILL.md')] : []),
    ...(story.phase === 'retro' ? ['The pull request has merged: ' + (story.retro?.mergeDetail ?? ordered[at].detail)] : []),
    'Rules:\n' + rules,
  ].join('\n\n');
}
