# Security Policy

## Security Posture

**HELIX Test Lab** is the cross-platform test gate for HELIX Origin: reusable
GitHub Actions workflows and org-secret tooling. By design:

- This repository contains **no application code** — workflows fetch the
  target repository at run time, so nothing here can leak app source.
- Workflows are **least-privilege**: `permissions: contents: read` only, with
  concurrency groups that cancel superseded runs.
- **Secrets are org-wide** (GitHub org secrets, visibility: all repos), never
  per-repo. Values live only in the org folder's `.env`, outside every
  repository, and are documented here by name only (`.env.example`).
- `scripts/sync-org-secrets.mjs` passes values to `gh` via **stdin**, never on
  the command line, never prints them, and never deletes a secret — empty or
  missing sources are skipped, not overwritten.
- Certificate and key material is never tracked (`*.pfx`, `*.key`,
  `*.p12`, `*.keystore`, `.env*` are gitignored).

## Reporting a Vulnerability

If you discover a security flaw — such as a workflow leaking a token, a
secrets-handling gap, or unsafe target-repository handling — please report it
responsibly:

- Open a **Private Security Advisory** on [GitHub Security Advisories](https://github.com/HELIX-Origin-Dev/helix-test-lab/security/advisories/new).
- Do not publicly disclose vulnerabilities before a fix is published.
- Include the workflow or script involved, reproduction steps, and expected
  vs. actual behavior.
