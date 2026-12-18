import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const LAB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const BENCH = path.join(LAB, 'tests', 'shared', 'modules', 'bench.mjs');

describe('bench runner', () => {
  it('lists portal-build benchmark for the lab repository', () => {
    const res = spawnSync(process.execPath, [BENCH, '--root', LAB, '--list'], { encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    const data = JSON.parse(res.stdout);
    assert.ok(data.benchmarks.some((b) => b.id === 'portal-build'));
  });

  it('runs portal-build benchmark cleanly with JSON output', () => {
    const res = spawnSync(process.execPath, [BENCH, '--root', LAB, '--only', 'portal-build', '--json'], {
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
    const data = JSON.parse(res.stdout);
    assert.equal(data.failed, 0);
    assert.equal(data.results.length, 1);
    assert.equal(data.results[0].id, 'portal-build');
    assert.equal(data.results[0].ok, true);
    assert.equal(data.results[0].metrics.hasProseTableWrap, true);
    assert.equal(data.results[0].metrics.badCiTableWrap, false);
  });
});
