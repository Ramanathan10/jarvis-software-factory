import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import * as profileModule from './profile.mjs';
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

const limitOf = env => profileModule.reviewRoundLimit(env);

test('the review round limit is 3 with no profile or no limit in it', t => {
  assert.equal(limitOf(homeWith(t).env), 3);
  assert.equal(limitOf(homeWith(t, '{"workerPermissions":"unrestricted"}').env), 3);
});

test('with no AI_SDLC_HOME the review round limit comes from .ai-sdlc in the home folder', t => {
  const home = folder(t);
  mkdirSync(join(home, '.ai-sdlc'));
  writeFileSync(join(home, '.ai-sdlc', 'profile.json'), '{"reviewRoundLimit":5}');
  for (const name of ['HOME', 'USERPROFILE']) {
    const saved = process.env[name];
    t.after(() => {
      if (saved === undefined) delete process.env[name];
      else process.env[name] = saved;
    });
    process.env[name] = home;
  }
  assert.equal(homedir(), home);
  assert.equal(limitOf({}), 5);
});

test('a whole number from 1 to 5 is the review round limit', t => {
  for (const limit of [1, 2, 3, 4, 5]) {
    assert.equal(limitOf(homeWith(t, JSON.stringify({ reviewRoundLimit: limit })).env), limit);
  }
});

test('any other review round limit is refused, naming the profile and the field', t => {
  for (const limit of [null, '3', 0, 6, 2.5, -1, true, [3]]) {
    const { env, path } = homeWith(t, JSON.stringify({ reviewRoundLimit: limit }));
    assert.throws(() => limitOf(env), error => {
      assert.ok(error.message.includes(path), error.message);
      assert.match(error.message, /reviewRoundLimit/);
      return true;
    }, JSON.stringify(limit));
  }
});

test('a profile that does not parse gives no review round limit and names its path', t => {
  const { env, path } = homeWith(t, '{');
  assert.throws(() => limitOf(env), error => error.message.includes(path) && /is not valid JSON/.test(error.message));
});
