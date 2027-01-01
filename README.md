# HELIX Forge

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/branding/banners/readme-banner-1280x320-dark.png">
    <source media="(prefers-color-scheme: light)" srcset=".github/branding/banners/readme-banner-1280x320-light.png">
    <img src=".github/branding/banners/readme-banner-1280x320-dark.png" alt="HELIX Forge banner" width="100%">
  </picture>
</p>

<p>
  <a href="https://github.com/HELIX-Origin-Dev/HELIX-Forge/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/HELIX-Origin-Dev/HELIX-Forge/ci.yml?branch=main&amp;label=CI&amp;style=plastic&amp;labelColor=090b12" alt="CI" height="22" /></a>
  <a href="https://github.com/HELIX-Origin-Dev/HELIX-Forge/actions/workflows/test-matrix.yml"><img src="https://img.shields.io/github/actions/workflow/status/HELIX-Origin-Dev/HELIX-Forge/test-matrix.yml?branch=main&amp;label=Matrix&amp;style=plastic&amp;labelColor=090b12" alt="Matrix" height="22" /></a>
  <a href="https://github.com/HELIX-Origin-Dev/HELIX-Forge/actions/workflows/security-scan.yml"><img src="https://img.shields.io/github/actions/workflow/status/HELIX-Origin-Dev/HELIX-Forge/security-scan.yml?branch=main&amp;label=Security&amp;style=plastic&amp;labelColor=090b12" alt="Security" height="22" /></a>
  <a href="https://github.com/HELIX-Origin-Dev/HELIX-Forge/releases"><img src="https://img.shields.io/github/v/release/HELIX-Origin-Dev/HELIX-Forge?include_prereleases&amp;sort=semver&amp;display_name=tag&amp;label=Release&amp;style=plastic&amp;labelColor=090b12&amp;color=f43f5e" alt="Release" height="22" /></a>
  <a href="https://github.com/HELIX-Origin-Dev/HELIX-Forge/issues"><img src="https://img.shields.io/github/issues/HELIX-Origin-Dev/HELIX-Forge?label=Issues&amp;style=plastic&amp;labelColor=090b12&amp;color=818cf8" alt="Issues" height="22" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/HELIX-Origin-Dev/HELIX-Forge?label=License&amp;style=plastic&amp;labelColor=090b12&amp;color=38bdf8" alt="License" height="22" /></a>
</p>

**HELIX Origin's own internal test infrastructure**: the shared cross-platform **test gate** every org repository runs through, in one place. It is built for HELIX Origin's own repos and workflows and is primarily for org-internal use — the repo remains public under MIT, but it is **excluded from the org hub catalog** by design (internal infrastructure, not a catalogue app). This repo holds workflows and tooling only — **no app code ever lives here**; workflows fetch the target repository at run time, so the lab's visibility never dictates the apps' visibility.

## Why it exists

The apps ship to **Windows, macOS and Linux**, and tests have already caught bugs on one OS that another structurally could not see (a test silently skipping itself on Linux, plural grammar, filesystem path semantics). The rule this repo enforces: **a green run on one platform is never enough.**

- Locally, the gate runs against your clone on the host OS (fast loop).
- Here, every run is **tri-platform**: `windows-latest`, `ubuntu-latest`, `macos-latest`. The macOS leg is the one nothing local can replace (macOS may only be virtualized on Apple hardware).

## Documentation

Extensive docs live in [`docs/`](docs/README.md) — [getting started](docs/getting-started.md), [workflow anatomy](docs/workflows.md), the [secrets model](docs/secrets.md), and the [local gate](docs/local-gate.md). This repository deliberately ships **no portal site**; the docs folder is the documentation surface. The standard root set (README, LICENSE, CHANGELOG, SECURITY, CODE_OF_CONDUCT, .gitignore) is present per the org's repo standards.

## Usage

**Ad-hoc run against any repo/branch:**

Actions → *test-matrix* → *Run workflow* → `HELIX-Origin-Dev/NH-Reader` + ref.

**From an app repo (thin trigger, no test logic duplicated):**

```yaml
name: ci
on:
  push:
    branches: [main]
  workflow_dispatch:

jobs:
  cross-platform:
    uses: HELIX-Origin-Dev/HELIX-Forge/.github/workflows/test-matrix.yml@main
    with:
      repository: HELIX-Origin-Dev/XPlat-Lab
      ref: ${{ github.sha }}
      profile: node
    secrets: inherit
```

The gate definition lives in per-framework profiles under `tests/{node,electron,powershell,tauri}/profiles/*.json` and `tests/shared/profiles/none.json` alongside `tests/shared/core/gate.mjs` (each framework also exposes its own runner entrypoint at `tests/{node,electron,powershell,tauri}/test.mjs` plus `tests/powershell/test.ps1`): per-class profiles (`electron`, `node`, `powershell`, `tauri`, `none`) own the full step list, and the same runner executes locally against a clone. For Electron apps, branch/PR pushes run `electron` (validation only — install, global suite, typecheck, lint, build `--no-package`); Tauri apps run `tauri` (install, audit, frontend typecheck + build — never Rust compile or packaging). App packaging/shipping runs through the unified `gitlab-releases.yml` workflow (dispatch by `mode`/`target`/`kind`/`tag`, hourly promotion, daily asset sweep, daily macOS/iOS backfill, hourly retry guard) — never through this gate. App repos carry no test logic of their own.

## Secrets

Secrets are **org-wide** (GitHub org secrets, visibility: all repos; GitLab group variables for the catalogue workflows) — never per-repo. Values live only in the org folder's `signing/.env.secrets`, never tracked; this repo ships `.env.example` naming them. There is no sync script — rotations are applied directly per store (`gh secret set`, GitLab group variables, Worker secrets).

Current org secrets: `PAT_TOKEN`, `GL_PAT_TOKEN`, `CLOUDFLARE_TOKEN`, `NODE_AUTH_TOKEN`, the Tauri signing password (`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`), and the Windows code-signing set (`WINDOWS_CERTIFICATE*`, `WINDOWS_CODESIGN_CERT_THUMBPRINT`). Workflows use `${{ secrets.PAT_TOKEN || github.token }}` — public targets need nothing, non-public targets use the org PAT. See [docs/secrets.md](docs/secrets.md).

## Design notes

- **Public by design:** public-repo Actions minutes are unlimited and free on all three runners (macOS normally bills 10×) — the cost problem disappears.
- **Least privilege:** workflows read `contents: read` only; concurrency groups cancel superseded runs.
- **The gate command is shared** between local clones and CI (`tests/shared/core/gate.mjs`) — one definition, two executors.
