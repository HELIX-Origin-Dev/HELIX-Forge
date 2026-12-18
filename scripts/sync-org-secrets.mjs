/**
 * Sync the org folder's `.env` into GitHub **org** secrets.
 *
 * Secrets are org-wide (visibility: all repos) — never per-repo — and the
 * values live only in `D:\Projects\HELIX-Origin-Dev\.env` plus the key files
 * under `signing/certs/`. This is the Node successor to the legacy
 * `upload-helix-origin-secrets.ps1` and keeps its exact mapping:
 *
 *   TAURI_SIGNING_PRIVATE_KEY          <- file at *_PATH (raw key)
 *   TAURI_SIGNING_PRIVATE_KEY_PASSWORD <- inline value
 *   TAURI_SIGNING_PUBLIC_KEY           <- inline value, else file at *_PATH
 *   WINDOWS_CERTIFICATE                <- file at WINDOWS_CODESIGN_PFX_BASE64_PATH (trimmed)
 *   WINDOWS_CERTIFICATE_PASSWORD       <- inline (alias: WINDOWS_CODESIGN_PFX_PASSWORD)
 *   WINDOWS_CODESIGN_CERT_THUMBPRINT   <- inline value
 *   PAT_TOKEN, CLOUDFLARE_TOKEN        <- inline values
 *
 * Empty sources are SKIPPED — never deleted, never guessed. Values pass to
 * `gh` via stdin and are never printed.
 *
 * Usage:
 *   node scripts/sync-org-secrets.mjs            # push resolved secrets
 *   node scripts/sync-org-secrets.mjs --list     # show names + source kinds
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ORG = 'HELIX-Origin-Dev';
const VISIBILITY = 'all';

// The org-root .env may be several levels up (this script lives in
// repos/<lab>/scripts/), so walk up rather than hard-coding depth.
function findOrgEnv() {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 6; depth += 1) {
    dir = path.dirname(dir);
    const candidate = path.join(dir, '.env');
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('.env not found above the script — is the org folder intact?');
}
const ENV_PATH = findOrgEnv();

const dryRun = process.argv.includes('--list');

// ── gh resolution (portable install first, exactly like the legacy script) ─

function resolveGh() {
  const candidates = [
    process.env.GH_CLI_PATH,
    'D:\\Tools\\GitHubCLI\\bin\\gh.exe',
    'D:\\Tools\\GitHubCLI\\gh.exe',
    'gh',
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      execFileSync(candidate, ['--version'], { stdio: 'ignore' });
      return candidate;
    } catch {
      // try the next candidate
    }
  }
  throw new Error('gh not found — install it, or set GH_CLI_PATH.');
}

const gh = resolveGh();
const ghEnv = { ...process.env };
// Respect the portable layout when the user hasn't set these.
for (const [name, dir] of [
  ['GH_CONFIG_DIR', 'config'],
  ['GH_STATE_DIR', 'state'],
  ['GH_DATA_DIR', 'data'],
]) {
  const portable = path.join('D:\\Tools\\GitHubCLI\\data', dir);
  if (!ghEnv[name] && fs.existsSync(portable)) ghEnv[name] = portable;
}

// ── .env parsing (names and values stay in memory; values never printed) ──

function parseEnv(text) {
  const map = new Map();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    map.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1));
  }
  return map;
}

if (!fs.existsSync(ENV_PATH)) {
  console.error(`No .env at ${ENV_PATH} — copy .env.example and fill it first.`);
  process.exit(1);
}
const env = parseEnv(fs.readFileSync(ENV_PATH, 'utf8'));

function inline(name, alias) {
  const value = env.get(name) ?? (alias ? env.get(alias) : '') ?? '';
  return value.trim().length > 0 ? { kind: 'value', value: value.trim() } : null;
}

function fromFile(pathKey) {
  const filePath = (env.get(pathKey) ?? '').trim();
  if (!filePath) return null;
  if (!fs.existsSync(filePath)) {
    console.error(`missing file for ${pathKey}: ${filePath}`);
    return null;
  }
  return { kind: `file ${filePath}`, value: fs.readFileSync(filePath, 'utf8').trim() };
}

// The legacy mapping — resolve every secret to a value or skip it.
const resolved = [
  ['PAT_TOKEN', inline('PAT_TOKEN')],
  ['CLOUDFLARE_TOKEN', inline('CLOUDFLARE_TOKEN')],
  ['TAURI_SIGNING_PRIVATE_KEY', fromFile('TAURI_SIGNING_PRIVATE_KEY_PATH')],
  ['TAURI_SIGNING_PRIVATE_KEY_PASSWORD', inline('TAURI_SIGNING_PRIVATE_KEY_PASSWORD')],
  [
    'TAURI_SIGNING_PUBLIC_KEY',
    inline('TAURI_SIGNING_PUBLIC_KEY') ?? fromFile('TAURI_SIGNING_PUBLIC_KEY_PATH'),
  ],
  ['WINDOWS_CERTIFICATE', fromFile('WINDOWS_CODESIGN_PFX_BASE64_PATH')],
  [
    'WINDOWS_CERTIFICATE_PASSWORD',
    inline('WINDOWS_CERTIFICATE_PASSWORD', 'WINDOWS_CODESIGN_PFX_PASSWORD'),
  ],
  ['WINDOWS_CODESIGN_CERT_THUMBPRINT', inline('WINDOWS_CODESIGN_CERT_THUMBPRINT')],
  [
    'ANDROID_KEYSTORE_BASE64',
    inline('ANDROID_KEYSTORE_BASE64') ?? fromFile('ANDROID_KEYSTORE_BASE64_PATH'),
  ],
  ['ANDROID_KEYSTORE_PASSWORD', inline('ANDROID_KEYSTORE_PASSWORD')],
  ['ANDROID_KEY_ALIAS', inline('ANDROID_KEY_ALIAS')],
  ['ANDROID_KEY_PASSWORD', inline('ANDROID_KEY_PASSWORD')],
];

let pushed = 0;
for (const [name, source] of resolved) {
  if (!source) {
    console.log(`skip   ${name} (no value — left untouched in GitHub)`);
    continue;
  }
  if (dryRun) {
    console.log(`would  ${name} <- ${source.kind}`);
    continue;
  }
  console.log(`sync   ${name} <- ${source.kind}`);
  execFileSync(gh, ['secret', 'set', name, '--org', ORG, '--visibility', VISIBILITY], {
    input: source.value,
    stdio: ['pipe', 'inherit', 'inherit'],
    env: ghEnv,
  });
  pushed += 1;
}

if (!dryRun) console.log(`done — ${pushed} secret(s) synced to ${ORG} (visibility: ${VISIBILITY}).`);
