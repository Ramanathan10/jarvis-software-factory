import { evaluate, withDefaults } from './engine.mjs';
import { trackers } from './trackers.mjs';
import { isMain } from '../mission-console/is-main.mjs';
import { readProfile } from '../mission-console/profile.mjs';
import { readStdin } from '../mission-console/read-stdin.mjs';

const storyKey = /^(?:[A-Za-z][A-Za-z0-9]*-)?[1-9]\d*$/;

function mismatch(snapshot, id, settings) {
  const story = snapshot.story;
  if (String(story?.id).toUpperCase() !== String(id).toUpperCase()) return 'Snapshot story does not match requested story ' + id + '.';
  const expected = { repository: settings.repository };
  if (settings.tracker === 'azure-devops') Object.assign(expected, { project: settings.project, organization: settings.organization });
  for (const [field, value] of Object.entries(expected)) {
    const evidence = [story[field], snapshot[field]].filter(item => item !== undefined);
    if ((!evidence.length && (field !== 'repository' || settings.tracker === 'github')) ||
        evidence.some(item => typeof item !== 'string' || item.toLowerCase() !== value.toLowerCase())) {
      return 'Snapshot must identify the requested ' + field + ' ' + value + '.';
    }
  }
}

export function checkStory({ id, repo, snapshot, testsPass }, { profile, table = trackers, run } = {}) {
  const settings = withDefaults({ repository: repo, ...profile?.repos?.[repo]?.readiness });
  if (settings.tracker === 'none') return { skipped: `No tracker is set for ${repo}, so there is no readiness check.` };
  const tracker = table[settings.tracker];
  if (!tracker) return { problem: `"${settings.tracker}" is not a known tracker. Known: ${Object.keys(table).join(', ')}.` };
  const missing = tracker.needs.filter(name => !settings[name]);
  if (missing.length) return { problem: `readiness.${missing.join(' and readiness.')} must be set for ${settings.tracker}. Run the ai-sdlc-setup skill.` };
  const invalid = tracker.invalid?.(settings);
  if (invalid) return { problem: invalid };
  if (!storyKey.test(String(id))) return { problem: 'Expected a story number or full tracker key.' };
  if (settings.tracker === 'linear' && !String(id).includes('-')) return { problem: 'Use the full Linear key including its team prefix.' };
  if (settings.tracker !== 'linear' && !/^[0-9]+$/.test(String(id))) return { problem: 'Use the numeric work item ID for ' + settings.tracker + '.' };
  if (snapshot) {
    const problem = mismatch(snapshot, id, settings);
    if (problem) return { problem };
  } else {
    if (tracker.reads === 'in-app') return { inApp: true, next: tracker.supply + ' Then run this again with --snapshot and that JSON on stdin.' };
    snapshot = tracker.read(id, settings, run);
  }
  if (testsPass) snapshot = { ...snapshot, testsPass: true };
  const { skippedRelations } = snapshot;
  return { tracker: settings.tracker, story: snapshot.story.id, ...evaluate(snapshot, settings), ...(skippedRelations?.length ? { skippedRelations } : {}) };
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = name => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const id = args[0];
  const repo = value('--repo');
  if (!storyKey.test(id ?? '') || !repo) {
    console.error('Usage: node check-story.mjs <story id> --repo <owner/name> [--tests-pass] [--snapshot]   (--snapshot reads a snapshot from stdin)');
    process.exit(2);
  }
  let profile;
  try {
    profile = readProfile() ?? {};
  } catch (error) {
    console.log(JSON.stringify({ problem: error.message }, null, 1));
    process.exit(1);
  }
  try {
    const snapshot = args.includes('--snapshot') ? JSON.parse(await readStdin('snapshot', 'Send the snapshot as JSON on stdin, for example: <json> | node check-story.mjs <id> --repo <owner/name> --snapshot.')) : undefined;
    const result = checkStory({ id, repo, snapshot, testsPass: args.includes('--tests-pass') }, { profile });
    console.log(JSON.stringify(result, null, 1));
    process.exitCode = result.problem ? 1 : 0;
  } catch (error) {
    console.error(`The story could not be read: ${error.message}`);
    process.exitCode = 1;
  }
}
