import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const homeOf = env => env.AI_SDLC_HOME || join(homedir(), '.ai-sdlc');

export function reviewRoundLimit(env = process.env) {
  const profile = readProfile(env);
  const limit = profile?.reviewRoundLimit;
  if (limit === undefined) return 3;
  if (Number.isInteger(limit) && limit >= 1 && limit <= 5) return limit;
  throw new Error(`Machine profile at ${join(homeOf(env), 'profile.json')} has a reviewRoundLimit that is not a whole number from 1 to 5.`);
}

export function readProfile(env = process.env) {
  const home = homeOf(env);
  const path = join(home, 'profile.json');
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT' && !statSync(home, { throwIfNoEntry: false })?.isFile()) return undefined;
    throw new Error(`Machine profile at ${path} could not be read: ${error.message}`);
  }
  let profile;
  try {
    profile = JSON.parse(text);
  } catch (error) {
    throw new Error(`Machine profile at ${path} is not valid JSON: ${error.message}`);
  }
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) throw new Error(`Machine profile at ${path} must hold a JSON object.`);
  return profile;
}
