/**
 * Resolve a gate profile into a GitHub Actions matrix `include` list.
 * Used by the setup job of test-matrix.yml so per-project callers
 * stay one-liners while the matrix shape lives with the profiles.
 *
 * Usage:
 *   node scripts/resolve-matrix.mjs --profile electron [--os-json '["ubuntu-latest"]']
 *   node scripts/resolve-matrix.mjs --single     (custom-command mode: three OSes, no shells)
 *
 * Prints one JSON line: {"include":[{"os":"...","shell":"..."}, ...]}
 * (`shell` is omitted when a profile defines no shell dimension.)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LAB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const argVal = (name, fallback = undefined) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};

const profileName = argVal('--profile', null);
const single = argv.includes('--single');
const osJson = argVal('--os-json', null);

if (single) {
  const oses = osJson ? JSON.parse(osJson) : ['windows-latest', 'ubuntu-latest', 'macos-latest'];
  console.log(JSON.stringify({ include: oses.map((os) => ({ os })) }));
  process.exit(0);
}

const doc = JSON.parse(fs.readFileSync(path.join(LAB_ROOT, 'profiles.json'), 'utf8'));
const profile = doc.profiles[profileName];
if (!profile) {
  console.error(
    `resolve-matrix: unknown profile "${profileName}". Known: ${Object.keys(doc.profiles).join(', ')}`
  );
  process.exit(2);
}

let include = (profile.matrix ?? []).map((entry) => ({ ...entry }));
if (osJson) {
  const wanted = JSON.parse(osJson);
  const shells = [...new Set(include.map((e) => e.shell).filter(Boolean))];
  include =
    shells.length > 0
      ? wanted.flatMap((os) => shells.map((shell) => ({ os, shell })))
      : wanted.map((os) => ({ os }));
}

console.log(JSON.stringify({ include }));
