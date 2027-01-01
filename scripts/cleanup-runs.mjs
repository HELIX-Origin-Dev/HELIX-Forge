/**
 * Org cleanup sweep — deletes SUPERSEDED failed/cancelled workflow runs
 * across every org project. Owned by the lab (shared infrastructure):
 * per-repo cleanup workflows are retired; this daily sweep replaces them.
 *
 * Rules:
 *   - Only completed runs with a failure-class conclusion are eligible
 *     (failure, cancelled, timed_out, startup_failure, action_required).
 *   - A run is SUPERSEDED when a newer run of the same workflow on the
 *     same branch exists. The newest run of every workflow+branch group
 *     is preserved as the current signal — UNTIL one of the two escape
 *     hatches below applies (both exist because tag groups and deleted
 *     workflows can never produce a successor run):
 *   - RETIRED WORKFLOWS: runs whose workflow_id is no longer in the
 *     repo's active workflow list are always eligible (no successor can
 *     ever arrive).
 *   - AGE: failure-class runs older than MAX_AGE_DAYS (7) are eligible
 *     even when newest-in-group (a weeks-old newest failure is history,
 *     not signal).
 *   - ALL CANCELLED: with --all-cancelled / ALL_CANCELLED=true,
 *     EVERY completed cancelled run is eligible regardless of
 *     superseded/newest/group state (the current run is still
 *     never deleted). The daily scheduled sweep always enables
 *     this; manual dispatch defaults to superseded-only unless
 *     scope=all.
 *   - SKIPPED ALWAYS: skipped runs carry no signal and are ALWAYS
 *     eligible (even newest-in-group) — superseded grouping applies
 *     to failure-class conclusions only, never to skipped.
 *   - Repos with nothing to delete are skipped silently (one log line).
 *   - The currently executing sweep run is never deleted.
 *
 * Repo set: the shared registry in .github/workflows/config.json
 * (`projects` — the one list every lab sweep/scan reads; add or
 * remove a project there only). The config's neverDelete list is
 * deletion protection for the archived-repo deleter only and does
 * NOT exclude repos from this sweep.
 *
 * Usage:
 *   node scripts/cleanup-runs.mjs [--dry-run] [--all-cancelled] [--repo <slug>]
 * Env: GH_TOKEN (required for real deletes), DRY_RUN=true preview-only,
 *      ALL_CANCELLED=true clears every cancelled run (manual only),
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
  'skipped',
  'timed_out',
  'startup_failure',
  'action_required',
]);

export const MAX_AGE_DAYS = 7;

/**
 * Pure selection core (unit-tested): given a repo's workflow runs,
 * return the failure-class runs eligible for deletion. `runs` items
 * need: id, status, conclusion, head_branch, workflow_id, created_at.
 * Group key is workflow_id + head_branch; the newest run (max
 * created_at, tie-broken by max id) of each group is preserved UNLESS
 * its workflow is retired (not in options.activeWorkflowIds) or it is
 * older than options.maxAgeDays (default MAX_AGE_DAYS) relative to
 * options.now (default Date.now()).
 */
export function selectTargets(runs, currentRunId = 0, options = {}) {
  const now = options.now ?? Date.now();
  const maxAgeDays = options.maxAgeDays ?? MAX_AGE_DAYS;
  const activeWorkflowIds = options.activeWorkflowIds
    ? new Set([...options.activeWorkflowIds].map(Number))
    : null;
  const ageCutoff = now - maxAgeDays * 24 * 60 * 60 * 1000;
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
    if (run.conclusion === 'skipped') return true;
    if (options.includeAllCancelled && run.conclusion === 'cancelled') return true;
    if (activeWorkflowIds && run.workflow_id != null && !activeWorkflowIds.has(Number(run.workflow_id))) {
      return true; // retired workflow: no successor can ever arrive
    }
    const created = Date.parse(run.created_at);
    if (!Number.isNaN(created) && created < ageCutoff) return true; // aged out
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

function listActiveWorkflowIds(slug) {
  const pages = ghJson(['api', '--paginate', '--slurp', `repos/${slug}/actions/workflows?per_page=100`]);
  return pages
    .flatMap((p) => p.workflows || [])
    .filter((w) => !w.state || w.state === 'active')
    .map((w) => w.id);
}

function deleteRun(slug, id) {
  execFileSync('gh', ['api', '-X', 'DELETE', `repos/${slug}/actions/runs/${id}`], { stdio: 'pipe' });
}

/** Pure repo-set selection (unit-tested): the shared config's
 * project slugs, optionally narrowed to one explicit slug. */
export function filterSlugs(allSlugs, onlyRepo = null) {
  const kept = allSlugs || [];
  return onlyRepo ? kept.filter((s) => s === onlyRepo) : [...kept];
}

export function main(argv = process.argv.slice(2), env = process.env) {
  const dryRun = argv.includes('--dry-run') || env.DRY_RUN === 'true';
  const allCancelled = argv.includes('--all-cancelled') || env.ALL_CANCELLED === 'true';
  const repoIdx = argv.indexOf('--repo');
  const onlyRepo = repoIdx >= 0 ? argv[repoIdx + 1] : null;
  const currentRunId = Number(env.CURRENT_RUN_ID || 0);

  const labRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const config = JSON.parse(
    fs.readFileSync(path.join(labRoot, '.github', 'workflows', 'config.json'), 'utf8'),
  );
  const projects = config.projects;
  if (!Array.isArray(projects) || projects.length === 0) {
    throw new Error('shared config.json has no projects registry — refusing to sweep an empty set');
  }
  const githubOrg = String(config.defaults?.githubOrg || 'HELIX-Origin-Dev').trim();
  const githubSlugs = projects
    .map((p) => String(p.slug || '').trim())
    .filter((s) => s.startsWith(`${githubOrg}/`) && s.split('/').length === 2);
  const slugs = filterSlugs(githubSlugs, onlyRepo);
  if (onlyRepo && slugs.length === 0) {
    throw new Error(`no project '${onlyRepo}' in shared config.json projects`);
  }
  console.log(`Repo set: ${slugs.length} repo(s) swept (shared config.json projects)`);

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
    let activeWorkflowIds = null;
    try {
      activeWorkflowIds = listActiveWorkflowIds(slug);
    } catch (err) {
      console.error(`[WARN] ${slug}: could not list active workflows (${err.message}) — retired-workflow rule skipped`);
    }
    const targets = selectTargets(runs, currentRunId, { activeWorkflowIds, includeAllCancelled: allCancelled });
    if (targets.length === 0) {
      console.log(
        allCancelled
          ? `${slug}: scanned ${runs.length} run(s) — no cancelled runs found, skipped`
          : `${slug}: scanned ${runs.length} run(s) — nothing superseded to delete, skipped`,
      );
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
    `Summary: deleted=${totalDeleted}, would_delete=${totalWouldDelete}, failures=${totalFailed}, dry_run=${dryRun}, all_cancelled=${allCancelled}`,
  );
  return totalFailed > 0 ? 1 : 0;
}

const invokedAsScript =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedAsScript) {
  process.exit(main());
}
