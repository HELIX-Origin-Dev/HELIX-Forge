/**
 * Global suite — org-wide standards checks applied to every project,
 * whatever its profile. This is part of the gate, not an optional
 * extra: a repo that cannot pass the global suite does not pass.
 *
 * Checks:
 *   1. Standard root files (README, LICENSE, SECURITY, CODE_OF_CONDUCT,
 *      .gitignore) — the org repo standard set.
 *   2. Metadata coherence (Node ecosystem): package.json must parse;
 *      a VERSION file without package.json is a hard fail (a versioned
 *      Node repo with no manifest must never ship a release), and
 *      VERSION must equal package.json's version when both exist.
 *      Dependencies without a lockfile fail (npm ci must be possible).
 *   3. Workflow YAML: no tab indentation; parses when a YAML parser is
 *      available (the lab's own `yaml` devDependency); canonical short
 *      display `name:` per filename and a non-blank `run-name:` carrying
 *      trigger + ref (reusable workflow_call-only files exempt);
 *      retired Dependabot configs/auto-merge workflows fail (org-scan
 *      issues replace Dependabot PRs org-wide).
 *   4. Secret scan: private keys, known token shapes, and assigned
 *      secret values in tracked text files. Matches are reported by
 *      file/line/pattern only — never the matched value.
 *   5. Advisory warnings: TODO/FIXME markers in src/, CRLF in
 *      package.json.
 *   6. Script/workflow coherence: no stale references to retired
 *      per-repo test lanes (`tests/run.mjs`, `--lane=…`, vitest runs),
 *      package.json scripts must point at files that exist, no
 *      `shell: true` spawns in scripts (comment lines excluded), and
 *      `.github/hub.json` (when present) is valid with known keys and
 *      existing image sources.
 *   7. Electron discipline (when `electron` is a dependency): no
 *      branching on `process.platform` outside `src/main/platform/`
 *      (reporting the raw value is fine; comparing/switching is not),
 *      and no weakened webPreferences (`nodeIntegration: true`,
 *      `contextIsolation: false`, `webSecurity: false`,
 *      `sandbox: false`) anywhere in src/. Electron apps must also carry
 *      the combined release workflow + daily release scan (7b): the
 *      release workflow publishes first (notes-only create + preset
 *      slots), then its per-platform packaging jobs attach assets as
 *      each platform finishes; `release-scan.yml` is the schedule-only
 *      daily backup (daily check + skip-if-present, attach-only,
 *      comment-marked slot fill). The publish step must never package
 *      or search CI artifacts.
 *   8. Reusable-gate call sanity: workflows calling the lab
 *      `test-matrix.yml` must name a profile that exists in
 *      profiles.json.
 *   6b. Credential filenames (.env, *.pem/*.key/*.p12/*.pfx, id_*) fail
 *      anywhere in the tree; CRLF line endings in src/scripts/.github
 *      text files warn (repo convention is LF).
 *   9. PowerShell static checks (when .ps1/.psm1 files are present):
 *      AST parse + no PS7-only operators, every src/*.psm1 imports,
 *      non-ASCII without a UTF-8 BOM fails (PS 5.1 misreads it). Runs
 *      via scripts/ps-check.ps1 under pwsh/powershell when available.
 *
 * Usage:
 *   node scripts/global-suite.mjs [--root <dir>] [--ecosystem node|powershell|none]
 *                                 [--lenient] [--json]
 *
 * `--lenient` downgrades failures to warnings (placeholder repos with
 * no code yet). Exit code is non-zero when any (non-lenient) failure
 * was recorded.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const root = path.resolve(opt('--root', process.cwd()));
const LAB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The lab's own command runner spawns gate steps through a shell by
// design, and this file contains the check patterns as literals — both
// are exempt from the shell:true scan when the root IS the lab.
const SHELL_SCAN_EXEMPT = new Set([
  path.join(LAB_ROOT, 'scripts', 'gate.mjs'),
  path.join(LAB_ROOT, 'scripts', 'global-suite.mjs'),
]);
// CI gates the lab with a SIBLING lab/ checkout (target/ is a second
// checkout of the same repo), so resolved paths differ even though
// the files are the lab's own. Exempt by relative path when the
// target copies are byte-identical to the runner's — a same-named
// file with different content in an app repo never inherits this.
const SHELL_SCAN_EXEMPT_REL = new Map();
for (const rel of ['scripts/gate.mjs', 'scripts/global-suite.mjs']) {
  try {
    SHELL_SCAN_EXEMPT_REL.set(rel, fs.readFileSync(path.join(LAB_ROOT, ...rel.split('/')), 'utf8'));
  } catch {
    // Runner copy unreadable: relative exemption stays unavailable.
  }
}
function isShellScanExempt(rel) {
  if (SHELL_SCAN_EXEMPT.has(path.resolve(root, rel))) return true;
  const mine = SHELL_SCAN_EXEMPT_REL.get(rel);
  if (mine === undefined) return false;
  try {
    return fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8') === mine;
  } catch {
    return false;
  }
}
const lenient = args.includes('--lenient');
const asJson = args.includes('--json');
let ecosystem = opt('--ecosystem', null);

const results = [];
function record(level, area, message) {
  const effective = level === 'fail' && lenient ? 'warn' : level;
  results.push({ level: effective, area, message });
}
const fail = (area, message) => record('fail', area, message);
const warn = (area, message) => record('warn', area, message);

const exists = (rel) => fs.existsSync(path.join(root, rel));
const readText = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function inferEcosystem() {
  if (exists('package.json')) return 'node';
  if (fs.existsSync(root)) {
    const entries = fs.readdirSync(root, { withFileTypes: true });
    if (entries.some((e) => e.isFile() && e.name.endsWith('.ps1'))) return 'powershell';
  }
  return 'none';
}
ecosystem ??= inferEcosystem();

// ── 1. Standard root files ────────────────────────────────────────────────
for (const [label, candidates] of [
  ['README.md', ['README.md']],
  ['LICENSE', ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'COPYING']],
  ['SECURITY.md', ['SECURITY.md']],
  ['CODE_OF_CONDUCT.md', ['CODE_OF_CONDUCT.md']],
  ['.gitignore', ['.gitignore']],
]) {
  if (!candidates.some((c) => exists(c))) {
    fail('standards', `missing standard file: ${label}`);
  }
}

// Line-ending + LFS configuration (org standard): .gitattributes must
// normalize text to LF on every platform and route deliverable-grade
// binaries through Git LFS — never as regular blobs.
if (!exists('.gitattributes')) {
  fail('standards', 'missing .gitattributes (LF normalization + Git LFS configuration)');
} else {
  const attrs = readText('.gitattributes');
  if (!/^\*\s+text=auto\s+eol=lf\s*$/m.test(attrs)) {
    fail('standards', '.gitattributes must declare "* text=auto eol=lf" (LF everywhere, OS-independent)');
  }
  if (!/^\*\.exe\s+filter=lfs\s+diff=lfs\s+merge=lfs\s+-text\s*$/m.test(attrs)) {
    fail('standards', '.gitattributes must track *.exe via Git LFS (filter=lfs diff=lfs merge=lfs -text)');
  }
}

// ── 2. Metadata coherence ─────────────────────────────────────────────────
let pkg = null;
if (exists('package.json')) {
  try {
    pkg = JSON.parse(readText('package.json'));
    if (readText('package.json').includes('\r\n')) {
      warn('metadata', 'package.json has CRLF line endings (repo convention is LF)');
    }
  } catch (err) {
    fail('metadata', `package.json is not valid JSON: ${err.message}`);
  }
}

const versionFile = exists('VERSION') ? readText('VERSION').trim().replace(/^v/, '') : null;
if (versionFile !== null && pkg?.version && versionFile !== String(pkg.version)) {
  fail(
    'metadata',
    `VERSION (${versionFile}) does not match package.json version (${pkg.version})`
  );
}
if (ecosystem === 'node' && versionFile !== null && pkg === null && exists('package.json') === false) {
  fail(
    'metadata',
    'VERSION file present but no package.json — a versioned Node repo without a manifest must not ship'
  );
}
if (pkg) {
  if (!pkg.name) warn('metadata', 'package.json has no name field');
  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  if (Object.keys(deps).length > 0 && !exists('package-lock.json')) {
    fail('metadata', 'package.json declares dependencies but no package-lock.json (npm ci impossible)');
  }
}

// ── 3. Workflow YAML ──────────────────────────────────────────────────────
let parseYaml = null;
try {
  ({ parse: parseYaml } = await import('yaml'));
} catch {
  warn('workflows', 'yaml parser unavailable — workflow parse check skipped (tab check still applied)');
}
const workflowsDir = path.join(root, '.github', 'workflows');
// Canonical workflow display names (helix-standards rules: short titles,
// one per well-known filename; unknown filenames just need a non-empty name).
const CANONICAL_WORKFLOW_NAMES = {
  'ci.yml': 'CI',
  'release.yml': 'Release',
  'pages.yml': 'Pages',
  'announce-to-hub.yml': 'Announce',
  'announce-releases.yml': 'Announce',
  'rewrite-announcements.yml': 'Announce Rewrite',
  'prune-discussions.yml': 'Prune Discussions',
  'seed-discussion-intros.yml': 'Seed Discussion Intros',
  'update-status.yml': 'Update Status',
  'weekly-docs-refresh.yml': 'Weekly Docs Refresh',
  'test-matrix.yml': 'Test Matrix',
  'codeql.yml': 'CodeQL',
  'stale.yml': 'Stale',
  'triage.yml': 'Triage',
  'labeler.yml': 'Labeler',
  'label-sync.yml': 'Label Sync',
  'cleanup-runs.yml': 'Cleanup Runs',
  'release-scan.yml': 'Release Scan',
  'release-autofix.yml': 'Release Autofix',
};
if (fs.existsSync(workflowsDir)) {
  for (const file of fs.readdirSync(workflowsDir).sort()) {
    if (!/\.(yml|yaml)$/.test(file)) continue;
    const rel = `.github/workflows/${file}`;
    const text = readText(rel);
    if (text.includes('\t')) fail('workflows', `${rel}: tab indentation is illegal in YAML`);
    if (parseYaml) {
      let doc = null;
      try {
        doc = parseYaml(text);
      } catch (err) {
        fail('workflows', `${rel}: YAML parse error: ${err.message.split('\n')[0]}`);
      }
      if (doc && typeof doc === 'object' && !Array.isArray(doc)) {
        const triggers = doc.on ?? doc[true] ?? {};
        const triggerKeys = Array.isArray(triggers)
          ? triggers.map(String)
          : (triggers && typeof triggers === 'object' ? Object.keys(triggers) : [String(triggers)]);
        const reusableOnly = triggerKeys.length === 1 && triggerKeys[0] === 'workflow_call';
        const wfName = typeof doc.name === 'string' ? doc.name.trim() : '';
        if (!wfName) {
          fail('workflows', `${rel}: missing workflow display name (canonical short name required)`);
        } else if (CANONICAL_WORKFLOW_NAMES[file] && wfName !== CANONICAL_WORKFLOW_NAMES[file]) {
          fail('workflows', `${rel}: display name '${wfName}' is not canonical '${CANONICAL_WORKFLOW_NAMES[file]}'`);
        }
        if (!reusableOnly && !file.startsWith('_')) {
          const rn = typeof doc['run-name'] === 'string' ? doc['run-name'] : '';
          if (!rn.trim()) {
            fail('workflows', `${rel}: missing run-name (run titles must show trigger + ref, never blank)`);
          } else if (!rn.includes('github.event_name') || !rn.includes('github.ref_name')) {
            fail('workflows', `${rel}: run-name must include github.event_name and github.ref_name`);
          }
        }
      }
    }
  }
}

// Dependabot PRs are retired org-wide: org-scan surfaces Dependabot and
// security alerts in per-project issues for manual handling instead.
for (const rel of ['.github/dependabot.yml', '.github/dependabot.npm.yml', '.github/workflows/dependabot-auto-merge.yml']) {
  if (exists(rel)) {
    fail('workflows', `${rel}: retired — remove it; org-scan issues replace Dependabot PRs/auto-merge`);
  }
}

// ── 4. Secret scan ────────────────────────────────────────────────────────
const SECRET_PATTERNS = [
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ['github-token', /\bgh[pousr]_[A-Za-z0-9]{20,}\b/],
  ['aws-access-key', /\bAKIA[0-9A-Z]{16}\b/],
  ['openai-style-key', /\bsk-[A-Za-z0-9]{20,}\b/],
  [
    'assigned-secret',
    /(?:api[_-]?key|secret|password|passwd|token)\s*[:=]\s*["']([^"'\n]{8,})["']/i,
  ],
];
const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'build', 'dist', 'dist-electron', '.cache', 'coverage', 'out',
]);
const TEXT_EXT = /\.(js|mjs|cjs|ts|tsx|jsx|ps1|psm1|sh|bat|cmd|json|yml|yaml|md|toml|ini|txt|html|scss|css)$/i;

function* walk(dir, rel = '') {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* walk(path.join(dir, entry.name), childRel);
    } else if (entry.isFile()) {
      yield childRel;
    }
  }
}

// Gitignored paths are local-only material (per-repo signing/ copies,
// local env files) that never reach a remote — the secret scans skip
// them. One batched `git check-ignore --stdin` call; absent a git tree
// the set stays empty and everything is scanned as before.
let gitIgnoredCache = null;
function gitIgnoredSet() {
  if (gitIgnoredCache) return gitIgnoredCache;
  gitIgnoredCache = new Set();
  try {
    const all = [...walk(root)];
    if (all.length) {
      const res = spawnSync('git', ['-C', root, 'check-ignore', '--stdin'], {
        input: all.join('\n'),
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
      });
      if (res.status === 0 || res.status === 1) {
        for (const line of String(res.stdout ?? '').split(/\r?\n/).filter(Boolean)) {
          gitIgnoredCache.add(line.replaceAll('\\', '/'));
        }
      }
    }
  } catch {
    // not a git working tree — nothing is ignored
  }
  return gitIgnoredCache;
}

for (const rel of walk(root)) {
  if (rel === '.env.example' || rel.includes('fixtures/') || rel.endsWith('.lock')) continue;
  if (gitIgnoredSet().has(rel)) continue;
  if (!TEXT_EXT.test(rel) && !path.basename(rel).startsWith('.env')) continue;
  const abs = path.join(root, rel);
  let text;
  try {
    if (fs.statSync(abs).size > 1_000_000) continue;
    text = fs.readFileSync(abs, 'utf8');
  } catch {
    continue;
  }
  const lines = text.split('\n');
  lines.forEach((line, index) => {
    const lowered = line.toLowerCase();
    const isExample =
      lowered.includes('example') ||
      line.includes('${{') ||
      line.includes('process.env') ||
      line.includes('secrets.');
    for (const [name, pattern] of SECRET_PATTERNS) {
      const match = pattern.exec(line);
      if (!match) continue;
      if (name === 'assigned-secret') {
        const value = match[1] ?? '';
        if (
          isExample ||
          /^(your[-_]|xxx|placeholder|changeme|<|\*)/i.test(value) ||
          value.includes('example') ||
          // Namespaced identifiers (IPC channels like 'auth:loginApiKey',
          // URLs, portal paths) are not secret values.
          value.includes(':') ||
          value.includes('/')
        ) {
          continue;
        }
      }
      fail('secrets', `${rel}:${index + 1}: possible ${name} (value not shown)`);
    }
  });
}

// ── 5. Advisory: TODO markers in src/ ─────────────────────────────────────
if (fs.existsSync(path.join(root, 'src'))) {
  const todoFiles = [];
  for (const rel of walk(path.join(root, 'src'), 'src')) {
    if (!TEXT_EXT.test(rel)) continue;
    try {
      if (/(^|\s)(TODO|FIXME|XXX|HACK)\b/.test(fs.readFileSync(path.join(root, rel), 'utf8'))) {
        todoFiles.push(rel);
      }
    } catch {
      // unreadable file — advisory only
    }
  }
  for (const rel of todoFiles) warn('todos', `${rel}: contains TODO/FIXME/HACK marker(s)`);
}

// ── 6. Script/workflow coherence ──────────────────────────────────────────
// Retired per-repo suites (`tests/run.mjs` lanes, vitest) must not linger
// in commands; package.json scripts must resolve to real files.
const isCommentLine = (line) => /^\s*(#|\/\/|\*)/.test(line);
const STALE_LANE_PATTERNS = [
  /tests\/run\.mjs/,
  /\bnode\s+(?:\.\/)?tests\//,
  /vitest\.mjs\s+run/,
  /--lane=(?:typecheck|lint|unit|scripts)\b/,
];
const scanSurface = [];
if (fs.existsSync(workflowsDir)) {
  for (const f of fs.readdirSync(workflowsDir).sort()) {
    if (/\.(yml|yaml)$/.test(f)) scanSurface.push(`.github/workflows/${f}`);
  }
}
if (fs.existsSync(path.join(root, 'scripts'))) {
  for (const rel of walk(path.join(root, 'scripts'), 'scripts')) {
    if (/\.(mjs|js|cjs|sh|bat|cmd|ps1)$/i.test(rel)) scanSurface.push(rel);
  }
}
for (const rel of scanSurface) {
  let text;
  try {
    text = readText(rel);
  } catch {
    continue;
  }
  text.split('\n').forEach((line, index) => {
    if (isCommentLine(line)) return;
    for (const pattern of STALE_LANE_PATTERNS) {
      if (pattern.test(line)) {
        fail('scripts', `${rel}:${index + 1}: stale test-lane reference (retired per-repo suites; use scripts/check/* lanes or the lab gate)`);
        break;
      }
    }
    if (
      rel.startsWith('scripts/') &&
      !isShellScanExempt(rel) &&
      /shell:\s*true/.test(line)
    ) {
      fail('scripts', `${rel}:${index + 1}: shell:true spawn (resolve the tool entrypoint instead)`);
    }
  });
}
if (pkg?.scripts) {
  for (const [name, value] of Object.entries(pkg.scripts)) {
    if (typeof value !== 'string') continue;
    for (const match of value.matchAll(/\b(?:scripts|tests)\/[\w./-]+\.mjs\b/g)) {
      const rel = match[0].replace(/^\.\//, '');
      if (!exists(rel)) {
        fail('scripts', `package.json script "${name}" references missing file: ${rel}`);
      }
    }
  }
}

// ── 6c. Per-repo hub config (.github/hub.json) ────────────────────────────
// The hub reads this file for display/exclusion/image sources. Validate
// shape here so a typo'd repo file fails its own gate, not the hub build.
let hubCfg = null;
if (exists('.github/hub.json')) {
  const HUB_KNOWN_KEYS = new Set([
    'exclude', 'display_name', 'category', 'fallback_description', 'featured',
    'docs_title', 'docs_url', 'icon', 'icon_light', 'preview_image',
    'preview_image_light', 'platforms', 'topics', 'abbreviation',
  ]);
  try {
    hubCfg = JSON.parse(readText('.github/hub.json'));
  } catch (err) {
    fail('hub', `.github/hub.json: invalid JSON: ${err.message.split('\n')[0]}`);
  }
  if (hubCfg && typeof hubCfg === 'object') {
    for (const key of Object.keys(hubCfg)) {
      if (!HUB_KNOWN_KEYS.has(key)) warn('hub', `.github/hub.json: unknown key "${key}"`);
    }
    if (hubCfg.exclude !== undefined && typeof hubCfg.exclude !== 'boolean') {
      fail('hub', '.github/hub.json: "exclude" must be a boolean');
    }
    for (const key of ['icon', 'icon_light', 'preview_image', 'preview_image_light']) {
      const v = hubCfg[key];
      if (typeof v !== 'string' || !v.trim() || v.startsWith('/') || /^https?:/i.test(v)) continue;
      if (!exists(v.replace(/^\.\//, ''))) {
        fail('hub', `.github/hub.json: ${key} source not found in repo: ${v}`);
      }
    }
  }
}

// ── 6d. Portal identity coherence ─────────────────────────────────────────
// The portal site title / book title / header brand label are user-visible
// identity strings: they must carry the hub.json display name, never the
// repo slug (project references use display names, slugs are machine keys).
if (hubCfg?.display_name && !hubCfg?.exclude && exists('portal/_config.yml')) {
  const cfgText = readText('portal/_config.yml');
  for (const key of ['title', 'book_title', 'brand_label']) {
    const m = cfgText.match(new RegExp(`^\\s*${key}:\\s*"?([^"\\n]+)"?\\s*$`, 'm'));
    if (m && !m[1].includes(hubCfg.display_name)) {
      fail(
        'hub',
        `portal/_config.yml ${key} ${JSON.stringify(m[1].trim())} does not contain display_name ${JSON.stringify(hubCfg.display_name)} (slug-as-display violation)`
      );
    }
  }
}

// ── 6e. In-app icon drift ─────────────────────────────────────────────────
// Renderer copies of the brand mark (title-bar app-icon, public favicon/PWA
// set) are byte-copies of branding-kit sources. They drift silently when a
// kit is regenerated without re-copying (the LZ v0.8.3 title-bar bug), so
// wired copies must match their kit sources exactly.
{
  const sameBytes = (a, b) =>
    fs.readFileSync(path.join(root, a)).equals(fs.readFileSync(path.join(root, b)));
  const driftPairs = [];
  const iconSrc = typeof hubCfg?.icon === 'string' ? hubCfg.icon.replace(/^\.\//, '') : '';
  if (iconSrc && exists(iconSrc) && exists('src/renderer/assets/app-icon.png')) {
    driftPairs.push(['src/renderer/assets/app-icon.png', iconSrc]);
  }
  for (const name of [
    'favicon-16x16.png',
    'favicon-32x32.png',
    'apple-touch-icon.png',
    'android-chrome-192x192.png',
    'android-chrome-512x512.png',
    'maskable-icon-512x512.png',
  ]) {
    const copy = `src/renderer/public/${name}`;
    const source = `.github/branding/icons/web/${name}`;
    if (exists(copy) && exists(source)) driftPairs.push([copy, source]);
  }
  for (const [copy, source] of driftPairs) {
    if (!sameBytes(copy, source)) {
      fail('hub', `${copy} does not match branding source ${source} (stale in-app icon — re-copy from the kit)`);
    }
  }
}

// ── 6b. Credential filenames + CRLF advisory ──────────────────────────────
for (const rel of walk(root)) {
  const base = path.basename(rel);
  if (base === '.env' || /\.(pem|key|p12|pfx)$/i.test(base) || /^id_(rsa|ed25519|ecdsa|dsa)$/.test(base)) {
    if (!gitIgnoredSet().has(rel)) {
      fail('secrets', `${rel}: credential file must not live in the repo (use .env.example + OS keychain/secure storage)`);
    }
  }
  if (/^(src|scripts|\.github)\//.test(rel) && /\.(ts|tsx|js|jsx|mjs|cjs|json|yml|yaml|md|scss|css|html|ftl)$/i.test(rel)) {
    try {
      if (readText(rel).includes('\r\n')) {
        warn('standards', `${rel}: CRLF line endings (repo convention is LF)`);
      }
    } catch {
      // unreadable — advisory only
    }
  }
}

// ── 7c. Cleanup ownership ─────────────────────────────────────────────────
// Org run cleanup is owned by the lab sweep (scripts/cleanup-runs.mjs,
// daily, superseded-only). Per-repo cleanup-runs.yml workflows are
// retired everywhere except the lab itself.
if (exists('.github/workflows/cleanup-runs.yml') && pkg?.name !== 'helix-test-lab') {
  fail(
    'workflows',
    '.github/workflows/cleanup-runs.yml: retired per-repo — org cleanup is owned by the helix-test-lab daily sweep (scripts/cleanup-runs.mjs); delete this workflow',
  );
}

// ── 7. Electron platform discipline ───────────────────────────────────────
// Branching on process.platform outside the platform layer breaks the
// cross-OS rule; merely reporting the raw value (e.g. in an app-info IPC
// payload) is allowed, as are comments and the platform dir itself.
const allDeps = pkg ? { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) } : {};
if (allDeps.electron && fs.existsSync(path.join(root, 'src'))) {
  const branchShapes = [
    /process\.platform\s*(?:===|!==|==|!=)/,
    /switch\s*\(\s*process\.platform\b/,
  ];
  for (const rel of walk(path.join(root, 'src'), 'src')) {
    if (!/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(rel)) continue;
    if (rel.startsWith('src/main/platform/')) continue;
    let text;
    try {
      text = readText(rel);
    } catch {
      continue;
    }
    const weakened = /nodeIntegration:\s*true|contextIsolation:\s*false|webSecurity:\s*false|sandbox:\s*false/;
    text.split('\n').forEach((line, index) => {
      if (isCommentLine(line)) return;
      for (const pattern of branchShapes) {
        if (pattern.test(line)) {
          fail('platform', `${rel}:${index + 1}: branches on process.platform outside src/main/platform/ (call getPlatform() instead)`);
          break;
        }
      }
      const weakHit = line.match(weakened);
      if (weakHit) {
        fail('security', `${rel}:${index + 1}: weakened webPreferences (${weakHit[0]}) — renderers stay sandboxed with context isolation`);
      }
    });
  }
}

// ── 7b. Combined release workflow + daily release scan (Electron apps)
// Release workflow publishes first (notes-only create + preset slots),
// then its per-platform packaging jobs attach assets as each platform
// finishes. release-scan.yml is the schedule-only daily backup: it checks
// the latest release, builds only missing assets, attaches + fills slots.
// No queue gates or priority order: platforms build and attach in
// parallel (attach jobs need only their own platform's builds), and
// the daily scan recovers capacity misses; the test suite itself
// never packages or consumes macOS runners.
if (allDeps.electron) {
  const scanRel = '.github/workflows/release-scan.yml';
  if (exists('.github/workflows/packaging-build.yml')) {
    fail('workflows', '.github/workflows/packaging-build.yml: superseded — packaging lives in release.yml jobs with release-scan.yml as the daily backup');
  }
  if (!exists(scanRel)) {
    fail('workflows', scanRel + ': Electron apps must carry the hourly release-scan backup workflow (schedule-only, check latest release, attach missing assets)');
  } else {
    const text = readText(scanRel);
    const code = text.split('\n').filter((line) => !isCommentLine(line));
    if (code.some((line) => /(^|\s)gh\s+release\s+create\b/.test(line))) {
      fail('workflows', scanRel + ': attach-only violated — scan workflow must never create a release');
    }
    if (!code.some((line) => /gh\s+release\s+upload\b/.test(line))) {
      fail('workflows', scanRel + ': must attach built assets to the checked release via gh release upload');
    }
    if (!text.includes('schedule:') || !text.includes('cron:')) {
      fail('workflows', scanRel + ': must run on a daily schedule (check latest release, skip present assets)');
    }
    if (text.includes('workflow_dispatch:')) {
      fail('workflows', scanRel + ': schedule-only backup — manual trigger belongs to release.yml, remove workflow_dispatch');
    }
    if (text.includes('WAIT_REPOS') || /^\s*queue-(windows|linux|macos)-/m.test(text)) {
      fail('workflows', scanRel + ': queue gates/priority order retired — platforms build and attach in parallel and the daily scan recovers capacity misses; remove WAIT_REPOS gate jobs');
    }
    if (text.includes('build-linux, attach-windows') || text.includes('build-macos, attach-linux')) {
      fail('workflows', scanRel + ': attaches must not chain across platforms (attach-as-built: each platform attaches when its own builds finish)');
    }
    for (const pat of ['-macos-arm64', '-macos-x64', '-arm64\\.exe', 'setup\\.exe', '_amd64\\.deb', 'x86_64\\.AppImage']) {
      if (!text.includes(pat)) {
        fail('workflows', scanRel + ': must check the target release for existing assets (pattern ' + pat + ') and skip present legs');
      }
    }
    for (const slot of ['windows-x64', 'windows-arm64', 'linux-x64', 'linux-arm64', 'macos-x64', 'macos-arm64']) {
      const marker = '<!-- slot:' + slot + ' -->';
      if (!text.includes(marker) && !(text.includes('fill_arch') && text.includes(slot))) {
        fail('workflows', scanRel + ': must fill its comment-marked per-arch notes slot (' + marker + ')');
      }
    }
    for (const heading of ['## 🪟 Windows builds', '## 🐧 Linux builds', '## 🍎 macOS builds']) {
      if (!text.includes(heading)) {
        fail('workflows', scanRel + ': must fill its notes slot section (' + heading + ')');
      }
    }
  }
  const relRel = '.github/workflows/release.yml';
  if (exists(relRel)) {
    const relText = readText(relRel);
    if (!/gh\s+release\s+create\b/.test(relText)) {
      fail('workflows', relRel + ': Electron release workflow must create the release (notes-only publish first)');
    }
    for (const marker of ['<!-- slot:windows-x64 -->', '<!-- slot:windows-arm64 -->', '<!-- slot:linux-x64 -->', '<!-- slot:linux-arm64 -->', '<!-- slot:macos-x64 -->', '<!-- slot:macos-arm64 -->']) {
      if (!relText.includes(marker)) {
        fail('workflows', relRel + ': must pre-append the ' + marker + ' packaging slot to the main notes');
      }
    }
    for (const jobName of ['build-windows:', 'build-linux:', 'build-macos:', 'attach-windows:', 'attach-linux:', 'attach-macos:', 'report:']) {
      if (!relText.includes(jobName)) {
        fail('workflows', relRel + ': must carry in-workflow packaging jobs after publish (missing ' + jobName + ')');
      }
    }
    if (relText.includes('WAIT_REPOS') || /^\s*queue-(windows|linux|macos)-/m.test(relText)) {
      fail('workflows', relRel + ': queue gates/priority order retired — platforms build and attach in parallel and the daily scan recovers capacity misses; remove WAIT_REPOS gate jobs');
    }
    if (relText.includes('build-linux, attach-windows') || relText.includes('build-macos, attach-linux')) {
      fail('workflows', relRel + ': attaches must not chain across platforms (attach-as-built: each platform attaches when its own builds finish)');
    }
    for (const banned of ['gh workflow run ci.yml', 'electron-package', 'Download CI packaging artifacts']) {
      if (relText.includes(banned)) {
        fail('workflows', relRel + ': release workflow must not search CI packaging artifacts (its own packaging jobs + release-scan backup own assets; found: ' + banned + ')');
      }
    }
  }

  // 7c. Standalone Capacitor Android validation (when @capacitor/android is configured)
  const hasCapacitorAndroid = Boolean(allDeps['@capacitor/android']);
  if (hasCapacitorAndroid) {
    if (!exists('scripts/build/android.mjs')) {
      fail('android', 'scripts/build/android.mjs: Capacitor Android projects must carry a build orchestrator script');
    }
    const manifestRel = 'android/app/src/main/AndroidManifest.xml';
    if (!exists(manifestRel)) {
      fail('android', manifestRel + ': Capacitor Android manifest is missing');
    } else {
      const mf = readText(manifestRel);
      if (/android:usesCleartextTraffic\s*=\s*"true"/i.test(mf)) {
        fail('security', manifestRel + ': cleartext traffic must stay disabled (android:usesCleartextTraffic="false")');
      }
      if (/android:allowBackup\s*=\s*"true"/i.test(mf)) {
        fail('security', manifestRel + ': backup must stay disabled (android:allowBackup="false")');
      }
    }
    if (exists(scanRel)) {
      const scanText = readText(scanRel);
      if (!scanText.includes('-android\\.apk$')) {
        fail('workflows', scanRel + ': Capacitor Android apps must check for -android\\.apk$ assets');
      }
      for (const req of ['## 🤖 Android builds', 'android-apk', 'build-android:', 'attach-android:']) {
        if (!scanText.includes(req)) {
          fail('workflows', scanRel + ': missing Android backfill wiring (' + req + ')');
        }
      }
    }
    if (exists(relRel)) {
      const relText = readText(relRel);
      for (const req of ['<!-- slot:android-apk -->', '## 🤖 Android builds', 'build-android:', 'attach-android:']) {
        if (!relText.includes(req)) {
          fail('workflows', relRel + ': missing Android release wiring (' + req + ')');
        }
      }
    }
  }
}
// ── 8. Reusable-gate call sanity ──────────────────────────────────────────
if (parseYaml && fs.existsSync(workflowsDir)) {
  let profileNames = null;
  try {
    const profilesPath = path.join(LAB_ROOT, 'profiles.json');
    if (fs.existsSync(profilesPath)) {
      profileNames = new Set(Object.keys(JSON.parse(fs.readFileSync(profilesPath, 'utf8')).profiles ?? {}));
    }
  } catch {
    profileNames = null;
  }
  if (profileNames) {
    for (const file of fs.readdirSync(workflowsDir).sort()) {
      if (!/\.(yml|yaml)$/.test(file)) continue;
      const rel = `.github/workflows/${file}`;
      let doc;
      try {
        doc = parseYaml(readText(rel));
      } catch {
        continue; // parse errors already reported in check 3
      }
      for (const [jobName, job] of Object.entries(doc?.jobs ?? {})) {
        const uses = typeof job?.uses === 'string' ? job.uses : '';
        if (!uses.includes('test-matrix')) continue;
        const profile = job?.with?.profile;
        if (profile !== undefined && !profileNames.has(profile)) {
          fail('workflows', `${rel}: job "${jobName}" calls the gate with unknown profile "${profile}"`);
        }
        if (!job?.with?.repository) {
          fail('workflows', `${rel}: job "${jobName}" calls the gate without a repository`);
        }
      }
    }
  }
}

// ── 9. PowerShell static checks ───────────────────────────────────────────
{
  const psRels = [];
  for (const rel of walk(root)) {
    if (!/\.(ps1|psm1)$/i.test(rel)) continue;
    if (/(^|\/)docs(\/|$)/.test(rel)) continue;
    psRels.push(rel);
  }
  if (psRels.length > 0) {
    // BOM gate (PS 5.1 reads BOM-less files as ANSI and misparses literals).
    for (const rel of psRels) {
      try {
        const bytes = fs.readFileSync(path.join(root, rel));
        const hasBom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
        let hasNonAscii = false;
        for (let i = 0; i < bytes.length; i++) {
          if (bytes[i] > 127) { hasNonAscii = true; break; }
        }
        if (hasNonAscii && !hasBom) {
          fail('powershell', `${rel}: non-ASCII without UTF-8 BOM (PS 5.1 misreads it; save with BOM or keep ASCII)`);
        }
      } catch {
        // unreadable file — other checks will surface real problems
      }
    }

    const helper = path.join(LAB_ROOT, 'scripts', 'ps-check.ps1');
    const runHelper = (mode) => {
      for (const exe of ['pwsh', 'powershell']) {
        const res = spawnSync(
          exe,
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helper, '-Root', root, '-Mode', mode],
          { encoding: 'utf8', timeout: 180_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true }
        );
        if (res.error && res.error.code === 'ENOENT') continue;
        if (res.error) {
          fail('powershell', `ps-check (${mode}) via ${exe} failed: ${res.error.message}`);
          return null;
        }
        const lines = String(res.stdout ?? '').split(/\r?\n/).filter((l) => l.trim());
        try {
          return JSON.parse(lines[lines.length - 1]);
        } catch {
          const detail = (String(res.stderr ?? '').trim().split(/\r?\n/).pop() ?? '').slice(0, 160);
          fail('powershell', `ps-check (${mode}) via ${exe} produced no JSON${detail ? `: ${detail}` : ''}`);
          return null;
        }
      }
      warn('powershell', 'no pwsh/powershell found — AST/import checks skipped');
      return null;
    };

    const ast = runHelper('Ast');
    if (ast) {
      for (const f of ast.Files ?? []) {
        if (f.ParseErrors?.length > 0) {
          fail('powershell', `${f.File}: parse error(s): ${f.ParseErrors[0]}`);
        }
        if (f.Ps7OnlyTokens > 0) {
          fail('powershell', `${f.File}: ${f.Ps7OnlyTokens} PS7-only operator token(s) (&&, ||, ??, ??=) break PS 5.1`);
        }
      }
    }

    const hasModules = psRels.some((r) => /^src\//.test(r) && /\.psm1$/i.test(r));
    if (hasModules) {
      const imp = runHelper('Import');
      if (imp) {
        for (const f of imp.Files ?? []) {
          if (f.Imported === false) {
            fail('powershell', `${f.File}: module import failed: ${String(f.ImportError ?? '').split(/\r?\n/)[0].slice(0, 160)}`);
          }
        }
      }
    }
  }
}

// ── Report ────────────────────────────────────────────────────────────────
const failures = results.filter((r) => r.level === 'fail');
const warnings = results.filter((r) => r.level === 'warn');

if (asJson) {
  console.log(JSON.stringify({ root, ecosystem, lenient, failures, warnings, results }, null, 2));
} else {
  console.log(`global suite — ${root} (ecosystem: ${ecosystem}${lenient ? ', lenient' : ''})`);
  for (const r of results) {
    const tag = r.level === 'fail' ? 'FAIL' : 'warn';
    console.log(`  [${tag}] ${r.area}: ${r.message}`);
  }
  console.log(
    `global suite: ${failures.length} failure(s), ${warnings.length} warning(s) — ` +
      (failures.length === 0 ? 'PASS' : 'FAIL')
  );
}
process.exit(failures.length === 0 ? 0 : 1);
