/**
 * Org scan — scheduled global-suite sweep over every org project.
 *
 * For each project in the shared config (.github/workflows/config.json
 * `projects` registry): run the repo audit
 * (tests/shared/core/audit.mjs --json) against its checkout, fold in the
 * repo's GitHub security signals (CodeQL code-scanning alerts,
 * Dependabot alerts, secret-scanning alerts, recent workflow-run
 * failures) via the API, and when actionable findings exist, open (or
 * update) a per-project GitHub issue in THAT project carrying the
 * detailed findings with a Mermaid flow diagram. This supersedes the
 * scattered default scans (CodeQL/Dependabot/Secret-scanning tabs)
 * with one unified, explained report per project. When a
 * previously-flagged project is clean again, its open scan issue is
 * commented and closed. Warnings-only projects get no issue.
 *
 * Actionable = global-suite failures > 0, OR any critical/high
 * CodeQL/Dependabot alert, OR any secret-scanning alert.
 *
 * Usage:
 *   node scripts/org-scan.mjs [--repos-root <dir>] [--repo <dir>]
 *                             [--prepare] [--dry-run]
 *
 * --repos-root  Directory containing per-project checkouts
 *               (default: parent of the lab checkout — the local
 *               D:\Projects\HELIX-Origin-Dev\repos layout; CI passes
 *               a temp dir and --prepare clones missing projects).
 * --prepare     Clone missing project dirs with `gh repo clone`.
 * --dry-run     Print issue bodies/actions; mutate nothing on GitHub.
 *
 * Issue writes use GH_TOKEN from the environment (PAT with org-wide
 * issues access in CI; your gh auth locally). Read-only listing is
 * skipped under --dry-run along with all mutations.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LAB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SUITE = path.join(LAB_ROOT, 'tests', 'shared', 'core', 'audit.mjs');
const MARKER = '<!-- org-scan: helix-test-lab global suite -->';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const dryRun = args.includes('--dry-run');
const prepare = args.includes('--prepare');
const reposRoot = path.resolve(opt('--repos-root', path.join(LAB_ROOT, '..')));
const onlyRepo = opt('--repo', '');

function run(cmd, cmdArgs, opts = {}) {
  const res = spawnSync(cmd, cmdArgs, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, ...opts });
  return res;
}

export function summarizeAreas(results) {
  const areas = new Map();
  for (const r of results) {
    if (!areas.has(r.area)) areas.set(r.area, { failures: 0, warnings: 0 });
    const a = areas.get(r.area);
    if (r.level === 'fail') a.failures++;
    else if (r.level === 'warn') a.warnings++;
  }
  return areas;
}


export function buildMermaid(scan) {
  const areas = summarizeAreas(scan.results);
  // Labels are interpolated text: neutralize quotes/newlines and
  // mermaid-significant characters (brackets, braces, semicolons,
  // hash) that break GitHub's renderer even inside quoted labels.
  const esc = (s) =>
    String(s)
      .replace(/["\r\n]+/g, ' ')
      .replace(/</g, '&lt;')
      .replace(/[\[\]{};#|]/g, ' ');
  const nodeId = (area) => 'A_' + area.replace(/[^A-Za-z0-9]/g, '_');
  const lines = ['flowchart TD'];
  lines.push(`  T["${esc(scan.entry.dir)}<br/>@ ${esc(scan.sha || 'unknown')}"] --> G["Global suite · ${esc(scan.ecosystem)}"]`);
  for (const [area, counts] of [...areas.entries()].sort()) {
    const id = nodeId(area);
    if (counts.failures > 0) lines.push(`  G --> ${id}["${esc(area)}: ${counts.failures} failure(s)"]`);
    else if (counts.warnings > 0) lines.push(`  G --> ${id}["${esc(area)}: ${counts.warnings} warning(s)"]`);
    else lines.push(`  G --> ${id}["${esc(area)}: pass"]`);
  }
  const alerts = scan.alerts;
  if (alerts && !alerts.unavailable) {
    const cs = alerts.codeScanning?.total ?? 0;
    const dep = alerts.dependabot?.total ?? 0;
    const sec = alerts.secretScanning?.total ?? 0;
    lines.push(`  G --> SEC["Security signals<br/>CodeQL ${cs} · Dependabot ${dep} · Secrets ${sec}"]`);
  }
  lines.push('  classDef bad fill:#cf222e,color:#ffffff');
  lines.push('  classDef warn fill:#bf8700,color:#ffffff');
  lines.push('  classDef ok fill:#1a7f37,color:#ffffff');
  for (const [area, counts] of areas) {
    const cls = counts.failures > 0 ? 'bad' : counts.warnings > 0 ? 'warn' : 'ok';
    lines.push(`  class ${nodeId(area)} ${cls}`);
  }
  if (alerts && !alerts.unavailable) {
    lines.push(`  class SEC ${alerts.actionableCount > 0 ? 'bad' : alerts.totalCount > 0 ? 'warn' : 'ok'}`);
  }
  return lines.join('\n');
}

export function buildIssueBody(scan, isoDate) {
  const areas = summarizeAreas(scan.results);
  const failures = scan.results.filter((r) => r.level === 'fail');
  const warnings = scan.results.filter((r) => r.level === 'warn');
  const out = [];
  out.push(`## Org scan findings — ${scan.entry.dir}`);
  out.push('');
  const alertNote = scan.alerts && !scan.alerts.unavailable
    ? ` Security signals: ${scan.alerts.actionableCount} actionable (CodeQL ${scan.alerts.codeScanning.total}, Dependabot ${scan.alerts.dependabot.total}, secret-scanning ${scan.alerts.secretScanning.total}); recent workflow runs: ${scan.alerts.recentRuns.failures} failure(s) in last ${scan.alerts.recentRuns.sampled}.`
    : ' Security-signal APIs unavailable this run (see Security section).';
  out.push(`Scheduled global-suite scan of \`${scan.entry.slug}\` at \`${scan.sha || 'unknown'}\` (${isoDate}). ${failures.length} failure(s), ${warnings.length} warning(s).${alertNote}`);
  out.push('');
  out.push('## Summary');
  out.push('');
  out.push('| Area | Failures | Warnings |');
  out.push('| --- | --- | --- |');
  for (const [area, c] of [...areas.entries()].sort()) {
    out.push(`| ${area} | ${c.failures} | ${c.warnings} |`);
  }
  out.push('');
  const alerts = scan.alerts;
  out.push('## Security & dependency alerts');
  out.push('');
  if (!alerts || alerts.unavailable) {
    out.push('Security-signal APIs (CodeQL / Dependabot / secret-scanning) were unavailable for this repo in this run (often: alerts not enabled). Suite findings below still apply.');
    out.push('');
  } else {
    out.push('| Source | Critical | High | Medium | Low | Total |');
    out.push('| --- | --- | --- | --- | --- | --- |');
    out.push(`| CodeQL code-scanning | ${alerts.codeScanning.critical} | ${alerts.codeScanning.high} | ${alerts.codeScanning.medium} | ${alerts.codeScanning.low} | ${alerts.codeScanning.total} |`);
    out.push(`| Dependabot | ${alerts.dependabot.critical} | ${alerts.dependabot.high} | ${alerts.dependabot.medium} | ${alerts.dependabot.low} | ${alerts.dependabot.total} |`);
    out.push(`| Secret-scanning | — | — | — | — | ${alerts.secretScanning.total} |`);
    out.push('');
    const csTop = [...alerts.codeScanning.byRule.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 20);
    if (csTop.length) {
      out.push('Top CodeQL rules:');
      out.push('');
      for (const [rule, info] of csTop) out.push(`- \`${rule}\` ×${info.count}${info.sample ? ` — e.g. ${info.sample}` : ''}`);
      out.push('');
    }
    const depTop = alerts.dependabot.items.slice(0, 20);
    if (depTop.length) {
      out.push('Dependabot alerts (first 20):');
      out.push('');
      for (const it of depTop) out.push(`- **${it.severity}** ${it.ecosystem} ${it.name}${it.patched ? ` (patched in ${it.patched})` : ''}`);
      out.push('');
    }
    const secTop = [...alerts.secretScanning.byType.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 20);
    if (secTop.length) {
      out.push('Secret-scanning alerts (first 20):');
      out.push('');
      for (const [type, info] of secTop) out.push(`- ${type} ×${info.count}${info.sample ? ` — e.g. ${info.sample}` : ''}`);
      out.push('');
    }
  }
  out.push('');
  // Flow diagram only when the scan actually produced areas for it
  // to show — an empty scan renders two hollow boxes, which reads
  // as a broken diagram (user, 2026-12-23).
  if (areas.size > 0) {
    out.push('## Flow diagram');
    out.push('');
    out.push('```mermaid');
    out.push(buildMermaid(scan));
    out.push('```');
    out.push('');
  }
  out.push('## Findings');
  out.push('');
  for (const [area] of [...areas.entries()].sort()) {
    const areaFails = failures.filter((f) => f.area === area);
    if (!areaFails.length) continue;
    out.push(`### ${area}`);
    out.push('');
    for (const f of areaFails) out.push(`- ${f.message}`);
    out.push('');
  }
  if (warnings.length) {
    out.push('<details>');
    out.push('<summary>Warnings</summary>');
    out.push('');
    for (const w of warnings) out.push(`- **${w.area}**: ${w.message}`);
    out.push('');
    out.push('</details>');
    out.push('');
  }
  out.push('## How to reproduce');
  out.push('');
  out.push('```bash');
  out.push(`node tests/shared/core/audit.mjs --root <checkout of ${scan.entry.dir}>`);
  out.push('```');
  out.push('');
  out.push('## Remediation');
  out.push('');
  out.push(`1. Fix the findings above in \`${scan.entry.slug}\` (org standards live in \`helix-standards\`).`);
  out.push('2. Re-run the global suite locally until it passes.');
  out.push('3. Push — the next scheduled org scan will comment here and close this issue when the project passes again.');
  out.push('');
  out.push(MARKER);
  return out.join('\n') + '\n';
}

function ghApiJson(slug, apiPath) {
  const res = run('gh', ['api', apiPath]);
  if (res.status !== 0) return null;
  try { return JSON.parse(res.stdout ?? 'null'); } catch { return null; }
}

// ── Security signals (the GitHub-native scans, folded into this report) ──
export function summarizeAlerts(raw) {
  const cs = { total: 0, critical: 0, high: 0, medium: 0, low: 0, byRule: new Map() };
  for (const a of raw.codeScanning ?? []) {
    cs.total++;
    const sev = a.rule?.security_severity ? Number.parseFloat(a.rule.security_severity) : NaN;
    const level = a.rule?.severity;
    let bucket = 'low';
    if (!Number.isNaN(sev) && sev >= 9) bucket = 'critical';
    else if ((!Number.isNaN(sev) && sev >= 7) || level === 'error') bucket = 'high';
    else if (level === 'warning') bucket = 'medium';
    cs[bucket]++;
    const rule = a.rule?.id || 'unknown-rule';
    const loc = a.most_recent_instance?.location;
    const entry = cs.byRule.get(rule) ?? { count: 0, sample: loc ? `${loc.path}:${loc.start_line ?? '?'}` : '' };
    entry.count++;
    cs.byRule.set(rule, entry);
  }
  const dep = { total: 0, critical: 0, high: 0, medium: 0, low: 0, items: [] };
  for (const a of raw.dependabot ?? []) {
    dep.total++;
    const sev = (a.security_advisory?.severity || 'low').toLowerCase();
    if (sev in dep) dep[sev]++;
    dep.items.push({
      severity: sev,
      ecosystem: a.dependency?.package?.ecosystem ?? '?',
      name: a.dependency?.package?.name ?? '?',
      patched: a.vulnerability?.first_patched_version?.identifier ?? '',
    });
  }
  const sec = { total: 0, byType: new Map() };
  for (const a of raw.secretScanning ?? []) {
    sec.total++;
    const type = a.secret_type_display_name || a.secret_type || 'unknown';
    const loc = Array.isArray(a.locations) ? a.locations[0] : null;
    const entry = sec.byType.get(type) ?? { count: 0, sample: loc ? `${loc.path ?? '?'}:${loc.start_line ?? '?'}` : '' };
    entry.count++;
    sec.byType.set(type, entry);
  }
  const runs = raw.recentRuns ?? [];
  const runFailures = runs.filter((r) => r.conclusion === 'failure').length;
  const actionableCount = cs.critical + cs.high + dep.critical + dep.high + sec.total;
  const totalCount = cs.total + dep.total + sec.total;
  return {
    unavailable: Boolean(raw.unavailable),
    codeScanning: cs,
    dependabot: dep,
    secretScanning: sec,
    recentRuns: { sampled: runs.length, failures: runFailures },
    actionableCount,
    totalCount,
  };
}

export function fetchSecurityAlerts(slug) {
  const codeScanning = ghApiJson(slug, `repos/${slug}/code-scanning/alerts?state=open&per_page=100`);
  const dependabot = ghApiJson(slug, `repos/${slug}/dependabot/alerts?state=open&per_page=100`);
  const secretScanning = ghApiJson(slug, `repos/${slug}/secret-scanning/alerts?state=open&per_page=100`);
  const runsRaw = ghApiJson(slug, `repos/${slug}/actions/runs?per_page=10`);
  const unavailable = codeScanning === null && dependabot === null && secretScanning === null;
  return summarizeAlerts({
    unavailable,
    codeScanning: Array.isArray(codeScanning) ? codeScanning : [],
    dependabot: Array.isArray(dependabot) ? dependabot : [],
    secretScanning: Array.isArray(secretScanning) ? secretScanning : [],
    recentRuns: Array.isArray(runsRaw?.workflow_runs) ? runsRaw.workflow_runs : [],
  });
}

function scanProject(entry) {
  const dir = path.join(reposRoot, entry.dir);
  if (!fs.existsSync(dir)) {
    if (prepare && !dryRun) {
      console.log(`[org-scan] cloning ${entry.slug} -> ${entry.dir}`);
      const c = run('gh', ['repo', 'clone', entry.slug, dir, '--', '--depth', '1'], { cwd: reposRoot });
      if (c.status !== 0) return { entry, missing: true, results: [], ecosystem: 'unknown', sha: '' };
    } else {
      return { entry, missing: true, results: [], ecosystem: 'unknown', sha: '' };
    }
  }
  const shaRes = run('git', ['-C', dir, 'rev-parse', '--short', 'HEAD']);
  const sha = (shaRes.stdout ?? '').trim();
  const alerts = fetchSecurityAlerts(entry.slug);
  const res = run(process.execPath, [SUITE, '--root', dir, '--json']);
  let parsed = null;
  try { parsed = JSON.parse(res.stdout ?? ''); } catch { parsed = null; }
  if (!parsed) {
    return {
      entry, missing: false, ecosystem: 'unknown', sha, alerts,
      results: [{ level: 'fail', area: 'org-scan', message: `global suite produced no JSON (exit ${res.status}): ${String(res.stderr ?? '').split('\n')[0]?.slice(0, 200) ?? ''}` }],
    };
  }
  return { entry, missing: false, ecosystem: parsed.ecosystem ?? 'unknown', sha, alerts, results: parsed.results ?? [] };
}

function ghJson(slug, cmdArgs) {
  const res = run('gh', [...cmdArgs, '-R', slug]);
  if (res.status !== 0) return null;
  try { return JSON.parse(res.stdout ?? 'null'); } catch { return null; }
}

function syncIssue(scan, isoDate) {
  const slug = scan.entry.slug;
  const failures = scan.results.filter((r) => r.level === 'fail');
  const actionableCount = failures.length + (scan.alerts?.actionableCount ?? 0);
  const existing = ghJson(slug, ['issue', 'list', '--label', 'org-scan', '--state', 'open', '--json', 'number', '--limit', '5']);
  const openNumber = Array.isArray(existing) && existing.length ? existing[0].number : null;
  if (dryRun) {
    console.log(`[dry-run] ${slug}: failures=${failures.length} actionable=${actionableCount} existingIssue=${openNumber ?? 'none'} action=${actionableCount ? (openNumber ? 'comment' : 'create') : (openNumber ? 'close-resolved' : 'none')}`);
    return;
  }
  run('gh', ['label', 'create', 'org-scan', '--repo', slug, '--color', 'D93F0B', '--description', 'Automated org-scan findings (helix-test-lab global suite)', '--force']);
  if (actionableCount === 0) {
    if (openNumber) {
      run('gh', ['issue', 'close', String(openNumber), '-R', slug, '-c', `Resolved: global suite passes as of ${isoDate}. Closing this org-scan issue.`]);
      console.log(`[org-scan] ${slug}: closed #${openNumber} (passing again)`);
    } else {
      console.log(`[org-scan] ${slug}: pass, no issue`);
    }
    return;
  }
  const body = buildIssueBody(scan, isoDate);
  const tmp = path.join(os.tmpdir(), `org-scan-${scan.entry.dir.replace(/[^A-Za-z0-9]/g, '-')}.md`);
  fs.writeFileSync(tmp, body, 'utf8');
  try {
    if (openNumber) {
      run('gh', ['issue', 'comment', String(openNumber), '-R', slug, '--body-file', tmp]);
      console.log(`[org-scan] ${slug}: updated #${openNumber} (${actionableCount} actionable)`);
    } else {
      const title = `[org-scan] Standards findings — ${actionableCount} actionable finding(s)`;
      const created = run('gh', ['issue', 'create', '-R', slug, '--title', title, '--label', 'org-scan', '--body-file', tmp]);
      console.log(`[org-scan] ${slug}: created issue (${actionableCount} actionable)`);
      if (created.status !== 0) console.log(`  gh output: ${String(created.stderr ?? created.stdout ?? '').trim().slice(0, 300)}`);
    }
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* best effort */ }
  }
}

function main() {
  const projectsFile = path.join(LAB_ROOT, '.github', 'workflows', 'config.json');
  const projects = JSON.parse(fs.readFileSync(projectsFile, 'utf8')).projects;
  const selected = onlyRepo ? projects.filter((p) => p.dir === onlyRepo) : projects;
  if (!selected.length) throw new Error(`no project '${onlyRepo}' in shared config.json projects`);
  const isoDate = new Date().toISOString();
  console.log(`org-scan: ${selected.length} project(s), repos-root=${reposRoot}, dryRun=${dryRun}, prepare=${prepare}`);
  for (const entry of selected) {
    const scan = scanProject(entry);
    if (scan.missing) {
      console.log(`[org-scan] ${entry.dir}: SKIPPED (checkout missing${prepare ? '' : '; pass --prepare to clone'})`);
      continue;
    }
    const fails = scan.results.filter((r) => r.level === 'fail').length;
    const warns = scan.results.filter((r) => r.level === 'warn').length;
    console.log(`[org-scan] ${entry.dir}: ${fails} failure(s), ${warns} warning(s), actionableAlerts=${scan.alerts?.actionableCount ?? 'n/a'}, ecosystem=${scan.ecosystem}, sha=${scan.sha || '?'}`);
    if (dryRun) {
      if (fails > 0 || (scan.alerts?.actionableCount ?? 0) > 0) {
        console.log(`----- BEGIN ISSUE BODY ${entry.dir} -----`);
        console.log(buildIssueBody(scan, isoDate));
        console.log(`----- END ISSUE BODY ${entry.dir} -----`);
      }
      syncIssue(scan, isoDate);
    } else {
      syncIssue(scan, isoDate);
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
