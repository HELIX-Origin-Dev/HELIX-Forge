#!/usr/bin/env node
/**
 * Read shared defaults from .github/workflows/config.json and emit them as
 * GitHub Actions outputs (when GITHUB_OUTPUT is set) or JSON to stdout.
 */
import fs from 'node:fs';
import path from 'node:path';

const configPath = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.resolve('.github/workflows/config.json');

const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const defaults = parsed.defaults || {};
const deps = defaults.dependencies || {};

const outputs = {
  taurifier_ref: String(defaults.taurifierRef || 'main'),
  catalogue_group_path: String(defaults.catalogueGroupPath || 'HELIX-Origin/Taurifier/Catalogue'),
  uptime_kv_namespace_id: String(defaults.uptimeKvNamespaceId || ''),
  rustflags: String(defaults.rustflags || '-D warnings'),
  tauri_cli_version: String(deps.tauriCli || '^2'),
};

const ghOutput = process.env.GITHUB_OUTPUT;
if (ghOutput) {
  const lines = Object.entries(outputs).map(([k, v]) => `${k}=${v}`);
  fs.appendFileSync(ghOutput, lines.join('\n') + '\n', 'utf8');
}

console.log(JSON.stringify(outputs, null, 2));
