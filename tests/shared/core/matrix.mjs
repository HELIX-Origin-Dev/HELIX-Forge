/**
 * Resolve a gate profile into a GitHub Actions matrix `include` list.
 * Used by the setup job of test-matrix.yml so per-project callers
 * stay one-liners while the matrix shape lives with the profiles.
 *
 * Usage:
 *   node tests/shared/core/matrix.mjs --profile electron [--os-json '["ubuntu-latest"]']
 *   node tests/shared/core/matrix.mjs --single
 *
 * The test suite NEVER consumes macOS runners. Any macos-* entry (default,
 * profile, or explicit --os-json) is dropped with a stderr warning.
 */
import { hasFlag, parseArgVal } from '../helpers/process.mjs';
import { loadProfiles } from './profiles.mjs';

const argv = process.argv.slice(2);
const profileName = parseArgVal(argv, '--profile', null);
const single = hasFlag(argv, '--single');
const osJson = parseArgVal(argv, '--os-json', null);

const dropMacOS = (oses) =>
  oses.filter((os) => {
    if (String(os).startsWith('macos')) {
      console.error(`matrix: dropping ${os} — the test suite never consumes macOS runners (packaging workflow only)`);
      return false;
    }
    return true;
  });

if (single) {
  const oses = dropMacOS(osJson ? JSON.parse(osJson) : ['windows-latest', 'ubuntu-latest']);
  console.log(JSON.stringify({ include: oses.map((os) => ({ os })) }));
  process.exit(0);
}

const doc = loadProfiles();
const profile = doc.profiles[profileName];
if (!profile) {
  console.error(
    `matrix: unknown profile "${profileName}". Known: ${Object.keys(doc.profiles).join(', ')}`
  );
  process.exit(2);
}

let include = (profile.matrix ?? []).map((entry) => ({ ...entry }));
include = include.filter((entry) => {
  if (String(entry.os).startsWith('macos')) {
    console.error(`matrix: dropping ${entry.os} from profile ${profileName} — the test suite never consumes macOS runners`);
    return false;
  }
  return true;
});
if (osJson) {
  const wanted = dropMacOS(JSON.parse(osJson));
  const shells = [...new Set(include.map((e) => e.shell).filter(Boolean))];
  include =
    shells.length > 0
      ? wanted.flatMap((os) => shells.map((shell) => ({ os, shell })))
      : wanted.map((os) => ({ os }));
}

console.log(JSON.stringify({ include }));
