/**
 * Gate runner — executes a profile from `profiles.json` against a
 * target repository checkout. This is the single definition of
 * "tests pass" for the org: CI (test-matrix.yml) and local runs invoke
 * the same script with the same profile, so the legs cannot drift.
 *
 * Step kinds:
 *   cmd (default)     shell command, run in the target root
 *   global            scripts/global-suite.mjs against the target root
 *   artifact          every listed path must exist (packaged output)
 *   powershell-smoke  run the repo's single launcher (Start-*.ps1 or the generic app.ps1 entry) with -List -Json
 *
 * Placeholders in commands: {root} {lab} {shell} {os}; artifact paths
 * also support {hostPlatform} {hostArch} (matching the apps' packager
 * directory naming: win|mac|linux × x64|arm64).
 *
 * Usage:
 *   node scripts/gate.mjs --profile electron --root <dir> [--os <label>]
 *                         [--shell <name>] [--only a,b] [--list]
 *   node scripts/gate.mjs --custom-command "<cmd>" --root <dir> [--list]
 *
 * `--list` prints the resolved plan as JSON and executes nothing.
 * All non-skipped steps run even after a failure (full picture);
 * exit code is non-zero if any required step failed.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LAB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const argVal = (name, fallback = undefined) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const has = (name) => argv.includes(name);

const profilesDoc = JSON.parse(fs.readFileSync(path.join(LAB_ROOT, 'profiles.json'), 'utf8'));
const profileName = argVal('--profile', null);
const customCommand = argVal('--custom-command', null);
const root = path.resolve(argVal('--root', process.cwd()));
const os = argVal('--os', null);
const shellName = argVal('--shell', 'pwsh');
const only = argVal('--only', null)?.split(',').map((s) => s.trim()).filter(Boolean) ?? null;
const listOnly = has('--list');
const noCdp = has('--no-cdp');
const smokeCommand = argVal('--smoke-command', null);

if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
  console.error(`gate: target root is not a directory: ${root}`);
  process.exit(2);
}

function ecosystemFor(profile) {
  if (profile === 'electron' || profile === 'electron-package' || profile === 'node') return 'node';
  if (profile === 'powershell') return 'powershell';
  return 'none';
}

function rawSteps() {
  if (customCommand) {
    return [
      { id: 'global', name: 'Global suite (org standards)', kind: 'global' },
      { id: 'custom', name: 'Custom gate command', command: customCommand },
    ];
  }
  const profile = profilesDoc.profiles[profileName];
  if (!profile) {
    console.error(
      `gate: unknown profile "${profileName}". Known: ${Object.keys(profilesDoc.profiles).join(', ')}`
    );
    process.exit(2);
  }
  return profile.steps;
}

const fill = (text) =>
  String(text)
    .replaceAll('{root}', root)
    .replaceAll('{lab}', LAB_ROOT)
    .replaceAll('{shell}', shellName)
    .replaceAll('{os}', os ?? '');

function skipReason(step) {
  if (only && !only.includes(step.id)) return 'not selected (--only)';
  if (step.gate === 'cdp' && noCdp) return 'cdp disabled (--no-cdp)';
  if (step.onlyOs && os && !step.onlyOs.includes(os)) return `not on ${os}`;
  if (step.onlyShells && !step.onlyShells.includes(shellName)) return `not for shell ${shellName}`;
  // NOTE: onlyIfFile/whenEnv are evaluated at RUN time in the step loop
  // below, not at plan time — producer/consumer step pairs (e.g.
  // package -> installer) must see files earlier steps just created.
  return null;
}

const plan = rawSteps().map((step) => {
  const reason = skipReason(step);
  return {
    id: step.id,
    name: step.name,
    kind: step.kind ?? 'cmd',
    command: step.command
      ? fill(step.command)
      : step.kind === 'powershell-smoke' && smokeCommand
        ? fill(smokeCommand)
        : undefined,
    paths: step.paths?.map(fill),
    onlyIfFile: step.onlyIfFile,
    whenEnv: step.whenEnv,
    lenient: Boolean(step.lenient),
    skipped: Boolean(reason),
    skipReason: reason,
  };
});

if (listOnly) {
  console.log(
    JSON.stringify(
      { profile: customCommand ? 'custom' : profileName, root, os, shell: shellName, steps: plan },
      null,
      2
    )
  );
  process.exit(0);
}

function runShell(command) {
  return new Promise((resolve) => {
    const child = spawn(command, {
      shell: true,
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, TARGET_ROOT: root, LAB_ROOT },
    });
    child.on('error', (err) => {
      console.error(`gate: failed to spawn: ${err.message}`);
      resolve(1);
    });
    child.on('close', (code) => resolve(code ?? 1));
  });
}

function runNodeScript(scriptAbs, extraArgs) {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [scriptAbs, ...extraArgs],
      {
        cwd: root,
        stdio: 'inherit',
        env: { ...process.env, TARGET_ROOT: root, LAB_ROOT },
      }
    );
    child.on('error', (err) => {
      console.error(`gate: failed to spawn node: ${err.message}`);
      resolve(1);
    });
    child.on('close', (code) => resolve(code ?? 1));
  });
}

const hostPlatform =
  process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : 'linux';
const hostArch = process.arch === 'arm64' ? 'arm64' : 'x64';

async function runStep(step) {
  if (step.kind === 'global') {
    const eco = ecosystemFor(customCommand ? 'custom' : profileName);
    const extra = ['--root', root, '--ecosystem', eco];
    if (step.lenient) extra.push('--lenient');
    return runNodeScript(path.join(LAB_ROOT, 'scripts', 'global-suite.mjs'), extra);
  }
  if (step.kind === 'artifact') {
    let code = 0;
    for (const p of step.paths ?? []) {
      const resolved = p
        .replaceAll('{hostPlatform}', hostPlatform)
        .replaceAll('{hostArch}', hostArch);
      const abs = path.join(root, resolved);
      if (fs.existsSync(abs)) {
        console.log(`  ok: ${resolved} exists`);
      } else {
        console.error(`  MISSING: ${resolved}`);
        code = 1;
      }
    }
    return code;
  }
  if (step.kind === 'powershell-smoke') {
    if (smokeCommand) return runShell(fill(smokeCommand));
    const rootFiles = fs.readdirSync(root);
    const legacy = rootFiles.filter((f) => /^Start-.*\.ps1$/i.test(f)).sort();
    const generic = rootFiles.filter((f) => /^app\.ps1$/i.test(f));
    const launchers = [...legacy, ...generic];
    if (launchers.length !== 1) {
      console.error(
        `  expected exactly one launcher (Start-*.ps1 or app.ps1), found ${launchers.length}: ${launchers.join(', ') || '(none)'}`
      );
      return 1;
    }
    return runShell(
      `${shellName} -NoProfile -ExecutionPolicy Bypass -File "${launchers[0]}" -List -Json`
    );
  }
  return runShell(step.command);
}

const legLabel = os ? ` (os: ${os}, shell: ${shellName})` : '';
console.log(`gate — profile ${customCommand ? 'custom' : profileName} against ${root}${legLabel}`);

const results = [];
for (const step of plan) {
  if (step.skipped) {
    console.log(`\n— ${step.name} [${step.id}] SKIPPED (${step.skipReason})`);
    results.push({ id: step.id, status: 'skip' });
    continue;
  }
  // Run-time conditions (files produced by earlier steps, env present now).
  const runtimeReason =
    step.onlyIfFile && !fs.existsSync(path.join(root, step.onlyIfFile))
      ? `missing ${step.onlyIfFile}`
      : step.whenEnv && !process.env[step.whenEnv]
        ? `env ${step.whenEnv} not set (local-only lane)`
        : null;
  if (runtimeReason) {
    console.log(`\n— ${step.name} [${step.id}] SKIPPED (${runtimeReason})`);
    results.push({ id: step.id, status: 'skip' });
    continue;
  }
  console.log(`\n— ${step.name} [${step.id}]`);
  const started = Date.now();
  const code = await runStep(step);
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  const status = code === 0 ? 'pass' : 'FAIL';
  console.log(`— ${step.id}: ${status} (${secs}s)`);
  results.push({ id: step.id, status: code === 0 ? 'pass' : 'fail' });
}

const failed = results.filter((r) => r.status === 'fail');
console.log(
  `\ngate: ${results.filter((r) => r.status === 'pass').length} passed, ` +
    `${failed.length} failed, ${results.filter((r) => r.status === 'skip').length} skipped — ` +
    (failed.length === 0 ? 'PASS' : `FAIL (${failed.map((f) => f.id).join(', ')})`)
);
process.exit(failed.length === 0 ? 0 : 1);
