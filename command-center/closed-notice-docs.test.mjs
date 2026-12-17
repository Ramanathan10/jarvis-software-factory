import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('the console README says the Jarvis failure question is accepted on a closed story, where it says the story stays closed and offers two Seen choices', () => {
  assert.ok(read('mission-console/README.md').includes('A failed or lost turn is followed by an `action-jarvis-<seq>` question, which is accepted there too, and on a closed story, where it says the story stays closed, offers two Seen choices, and the Command Center acknowledges the answer.'));
});

test('ADR 0019 closes its Decision with the closed-story notice', () => {
  const file = readdirSync(new URL('../docs/adr/', import.meta.url)).find(name => name.startsWith('0019-'));
  assert.ok(file, 'ADR 0019 does not exist');
  assert.ok(read('docs/adr/' + file).includes("CLOSEDQ-1 accepts the notice on a closed story too, so it can always be shown. There it says the story stays closed and Jarvis will not run again, offers 'Seen - nothing more to do' and 'Seen - I will follow up myself', and the daemon acknowledges either answer."));
});

test('the Jarvis runbook says what the failure notice does on a closed story', () => {
  assert.ok(read('skills/jarvis/RUNBOOK.md').includes('On a closed story it says the story stays closed and Jarvis will not run for it again, offers two Seen choices, and the daemon acknowledges either answer; no turn follows.'));
});

test('the e2e README lists the closed-story scenario and the scripted exit step', () => {
  const readme = read('e2e/README.md');
  assert.ok(readme.includes('jarvis-fails-after-closing'), 'the scenario has no row');
  assert.ok(readme.includes('{ "exit": '), 'the exit step is not documented');
});
