import fs from 'node:fs';
import path from 'node:path';
import { FRAMEWORKS, frameworkDir, sharedDir } from '../utilities/paths.mjs';

export function loadProfiles() {
  const profiles = {};
  const profileDirs = [
    ...FRAMEWORKS.map((fw) => frameworkDir(fw, 'profiles')),
    sharedDir('profiles'),
  ];
  for (const dir of profileDirs) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const id = path.basename(entry.name, '.json');
      profiles[id] = JSON.parse(fs.readFileSync(path.join(dir, entry.name), 'utf8'));
    }
  }
  return { profiles };
}

export function getProfile(name) {
  const { profiles } = loadProfiles();
  return profiles[name] ?? null;
}
