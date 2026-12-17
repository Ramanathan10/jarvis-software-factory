import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readProfile } from './profile.mjs';

function folder(t) {
  const directory = mkdtempSync(join(tmpdir(), 'factory-profile-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

const homeWith = (t, text) => {
  const directory = folder(t);
  if (text !== undefined) writeFileSync(join(directory, 'profile.json'), text);
  return { env: { AI_SDLC_HOME: directory }, path: join(directory, 'profile.json') };
};

const parseMessage = text => {
  try { JSON.parse(text); } catch (error) { return error.message; }
};

test('no profile file means no profile yet', t => {
  assert.equal(readProfile(homeWith(t).env), undefined);
});

test('a valid JSON object is returned as parsed', t => {
  const profile = { workerPermissions: 'unrestricted', models: { codex: { deep: 'big' } } };
  assert.deepEqual(readProfile(homeWith(t, JSON.stringify(profile)).env), profile);
  assert.deepEqual(readProfile(homeWith(t, '{}').env), {});
});

test('a profile that does not parse is reported with its path and the parse error', t => {
  const text = '{ "workerPermissions": "unrestricted", }';
  const { env, path } = homeWith(t, text);
  assert.throws(() => readProfile(env), error => {
    assert.ok(error.message.includes(path), error.message);
    assert.match(error.message, /is not valid JSON/);
    assert.ok(error.message.includes(parseMessage(text)), error.message);
    return true;
  });
});

test('an empty profile file does not parse and is reported, not ignored', t => {
  const { env, path } = homeWith(t, '');
  assert.throws(() => readProfile(env), error => error.message.includes(path) && /is not valid JSON/.test(error.message));
});

test('a path that is a directory cannot be read and is reported with its path', t => {
  const directory = folder(t);
  mkdirSync(join(directory, 'profile.json'));
  assert.throws(() => readProfile({ AI_SDLC_HOME: directory }), error => {
    assert.ok(error.message.includes(join(directory, 'profile.json')), error.message);
    assert.match(error.message, /could not be read/);
    return true;
  });
});

test('an AI SDLC home that is a file is a mistake to fix, not a fresh machine', t => {
  const directory = folder(t);
  const file = join(directory, 'not-a-folder');
  writeFileSync(file, 'x');
  assert.throws(() => readProfile({ AI_SDLC_HOME: file }), error => {
    assert.ok(error.message.includes(join(file, 'profile.json')), error.message);
    assert.match(error.message, /could not be read/);
    return true;
  });
});

test('a profile that is not a JSON object is reported, naming the path', t => {
  for (const text of ['null', '[]', '[{}]', '3', '"profile"', 'true']) {
    const { env, path } = homeWith(t, text);
    assert.throws(() => readProfile(env), error => {
      assert.ok(error.message.includes(path), text + ': ' + error.message);
      assert.match(error.message, /must hold a JSON object/, text);
      return true;
    }, text);
  }
});
