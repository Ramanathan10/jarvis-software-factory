import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const folder = new URL('./openclaw/', import.meta.url);
const handlerJs = createRequire(import.meta.url)(fileURLToPath(new URL('handler.js', folder)));
const handlerTs = (await import(pathToFileURL(fileURLToPath(new URL('handler.ts', folder))).href)).default;

const REMINDER_PATH = 'SELF_IMPROVEMENT_REMINDER.md';

const bootstrap = async (handler, sessionKey) => {
  const event = { type: 'agent', action: 'bootstrap', context: { bootstrapFiles: [] } };
  if (sessionKey !== undefined) event.sessionKey = sessionKey;
  await handler(event);
  return event.context.bootstrapFiles;
};

const sessions = [
  ['a sub-agent session', 'agent:main:subagent:abc'],
  ['a main session', 'agent:main:main'],
  ['an event with no session key', undefined],
];

for (const [name, sessionKey] of sessions) {
  test(`handler.ts and handler.js leave the same bootstrap files for ${name}`, async () => {
    assert.deepEqual(await bootstrap(handlerTs, sessionKey), await bootstrap(handlerJs, sessionKey));
  });

  test(`both handlers add the reminder for ${name}`, async () => {
    for (const handler of [handlerJs, handlerTs]) {
      const files = await bootstrap(handler, sessionKey);
      const reminders = files.filter(file => file.path === REMINDER_PATH);
      assert.equal(reminders.length, 1, `${handler === handlerJs ? 'handler.js' : 'handler.ts'} added ${reminders.length} reminder records`);
      assert.equal(reminders[0].name, REMINDER_PATH, `${handler === handlerJs ? 'handler.js' : 'handler.ts'} record name`);
      assert.equal(reminders[0].virtual, true);
      assert.match(reminders[0].content, /Self-Improvement Reminder/);
    }
  });
}
