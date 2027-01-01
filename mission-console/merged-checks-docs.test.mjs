import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replace(/\s+/g, ' ');

const rule = 'The retro never waits for CI: do not wait for, watch or poll a check run. It finishes when its lessons are recorded and its questions are answered. The Command Center follows a check still running when the story\'s pull request merged and tells the owner if it fails.';
const kickoff = 'A retro kickoff never asks the worker to wait for, watch, poll or report a CI run; the Retro section of `ai-sdlc` says why.';

test('the Retro section of ai-sdlc says the retro never waits for CI', () => {
  const skill = read('skills/ai-sdlc/SKILL.md');
  const retro = skill.slice(skill.indexOf('## 9. Retro'), skill.indexOf('## Gates'));
  assert.ok(retro.includes(rule), retro);
});

test('the background Jarvis instructions say not to ask a retro worker about a CI run', () => {
  assert.ok(read('skills/jarvis/BACKGROUND.md').includes(kickoff));
});

test('the runbook kickoff template says not to ask a retro worker about a CI run', () => {
  const runbook = read('skills/jarvis/RUNBOOK.md');
  const template = runbook.slice(runbook.indexOf('## Story worker kickoff template'), runbook.indexOf('## Hawkeye event chain'));
  assert.ok(template.includes(kickoff));
});
