# Security Policy

## Security Posture

**HELIX Forge** is HELIX Origin's internal cross-platform test gate and shared automation infrastructure: reusable GitHub Actions workflows and org-secret tooling. By design:

- This repository contains **no application code** — workflows fetch the target repository at run time, so nothing here can leak app source.
- Workflows are **least-privilege**: `permissions: contents: read` only, with concurrency groups that cancel superseded runs.
- **Secrets are org-wide** (GitHub org secrets, visibility: all repos), never per-repo. Values live only in the org folder's `.env`, outside every repository, and are documented here by name only (`.env.example`).
- Secret values are applied directly per store (GitHub org secrets, GitLab group variables, Worker secrets) via stdin/environment, never on the command line; there is no sync script, and missing/empty sources never delete an existing secret.
- Certificate and key material is never tracked (`*.pfx`, `*.key`, `*.p12`, `*.keystore`, `.env*` are gitignored).

## Reporting a Vulnerability

If you discover a security flaw — such as a workflow leaking a token, a secrets-handling gap, or unsafe target-repository handling — please report it responsibly:

- Open a **Private Security Advisory** on [GitHub Security Advisories](https://github.com/HELIX-Origin-Dev/HELIX-Forge/security/advisories/new).
- Do not publicly disclose vulnerabilities before a fix is published.
- Include the workflow or script involved, reproduction steps, and expected vs. actual behavior.
