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
  it('electron profile carries the full lane set', () => {
    const p = plan(['--profile', 'electron']);
    const ids = p.steps.map((s) => s.id);
    // Native lanes only: the retired tests/run.mjs lanes (unit/scripts)
    // and the build/release artifact step are gone (custom packagers
    // emit build/app/payload; the payload package step is the proof).
    // CI is the single packaging run per commit: the release workflow
    // reuses these artifacts by SHA instead of packaging again.
    assert.deepEqual(ids, ['install', 'electron', 'global', 'typecheck', 'lint', 'build', 'package', 'nsis', 'installer', 'verify-signing']);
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
    const { status, out } = run(GATE, [
      '--profile', 'electron', '--root', root, '--os', 'windows-latest', '--only', 'installer',
    ]);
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
  it('electron resolves to the three desktop OSes', () => {
    const { status, out } = run(RESOLVE, ['--profile', 'electron']);
    assert.equal(status, 0, out);
    const matrix = JSON.parse(out);
    assert.deepEqual(
      matrix.include.map((e) => e.os),
      ['windows-latest', 'ubuntu-latest', 'macos-latest']
    );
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
