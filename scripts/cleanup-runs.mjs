/**
 * Org cleanup sweep — deletes SUPERSEDED failed/cancelled workflow runs
 * across every org project. Owned by the lab (shared infrastructure):
 * per-repo cleanup workflows are retired; this daily sweep replaces them.
 *
 * Rules:
 *   - Only completed runs with a failure-class conclusion are eligible
 *     (failure, cancelled, timed_out, startup_failure, action_required).
 *   - A run is SUPERSEDED only when a newer run of the same workflow on
 *     the same branch exists. The newest run of every workflow+branch
 *     group is ALWAYS preserved (it is the current signal, even when it
 *     failed) — so a repo whose latest failure is still the newest run
 *     keeps it until a successor run replaces it.
 *   - Repos with nothing to delete are skipped silently (one log line).
 *   - The currently executing sweep run is never deleted.
 *
 * Usage:
 *   node scripts/cleanup-runs.mjs [--dry-run] [--repo <slug>]
 * Env: GH_TOKEN (required for real deletes), DRY_RUN=true preview-only,
 *      CURRENT_RUN_ID to exclude the invoking run.
 * Exit code is non-zero when any deletion call fails.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TARGET_CONCLUSIONS = new Set([
  'failure',
  'cancelled',
  'timed_out',
  'startup_failure',
  'action_required',
]);

/**
 * Pure selection core (unit-tested): given a repo's workflow runs,
 * return the superseded failure-class runs eligible for deletion.
 * `runs` items need: id, status, conclusion, head_branch, workflow_id,
 * created_at. Group key is workflow_id + head_branch; the newest run
 * (max created_at, tie-broken by max id) of each group is preserved.
 */
export function selectTargets(runs, currentRunId = 0) {
  const latestByGroup = new Map();
  for (const run of runs) {
    const key = `${run.workflow_id ?? run.name}::${run.head_branch}`;
    const prev = latestByGroup.get(key);
    if (
      !prev ||
      String(run.created_at) > String(prev.created_at) ||
      (run.created_at === prev.created_at && Number(run.id) > Number(prev.id))
    ) {
      latestByGroup.set(key, run);
    }
  }
  return runs.filter((run) => {
    if (Number(run.id) === Number(currentRunId)) return false;
    if (run.status !== 'completed') return false;
    if (!TARGET_CONCLUSIONS.has(run.conclusion)) return false;
    const key = `${run.workflow_id ?? run.name}::${run.head_branch}`;
    return latestByGroup.get(key)?.id !== run.id;
  });
}

function ghJson(args) {
  const raw = execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(raw);
}

function listRuns(slug) {
  const pages = ghJson(['api', '--paginate', '--slurp', `repos/${slug}/actions/runs?per_page=100`]);
  return pages.flatMap((p) => p.workflow_runs || []);
}

function deleteRun(slug, id) {
  execFileSync('gh', ['api', '-X', 'DELETE', `repos/${slug}/actions/runs/${id}`], { stdio: 'pipe' });
}

export function main(argv = process.argv.slice(2), env = process.env) {
  const dryRun = argv.includes('--dry-run') || env.DRY_RUN === 'true';
  const repoIdx = argv.indexOf('--repo');
  const onlyRepo = repoIdx >= 0 ? argv[repoIdx + 1] : null;
  const currentRunId = Number(env.CURRENT_RUN_ID || 0);

  const labRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const projects = JSON.parse(
    fs.readFileSync(path.join(labRoot, 'scripts', 'org-projects.json'), 'utf8'),
  ).projects;
  const slugs = projects
    .map((p) => p.slug)
    .filter((slug) => !onlyRepo || slug === onlyRepo);

  let totalDeleted = 0;
  let totalFailed = 0;
  let totalWouldDelete = 0;
  for (const slug of slugs) {
    let runs;
    try {
      runs = listRuns(slug);
    } catch (err) {
      totalFailed += 1;
      console.error(`[ERROR] ${slug}: could not list runs (${err.message})`);
      continue;
    }
    const targets = selectTargets(runs, currentRunId);
    if (targets.length === 0) {
      console.log(`${slug}: scanned ${runs.length} run(s) — nothing superseded to delete, skipped`);
      continue;
    }
    console.log(
      `${slug}: scanned ${runs.length} run(s) — ${targets.length} superseded failure-class run(s)${dryRun ? ' (dry-run)' : ''}`,
    );
    for (const run of targets) {
      const label = `#${run.id} [${run.conclusion}] "${run.name}" (${run.head_branch}, ${run.created_at})`;
      if (dryRun) {
        console.log(`  [DRY-RUN] would delete ${label}`);
        totalWouldDelete += 1;
        continue;
      }
      try {
        deleteRun(slug, run.id);
        totalDeleted += 1;
        console.log(`  [DELETED] ${label}`);
      } catch (err) {
        totalFailed += 1;
        console.error(`  [FAILED]  ${label}: ${err.message}`);
      }
    }
  }
  console.log(
    `Summary: deleted=${totalDeleted}, would_delete=${totalWouldDelete}, failures=${totalFailed}, dry_run=${dryRun}`,
  );
  return totalFailed > 0 ? 1 : 0;
}

const invokedAsScript =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedAsScript) {
  process.exit(main());
}
