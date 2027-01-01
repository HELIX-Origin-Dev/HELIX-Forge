#!/usr/bin/env node
/**
 * Org-wide hourly retry guard (owned by helix-forge, same pattern as
 * cleanup-runs.mjs).
 *
 * Watches every project in .github/workflows/config.json for release.yml or
 * pre-release.yml runs whose immediate bounded auto-retry (3 attempts) ALL
 * hit runner-capacity cancellations (`cancelled`). When 3+ consecutive
 * cancelled attempts are detected with no newer successful run and no genuine
 * failure, dispatches one fresh run with `attempt=1`.
 *
 * Usage:
 *   node scripts/release-retry-guard.mjs [--dry-run] [--repo <slug>]
 * Env:
 *   GH_TOKEN (required for dispatches), DRY_RUN=true for preview-only.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const WATCHED_WORKFLOWS = new Set(['release.yml', 'pre-release.yml']);
export const EXHAUSTED_ATTEMPTS = 3;

function ghJson(args) {
  const raw = execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  return JSON.parse(raw);
}

function listRecentRuns(slug) {
  const data = ghJson(['api', `repos/${slug}/actions/runs?per_page=40`]);
  return Array.isArray(data.workflow_runs) ? data.workflow_runs : [];
}

function extractTagFromTitle(title) {
  const m = String(title || '').match(/\b(v\d+\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?)\b/);
  return m ? m[1] : '';
}

function workflowFileFromPath(wfPath) {
  return path.posix.basename(String(wfPath || ''));
}

/**
 * Pure detector (unit-testable): returns one retry candidate per
 * (workflowFile, targetRef) where the latest `EXHAUSTED_ATTEMPTS` consecutive
 * completed runs are all `cancelled` (no in-progress run, no newer success or
 * genuine failure).
 */
export function findExhaustedRetries(runs, exhaustedThreshold = EXHAUSTED_ATTEMPTS) {
  const byGroup = new Map();
  for (const run of runs || []) {
    const wfFile = workflowFileFromPath(run.path);
    if (!WATCHED_WORKFLOWS.has(wfFile)) continue;
    const tag = extractTagFromTitle(run.display_title) || run.head_branch || '';
    if (!tag) continue;
    const key = `${wfFile}::${tag}`;
    if (!byGroup.has(key)) byGroup.set(key, { wfFile, tag, runs: [] });
    byGroup.get(key).runs.push(run);
  }

  const candidates = [];
  for (const group of byGroup.values()) {
    group.runs.sort(
      (a, b) => Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0)
    );
    // Do not overlap with an active/queued run.
    if (group.runs.some((r) => r.status === 'queued' || r.status === 'in_progress')) {
      continue;
    }
    const completed = group.runs.filter((r) => r.status === 'completed');
    if (completed.length < exhaustedThreshold) continue;

    // Count consecutive cancelled runs at the head of this group's history.
    let consecutiveCancelled = 0;
    for (const r of completed) {
      if (r.conclusion === 'cancelled') consecutiveCancelled += 1;
      else break;
    }
    if (consecutiveCancelled >= exhaustedThreshold) {
      candidates.push({
        workflow: group.wfFile,
        tag: group.tag,
        skippedAttempts: consecutiveCancelled,
        latestRunId: completed[0].id,
      });
    }
  }
  return candidates;
}

export function main(argv = process.argv.slice(2), env = process.env) {
  const dryRun = argv.includes('--dry-run') || env.DRY_RUN === 'true';
  const repoIdx = argv.indexOf('--repo');
  const onlyRepo = repoIdx >= 0 ? argv[repoIdx + 1] : null;

  const labRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const config = JSON.parse(
    fs.readFileSync(path.join(labRoot, '.github', 'workflows', 'config.json'), 'utf8')
  );
  const githubOrg = String(config.defaults?.githubOrg || 'HELIX-Origin-Dev').trim();
  const slugs = (config.projects || [])
    .map((p) => String(p.slug || '').trim())
    .filter((s) => s.startsWith(`${githubOrg}/`) && s.split('/').length === 2)
    .filter((s) => !onlyRepo || s === onlyRepo);

  let dispatched = 0;
  let errors = 0;

  for (const slug of slugs) {
    let runs;
    try {
      runs = listRecentRuns(slug);
    } catch (err) {
      errors += 1;
      console.error(`[ERROR] ${slug}: could not list runs (${err.message})`);
      continue;
    }
    const candidates = findExhaustedRetries(runs);
    if (candidates.length === 0) {
      console.log(`${slug}: no exhausted cancelled release/pre-release retries`);
      continue;
    }
    for (const item of candidates) {
      const label = `${slug} ${item.workflow} tag=${item.tag} (consecutive_cancelled=${item.skippedAttempts}, latest=#${item.latestRunId})`;
      if (dryRun) {
        console.log(`[DRY-RUN] would re-dispatch ${label}`);
        continue;
      }
      try {
        const args = [
          'workflow', 'run', item.workflow,
          '--repo', slug,
          '--ref', 'main',
        ];
        if (item.workflow === 'pre-release.yml') {
          args.push('-f', `tag=${item.tag}`, '-f', 'attempt=1');
        } else {
          if (item.tag.includes('-rc.')) {
            args.push('-f', `rc_tag=${item.tag}`, '-f', 'attempt=1');
          } else {
            args.push('-f', `tag=${item.tag}`, '-f', 'attempt=1');
          }
        }
        execFileSync('gh', args, { stdio: 'inherit' });
        dispatched += 1;
        console.log(`[DISPATCHED] ${label}`);
      } catch (err) {
        errors += 1;
        console.error(`[FAILED] ${label}: ${err.message}`);
      }
    }
  }

  console.log(`Summary: dispatched=${dispatched}, errors=${errors}, dry_run=${dryRun}`);
  return errors > 0 ? 1 : 0;
}

const invokedAsScript =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedAsScript) {
  process.exit(main());
}
