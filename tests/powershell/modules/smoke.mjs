import fs from 'node:fs';
import path from 'node:path';
import { GENERIC_LAUNCHER_RE, LEGACY_LAUNCHER_RE } from '../shared/constants.mjs';

export function listPsLaunchers(root) {
  if (!fs.existsSync(root)) return [];
  const entries = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
  const legacy = entries.filter((f) => LEGACY_LAUNCHER_RE.test(f)).sort();
  const generic = entries.filter((f) => GENERIC_LAUNCHER_RE.test(f));
  return [...legacy, ...generic];
}

export function findPsLauncher(root) {
  const launchers = listPsLaunchers(root);
  return launchers.length > 0 ? path.join(root, launchers[0]) : null;
}

export function resolvePowerShellSmokeCommand(root, shellName, smokeCommand = null) {
  if (smokeCommand) return { ok: true, command: smokeCommand };
  const launchers = listPsLaunchers(root);
  if (launchers.length !== 1) {
    return {
      ok: false,
      error: `expected exactly one launcher (Start-*.ps1 or app.ps1), found ${launchers.length}: ${launchers.join(', ') || '(none)'}`,
    };
  }
  return {
    ok: true,
    command: `${shellName} -NoProfile -ExecutionPolicy Bypass -File "${launchers[0]}" -List -Json`,
  };
}
