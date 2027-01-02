import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { roles, phases } from '../mission-console/roles.mjs';
import { openStore } from '../mission-console/store.mjs';
import { workerKickoff } from './kickoff.mjs';

const runbook = readFileSync(new URL('../skills/jarvis/RUNBOOK.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const link = 'https://github.com/owner/repo/issues/5';
const brief = link + '\n\nExport selected rows.\nKeep unselected rows private.';
const pr = 'https://github.com/owner/repo/pull/7';

function fixture(t) {
  const folder = mkdtempSync(join(tmpdir(), 'factory-worker-kickoff-'));
  const dbPath = join(folder, 'stories.sqlite');
  const store = openStore(dbPath);
  t.after(() => {
    store.close();
    rmSync(folder, { recursive: true, force: true });
  });
  let key = 0;
  const story = () => store.snapshot()[0];
  const write = (type, fields = {}) => store.record({ story: 'kk-1', type, key: 'k' + (key += 1), ...(type === 'create' ? {} : { revision: story().revision }), ...fields });
  write('create', { title: 'Export', detail: brief, branch: 'story/kk-1-export', worktree: folder, harness: 'Claude Code', repo: 'owner/repo' });
  write('question', { question: 'rows', prompt: 'Which rows should be exported?', options: ['All rows', 'Selected rows only'], recommended: 1 });
  write('answer', { question: 'rows', answer: 'Selected rows only' });
  write('plan', { detail: 'PLAN-TEXT-NOT-PASTED', comparison: false });
  write('approve');
  const handoff = detail => write('handoff', { detail, command: 'node --test' });
  const build = () => workerKickoff({ story: story(), history: store.history('kk-1'), dbPath });
  return { folder, dbPath, story, write, handoff, build };
}

const toBuilding = rig => {
  rig.handoff('Tests written.');
  rig.handoff('RED-EVIDENCE: 3 tests fail.\nThe export function is missing.');
};

const row = phase => {
  const line = runbook.split('\n').find(text => text.startsWith('|') && text.split('|')[2]?.includes('`' + phase + '`'));
  return line.split('|')[3].trim();
};

test('the kickoff names the role, the story, the work item and every stored fact a worker needs', t => {
  const rig = fixture(t);
  toBuilding(rig);
  rig.write('activity', { by: 'jarvis', detail: 'Owner asked in chat for a full mutation run.' });
  rig.write('activity', { by: 'jarvis', detail: 'The Command Center could not start the implementer: NOISE-FAILURE.' });
  rig.write('activity', { by: 'jarvis', detail: 'The Command Center could not deliver the owner\'s answer (event seq 1) to this worker: NOISE-DELIVERY. It stays pending, and Jarvis is being woken.' });
  const text = rig.build();
  const needed = [
    roles[phases.building[0]].alias, 'kk-1', link, brief,
    'RED-EVIDENCE: 3 tests fail.\nThe export function is missing.',
    'Which rows should be exported?', 'Selected rows only',
    'Owner asked in chat for a full mutation run.',
    'owner/repo', rig.folder, 'story/kk-1-export', rig.dbPath,
    fileURLToPath(new URL('../mission-console/jarvis.mjs', import.meta.url)),
    fileURLToPath(new URL('../skills/ai-sdlc/SKILL.md', import.meta.url)),
    row('building'),
  ];
  assert.deepEqual(needed.filter(part => !text.includes(part)), []);
  assert.match(text, /verify/i);
  assert.doesNotMatch(text, /NOISE-|PLAN-TEXT-NOT-PASTED/);
});

test('the kickoff quotes the runbook\'s limit, exceptions and kickoff rules', t => {
  const rig = fixture(t);
  toBuilding(rig);
  const text = rig.build();
  const limit = /^The limit, quoted in the kickoff: "(.+)"$/m.exec(runbook)[1];
  const exceptions = runbook.slice(runbook.indexOf('The exceptions, quoted in the kickoff:')).split('\n|')[0].split('\n').filter(line => line.startsWith('- '));
  const heading = /^#{2,4} Rules quoted in the kickoff$/m.exec(runbook);
  assert.ok(heading, 'the runbook has a "Rules quoted in the kickoff" heading');
  const rules = runbook.slice(heading.index + heading[0].length).split(/\n#{1,4} /)[0].split('\n').filter(line => line.startsWith('- '));
  assert.ok(rules.length && exceptions.length);
  assert.deepEqual([limit, ...exceptions.map(line => line.slice(2)), ...rules.map(line => line.slice(2))].filter(part => !text.includes(part)), []);
});

test('the kickoff rules carry the console-write rules and say when a full mutation request is spent', t => {
  const rig = fixture(t);
  toBuilding(rig);
  const rules = rig.build().split('\n\nRules:\n')[1].split('\n');
  const needed = [
    'One console write per command', 'confirm it printed a `seq` before the next one', 'never chain `release-worker`',
    'Build the JSON in a file or with `JSON.stringify`', 'with the Write and Edit tools, never inside a script\'s string literal',
    'A full mutation run request is spent once a `handoff` or `pr-opened` reports a passing full run for it',
  ];
  assert.deepEqual(needed.filter(part => !rules.some(line => line.startsWith('- ') && line.includes(part))), []);
});

test('each phase gets its own row of sections', t => {
  const rig = fixture(t);
  toBuilding(rig);
  rig.handoff('Built.');
  assert.equal(rig.story().phase, 'gates');
  assert.ok(rig.build().includes(row('gates')));
});

test('the gates and publishing kickoffs quote every testing handoff that entered red', t => {
  const rig = fixture(t);
  const first = rig.handoff('First round.\nCould not run: e2e/scenarios/import.mjs.');
  rig.handoff('Red.');
  rig.write('return-to-testing', { detail: 'A test is invalid.' });
  const tested = rig.handoff('Tests fixed.\nCould not run: e2e/scenarios/export.mjs.');
  assert.equal(rig.story().phase, 'red');
  rig.write('activity', { detail: 'Verifying the tests are red.' });
  rig.handoff('RED-AGAIN.');
  const quoted = (event, detail) => 'The testing handoff (event seq ' + event.seq + '). Cover each test it says it could not run:\n' + detail;
  const quote = quoted(first, 'First round.\nCould not run: e2e/scenarios/import.mjs.') + '\n\n' + quoted(tested, 'Tests fixed.\nCould not run: e2e/scenarios/export.mjs.');
  assert.ok(!rig.build().includes(quote), 'building');
  rig.handoff('Built.');
  assert.equal(rig.story().phase, 'gates');
  const quotes = () => rig.build().split('The testing handoff (event seq ').length - 1;
  assert.ok(rig.build().includes(quote), 'gates');
  assert.equal(quotes(), 2, 'gates');
  for (const detail of ['Gates passed.', 'Mutants killed.', 'Reviewed.']) rig.handoff(detail);
  assert.equal(rig.story().phase, 'publishing');
  assert.ok(rig.build().includes(quote), 'publishing');
  assert.equal(quotes(), 2, 'publishing');
});

test('a publishing kickoff points at the pull-request skill, and a retro kickoff says the PR merged', t => {
  const rig = fixture(t);
  toBuilding(rig);
  for (const detail of ['Built.', 'Gates passed.', 'Mutants killed.', 'Reviewed.']) rig.handoff(detail);
  assert.equal(rig.story().phase, 'publishing');
  const skill = fileURLToPath(new URL('../skills/pull-request/SKILL.md', import.meta.url));
  assert.ok(rig.build().includes(skill));
  rig.write('pr-opened', { url: pr, detail: 'Opened.' });
  rig.write('merged', { by: 'jarvis', detail: 'MERGE-NOTE: merged at abc123.' });
  assert.equal(rig.story().phase, 'retro');
  assert.ok(rig.build().includes('MERGE-NOTE: merged at abc123.'));
});

const factoryPath = path => fileURLToPath(new URL('../' + path, import.meta.url));
const bulletsAfter = marker => runbook.slice(runbook.indexOf(marker) + marker.length).split(/\n(?:#{1,4} |\|)/)[0]
  .split('\n').filter(line => line.startsWith('- ')).join('\n');
const quoted = {
  limit: /^The limit, quoted in the kickoff: "(.+)"$/m.exec(runbook)[1],
  exceptions: bulletsAfter('The exceptions, quoted in the kickoff:'),
  rules: bulletsAfter('# Rules quoted in the kickoff\n'),
};

const made = (phase, fields = {}) => ({ id: 'kk-9', phase, brief, repo: 'owner/repo', worktree: '/work/kk-9', branch: 'story/kk-9', questions: [], ...fields });
const recorded = (seq, type, phase, detail, fields = {}) => ({ seq, type, phase, detail, ...fields });

function expected(story, { seq, detail, answers, notes, repo = 'owner/repo', extra = [] }) {
  return [
    'You are ' + roles[phases[story.phase][0]].alias + ', the dedicated worker for console story kk-9 in ' + story.phase + '. Jarvis directs; you do this phase through the ai-sdlc skill.',
    'Work item, verbatim:\n' + brief,
    'What moved the story here (event seq ' + seq + '). Verify what it says is done rather than redoing it:\n' + detail,
    ...(answers ? ['Owner\'s answers, verbatim:\n' + answers] : []),
    ...(notes ? ['Notes from Jarvis:\n' + notes] : []),
    'Repository: ' + repo + '\nWorktree: /work/kk-9\nBranch: story/kk-9\nFetch first, and record assign-worktree if the story does not have it.',
    'Console CLI: node ' + factoryPath('mission-console/jarvis.mjs') + ' snapshot|record <db>, or handover <db> kk-9\nConsole database: /work/stories.sqlite\nUse the current revision and a fresh key on every write. The approved plan is the spec and `story.plan` in the handover.',
    'AI SDLC skill: ' + factoryPath('skills/ai-sdlc/SKILL.md') + '\nSections to read: ' + row(story.phase) + '\n' + quoted.limit + '\nExceptions:\n' + quoted.exceptions,
    ...extra,
    'Rules:\n' + quoted.rules,
  ].join('\n\n');
}

const built = (story, history) => workerKickoff({ story, history, dbPath: '/work/stories.sqlite' });

test('the whole kickoff, with answers and notes, in event order', () => {
  const story = made('building', { questions: [
    { id: 'rows', prompt: 'Which rows?', answer: 'Selected' },
    { id: 'action-jarvis-4', prompt: 'Jarvis failed.', answer: 'Done' },
    { id: 'open', prompt: 'Still open?' },
    { id: 'format', prompt: 'Which format?', answer: 'CSV' },
  ] });
  const history = [
    recorded(5, 'activity', 'building', 'Second note.', { by: 'jarvis' }),
    recorded(1, 'create', 'planning', 'Export'),
    recorded(2, 'handoff', 'building', 'Red: one test fails.'),
    recorded(3, 'activity', 'building', 'A worker\'s own note.'),
    recorded(4, 'activity', 'building', 'First note: The Command Center could not be blamed.', { by: 'jarvis' }),
    recorded(6, 'answer', 'building', 'Not a note.', { by: 'jarvis' }),
    recorded(7, 'activity', 'building', 'The Command Center could not start the implementer.', { by: 'jarvis' }),
  ];
  assert.equal(built(story, history), expected(story, { seq: 2, detail: 'Red: one test fails.',
    answers: 'Which rows?\n=> Selected\n\nWhich format?\n=> CSV',
    notes: 'First note: The Command Center could not be blamed.\nSecond note.' }));
});

test('the whole kickoff for a story with no repository, entered by its first event', () => {
  const story = made('planning', { repo: undefined });
  const history = [recorded(1, 'create', 'planning', 'Export'), recorded(2, 'activity', 'planning', 'Scouting.')];
  assert.equal(built(story, history), expected(story, { seq: 1, detail: 'Export', repo: '(read the worktree remote)' }));
});

test('the whole publishing kickoff', () => {
  const story = made('publishing');
  assert.equal(built(story, [recorded(1, 'handoff', 'publishing', 'Reviewed.')]), expected(story, { seq: 1, detail: 'Reviewed.',
    extra: ['Publish through the pull-request skill: ' + factoryPath('skills/pull-request/SKILL.md')] }));
});

test('the whole retro kickoff quotes the merge note, or the entry event when there is none', () => {
  const history = [recorded(1, 'merged', 'retro', 'Merged at abc.')];
  for (const [retro, note] of [[{ mergeDetail: 'Merged at def.' }, 'Merged at def.'], [{}, 'Merged at abc.'], [undefined, 'Merged at abc.']]) {
    const story = made('retro', { retro });
    assert.equal(built(story, history), expected(story, { seq: 1, detail: 'Merged at abc.', extra: ['The pull request has merged: ' + note] }));
  }
});

function withRunbook(t, lines) {
  const real = fs.readFileSync;
  const mocked = t.mock.method(fs, 'readFileSync', (path, ...rest) => (String(path).endsWith('RUNBOOK.md') ? lines.join('\r\n') : real(path, ...rest)));
  syncBuiltinESMExports();
  t.after(() => {
    mocked.mock.restore();
    syncBuiltinESMExports();
  });
  return built(made('building'), [recorded(1, 'handoff', 'building', 'Red.')]);
}

const tables = [
  'It is not The limit, quoted in the kickoff: "WRONG-PREFIX"',
  'The limit, quoted in the kickoff: "WRONG-SUFFIX" and more',
  'A prose line | x | `building` |',
  '|',
  '| Rebuild | `rebuilding` | WRONG-REBUILDING |',
  '| Tool | `building-tool` | WRONG-TOOL |',
  '| Build | `gates`, `building` |  THE-SECTIONS  |',
  '',
  'The limit, quoted in the kickoff: "THE-LIMIT"',
];

test('the kickoff reads the phase\'s row, the limit and only the bullets of each list from a CRLF runbook', t => {
  const text = withRunbook(t, [...tables,
    'The exceptions, quoted in the kickoff:',
    '',
    '- first exception',
    'prose with - a dash that is no bullet',
    '- second exception',
    '## A later heading',
    '- not an exception',
    '',
    '### Rules quoted in the kickoff',
    '',
    '- first rule',
    '- second rule',
    '| a | table | ends the list |',
    '- not a rule',
  ]);
  assert.ok(text.includes('\nSections to read: THE-SECTIONS\nTHE-LIMIT\nExceptions:\n- first exception\n- second exception\n\n'), text);
  assert.ok(text.endsWith('\n\nRules:\n- first rule\n- second rule'), text);
});

test('a runbook list with no bullets is quoted as empty', t => {
  const text = withRunbook(t, [...tables, 'The exceptions, quoted in the kickoff:', 'None.', '### Rules quoted in the kickoff', 'None.']);
  assert.ok(text.includes('\nExceptions:\n\n\n'), text);
  assert.ok(text.endsWith('\n\nRules:\n'), text);
});
