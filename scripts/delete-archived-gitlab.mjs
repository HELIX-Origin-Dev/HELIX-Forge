#!/usr/bin/env node
/**
 * Fail-closed deletion of archived GitLab group projects listed under
 * `defaults.gitlabRootGroup` in .github/workflows/config.json.
 *
 * Safety gates:
 *   1. Refuses to run if config.json is missing/unparseable/empty.
 *   2. Never deletes any project whose `projects[]` entry has `protected: true`.
 *   3. Skips projects already scheduled for deletion (`marked_for_deletion_on`).
 *   4. Re-verifies `archived === true` twice immediately before DELETE
 *      (once by numeric ID, once by URL-encoded `path_with_namespace`).
 *   5. Honors `--dry-run` (logs planned deletions without mutating).
 */
import fs from 'node:fs';
import path from 'node:path';

const API_BASE = 'https://gitlab.com/api/v4';
const args = new Set(process.argv.slice(2));
const isDryRun = args.has('--dry-run') || process.env.DRY_RUN === 'true';
const configPath = path.resolve(process.env.CONFIG_FILE || '.github/workflows/config.json');
const token = (process.env.GL_PAT_TOKEN || '').trim();
const summaryFile = process.env.GITHUB_STEP_SUMMARY || '';

function appendSummary(line) {
  if (summaryFile) fs.appendFileSync(summaryFile, `${line}\n`, 'utf8');
}

async function api(method, endpoint) {
  const res = await fetch(`${API_BASE}/${endpoint}`, {
    method,
    headers: {
      'PRIVATE-TOKEN': token,
      'User-Agent': 'helix-forge-delete-archived',
    },
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, ok: res.ok, json, text };
}

async function listArchivedProjects(rootGroup) {
  const results = [];
  let page = 1;
  while (page <= 10) {
    const enc = encodeURIComponent(rootGroup);
    const res = await api(
      'GET',
      `groups/${enc}/projects?include_subgroups=true&archived=true&per_page=100&page=${page}`,
    );
    if (!res.ok || !Array.isArray(res.json)) {
      throw new Error(`Failed listing archived projects (HTTP ${res.status}): ${res.text.slice(0, 200)}`);
    }
    results.push(...res.json);
    if (res.json.length < 100) break;
    page++;
  }
  return results;
}

async function main() {
  if (!token) {
    throw new Error('GL_PAT_TOKEN is missing or empty — cannot inspect/delete GitLab repos.');
  }
  if (!fs.existsSync(configPath)) {
    throw new Error(`${configPath} missing — refusing to run (fail-closed).`);
  }
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  if (!Array.isArray(config.projects) || config.projects.length === 0) {
    throw new Error(`${configPath} projects[] missing or empty — refusing to run (fail-closed).`);
  }

  const rootGroup = String(config.defaults?.gitlabRootGroup || 'HELIX-Origin').trim();
  const protectedSlugs = new Set(
    config.projects
      .filter((p) => p && p.protected === true && typeof p.slug === 'string')
      .map((p) => p.slug.toLowerCase()),
  );

  const archived = await listArchivedProjects(rootGroup);
  const candidates = archived.filter((p) => !p.marked_for_deletion_on);
  if (candidates.length === 0) {
    console.log('No archived GitLab repositories pending deletion — skipping silently.');
    return;
  }

  appendSummary('');
  appendSummary('## 🗑️ Archived GitLab repository deletion');
  appendSummary('');
  appendSummary('| Repository | Result |');
  appendSummary('|---|---|');

  let failures = 0;
  for (const proj of candidates) {
    const id = proj.id;
    const full = String(proj.path_with_namespace || '');
    if (!id || !full) continue;

    if (protectedSlugs.has(full.toLowerCase())) {
      console.error(`REFUSED ${full}: protected=true in config.json`);
      appendSummary(`| ${full} | REFUSED (protected list) |`);
      failures++;
      continue;
    }

    // Double verification immediately before DELETE (by numeric ID and path).
    const byId = await api('GET', `projects/${encodeURIComponent(id)}`);
    const byPath = await api('GET', `projects/${encodeURIComponent(full)}`);
    const idOk = byId.ok && byId.json?.archived === true && String(byId.json?.path_with_namespace).toLowerCase() === full.toLowerCase();
    const pathOk = byPath.ok && byPath.json?.archived === true && byPath.json?.id === id;
    if (!idOk || !pathOk) {
      console.error(`REFUSED ${full}: gate byId=${byId.json?.archived} byPath=${byPath.json?.archived}`);
      appendSummary(`| ${full} | REFUSED (gate failed) |`);
      failures++;
      continue;
    }

    if (isDryRun) {
      console.log(`[dry-run] Would delete archived GitLab repo ${full} (id=${id})`);
      appendSummary(`| ${full} | dry-run (would delete) |`);
      continue;
    }

    console.log(`${full} (id=${id}): archived verified twice — deleting...`);
    const del = await api('DELETE', `projects/${encodeURIComponent(id)}`);
    if (!del.ok && del.status !== 202 && del.status !== 204) {
      console.error(`DELETE FAILED for ${full}: HTTP ${del.status} ${del.text.slice(0, 200)}`);
      appendSummary(`| ${full} | DELETE FAILED (HTTP ${del.status}) |`);
      failures++;
      continue;
    }

    const verify = await api('GET', `projects/${encodeURIComponent(id)}`);
    if (verify.status === 404 || verify.json?.marked_for_deletion_on) {
      const state = verify.status === 404 ? 'deleted' : `scheduled for deletion (${verify.json.marked_for_deletion_on})`;
      console.log(`${full}: ${state}.`);
      appendSummary(`| ${full} | ${state} |`);
    } else {
      console.error(`${full} still exists and is not marked for deletion after DELETE.`);
      appendSummary(`| ${full} | STILL EXISTS |`);
      failures++;
    }
  }

  if (failures > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
