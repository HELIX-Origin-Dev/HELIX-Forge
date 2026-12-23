#!/usr/bin/env node
/**
 * Render a release-failure tracking issue body with actual failing job/step
 * error logs fetched from GitHub Actions (`gh api`).
 *
 * Used by release.yml / release-scan.yml across HELIX Origin repos so
 * auto-opened failure issues include concrete error snippets instead of only
 * generic run-log links. Supports offline fixture inputs (`--jobs-file`,
 * `--logs-dir`) for deterministic unit testing.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const argVal = (name, fallback = undefined) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};

const repo = argVal('--repo', process.env.GITHUB_REPOSITORY || '');
const runId = argVal('--run-id', process.env.GITHUB_RUN_ID || '');
const tag = argVal('--tag', '');
const runUrl = argVal('--run-url', repo && runId ? `https://github.com/${repo}/actions/runs/${runId}` : '');
const templatePath = argVal('--template', '');
const outPath = argVal('--out', '.release-failure.md');
const scope = argVal('--scope', 'all'); // 'packaging' | 'all'
const jobsFile = argVal('--jobs-file', '');
const logsDir = argVal('--logs-dir', '');

const MAX_LINES_PER_JOB = 45;
const MAX_CHARS_PER_JOB = 3500;
const MAX_TOTAL_CHARS = 14000;

const ANSI_RE = /\x1b\[[0-9;]*[a-zA-Z]/g;
const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\s?/;

export function sanitizeLogLine(line) {
  let clean = String(line ?? '')
    .replace(ANSI_RE, '')
    .replace(TIMESTAMP_RE, '')
    .replace(/\r/g, '');
  clean = clean
    .replace(/\b(gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,})\b/g, '<REDACTED_TOKEN>')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._-]{16,}/gi, '$1<REDACTED_TOKEN>')
    .replace(/(-----BEGIN [A-Z ]*PRIVATE KEY-----)[\s\S]*/g, '$1 <REDACTED>');
  return clean;
}

export function extractErrorSnippet(rawLog, failedStepNames = []) {
  const rawLines = String(rawLog ?? '').split(/\r?\n/);
  const lines = [];
  for (const raw of rawLines) {
    const line = sanitizeLogLine(raw);
    if (line.startsWith('##[group]Post ') || line.startsWith('Post job cleanup.')) break;
    if (line.trim() === 'Cleaning up orphan processes') break;
    lines.push(line);
  }
  while (lines.length > 0 && !lines[lines.length - 1].trim()) lines.pop();
  if (lines.length === 0) return '(empty job log)';

  const errorPattern =
    /(##\[error\]|^\s*Error:|^\s*FAIL\b|failed with exit code|\berror TS\d+|\bException:|Execution failed for task|\bFATAL\b)/i;
  const errorIndices = [];
  for (let i = 0; i < lines.length; i++) {
    if (errorPattern.test(lines[i])) errorIndices.push(i);
  }

  let selected;
  if (errorIndices.length > 0) {
    const first = Math.max(0, errorIndices[0] - 8);
    const last = Math.min(lines.length, errorIndices[errorIndices.length - 1] + 6);
    if (last - first <= MAX_LINES_PER_JOB) {
      selected = lines.slice(first, last);
    } else {
      const headEnd = Math.min(lines.length, first + 20);
      const tailStart = Math.max(headEnd, last - (MAX_LINES_PER_JOB - 20));
      selected = [...lines.slice(first, headEnd), '… (middle lines omitted) …', ...lines.slice(tailStart, last)];
    }
  } else {
    selected = lines.slice(-MAX_LINES_PER_JOB);
  }

  const header = failedStepNames.length > 0 ? `Failed step(s): ${failedStepNames.join(', ')}\n` : '';
  let text = `${header}${selected.join('\n')}`.trim();
  if (text.length > MAX_CHARS_PER_JOB) {
    text = `… (truncated)\n${text.slice(-(MAX_CHARS_PER_JOB - 20))}`;
  }
  return text;
}

const ARCH_GROUPS = [
  ['Windows', 'x64', 'Windows x64'],
  ['Windows', 'arm64', 'Windows arm64'],
  ['Linux', 'x64', 'Linux x64'],
  ['Linux', 'arm64', 'Linux arm64'],
  ['macOS', 'x64', 'macOS x64'],
  ['macOS', 'arm64', 'macOS arm64'],
  ['Android', 'apk', 'Android APK'],
];

export function selectGenuineFailedJobs(jobs, mode = 'all') {
  const list = Array.isArray(jobs) ? jobs : [];
  return list
    .filter((job) => {
      const failedSteps = (job.steps ?? []).filter((s) => s.conclusion === 'failure');
      if (failedSteps.length === 0) return false;
      const name = String(job.name ?? '');
      if (mode === 'packaging') return name.startsWith('Build ');
      return !/^Report\b/i.test(name);
    })
    .map((job) => ({
      id: job.id,
      name: String(job.name ?? 'unknown'),
      failedSteps: (job.steps ?? [])
        .filter((s) => s.conclusion === 'failure')
        .map((s) => String(s.name ?? 'unknown')),
    }));
}

export function formatFailedLines(failedJobs, mode = 'all') {
  if (mode === 'packaging') {
    const lines = [];
    const matched = new Set();
    for (const [plat, arch, title] of ARCH_GROUPS) {
      const archRe = new RegExp(`(^|[, (])${arch}([,)]|$)`);
      const hits = failedJobs.filter(
        (j) => j.name.startsWith(`Build ${plat}`) && archRe.test(j.name)
      );
      if (hits.length > 0) {
        const desc = hits
          .map((j) => {
            matched.add(j.name);
            return j.failedSteps.length > 0
              ? `${j.name} (step: \`${j.failedSteps.join('`, `')}\`)`
              : j.name;
          })
          .join(', ');
        lines.push(`- **${title}:** ${desc}`);
      }
    }
    for (const j of failedJobs) {
      if (!matched.has(j.name)) {
        const steps = j.failedSteps.length > 0 ? ` (step: \`${j.failedSteps.join('`, `')}\`)` : '';
        lines.push(`- **${j.name}:** failure${steps}`);
      }
    }
    return lines.join('\n');
  }
  return failedJobs
    .map((j) => {
      const steps = j.failedSteps.length > 0 ? ` — failed step: \`${j.failedSteps.join('`, `')}\`` : '';
      return `- ${j.name} (failure${steps})`;
    })
    .join('\n');
}

// Failure-point diagram generated from the actual failed jobs:
// release published (intact) -> packaging legs -> failed legs ->
// this issue (the failure point) -> retry path. Not a generic
// workflow explainer.
export function buildFailureDiagram(failedJobs, tagVal) {
  // Compact left-to-right form: release (intact) -> the failed legs
  // in one node -> failure point (this issue) -> retry path.
  // Neutralize mermaid-significant characters in interpolated text:
  // quotes/newlines break the label, brackets/braces/semicolons/hash
  // break the graph grammar even inside quoted labels on GitHub's
  // renderer (the v53.0.1 TD diagram failed on exactly this class).
  const esc = (s) =>
    String(s)
      .replace(/["\r\n]+/g, ' ')
      .replace(/</g, '&lt;')
      .replace(/[\[\]{};#|]/g, ' ');
  const shown = failedJobs.slice(0, 6);
  const legLines = shown.map((job) => {
    const step = job.failedSteps.length > 0 ? job.failedSteps.join(', ') : 'unknown step';
    return `• ${esc(job.name)} — ${esc(step)}`;
  });
  if (failedJobs.length > shown.length) legLines.push(`• +${failedJobs.length - shown.length} more`);
  const lines = [
    '```mermaid',
    'flowchart LR',
    `    R["🚀 Release ${esc(tagVal)} published<br/>intact · successful legs attached"]`,
    `    R --> F["❌ Failed legs<br/>${legLines.join('<br/>')}"]`,
    '    F --> I["📍 Failure point<br/>this issue opened · failed legs marked manual-build"]',
    `    I --> N["Retry: fix on main → hourly release-scan<br/>rebuilds missing legs only"]`,
    '```',
  ];
  return lines.join('\n');
}

export function renderFailureIssue({ templateText, tag: tagVal, runUrl: urlVal, failedJobs, mode, getJobLog }) {
  const failedLines = formatFailedLines(failedJobs, mode);
  const blocks = [];
  let totalChars = 0;

  for (const job of failedJobs) {
    const summaryLabel =
      job.failedSteps.length > 0 ? `${job.name} — ${job.failedSteps.join(', ')}` : job.name;
    let bodyText;
    try {
      const raw = stripAnsi(getJobLog(job));
      bodyText = extractErrorSnippet(raw, job.failedSteps);
    } catch (err) {
      bodyText = `Could not fetch job log: ${String(err?.message || err)}`;
    }
    const block = `<details>\n<summary>${summaryLabel.replace(/[<>&]/g, '')}</summary>\n\n\`\`\`text\n${bodyText.replace(/```/g, "'''")}\n\`\`\`\n\n</details>`;
    if (totalChars + block.length > MAX_TOTAL_CHARS && blocks.length > 0) {
      blocks.push(`- Additional failed job logs omitted to stay within GitHub issue size limits (${job.name}).`);
      break;
    }
    blocks.push(block);
    totalChars += block.length;
  }

  const errorLogs = blocks.length > 0 ? blocks.join('\n\n') : '_No job error logs available._';
  let out = templateText
    .replaceAll('{{TAG}}', tagVal)
    .replaceAll('{{RUN_URL}}', urlVal)
    .replaceAll('{{FAILED_LINES}}', failedLines);

  if (out.includes('{{ERROR_LOGS}}')) {
    out = out.replaceAll('{{ERROR_LOGS}}', errorLogs);
  } else {
    out = `${out.trimEnd()}\n\n## 📋 Error logs\n\n${errorLogs}\n`;
  }
  const diagram = buildFailureDiagram(failedJobs, tagVal);
  if (out.includes('{{DIAGRAM}}')) {
    out = out.replaceAll('{{DIAGRAM}}', diagram);
  } else {
    const section = `## 🗺️ Where it failed\n\n${diagram}\n\n`;
    const idx = out.indexOf('## 📋 Error logs');
    out = idx >= 0 ? out.slice(0, idx) + section + out.slice(idx) : `${out.trimEnd()}\n\n${section}`;
  }
  return out.endsWith('\n') ? out : `${out}\n`;
}

function ghApiText(endpoint) {
  // Job logs contain terminal escape sequences; gh refuses to print
  // them without this flag (the failure this fixes: issue bodies
  // showed "Could not fetch job log" instead of the actual errors).
  return execFileSync('gh', ['api', endpoint, '--allow-escape-sequences'], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
}

export function stripAnsi(text) {
  return String(text)
    .replace(/\x1B\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\x1B\][^\x07]*(\x07|\x1B\\)/g, '')
    .replace(/\x1B[@-Z\\-_]/g, '');
}

function main() {
  if (!templatePath || !fs.existsSync(templatePath)) {
    throw new Error(`Missing --template file: ${templatePath}`);
  }
  const jobsPayload = jobsFile
    ? JSON.parse(fs.readFileSync(jobsFile, 'utf8'))
    : JSON.parse(ghApiText(`repos/${repo}/actions/runs/${runId}/jobs?per_page=100`));

  const failedJobs = selectGenuineFailedJobs(jobsPayload.jobs, scope);
  if (failedJobs.length === 0) {
    if (fs.existsSync(outPath)) fs.rmSync(outPath, { force: true });
    process.exit(0);
  }

  const templateText = fs.readFileSync(templatePath, 'utf8');
  const rendered = renderFailureIssue({
    templateText,
    tag,
    runUrl,
    failedJobs,
    mode: scope,
    getJobLog: (job) => {
      if (logsDir) {
        const p = path.join(logsDir, `${job.id}.log`);
        return fs.readFileSync(p, 'utf8');
      }
      return ghApiText(`repos/${repo}/actions/jobs/${job.id}/logs`);
    },
  });
  fs.writeFileSync(outPath, rendered, 'utf8');
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isCli) main();
