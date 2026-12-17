import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { appliesAt, checks, evaluate, withDefaults } from './engine.mjs';
import { checkStory } from './check-story.mjs';
import { readOnly, trackers } from './trackers.mjs';

const settings = {
  tracker: 'azure-devops', organization: 'your-org', project: 'Your Project',
  checklist: ['testsPass', 'tasksClosed', 'prMergedToTarget', 'prLinked', 'effortSet', 'userConfirm'],
  closedTaskStates: ['Closed'], unestimatedValue: -1,
  handoffTaskTitle: 'Done-Done review', handoffAssignee: 'Your Manager',
};
const base = () => ({
  user: 'the owner',
  story: { id: 1, assignee: 'the owner', effort: 3 },
  tasks: [{ id: 10, title: 'Build', state: 'Closed' }],
  prs: [{ id: 5, status: 'completed', target: 'main', linked: true }],
  testsPass: true,
});
const unmet = result => result.checklist.filter(item => !item.met).map(item => item.id);

test('merged PR with all checks asks only for handoff confirmation', () => {
  const result = evaluate(base(), settings);
  assert.deepEqual(unmet(result), ['userConfirm']);
  assert.deepEqual(result.questions.map(question => question.rule), ['doneDone']);
  assert.match(result.questions[0].text, /Confirm handoff to Your Manager/);
});

test('unestimated effort asks for effort instead of handoff', () => {
  const snapshot = base(); snapshot.story.effort = -1;
  assert.deepEqual(evaluate(snapshot, settings).questions.map(question => question.rule), ['effort']);
});

const withPrs = (prs, extra = {}) => ({ ...base(), prs, ...extra });
const abandoned = (extra = {}) => ({ id: 6, status: 'abandoned', target: 'main', linked: true, ...extra });
const done = (extra = {}) => ({ id: 5, status: 'completed', target: 'main', linked: true, ...extra });
const met = (result, id) => result.checklist.find(item => item.id === id).met;
const rules = result => result.questions.map(question => question.rule);

test('an abandoned PR beside one completed into the target does not block readiness', () => {
  const result = evaluate(withPrs([abandoned(), done()]), settings);
  assert.equal(met(result, 'prMergedToTarget'), true);
  assert.deepEqual(rules(result), ['doneDone']);
});

test('an abandoned PR beside a completed one still asks for effort when effort is unset', () => {
  const snapshot = withPrs([abandoned(), done()]);
  snapshot.story.effort = -1;
  assert.deepEqual(rules(evaluate(snapshot, settings)), ['effort']);
});

test('a story whose only PR is abandoned has no merged work and asks nothing', () => {
  const result = evaluate(withPrs([abandoned()]), settings);
  assert.equal(met(result, 'prMergedToTarget'), false);
  assert.deepEqual(result.questions, []);
});

test('a story whose only PR is abandoned asks nothing about effort when effort is unset', () => {
  const snapshot = withPrs([abandoned()]);
  snapshot.story.effort = -1;
  assert.deepEqual(evaluate(snapshot, settings).questions, []);
});

test('a story whose only PR is abandoned and confirmed as no PR does not ask for handoff', () => {
  const result = evaluate(withPrs([abandoned()], { noPrConfirmed: true }), settings);
  assert.deepEqual(rules(result), []);
});

test('a story whose only PR is abandoned meets the PR checks when the owner confirmed no PR', () => {
  const result = evaluate(withPrs([abandoned()], { noPrConfirmed: true }), settings);
  assert.equal(met(result, 'prMergedToTarget'), true);
  assert.equal(met(result, 'prLinked'), true);
});

test('an active PR beside a completed one still blocks and asks nothing', () => {
  const result = evaluate(withPrs([{ id: 7, status: 'active', target: 'main', linked: true }, done()]), settings);
  assert.equal(met(result, 'prMergedToTarget'), false);
  assert.deepEqual(result.questions, []);
});

test('a completed PR into another branch stays unmet beside an abandoned one', () => {
  const result = evaluate(withPrs([abandoned(), done({ target: 'dev' })]), settings);
  assert.equal(met(result, 'prMergedToTarget'), false);
});

test('an unlinked abandoned PR does not stop the linked check passing', () => {
  const result = evaluate(withPrs([abandoned({ linked: false }), done()]), settings);
  assert.equal(met(result, 'prLinked'), true);
});

test('an unlinked live PR still fails the linked check', () => {
  assert.equal(met(evaluate(withPrs([abandoned(), done({ linked: false })]), settings), 'prLinked'), false);
});

test('a story whose only PR is abandoned fails the linked check', () => {
  assert.equal(met(evaluate(withPrs([abandoned()]), settings), 'prLinked'), false);
});

test('a story owned by someone else is untouched', () => {
  const snapshot = base(); snapshot.story.assignee = 'Other';
  const result = evaluate(snapshot, settings);
  assert.deepEqual([result.checklist, result.questions], [[], []]);
  assert.match(result.skipped, /not assigned/);
});

test('while a PR is open the checklist reports the gaps and nothing is asked', () => {
  const snapshot = base();
  snapshot.tasks = [{ id: 10, title: 'Build', state: 'Active' }];
  snapshot.prs = [{ id: 5, status: 'active', target: 'main', linked: true }];
  const result = evaluate(snapshot, settings);
  assert.deepEqual(unmet(result), ['tasksClosed', 'prMergedToTarget', 'userConfirm']);
  assert.deepEqual(result.questions, []);
});

test('a story already handed off is not asked about again, matching the person by either name', () => {
  const snapshot = base();
  snapshot.tasks.push({ id: 11, title: 'Done-Done review', state: 'Closed', assignee: 'manager@example.test', assigneeName: 'your manager' });
  const result = evaluate(snapshot, settings);
  assert.equal(result.handedOff, true);
  assert.deepEqual(result.questions, []);
});

test('task states are compared without regard to case, and only the chosen checks are listed', () => {
  const snapshot = base(); snapshot.tasks[0].state = 'closed';
  const result = evaluate(snapshot, { tracker: 'github', checklist: ['tasksClosed', 'prLinked'] });
  assert.deepEqual(result.checklist.map(item => [item.id, item.met]), [['tasksClosed', true], ['prLinked', true]]);
});

test('defaults fill what a repository does not set, and a repository without a tracker is never checked', () => {
  const filled = withDefaults({ tracker: 'github' });
  assert.deepEqual([filled.targetBranch, filled.phases], ['main', ['ci', 'merge', 'closed']]);
  assert.ok(filled.checklist.every(id => checks.includes(id)));
  assert.equal(appliesAt('merge', filled), true);
  assert.equal(appliesAt('planning', filled), false);
  assert.equal(appliesAt('merge', withDefaults()), false);
});

const program = answers => (command, args) => {
  const key = Object.keys(answers).find(key => [command, ...args].join(' ').includes(key));
  if (!key) throw new Error('unexpected call: ' + [command, ...args].join(' '));
  return answers[key];
};

test('Azure DevOps: the story, its child tasks and its linked pull requests become one snapshot', () => {
  const run = program({
    'account show': 'owner@example.test',
    '--id 1 --expand relations': {
      id: 1,
      fields: { 'System.AssignedTo': { uniqueName: 'owner@example.test', displayName: 'The Owner' }, 'Microsoft.VSTS.Scheduling.StoryPoints': 5 },
      relations: [
        { rel: 'System.LinkTypes.Hierarchy-Forward', url: 'https://dev.azure.com/your-org/_apis/wit/workItems/10' },
        { rel: 'ArtifactLink', url: 'vstfs:///Git/PullRequestId/proj%2Frepo%2F77' },
      ],
    },
    'work-item show --id 10': { id: 10, fields: { 'System.Title': 'Build', 'System.State': 'Closed', 'System.AssignedTo': { uniqueName: 'sam@example.test', displayName: 'Sam' } } },
    'pr show --id 77': { pullRequestId: 77, status: 'completed', targetRefName: 'refs/heads/main' },
  });
  assert.deepEqual(trackers['azure-devops'].read(1, settings, run), {
    user: 'owner@example.test',
    story: { id: 1, assignee: 'owner@example.test', effort: 5 },
    tasks: [{ id: 10, title: 'Build', state: 'Closed', assignee: 'sam@example.test', assigneeName: 'Sam' }],
    prs: [{ id: 77, status: 'completed', target: 'main', linked: true }],
    skippedRelations: [],
  });
});

test('GitHub: the issue, its sub-issues and the pull requests that close it become one snapshot', () => {
  const run = program({
    'api user': { login: 'Owner' },
    'issue view 4': {
      number: 4, assignees: [{ login: 'someone' }, { login: 'owner' }],
      subIssues: [{ number: 6, title: 'Docs', state: 'CLOSED' }, { number: 7, title: 'Tests', state: 'OPEN' }],
      closedByPullRequestsReferences: [{ number: 9 }],
    },
    'pr view 9': { number: 9, state: 'MERGED', baseRefName: 'main' },
  });
  assert.deepEqual(trackers.github.read(4, { repository: 'acme/widgets' }, run), {
    user: 'Owner',
    story: { id: 4, assignee: 'owner', effort: null },
    tasks: [{ id: 6, title: 'Docs', state: 'Closed' }, { id: 7, title: 'Tests', state: 'Open' }],
    prs: [{ id: 9, status: 'completed', target: 'main', linked: true }],
  });
});

test('the rule engine imports nothing, so it can neither read nor write', () => {
  const source = readFileSync(new URL('./engine.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /^\s*import\b|\bimport\(|\brequire\(|\bprocess\.|\bfetch\(/m,
    'engine.mjs decides from the snapshot it is given; read in trackers.mjs or check-story.mjs instead.');
});

test('a tracker reader can run only commands that read', () => {
  const run = readOnly(() => ({}));
  for (const [command, args] of [
    ['gh', ['api', 'user']], ['gh', ['issue', 'view', '4', '--repo', 'a/b']], ['gh', ['pr', 'view', '9']],
    ['az', ['account', 'show', '--query', 'user.name']], ['az', ['boards', 'work-item', 'show', '--id', '1']], ['az', ['repos', 'pr', 'show', '--id', '7']],
  ]) assert.doesNotThrow(() => run(command, args), command + ' ' + args.join(' '));
  for (const [command, args] of [
    ['gh', ['issue', 'edit', '4', '--add-label', 'ready']], ['gh', ['issue', 'close', '4']], ['gh', ['pr', 'merge', '9']],
    ['gh', ['api', '-X', 'PATCH', 'repos/a/b/issues/4']], ['gh', ['api', 'repos/a/b/issues/4/labels', '-f', 'labels[]=ready']], ['gh', ['api', '--method=POST', 'x']], ['gh', ['api', '-XPOST', 'x']], ['gh', ['api', 'x', '-ftitle=changed']], ['gh', ['api', 'x', '-Fbody=@file']],
    ['az', ['boards', 'work-item', 'update', '--id', '1', '--state', 'Closed']], ['az', ['repos', 'pr', 'create']], ['git', ['push']],
  ]) assert.throws(() => run(command, args), /only reads its tracker/, command + ' ' + args.join(' '));
});

test('every tracker says how its stories are read', () => {
  for (const [name, tracker] of Object.entries(trackers)) {
    assert.ok(['command-line', 'in-app'].includes(tracker.reads), name);
    assert.ok(tracker.reads === 'command-line' ? tracker.command && tracker.read : tracker.supply, name);
  }
  assert.deepEqual(Object.keys(trackers), ['azure-devops', 'github', 'linear']);
});

test('the check reads the repository\'s tracker from the profile, and skips a repository without one', () => {
  const profile = { repos: { 'acme/widgets': { readiness: { tracker: 'github', checklist: ['prMergedToTarget'] } }, 'acme/plain': {} } };
  const table = { github: { reads: 'command-line', needs: [], read: (id, settings) => ({ ...base(), story: { id, assignee: 'the owner' }, seenRepository: settings.repository }) } };
  const result = checkStory({ id: 4, repo: 'acme/widgets' }, { profile, table });
  assert.deepEqual([result.tracker, result.story, result.checklist.map(item => item.id)], ['github', 4, ['prMergedToTarget']]);
  assert.match(checkStory({ id: 4, repo: 'acme/plain' }, { profile, table }).skipped, /No tracker is set for acme\/plain/);
  assert.match(checkStory({ id: 4, repo: 'acme/unknown' }, { profile, table }).skipped, /No tracker is set/);
});

test('a tracker only the agent can read asks for a snapshot, then checks the one it is given', () => {
  const profile = { repos: { 'acme/widgets': { readiness: { tracker: 'linear', checklist: ['prLinked', 'effortSet'] } } } };
  assert.match(checkStory({ id: 12, repo: 'acme/widgets' }, { profile }).problem, /team prefix/);
  const asked = checkStory({ id: 'TEAM-12', repo: 'acme/widgets' }, { profile });
  assert.equal(asked.inApp, true);
  assert.match(asked.next, /Linear tools.*--snapshot/);
  const result = checkStory({ id: 'TEAM-12', repo: 'acme/widgets', snapshot: { ...base(), story: { id: 'TEAM-12', assignee: 'the owner', effort: null } } }, { profile });
  assert.deepEqual(result.checklist.map(item => [item.id, item.met]), [['prLinked', true], ['effortSet', false]]);
});

test('a tracker that needs settings the repository lacks, or an unknown tracker, is a problem', () => {
  const lacking = { repos: { 'a/b': { readiness: { tracker: 'azure-devops', organization: 'your-org' } } } };
  assert.match(checkStory({ id: 1, repo: 'a/b' }, { profile: lacking }).problem, /readiness\.project must be set for azure-devops/);
  const unknown = { repos: { 'a/b': { readiness: { tracker: 'jira' } } } };
  assert.match(checkStory({ id: 1, repo: 'a/b' }, { profile: unknown }).problem, /"jira" is not a known tracker/);
});

test('a stale no-PR confirmation cannot waive the target or produce a handoff', () => {
  for (const target of ['other', 'main']) {
    const snapshot = base();
    snapshot.prs[0].target = target;
    snapshot.noPrConfirmed = true;
    const result = evaluate(snapshot, settings);
    assert.match(result.problem, /no-PR/);
    assert.equal(unmet(result).includes('prMergedToTarget'), target !== 'main');
    assert.deepEqual(result.questions, []);
  }
});

test('snapshot identity is checked before producing any readiness questions', () => {
  const inspect = (id, story, readiness = { tracker: 'linear' }) => checkStory({
    id, repo: 'a/b', snapshot: { ...base(), story: { ...base().story, ...story } },
  }, { profile: { repos: { 'a/b': { readiness } } } });
  assert.match(inspect(42, { id: 42 }).problem, /team prefix/);
  for (const result of [inspect('A-42', { id: 77 }), inspect('A-42', { id: 'B-42' }), inspect('A-42', { id: 42 }),
    inspect(1, { project: 'other', organization: settings.organization }, settings),
    inspect(1, { repository: 'a/c' }, { tracker: 'github' })]) {
    assert.match(result.problem, /Snapshot/);
    assert.equal(result.questions, undefined);
  }
  assert.equal(inspect('A-42', { id: 'A-42' }).questions[0].rule, 'doneDone');
});
