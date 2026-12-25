import fs from 'node:fs';
import path from 'node:path';
import { loadProfiles } from '../core/profiles.mjs';

const CANONICAL_WORKFLOW_NAMES = {
  'ci.yml': 'CI',
  'pre-release.yml': 'Pre-release',
  'release.yml': 'Release',
  'pages.yml': 'Pages',
  'announce-to-hub.yml': 'Announce',
  'announce-releases.yml': 'Announce',
  'rewrite-announcements.yml': 'Announce Rewrite',
  'prune-discussions.yml': 'Prune Discussions',
  'seed-discussion-intros.yml': 'Seed Discussion Intros',
  'update-status.yml': 'Update Status',
  'weekly-docs-refresh.yml': 'Weekly Docs Refresh',
  'test-matrix.yml': 'Test Matrix',
  'codeql.yml': 'CodeQL',
  'stale.yml': 'Stale',
  'triage.yml': 'Triage',
  'labeler.yml': 'Labeler',
  'label-sync.yml': 'Label Sync',
  'cleanup-runs.yml': 'Cleanup Runs',
  'release-scan.yml': 'Release Scan',
  'release-autofix.yml': 'Release Autofix',
};

/**
 * Verify workflow YAML syntax, canonical names, run-name conventions, retired
 * workflows, and reusable test-matrix call profiles.
 */
export function checkWorkflows(ctx) {
  const { root, exists, readText, pkg, parseYaml, fail } = ctx;
  const workflowsDir = path.join(root, '.github', 'workflows');

  if (fs.existsSync(workflowsDir)) {
    for (const file of fs.readdirSync(workflowsDir).sort()) {
      if (!/\.(yml|yaml)$/.test(file)) continue;
      const rel = `.github/workflows/${file}`;
      const text = readText(rel);
      if (text.includes('\t')) fail('workflows', `${rel}: tab indentation is illegal in YAML`);
      if (parseYaml) {
        let doc = null;
        try {
          doc = parseYaml(text);
        } catch (err) {
          fail('workflows', `${rel}: YAML parse error: ${err.message.split('\n')[0]}`);
        }
        if (doc && typeof doc === 'object' && !Array.isArray(doc)) {
          const triggers = doc.on ?? doc[true] ?? {};
          const triggerKeys = Array.isArray(triggers)
            ? triggers.map(String)
            : (triggers && typeof triggers === 'object' ? Object.keys(triggers) : [String(triggers)]);
          const reusableOnly = triggerKeys.length === 1 && triggerKeys[0] === 'workflow_call';
          const wfName = typeof doc.name === 'string' ? doc.name.trim() : '';
          if (!wfName) {
            fail('workflows', `${rel}: missing workflow display name (canonical short name required)`);
          } else if (CANONICAL_WORKFLOW_NAMES[file] && wfName !== CANONICAL_WORKFLOW_NAMES[file]) {
            fail('workflows', `${rel}: display name '${wfName}' is not canonical '${CANONICAL_WORKFLOW_NAMES[file]}'`);
          }
          if (!reusableOnly && !file.startsWith('_')) {
            const rn = typeof doc['run-name'] === 'string' ? doc['run-name'] : '';
            if (!rn.trim()) {
              fail('workflows', `${rel}: missing run-name (run titles must show trigger + ref, never blank)`);
            } else if (!rn.includes('github.event_name') || !rn.includes('github.ref_name')) {
              fail('workflows', `${rel}: run-name must include github.event_name and github.ref_name`);
            }
          }
        }
      }
    }
  }

  // Dependabot is canonical again (patch-only auto-merge + linked issues,
  // templates/automation/dependabot-*.yml): .github/dependabot.yml and
  // dependabot-auto-merge.yml are required-suite files, not retired.
  // Org-scan issues complement them for vulnerability signals.

  if (exists('.github/workflows/cleanup-runs.yml') && pkg?.name !== 'helix-test-lab') {
    fail(
      'workflows',
      '.github/workflows/cleanup-runs.yml: retired per-repo — org cleanup is owned by the helix-test-lab daily sweep (scripts/cleanup-runs.mjs); delete this workflow',
    );
  }

  if (parseYaml && fs.existsSync(workflowsDir)) {
    let profileNames = null;
    try {
      profileNames = new Set(Object.keys(loadProfiles().profiles ?? {}));
    } catch {
      profileNames = null;
    }
    if (profileNames) {
      for (const file of fs.readdirSync(workflowsDir).sort()) {
        if (!/\.(yml|yaml)$/.test(file)) continue;
        const rel = `.github/workflows/${file}`;
        let doc;
        try {
          doc = parseYaml(readText(rel));
        } catch {
          continue;
        }
        for (const [jobName, job] of Object.entries(doc?.jobs ?? {})) {
          const uses = typeof job?.uses === 'string' ? job.uses : '';
          if (!uses.includes('test-matrix')) continue;
          const profile = job?.with?.profile;
          const dynamicProfile = typeof profile === 'string' && /^\$\{\{\s*matrix\./.test(profile);
          if (dynamicProfile) {
            // Config-driven matrix profiles (matrix fed by a needs
            // job that reads config.json) are validated against the
            // config itself instead of the literal expression.
            const matrixExpr = JSON.stringify(job.strategy?.matrix ?? '');
            const producerTexts = [job.needs].flat().map((n) => JSON.stringify(doc?.jobs?.[n] ?? ''));
            const fromConfig = matrixExpr.includes('needs.') && producerTexts.some((t) => t.includes('config.json'));
            if (!fromConfig) {
              fail('workflows', `${rel}: job "${jobName}" calls the gate with unknown profile "${profile}"`);
            } else {
              try {
                const cfg = JSON.parse(readText('.github/workflows/config.json'));
                for (const p of cfg.projects ?? []) {
                  if (p.ci?.profile && !profileNames.has(p.ci.profile)) {
                    fail('workflows', `config.json: project "${p.slug}" ci.profile "${p.ci.profile}" is not a known gate profile`);
                  }
                }
              } catch { }
            }
          } else if (profile !== undefined && !profileNames.has(profile)) {
            fail('workflows', `${rel}: job "${jobName}" calls the gate with unknown profile "${profile}"`);
          }
          if (!job?.with?.repository) {
            fail('workflows', `${rel}: job "${jobName}" calls the gate without a repository`);
          }
        }
      }
    }
  }
}
