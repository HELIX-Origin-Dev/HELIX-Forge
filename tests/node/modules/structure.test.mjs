import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { loadProfiles } from '../../shared/core/profiles.mjs';

const LAB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

describe('modular test framework structure', () => {
  it('houses node, electron, and powershell frameworks plus shared layer cleanly', () => {
    for (const fw of ['node', 'electron', 'powershell']) {
      for (const dir of ['config', 'core', 'helpers', 'modules', 'profiles', 'shared', 'utilities']) {
        assert.ok(fs.existsSync(path.join(LAB, 'tests', fw, dir)), `missing tests/${fw}/${dir}`);
      }
      assert.ok(fs.existsSync(path.join(LAB, 'tests', fw, 'test.mjs')), `missing tests/${fw}/test.mjs`);
    }
    assert.ok(fs.existsSync(path.join(LAB, 'tests', 'powershell', 'test.ps1')));
    for (const dir of ['config', 'core', 'helpers', 'modules', 'profiles', 'utilities']) {
      assert.ok(fs.existsSync(path.join(LAB, 'tests', 'shared', dir)), `missing tests/shared/${dir}`);
    }
    for (const rel of [
      'tests/shared/core/audit.mjs',
      'tests/shared/core/gate.mjs',
      'tests/shared/core/matrix.mjs',
      'tests/shared/helpers/repo.mjs',
      'tests/shared/modules/standards.mjs',
      'tests/shared/modules/metadata.mjs',
      'tests/shared/modules/workflows.mjs',
      'tests/shared/modules/secrets.mjs',
      'tests/shared/modules/scripts.mjs',
      'tests/shared/modules/hub.mjs',
      'tests/shared/modules/markdown.mjs',
      'scripts/format-md.mjs',
      'tests/electron/modules/audit.mjs',
      'tests/electron/modules/installer.mjs',
      'tests/powershell/modules/audit.mjs',
      'tests/powershell/helpers/check.ps1',
    ]) {
      assert.ok(fs.existsSync(path.join(LAB, rel)), `missing ${rel}`);
    }
  });

  it('loads merged framework profiles cleanly', () => {
    const { profiles } = loadProfiles();
    assert.deepEqual(Object.keys(profiles).sort(), ['electron', 'node', 'none', 'powershell', 'tauri']);
  });

  it('supports per-framework entrypoint --list resolution', () => {
    for (const fw of ['node', 'electron', 'powershell']) {
      const entry = path.join(LAB, 'tests', fw, 'test.mjs');
      const res = spawnSync(process.execPath, [entry, '--root', LAB, '--list'], { encoding: 'utf8' });
      assert.equal(res.status, 0, `${fw}: ${res.stderr}`);
      const parsed = JSON.parse(res.stdout);
      assert.equal(parsed.profile, fw);
      assert.ok(Array.isArray(parsed.steps) && parsed.steps.length > 0);
    }
  });
});
