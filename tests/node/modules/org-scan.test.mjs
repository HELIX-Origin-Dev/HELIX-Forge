import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildIssueBody, buildMermaid, summarizeAlerts } from '../../../scripts/org-scan.mjs';

const fakeScan = {
  entry: { dir: 'demo-app', slug: 'HELIX-Origin-Dev/demo-app' },
  sha: 'abc1234',
  ecosystem: 'node',
  results: [
    { level: 'fail', area: 'platform', message: 'src/main/x.ts:1: branches on process.platform' },
    { level: 'warn', area: 'standards', message: 'src/a.ts: CRLF line endings' },
  ],
  alerts: {
    unavailable: false,
    codeScanning: {
      total: 3, critical: 1, high: 1, medium: 1, low: 0,
      byRule: new Map([['js/xss', { count: 2, sample: 'src/a.ts:10' }]]),
    },
    dependabot: {
      total: 2, critical: 0, high: 1, medium: 1, low: 0,
      items: [{ severity: 'high', ecosystem: 'npm', name: 'lodash', patched: '4.17.21' }],
    },
    secretScanning: {
      total: 1,
      byType: new Map([['GitHub Token', { count: 1, sample: 'config/x.txt:3' }]]),
    },
    recentRuns: { sampled: 10, failures: 2 },
    actionableCount: 4,
    totalCount: 6,
  },
};

describe('org-scan report building', () => {
  it('builds a mermaid flow with failing area + security nodes', () => {
    const mermaid = buildMermaid(fakeScan);
    assert.match(mermaid, /flowchart TD/);
    assert.match(mermaid, /platform: 1 failure/);
    assert.match(mermaid, /Security signals/);
    assert.match(mermaid, /class A_platform bad/);
    assert.match(mermaid, /class SEC bad/);
  });

  it('includes the flow diagram only when the scan has areas to show', () => {
    const body = buildIssueBody(fakeScan, '2026-12-17T00:00:00.000Z');
    assert.match(body, /Org scan findings — demo-app/);
    assert.match(body, /```mermaid/);
    const empty = buildIssueBody(
      { ...fakeScan, results: [] },
      '2026-12-17T00:00:00.000Z',
    );
    assert.doesNotMatch(empty, /```mermaid/);
    assert.doesNotMatch(empty, /Flow diagram/);
  });

  it('builds an issue body with summary, security section, findings', () => {
    const body = buildIssueBody(fakeScan, '2026-12-17T00:00:00.000Z');
    assert.match(body, /Org scan findings — demo-app/);
    assert.match(body, /```mermaid/);
    assert.match(body, /Security & dependency alerts/);
    assert.match(body, /CodeQL code-scanning \| 1 \| 1 \| 1 \| 0 \| 3/);
    assert.match(body, /branches on process\.platform/);
    assert.match(body, /org-scan: helix-test-lab global suite/);
    assert.match(body, /How to reproduce/);
  });

  it('summarizes raw alerts into buckets + actionable count', () => {
    const summary = summarizeAlerts({
      codeScanning: [
        { rule: { id: 'js/a', severity: 'error', security_severity: '9.8' }, most_recent_instance: { location: { path: 'a.ts', start_line: 1 } } },
        { rule: { id: 'js/b', severity: 'warning' }, most_recent_instance: null },
      ],
      dependabot: [
        { security_advisory: { severity: 'critical' }, dependency: { package: { ecosystem: 'npm', name: 'x' } }, vulnerability: { first_patched_version: { identifier: '1.0.1' } } },
      ],
      secretScanning: [{ secret_type: 'gh_token', secret_type_display_name: 'GitHub Token', locations: [{ path: 'f.txt', start_line: 2 }] }],
      recentRuns: [{ conclusion: 'failure' }, { conclusion: 'success' }],
    });
    assert.equal(summary.codeScanning.critical, 1);
    assert.equal(summary.codeScanning.medium, 1);
    assert.equal(summary.dependabot.critical, 1);
    assert.equal(summary.secretScanning.total, 1);
    assert.equal(summary.actionableCount, 3); // CS critical 1 + Dependabot critical 1 + secret 1
    assert.equal(summary.recentRuns.failures, 1);
  });
});
