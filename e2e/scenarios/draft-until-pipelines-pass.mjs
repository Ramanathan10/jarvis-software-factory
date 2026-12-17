import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { openStore } from '../../mission-console/store.mjs';
import { PR_VIEW_FIELDS, summarizePr, watchOnce } from '../../mission-console/watcher.mjs';
import { gh } from '../gh-stand-in.mjs';
import { expect } from '../rig.mjs';
import { makeRepository, writeProfile } from './story-to-pull-request.mjs';

export const title = 'With a final-gate pipeline in the profile, the publisher runs the final check and opens a draft pull request, and the draft is marked ready only after pr-ready is accepted';

const exec = promisify(execFile);
const checkout = fileURLToPath(new URL('../../', import.meta.url)).replace(/[\\/]$/, '');
const preflight = join(checkout, 'skills', 'ai-sdlc-setup', 'scripts', 'preflight.mjs');

const story = 'E2E-DRAFT';
const slug = 'e2e-owner/greetings';
const branch = 'story/E2E-FAREWELL-farewell';
const kickoff = 'You are the scripted worker for story ' + story + '.';
const checks = [
  { name: 'Unit tests', command: 'npm test', stage: 'quick' },
  { name: 'Functional tests', command: 'node --test', stage: 'final' },
];

const readPr = rig => async target => summarizePr(JSON.parse(gh(rig.github, ['pr', 'view', target, '--json', PR_VIEW_FIELDS])));
const pulls = rig => JSON.parse(readFileSync(join(rig.github, 'pulls.json'), 'utf8'));

export async function run(rig) {
  const repo = await makeRepository(rig);
  writeProfile(rig, repo, { checks, requiredPipelines: [{ name: 'Tests' }] });
  rig.playbook(story, { next: kickoff, turns: [
    { role: 'watcher', phase: 'publishing', turn: 'first', steps: [
      { run: ['git', 'fetch', '-q', 'origin'] },
      { run: ['node', '--test'] },
      { run: ['git', 'push', '-q', '-u', 'origin', branch] },
      { run: rig.gh('pr', 'create', '--draft', '--base', 'main', '--head', branch, '--title', 'Add a farewell greeting', '--body', 'Quick gate passed. Final gate: node --test passed.'), save: 'pr' },
      { record: { type: 'release-worker', detail: 'Draft pull request opened; the publisher is idle.' } },
      { record: { type: 'pr-opened', url: '{{pr}}', detail: 'Draft pull request opened; it is marked ready after Tests passes.' } },
    ] },
    { role: 'watcher', phase: 'ci', turn: 'first', steps: [
      { run: ['git', 'rev-parse', 'HEAD'], save: 'head' },
      { record: { type: 'release-worker', detail: 'Tests passed on the head; the watcher is idle.' } },
      { record: { type: 'pr-ready', head: '{{head}}', detail: 'Tests passed on the current head.' } },
      { run: rig.gh('pr', 'ready', '1') },
    ] },
  ] });

  await rig.step('the preflight check lists the quick and the final check', async () => {
    const tools = join(rig.root, 'npm-stand-in');
    mkdirSync(tools);
    writeFileSync(join(tools, 'npm'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    writeFileSync(join(tools, 'npm.cmd'), '@exit /b 0\r\n');
    const pathKey = Object.keys(rig.env).find(key => key.toUpperCase() === 'PATH');
    const env = { ...rig.env, [pathKey]: [tools, rig.env[pathKey]].join(delimiter) };
    const { stdout } = await exec(process.execPath, [preflight, 'check', repo.primary], { env }).catch(error => error);
    const checked = JSON.parse(stdout);
    expect(checked.ok, 'Preflight reported: ' + checked.problems.join(' '));
    expect(checked.repo.checks?.quick?.[0]?.command === 'npm test', 'The quick check is ' + JSON.stringify(checked.repo.checks?.quick) + '.');
    expect(checked.repo.checks?.final?.[0]?.command === 'node --test', 'The final check is ' + JSON.stringify(checked.repo.checks?.final) + '.');
    expect(checked.repo.requiredPipelines.map(item => item.name).join() === 'Tests', 'The required pipelines are ' + JSON.stringify(checked.repo.requiredPipelines) + '.');
  });

  await rig.step('a story in publishing starts a publisher whose start arguments allow the check tool', async () => {
    rig.create(story, { scouted: false, branch, worktree: repo.worktree, repo: slug });
    rig.record(story, 'handoff', { detail: 'E2E context pack.' });
    rig.record(story, 'plan', { comparison: false, detail: 'E2E plan.' });
    rig.record(story, 'approve');
    rig.record(story, 'handoff', { detail: 'E2E tests ready.' });
    rig.record(story, 'handoff', { detail: 'E2E red.', command: 'node --test' });
    rig.record(story, 'handoff', { detail: 'E2E green.', command: 'node --test' });
    rig.record(story, 'handoff', { detail: 'Quick gate passed on the head.', command: 'node --test' });
    rig.record(story, 'handoff', { detail: 'E2E mutation.', command: 'node --test' });
    rig.record(story, 'handoff', { detail: 'E2E review.' });
    expect(rig.snapshot(story).phase === 'publishing', 'The story is in ' + rig.snapshot(story).phase + ', not in publishing.');
    await rig.start(story, kickoff);
    await rig.until('the publisher to open the pull request', () => rig.snapshot(story).pr, rig.turnMs);
    await rig.until('the publisher turn to end', () => rig.turnsEnded(story, 1), rig.turnMs);
    const restricted = rig.calls().filter(call => (call.argv ?? []).includes('--allowedTools'));
    expect(rig.harness !== 'Claude Code' || restricted.length, 'No worker started with --allowedTools.');
    for (const call of restricted) expect(call.argv.includes('Bash(npm *)'), 'A restricted worker does not allow the quick check\'s tool npm: ' + JSON.stringify(call.argv));
  });

  await rig.step('the pull request is a draft, because the profile lists a final-gate pipeline', () => {
    const [opened, ...others] = pulls(rig);
    expect(opened && !others.length, 'Expected one pull request, found ' + pulls(rig).length + '.');
    expect(opened.draft === true, 'The publisher opened a pull request ready for review, not a draft.');
    expect(rig.snapshot(story).pr === opened.url, 'The console records ' + rig.snapshot(story).pr + ', not ' + opened.url + '.');
    expect(rig.snapshot(story).phase === 'ci', 'The story is in ' + rig.snapshot(story).phase + ', not in ci.');
  });

  await rig.step('the pipeline passes on the head and the watcher sees it, and nothing is ready or marked ready before pr-ready', async () => {
    const all = pulls(rig);
    all[0].checks = [{ __typename: 'CheckRun', name: 'Tests', status: 'COMPLETED', conclusion: 'SUCCESS' }];
    writeFileSync(join(rig.github, 'pulls.json'), JSON.stringify(all));
    const store = openStore(rig.db);
    try {
      await watchOnce(store, { readPr: readPr(rig) });
    } finally {
      store.close();
    }
    const observed = rig.snapshot(story).prObservation;
    expect(observed?.status === 'passed', 'The observation is ' + JSON.stringify(observed) + ', not passed.');
    expect(!rig.snapshot(story).readyHead, 'The story was reported ready before pr-ready.');
    expect(pulls(rig)[0].draft === true, 'The draft was marked ready before pr-ready was accepted.');
  });

  await rig.step('pr-ready is accepted, and the same worker then marks the draft ready for review', async () => {
    await rig.start(story, kickoff);
    await rig.until('the story to reach merge', () => rig.snapshot(story).phase === 'merge', rig.turnMs);
    await rig.until('the watcher turn to end', () => rig.turnsEnded(story, 2), rig.turnMs);
    const now = rig.snapshot(story);
    expect(now.readyHead, 'pr-ready was accepted but no head is recorded as ready.');
    expect(pulls(rig)[0].draft === false, 'The pull request is still a draft after pr-ready was accepted.');
    const ran = rig.calls().length;
    expect(ran >= 2, 'Fewer scripted turns ran than expected: ' + ran + '.');
  });

  await rig.step('gh pr ready ran after gh pr create --draft, and only once', () => {
    const calls = readFileSync(join(rig.github, 'calls.log'), 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
    const lines = calls.map(call => call.args.slice(0, 3).join(' '));
    const created = lines.findIndex(line => line.startsWith('pr create'));
    const readied = lines.filter(line => line.startsWith('pr ready'));
    expect(created >= 0 && readied.length === 1 && lines.indexOf(readied[0]) > created, 'The gh calls were: ' + lines.join('; '));
    const readyCall = calls.find(call => call.args[0] === 'pr' && call.args[1] === 'ready');
    const accepted = rig.history(story).find(event => event.type === 'pr-ready');
    expect(accepted?.at, 'No pr-ready event with a time is recorded: ' + JSON.stringify(accepted));
    expect(readyCall.at >= accepted.at, 'gh pr ready ran at ' + readyCall.at + ', before pr-ready was accepted at ' + accepted.at + '.');
  });
}
