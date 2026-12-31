#!/usr/bin/env node
/**
 * Format and post an automated sandbox runner test report to a GitLab project
 * issue (new issue or comment on an existing issue).
 *
 * Uses GitLab API v4 via `GL_PAT_TOKEN` and supports `--dry-run` / `--out` for
 * offline inspection without making network calls.
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const argVal = (name, fallback = '') => {
  const idx = argv.indexOf(name);
  return idx >= 0 && argv[idx + 1] !== undefined ? argv[idx + 1] : fallback;
};
const hasFlag = (name) => argv.includes(name);

const project = argVal('--project', process.env.REPORT_GITLAB_PROJECT || '').trim();
const issueIid = argVal('--issue-iid', process.env.REPORT_ISSUE_IID || '').trim();
const titleOverride = argVal('--title', process.env.REPORT_ISSUE_TITLE || '').trim();
const labelsRaw = argVal('--labels', process.env.REPORT_LABELS || '').trim();
const platform = argVal('--platform', process.env.SANDBOX_PLATFORM || 'macOS').trim();
const runner = argVal('--runner', process.env.SANDBOX_RUNNER || 'macos-15').trim();
const command = argVal('--command', process.env.SANDBOX_COMMAND || '').trim();
const exitCodeRaw = argVal('--exit-code', process.env.SANDBOX_EXIT_CODE || '0').trim();
const durationSec = argVal('--duration-sec', process.env.SANDBOX_DURATION_SEC || '0').trim();
const envFile = argVal('--env-file', '');
const logFile = argVal('--log-file', '');
const sshEnabled = argVal('--ssh-enabled', process.env.SANDBOX_SSH_ENABLED || 'false') === 'true';
const runUrl = argVal(
  '--run-url',
  process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID
    ? `https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : '',
);
const runId = argVal('--run-id', process.env.GITHUB_RUN_ID || '');
const outPath = argVal('--out', '');
const dryRun = hasFlag('--dry-run');
const gitlabBase = (process.env.GITLAB_API_URL || 'https://gitlab.com/api/v4').replace(/\/$/, '');

const MAX_LOG_LINES = 80;
const MAX_LOG_CHARS = 6000;
const ANSI_RE = /\x1b\[[0-9;]*[a-zA-Z]/g;

export function sanitizeText(input) {
  return String(input ?? '')
    .replace(ANSI_RE, '')
    .replace(/\r/g, '')
    .replace(/\b(glpat-[A-Za-z0-9._-]{12,}|gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,})\b/g, '<REDACTED_TOKEN>')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._-]{16,}/gi, '$1<REDACTED_TOKEN>')
    .replace(/(-----BEGIN [A-Z ]*PRIVATE KEY-----)[\s\S]*/g, '$1 <REDACTED>');
}

function readOptionalFile(filePath) {
  if (!filePath) return '';
  try {
    return fs.readFileSync(path.resolve(filePath), 'utf8');
  } catch {
    return '';
  }
}

function boundExcerpt(rawLog) {
  const clean = sanitizeText(rawLog).trim();
  if (!clean) return '(no output captured)';
  const lines = clean.split('\n');
  let selected = lines;
  if (lines.length > MAX_LOG_LINES) {
    selected = [
      ...lines.slice(0, 20),
      `... (${lines.length - MAX_LOG_LINES} middle lines omitted) ...`,
      ...lines.slice(-(MAX_LOG_LINES - 20)),
    ];
  }
  let text = selected.join('\n');
  if (text.length > MAX_LOG_CHARS) {
    text = `... (truncated to last ${MAX_LOG_CHARS} chars)\n${text.slice(-MAX_LOG_CHARS)}`;
  }
  return text;
}

function escapeMermaidLabel(value) {
  return String(value ?? '').replace(/"/g, "'").replace(/[\r\n]+/g, ' ').trim();
}

function parseEnvFacts(rawEnv) {
  const facts = {};
  for (const line of sanitizeText(rawEnv).split('\n')) {
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();
    if (key && val) facts[key] = val;
  }
  return facts;
}

export function buildReportMarkdown({
  platform: targetPlatform,
  runner: targetRunner,
  command: cmd,
  exitCode,
  durationSec: elapsed,
  envFacts,
  logExcerpt,
  sshEnabled: sshOn,
  runUrl: url,
  runId: id,
}) {
  const numericExit = Number.parseInt(String(exitCode), 10);
  const passed = Number.isFinite(numericExit) && numericExit === 0;
  const statusBadge = passed ? 'Passed' : `Failed (exit ${Number.isFinite(numericExit) ? numericExit : exitCode})`;
  const resultNodeLabel = passed
    ? `Test Command ("Passed in ${elapsed}s")`
    : `Test Command ("Failed: exit ${exitCode} in ${elapsed}s")`;
  const sshNode = sshOn
    ? 'SSH["SSH Session (Upterm Ready)"]'
    : 'SSH["SSH Session (Skipped)"]';
  const osValue = envFacts.OS_VERSION || 'unknown';
  const archValue = envFacts.ARCH || 'unknown';
  const xcodeValue = envFacts.XCODE_VERSION || 'unavailable';
  const rustValue = envFacts.RUSTC_VERSION || 'unavailable';
  const iosTargets = envFacts.IOS_TARGETS || 'none';
  const timestamp = new Date().toISOString();

  const mermaid = [
    '```mermaid',
    'flowchart LR',
    `  Start["Dispatch (${escapeMermaidLabel(targetPlatform)} / ${escapeMermaidLabel(targetRunner)})"] --> Env["Probe Environment"]`,
    `  Env --> Cmd["${escapeMermaidLabel(resultNodeLabel)}"]`,
    `  Cmd --> Report["Post GitLab Report"]`,
    `  Report --> ${sshNode}`,
    '```',
  ].join('\n');

  const safeCommand = sanitizeText(cmd || '(no command supplied)');
  const safeExcerpt = boundExcerpt(logExcerpt);
  const runCell = url ? `[Run ${id || 'link'}](${url})` : (id || 'local');

  const sections = [
    `## 📊 Run Summary`,
    '',
    '| Field | Value |',
    '| :--- | :--- |',
    `| Platform | ${targetPlatform} |`,
    `| Runner | \`${targetRunner}\` |`,
    `| Status | **${statusBadge}** |`,
    `| Exit Code | \`${exitCode}\` |`,
    `| Duration | \`${elapsed}s\` |`,
    `| Timestamp (UTC) | \`${timestamp}\` |`,
    `| Workflow Run | ${runCell} |`,
    '',
    `## 🧭 Execution Flow`,
    '',
    mermaid,
    '',
    `## 🧪 Environment Details`,
    '',
    `- **Host Runner:** \`${targetRunner}\` (${osValue}, \`${archValue}\`)`,
    `  - **Xcode:** \`${xcodeValue}\``,
    `  - **Rust:** \`${rustValue}\``,
    `  - **Apple Targets:** \`${iosTargets}\``,
    `- **Interactive Access:** ${sshOn ? 'SSH session enabled (connection details written to workflow summary)' : 'SSH session disabled for this automated run'}`,
    '',
    `## 💻 Executed Command`,
    '',
    '```bash',
    safeCommand,
    '```',
    '',
    `## 📋 Output Excerpt`,
    '',
    '```text',
    safeExcerpt,
    '```',
  ];

  if (url) {
    sections.push('', `## 🔗 References`, '', `- **Workflow Run & Artifacts:** ${url}`);
  }

  return `${sections.join('\n')}\n`;
}

async function postToGitLab({ body, title, labels }) {
  const token = (process.env.GL_PAT_TOKEN || '').trim();
  if (!token) {
    throw new Error('GL_PAT_TOKEN is required to post the sandbox report to GitLab.');
  }
  const encodedProject = encodeURIComponent(project);
  const endpoint = issueIid
    ? `${gitlabBase}/projects/${encodedProject}/issues/${encodeURIComponent(issueIid)}/notes`
    : `${gitlabBase}/projects/${encodedProject}/issues`;
  const payload = issueIid
    ? { body }
    : {
        title,
        description: body,
        ...(labels.length > 0 ? { labels: labels.join(',') } : {}),
      };

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'PRIVATE-TOKEN': token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`GitLab API returned HTTP ${response.status}: ${sanitizeText(text).slice(0, 400)}`);
  }
  const parsed = JSON.parse(text);
  const targetUrl = parsed.web_url || `${gitlabBase}/projects/${encodedProject}/issues/${parsed.iid ?? issueIid}`;
  console.log(`Posted sandbox report to ${targetUrl}`);
}

async function main() {
  const envFacts = parseEnvFacts(readOptionalFile(envFile));
  const rawLog = readOptionalFile(logFile);
  const numericExit = Number.parseInt(exitCodeRaw, 10);
  const statusWord = Number.isFinite(numericExit) && numericExit === 0 ? 'Passed' : 'Failed';
  const defaultTitle = `[Sandbox][${platform}] ${statusWord} on ${runner}`;
  const title = titleOverride || defaultTitle;
  const labels = labelsRaw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  const markdown = buildReportMarkdown({
    platform,
    runner,
    command,
    exitCode: exitCodeRaw,
    durationSec,
    envFacts,
    logExcerpt: rawLog,
    sshEnabled,
    runUrl,
    runId,
  });

  if (outPath) {
    fs.writeFileSync(path.resolve(outPath), markdown, 'utf8');
    console.log(`Wrote sandbox report markdown to ${outPath}`);
  }

  if (dryRun || !project) {
    if (!outPath) process.stdout.write(markdown);
    return;
  }

  await postToGitLab({ body: markdown, title, labels });
}

main().catch((err) => {
  console.error(sanitizeText(err?.message || String(err)));
  process.exit(1);
});
