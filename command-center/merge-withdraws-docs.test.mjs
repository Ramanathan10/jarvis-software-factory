import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const flat = file => read(file).replace(/\s+/g, ' ');
const rule = 'A `merged` outside the retro withdraws every question still open, and one during the retro withdraws open PR review (`pr-<pass>-<n>`) questions, with a note in the merge event; the owner need not answer them.';

test('the Jarvis skill and runbook say what a merge withdraws, and that the closing handoff needs no open question', () => {
  assert.ok(flat('skills/jarvis/SKILL.md').includes(rule), 'skills/jarvis/SKILL.md lacks the withdrawal rule');
  assert.ok(flat('skills/jarvis/RUNBOOK.md').includes(rule), 'skills/jarvis/RUNBOOK.md lacks the withdrawal rule');
  for (const file of ['skills/jarvis/SKILL.md', 'skills/jarvis/RUNBOOK.md']) {
    const text = flat(file);
    assert.ok(text.includes('no question is open (withdrawn ones are settled)'), file + ' lacks the open-question wording');
    assert.ok(text.includes('(the store refuses it while a question is open)'), file + ' lacks the refusal note');
    assert.ok(!text.includes('no retro question is open'), file + ' keeps the old wording');
  }
  assert.ok(flat('skills/jarvis/RUNBOOK.md').includes('every question answered or withdrawn'));
  const lines = read('skills/jarvis/SKILL.md').split(/\r?\n/);
  for (const prefix of ['| 8. Pull request', '| 9. Retro']) {
    const row = lines.find(line => line.startsWith(prefix));
    assert.ok(row, 'skills/jarvis/SKILL.md lacks the row ' + prefix);
    assert.ok(row.includes(rule), 'skills/jarvis/SKILL.md row ' + prefix + ' lacks the withdrawal rule');
  }
});

test('the background Jarvis and ai-sdlc skills count a withdrawn question as settled', () => {
  assert.ok(flat('skills/jarvis/BACKGROUND.md').includes('no question open (withdrawn questions are settled)'));
  assert.ok(!flat('skills/jarvis/BACKGROUND.md').includes('no retro question open'));
  assert.ok(flat('skills/ai-sdlc/SKILL.md').includes('every question is answered or withdrawn'));
});

test('the Mission Console README documents withdrawal on merge, the refused answer, the refused PR question and the refused close', () => {
  const text = flat('mission-console/README.md');
  assert.ok(text.includes('Outside the retro, `merged` withdraws every unanswered question with a note in its detail; an `answer` to a withdrawn question is refused.'));
  assert.ok(text.includes('Refused for a withdrawn question.'));
  assert.ok(text.includes('All questions must be answered or withdrawn.'));
  assert.ok(text.includes('is refused while a question is open'));
  assert.ok(text.includes('A `pr-<pass>-<n>` question is refused once the merge is recorded.'));
});

test('the lifecycle verification skill and the e2e README name the withdrawal', () => {
  assert.ok(flat('.agents/skills/verify-story-lifecycle/SKILL.md').includes('and withdraws every open question outside the retro; a closed story has no open question'));
  assert.match(read('e2e/README.md'), /[|] *`merge-in-pr-review-withdraws-question` *[|]/);
});
