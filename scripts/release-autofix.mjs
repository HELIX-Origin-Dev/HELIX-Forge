#!/usr/bin/env node
/**
 * Release-failure autofix orchestrator for HELIX Origin repos.
 *
 * Triggered when a release-failure tracking issue is created. Enforces:
 *   1. Bounded safe attempts (`MAX_ATTEMPTS = 3` by default) tracked via
 *      `<!-- release-autofix-attempt:N -->` markers on the issue/PR.
 *   2. Candidate remediation rules (deterministic org-known fixes plus optional
 *      AI-assisted patch generation when an API key is configured) evaluated in
 *      isolation and immediately reverted if anything breaks.
 *   3. Full verification gate before any branch/PR push: global-suite,
 *      typecheck, lint, build (`--no-package`), Android sync, and repo/PS tests.
 *      Any failing check automatically rejects the candidate fix.
 *   4. Detailed, human-readable PR + issue comments using the org emoji /
 *      table / Mermaid / codeblock standard.
 *   5. Never auto-merges (`gh pr merge` is never called); always requests
 *      maintainer review and approval (`og-nimbi`).
 *   6. Post-PR required-check watchdog (`--watch-pr`): if any required PR CI
 *      check fails, automatically rejects & closes the PR, deletes its branch,
 *      and comments the failure details on both the PR and linked issue.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractErrorSnippet, sanitizeLogLine, selectGenuineFailedJobs } from './render-release-failure-issue.mjs';

const LAB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_MAX_ATTEMPTS = 3;
const MAINTAINER_LOGIN = 'og-nimbi';
export const MAX_CHANGED_FILES = 5;
export const MAX_CHANGED_LINES = 120;
export const DEFAULT_COOLDOWN_MINUTES = 15;
export const OPT_OUT_LABEL = 'autofix-disabled';
const PROTECTED_PACKAGE_JSON_KEYS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
  'overrides',
  'scripts',
  'main',
  'bin',
  'exports',
  'imports',
];

const argv = process.argv.slice(2);
const argVal = (name, fallback = undefined) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const hasFlag = (name) => argv.includes(name);

export function normalizeRelPath(relPath) {
  return String(relPath ?? '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
}

export function redactSensitiveText(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) =>
      sanitizeLogLine(line)
        .replace(/[A-Za-z]:\\Users\\[^\s'"`]+/g, '<REDACTED_PATH>')
        .replace(/[A-Za-z]:\\Projects\\[^\s'"`]+/g, '<REDACTED_PATH>')
        .replace(/\/Users\/[^\s'"`]+/g, '<REDACTED_PATH>')
        .replace(/\/home\/runner\/[^\s'"`]+/g, '<REDACTED_PATH>')
    )
    .join('\n');
}

export function validateInputs({
  repo = '',
  tag = '',
  issueNumber = '',
  runId = '',
  scope = 'packaging',
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  dryRun = false,
  hasJobsFile = false,
} = {}) {
  if ((repo || !dryRun) && !/^HELIX-Origin-Dev\/[A-Za-z0-9._-]+$/.test(String(repo))) {
    throw new Error(`Invalid repository '${repo}': must belong to HELIX-Origin-Dev org allowlist.`);
  }
  if (!/^v\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(String(tag))) {
    throw new Error(`Invalid release tag '${tag}': expected SemVer tag vX.Y.Z.`);
  }
  if (!/^[1-9]\d*$/.test(String(issueNumber))) {
    throw new Error(`Invalid issue number '${issueNumber}': expected positive integer.`);
  }
  if (!hasJobsFile && !/^[1-9]\d*$/.test(String(runId))) {
    throw new Error(`Invalid run ID '${runId}': expected positive integer.`);
  }
  if (scope !== 'packaging' && scope !== 'all') {
    throw new Error(`Invalid scope '${scope}': expected 'packaging' or 'all'.`);
  }
  const clamped = clampMaxAttempts(maxAttempts);
  return {
    repo: String(repo),
    tag: String(tag),
    issueNumber: String(issueNumber),
    runId: String(runId),
    scope,
    maxAttempts: clamped,
  };
}

export function isProtectedPath(relPath) {
  const norm = normalizeRelPath(relPath);
  if (!norm) return true;
  if (norm.startsWith('.github/workflows/')) return true;
  if (norm === '.github/CODEOWNERS' || norm === '.github/dependabot.yml') return true;
  if (/(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/i.test(norm)) return true;
  if (/(?:^|\/)\.env(?:\..*)?$/i.test(norm)) return true;
  if (/\.(?:pfx|p12|key|pem|crt|cer|jks|keystore)$/i.test(norm)) return true;
  if (/(?:^|\/)(?:entitlements[^/]*\.plist|network_security_config\.xml|AndroidManifest\.xml)$/i.test(norm)) {
    return true;
  }
  if (
    /^src\/main\/preload/i.test(norm) ||
    /^src\/preload\//i.test(norm) ||
    /^src\/installer\/preload/i.test(norm) ||
    /^src\/main\/platform\//i.test(norm)
  ) {
    return true;
  }
  if (/(?:^|\/)(?:HANDOFF\.md|AGENTS\.md|CLAUDE\.md|CHANGELOG\.md|LICENSE(?:\.[^/]+)?)$/i.test(norm)) {
    return true;
  }
  return false;
}

export function clampMaxAttempts(raw) {
  const n = Number.parseInt(String(raw ?? DEFAULT_MAX_ATTEMPTS), 10);
  if (!Number.isFinite(n)) return DEFAULT_MAX_ATTEMPTS;
  return Math.max(1, Math.min(5, n));
}

export function sanitizeBranchSlug(tag) {
  return String(tag || 'unknown')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'unknown';
}

function extractCommentBody(entry) {
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object') return String(entry.body ?? '');
  return '';
}

export function countAttemptsFromComments(comments) {
  let maxAttempt = 0;
  for (const item of comments ?? []) {
    const body = extractCommentBody(item);
    for (const m of body.matchAll(/<!--\s*release-autofix-attempt:(\d+)\s*-->/g)) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxAttempt) maxAttempt = n;
    }
  }
  return maxAttempt;
}

export function evaluatePreFlightGates({
  labels = [],
  comments = [],
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  cooldownMinutes = DEFAULT_COOLDOWN_MINUTES,
  nowMs = Date.now(),
  envDisabled = false,
  hasOpenAutofixPr = false,
  openPrUrl = '',
} = {}) {
  const normalizedLabels = (labels ?? []).map((l) => String(l).trim().toLowerCase());
  if (envDisabled || normalizedLabels.includes(OPT_OUT_LABEL)) {
    return {
      allowed: false,
      kind: 'no-fix',
      emitMarker: false,
      attempt: countAttemptsFromComments(comments),
      reason: 'Autofix disabled via kill-switch (`autofix-disabled` label or `HELIX_AUTOFIX_DISABLED`).',
    };
  }

  const clampedMax = clampMaxAttempts(maxAttempts);
  const priorAttempts = countAttemptsFromComments(comments);
  const nextAttempt = priorAttempts + 1;
  if (nextAttempt > clampedMax) {
    return {
      allowed: false,
      kind: 'budget-exhausted',
      emitMarker: true,
      attempt: priorAttempts,
      priorAttempts,
      reason: `Reached the safe limit of ${clampedMax} automated fix attempt(s). Stopping further automated PR attempts to avoid churn — manual maintainer investigation is required.`,
    };
  }

  if (hasOpenAutofixPr) {
    return {
      allowed: false,
      kind: 'no-fix',
      emitMarker: false,
      attempt: priorAttempts,
      priorAttempts,
      reason: `An open autofix PR already exists for this tag (${openPrUrl || 'open PR'}) — skipping duplicate PR creation.`,
    };
  }

  if (cooldownMinutes > 0) {
    let latestAttemptMs = null;
    for (const item of comments ?? []) {
      const body = extractCommentBody(item);
      if (!/<!--\s*release-autofix-attempt:\d+\s*-->/.test(body)) continue;
      if (item && typeof item === 'object' && item.created_at) {
        const ts = Date.parse(String(item.created_at));
        if (Number.isFinite(ts) && (latestAttemptMs === null || ts > latestAttemptMs)) {
          latestAttemptMs = ts;
        }
      }
    }
    const windowMs = cooldownMinutes * 60_000;
    if (latestAttemptMs !== null && nowMs - latestAttemptMs < windowMs) {
      return {
        allowed: false,
        kind: 'no-fix',
        emitMarker: false,
        attempt: priorAttempts,
        priorAttempts,
        reason: `Cooldown active (${cooldownMinutes}m between autofix attempts) — waiting before next attempt.`,
      };
    }
  }

  return { allowed: true, attempt: nextAttempt, priorAttempts };
}

function runCmd(cmd, args, cwd, extraEnv = {}) {
  const start = Date.now();
  const res = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    timeout: 300_000,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, ...extraEnv },
  });
  return {
    status: res.status ?? 1,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    ms: Date.now() - start,
    error: res.error,
  };
}

function git(repoDir, args) {
  return runCmd('git', ['-C', repoDir, ...args], repoDir);
}

export function extractFailingLintFiles(combinedLogs, repoDir) {
  const text = String(combinedLogs ?? '');
  const found = new Set();
  const repoRoot = fs.existsSync(repoDir) ? fs.realpathSync(repoDir) : path.resolve(repoDir);
  const re = /(?:^|[\s'"`(])((?:[A-Za-z]:[\\/]|\/|\.\.?[\\/])?[^\s:'"`()<>|*?]+\.(?:mjs|cjs|js|tsx|ts))(?::\d+(?::\d+)?)?(?=$|[\s'"`),])/gm;
  let m;
  while ((m = re.exec(text)) !== null) {
    const rawCandidate = m[1];
    if (!rawCandidate || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(rawCandidate)) continue;
    const abs = path.resolve(repoRoot, rawCandidate);
    const relNative = path.relative(repoRoot, abs);
    if (!relNative || relNative.startsWith('..') || path.isAbsolute(relNative)) continue;
    if (!fs.existsSync(abs)) continue;
    let realAbs;
    try {
      realAbs = fs.realpathSync(abs);
      if (!fs.statSync(realAbs).isFile()) continue;
    } catch {
      continue;
    }
    const realRel = path.relative(repoRoot, realAbs);
    if (!realRel || realRel.startsWith('..') || path.isAbsolute(realRel)) continue;
    const rel = normalizeRelPath(realRel);
    if (isProtectedPath(rel)) continue;
    const tracked = git(repoRoot, ['ls-files', '--error-unmatch', '--', rel]);
    if (tracked.status !== 0) continue;
    found.add(rel);
  }
  return [...found];
}

/**
 * Apply deterministic org-known fixes based strictly on failed job error
 * snippets and repository state. Returns `{ applied, summary, files }` where
 * `files` contains only exact modified repo-relative paths.
 */
export function applyDeterministicFixes(repoDir, combinedLogs) {
  const changes = [];
  const touchedFiles = [];
  const logText = String(combinedLogs ?? '');

  // 1. VERSION <-> package.json mismatch (strictly evidence-gated)
  const verPath = path.join(repoDir, 'VERSION');
  const pkgPath = path.join(repoDir, 'package.json');
  if (
    /\bVERSION\b.*(?:mismatch|does not match|disagree|!=)|package\.json.*(?:mismatch|does not match|disagree).*\bVERSION\b/i.test(
      logText
    ) &&
    fs.existsSync(verPath) &&
    fs.existsSync(pkgPath)
  ) {
    const versionTxt = fs.readFileSync(verPath, 'utf8').trim().replace(/^v/, '');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (
      pkg.version &&
      /^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(String(pkg.version)) &&
      versionTxt &&
      versionTxt !== String(pkg.version) &&
      !isProtectedPath('VERSION')
    ) {
      fs.writeFileSync(verPath, `${pkg.version}\n`, 'utf8');
      changes.push(`Synchronized \`VERSION\` (${versionTxt} → ${pkg.version}) to match \`package.json\`.`);
      touchedFiles.push('VERSION');
    }
  }

  // 2. Android gradlew executable bit on POSIX/git index (evidence-gated)
  const gradlew = path.join(repoDir, 'android', 'gradlew');
  if (
    fs.existsSync(gradlew) &&
    /gradlew.*(?:Permission denied|cannot execute|not executable|EACCES)/i.test(logText)
  ) {
    const modeRes = git(repoDir, ['ls-files', '-s', 'android/gradlew']);
    if (modeRes.status === 0 && modeRes.stdout.trim().startsWith('100644 ')) {
      const chmodRes = git(repoDir, ['update-index', '--chmod=+x', 'android/gradlew']);
      if (chmodRes.status === 0) {
        changes.push('Marked `android/gradlew` executable (`+x`) in the Git index.');
        touchedFiles.push('android/gradlew');
      }
    }
  }

  // 3. Portal theme.js <-> build-pages.mjs ASSET_VERSION sync (evidence-gated)
  const buildPagesPath = path.join(repoDir, 'portal', 'scripts', 'build-pages.mjs');
  const themeJsPath = path.join(repoDir, 'portal', 'assets', 'js', 'theme.js');
  if (
    /ASSET_VERSION|theme\.js.*(?:cache|version|mismatch)|portal.*asset.*version/i.test(logText) &&
    fs.existsSync(buildPagesPath) &&
    fs.existsSync(themeJsPath)
  ) {
    const bpText = fs.readFileSync(buildPagesPath, 'utf8');
    const thText = fs.readFileSync(themeJsPath, 'utf8');
    const bpMatch = bpText.match(/const\s+ASSET_VERSION\s*=\s*['"]([^'"]+)['"]/);
    if (bpMatch && /^\d{8}[a-z]?$/.test(bpMatch[1])) {
      const targetVer = bpMatch[1];
      const updatedTheme = thText.replace(/\?v=\d{8}[a-z]?/g, `?v=${targetVer}`);
      if (updatedTheme !== thText) {
        fs.writeFileSync(themeJsPath, updatedTheme, 'utf8');
        changes.push(`Aligned \`portal/assets/js/theme.js\` cache-busting query to \`ASSET_VERSION=${targetVer}\`.`);
        touchedFiles.push('portal/assets/js/theme.js');
      }
    }
  }

  // 4. package.json CRLF normalization if explicitly flagged in logs
  if (
    fs.existsSync(pkgPath) &&
    /package\.json.*(?:CRLF|line ending)|CRLF.*package\.json/i.test(logText)
  ) {
    const rawPkg = fs.readFileSync(pkgPath, 'utf8');
    if (rawPkg.includes('\r\n')) {
      const normalized = rawPkg.replace(/\r\n/g, '\n');
      if (JSON.stringify(JSON.parse(rawPkg)) === JSON.stringify(JSON.parse(normalized))) {
        fs.writeFileSync(pkgPath, normalized, 'utf8');
        changes.push('Normalized `package.json` line endings from CRLF to LF.');
        touchedFiles.push('package.json');
      }
    }
  }

  // 5. Strictly scoped ESLint auto-fix only on failing non-protected files from logs
  const eslintBin = path.join(repoDir, 'node_modules', 'eslint', 'bin', 'eslint.js');
  if (/eslint|check:lint|lint\.mjs/i.test(logText) && fs.existsSync(eslintBin)) {
    const targets = extractFailingLintFiles(logText, repoDir);
    if (targets.length >= 1 && targets.length <= MAX_CHANGED_FILES) {
      const eslintRes = runCmd(process.execPath, [eslintBin, '--fix', ...targets], repoDir);
      if (eslintRes.status !== 0) {
        git(repoDir, ['checkout', '--', ...targets]);
      } else {
        const changedRes = git(repoDir, ['diff', '--name-only', '--', ...targets]);
        const changedTargets = changedRes.stdout
          .split(/\r?\n/)
          .map((f) => normalizeRelPath(f.trim()))
          .filter(Boolean);
        if (changedTargets.length > 0) {
          changes.push(`Applied scoped ESLint \`--fix\` to ${changedTargets.map((f) => `\`${f}\``).join(', ')}.`);
          touchedFiles.push(...changedTargets);
        }
      }
    }
  }

  const dedupedFiles = [...new Set(touchedFiles.map(normalizeRelPath).filter(Boolean))];
  const porcelainLines = git(repoDir, ['status', '--porcelain'])
    .stdout.split(/\r?\n/)
    .filter((l) => l.length >= 3);
  return {
    applied: dedupedFiles.length > 0 && porcelainLines.length > 0,
    summary: changes.length > 0 ? changes.map((c) => `- ${c}`).join('\n') : '',
    files: dedupedFiles,
  };
}

export function checkDiffSafetyContent(diffText) {
  const violations = [];
  const testFileRe = /(?:^|\/)(?:tests?|__tests__)\/|(?:\.(?:test|spec)\.[A-Za-z0-9]+)$/i;
  let currentFile = '';
  const addedByFile = new Map();

  const globalBad = [
    { re: /\beslint-disable(?:-next-line|-line)?\b/, label: 'ESLint suppression comment (`eslint-disable`)' },
    { re: /@ts-ignore\b|@ts-expect-error\b|@ts-nocheck\b/, label: 'TypeScript check suppression (`@ts-*`)' },
    { re: /nodeIntegration\s*:\s*true\b/, label: 'Electron `nodeIntegration` weakening' },
    { re: /contextIsolation\s*:\s*false\b/, label: 'Electron `contextIsolation` weakening' },
    { re: /sandbox\s*:\s*false\b/, label: 'Electron `sandbox` weakening' },
    { re: /webSecurity\s*:\s*false\b/, label: 'Electron `webSecurity` weakening' },
    { re: /shell\s*:\s*true\b/, label: 'Unsafe child_process shell-spawn option' },
    { re: /\beval\s*\(|\bnew\s+Function\s*\(|\bvm\.runIn/, label: 'Dynamic code execution (`eval` / `new Function` / `vm.runIn`)' },
    { re: /\bchild_process\b.*\bexec(?:Sync)?\s*\(|\bexecSync\s*\(|\bInvoke-Expression\b|\biex\s+/i, label: 'Shell command execution (`exec` / `execSync` / `Invoke-Expression`)' },
    { re: /__proto__|constructor\.prototype|Object\.setPrototypeOf\s*\(/, label: 'Prototype manipulation / pollution risk' },
    { re: /dangerouslySetInnerHTML|\binnerHTML\s*=|\bouterHTML\s*=|\bdocument\.write\s*\(/, label: 'DOM/XSS injection sink (`innerHTML` / `dangerouslySetInnerHTML` / `document.write`)' },
    { re: /NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0|rejectUnauthorized\s*:\s*false\b/, label: 'TLS certificate verification disabled' },
    { re: /allowRunningInsecureContent\s*:\s*true\b|experimentalFeatures\s*:\s*true\b/, label: 'Unsafe Electron webPreferences flag' },
    { re: /Access-Control-Allow-Origin['":\s]+\*/i, label: 'Wildcard CORS header (`*`)' },
    { re: /cleartextTrafficPermitted\s*=\s*["']true["']|usesCleartextTraffic\s*=\s*["']true["']|NSAllowsArbitraryLoads\s*:\s*true/i, label: 'Cleartext HTTP traffic enabled' },
    { re: /\bBuffer\.allocUnsafe(?:Slow)?\s*\(/, label: 'Uninitialized memory allocation (`Buffer.allocUnsafe`)' },
    { re: /setMaxListeners\s*\(\s*0\s*\)|defaultMaxListeners\s*=\s*0/, label: 'Disabled EventEmitter max-listener leak guard (`setMaxListeners(0)`)' },
    { re: /(?:globalThis|window)\.[A-Za-z0-9_$]+\s*=/, label: 'Global window/globalThis state mutation (potential leak/pollution)' },
    { re: /\bAKIA[0-9A-Z]{16}\b/, label: 'Potential AWS access key in diff' },
    { re: /\b(?:gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,})\b|-----BEGIN [A-Z ]*PRIVATE KEY-----/, label: 'Potential secret/private key in diff' },
    { re: /(?:[A-Za-z]:\\(?:Users|Projects)\\|\/(?:Users|home\/runner)\/)/i, label: 'Machine-specific local path in diff' },
  ];

  const testBad = [
    { re: /\.skip\s*\(|\.only\s*\(|\bxit\s*\(|\bxdescribe\s*\(|\btest\.skip\b|\bdescribe\.skip\b|\{\s*skip\s*:\s*true\s*\}/, label: 'Disabled/skipped test assertion' },
    { re: /\|\|\s*true\b|process\.exit\s*\(\s*0\s*\)/, label: 'Test failure suppression (`|| true` / `process.exit(0)`)' },
  ];

  for (const line of String(diffText ?? '').split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      const m = line.match(/^diff --git a\/.+ b\/(.+)$/);
      if (m) currentFile = normalizeRelPath(m[1]);
      continue;
    }
    if (line.startsWith('+++ ')) {
      const rhs = line.slice(4).trim();
      if (rhs.startsWith('b/')) currentFile = normalizeRelPath(rhs.slice(2));
      continue;
    }
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    const added = line.slice(1);
    const fileKey = currentFile || '(diff)';
    if (!addedByFile.has(fileKey)) addedByFile.set(fileKey, []);
    addedByFile.get(fileKey).push(added);

    for (const rule of globalBad) {
      if (rule.re.test(added)) violations.push(`${rule.label}${currentFile ? ` in \`${currentFile}\`` : ''}`);
    }
    if (currentFile && testFileRe.test(currentFile)) {
      for (const rule of testBad) {
        if (rule.re.test(added)) violations.push(`${rule.label} in \`${currentFile}\``);
      }
    }
  }

  for (const [fileKey, addedLines] of addedByFile.entries()) {
    const joined = addedLines.join('\n');
    const suffix = fileKey === '(diff)' ? '' : ` in \`${fileKey}\``;
    if (/\bsetInterval\s*\(/.test(joined) && !/(?:\bclearInterval\b|\.unref\s*\()/.test(joined)) {
      violations.push(`Potential timer memory leak (\`setInterval\` added without \`clearInterval\`/\`unref\`)${suffix}`);
    }
    if (
      /(?:\baddEventListener|\bipcMain\.on|\bipcRenderer\.on)\s*\(/.test(joined) &&
      !/(?:\bremoveEventListener|\bremoveListener|\bremoveHandler|\boff\s*\(|\bsignal\b)/.test(joined)
    ) {
      violations.push(`Potential listener memory leak (event/IPC listener added without teardown)${suffix}`);
    }
    if (/\bURL\.createObjectURL\s*\(/.test(joined) && !/\bURL\.revokeObjectURL\s*\(/.test(joined)) {
      violations.push(`Potential Blob/ObjectURL memory leak (\`createObjectURL\` without \`revokeObjectURL\`)${suffix}`);
    }
  }

  return [...new Set(violations)];
}

export function validatePackageJsonImmutability(repoDir) {
  const pkgPath = path.join(repoDir, 'package.json');
  const headRes = git(repoDir, ['show', 'HEAD:package.json']);
  if (headRes.status !== 0 || !fs.existsSync(pkgPath)) {
    return ['Unable to verify `package.json` immutability against HEAD.'];
  }
  let headPkg;
  let curPkg;
  try {
    headPkg = JSON.parse(headRes.stdout);
    curPkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  } catch {
    return ['`package.json` or `HEAD:package.json` contains invalid JSON.'];
  }
  const issues = [];
  for (const key of PROTECTED_PACKAGE_JSON_KEYS) {
    if (JSON.stringify(headPkg?.[key] ?? null) !== JSON.stringify(curPkg?.[key] ?? null)) {
      issues.push(`Protected \`package.json\` field \`${key}\` cannot be modified by autofix.`);
    }
  }
  return issues;
}

export function validateDiffGuard(
  repoDir,
  { expectedFiles = null, maxFiles = MAX_CHANGED_FILES, maxLines = MAX_CHANGED_LINES } = {}
) {
  const reasons = [];
  const statusRes = git(repoDir, ['status', '--porcelain', '-uall']);
  if (statusRes.status !== 0) {
    return {
      ok: false,
      reasons: [`Failed to inspect git status: ${statusRes.stderr || 'git status error'}`],
      files: [],
      totalLines: 0,
      maxFiles,
      maxLines,
    };
  }

  const lines = statusRes.stdout.split(/\r?\n/).filter((l) => l.length >= 3);
  const changedFiles = [];
  const allowedSet = Array.isArray(expectedFiles) ? new Set(expectedFiles.map(normalizeRelPath)) : null;

  for (const line of lines) {
    const x = line[0];
    const y = line[1];
    let rawPath = line.slice(3).trim();
    if (rawPath.startsWith('"') && rawPath.endsWith('"')) {
      rawPath = rawPath.slice(1, -1);
    }
    if (rawPath.includes(' -> ')) {
      rawPath = rawPath.split(' -> ').pop().trim();
    }
    const rel = normalizeRelPath(rawPath);

    if (x === '?' || y === '?') {
      reasons.push(`Untracked file not allowed in autofix PR: \`${rel}\``);
    } else if (x === 'D' || y === 'D') {
      reasons.push(`File deletion not allowed in autofix PR: \`${rel}\``);
    } else if (x === 'R' || y === 'R' || x === 'C' || y === 'C' || x === 'U' || y === 'U') {
      reasons.push(`Unsupported git status (${x}${y}) for \`${rel}\``);
    }

    if (isProtectedPath(rel)) {
      reasons.push(`Protected path cannot be modified by autofix: \`${rel}\``);
    }
    if (allowedSet && !allowedSet.has(rel)) {
      reasons.push(`Unexpected modification outside matched fix target(s): \`${rel}\``);
    }
    changedFiles.push(rel);
  }

  const uniqueFiles = [...new Set(changedFiles)];
  if (uniqueFiles.length === 0) {
    reasons.push('No modified files detected.');
  } else if (uniqueFiles.length > maxFiles) {
    reasons.push(`Blast-radius file cap exceeded (${uniqueFiles.length} > ${maxFiles}).`);
  }

  let totalLines = 0;
  for (const diffArgs of [['diff', '--numstat'], ['diff', '--cached', '--numstat']]) {
    const ns = git(repoDir, diffArgs);
    if (ns.status !== 0) {
      reasons.push(`Failed to inspect git diff --numstat (${ns.stderr || 'error'}).`);
      continue;
    }
    for (const row of ns.stdout.split(/\r?\n/).filter(Boolean)) {
      const parts = row.split('\t');
      if (parts.length < 3) continue;
      const [add, del, file] = parts;
      if (add === '-' || del === '-') {
        reasons.push(`Binary modification not allowed in autofix PR: \`${normalizeRelPath(file)}\``);
        continue;
      }
      totalLines += (Number.parseInt(add, 10) || 0) + (Number.parseInt(del, 10) || 0);
    }
  }
  if (totalLines > maxLines) {
    reasons.push(`Blast-radius diff line cap exceeded (${totalLines} > ${maxLines}).`);
  }

  if (uniqueFiles.includes('package.json')) {
    for (const issue of validatePackageJsonImmutability(repoDir)) {
      reasons.push(issue);
    }
  }

  const combinedDiff = [git(repoDir, ['diff']).stdout, git(repoDir, ['diff', '--cached']).stdout]
    .filter(Boolean)
    .join('\n');
  for (const v of checkDiffSafetyContent(combinedDiff)) {
    reasons.push(v);
  }

  return {
    ok: reasons.length === 0,
    reasons: [...new Set(reasons)],
    files: uniqueFiles,
    totalLines,
    maxFiles,
    maxLines,
  };
}

/**
 * Run all required verification checks for `repoDir`.
 * Returns `{ passed, checks, outputText }` — every check must exit 0.
 */
export function runRequiredChecks(repoDir, { labRoot = LAB_ROOT, customChecks = null } = {}) {
  const checks = [];
  const logChunks = [];

  const pushCheckResult = (name, r, { noteOverride } = {}) => {
    const ok = r.status === 0;
    const errLine = r.error ? `Spawn error: ${r.error.message}\n` : '';
    checks.push({ name, ok, ms: r.ms, note: noteOverride ?? (ok ? 'passed' : `exit ${r.status}`) });
    logChunks.push(`=== ${name} (${ok ? 'PASS' : 'FAIL'}, ${r.ms} ms) ===\n${errLine}${r.stdout}\n${r.stderr}`);
    return ok;
  };

  if (Array.isArray(customChecks) && customChecks.length > 0) {
    for (const c of customChecks) {
      const res = runCmd(c.cmd, c.args ?? [], repoDir);
      if (!pushCheckResult(c.name, res)) {
        return { passed: false, checks, outputText: logChunks.join('\n').trim() };
      }
    }
    return { passed: true, checks, outputText: logChunks.join('\n').trim() };
  }

  const pkgPath = path.join(repoDir, 'package.json');
  const pkg = fs.existsSync(pkgPath) ? JSON.parse(fs.readFileSync(pkgPath, 'utf8')) : null;
  const allDeps = pkg ? { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) } : {};

  // 1. Lab repo audit (fail closed if missing)
  const auditScript = path.join(labRoot, 'tests', 'shared', 'core', 'audit.mjs');
  if (!fs.existsSync(auditScript)) {
    checks.push({ name: 'Repo audit', ok: false, ms: 0, note: 'missing audit.mjs' });
    logChunks.push(`=== Repo audit (FAIL, 0 ms) ===\nMissing required audit script at ${auditScript}`);
    return { passed: false, checks, outputText: logChunks.join('\n').trim() };
  }
  {
    const eco = pkg ? 'node' : fs.readdirSync(repoDir).some((f) => f.endsWith('.ps1')) ? 'powershell' : 'none';
    const r = runCmd(process.execPath, [auditScript, '--root', repoDir, '--ecosystem', eco], repoDir);
    if (!pushCheckResult('Repo audit', r)) {
      return { passed: false, checks, outputText: logChunks.join('\n').trim() };
    }
  }

  // 2. Standards validator (when present, e.g. helix-standards)
  if (fs.existsSync(path.join(repoDir, 'scripts', 'validate.mjs'))) {
    const r = runCmd(process.execPath, [path.join(repoDir, 'scripts', 'validate.mjs')], repoDir);
    if (!pushCheckResult('Standards validator', r)) {
      return { passed: false, checks, outputText: logChunks.join('\n').trim() };
    }
  }

  // 3. Typecheck
  if (fs.existsSync(path.join(repoDir, 'scripts', 'check', 'typecheck.mjs'))) {
    const r = runCmd(process.execPath, [path.join(repoDir, 'scripts', 'check', 'typecheck.mjs')], repoDir);
    if (!pushCheckResult('Typecheck', r)) {
      return { passed: false, checks, outputText: logChunks.join('\n').trim() };
    }
  }

  // 4. Lint
  if (fs.existsSync(path.join(repoDir, 'scripts', 'check', 'lint.mjs'))) {
    const r = runCmd(process.execPath, [path.join(repoDir, 'scripts', 'check', 'lint.mjs')], repoDir);
    if (!pushCheckResult('Lint', r)) {
      return { passed: false, checks, outputText: logChunks.join('\n').trim() };
    }
  }

  // 5. Build (--no-package)
  if (fs.existsSync(path.join(repoDir, 'scripts', 'build', 'all.mjs'))) {
    const r = runCmd(process.execPath, [path.join(repoDir, 'scripts', 'build', 'all.mjs'), '--no-package'], repoDir);
    if (!pushCheckResult('Build (--no-package)', r)) {
      return { passed: false, checks, outputText: logChunks.join('\n').trim() };
    }
  }

  // 6. Capacitor Android sync check (when configured)
  if (allDeps['@capacitor/android'] && fs.existsSync(path.join(repoDir, 'scripts', 'build', 'android.mjs'))) {
    const r = runCmd(process.execPath, [path.join(repoDir, 'scripts', 'build', 'android.mjs'), '--sync-only'], repoDir);
    if (!pushCheckResult('Android sync', r)) {
      return { passed: false, checks, outputText: logChunks.join('\n').trim() };
    }
  }

  // 7. Node test suite (lab/node repos)
  if (pkg?.scripts?.test && !String(pkg.scripts.test).includes('no test specified')) {
    const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const r = runCmd(npmBin, ['test'], repoDir);
    if (!pushCheckResult('Unit tests (npm test)', r)) {
      return { passed: false, checks, outputText: logChunks.join('\n').trim() };
    }
  }

  // 8. PowerShell suite
  if (fs.existsSync(path.join(repoDir, 'tests', 'Run-Tests.ps1'))) {
    const r = runCmd(
      'pwsh',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(repoDir, 'tests', 'Run-Tests.ps1')],
      repoDir
    );
    if (!pushCheckResult('PowerShell test suite', r)) {
      return { passed: false, checks, outputText: logChunks.join('\n').trim() };
    }
  }

  // 9. Portal build check
  if (fs.existsSync(path.join(repoDir, 'portal', 'scripts', 'build-pages.mjs'))) {
    const tmpSite = path.join(repoDir, '.autofix-portal-check');
    try {
      const r = runCmd(process.execPath, [path.join(repoDir, 'portal', 'scripts', 'build-pages.mjs'), tmpSite], repoDir);
      if (!pushCheckResult('Portal build', r)) {
        return { passed: false, checks, outputText: logChunks.join('\n').trim() };
      }
    } finally {
      fs.rmSync(tmpSite, { recursive: true, force: true });
    }
  }

  // 10. Lab benchmark / stress verification (fail closed if --list breaks)
  const benchScript = path.join(labRoot, 'tests', 'shared', 'modules', 'bench.mjs');
  if (fs.existsSync(benchScript)) {
    const listRes = runCmd(process.execPath, [benchScript, '--root', repoDir, '--list'], repoDir);
    if (listRes.status !== 0) {
      pushCheckResult('Lab bench suite (--list)', listRes, { noteOverride: `bench --list exit ${listRes.status}` });
      return { passed: false, checks, outputText: logChunks.join('\n').trim() };
    }
    let benchIds = [];
    try {
      benchIds = (JSON.parse(listRes.stdout).benchmarks ?? [])
        .map((b) => b.id)
        .filter((id) => id !== 'typecheck' && id !== 'lint');
    } catch (err) {
      checks.push({ name: 'Lab bench suite (--list)', ok: false, ms: listRes.ms, note: 'invalid JSON from bench --list' });
      logChunks.push(`=== Lab bench --list (FAIL, ${listRes.ms} ms) ===\nInvalid JSON: ${err.message}\n${listRes.stdout}\n${listRes.stderr}`);
      return { passed: false, checks, outputText: logChunks.join('\n').trim() };
    }
    if (benchIds.length > 0) {
      const r = runCmd(
        process.execPath,
        [benchScript, '--root', repoDir, '--only', benchIds.join(',')],
        repoDir
      );
      if (!pushCheckResult('Lab bench suite', r)) {
        return { passed: false, checks, outputText: logChunks.join('\n').trim() };
      }
    }
  }

  if (checks.length === 0) {
    checks.push({
      name: 'Verification gate',
      ok: false,
      ms: 0,
      note: 'No verification checks executed — refusing unverified autofix',
    });
    logChunks.push('=== Verification gate (FAIL, 0 ms) ===\nNo verification checks executed — refusing unverified autofix.');
    return { passed: false, checks, outputText: logChunks.join('\n').trim() };
  }

  return { passed: true, checks, outputText: logChunks.join('\n').trim() };
}

export function evaluatePrChecks(checkRuns) {
  if (!Array.isArray(checkRuns) || checkRuns.length === 0) {
    return { state: 'none', failedChecks: [], summary: 'No required CI checks registered' };
  }
  const failStates = new Set(['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE']);
  const pendingStates = new Set(['PENDING', 'IN_PROGRESS', 'QUEUED']);
  const passStates = new Set(['SUCCESS', 'SKIPPED', 'NEUTRAL']);

  const failedChecks = [];
  let hasPending = false;
  let passCount = 0;

  for (const run of checkRuns) {
    const name = String(run?.name ?? 'unknown');
    const bucket = String(run?.bucket ?? '').toLowerCase();
    const state = String(run?.state ?? run?.conclusion ?? '').toUpperCase();

    if (bucket === 'fail' || bucket === 'cancel' || failStates.has(state)) {
      failedChecks.push(name);
    } else if (bucket === 'pending' || pendingStates.has(state)) {
      hasPending = true;
    } else if (bucket === 'pass' || state === 'SUCCESS') {
      passCount++;
    } else if (bucket === 'skipping' || passStates.has(state)) {
      // skipped/neutral is allowed alongside at least one real pass
    } else {
      failedChecks.push(`${name} (${bucket || state || 'unknown'})`);
    }
  }

  if (failedChecks.length > 0) {
    return {
      state: 'failed',
      failedChecks,
      summary: `Failed CI check(s): ${failedChecks.join(', ')}`,
    };
  }
  if (hasPending) {
    return { state: 'pending', failedChecks: [], summary: 'CI checks still pending' };
  }
  if (passCount >= 1) {
    return { state: 'passed', failedChecks: [], summary: `${passCount} CI check(s) passed` };
  }
  return {
    state: 'failed',
    failedChecks: checkRuns.map((c) => String(c?.name ?? 'unknown')),
    summary: 'No passing CI checks observed (fail-closed)',
  };
}

export function formatGuardSummary(guard) {
  const fileCount = guard?.files?.length ?? 0;
  const maxFiles = guard?.maxFiles ?? MAX_CHANGED_FILES;
  const lineCount = guard?.totalLines ?? 0;
  const maxLines = guard?.maxLines ?? MAX_CHANGED_LINES;
  return [
    '| Guard | Status | Detail |',
    '|---|---|---|',
    `| Blast radius (files) | ✅ Within cap | \`${fileCount} / ${maxFiles}\` file(s) changed |`,
    `| Blast radius (lines) | ✅ Within cap | \`${lineCount} / ${maxLines}\` line(s) changed |`,
    '| Protected paths & `package.json` | ✅ Untouched | Workflows, lockfiles, secrets, certs, preload, platform layers, and dependency/script keys excluded |',
    '| Security & memory-leak scan | ✅ Clean | No `eval`/XSS/TLS/secret threats, unpaired timers/listeners/ObjectURLs, suppressions, or skipped tests |',
    '| Staging & branch policy | ✅ Enforced | Exact allowlisted files staged (`git add -- <files>`); per-attempt branch; no force-push |',
    '| Draft, CI & auto-merge | ✅ Protected | Opened as Draft; promoted only after all CI checks pass; auto-merge permanently disabled |',
  ].join('\n');
}

export function renderAutofixPrBody({
  templateText,
  tag,
  issueNumber,
  runUrl,
  attempt,
  maxAttempts,
  branch,
  verificationStatus,
  fixSummary,
  diffSummary,
  guardSummary,
  guard,
  checks,
  checkOutput,
}) {
  const checkRows = checks
    .map((c) => `| ${c.name} | ${c.ok ? '✅ Passed' : '❌ Failed'} | ${c.ms} ms (${c.note}) |`)
    .join('\n');
  const trimmedDiff = redactSensitiveText(String(diffSummary || '(no diff)')).slice(0, 6000);
  const trimmedOut = redactSensitiveText(String(checkOutput || '(no output)')).slice(-5000);
  const renderedGuard = guardSummary || formatGuardSummary(guard);

  return templateText
    .replaceAll('{{TAG}}', tag)
    .replaceAll('{{ISSUE_NUMBER}}', String(issueNumber))
    .replaceAll('{{RUN_URL}}', runUrl)
    .replaceAll('{{ATTEMPT}}', String(attempt))
    .replaceAll('{{MAX_ATTEMPTS}}', String(maxAttempts))
    .replaceAll('{{BRANCH}}', branch)
    .replaceAll('{{VERIFICATION_STATUS}}', verificationStatus)
    .replaceAll('{{GUARD_SUMMARY}}', renderedGuard)
    .replaceAll('{{FIX_SUMMARY}}', redactSensitiveText(fixSummary))
    .replaceAll('{{DIFF_SUMMARY}}', trimmedDiff)
    .replaceAll('{{CHECK_ROWS}}', checkRows)
    .replaceAll('{{CHECK_OUTPUT}}', trimmedOut);
}

export function renderIssueStatusComment({
  kind, // 'pr-opened' | 'rejected' | 'budget-exhausted' | 'no-fix'
  tag,
  issueNumber,
  attempt,
  maxAttempts,
  branch,
  prUrl,
  reason,
  checks = [],
  outputText = '',
  includeMarker = true,
}) {
  const marker = includeMarker ? `<!-- release-autofix-attempt:${attempt} -->` : null;
  const heading =
    kind === 'pr-opened'
      ? `## 🛠️ Automated fix PR opened (Attempt ${attempt}/${maxAttempts})`
      : kind === 'budget-exhausted'
        ? `## 🛑 Automated fix attempt limit reached (${maxAttempts}/${maxAttempts})`
        : kind === 'rejected'
          ? `## 🚫 Automated fix attempt ${attempt}/${maxAttempts} automatically rejected`
          : `## ℹ️ Automated fix skipped (Attempt ${attempt}/${maxAttempts})`;

  const checkTable =
    checks.length > 0
      ? [
          '',
          '### ✅ Verification summary',
          '',
          '| Check | Result | Timing |',
          '|---|---|---|',
          ...checks.map((c) => `| ${c.name} | ${c.ok ? '✅ Passed' : '❌ Failed'} | ${c.ms} ms |`),
        ].join('\n')
      : '';

  const safeOut = redactSensitiveText(outputText).trim();
  const snippet = safeOut
    ? `\n\n### 📋 Verification output\n\n\`\`\`text\n${safeOut.slice(-3000)}\n\`\`\``
    : '';

  return [
    marker,
    heading,
    '',
    `> ${redactSensitiveText(reason)}`,
    '',
    '| Field | Value |',
    '|---|---|',
    `| Release tag | \`${tag}\` |`,
    `| Linked issue | #${issueNumber} |`,
    `| Attempt | \`${attempt} / ${maxAttempts}\` |`,
    branch ? `| Branch | \`${branch}\` |` : null,
    prUrl ? `| Pull Request | ${prUrl} |` : null,
    '| Auto-merge | **Disabled** (maintainer approval required) |',
    '',
    '```mermaid',
    'flowchart LR',
    `    I["Issue #${issueNumber}"] --> A["Autofix Attempt ${attempt}/${maxAttempts}"]`,
    kind === 'pr-opened'
      ? '    A --> V["Guards & Checks Green"] --> P["Draft PR Opened (CI + Review Required)"]'
      : kind === 'rejected'
        ? '    A --> F["Guards or Checks Failed"] --> R["Auto-Rejected & Reverted"]'
        : '    A --> M["Manual Maintainer Fix Needed"]',
    '```',
    checkTable,
    snippet,
  ]
    .filter((x) => x !== null)
    .join('\n')
    .trim() + '\n';
}

function gh(repoDir, args) {
  return runCmd('gh', args, repoDir);
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function main() {
  const repoDir = path.resolve(argVal('--repo-dir', process.cwd()));
  const rawRepo = argVal('--repo', process.env.GITHUB_REPOSITORY || '');
  const rawRunId = argVal('--run-id', process.env.GITHUB_RUN_ID || '');
  const rawTag = argVal('--tag', '');
  const rawIssueNumber = argVal('--issue', '');
  const rawScope = argVal('--scope', 'packaging');
  const rawMaxAttempts = argVal('--max-attempts', DEFAULT_MAX_ATTEMPTS);
  const templatePath = argVal('--template', path.join(LAB_ROOT, 'templates', 'release-autofix-pr.md'));
  const jobsFile = argVal('--jobs-file', '');
  const logsDir = argVal('--logs-dir', '');
  const dryRun = hasFlag('--dry-run');
  const watchPr = hasFlag('--watch-pr');

  const { repo, tag, issueNumber, runId, scope, maxAttempts } = validateInputs({
    repo: rawRepo,
    tag: rawTag,
    issueNumber: rawIssueNumber,
    runId: rawRunId,
    scope: rawScope,
    maxAttempts: rawMaxAttempts,
    dryRun,
    hasJobsFile: Boolean(jobsFile),
  });
  const runUrl = argVal('--run-url', repo && runId ? `https://github.com/${repo}/actions/runs/${runId}` : '');

  // Precondition: repository working tree must be completely clean before attempting autofix.
  if (fs.existsSync(path.join(repoDir, '.git'))) {
    const preDirty = git(repoDir, ['status', '--porcelain'])
      .stdout.split(/\r?\n/)
      .filter((l) => l.length >= 3);
    if (preDirty.length > 0) {
      throw new Error(`Working tree in ${repoDir} is not clean before autofix; refusing to proceed.`);
    }
  }

  const postIssueComment = (body) => {
    if (dryRun || !repo) {
      console.log(body);
      return;
    }
    const tmp = path.join(repoDir, '.autofix-issue-comment.md');
    fs.writeFileSync(tmp, body, 'utf8');
    try {
      gh(repoDir, ['issue', 'comment', String(issueNumber), '-R', repo, '--body-file', tmp]);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  };

  // Gather prior comments, issue labels, and open autofix PRs (fail closed when online).
  let priorComments = [];
  let issueLabels = [];
  let openAutofixPr = null;
  const branchPrefix = `autofix/release-${sanitizeBranchSlug(tag)}-`;

  if (!dryRun && repo) {
    const cRes = gh(repoDir, [
      'api',
      `repos/${repo}/issues/${issueNumber}/comments?per_page=100`,
      '--jq',
      '[.[] | {body: .body, created_at: .created_at}]',
    ]);
    if (cRes.status !== 0) {
      throw new Error(`Failed to fetch issue comments (fail-closed): ${cRes.stderr || cRes.stdout}`);
    }
    priorComments = JSON.parse(cRes.stdout || '[]');

    const lRes = gh(repoDir, [
      'api',
      `repos/${repo}/issues/${issueNumber}`,
      '--jq',
      '[.labels[].name]',
    ]);
    if (lRes.status !== 0) {
      throw new Error(`Failed to fetch issue labels (fail-closed): ${lRes.stderr || lRes.stdout}`);
    }
    issueLabels = JSON.parse(lRes.stdout || '[]');

    const pRes = gh(repoDir, [
      'pr',
      'list',
      '-R',
      repo,
      '--state',
      'open',
      '--json',
      'number,url,headRefName',
    ]);
    if (pRes.status !== 0) {
      throw new Error(`Failed to inspect open PRs (fail-closed): ${pRes.stderr || pRes.stdout}`);
    }
    const openPrs = JSON.parse(pRes.stdout || '[]');
    openAutofixPr = openPrs.find((p) => String(p.headRefName ?? '').startsWith(branchPrefix)) ?? null;
  }

  const gate = evaluatePreFlightGates({
    labels: issueLabels,
    comments: priorComments,
    maxAttempts,
    cooldownMinutes: dryRun ? 0 : DEFAULT_COOLDOWN_MINUTES,
    envDisabled: String(process.env.HELIX_AUTOFIX_DISABLED ?? '').toLowerCase() === 'true',
    hasOpenAutofixPr: Boolean(openAutofixPr),
    openPrUrl: openAutofixPr?.url || '',
  });

  if (!gate.allowed) {
    postIssueComment(
      renderIssueStatusComment({
        kind: gate.kind,
        tag,
        issueNumber,
        attempt: gate.attempt,
        maxAttempts,
        branch: '',
        prUrl: openAutofixPr?.url || '',
        reason: gate.reason,
        includeMarker: gate.emitMarker,
      })
    );
    return;
  }

  const attempt = gate.attempt;
  const branch = `${branchPrefix}attempt-${attempt}`;
  if (branch === 'main' || branch === 'master' || !branch.startsWith('autofix/release-')) {
    throw new Error(`Refusing unsafe branch name '${branch}'`);
  }

  // Fetch failed job logs for diagnosis.
  const jobsJsonText = jobsFile
    ? fs.readFileSync(jobsFile, 'utf8')
    : execFileSync('gh', ['api', `repos/${repo}/actions/runs/${runId}/jobs?per_page=100`], {
        encoding: 'utf8',
      });
  const failedJobs = selectGenuineFailedJobs(JSON.parse(jobsJsonText).jobs, scope);
  const snippets = failedJobs.map((job) => {
    try {
      const raw = logsDir
        ? fs.readFileSync(path.join(logsDir, `${job.id}.log`), 'utf8')
        : execFileSync('gh', ['api', `repos/${repo}/actions/jobs/${job.id}/logs`], {
            encoding: 'utf8',
            maxBuffer: 32 * 1024 * 1024,
          });
      return extractErrorSnippet(raw, job.failedSteps);
    } catch {
      return '';
    }
  });
  const combinedLogs = snippets.join('\n\n');

  if (!dryRun) {
    const coRes = git(repoDir, ['checkout', '-B', branch]);
    if (coRes.status !== 0) {
      throw new Error(`Failed to create autofix branch '${branch}': ${coRes.stderr}`);
    }
  }

  const revertCandidate = () => {
    if (!dryRun) {
      git(repoDir, ['reset', '--hard', 'HEAD']);
      git(repoDir, ['clean', '-fd']);
    }
  };

  const fixResult = applyDeterministicFixes(repoDir, combinedLogs);
  if (!fixResult.applied) {
    postIssueComment(
      renderIssueStatusComment({
        kind: 'no-fix',
        tag,
        issueNumber,
        attempt,
        maxAttempts,
        branch,
        reason:
          'No safe deterministic fix matched the failed job error logs. Leaving `main` untouched for manual maintainer review.',
        outputText: combinedLogs,
      })
    );
    return;
  }

  // Pre-verification security, leak, protected-path & blast-radius guard.
  const preGuard = validateDiffGuard(repoDir, { expectedFiles: fixResult.files });
  if (!preGuard.ok) {
    revertCandidate();
    postIssueComment(
      renderIssueStatusComment({
        kind: 'rejected',
        tag,
        issueNumber,
        attempt,
        maxAttempts,
        branch,
        reason: `Candidate fix rejected by pre-verification safety/security guard: ${preGuard.reasons.join('; ')}`,
        outputText: preGuard.reasons.join('\n'),
      })
    );
    process.exitCode = 1;
    return;
  }

  // Run ALL required checks before pushing or opening any PR.
  const verify = runRequiredChecks(repoDir);
  if (!verify.passed) {
    revertCandidate();
    postIssueComment(
      renderIssueStatusComment({
        kind: 'rejected',
        tag,
        issueNumber,
        attempt,
        maxAttempts,
        branch,
        reason:
          'A candidate fix was generated, but it failed required verification checks and was **automatically rejected** and reverted before creating a PR.',
        checks: verify.checks,
        outputText: verify.outputText,
      })
    );
    process.exitCode = 1;
    return;
  }

  // Post-verification guard ensures verification checks did not mutate/dirty unrelated files.
  const postGuard = validateDiffGuard(repoDir, { expectedFiles: fixResult.files });
  if (!postGuard.ok) {
    revertCandidate();
    postIssueComment(
      renderIssueStatusComment({
        kind: 'rejected',
        tag,
        issueNumber,
        attempt,
        maxAttempts,
        branch,
        reason: `Candidate fix rejected by post-verification guard: ${postGuard.reasons.join('; ')}`,
        checks: verify.checks,
        outputText: postGuard.reasons.join('\n'),
      })
    );
    process.exitCode = 1;
    return;
  }

  const checksForReport = [
    {
      name: 'Security, leak & blast-radius guard',
      ok: true,
      ms: 0,
      note: `${postGuard.files.length}/${postGuard.maxFiles} files, ${postGuard.totalLines}/${postGuard.maxLines} lines`,
    },
    ...verify.checks,
  ];
  const diffText = [git(repoDir, ['diff']).stdout, git(repoDir, ['diff', '--cached']).stdout]
    .filter(Boolean)
    .join('\n');
  const tplText = fs.readFileSync(templatePath, 'utf8');
  const prBody = renderAutofixPrBody({
    templateText: tplText,
    tag,
    issueNumber,
    runUrl,
    attempt,
    maxAttempts,
    branch,
    verificationStatus: 'All local required checks & security guards passed',
    fixSummary: fixResult.summary,
    diffSummary: diffText,
    guardSummary: formatGuardSummary(postGuard),
    guard: postGuard,
    checks: checksForReport,
    checkOutput: verify.outputText,
  });

  if (dryRun) {
    console.log(prBody);
    return;
  }

  git(repoDir, ['config', 'user.name', 'github-actions[bot]']);
  git(repoDir, ['config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com']);
  const stageRes = git(repoDir, ['add', '--', ...postGuard.files]);
  if (stageRes.status !== 0) {
    revertCandidate();
    throw new Error(`git add failed: ${stageRes.stderr}`);
  }
  const stagedFiles = git(repoDir, ['diff', '--cached', '--name-only'])
    .stdout.split(/\r?\n/)
    .map((f) => normalizeRelPath(f.trim()))
    .filter(Boolean)
    .sort();
  const expectedSorted = [...postGuard.files].map(normalizeRelPath).sort();
  if (JSON.stringify(stagedFiles) !== JSON.stringify(expectedSorted)) {
    revertCandidate();
    throw new Error(
      `Staged file mismatch: expected [${expectedSorted.join(', ')}], got [${stagedFiles.join(', ')}]`
    );
  }

  const commitRes = git(repoDir, ['commit', '-m', `fix(release): autofix for ${tag} (issue #${issueNumber})`]);
  if (commitRes.status !== 0) {
    throw new Error(`git commit failed: ${commitRes.stderr}`);
  }
  const pushRes = git(repoDir, ['push', '-u', 'origin', branch]);
  if (pushRes.status !== 0) {
    throw new Error(`git push failed: ${pushRes.stderr}`);
  }

  const bodyFile = path.join(repoDir, '.autofix-pr-body.md');
  fs.writeFileSync(bodyFile, prBody, 'utf8');
  let prNumber = '';
  let prUrl = '';
  try {
    const created = gh(repoDir, [
      'pr',
      'create',
      '-R',
      repo,
      '--draft',
      '--base',
      'main',
      '--head',
      branch,
      '--title',
      `[autofix] Release fix for ${tag} (#${issueNumber}, attempt ${attempt})`,
      '--body-file',
      bodyFile,
      '--reviewer',
      MAINTAINER_LOGIN,
      '--assignee',
      MAINTAINER_LOGIN,
    ]);
    if (created.status !== 0) {
      throw new Error(`gh pr create failed: ${created.stderr}`);
    }
    prUrl = created.stdout.trim();
    const numMatch = prUrl.match(/\/pull\/(\d+)/);
    prNumber = numMatch ? numMatch[1] : '';
  } finally {
    fs.rmSync(bodyFile, { force: true });
  }

  postIssueComment(
    renderIssueStatusComment({
      kind: 'pr-opened',
      tag,
      issueNumber,
      attempt,
      maxAttempts,
      branch,
      prUrl,
      reason:
        'An automated candidate fix passed all security/leak guards and local verification checks, and opened a **Draft PR** awaiting required CI checks + manual maintainer review. Auto-merge is permanently disabled.',
      checks: checksForReport,
    })
  );

  // Watch required CI checks on the PR when requested; reject & close automatically if checks fail or never appear.
  if (watchPr && prNumber) {
    const rejectOpenedPr = (reasonText, checksOutput) => {
      const rejectComment = renderIssueStatusComment({
        kind: 'rejected',
        tag,
        issueNumber,
        attempt,
        maxAttempts,
        branch,
        prUrl,
        reason: reasonText,
        checks: checksForReport,
        outputText: checksOutput,
      });
      const rejectFile = path.join(repoDir, '.autofix-reject.md');
      fs.writeFileSync(rejectFile, rejectComment, 'utf8');
      try {
        gh(repoDir, ['pr', 'comment', prNumber, '-R', repo, '--body-file', rejectFile]);
        gh(repoDir, ['pr', 'close', prNumber, '-R', repo, '--delete-branch']);
      } finally {
        fs.rmSync(rejectFile, { force: true });
      }
      postIssueComment(rejectComment);
      process.exitCode = 1;
    };

    let registeredChecks = [];
    for (let poll = 0; poll < 6; poll++) {
      const probe = gh(repoDir, ['pr', 'checks', prNumber, '-R', repo, '--json', 'name,state,bucket']);
      if (probe.status === 0) {
        try {
          const parsed = JSON.parse(probe.stdout || '[]');
          if (Array.isArray(parsed) && parsed.length > 0) {
            registeredChecks = parsed;
            break;
          }
        } catch {
          // retry polling
        }
      }
      if (poll < 5) sleepMs(15_000);
    }

    if (registeredChecks.length === 0) {
      rejectOpenedPr(
        'No required CI checks registered on the Draft PR within 90 seconds (fail-closed rejection). Automatically closed PR and deleted branch.',
        ''
      );
      return;
    }

    const watch = gh(repoDir, ['pr', 'checks', prNumber, '-R', repo, '--watch', '--interval', '15']);
    const finalRes = gh(repoDir, ['pr', 'checks', prNumber, '-R', repo, '--json', 'name,state,bucket']);
    let finalChecks = [];
    if (finalRes.status === 0) {
      try {
        finalChecks = JSON.parse(finalRes.stdout || '[]');
      } catch {
        finalChecks = [];
      }
    }
    const evaluation = evaluatePrChecks(finalChecks);

    if (watch.status === 0 && evaluation.state === 'passed') {
      gh(repoDir, ['pr', 'ready', prNumber, '-R', repo]);
    } else {
      rejectOpenedPr(
        `Required PR CI checks did not pass (${evaluation.summary}). This fix has been **automatically rejected and closed** with branch deletion.`,
        `${watch.stdout}\n${watch.stderr}`
      );
    }
  }
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isCli) main();
