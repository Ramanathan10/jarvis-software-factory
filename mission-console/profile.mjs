import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function readProfile(env = process.env) {
  const home = env.AI_SDLC_HOME || join(homedir(), '.ai-sdlc');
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
