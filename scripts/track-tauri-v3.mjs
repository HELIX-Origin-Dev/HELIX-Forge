#!/usr/bin/env node
/**
 * Tracks upstream tauri-apps/tauri@v3 commits via a single open GitLab
 * issue in HELIX-Origin/Taurifier/taurifier (no daily commits to main).
 *
 * Ported from the former GitHub tracker (taurifier repo
 * scripts/track-tauri-v3.mjs) when Taurifier moved to private GitLab:
 * issue operations use the GitLab API, branch progress comes from the
 * GitLab compare API, upstream commits still come from the public
 * GitHub API. GitLab has no sub-issues on this tier, so breaking-change
 * issues are standalone issues linked to the parent (relates_to) and
 * deduplicated by hidden markers in their descriptions.
 *
 * - Creates the tracking issue if none exists with the master checklist.
 * - On subsequent runs, if new commits appear after <!-- TAURI_V3_LAST_SHA:... -->:
 *   - Posts a follow-up comment (no checkboxes, emoji-headed sections).
 *   - Updates only the hidden SHA marker in the issue body.
 *
 * Usage:
 *   node scripts/track-tauri-v3.mjs [--dry-run]
 * Env: GL_PAT_TOKEN (required), GITLAB_PROJECT_PATH (default below).
 */
const PROJECT_PATH = process.env.GITLAB_PROJECT_PATH || 'HELIX-Origin/Taurifier/taurifier';
const ENC = encodeURIComponent(PROJECT_PATH);
const BRANCH = process.env.TRACK_BRANCH || 'v56.x';
const BASE_BRANCH = 'main';
const ISSUE_TITLE = '🦀 Tauri v3 Migration Tracker (56.x)';
const UPSTREAM_API = 'https://api.github.com/repos/tauri-apps/tauri/commits?sha=v3&per_page=80';
const API = `https://gitlab.com/api/v4/projects/${ENC}`;
const SHA_MARKER_RE = /<!--\s*TAURI_V3_LAST_SHA:([a-f0-9]{7,40})\s*-->/;
const BRANCH_SHA_MARKER_RE = /<!--\s*TAURIFIER_56_LAST_SHA:([a-f0-9]{7,40})\s*-->/;
const BREAKING_RE = /^(refactor|feat|fix|chore|build)(\([^)]*\))?!:/;
const DRY_RUN = process.argv.includes('--dry-run');

function glHeaders() {
  const token = (process.env.GL_PAT_TOKEN || '').trim();
  if (!token) throw new Error('GL_PAT_TOKEN is required');
  return {
    'PRIVATE-TOKEN': token,
    'Content-Type': 'application/json',
    'User-Agent': 'helix-forge-tauri-v3-tracker',
  };
}

function escapeCell(text) {
  // Backslash first (else an input backslash can neutralize the
  // pipe escape), then pipes, then newlines (cell/row breakout).
  return String(text ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\r\n|\r|\n/g, ' ')
    .trim();
}

function buildInitialIssueBody(commits) {
  const latestSha = commits[0]?.sha ?? '';
  const breaking = commits.filter((c) => BREAKING_RE.test(c.title));
  const today = new Date().toISOString().slice(0, 10);

  const lines = [
    `Living tracker for **Taurifier \`56.x\`**, automatically updated daily from [\`tauri-apps/tauri@v3\`](https://github.com/tauri-apps/tauri/tree/v3).`,
    '',
    '## 📊 Status At A Glance',
    '',
    '| Area | Target | State | Notes |',
    '| --- | --- | --- | --- |',
    `| Upstream Branch | \`tauri-apps/tauri@v3\` | 🔄 Active | Checked daily at \`13:00 UTC\` (last checked \`${today}\`) |`,
    '| Taurifier Target | `56.x` | ⏳ Queued | Follows `54.x` (Rust builder) and `55.x` (Tauri-native CLI + `wrap`) |',
    '| Breaking Commits Seen | Latest 80 commits | `' + breaking.length + '` | Listed below and in follow-up comments |',
    '',
    '## 🧭 Migration Readiness Flow',
    '',
    '```mermaid',
    'flowchart LR',
    '  Track["Track upstream tauri-apps/tauri@v3"] --> Classify["Classify breaking vs runtime changes"]',
    '  Classify --> Audit["Audit template/app and builder/"]',
    '  Audit --> Native55["Complete 55.x native CLI pass-through"]',
    '  Native55 --> Branch56["Prototype Taurifier 56.x on v3 branch"]',
    '  Branch56 --> Verify["Verify desktop + mobile builds"]',
    '```',
    '',
    '## ✅ Migration Checklist',
    '',
    '- [ ] Complete `55.x` Tauri-native CLI pass-through and `taurifier wrap <url>`',
    '- [ ] Audit `tauri_utils::acl::Value` removal (`#15484`) across template and companion crates',
    '- [ ] Audit `ExecutionContext::Remote` → `UrlScope` (`#16747`) in `template/app/`',
    '- [ ] Audit closure-based runtime API (`#16767`) for custom runtime hooks',
    '- [ ] Audit `v1` config feature gating (`#16743`) and macOS-gated `file_associations_plist` (`#16744`)',
    '- [ ] Evaluate optional CEF runtime support alongside `tauri-runtime-wry`',
    '- [ ] Prototype `56.x` build against `v3` and verify desktop + mobile CI legs',
    '',
    `<!-- TAURI_V3_LAST_SHA:${latestSha} -->`,
  ];
  return lines.join('\n');
}

function buildBranchProgressLines(compare) {
  if (!compare) return [];
  const lines = [
    `### 🌿 Branch Progress (\`${BASE_BRANCH}...${BRANCH}\`)`,
    '',
    `- **Ahead of \`${BASE_BRANCH}\`:** \`${compare.aheadBy}\` commit(s)`,
    `- **Behind \`${BASE_BRANCH}\`:** \`${compare.behindBy >= 0 ? compare.behindBy : 'unknown'}\` commit(s)`,
    `- **Changed files:** \`${compare.filesChanged}\``,
    '',
  ];
  if (compare.commits.length > 0) {
    for (const c of compare.commits.slice(-15).reverse()) {
      lines.push(`- \`${c.date}\` [\`${c.shortSha}\`](${c.url}) — ${c.title}`);
    }
    if (compare.commits.length > 15) {
      lines.push(`- _…and ${compare.commits.length - 15} more commit(s) on \`${BRANCH}\`._`);
    }
    lines.push('');
  } else {
    lines.push(`- _\`${BRANCH}\` is currently even with \`${BASE_BRANCH}\`._`);
    lines.push('');
  }
  return lines;
}

function buildUpdateComment(newCommits, compare) {
  const breaking = newCommits.filter((c) => BREAKING_RE.test(c.title));
  const today = new Date().toISOString().slice(0, 10);

  const lines = [
    `## 🔍 Tauri v3 / \`${BRANCH}\` Update (\`${today}\`)`,
    '',
    `- **New upstream \`tauri-apps/tauri@v3\` commits:** \`${newCommits.length}\``,
    `- **Breaking-change commits (\`!:\`):** \`${breaking.length}\``,
    '',
  ];

  if (breaking.length > 0) {
    lines.push('### ⚠️ Breaking Changes');
    lines.push('');
    lines.push('| Date | Commit | Summary |');
    lines.push('| --- | --- | --- |');
    for (const c of breaking) {
      lines.push(`| \`${c.date}\` | [\`${c.shortSha}\`](${c.url}) | ${escapeCell(c.title)} |`);
    }
    lines.push('');
  }

  if (newCommits.length > 0) {
    lines.push('### 📝 Upstream Commits');
    lines.push('');
    for (const c of newCommits.slice(0, 25)) {
      lines.push(`- \`${c.date}\` [\`${c.shortSha}\`](${c.url}) — ${c.title}`);
    }
    if (newCommits.length > 25) {
      lines.push(`- _…and ${newCommits.length - 25} more commit(s) on \`tauri-apps/tauri@v3\`._`);
    }
    lines.push('');
  }

  lines.push(...buildBranchProgressLines(compare));

  return lines.join('\n').trimEnd();
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: glHeaders() });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} ${res.statusText} for ${url}${body ? `: ${body.slice(0, 200)}` : ''}`);
  }
  return res.json();
}

function mapGitlabCommit(entry) {
  const sha = String(entry.id ?? '');
  return {
    sha,
    shortSha: String(entry.short_id ?? sha.slice(0, 7)),
    date: String(entry.committed_date ?? entry.authored_date ?? entry.created_at ?? '').slice(0, 10),
    url: `https://gitlab.com/${PROJECT_PATH}/-/commit/${sha}`,
    title: String(entry.title ?? entry.message ?? '').split('\n')[0].trim(),
  };
}

async function fetchBranchCompare() {
  try {
    const data = await fetchJson(
      `${API}/repository/compare?from=${encodeURIComponent(BASE_BRANCH)}&to=${encodeURIComponent(BRANCH)}&straight=true`,
    );
    const commits = Array.isArray(data.commits) ? data.commits.map(mapGitlabCommit) : [];
    let behindBy = -1;
    try {
      const rev = await fetchJson(
        `${API}/repository/compare?from=${encodeURIComponent(BRANCH)}&to=${encodeURIComponent(BASE_BRANCH)}&straight=true`,
      );
      behindBy = Array.isArray(rev.commits) ? rev.commits.length : -1;
    } catch {
      behindBy = -1;
    }
    let branchHeadSha = '';
    try {
      const branch = await fetchJson(`${API}/repository/branches/${encodeURIComponent(BRANCH)}`);
      branchHeadSha = String(branch?.commit?.id ?? '');
    } catch {
      branchHeadSha = '';
    }
    return {
      aheadBy: commits.length,
      behindBy,
      filesChanged: Array.isArray(data.diffs) ? data.diffs.length : 0,
      commits,
      branchHeadSha,
    };
  } catch (err) {
    console.warn(`Warning: unable to compare ${BASE_BRANCH}...${BRANCH}: ${err.message}`);
    return null;
  }
}

async function fetchUpstreamCommits() {
  const res = await fetch(UPSTREAM_API, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'helix-forge-tauri-v3-tracker' },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} ${res.statusText} for ${UPSTREAM_API}${body ? `: ${body.slice(0, 200)}` : ''}`);
  }
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error('Unexpected upstream commits payload.');
  return data.map((entry) => ({
    sha: String(entry.sha ?? ''),
    shortSha: String(entry.sha ?? '').slice(0, 7),
    date: String(entry.commit?.author?.date ?? '').slice(0, 10),
    url: String(entry.html_url ?? ''),
    title: String(entry.commit?.message ?? '').split('\n')[0].trim(),
  }));
}

async function listOpenIssues() {
  // Dedupe scans include closed issues (migrated GitHub workstreams
  // stay closed and must not be reseeded); parent lookup filters to
  // opened issues below.
  const all = [];
  for (let page = 1; page <= 5; page += 1) {
    const batch = await fetchJson(`${API}/issues?state=all&per_page=100&page=${page}`);
    if (!Array.isArray(batch) || batch.length === 0) break;
    all.push(...batch);
    if (batch.length < 100) break;
  }
  return all;
}

function findOpenTrackerIssue(issues) {
  return issues.find((i) => i.title === ISSUE_TITLE && i.state === 'opened') ?? null;
}

function buildBreakingIssueBody(commit, parentIid) {
  return [
    `Upstream breaking change detected on [\`tauri-apps/tauri@v3\`](${commit.url}) affecting **Taurifier \`56.x\`** (parent tracker: !${parentIid}).`,
    '',
    '## 🔍 Upstream Change',
    '',
    `- **Commit:** [\`${commit.shortSha}\`](${commit.url}) (\`${commit.date}\`)`,
    `- **Summary:** ${commit.title}`,
    '',
    '## ✅ Adaptation Checklist',
    '',
    '- [ ] Review upstream diff for API/template impact',
    '- [ ] Update `builder/` or `template/app/` as needed for `56.x`',
    '- [ ] Check companion crates for compatibility',
    '- [ ] Verify affected desktop/mobile builds',
    '',
    `<!-- TAURI_V3_COMMIT_SHA:${commit.sha} -->`,
  ].join('\n');
}

let cachedProjectId = null;
async function projectNumericId() {
  if (cachedProjectId === null) {
    const data = await fetchJson(API);
    cachedProjectId = data.id;
  }
  return cachedProjectId;
}

async function linkIssues(parentIid, childIid) {
  try {
    await fetchJson(`${API}/issues/${parentIid}/links`, {
      method: 'POST',
      body: JSON.stringify({
        target_project_id: await projectNumericId(),
        target_issue_iid: childIid,
        link_type: 'relates_to',
      }),
    });
  } catch (err) {
    console.warn(`Warning: could not link !${childIid} to !${parentIid}: ${err.message}`);
  }
}

async function ensureBreakingIssue(parentIid, commit, openIssues) {
  const already = openIssues.some(
    (s) =>
      String(s.description ?? '').includes(`<!-- TAURI_V3_COMMIT_SHA:${commit.sha} -->`) ||
      String(s.title ?? '').includes(commit.shortSha),
  );
  if (already) return false;

  const title = `⚠️ v3 Breaking: ${commit.title} (${commit.shortSha})`.slice(0, 200);
  const body = buildBreakingIssueBody(commit, parentIid);

  if (DRY_RUN) {
    console.log(`[DRY-RUN] Would create & link breaking issue under !${parentIid}: ${title}`);
    return true;
  }

  const created = await fetchJson(`${API}/issues`, {
    method: 'POST',
    body: JSON.stringify({ title, description: body }),
  });
  await linkIssues(parentIid, created.iid);
  openIssues.push(created);
  console.log(`Attached breaking issue !${created.iid} to parent !${parentIid}: ${title}`);
  return true;
}

async function main() {
  const [commits, compare] = await Promise.all([fetchUpstreamCommits(), fetchBranchCompare()]);
  if (commits.length === 0) {
    console.log('No upstream commits returned.');
    return;
  }
  const latestSha = commits[0].sha;
  const branchSha = compare?.branchHeadSha ?? '';
  const openIssues = await listOpenIssues();
  const existing = findOpenTrackerIssue(openIssues);

  if (!existing) {
    const body = `${buildInitialIssueBody(commits)}\n<!-- TAURIFIER_56_LAST_SHA:${branchSha} -->`;
    const seedComment = buildUpdateComment(commits.slice(0, 15), compare);
    const seedBreaking = commits.filter((c) => BREAKING_RE.test(c.title));
    if (DRY_RUN) {
      console.log(`[DRY-RUN] Would create issue "${ISSUE_TITLE}" in ${PROJECT_PATH}`);
      console.log(body);
      console.log('\n--- Seed Comment ---\n');
      console.log(seedComment);
      if (seedBreaking.length > 0) {
        console.log('\n--- Planned Breaking-Change Issues ---\n');
        for (const bc of seedBreaking) {
          console.log(`- ⚠️ v3 Breaking: ${bc.title} (${bc.shortSha})`);
        }
      }
      return;
    }
    const created = await fetchJson(`${API}/issues`, {
      method: 'POST',
      body: JSON.stringify({ title: ISSUE_TITLE, description: body }),
    });
    await fetchJson(`${API}/issues/${created.iid}/notes`, {
      method: 'POST',
      body: JSON.stringify({ body: seedComment }),
    });
    for (const bc of seedBreaking) {
      await ensureBreakingIssue(created.iid, bc, openIssues);
    }
    console.log(
      `Created tracking issue !${created.iid} (${created.web_url}) with ${seedBreaking.length} breaking-change issue(s).`,
    );
    return;
  }

  const match = String(existing.description ?? '').match(SHA_MARKER_RE);
  const lastSha = match ? match[1] : '';
  const idx = lastSha ? commits.findIndex((c) => c.sha.startsWith(lastSha)) : 15;
  const newCommits = idx === -1 ? commits : commits.slice(0, idx);

  const branchMatch = String(existing.description ?? '').match(BRANCH_SHA_MARKER_RE);
  const lastBranchSha = branchMatch ? branchMatch[1] : '';
  const hasBranchUpdate = Boolean(branchSha && branchSha !== lastBranchSha);

  if (newCommits.length === 0 && !hasBranchUpdate) {
    console.log(
      `Issue !${existing.iid} is already up to date (upstream ${lastSha.slice(0, 7)}, ${BRANCH} ${lastBranchSha.slice(0, 7)}).`,
    );
    return;
  }

  const newBreaking = newCommits.filter((c) => BREAKING_RE.test(c.title));
  const comment = buildUpdateComment(newCommits, compare);
  let updatedBody = match
    ? existing.description.replace(SHA_MARKER_RE, `<!-- TAURI_V3_LAST_SHA:${latestSha} -->`)
    : `${existing.description ?? ''}\n\n<!-- TAURI_V3_LAST_SHA:${latestSha} -->`;
  if (branchSha) {
    updatedBody = branchMatch
      ? updatedBody.replace(BRANCH_SHA_MARKER_RE, `<!-- TAURIFIER_56_LAST_SHA:${branchSha} -->`)
      : `${updatedBody}\n<!-- TAURIFIER_56_LAST_SHA:${branchSha} -->`;
  }

  if (DRY_RUN) {
    console.log(
      `[DRY-RUN] Would comment on issue !${existing.iid} (${newCommits.length} upstream commit(s), branchUpdate=${hasBranchUpdate}):`,
    );
    console.log(comment);
    for (const bc of newBreaking) {
      console.log(`[DRY-RUN] Would attach breaking issue under !${existing.iid}: ${bc.title} (${bc.shortSha})`);
    }
    return;
  }

  await fetchJson(`${API}/issues/${existing.iid}/notes`, {
    method: 'POST',
    body: JSON.stringify({ body: comment }),
  });
  if (newBreaking.length > 0) {
    for (const bc of newBreaking) {
      await ensureBreakingIssue(existing.iid, bc, openIssues);
    }
  }
  await fetchJson(`${API}/issues/${existing.iid}`, {
    method: 'PUT',
    body: JSON.stringify({ description: updatedBody }),
  });
  console.log(
    `Updated issue !${existing.iid} with ${newCommits.length} upstream commit(s), ${newBreaking.length} breaking-change issue(s), and ${BRANCH} @ ${branchSha.slice(0, 7)}.`,
  );
}

main().catch((err) => {
  console.error(`ERROR: ${err.message}`);
  process.exit(1);
});
