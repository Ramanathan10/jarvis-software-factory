import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const [revision = '26c9035', output] = process.argv.slice(2);
const git = (...args) => execFileSync('git', args, { cwd: repo, maxBuffer: 32 * 1024 * 1024 });

const rootClaims = {
  3: [['restates', 'Repository paths and separate installer and maintainer entry points.']],
  7: [['judgment', 'Recognize a setup request and route it before story execution.']],
  9: [['enforceable', 'Installer invocation, runtime floor and dependency policy.']],
  10: [['judgment', 'Summarize setup by harness and escalate choices to the owner.']],
  11: [['enforceable', 'Installer reports unsupported harnesses.'], ['judgment', 'Let the owner choose a harness.']],
  12: [['enforceable', 'Installer reports blocked replacement and backs up on explicit replace.'], ['judgment', 'Obtain consent before replacing user files.']],
  13: [['enforceable', 'Installer can include the corrective action in the result.']],
  14: [['enforceable', 'Runtime floor and instruction after a failed runtime check.']],
  15: [['enforceable', 'Detect a locked extension and report the recovery sequence.']],
  16: [['restates', 'Harness capability table controls which harnesses run stories.']],
  17: [['enforceable', 'Installer can report restart, origin and first-run instructions.']],
  19: [['restates', 'Check mode is implemented by the installer.']],
  23: [['enforceable', 'Scan for known identifiers and local state.'], ['judgment', 'Recognize personal skills and sensitive context absent from the denylist.']],
  24: [['enforceable', 'Scan recorded owner identifiers in skill text.'], ['judgment', 'Choose generic language for the owner.']],
  25: [['enforceable', 'Run the quick gate, choose named files on a cache hit, enforce dependency policy, and report counts and status from that invocation.'], ['restates', 'Runner cache, concurrency, flags, output, and CI behavior.'], ['judgment', 'Choose a fallback file when coverage cannot be inferred.']],
  26: [['enforceable', 'Exclude browser modules from automated mutation selection.'], ['judgment', 'Choose effective hand mutants.']],
  27: [['restates', 'Delivery model exists and is discoverable.']],
  28: [['restates', 'Scripted end-to-end runner and CI configuration.']],
  29: [['enforceable', 'Require evidence of both HTTP outcomes when a route guard changes.']],
  30: [['judgment', 'Distinguish a reproducible runtime failure from a model decision and choose the behavior boundary to test.']],
  31: [['enforceable', 'Lint adapter imports and consistency of the registry and installer.'], ['judgment', 'Recognize newly added harness-specific behavior.']],
  32: [['restates', 'Installer reads tracked files.'], ['enforceable', 'Detect untracked installation inputs that a test checkout would miss.']],
  33: [['enforceable', 'Check phases, events and lanes across definitions or generate the phase table.']],
  34: [['restates', 'Affected-tests input tracing and lifecycle model entry point.']],
  35: [['enforceable', 'Use structured data for decision semantics and test each consumer.'], ['judgment', 'Identify which parts of display text carry semantics.']],
  36: [['restates', 'Store stamps post-transition phase and the lifecycle model verifies transitions.']],
  37: [['restates', 'Write envelope effects are part of the store contract.'], ['enforceable', 'Use a shared difference assertion for otherwise unchanged fields.']],
  38: [['enforceable', 'Ban known unsafe signal forms and route cleanup through an owned handle.'], ['judgment', 'Decide what to do with incomplete process identity evidence.']],
  39: [['enforceable', 'Reject shared temp globs and centralize owned temporary folders.']],
  40: [['enforceable', 'Wait for child completion and close resources before deleting a folder.']],
  41: [['enforceable', 'Exercise retry under a held Windows lock and reject ineffective retry options.']],
  42: [['enforceable', 'Test transition behavior across entry points and generate duplicated phase material.']],
  43: [['enforceable', 'Check references and fixtures against current section names and event contracts.']],
  44: [['enforceable', 'Run immutable recordings against the current replay reader.']],
  45: [['enforceable', 'Validate metadata and invocation mode in CI.']],
  46: [['enforceable', 'Check provenance data, source revision and license files.'], ['judgment', 'Vet the upstream revision and its behavior.']],
  47: [['enforceable', 'Reject tracked profiles and databases.']],
  48: [['restates', 'Coverage of the private-details test.']],
  49: [['enforceable', 'Ratchet counts of source comments.'], ['judgment', 'Capture reasons the implementation cannot show.']],
  53: [['restates', 'Maintainer skill discovery and installation paths.']],
  55: [['judgment', 'Choose the comment-removal procedure when appropriate.']],
  56: [['restates', 'Delivery verification skill entry point.']],
  57: [['restates', 'Lifecycle verification skill entry point.']],
};

function category(path) {
  if (/(^|\/)(AGENTS|CLAUDE|GEMINI)\.md$|(^|\/)\.(cursor|windsurf)rules$|^\.cursor\/|copilot-instructions\.md$/i.test(path)) return 'instructions';
  if (path.startsWith('skills/') || path.startsWith('.agents/skills/')) return 'skill';
  if (path.startsWith('docs/adr/')) return 'architecture';
  if (path.startsWith('docs/specs/')) return 'spec';
  return 'documentation';
}

function classify(path, heading, text) {
  if (category(path) === 'architecture' && /^(context|why|alternatives|tradeoffs|trade-offs)/i.test(heading)) return ['judgment', 'Decision context or rationale.'];
  if (/^skills\/[^/]+\/agents\/openai\.yaml$/.test(path)) return ['enforceable', 'Validate metadata with repo-rules.test.mjs or a schema.'];
  if (/^status:|^date:|^work item:/im.test(text)) return ['enforceable', 'Structured document metadata.'];
  if (/\b(node\s+--test|node\s+[\w./-]+\.mjs|\.test\.mjs|\.github\/workflows\/)\b/.test(text)) return ['enforceable', 'Contains a command or test reference. Confirm what it checks.'];
  if (/\b(must|must not|never|always|required|refuses?|rejects?|accepts?|returns?|only when|at least|at most)\b/i.test(text)
      && /[\x600-9]|\b(field|file|event|command|status|test|path)\b/i.test(text)) return ['enforceable', 'Potential checkable constraint. Confirm the subject and observable assertion.'];
  if (/^(where|files(?: changed)?|implementation|current behavior|existing behavior)$/i.test(heading)) return ['restates', 'Implementation or location reference. Compare with source before deletion.'];
  return ['judgment', 'Review intent, rationale or selection criteria for an observation the code could check.'];
}

function claims(path, source, reviewedRoot) {
  const lines = source.split(/\r?\n/);
  const out = [];
  let start;
  let heading = '';
  let fence = '';
  const flush = end => {
    if (start === undefined) return;
    const text = lines.slice(start, end).join('\n');
    const manual = reviewedRoot && path === 'AGENTS.md' && rootClaims[start + 1];
    for (const [classification, basis] of manual || [classify(path, heading, text)]) {
      out.push({ from: start + 1, to: end, heading, classification, basis, reviewed: Boolean(manual) });
    }
    start = undefined;
  };
  for (const [index, line] of lines.entries()) {
    const marker = /^\s*(\x60{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence)) {
        fence = '';
        flush(index + 1);
      }
      continue;
    }
    if (marker) {
      flush(index);
      start = index;
      fence = marker;
      continue;
    }
    const section = /^\s*#{1,6}\s+(.+)/.exec(line);
    if (section) {
      flush(index);
      heading = section[1].trim();
      continue;
    }
    if (!line.trim()) {
      flush(index);
      continue;
    }
    const item = /^\s*(?:[-+*] |\d+\. |\|)/.test(line) || path.endsWith('.yaml');
    if (item) flush(index);
    start ??= index;
  }
  flush(lines.length);
  return out;
}

const text = /(?:\.(?:md|mdc|markdown|rst|adoc|txt)$|(^|\/)\.(?:cursor|windsurf)rules$|^\.cursor\/rules\/|\/agents\/openai\.yaml$)/i;
const fullRevision = git('rev-parse', revision).toString('utf8').trim();
const records = git('ls-tree', '-r', '-l', '-z', fullRevision).toString('utf8').split('\0').filter(Boolean);
const files = records.flatMap(record => {
  const [metadata, path] = record.split('\t');
  const [, type, oid, size] = metadata.split(/\s+/);
  if (type !== 'blob' || !text.test(path)) return [];
  return [{ path, bytes: Number(size), category: category(path), claims: claims(path, git('cat-file', 'blob', oid).toString('utf8'), fullRevision.startsWith('26c9035')) }];
});
const json = JSON.stringify({ base: fullRevision, files }, null, 2) + '\n';
if (output) writeFileSync(output, json, { flag: 'wx' });
else process.stdout.write(json);
