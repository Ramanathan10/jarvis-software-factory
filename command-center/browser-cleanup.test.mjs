import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { removeRoot } from './browser-cleanup.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(tmpdir(), 'hooks1-never-created-folder');

function harness(removeBehaviour) {
  const log = [];
  const removeCalls = [];
  const waits = [];
  let call = 0;
  const remove = (path, options) => {
    removeCalls.push({ path, options });
    log.push('remove');
    removeBehaviour(call++);
  };
  const wait = ms => {
    waits.push(ms);
    log.push('wait');
    return Promise.resolve();
  };
  return { remove, wait, removeCalls, waits, log };
}

const failure = code => {
  const error = new Error(`${code}: operation not permitted, rmdir '${ROOT}'`);
  error.code = code;
  return error;
};

test('a delete that throws twice then succeeds resolves after 3 calls and 2 waits of 500 ms', async () => {
  const h = harness(n => { if (n < 2) throw failure('EBUSY'); });
  await removeRoot(ROOT, [], { remove: h.remove, wait: h.wait });
  assert.equal(h.removeCalls.length, 3);
  assert.deepEqual(h.waits, [500, 500]);
  assert.deepEqual(h.log, ['remove', 'wait', 'remove', 'wait', 'remove']);
});

test('each delete asks for a recursive forced removal and never passes maxRetries or retryDelay', async () => {
  const h = harness(n => { if (n < 1) throw failure('EBUSY'); });
  await removeRoot(ROOT, [], { remove: h.remove, wait: h.wait });
  assert.equal(h.removeCalls.length, 2);
  for (const call of h.removeCalls) {
    assert.equal(call.path, ROOT);
    assert.deepEqual(call.options, { recursive: true, force: true });
  }
});

test('a delete that always throws EPERM is tried 11 times with 10 waits, then rejects naming the folder and the code', async () => {
  const h = harness(() => { throw failure('EPERM'); });
  await assert.rejects(
    removeRoot(ROOT, [], { remove: h.remove, wait: h.wait }),
    error => {
      assert.ok(error instanceof Error);
      assert.ok(error.message.includes(ROOT), error.message);
      assert.ok(error.message.includes('EPERM'), error.message);
      return true;
    },
  );
  assert.equal(h.removeCalls.length, 11);
  assert.equal(h.waits.length, 10);
  assert.ok(h.waits.every(ms => ms === 500));
});

test('the retry count and delay follow the options', async () => {
  const h = harness(() => { throw failure('EBUSY'); });
  await assert.rejects(removeRoot(ROOT, [], { remove: h.remove, wait: h.wait, retries: 2, delayMs: 7 }));
  assert.equal(h.removeCalls.length, 3);
  assert.deepEqual(h.waits, [7, 7]);
});

test('an error with no code is reported by its message', async () => {
  const h = harness(() => { throw new Error('the folder is held by something odd'); });
  await assert.rejects(
    removeRoot(ROOT, [], { remove: h.remove, wait: h.wait, retries: 1 }),
    error => {
      assert.ok(error.message.includes(ROOT), error.message);
      assert.ok(error.message.includes('the folder is held by something odd'), error.message);
      return true;
    },
  );
});

test('a leftover browser process fails the file after one delete, naming the process', async () => {
  const h = harness(() => {});
  await assert.rejects(
    removeRoot(ROOT, ['1234 chrome'], { remove: h.remove, wait: h.wait }),
    error => {
      assert.ok(error.message.includes('1234 chrome'), error.message);
      return true;
    },
  );
  assert.equal(h.removeCalls.length, 1);
  assert.equal(h.waits.length, 0);
});

test('every leftover entry is quoted verbatim in one message', async () => {
  const h = harness(() => {});
  await assert.rejects(
    removeRoot(ROOT, ['1234 chrome', '5678 chrome --type=renderer'], { remove: h.remove, wait: h.wait }),
    error => {
      assert.ok(error.message.includes('1234 chrome'), error.message);
      assert.ok(error.message.includes('5678 chrome --type=renderer'), error.message);
      return true;
    },
  );
});

test('a folder that stays and a leftover process are named in one message', async () => {
  const h = harness(() => { throw failure('EPERM'); });
  await assert.rejects(
    removeRoot(ROOT, ['1234 chrome'], { remove: h.remove, wait: h.wait }),
    error => {
      assert.ok(error.message.includes(ROOT), error.message);
      assert.ok(error.message.includes('EPERM'), error.message);
      assert.ok(error.message.includes('1234 chrome'), error.message);
      return true;
    },
  );
  assert.equal(h.removeCalls.length, 11);
});

test('two leftover entries are joined by a semicolon and a space on one close line', async () => {
  const h = harness(() => {});
  await assert.rejects(
    removeRoot(ROOT, ['1234 chrome', '5678 chrome'], { remove: h.remove, wait: h.wait }),
    error => {
      assert.equal(error.message, 'Browser close reported: 1234 chrome; 5678 chrome');
      return true;
    },
  );
});

test('a folder failure and a leftover give the folder line, one newline, then the close line', async () => {
  const h = harness(() => { throw failure('EPERM'); });
  await assert.rejects(
    removeRoot(ROOT, ['1234 chrome'], { remove: h.remove, wait: h.wait, retries: 1 }),
    error => {
      assert.equal(
        error.message,
        `Could not remove the temporary folder ${ROOT}: EPERM\nBrowser close reported: 1234 chrome`,
      );
      return true;
    },
  );
});

test('a failed process query in the close list fails the file and is quoted', async () => {
  const h = harness(() => {});
  await assert.rejects(
    removeRoot(ROOT, ['process query failed: timed out after 60 s'], { remove: h.remove, wait: h.wait }),
    error => {
      assert.ok(error.message.includes('process query failed: timed out after 60 s'), error.message);
      return true;
    },
  );
});

test('a failed close entry fails the file and is quoted', async () => {
  const h = harness(() => {});
  await assert.rejects(
    removeRoot(ROOT, ['close failed: EACCES'], { remove: h.remove, wait: h.wait }),
    error => {
      assert.ok(error.message.includes('close failed: EACCES'), error.message);
      return true;
    },
  );
});

for (const [name, leftovers] of [['an empty list', []], ['undefined', undefined], ['null', null]]) {
  test(`a delete that works first time with ${name} resolves after one call and no wait`, async () => {
    const h = harness(() => {});
    await removeRoot(ROOT, leftovers, { remove: h.remove, wait: h.wait });
    assert.equal(h.removeCalls.length, 1);
    assert.equal(h.waits.length, 0);
  });
}

test('a delete that works with no second argument resolves', async () => {
  const h = harness(() => {});
  await removeRoot(ROOT, undefined, { remove: h.remove, wait: h.wait });
  assert.equal(h.removeCalls.length, 1);
});

for (const [rootName, root] of [['undefined', undefined], ['null', null], ['an empty string', '']]) {
  for (const [listName, leftovers] of [['an empty list', []], ['undefined', undefined]]) {
    test(`root ${rootName} with ${listName} neither deletes nor waits and resolves`, async () => {
      const h = harness(() => { throw failure('EPERM'); });
      await removeRoot(root, leftovers, { remove: h.remove, wait: h.wait });
      assert.equal(h.removeCalls.length, 0);
      assert.equal(h.waits.length, 0);
    });
  }
}

test('the real wait and delete remove a plain folder', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'hooks1-plain-'));
  try {
    await removeRoot(folder, []);
    assert.equal(existsSync(folder), false);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

function holder(t, lifeMs) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'hooks1-held-')));
  const script = lifeMs === null
    ? "console.log('ready'); setInterval(() => {}, 1000);"
    : `console.log('ready'); setTimeout(() => {}, ${lifeMs});`;
  const child = spawn(process.execPath, ['-e', script], { cwd: folder, stdio: ['ignore', 'pipe', 'ignore'] });
  const exited = new Promise(resolve => {
    child.once('exit', resolve);
    child.once('error', resolve);
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
    await removeRoot(folder, []);
  });
  const ready = new Promise((resolve, reject) => {
    child.stdout.once('data', resolve);
    child.once('exit', () => reject(new Error('the holder exited before it was ready')));
    child.once('error', reject);
  });
  return { folder, ready };
}

test('a folder held as a process cwd for a few seconds is removed inside the wait, after at least one failed delete', { skip: process.platform !== 'win32' && 'Only Windows refuses to delete a folder another process holds as its cwd.' }, async t => {
  const { folder, ready } = holder(t, 2500);
  await ready;
  let threw = 0;
  let calls = 0;
  const remove = (path, options) => {
    calls += 1;
    try {
      rmSync(path, options);
    } catch (error) {
      threw += 1;
      throw error;
    }
  };
  await removeRoot(folder, [], { remove });
  assert.equal(existsSync(folder), false);
  assert.ok(threw >= 1, 'the first delete should have been refused while the child held the folder');
  assert.equal(calls, threw + 1);
});

test('a folder still held after the wait fails with the folder path in the message', { skip: process.platform !== 'win32' && 'Only Windows refuses to delete a folder another process holds as its cwd.' }, async t => {
  const { folder, ready } = holder(t, null);
  await ready;
  await assert.rejects(
    removeRoot(folder, [], { delayMs: 50 }),
    error => {
      assert.ok(error.message.includes(folder), error.message);
      return true;
    },
  );
  assert.equal(existsSync(folder), true);
});

const HOOK_FILES = [
  'closed-notice.browser.test.mjs',
  'evidence.browser.test.mjs',
  'inbox-focus.browser.test.mjs',
  'notice-layout.browser.test.mjs',
  'question-card.browser.test.mjs',
  'timeline.browser.test.mjs',
];

for (const name of HOOK_FILES) {
  test(`${name} closes the browser into leftovers and ends its after hook with removeRoot`, () => {
    const source = readFileSync(join(here, name), 'utf8').replace(/\r\n/g, '\n');
    assert.ok(!source.includes('retryDelay: 200'), 'the old rmSync retry options are still there');
    assert.match(source, /import \{[^}]*\bremoveRoot\b[^}]*\} from '\.\/browser-cleanup\.mjs';/);
    const start = source.indexOf('\nafter(async () => {\n');
    assert.ok(start >= 0, 'no top-level after hook');
    const end = source.indexOf('\n});\n', start);
    assert.ok(end > start, 'the after hook never closes');
    const body = source.slice(start, end).trimEnd();
    assert.ok(body.includes('const leftovers = await browser?.close();'), 'the hook does not keep the close() list');
    assert.ok(!body.includes('rmSync('), 'the hook still deletes with rmSync');
    assert.ok(body.endsWith('\n  await removeRoot(root, leftovers);'), 'the hook does not end with removeRoot(root, leftovers)');
  });
}
