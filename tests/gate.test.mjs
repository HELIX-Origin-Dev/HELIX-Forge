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

  it('electron-package is not a test profile (packaging lives in packaging-build.yml)', () => {
    const { status, out } = run(GATE, ['--list', '--root', LAB, '--profile', 'electron-package']);
    assert.notEqual(status, 0);
    assert.match(out, /unknown profile/);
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
    // The electron install step is onlyIfFile-gated on package-lock.json;
    // the gate must evaluate that at run time (present -> runs, absent -> skips).
    const mk = (withLock) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-gate-'));
      fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'demo', version: '1.0.0' }));
      if (withLock) fs.writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify({ name: 'demo', version: '1.0.0', lockfileVersion: 3, packages: { '': { name: 'demo', version: '1.0.0' } } }));
      return root;
    };
    const runOnly = (root) => spawnSync(process.execPath, [GATE, '--profile', 'electron', '--root', root, '--os', 'windows-latest', '--only', 'install'], { encoding: 'utf8' });
    const withLock = runOnly(mk(true));
    assert.equal(withLock.status, 0, `${withLock.stdout ?? ''}${withLock.stderr ?? ''}`);
    assert.match(`${withLock.stdout ?? ''}${withLock.stderr ?? ''}`, /install: pass/);
    const withoutLock = runOnly(mk(false));
    assert.equal(withoutLock.status, 0, `${withoutLock.stdout ?? ''}${withoutLock.stderr ?? ''}`);
    assert.match(`${withoutLock.stdout ?? ''}${withoutLock.stderr ?? ''}`, /\[install\] SKIPPED \(missing package-lock\.json\)/);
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

  it('electron-package is unknown to resolve-matrix (test suite never packages)', () => {
    const { status, out } = run(RESOLVE, ['--profile', 'electron-package']);
    assert.notEqual(status, 0);
    assert.match(out, /unknown profile/);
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
