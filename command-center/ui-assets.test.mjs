import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createConsoleService } from './console-service.mjs';

const ui = new URL('./ui/', import.meta.url);
const read = file => readFileSync(new URL(file, ui), 'utf8');
const specifiers = /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)(['"])([^'"\n]+)\1/g;
const links = /\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
const types = { js: 'text/javascript', css: 'text/css' };

const imports = readdirSync(ui).filter(file => file.endsWith('.js'))
  .flatMap(file => [...read(file).matchAll(specifiers)].map(([, , specifier]) => ({ file, specifier })));
const linked = [...read('index.html').matchAll(links)]
  .map(([, double, single, bare]) => double ?? single ?? bare)
  .filter(path => /^\/[^/].*\.(js|css)$/.test(path));

test('the Command Center serves every file its page links to or imports', async t => {
  assert.ok(linked.includes('/app.js') && linked.includes('/app.css'), 'the scan of ./ui/index.html did not find /app.js and /app.css');
  assert.ok(imports.some(({ file }) => file === 'app.js'), 'the scan of ./ui/app.js found no imports');

  const unservable = imports.filter(({ specifier }) => !/^\.\/[\w.-]+\.js$/.test(specifier))
    .map(({ file, specifier }) => './ui/' + file + " imports '" + specifier + "', which the Command Center cannot serve: it serves only flat ./name.js modules from ui/");
  assert.equal(unservable.length, 0, unservable.join('\n'));

  const references = new Map();
  const refer = (path, by) => references.set(path, [...references.get(path) ?? [], by]);
  for (const path of linked) refer(path, './ui/index.html links to ' + path);
  for (const { file, specifier } of imports) refer(specifier.slice(1), './ui/' + file + ' imports ' + specifier.slice(1));

  const directory = mkdtempSync(join(tmpdir(), 'ai-sdlc-ui-assets-'));
  const service = createConsoleService({ dbPath: join(directory, 'stories.db') });
  t.after(() => {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const { url, close } = await service.startServer(0);
  t.after(close);

  const failures = [];
  for (const [path, by] of references) {
    const response = await fetch(new URL(path, url));
    const body = await response.text();
    const type = response.headers.get('content-type') ?? '';
    const expected = types[path.split('.').pop()];
    if (response.status !== 200) failures.push(by.join(', ') + ', which the Command Center does not serve (' + response.status + ')');
    else if (!type.startsWith(expected)) failures.push(by.join(', ') + ', which the Command Center serves as ' + type + ', not ' + expected);
    else if (body !== read('.' + path)) failures.push(by.join(', ') + ', for which the Command Center serves the content of another file');
  }
  assert.equal(failures.length, 0, failures.join('\n'));
});

test('the page names an empty icon, so a browser never asks the Command Center for /favicon.ico', () => {
  assert.match(read('index.html'), /<head>[\s\S]*<link rel="icon" href="data:,">[\s\S]*<\/head>/);
});
