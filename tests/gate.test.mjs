import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const LAB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GATE = path.join(LAB, 'scripts', 'gate.mjs');
const RESOLVE = path.join(LAB, 'scripts', 'resolve-matrix.mjs');

function run(script, args) {
  const res = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  return { status: res.status, out: `${res.stdout ?? ''}${res.stderr ?? ''}` };
}

function plan(args) {
  const { status, out } = run(GATE, ['--list', '--root', LAB, ...args]);
  assert.equal(status, 0, out);
  return JSON.parse(out);
}

describe('gate plans', () => {
  it('electron profile carries the validation lane set (no packaging)', () => {
    const p = plan(['--profile', 'electron']);
    const ids = p.steps.map((s) => s.id);
    // Native lanes only, validation only: neither build nor package
    // belongs on push/PR (most pushes never ship) — the full
    // build+package gate lives in electron-package, selected by app
    // ci.yml for tag refs only.
    assert.deepEqual(ids, ['install', 'electron', 'global', 'typecheck', 'lint']);
  });

  it('electron-package profile carries the full gate plus packaging', () => {
    const p = plan(['--profile', 'electron-package']);
    assert.deepEqual(
      p.steps.map((s) => s.id),
      ['install', 'electron', 'global', 'typecheck', 'lint', 'build', 'package', 'nsis', 'installer', 'verify-signing']
    );
  });

  it('powershell profile resolves the shell placeholder', () => {
    const p = plan(['--profile', 'powershell', '--shell', 'powershell']);
    const suite = p.steps.find((s) => s.id === 'suite');
    assert.match(suite.command, /^powershell -NoProfile/);
    assert.match(suite.command, /Run-Tests\.ps1/);
  });

  it('custom-command mode keeps the global suite plus the command', () => {
    const p = plan(['--custom-command', 'node scripts/test.mjs']);
    assert.deepEqual(
      p.steps.map((s) => s.id),
      ['global', 'custom']
    );
  });

  it('evaluates onlyIfFile at run time, not plan time', () => {
    // Regression: the installer step's onlyIfFile (build/app/payload)
    // is produced by the earlier package step in the same run, so a
    // plan-time check always skipped it in CI.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-gate-'));
    fs.mkdirSync(path.join(root, 'build', 'app', 'payload'), { recursive: true });
    fs.writeFileSync(path.join(root, 'build', 'app', 'payload', 'placeholder.txt'), 'x');
    fs.mkdirSync(path.join(root, 'scripts', 'build'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'scripts', 'build', 'installer.mjs'),
      "import fs from 'node:fs'; fs.writeFileSync('installer-ran.txt', 'ran');\n"
    );
    // The installer step is also whenEnv-gated (HELIX_CODESIGN_PFX);
    // satisfy it explicitly so the onlyIfFile run-time check is what
    // decides whether the step runs.
    const res = spawnSync(
      process.execPath,
      [GATE, '--profile', 'electron-package', '--root', root, '--os', 'windows-latest', '--only', 'installer'],
      { encoding: 'utf8', env: { ...process.env, HELIX_CODESIGN_PFX: 'test-dummy' } }
    );
    const status = res.status;
    const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
    assert.equal(status, 0, out);
    assert.match(out, /installer: pass/);
    assert.ok(fs.existsSync(path.join(root, 'installer-ran.txt')), 'installer step should have run');
  });

  it('unknown profile is an error', () => {
    const { status, out } = run(GATE, ['--list', '--root', LAB, '--profile', 'nope']);
    assert.notEqual(status, 0);
    assert.match(out, /unknown profile/);
  });
});

describe('resolve-matrix', () => {
  it('electron resolves to windows + ubuntu (macOS decoupled post-publish)', () => {
    const { status, out } = run(RESOLVE, ['--profile', 'electron']);
    assert.equal(status, 0, out);
    const matrix = JSON.parse(out);
    assert.deepEqual(
      matrix.include.map((e) => e.os),
      ['windows-latest', 'ubuntu-latest']
    );
  });

  it('single (custom-command) mode never resolves macOS runners', () => {
    const { status, out } = run(RESOLVE, ['--single']);
    assert.equal(status, 0, out);
    assert.deepEqual(
      JSON.parse(out).include.map((e) => e.os),
      ['windows-latest', 'ubuntu-latest']
    );
  });

  it('explicit macOS os-json is dropped with a warning, never scheduled', () => {
    const { status, out } = run(RESOLVE, ['--single', '--os-json', '["macos-latest","ubuntu-latest"]']);
    assert.equal(status, 0, out);
    assert.deepEqual(JSON.parse(out.split('\n')[0]).include.map((e) => e.os), ['ubuntu-latest']);
    assert.match(out, /never consumes macOS runners/);
  });

  it('electron-package resolves without any macOS leg', () => {
    const { status, out } = run(RESOLVE, ['--profile', 'electron-package']);
    assert.equal(status, 0, out);
    const oses = JSON.parse(out).include.map((e) => e.os);
    assert.ok(oses.every((os) => !os.startsWith('macos')), oses.join(','));
  });

  it('powershell resolves to windows × both shells', () => {
    const { status, out } = run(RESOLVE, ['--profile', 'powershell']);
    assert.equal(status, 0, out);
    const matrix = JSON.parse(out);
    assert.deepEqual(matrix.include, [
      { os: 'windows-latest', shell: 'powershell' },
      { os: 'windows-latest', shell: 'pwsh' },
    ]);
  });

  it('none resolves to a single ubuntu leg', () => {
    const { status, out } = run(RESOLVE, ['--profile', 'none']);
    assert.equal(status, 0, out);
    assert.deepEqual(JSON.parse(out).include, [{ os: 'ubuntu-latest' }]);
  });
});
