import childProcess from 'node:child_process';
import fs from 'node:fs';
import module from 'node:module';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.env.AFFECTED_TESTS_ROOT;
const folder = process.env.AFFECTED_TESTS_TRACE;
const append = fs.appendFileSync;
const real = fs.realpathSync;
const stat = fs.statSync;

function inside(path) {
  const from = relative(root, path);
  if (!from) return '.';
  if (from.startsWith('..') || isAbsolute(from)) return undefined;
  const name = from.split(sep).join('/');
  return /^(\.git|node_modules)(\/|$)/.test(name) ? undefined : name;
}

function ownerOf(entry) {
  if (process.env.AFFECTED_TESTS_OWNER) return process.env.AFFECTED_TESTS_OWNER;
  if (!entry) return undefined;
  try {
    const name = inside(real(entry));
    return name && /\.test\.mjs$/.test(name) ? name : undefined;
  } catch {
    return undefined;
  }
}

const [, entry] = process.argv;
const owner = root && folder ? ownerOf(entry) : undefined;

if (owner) {
  process.env.AFFECTED_TESTS_OWNER = owner;
  const log = join(folder, process.pid + '-' + Date.now() + '.log');
  const seen = new Set();
  const noted = new Set();
  const links = [];
  const linked = (target, path) => {
    try {
      const to = real(resolve(dirname(resolve(String(text(path)))), String(text(target))));
      if (inside(to) !== undefined) links.push([resolve(String(text(path))), to]);
    } catch {
      return;
    }
  };
  const write = (kind, name) => {
    const line = kind + '\t' + name;
    if (seen.has(line)) return;
    seen.add(line);
    try {
      append(log, (seen.size === 1 ? 'o\t' + owner + '\n' : '') + line + '\n');
    } catch {
      seen.delete(line);
    }
  };
  const text = value => {
    if (typeof value === 'string') return value.startsWith('file://') ? fileURLToPath(value) : value;
    if (value instanceof URL) return value.protocol === 'file:' ? fileURLToPath(value) : undefined;
    if (Buffer.isBuffer(value)) return value.toString();
    return undefined;
  };
  const note = (kind, value, base = process.cwd()) => {
    let path;
    try {
      path = text(value);
    } catch {
      return undefined;
    }
    if (!path || path.includes('\0')) return undefined;
    path = resolve(base, path);
    if (noted.has(kind + path)) return path;
    noted.add(kind + path);
    for (const [link, target] of links) {
      if (path === link || path.startsWith(link + sep)) path = join(target, path.slice(link.length));
    }
    const name = inside(path);
    if (name !== undefined) write(kind, name);
    return name === undefined ? undefined : path;
  };

  const LISTS = /^(readdir|opendir)(Sync)?$/;
  const COPIES = /^cp(Sync)?$/;
  const kindOf = (name, args) => {
    if (COPIES.test(name)) return 'r';
    if (LISTS.test(name)) return args[1] && typeof args[1] === 'object' && args[1].recursive ? 'r' : 'd';
    return 'f';
  };
  const wrap = (target, name) => {
    const original = target[name];
    const wrapper = function (...args) {
      if (/^symlink/.test(name)) linked(args[0], args[1]);
      else note(kindOf(name, args), args[0]);
      return original.apply(this, args);
    };
    Object.defineProperties(wrapper, Object.getOwnPropertyDescriptors(original));
    target[name] = wrapper;
  };
  for (const target of [fs, fs.promises]) {
    for (const name of Object.keys(target)) {
      if (typeof target[name] === 'function' && /^[a-z]/.test(name) && !/^(glob|watch|unwatch)/.test(name)) wrap(target, name);
    }
  }

  const words = command => (command.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(word => word.replace(/^(["'])(.*)\1$/, '$2'));
  const launched = (name, args) => {
    const [command] = args;
    const list = Array.isArray(args[1]) ? args[1] : [];
    const options = args.find(arg => arg && typeof arg === 'object' && !Array.isArray(arg)) ?? {};
    let cwd = process.cwd();
    try {
      cwd = text(options.cwd) ?? cwd;
    } catch {
      cwd = process.cwd();
    }
    const shell = /^exec(Sync)?$/.test(name);
    const tokens = shell && typeof command === 'string' ? words(command) : [command, ...list];
    for (const token of tokens) {
      if (typeof token !== 'string' && !(token instanceof URL)) continue;
      let path;
      try {
        path = text(token);
      } catch {
        continue;
      }
      if (!path || path.startsWith('-')) continue;
      let found;
      try {
        found = stat(resolve(cwd, path));
      } catch {
        continue;
      }
      note(found.isDirectory() ? 'r' : /\.(mjs|cjs|js)$/.test(path) ? 'c' : 'f', path, cwd);
    }
    const program = shell ? tokens[0] : command;
    if (typeof program === 'string' && /^git(\.exe)?$/i.test(basename(program)) && inside(resolve(cwd)) !== undefined) write('w', '.');
  };
  for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork']) {
    const original = childProcess[name];
    const wrapper = function (...args) {
      try {
        launched(name, args);
      } catch {
        write('w', '.');
      }
      return original.apply(this, args);
    };
    Object.defineProperties(wrapper, Object.getOwnPropertyDescriptors(original));
    childProcess[name] = wrapper;
  }

  module.syncBuiltinESMExports();
  if (typeof module.registerHooks === 'function') {
    module.registerHooks({
      load(url, context, nextLoad) {
        if (url.startsWith('file:')) note('f', url);
        return nextLoad(url, context);
      },
    });
  }
  write('f', owner);
}
