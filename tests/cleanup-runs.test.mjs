import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { selectTargets } from '../scripts/cleanup-runs.mjs';

const run = (id, workflow_id, head_branch, status, conclusion, created_at) => ({
  id,
  workflow_id,
  head_branch,
  status,
  conclusion,
  created_at,
  name: `wf-${workflow_id}`,
});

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
    assert.deepEqual(selectTargets(runs).map((r) => r.id), [1, 2]);
  });

  it('keeps a sole failed run (nothing supersedes it)', () => {
    const runs = [run(7, 10, 'main', 'completed', 'failure', '2026-01-01T00:00:00Z')];
    assert.deepEqual(selectTargets(runs), []);
  });

  it('groups by branch: a newer run on another branch does not supersede', () => {
    const runs = [
      run(1, 10, 'feature', 'completed', 'failure', '2026-01-01T00:00:00Z'),
      run(2, 10, 'main', 'completed', 'success', '2026-01-02T00:00:00Z'),
    ];
    assert.deepEqual(selectTargets(runs), []);
  });

  it('never targets in-progress, successful, or the current run', () => {
    const runs = [
      run(1, 10, 'main', 'completed', 'failure', '2026-01-01T00:00:00Z'),
      run(2, 10, 'main', 'in_progress', null, '2026-01-02T00:00:00Z'),
      run(3, 10, 'main', 'completed', 'cancelled', '2026-01-03T00:00:00Z'),
    ];
    assert.deepEqual(selectTargets(runs, 1).map((r) => r.id), []);
    assert.deepEqual(selectTargets(runs).map((r) => r.id), [1]);
  });

  it('targets startup_failure/action_required/timed_out when superseded', () => {
    const runs = [
      run(1, 10, 'main', 'completed', 'startup_failure', '2026-01-01T00:00:00Z'),
      run(2, 10, 'main', 'completed', 'timed_out', '2026-01-02T00:00:00Z'),
      run(3, 10, 'main', 'completed', 'action_required', '2026-01-03T00:00:00Z'),
      run(4, 10, 'main', 'completed', 'success', '2026-01-04T00:00:00Z'),
    ];
    assert.deepEqual(selectTargets(runs).map((r) => r.id), [1, 2, 3]);
  });
});
