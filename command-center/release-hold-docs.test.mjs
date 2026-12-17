import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const adrs = readdirSync(new URL('../docs/adr/', import.meta.url));
const hold = adrs.find(name => /^\d{4}-a-release-holds-the-wake(-|\.)/.test(name));

test('e2e/README.md lists the scenario that holds the wake after a release until the handoff', () => {
  assert.match(read('e2e/README.md'), /[|] *`release-waits-for-handoff` *[|]/);
});

test('the ADR a-release-holds-the-wake states the hold after a release, its ceiling of twelve quiet periods, and amends ADR 0024 and ADR 0019', () => {
  assert.ok(hold, 'no ADR a-release-holds-the-wake: ' + adrs.slice(-3).join(', '));
  const text = read('docs/adr/' + hold);
  assert.match(text, /0024/);
  assert.match(text, /0019/);
  assert.match(text, /twelve quiet periods|12 quiet periods/);
});

for (const old of ['0019', '0024']) {
  test('ADR ' + old + ' points to the ADR that holds the wake after a release', () => {
    assert.ok(hold, 'the new ADR is missing');
    const file = adrs.find(name => name.startsWith(old + '-'));
    assert.ok(read('docs/adr/' + file).includes(hold.slice(0, 4)), file + ' does not name ADR ' + hold.slice(0, 4));
  });
}
