import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

const wake = 'A clean worker turn that leaves its worker assigned with nothing waiting (no open question, blocker, cleanup or undelivered decision, and not in `ci`) wakes Jarvis once for that assignment; when Jarvis\'s turn leaves it that way, or the same assignment stalls again, the card asks the owner with Done and Hold.';
const rule = 'Never end a turn with an `activity` that asks Jarvis to change the phase. When the store refuses because a worker is assigned, record `release-worker` yourself, then the event. When it refuses because the story is in another phase, do that phase\'s work or record an event it names.';

const wakeFiles = [
  'skills/ai-sdlc/SKILL.md',
  'skills/jarvis/SKILL.md',
  'skills/jarvis/RUNBOOK.md',
  'skills/jarvis/BACKGROUND.md',
  'mission-console/README.md',
  'e2e/README.md',
  '.agents/skills/verify-story-lifecycle/SKILL.md',
];

for (const file of wakeFiles) {
  test(file + ' says a clean turn that leaves its worker assigned with nothing waiting wakes Jarvis once, then the owner', () => {
    assert.ok(read(file).includes(wake));
  });
}

test('the worker kickoff and the ai-sdlc worker rules forbid asking Jarvis to change the phase in an activity', () => {
  assert.ok(read('skills/jarvis/RUNBOOK.md').includes(rule));
  assert.ok(read('skills/ai-sdlc/SKILL.md').includes(rule));
});

test('the RUNBOOK no longer says a turn end wakes Jarvis only when the turn failed or the worker recorded nothing', () => {
  assert.ok(!read('skills/jarvis/RUNBOOK.md').includes('only when the turn failed or the worker recorded nothing'));
});

test('Jarvis reads the previous handoff before staffing a phase', () => {
  assert.ok(read('skills/jarvis/SKILL.md').includes('Before staffing a phase, read the previous handoff; when it says the phase\'s work is already done, tell the next worker to verify it and hand off.'));
});

test('background Jarvis is told to look at a worker that ended a turn without a phase change', () => {
  const background = read('skills/jarvis/BACKGROUND.md');
  assert.ok(background.includes('or ended a turn without a phase change while still assigned'));
  assert.ok(background.includes('read its last activity and log; when the work is done, release it and record the event it names; otherwise restaff or record `blocked`'));
});

test('the e2e README lists the stalled-worker scenario, and the delivery check reads the new verdict', () => {
  assert.ok(read('e2e/README.md').includes('`worker-ends-turn-with-only-activity`'));
  assert.ok(read('.agents/skills/verify-decision-delivery/SKILL.md').includes('failed, or stalled or silent per `turnVerdict`'));
  assert.ok(read('.agents/skills/verify-story-lifecycle/SKILL.md').includes('workerEvents'));
});

test('an ADR records the stall wake, and ADRs 0003 and 0019 point to it', () => {
  const adr = readdirSync(new URL('../docs/adr/', import.meta.url)).find(name => /^0034-.*\.md$/.test(name));
  assert.ok(adr, 'ADR 0034 does not exist');
  const text = read('docs/adr/' + adr);
  assert.match(text, /^# /m);
  assert.ok(text.includes(wake));
  for (const old of ['docs/adr/0003', 'docs/adr/0019']) {
    const file = readdirSync(new URL('../docs/adr/', import.meta.url)).find(name => name.startsWith(old.slice(9)));
    assert.ok(read('docs/adr/' + file).includes('ADR 0034'), file + ' does not point to ADR 0034');
  }
});
