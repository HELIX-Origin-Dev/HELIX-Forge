#!/usr/bin/env node
/**
 * Tracks progress for Taurifier 55.x (Tauri-Native CLI & `taurifier wrap`)
 * via a single open parent GitLab issue + focused workstream issues in
 * HELIX-Origin/Taurifier/taurifier.
 *
 * Ported from the former GitHub tracker (taurifier repo
 * scripts/track-taurifier-55.mjs) when Taurifier moved to private GitLab:
 * issues/notes/links use the GitLab API, branch data comes from the
 * GitLab compare/commits APIs. GitLab has no sub-issues on this tier, so
 * workstream issues are standalone issues linked to the parent
 * (relates_to) and deduplicated by hidden markers in their descriptions.
 *
 * - Creates the parent issue + 5 workstream issues if not yet present.
 * - On subsequent runs (daily cron / manual dispatch), posts a follow-up
 *   comment (no checkboxes) only when new relevant commits land on the
 *   track branch after <!-- TAURIFIER_55_LAST_SHA:... -->.
 * - Automatically updates the parent SHA marker without overwriting
 *   manual checklist edits.
 *
 * Usage:
 *   node scripts/track-taurifier-55.mjs [--dry-run]
 * Env: GL_PAT_TOKEN (required), GITLAB_PROJECT_PATH (default below).
 */
const PROJECT_PATH = process.env.GITLAB_PROJECT_PATH || 'HELIX-Origin/Taurifier/taurifier';
const ENC = encodeURIComponent(PROJECT_PATH);
const BASE_BRANCH = process.env.BASE_BRANCH || 'main';
const TRACK_BRANCH = process.env.TRACK_BRANCH || 'v55.x';
const ISSUE_TITLE = '🚀 Taurifier 55.x — Tauri-Native CLI & wrap Command Tracker';
const API = `https://gitlab.com/api/v4/projects/${ENC}`;
const SHA_MARKER_RE = /<!--\s*TAURIFIER_55_LAST_SHA:([a-f0-9]{7,40})\s*-->/;
const DRY_RUN = process.argv.includes('--dry-run');

const WORKSTREAMS = [
  {
    id: 'passthrough',
    title: '🔀 55.x: Verbatim pass-through for native cargo tauri commands',
    summary:
      'Forward upstream `cargo tauri` subcommands (`init`, `dev`, `build`, `icon`, `info`, `android`, `ios`, `signer`, `add`, `plugin`, `migrate`, `completions`) with full argument arrays and zero hand-rolled flag filtering.',
    checklist: [
      'Dispatch recognized upstream subcommands straight to `resolve_tauri_command()` in `builder/src/build/execute.rs`',
      'Remove the narrowed flag wrapper around `cargo tauri build` (`--target`, `--features`, `--ci`, `--no-sign`, `--config`, `--bundles`, etc. pass verbatim)',
      'Keep `taurifier init` 100% pure upstream `cargo tauri init`',
      'Add unit tests verifying argument arrays are forwarded untouched',
    ],
  },
  {
    id: 'wrap-command',
    title: '📦 55.x: Introduce dedicated taurifier wrap <url> command & drop --scaffold',
    summary:
      'Replace `--scaffold` with a clean, purpose-named `taurifier wrap <url>` command that scaffolds and stamps a Taurifier web-wrapper project (`tauri.conf.json`, `taurifier-options.json`, `inject.js`, `adguard`, `--crate`, `--options-file`).',
    checklist: [
      'Implement `taurifier wrap <url> [out] [options...]` reusing the existing prepare/stamp pipeline',
      'Remove `--scaffold` and obsolete positional flag translations for the `55.x` major bump',
      'Ensure `taurifier wrap` writes clean `tauri.conf.json` so subsequent `taurifier build` / `taurifier dev` work with zero extra flags',
      'Add unit tests covering URL normalization, display-name space preservation, and crate/option stamping',
    ],
  },
  {
    id: 'slim-cli',
    title: '🧹 55.x: Slim CLI to Taurifier-only commands (resolve, normalize, sanitize, crates)',
    summary:
      'Keep Taurifier-owned subcommands strictly focused on capabilities upstream Tauri does not provide, avoiding duplicate or conflicting flag names (`--config`, `--version`, `--features`, `--bundles`). The catalogue caller was removed instead of retained: the catalogue is now the online store.',
    checklist: [
      'Keep only `wrap`, `resolve`, `normalize`, `sanitize`, and `crates` as Taurifier-owned commands',
      'Audit flag collisions against upstream `cargo tauri` (`--version`, `--config`, `--features`, `--bundles`)',
      'Update `--help` / usage output to clearly separate native Tauri pass-throughs from Taurifier commands',
      'Keep `node-wrapper/` zero-dependency pass-through intact',
    ],
  },
  {
    id: 'docs-migration',
    title: '📚 55.x: Update docs and 54.x → 55.x migration guide',
    summary:
      'Refresh `README.md`, `API.md`, `HACKING.md`, and `CHANGELOG.md` so every command matches the `55.x` Rust CLI, with a clear migration table from `54.x` (`--scaffold` / `--targets` → `wrap` / `build --bundles`). Portal docs are retired — docs are centralized at docs.helix-origin.club.',
    checklist: [
      'Verify the centralized CLI reference matches `builder/src/main.rs`',
      'Add a `54.x → 55.x` migration guide mapping removed flags to native Tauri equivalents',
      'Update `README.md`, `API.md`, `HACKING.md`, and `ROADMAP.md`',
      'Run `format:md` and verify zero hard-wrapped prose or stale references',
    ],
  },
  {
    id: 'cross-os-verify',
    title: '🧪 55.x: Verify CLI pass-through and wrap command across Linux/macOS/Windows',
    summary:
      'Prove the `55.x` CLI end-to-end across desktop and mobile targets before tagging `v55.0.0-rc.1`. macOS is manual-build-only (runner capacity; no team hardware) and community-tested.',
    checklist: [
      'Verify `taurifier info`, `taurifier init`, `taurifier wrap <url>`, and `taurifier build --dry-run` on Linux, macOS, and Windows',
      'Confirm `taurifier android` / `taurifier ios` pass through cleanly to upstream Tauri CLI',
      'Verify zero compiler warnings (`cargo check -D warnings`) and full Rust + wrapper test suite pass',
      'Tag `v55.0.0-rc.1` and verify complete release asset set before promoting `v55.0.0`',
    ],
  },
];

function glHeaders() {
  const token = (process.env.GL_PAT_TOKEN || '').trim();
  if (!token) throw new Error('GL_PAT_TOKEN is required');
  return {
    'PRIVATE-TOKEN': token,
    'Content-Type': 'application/json',
    'User-Agent': 'helix-forge-taurifier-55-tracker',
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

function buildParentIssueBody(latestSha) {
  const today = new Date().toISOString().slice(0, 10);
  return [
    'Living tracker for **Taurifier `55.x`** — shifting to a **Tauri-native CLI** where upstream `cargo tauri` commands pass through verbatim and web-wrapper creation moves to a dedicated **`taurifier wrap <url>`** command (dropping `--scaffold`).',
    '',
    '## 📊 Status At A Glance',
    '',
    '| Area | Target | State | Notes |',
    '| --- | --- | --- | --- |',
    '| Milestone | `55.x` | ⏳ Planned | Follows `54.x` (Rust builder) and precedes `56.x` (Tauri v3) |',
    '| Upstream Pass-Through | `cargo tauri` | 🔄 Scoped | Full arg arrays forwarded verbatim — zero flag drift |',
    '| Web-Wrapper Init | `taurifier wrap <url>` | 🔄 Scoped | Replaces `--scaffold`; stamps options/crates/inject/adguard |',
    `| Branch | \`${TRACK_BRANCH}\` | 🔄 Active | Updated via HELIX Forge tracker runs & daily \`13:30 UTC\` (\`${today}\`) |`,
    '',
    '## 🧭 Command Routing Architecture',
    '',
    '```mermaid',
    'flowchart LR',
    '  CLI["taurifier <cmd> [args...]"] --> Route{"Command Type"}',
    '  Route -->|"init / dev / build / icon / info / android / ios / signer / add / plugin / migrate / completions"| Tauri["cargo tauri <cmd> [args...] (verbatim)"]',
    '  Route -->|"wrap <url>"| Wrap["Taurifier Wrap Pipeline (template + options + crates)"]',
    '  Route -->|"resolve / normalize / sanitize / crates"| Extras["Taurifier-Only Helpers"]',
    '```',
    '',
    '## 🗺️ Command Surface (`54.x` → `55.x`)',
    '',
    '| Command | Owner | Notes |',
    '| --- | --- | --- |',
    '| `init`, `dev`, `build`, `icon`, `info` | Upstream `cargo tauri` | Verbatim pass-through with all upstream flags |',
    '| `android`, `ios`, `signer`, `add`, `plugin`, `migrate`, `completions` | Upstream `cargo tauri` | Verbatim pass-through with all upstream flags |',
    '| `wrap <url> [out] [options...]` | Taurifier | Dedicated web-wrapper generator (replaces `--scaffold`) |',
    '| `resolve`, `normalize`, `sanitize`, `crates` | Taurifier | Capabilities upstream Tauri does not provide |',
    '',
    '## ✅ Master Checklist',
    '',
    '- [ ] Complete verbatim pass-through for native `cargo tauri` commands',
    '- [ ] Implement `taurifier wrap <url>` and remove `--scaffold`',
    '- [ ] Slim CLI to Taurifier-only commands with zero flag collisions',
    '- [ ] Update docs and `54.x → 55.x` migration guide',
    '- [ ] Verify across Linux, macOS, and Windows before tagging `v55.0.0-rc.1`',
    '',
    `<!-- TAURIFIER_55_LAST_SHA:${latestSha} -->`,
  ].join('\n');
}

function buildWorkstreamBody(ws, parentIid) {
  return [
    `${ws.summary}`,
    '',
    `- **Parent tracker:** !${parentIid}`,
    '- **Target milestone:** `55.x`',
    '',
    '## ✅ Checklist',
    '',
    ...ws.checklist.map((item) => `- [ ] ${item}`),
    '',
    `<!-- TAURIFIER_55_WORKSTREAM:${ws.id} -->`,
  ].join('\n');
}

function buildProgressComment(newCommits, compare, audit) {
  const today = new Date().toISOString().slice(0, 10);
  const lines = [
    `## 🛠️ Daily Code Evaluation — \`${BASE_BRANCH}...${TRACK_BRANCH}\` (\`${today}\`)`,
    '',
    '### 📊 Branch Comparison',
    '',
    '| Metric | Value |',
    '| --- | --- |',
    `| Commits ahead of \`${BASE_BRANCH}\` | \`${compare.aheadBy}\` |`,
    `| Commits behind \`${BASE_BRANCH}\` | \`${compare.behindBy >= 0 ? compare.behindBy : 'unknown'}\` |`,
    `| Files changed vs \`${BASE_BRANCH}\` | \`${compare.filesChanged}\` |`,
    `| New commits since last check | \`${newCommits.length}\` |`,
    '',
    '### 🔍 Code Audit (Needed vs Completed on `' + TRACK_BRANCH + '`)',
    '',
    '| Requirement | Status | Evidence |',
    '| --- | --- | --- |',
    ...audit.map((row) => `| ${row.label} | ${row.done ? '✅ Done' : '⏳ Needed'} | ${escapeCell(row.evidence)} |`),
    '',
  ];

  if (compare.files.length > 0) {
    lines.push('### 📂 Changed Files');
    lines.push('');
    for (const f of compare.files.slice(0, 20)) {
      lines.push(`- \`${f.status}\` \`${f.filename}\` (+\`${f.additions}\` / -\`${f.deletions}\`)`);
    }
    if (compare.files.length > 20) {
      lines.push(`- _…and ${compare.files.length - 20} more file(s)._`);
    }
    lines.push('');
  }

  lines.push('### 📝 Commits');
  lines.push('');
  if (newCommits.length === 0) {
    lines.push(`- _No new commits on \`${TRACK_BRANCH}\` since last check._`);
  } else {
    for (const c of newCommits.slice(0, 20)) {
      lines.push(`- \`${c.date}\` [\`${c.shortSha}\`](${c.url}) — ${c.title}`);
    }
    if (newCommits.length > 20) {
      lines.push(`- _…and ${newCommits.length - 20} more commit(s)._`);
    }
  }
  return lines.join('\n');
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: glHeaders() });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} ${res.statusText} for ${url}${body ? `: ${body.slice(0, 200)}` : ''}`);
  }
  return res.json();
}

function mapCommit(entry) {
  const sha = String(entry.id ?? entry.sha ?? '');
  return {
    sha,
    shortSha: String(entry.short_id ?? sha.slice(0, 7)),
    date: String(entry.committed_date ?? entry.authored_date ?? entry.created_at ?? '').slice(0, 10),
    url: `https://gitlab.com/${PROJECT_PATH}/-/commit/${sha}`,
    title: String(entry.title ?? entry.message ?? '').split('\n')[0].trim(),
  };
}

async function fetchCommits() {
  const data = await fetchJson(`${API}/repository/commits?ref_name=${encodeURIComponent(TRACK_BRANCH)}&per_page=30`);
  if (!Array.isArray(data)) throw new Error('Unexpected commits payload.');
  return data.map(mapCommit);
}

async function fetchBranchCompare() {
  const data = await fetchJson(
    `${API}/repository/compare?from=${encodeURIComponent(BASE_BRANCH)}&to=${encodeURIComponent(TRACK_BRANCH)}&straight=true`,
  );
  const commits = Array.isArray(data.commits) ? data.commits.map(mapCommit) : [];
  const diffs = Array.isArray(data.diffs) ? data.diffs : [];
  const files = diffs.map((d) => {
    let additions = 0;
    let deletions = 0;
    for (const line of String(d.diff ?? '').split('\n')) {
      if (line.startsWith('+') && !line.startsWith('+++')) additions += 1;
      else if (line.startsWith('-') && !line.startsWith('---')) deletions += 1;
    }
    return {
      filename: String(d.new_path ?? d.old_path ?? ''),
      status: d.deleted_file ? 'deleted' : d.new_file ? 'added' : d.renamed_file ? 'renamed' : 'modified',
      additions,
      deletions,
    };
  });
  let behindBy = -1;
  try {
    const rev = await fetchJson(
      `${API}/repository/compare?from=${encodeURIComponent(TRACK_BRANCH)}&to=${encodeURIComponent(BASE_BRANCH)}&straight=true`,
    );
    behindBy = Array.isArray(rev.commits) ? rev.commits.length : -1;
  } catch {
    behindBy = -1;
  }
  return { aheadBy: commits.length, behindBy, filesChanged: files.length, files, commits };
}

async function fetchRepoText(filePath, ref) {
  try {
    const res = await fetch(
      `${API}/repository/files/${encodeURIComponent(filePath)}/raw?ref=${encodeURIComponent(ref)}`,
      { headers: glHeaders() },
    );
    if (!res.ok) return '';
    return await res.text();
  } catch {
    return '';
  }
}

async function evaluateCode(ref) {
  const [mainRs, cliRs, executeRs, passthroughRs, readmeMd] = await Promise.all([
    fetchRepoText('builder/src/main.rs', ref),
    fetchRepoText('builder/src/options/cli.rs', ref),
    fetchRepoText('builder/src/build/execute.rs', ref),
    fetchRepoText('builder/src/build/tauri_passthrough.rs', ref),
    fetchRepoText('README.md', ref),
  ]);

  // The removed-flag error guidance contains the literal string, so
  // detect the actual parse arm / model field instead.
  const hasScaffold = cliRs.includes('"--scaffold" =>') || mainRs.includes('pub scaffold');
  const hasWrapCmd = mainRs.includes('"wrap"');
  const nativeCmds = ['init', 'dev', 'build', 'icon', 'info', 'android', 'ios', 'signer', 'add', 'plugin', 'migrate', 'completions'];
  const forwardedCount = nativeCmds.filter(
    (cmd) =>
      mainRs.includes(`"${cmd}"`) ||
      executeRs.includes(`"${cmd}"`) ||
      passthroughRs.includes(`"${cmd}"`),
  ).length;
  const docsMentionWrap = /\btaurifier wrap\b/.test(readmeMd);

  return [
    {
      label: 'Remove `--scaffold` from Rust CLI',
      done: !hasScaffold,
      evidence: hasScaffold ? '`--scaffold` parse arm / model field still present' : 'Removed from parser & usage',
    },
    {
      label: 'Add `taurifier wrap <url>` command',
      done: hasWrapCmd,
      evidence: hasWrapCmd ? 'Found `"wrap"` dispatch in `builder/src/main.rs`' : 'Not yet present in `builder/src/main.rs`',
    },
    {
      label: 'Forward native `cargo tauri` subcommands verbatim',
      done: forwardedCount === nativeCmds.length,
      evidence: `Matched \`${forwardedCount}/${nativeCmds.length}\` upstream subcommand names in \`builder/src/\``,
    },
    {
      label: 'Update docs for `55.x`',
      done: docsMentionWrap,
      evidence: docsMentionWrap ? 'README documents `taurifier wrap`' : 'README does not mention `taurifier wrap` yet',
    },
  ];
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

function findParentIssue(issues) {
  return issues.find((i) => i.title === ISSUE_TITLE && i.state === 'opened') ?? null;
}

let cachedProjectId = null;
async function projectNumericId() {
  if (cachedProjectId === null) {
    const data = await fetchJson(API);
    cachedProjectId = data.id;
  }
  return cachedProjectId;
}

async function createIssue(title, description) {
  return fetchJson(`${API}/issues`, {
    method: 'POST',
    body: JSON.stringify({ title, description }),
  });
}

async function addComment(iid, body) {
  return fetchJson(`${API}/issues/${iid}/notes`, {
    method: 'POST',
    body: JSON.stringify({ body }),
  });
}

async function updateIssueBody(iid, description) {
  return fetchJson(`${API}/issues/${iid}`, {
    method: 'PUT',
    body: JSON.stringify({ description }),
  });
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

async function ensureWorkstreamIssues(parentIid, openIssues) {
  let attached = 0;
  for (const ws of WORKSTREAMS) {
    const already = openIssues.some(
      (s) =>
        String(s.description ?? '').includes(`<!-- TAURIFIER_55_WORKSTREAM:${ws.id} -->`) ||
        String(s.title ?? '') === ws.title,
    );
    if (already) continue;

    if (DRY_RUN) {
      console.log(`[DRY-RUN] Would create & link workstream issue under !${parentIid}: ${ws.title}`);
      attached += 1;
      continue;
    }

    const created = await createIssue(ws.title, buildWorkstreamBody(ws, parentIid));
    await linkIssues(parentIid, created.iid);
    openIssues.push(created);
    console.log(`Attached workstream issue !${created.iid} to parent !${parentIid}: ${ws.title}`);
    attached += 1;
  }
  return attached;
}

async function main() {
  const [commits, compare, audit] = await Promise.all([
    fetchCommits(),
    fetchBranchCompare(),
    evaluateCode(TRACK_BRANCH),
  ]);
  if (commits.length === 0) {
    console.log('No commits returned.');
    return;
  }
  const latestSha = commits[0].sha;
  const openIssues = await listOpenIssues();
  const existing = findParentIssue(openIssues);

  if (!existing) {
    const body = buildParentIssueBody(latestSha);
    const seedComment = buildProgressComment([], compare, audit);
    if (DRY_RUN) {
      console.log(`[DRY-RUN] Would create parent issue "${ISSUE_TITLE}" in ${PROJECT_PATH}`);
      console.log(body);
      console.log('\n--- Seed Evaluation Comment ---\n');
      console.log(seedComment);
      console.log('\n--- Planned Workstream Issues ---\n');
      for (const ws of WORKSTREAMS) console.log(`- ${ws.title}`);
      return;
    }
    const created = await createIssue(ISSUE_TITLE, body);
    await addComment(created.iid, seedComment);
    const attached = await ensureWorkstreamIssues(created.iid, openIssues);
    console.log(`Created parent issue !${created.iid} (${created.web_url}) with ${attached} workstream issue(s).`);
    return;
  }

  const attached = await ensureWorkstreamIssues(existing.iid, openIssues);

  const match = String(existing.description ?? '').match(SHA_MARKER_RE);
  const lastSha = match ? match[1] : '';
  const idx = lastSha ? commits.findIndex((c) => c.sha.startsWith(lastSha)) : 5;
  const newCommits = idx === -1 ? commits : commits.slice(0, idx);

  if (newCommits.length === 0 && compare.aheadBy === 0 && !DRY_RUN) {
    console.log(
      `Issue !${existing.iid} is up to date (last SHA ${lastSha.slice(0, 7)}, ${TRACK_BRANCH} has 0 commits ahead of ${BASE_BRANCH}, ${attached} new workstream issue(s)).`,
    );
    return;
  }

  const comment = buildProgressComment(newCommits, compare, audit);
  const updatedBody = match
    ? existing.description.replace(SHA_MARKER_RE, `<!-- TAURIFIER_55_LAST_SHA:${latestSha} -->`)
    : `${existing.description ?? ''}\n\n<!-- TAURIFIER_55_LAST_SHA:${latestSha} -->`;

  if (DRY_RUN) {
    console.log(`[DRY-RUN] Would comment on issue !${existing.iid} (${compare.aheadBy} ahead, ${newCommits.length} new):`);
    console.log(comment);
    return;
  }

  await addComment(existing.iid, comment);
  await updateIssueBody(existing.iid, updatedBody);
  console.log(
    `Updated issue !${existing.iid} with ${newCommits.length} new commit(s) (latest ${latestSha.slice(0, 7)}).`,
  );
}

main().catch((err) => {
  console.error(`ERROR: ${err.message}`);
  process.exit(1);
});
