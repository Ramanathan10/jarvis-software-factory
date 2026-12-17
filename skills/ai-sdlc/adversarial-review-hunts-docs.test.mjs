import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const text = path => readFileSync(new URL(path, root), 'utf8').replace(/\s+/g, ' ');

const start = '## Step 5: Hunt For Mismatches';
const end = '## Step 6: Verify Before Reporting';

const expected = [
  start,
  'Prioritize these bug classes:',
  '- Intent mismatch: code does something narrower, broader, or different from what the change claims.',
  '- Contract mismatch: caller and callee disagree about shape, units, nullability, encoding, permissions, or lifecycle.',
  '- Boundary failure: first item, last item, empty input, duplicate input, deleted record, expired token, missing config, clock boundary, DST, timezone, huge input.',
  '- Security regression: broken authorization, trusting client input, leaked secrets, unsafe redirects, injection, SSRF, path traversal, XSS, CSRF, privilege escalation.',
  '- Data loss or corruption: destructive migration, irreversible write, accidental overwrite, missing transaction, race, non-idempotent retry.',
  '- Async/concurrency issue: stale closure, double submit, orphaned job, out-of-order response, unawaited promise, cancellation gap, lock contention.',
  '- Compatibility break: renamed field, changed default, removed export, altered response body, changed CLI flag, migration without backfill.',
  '- Test gap with risk: behavior changed in a high-value path but no focused test would fail if the bug exists.',
  '- Incomplete fix: a fallback, retry, or error path of a fix that brings back the defect the change fixes.',
  '- Instruction violation: a new or changed line that breaks a rule in the repository\'s agent instructions (`AGENTS.md`, `CLAUDE.md`, `.github/copilot-instructions.md`, `REVIEW.md`, and similar), even where the code around it breaks the same rule.'
].join(' ') + ' ';

test('Step 5 of the adversarial review skill hunts for incomplete fixes and instruction violations after the eight existing bug classes', () => {
  const body = text('skills/adversarial-code-review/SKILL.md');
  const from = body.indexOf(start);
  const to = body.indexOf(end);
  assert.ok(from >= 0 && to > from, 'Step 5 and Step 6 headings are in order');
  assert.equal(body.slice(from, to), expected);
});
