import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createConsoleService } from './command-center/console-service.mjs';

test('the existing decision route checks origin and validates notes before recording', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'answer-note-route-'));
  const service = createConsoleService({ dbPath: join(folder, 'stories.db') });
  let server;
  t.after(async () => {
    try {
      await server?.close();
    } finally {
      service.close();
      rmSync(folder, { recursive: true, force: true });
    }
  });
  service.createStory({ story: 'note-route', title: 'T', detail: 'Brief', branch: 'b', worktree: folder, harness: 'Codex' });
  service.recordEvent({ story: 'note-route', type: 'question', question: 'q', prompt: 'Which?', options: ['Go', 'Hold'], recommended: 0 });
  server = await service.startServer(0);
  const origin = new URL(server.url).origin;
  const post = (note, from = origin, fields = {}) => fetch(new URL('api/decision', server.url), {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: from },
    body: JSON.stringify({ story: 'note-route', type: 'answer', question: 'q', answer: 1, note, ...fields }),
  });
  const before = service.snapshot()[0];
  assert.equal((await post('Hold until tomorrow', 'http://unrelated.example')).status, 403);
  assert.equal((await post('x'.repeat(501))).status, 400);
  assert.equal((await post('Unrecorded reason', origin, { answer: 9 })).status, 400);
  assert.deepEqual(service.snapshot()[0], before);
  assert.equal((await post('Waiting for tomorrow', origin, { detail: 'Owner replied in chat.' })).status, 200);
  const story = service.snapshot()[0];
  assert.equal(story.questions[0].note, 'Waiting for tomorrow');
  assert.equal(story.questions[0].answer, 'Hold');
  const [answer] = service.store.history('note-route').filter(event => event.type === 'answer');
  assert.match(answer.detail, /Hold/);
  assert.match(answer.detail, /Waiting for tomorrow/);
});
