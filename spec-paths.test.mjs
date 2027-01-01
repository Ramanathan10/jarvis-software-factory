import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('./', import.meta.url);
const specsFolder = new URL('docs/specs/', root);
const specs = (existsSync(specsFolder) ? readdirSync(specsFolder, { recursive: true }) : [])
  .map(name => 'docs/specs/' + String(name).replace(/\\/g, '/'))
  .filter(path => path.endsWith('.md'));

test('every spec whose Work item line names a spec path names its own file', () => {
  const wrong = [];
  for (const path of specs) {
    const line = readFileSync(new URL(path, root), 'utf8').split(/\r?\n/).find(text => text.startsWith('Work item:'));
    const given = line?.match(/Spec: `([^`]+)`/)?.[1];
    if (!given) continue;
    if (given !== path) wrong.push(path + ' names ' + given);
  }
  assert.deepEqual(wrong, []);
});

test('story specs use portable home paths, including in captured commands', () => {
  const local = specs.filter(path => /[a-z]:[\\/]+users[\\/]+[a-z0-9_.~-]+[\\/]/i.test(readFileSync(new URL(path, root), 'utf8')));
  assert.deepEqual(local, [], 'Use ~/ for local home paths or a placeholder such as C:/Users/<owner>/ for Windows examples.');
});
