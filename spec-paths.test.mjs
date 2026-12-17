import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('./', import.meta.url);
const specs = readdirSync(new URL('docs/specs/', root), { recursive: true })
  .map(name => 'docs/specs/' + String(name).replace(/\\/g, '/'))
  .filter(path => path.endsWith('.md'));

test('every spec whose Work item line names a spec path names its own file', () => {
  const wrong = [];
  let named = 0;
  for (const path of specs) {
    const line = readFileSync(new URL(path, root), 'utf8').split(/\r?\n/).find(text => text.startsWith('Work item:'));
    const given = line?.match(/Spec: `([^`]+)`/)?.[1];
    if (!given) continue;
    named++;
    if (given !== path) wrong.push(path + ' names ' + given);
  }
  assert.ok(named > 0, 'no spec under docs/specs names its path');
  assert.deepEqual(wrong, []);
});

test('story specs use portable home paths, including in captured commands', () => {
  const local = specs.filter(path => /[a-z]:[\\/]+users[\\/]+[a-z0-9_.~-]+[\\/]/i.test(readFileSync(new URL(path, root), 'utf8')));
  assert.deepEqual(local, [], 'Use ~/ for local home paths or a placeholder such as C:/Users/<owner>/ for Windows examples.');
});
