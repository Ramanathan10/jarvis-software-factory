import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createScoutService as createConsoleService } from '../e2e/scout-story.mjs';
import { requestDelivery, start } from './serve.mjs';

async function kickoffFor(t, mode) {
  const directory = mkdtempSync(join(tmpdir(), 'factory-kickoff-'));
  const dbPath = join(directory, 'stories.sqlite');
  const recorder = createConsoleService({ dbPath });
  let center;
  t.after(async () => {
    await center?.close();
    recorder.close();
    rmSync(directory, { recursive: true, force: true });
  });
  recorder.createStory({ mode, story: 'tk-1', title: 'Add export', detail: 'Export selected rows.', branch: 'tk-1', harness: 'Codex', worktree: directory, repo: 'owner/repo' });
  recorder.recordEvent({ story: 'tk-1', type: 'handoff', detail: 'Context pack ready.' });
  recorder.recordEvent({ story: 'tk-1', type: 'plan', detail: 'Export selected rows; keep unselected rows private.', comparison: false });
  const launched = [];
  center = await start({ port: 0, dbPath, launch: async input => { launched.push(input); return { session: 'test-author' }; } });
  const response = await fetch(center.url + 'api/decision', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: center.url.slice(0, -1) },
    body: JSON.stringify({ story: 'tk-1', type: 'approve', planSeq: recorder.snapshot()[0].planSeq, revision: recorder.snapshot()[0].revision }),
  });
  assert.equal(response.status, 200);
  await requestDelivery('tk-1', Number(new URL(center.url).port));
  assert.equal(launched.length, 1);
  return launched[0].prompt;
}

test('the test-author kickoff points to section 2 of the skill for where the spec is', async t => {
  const paragraphs = (await kickoffFor(t)).split('\n\n');
  const expected = [
    'Read the repository instructions, current preflight, saved profile and the approved spec before acting; the spec contains the context pack. Section 2 of the skill says where the spec is.',
    'Record progress immediately. Preserve existing story work. If missing, record and commit the approved spec only where section 2 of the skill says.',
  ];
  assert.deepEqual(expected.filter(paragraph => !paragraphs.includes(paragraph)), []);
});

test('the test-author kickoff states no spec-location rule of its own', async t => {
  const kickoff = await kickoffFor(t);
  const banned = ['at its saved location', 'at the saved spec location', 'spec location is null', 'null means', '`null`', 'working notes', 'docs/specs', 'document artifact', '<spec location>'];
  assert.deepEqual(banned.filter(phrase => kickoff.includes(phrase)), []);
});

test('the test-author kickoff keeps the phrases the existing kickoff tests rely on', async t => {
  const kickoff = await kickoffFor(t);
  assert.match(kickoff, /the spec contains the context pack/);
  assert.match(kickoff, /If missing, record and commit the approved spec/);
  assert.match(kickoff, /Approved plan \(use only if the spec file is missing\):\n.*Export selected rows; keep unselected rows private/);
  assert.doesNotMatch(kickoff, /registered context pack/i);
});

test('Fast permits editorial evidence only when an automated check does not apply', async t => {
  const prompt = await kickoffFor(t, 'fast');
  assert.match(prompt, /editorial evidence/);
  assert.match(prompt, /inspection command/);
  assert.doesNotMatch(prompt, /Write tests and necessary fixtures only/);
});

test('a Fast test author is told not to mutate a database', async t => {
  const prompt = await kickoffFor(t, 'fast');
  const own = prompt.slice(0, prompt.indexOf('\n\nWorkflow: fast.'));
  assert.match(own, /\bno\b[^.]*database mutation/i);
});

test('a Fast test author writes failing tests for behavior changes and replans Strict only for risky code', async t => {
  const prompt = await kickoffFor(t, 'fast');
  const own = prompt.slice(0, prompt.indexOf('\n\nWorkflow: fast.'));
  assert.match(own, /behaviou?r changes?[^.]*\bred\b|\bred\b[^.]*behaviou?r changes?/i);
  assert.match(own, /editorial evidence/);
  assert.match(own, /Strict replanning[^.]*risky code|risky code[^.]*Strict replanning/);
  assert.doesNotMatch(own, /replanning if behavior changes/);
});

test('SKILLS-29 criterion 9: the test-author kickoff allows the passages its sections send it to', async t => {
  const line = (await kickoffFor(t)).split('\n').find(text => text.startsWith('Read only the "2. Test-first handoff" and "Gates" sections'));
  assert.ok(line, 'the kickoff names the sections to read');
  assert.match(line, /and any passage they send you to/);
});
