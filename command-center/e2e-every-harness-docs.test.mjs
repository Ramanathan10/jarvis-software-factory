import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const readme = readFileSync(new URL('../e2e/README.md', import.meta.url), 'utf8');

test('step 5 of the e2e guide runs a new scenario on every harness and takes sessions from the snapshot', () => {
  const step = readme.split(/\r?\n/).find(line => line.startsWith('5. Run it against the unfixed code'));
  assert.ok(step, 'e2e/README.md lacks step 5');
  assert.ok(step.includes('Run a new or changed scenario with no harness name, as `node e2e/run.mjs <scenario>`, before handing it off, so it runs on every harness it supports'), 'step 5 lacks the every-harness run');
  assert.ok(step.includes('take a session to compare from `rig.snapshot(story).worker.session` after the turn ends, or from a step\'s result, never from a `turn-started` event'), 'step 5 lacks where a session comes from');
});
