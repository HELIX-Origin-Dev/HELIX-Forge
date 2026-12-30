import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { filterSlugs, selectTargets } from '../../../scripts/cleanup-runs.mjs';

const run = (id, workflow_id, head_branch, status, conclusion, created_at) => ({
  id,
  workflow_id,
  head_branch,
  status,
  conclusion,
  created_at,
  name: `wf-${workflow_id}`,
});

// Fixed clock inside the fixtures' week so the age rule stays inert
// unless a test opts into it explicitly.
const NOW = Date.parse('2026-01-05T00:00:00Z');
const OPTS = { now: NOW };

describe('cleanup-runs selection', () => {
  it('deletes only superseded failure-class runs, preserving the newest per workflow+branch', () => {
    const runs = [
      run(1, 10, 'main', 'completed', 'failure', '2026-01-01T00:00:00Z'),
      run(2, 10, 'main', 'completed', 'cancelled', '2026-01-02T00:00:00Z'),
      run(3, 10, 'main', 'completed', 'success', '2026-01-03T00:00:00Z'),
      run(4, 10, 'main', 'completed', 'failure', '2026-01-04T00:00:00Z'),
    ];
    // 4 is the newest main run for wf 10 (kept despite failure);
    // 1 and 2 are superseded failures; 3 is success.
    assert.deepEqual(selectTargets(runs, 0, OPTS).map((r) => r.id), [1, 2]);
  });

  it('keeps a sole failed run (nothing supersedes it)', () => {
    const runs = [run(7, 10, 'main', 'completed', 'failure', '2026-01-01T00:00:00Z')];
    assert.deepEqual(selectTargets(runs, 0, OPTS), []);
  });

  it('groups by branch: a newer run on another branch does not supersede', () => {
    const runs = [
      run(1, 10, 'feature', 'completed', 'failure', '2026-01-01T00:00:00Z'),
      run(2, 10, 'main', 'completed', 'success', '2026-01-02T00:00:00Z'),
    ];
    assert.deepEqual(selectTargets(runs, 0, OPTS), []);
  });

  it('never targets in-progress, successful, or the current run', () => {
    const runs = [
      run(1, 10, 'main', 'completed', 'failure', '2026-01-01T00:00:00Z'),
      run(2, 10, 'main', 'in_progress', null, '2026-01-02T00:00:00Z'),
      run(3, 10, 'main', 'completed', 'cancelled', '2026-01-03T00:00:00Z'),
    ];
    assert.deepEqual(selectTargets(runs, 1, OPTS).map((r) => r.id), []);
    assert.deepEqual(selectTargets(runs, 0, OPTS).map((r) => r.id), [1]);
  });

  it('targets startup_failure/action_required/timed_out when superseded', () => {
    const runs = [
      run(1, 10, 'main', 'completed', 'startup_failure', '2026-01-01T00:00:00Z'),
      run(2, 10, 'main', 'completed', 'timed_out', '2026-01-02T00:00:00Z'),
      run(3, 10, 'main', 'completed', 'action_required', '2026-01-03T00:00:00Z'),
      run(4, 10, 'main', 'completed', 'success', '2026-01-04T00:00:00Z'),
    ];
    assert.deepEqual(selectTargets(runs, 0, OPTS).map((r) => r.id), [1, 2, 3]);
  });

  it('targets newest-in-group runs of retired workflows', () => {
    const runs = [
      run(1, 10, 'main', 'completed', 'failure', '2026-01-04T00:00:00Z'),
      run(2, 99, 'main', 'completed', 'cancelled', '2026-01-04T00:00:00Z'),
      run(3, 99, 'main', 'completed', 'failure', '2026-01-03T00:00:00Z'),
    ];
    // wf 99 is retired (not in active list): both its runs go, even the
    // newest; wf 10's sole failure stays (recent + active + newest).
    assert.deepEqual(
      selectTargets(runs, 0, { ...OPTS, activeWorkflowIds: [10] }).map((r) => r.id),
      [2, 3]
    );
  });

  it('filterSlugs returns the shared projects registry and honors an explicit --repo', () => {
    const all = [
      'HELIX-Origin-Dev/NH-Reader',
      'HELIX-Origin-Dev/Taurifier',
      'HELIX-Origin-Dev/HELIX-Forge',
      'HELIX-Origin-Dev/LZ-Launcher',
    ];
    assert.deepEqual(filterSlugs(all), all);
    assert.deepEqual(filterSlugs(all, 'HELIX-Origin-Dev/NH-Reader'), ['HELIX-Origin-Dev/NH-Reader']);
    assert.deepEqual(filterSlugs(all, 'HELIX-Origin-Dev/nope'), []);
  });

  it('includeAllCancelled clears every cancelled run but keeps newest failures and the current run', () => {
    const runs = [
      run(1, 10, 'main', 'completed', 'cancelled', '2026-01-01T00:00:00Z'),
      run(2, 10, 'main', 'completed', 'failure', '2026-01-02T00:00:00Z'),
      run(3, 10, 'main', 'completed', 'cancelled', '2026-01-03T00:00:00Z'),
    ];
    // Default: newest (3, cancelled) is preserved as current signal;
    // 1 and 2 are superseded. Failure runs stay superseded-only.
    assert.deepEqual(selectTargets(runs, 0, OPTS).map((r) => r.id), [1, 2]);
    // All-cancelled: run 3 goes too despite being newest-in-group.
    assert.deepEqual(
      selectTargets(runs, 0, { ...OPTS, includeAllCancelled: true }).map((r) => r.id),
      [1, 2, 3]
    );
    // The currently executing run is never deleted, even in all mode.
    assert.deepEqual(
      selectTargets(runs, 3, { ...OPTS, includeAllCancelled: true }).map((r) => r.id),
      [1, 2]
    );
    // A newest failure is still preserved in all-cancelled mode.
    const failOnly = [run(9, 10, 'main', 'completed', 'failure', '2026-01-01T00:00:00Z')];
    assert.deepEqual(selectTargets(failOnly, 0, { ...OPTS, includeAllCancelled: true }), []);
  });

  it('always targets skipped runs, even newest-in-group, without all-cancelled', () => {
    const runs = [
      run(1, 10, 'main', 'completed', 'failure', '2026-01-01T00:00:00Z'),
      run(2, 10, 'main', 'completed', 'skipped', '2026-01-02T00:00:00Z'),
      run(3, 10, 'main', 'completed', 'skipped', '2026-01-03T00:00:00Z'),
    ];
    // Skipped carries no signal: both go even though 3 is newest.
    // The superseded failure (1) goes too; no flag needed.
    assert.deepEqual(selectTargets(runs, 0, OPTS).map((r) => r.id), [1, 2, 3]);
    // A sole newest skipped run is still targeted; a sole newest
    // failure without the flag is still preserved.
    assert.deepEqual(
      selectTargets([run(9, 10, 'main', 'completed', 'skipped', '2026-01-01T00:00:00Z')], 0, OPTS).map((r) => r.id),
      [9]
    );
  });

  it('targets newest-in-group runs older than the max age', () => {
    const runs = [run(7, 10, 'main', 'completed', 'failure', '2026-01-01T00:00:00Z')];
    const later = Date.parse('2026-01-20T00:00:00Z');
    assert.deepEqual(selectTargets(runs, 0, { now: later }).map((r) => r.id), [7]);
    // Same run inside the age window is still kept.
    assert.deepEqual(selectTargets(runs, 0, OPTS), []);
  });
});
