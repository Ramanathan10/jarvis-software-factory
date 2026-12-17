import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const adrs = readdirSync(new URL('../docs/adr/', import.meta.url));
const queued = adrs.find(name => /^\d{4}-start-and-deliver-reply-queued-behind-a-running-turn(-|\.)/.test(name));
const runbook = read('skills/jarvis/RUNBOOK.md');
const background = read('skills/jarvis/BACKGROUND.md');

test('e2e/README.md lists the scenario that starts and delivers behind a running turn', () => {
  assert.match(read('e2e/README.md'), /[|] *`start-and-deliver-queued-behind-turn` *[|]/);
});

test('the ADR for the queued reply exists and is linked from the ADRs whose reply lists it extends', () => {
  assert.ok(queued, 'no ADR start-and-deliver-reply-queued-behind-a-running-turn: ' + adrs.slice(-3).join(', '));
  for (const old of ['0002', '0024']) {
    const file = adrs.find(name => name.startsWith(old + '-'));
    const text = read('docs/adr/' + file);
    assert.ok(text.includes('queued') && text.includes(queued), file + ' does not list queued with a link to ' + queued);
  }
});

test('the runbook says a start behind a running turn replies queued at once, and a second start is refused as already queued', () => {
  assert.ok(runbook.includes('"queued": true'));
  assert.ok(runbook.includes('"behind": {"pid": N}'));
  assert.match(runbook, /already queued/);
});

test('the runbook describes the queued delivery reply and the queued-start reason for nobody', () => {
  assert.match(runbook, /`queued`[^\n]*waiting behind its running turn/);
  assert.ok(runbook.includes('A worker start for <story> is queued behind the running turn; deliver again after its assign-worker.'));
  assert.ok(!runbook.includes('empty seqs mean the worker has everything'), 'empty seqs now mean the worker has everything only with worker or acknowledged');
});

test('no skill or runbook still says a fetch failed after about five minutes is expected', () => {
  for (const file of ['skills/jarvis/RUNBOOK.md', 'skills/jarvis/BACKGROUND.md', 'skills/ai-sdlc/SKILL.md', 'skills/jarvis/SKILL.md', 'mission-console/README.md', 'e2e/README.md']) {
    assert.ok(!/fetch failed[^\n]{0,80}five minutes/.test(read(file)), file + ' still expects a fetch failed after five minutes');
  }
  assert.ok(!runbook.includes('(#55)'), 'the #55 workaround sentence is still in the runbook');
});

test('background Jarvis treats a queued start or delivery as done for the turn, and waits on a nobody that names the queued start', () => {
  assert.match(background, /`queued`[^\n]*(do not restaff|not restaff)/i);
  assert.match(background, /queued/);
  assert.match(background, /assign-worker/);
});

test('the delivery model skill says deliverPending replies when the daemon signals a wait behind a running turn', () => {
  assert.match(read('.agents/skills/verify-decision-delivery/SKILL.md'), /behind a running turn/);
});
