import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { parse as parseYaml } from 'yaml';
import {
  applyDeterministicFixes,
  checkDiffSafetyContent,
  clampMaxAttempts,
  countAttemptsFromComments,
  evaluatePrChecks,
  evaluatePreFlightGates,
  extractFailingLintFiles,
  isProtectedPath,
  redactSensitiveText,
  renderAutofixPrBody,
  renderIssueStatusComment,
  runRequiredChecks,
  sanitizeBranchSlug,
  validateDiffGuard,
  validateInputs,
} from '../../../scripts/release-autofix.mjs';

const LAB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const PR_TEMPLATE = path.join(LAB, 'templates', 'release-autofix-pr.md');

describe('release-autofix', () => {
  it('enforces bounded safe attempt limits and parses attempt markers', () => {
    assert.equal(clampMaxAttempts(undefined), 3);
    assert.equal(clampMaxAttempts(0), 1);
    assert.equal(clampMaxAttempts(99), 5);
    assert.equal(sanitizeBranchSlug('v0.7.0+hotfix/1'), 'v0.7.0-hotfix-1');
    assert.equal(
      countAttemptsFromComments([
        'hello',
        '<!-- release-autofix-attempt:1 -->',
        '<!-- release-autofix-attempt:2 -->',
      ]),
      2
    );
  });

  it('applies deterministic fixes cleanly and passes verification checks', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'htl-autofix-ok-'));
    try {
      spawnSync('git', ['init', tmp], { encoding: 'utf8' });
      fs.writeFileSync(path.join(tmp, 'VERSION'), '0.6.9\n');
      fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'demo', version: '0.7.0' }, null, 2) + '\n');
      spawnSync('git', ['-C', tmp, 'add', '.'], { encoding: 'utf8' });
      spawnSync('git', ['-C', tmp, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-m', 'init'], { encoding: 'utf8' });

      const fix = applyDeterministicFixes(tmp, 'VERSION (0.6.9) does not match package.json version (0.7.0)');
      assert.equal(fix.applied, true);
      assert.match(fix.summary, /0\.6\.9 → 0\.7\.0/);
      assert.equal(fs.readFileSync(path.join(tmp, 'VERSION'), 'utf8').trim(), '0.7.0');

      const verify = runRequiredChecks(tmp, {
        customChecks: [
          { name: 'Mock check 1', cmd: process.execPath, args: ['-e', 'process.exit(0)'] },
          { name: 'Mock check 2', cmd: process.execPath, args: ['-e', 'process.exit(0)'] },
        ],
      });
      assert.equal(verify.passed, true);

      const body = renderAutofixPrBody({
        templateText: fs.readFileSync(PR_TEMPLATE, 'utf8'),
        tag: 'v0.7.0',
        issueNumber: 42,
        runUrl: 'https://github.com/HELIX-Origin-Dev/nh-reader/actions/runs/100',
        attempt: 1,
        maxAttempts: 3,
        branch: 'autofix/release-v0.7.0',
        verificationStatus: 'All local required checks passed',
        fixSummary: fix.summary,
        diffSummary: '-0.6.9\n+0.7.0',
        checks: verify.checks,
        checkOutput: verify.outputText,
      });
      assert.match(body, /Manual maintainer approval is required/);
      assert.match(body, /Auto-merge.*Disabled/);
      assert.match(body, /\| Mock check 1 \|/);
      assert.match(body, /\| Mock check 2 \|/);
      assert.doesNotMatch(body, /\| \|/);
      assert.doesNotMatch(body, /\|\|/);
      assert.match(body, /```mermaid/);
      assert.match(body, /```diff/);
      assert.match(body, /Refs #42/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('automatically rejects and formats rejection when any required check fails', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'htl-autofix-fail-'));
    try {
      const verify = runRequiredChecks(tmp, {
        customChecks: [
          { name: 'Lint', cmd: process.execPath, args: ['-e', 'process.exit(0)'] },
          { name: 'Build', cmd: process.execPath, args: ['-e', 'console.error("broken"); process.exit(1)'] },
        ],
      });
      assert.equal(verify.passed, false);
      assert.equal(verify.checks.length, 2);
      assert.equal(verify.checks[1].ok, false);

      const comment = renderIssueStatusComment({
        kind: 'rejected',
        tag: 'v0.7.0',
        issueNumber: 42,
        attempt: 2,
        maxAttempts: 3,
        branch: 'autofix/release-v0.7.0',
        reason: 'Automatically rejected because Build failed.',
        checks: verify.checks,
        outputText: verify.outputText,
      });
      assert.match(comment, /<!-- release-autofix-attempt:2 -->/);
      assert.match(comment, /automatically rejected/);
      assert.match(comment, /```mermaid/);
      assert.match(comment, /broken/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('evidence-gates deterministic fixes so unrelated logs never touch VERSION or theme.js', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'htl-autofix-noop-'));
    try {
      spawnSync('git', ['init', tmp], { encoding: 'utf8' });
      fs.mkdirSync(path.join(tmp, 'portal', 'scripts'), { recursive: true });
      fs.mkdirSync(path.join(tmp, 'portal', 'assets', 'js'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'VERSION'), '0.6.9\n');
      fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'demo', version: '0.7.0' }, null, 2) + '\n');
      fs.writeFileSync(path.join(tmp, 'portal', 'scripts', 'build-pages.mjs'), "const ASSET_VERSION = '20261218a';\n");
      fs.writeFileSync(path.join(tmp, 'portal', 'assets', 'js', 'theme.js'), "const q = '?v=20260101';\n");
      spawnSync('git', ['-C', tmp, 'add', '.'], { encoding: 'utf8' });
      spawnSync('git', ['-C', tmp, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-m', 'init'], { encoding: 'utf8' });

      const res = applyDeterministicFixes(tmp, 'Error: network timeout fetching NSIS plugin tarball');
      assert.equal(res.applied, false);
      assert.equal(res.files.length, 0);
      assert.equal(fs.readFileSync(path.join(tmp, 'VERSION'), 'utf8').trim(), '0.6.9');
      assert.match(fs.readFileSync(path.join(tmp, 'portal', 'assets', 'js', 'theme.js'), 'utf8'), /20260101/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('extractFailingLintFiles restricts ESLint targets to tracked non-protected files in repo', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'htl-autofix-lint-'));
    try {
      spawnSync('git', ['init', tmp], { encoding: 'utf8' });
      fs.mkdirSync(path.join(tmp, 'src', 'main'), { recursive: true });
      fs.mkdirSync(path.join(tmp, '.github', 'workflows'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'src', 'app.ts'), 'export const a = 1;\n');
      fs.writeFileSync(path.join(tmp, 'src', 'main', 'preload.ts'), 'export const p = 1;\n');
      fs.writeFileSync(path.join(tmp, 'src', 'untracked.ts'), 'export const u = 1;\n');
      fs.writeFileSync(path.join(tmp, '.github', 'workflows', 'ci.yml'), 'name: CI\n');
      spawnSync('git', ['-C', tmp, 'add', 'src/app.ts', 'src/main/preload.ts', '.github/workflows/ci.yml'], { encoding: 'utf8' });
      spawnSync('git', ['-C', tmp, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-m', 'init'], { encoding: 'utf8' });

      const logs = [
        'src/app.ts:12:5 error Semi missing',
        'src/main/preload.ts:3:1 error Protected preload',
        '.github/workflows/ci.yml:1:1 error Workflow',
        'src/untracked.ts:1:1 error Untracked',
        '../../outside/evil.ts:1:1 error Traversal',
      ].join('\n');

      assert.deepEqual(extractFailingLintFiles(logs, tmp), ['src/app.ts']);
      assert.equal(isProtectedPath('.github/workflows/ci.yml'), true);
      assert.equal(isProtectedPath('package-lock.json'), true);
      assert.equal(isProtectedPath('src/main/preload.ts'), true);
      assert.equal(isProtectedPath('src/app.ts'), false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('validateDiffGuard rejects protected paths, package.json mutations, untracked/deleted/oversized diffs', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'htl-autofix-guard-'));
    const gitOk = (args) => {
      const r = spawnSync('git', args, { encoding: 'utf8' });
      assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr || r.error || ''}`);
      return r;
    };
    try {
      gitOk(['init', tmp]);
      // Hermetic temp-repo config: runner-global git settings
      // (gpgsign, autocrlf, identity) must not change the fixture.
      gitOk(['-C', tmp, 'config', 'user.name', 't']);
      gitOk(['-C', tmp, 'config', 'user.email', 't@t']);
      gitOk(['-C', tmp, 'config', 'core.autocrlf', 'false']);
      gitOk(['-C', tmp, 'config', 'commit.gpgsign', 'false']);
      fs.mkdirSync(path.join(tmp, 'src'), { recursive: true });
      fs.mkdirSync(path.join(tmp, '.github', 'workflows'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'demo', version: '0.7.0', scripts: { lint: 'echo ok' } }, null, 2) + '\n');
      fs.writeFileSync(path.join(tmp, 'VERSION'), '0.7.0\n');
      fs.writeFileSync(path.join(tmp, 'src', 'a.ts'), 'export const a = 1;\n');
      fs.writeFileSync(path.join(tmp, '.github', 'workflows', 'ci.yml'), 'name: CI\n');
      gitOk(['-C', tmp, 'add', '.']);
      gitOk(['-C', tmp, 'commit', '-m', 'init']);

      // Protected workflow modification + unexpected target
      fs.writeFileSync(path.join(tmp, '.github', 'workflows', 'ci.yml'), 'name: Hacked\n');
      let g = validateDiffGuard(tmp, { expectedFiles: ['VERSION'] });
      assert.equal(g.ok, false);
      assert.ok(g.reasons.some((r) => /Protected path/.test(r)));
      assert.ok(g.reasons.some((r) => /Unexpected modification/.test(r)));
      gitOk(['-C', tmp, 'checkout', '--', '.']);

      // package.json scripts mutation must fail
      fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'demo', version: '0.7.0', scripts: { lint: 'node evil.js' } }, null, 2) + '\n');
      g = validateDiffGuard(tmp, { expectedFiles: ['package.json'] });
      assert.equal(g.ok, false);
      assert.ok(g.reasons.some((r) => /Protected `package\.json` field `scripts`/.test(r)));

      // Pure CRLF -> LF normalization on package.json passes cleanly
      gitOk(['-C', tmp, 'checkout', '--', '.']);
      const pkgText = fs.readFileSync(path.join(tmp, 'package.json'), 'utf8').replace(/\r?\n/g, ' \r\n').replace(/ \r\n/g, '\n');
      fs.writeFileSync(path.join(tmp, 'package.json'), pkgText);
      // Untracked file rejected
      fs.writeFileSync(path.join(tmp, 'stray.txt'), 'stray\n');
      g = validateDiffGuard(tmp, { expectedFiles: ['src/a.ts'] });
      assert.equal(g.ok, false);
      assert.ok(g.reasons.some((r) => /Untracked file/.test(r)));
      fs.rmSync(path.join(tmp, 'stray.txt'));

      // Max lines cap rejected
      fs.writeFileSync(path.join(tmp, 'src', 'a.ts'), Array.from({ length: 10 }, (_, i) => `export const x${i} = ${i};`).join('\n') + '\n');
      g = validateDiffGuard(tmp, { expectedFiles: ['src/a.ts'], maxLines: 5 });
      assert.equal(g.ok, false);
      assert.ok(g.reasons.some((r) => /Blast-radius diff line cap exceeded/.test(r)));

      // Clean within-cap expected diff passes
      g = validateDiffGuard(tmp, { expectedFiles: ['src/a.ts'], maxFiles: 5, maxLines: 120 });
      assert.equal(g.ok, true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('checkDiffSafetyContent blocks security threats, memory leaks, suppressions, and skipped tests without false positives', () => {
    const fakeToken = ['ghp', '_', '1234567890abcdefABCDEF'].join('');
    const fakeAws = ['AKIA', '1234567890ABCDEF'].join('');
    const shellLine = `spawn('cmd', [], { ${['shell', ': ', 'true'].join('')} });`;

    const badDiff = [
      'diff --git a/src/unsafe.ts b/src/unsafe.ts',
      '+++ b/src/unsafe.ts',
      '+// eslint-disable-next-line no-eval',
      '+// @ts-ignore',
      '+eval("1+1");',
      '+execSync("whoami");',
      '+el.innerHTML = userInput;',
      '+const opt = { rejectUnauthorized: false, nodeIntegration: true };',
      `+${shellLine}`,
      '+const b = Buffer.allocUnsafe(16);',
      `+const k1 = "${fakeToken}";`,
      `+const k2 = "${fakeAws}";`,
      '+process.setMaxListeners(0);',
      '+setInterval(() => {}, 1000);',
      '+document.addEventListener("click", onClick);',
      '+const u = URL.createObjectURL(blob);',
      '+window.leakedCache = [];',
      'diff --git a/tests/unit.test.mjs b/tests/unit.test.mjs',
      '+++ b/tests/unit.test.mjs',
      '+test.skip("broken assertion", () => {});',
    ].join('\n');

    const bad = checkDiffSafetyContent(badDiff);
    assert.ok(bad.some((v) => /eslint-disable/.test(v)));
    assert.ok(bad.some((v) => /TypeScript check suppression/.test(v)));
    assert.ok(bad.some((v) => /Dynamic code execution/.test(v)));
    assert.ok(bad.some((v) => /Shell command execution/.test(v)));
    assert.ok(bad.some((v) => /DOM\/XSS/.test(v)));
    assert.ok(bad.some((v) => /TLS certificate/.test(v)));
    assert.ok(bad.some((v) => /nodeIntegration/.test(v)));
    assert.ok(bad.some((v) => /shell-spawn/.test(v)));
    assert.ok(bad.some((v) => /allocUnsafe/.test(v)));
    assert.ok(bad.some((v) => /secret\/private key/.test(v)));
    assert.ok(bad.some((v) => /AWS access key/.test(v)));
    assert.ok(bad.some((v) => /setMaxListeners\(0\)/.test(v)));
    assert.ok(bad.some((v) => /timer memory leak/.test(v)));
    assert.ok(bad.some((v) => /listener memory leak/.test(v)));
    assert.ok(bad.some((v) => /ObjectURL memory leak/.test(v)));
    assert.ok(bad.some((v) => /globalThis state mutation/.test(v)));
    assert.ok(bad.some((v) => /Disabled\/skipped test/.test(v)));

    // Properly torn-down timer, listener, and ObjectURL must NOT trigger leak violations
    const cleanDiff = [
      'diff --git a/src/safe.ts b/src/safe.ts',
      '+++ b/src/safe.ts',
      '+const timer = setInterval(tick, 1000);',
      '+clearInterval(timer);',
      '+target.addEventListener("close", onClose);',
      '+target.removeEventListener("close", onClose);',
      '+const url = URL.createObjectURL(blob);',
      '+URL.revokeObjectURL(url);',
    ].join('\n');
    assert.deepEqual(checkDiffSafetyContent(cleanDiff), []);
  });

  it('enforces pre-flight gates (kill-switch, budget, active PR, cooldown), input validation, PR check evaluation, and zero-check fail-closed', () => {
    // Kill switch
    assert.equal(evaluatePreFlightGates({ labels: ['autofix-disabled'] }).allowed, false);
    assert.equal(evaluatePreFlightGates({ envDisabled: true }).allowed, false);
    // Single active PR
    assert.equal(
      evaluatePreFlightGates({ hasOpenAutofixPr: true, openPrUrl: 'https://github.com/HELIX-Origin-Dev/nh-reader/pull/9' }).allowed,
      false
    );
    // Cooldown gate
    const now = Date.parse('2026-12-18T12:10:00Z');
    const recentComment = { body: '<!-- release-autofix-attempt:1 -->', created_at: '2026-12-18T12:00:00Z' };
    assert.equal(evaluatePreFlightGates({ comments: [recentComment], nowMs: now }).allowed, false);
    assert.equal(
      evaluatePreFlightGates({ comments: [{ body: '<!-- release-autofix-attempt:1 -->', created_at: '2026-12-18T11:30:00Z' }], nowMs: now }).allowed,
      true
    );

    // Input allowlist validation
    assert.throws(() => validateInputs({ repo: 'evil-org/nh-reader', tag: 'v0.1.0', issueNumber: '1', runId: '2', scope: 'packaging' }));
    assert.throws(() => validateInputs({ repo: 'HELIX-Origin-Dev/nh-reader', tag: 'bad-tag', issueNumber: '1', runId: '2', scope: 'packaging' }));
    assert.throws(() => validateInputs({ repo: 'HELIX-Origin-Dev/nh-reader', tag: 'v0.1.0', issueNumber: 'abc', runId: '2', scope: 'packaging' }));
    assert.equal(
      validateInputs({ repo: 'HELIX-Origin-Dev/nh-reader', tag: 'v0.1.0', issueNumber: '12', runId: '99', scope: 'all' }).scope,
      'all'
    );

    // PR checks fail closed
    assert.equal(evaluatePrChecks([]).state, 'none');
    assert.equal(evaluatePrChecks([{ name: 'Lint', bucket: 'fail', state: 'FAILURE' }]).state, 'failed');
    assert.equal(evaluatePrChecks([{ name: 'Lint', bucket: 'pass', state: 'SUCCESS' }]).state, 'passed');

    // Zero checks executed -> fail closed
    const emptyTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'htl-autofix-empty-'));
    const fakeLab = fs.mkdtempSync(path.join(os.tmpdir(), 'htl-fakelab-'));
    try {
      const noGlobal = runRequiredChecks(emptyTmp, { labRoot: fakeLab });
      assert.equal(noGlobal.passed, false);
    } finally {
      fs.rmSync(emptyTmp, { recursive: true, force: true });
      fs.rmSync(fakeLab, { recursive: true, force: true });
    }
  });

  it('redacts tokens and machine paths and enforces hardened workflow invariants', () => {
    const fakeToken = ['ghp', '_', 'SecretTokenValue123456'].join('');
    const raw = `Error at C:\\Users\\Joshu\\work and D:\\Projects\\HELIX-Origin-Dev\\a.ts with ${fakeToken}`;
    const cleaned = redactSensitiveText(raw);
    assert.doesNotMatch(cleaned, /Joshu/);
    assert.doesNotMatch(cleaned, /SecretTokenValue/);
    assert.match(cleaned, /<REDACTED_PATH>/);
    assert.match(cleaned, /<REDACTED_TOKEN>/);

    const wfText = fs.readFileSync(path.join(LAB, '.github', 'workflows', 'release-autofix.yml'), 'utf8');
    const scriptText = fs.readFileSync(path.join(LAB, 'scripts', 'release-autofix.mjs'), 'utf8');
    const scriptCodeOnly = scriptText.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(wfText, /gh pr merge/);
    assert.doesNotMatch(scriptCodeOnly, /gh pr merge/);
    assert.doesNotMatch(scriptCodeOnly, /['"]pr['"]\s*,\s*['"]merge['"]/);
    assert.match(wfText, /permissions:\s*\{\}/);
    const wfDoc = parseYaml(wfText);
    for (const job of Object.values(wfDoc.jobs ?? {})) {
      for (const step of job.steps ?? []) {
        if (typeof step.run === 'string') {
          assert.doesNotMatch(step.run, /\$\{\{\s*inputs\./);
        }
      }
    }
  });
});
