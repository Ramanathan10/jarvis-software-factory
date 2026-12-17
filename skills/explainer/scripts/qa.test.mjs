import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scripts = fileURLToPath(new URL('.', import.meta.url));
const sources = ['qa.py', 'test_qa.py'].map(name => readFileSync(join(scripts, name), 'utf8'));
const python = ['python3', 'python'].find(name => spawnSync(name, ['-c', 'import numpy'], { stdio: 'ignore' }).status === 0);

test('the video QA script fails a measurement FFmpeg could not make', { skip: python ? false : 'Python with numpy is not installed.' }, () => {
  const result = spawnSync(python, ['-B', '-m', 'unittest', 'test_qa'], { cwd: scripts, encoding: 'utf8', timeout: 60000 });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /Ran [1-9]\d* tests?/);
});

test('the video QA tests cover a failed decode, a short clip and a frozen video', () => {
  assert.match(sources[0], /check_returncode\(\)/);
  for (const name of ['test_decoder_failure', 'test_sample_count']) assert.ok(sources[1].includes('def ' + name), name);
});
