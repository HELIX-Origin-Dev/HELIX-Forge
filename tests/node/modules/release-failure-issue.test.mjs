import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import {
  extractErrorSnippet,
  formatFailedLines,
  renderFailureIssue,
  sanitizeLogLine,
  selectGenuineFailedJobs,
} from '../../../scripts/render-release-failure-issue.mjs';

const LAB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SCRIPT = path.join(LAB, 'scripts', 'render-release-failure-issue.mjs');
const TEMPLATE = path.join(LAB, 'templates', 'release-failure-issue.md');

describe('render-release-failure-issue', () => {
  it('filters out capacity skips with empty steps and keeps genuine failures', () => {
    const jobs = [
      { id: 1, name: 'Build Windows (x64)', conclusion: 'failure', steps: [] },
      {
        id: 2,
        name: 'Build Linux (x64)',
        conclusion: 'failure',
        steps: [
          { name: 'Checkout', conclusion: 'success' },
          { name: 'Build Linux packages', conclusion: 'failure' },
        ],
      },
      {
        id: 3,
        name: 'Report genuine packaging failures (one issue per run)',
        conclusion: 'failure',
        steps: [{ name: 'Open issue', conclusion: 'failure' }],
      },
    ];
    const pkg = selectGenuineFailedJobs(jobs, 'packaging');
    assert.equal(pkg.length, 1);
    assert.equal(pkg[0].name, 'Build Linux (x64)');
    assert.deepEqual(pkg[0].failedSteps, ['Build Linux packages']);
  });

  it('sanitizes ANSI, timestamps, and secrets and extracts error context', () => {
    const fakeToken = ['ghp', '_abcdefghijklmnopqrstuvwxyz123456'].join('');
    const raw = [
      '2026-12-18T12:00:00.123456Z \x1b[31m##[error]Process completed with exit code 1.\x1b[0m',
      `2026-12-18T12:00:01.000000Z token=${fakeToken}`,
      '2026-12-18T12:00:02.000000Z ##[group]Post Checkout',
      '2026-12-18T12:00:03.000000Z should be omitted',
    ].join('\n');
    const cleaned = sanitizeLogLine(raw.split('\n')[1]);
    assert.match(cleaned, /<REDACTED_TOKEN>/);
    assert.doesNotMatch(cleaned, /ghp_/);

    const snippet = extractErrorSnippet(raw, ['Package']);
    assert.match(snippet, /Failed step\(s\): Package/);
    assert.match(snippet, /##\[error\]Process completed with exit code 1\./);
    assert.doesNotMatch(snippet, /should be omitted/);
  });

  it('renders template with failed step lines, error logs, and updated next steps', () => {
    const templateText = fs.readFileSync(TEMPLATE, 'utf8');
    const failedJobs = [
      { id: 101, name: 'Build Windows (x64)', failedSteps: ['Build Windows installer'] },
    ];
    const out = renderFailureIssue({
      templateText,
      tag: 'v0.7.0',
      runUrl: 'https://github.com/HELIX-Origin-Dev/nh-reader/actions/runs/42',
      failedJobs,
      mode: 'packaging',
      getJobLog: () => '2026-12-18T12:00:00Z ##[error]makensis failed with exit code 1',
    });
    assert.match(out, /Windows x64.*Build Windows installer/);
    assert.match(out, /📍 Failure point/);
    assert.match(out, /release is left intact/);
    assert.match(out, /Retry: fix on main/);
    assert.match(out, /flowchart LR/);
    assert.match(out, /## 📋 Error logs/);
    assert.match(out, /makensis failed with exit code 1/);
    assert.match(out, /Review the \*\*📋 Error logs\*\* section above/);
    assert.match(formatFailedLines(failedJobs, 'all'), /Build Windows \(x64\)/);
  });

  it('runs end-to-end via CLI against offline job/log fixtures', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'htl-fail-issue-'));
    try {
      const jobsFile = path.join(tmp, 'jobs.json');
      const logsDir = path.join(tmp, 'logs');
      const outPath = path.join(tmp, 'issue.md');
      fs.mkdirSync(logsDir);
      fs.writeFileSync(
        jobsFile,
        JSON.stringify({
          jobs: [
            {
              id: 55,
              name: 'Build Android (apk)',
              conclusion: 'failure',
              steps: [{ name: 'Build APK', conclusion: 'failure' }],
            },
          ],
        })
      );
      fs.writeFileSync(path.join(logsDir, '55.log'), '2026-12-18T12:00:00Z Error: Gradle task failed\n');
      const res = spawnSync(
        process.execPath,
        [
          SCRIPT,
          '--repo',
          'HELIX-Origin-Dev/nh-reader',
          '--run-id',
          '99',
          '--tag',
          'v0.7.0',
          '--template',
          TEMPLATE,
          '--out',
          outPath,
          '--scope',
          'packaging',
          '--jobs-file',
          jobsFile,
          '--logs-dir',
          logsDir,
        ],
        { encoding: 'utf8' }
      );
      assert.equal(res.status, 0, res.stderr);
      const body = fs.readFileSync(outPath, 'utf8');
      assert.match(body, /Android APK/);
      assert.match(body, /Gradle task failed/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
