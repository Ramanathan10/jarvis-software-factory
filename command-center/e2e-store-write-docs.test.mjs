import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const readme = readFileSync(new URL('../e2e/README.md', import.meta.url), 'utf8');
const rule = 'A step that writes the store itself once a turn has started, with `rig.record` or with `openStore(rig.db)` and a snapshot\'s revision, races the daemon\'s own writes, which can make `record` throw "Story changed". It first waits with `rig.until` for the last write the scenario expects from the daemon and the turns it runs, such as a `turn-ended`, or the end of the Jarvis turn that took the news (`jarvis.handled` at least the news event\'s `seq`, no `jarvis.turn` or `jarvis.waking`), and then writes at once. Seeding a story right after `create`, with no `await` in between, needs no wait.';

test('step 4 of the e2e guide says to wait for the expected daemon write before writing the store', () => {
  const step = readme.split(/\r?\n/).find(line => line.startsWith('4. Wrap each thing'));
  assert.ok(step, 'e2e/README.md lacks step 4');
  assert.ok(step.includes('Scale any fixed wait to `rig.quietMs`. ' + rule), 'e2e/README.md step 4 lacks the wait-before-write rule');
});
