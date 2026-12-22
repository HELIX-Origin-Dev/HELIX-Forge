import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const LAB_ROOT = path.resolve(HERE, '..', '..', '..');
export const TESTS_ROOT = path.join(LAB_ROOT, 'tests');
export const FRAMEWORKS = ['node', 'electron', 'powershell', 'tauri'];

export function frameworkDir(name, ...parts) {
  return path.join(TESTS_ROOT, name, ...parts);
}

export function sharedDir(...parts) {
  return path.join(TESTS_ROOT, 'shared', ...parts);
}

export function normalizeRelPath(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

export function psCheckScriptPath() {
  return frameworkDir('powershell', 'helpers', 'check.ps1');
}
