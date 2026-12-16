# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
The version source is the repository-root `VERSION` file.

## [Unreleased]

### Added

- **`electron-package` profile** — the full Electron gate (global/typecheck/lint) plus build, packaging, and the signed Windows installer compile, with signature verification. App release workflows dispatch their repo's `ci.yml` with the release tag as ref to run it and reuse its uploaded artifacts by SHA; branch-push CI is validation-only (`electron`), so packaging happens exactly once, at release scope, triggered by the release workflow alone.
- **Windows installer signing in the gate** — when the org `WINDOWS_CERTIFICATE*` secrets are present and the profile is `electron-package`, `test-matrix.yml` prepares the thumbprint-verified PFX (`HELIX_CODESIGN_PFX`) so the CI-built installer is signed with the same cert as releases.
- **Electron binary caching** — `.electron-cache` via `electron_config_cache` (the env var `electron/install.js` reads), keyed by the target lockfile.
- **Lab CI integration legs** — gate-relevant pushes now also run the `electron` profile against nh-reader + r34v-player and `powershell` against windows-utility-manager (at the change's lab ref), since most gate features are only exercised by consumer repos; an `electron-package` packaging smoke against nh-reader is available via manual dispatch (`run_package_smoke`). Triggers are path-scoped to gate-relevant files (portal/docs-only pushes deploy via Pages instead).

### Changed

- **Prepackaged macOS builds dropped** — the `electron-package` profile no longer runs a macOS leg (macOS hosted runners repeatedly failed to come online). Electron releases ship Windows + Linux artifacts; macOS is source-build only, built by users on their own machines. The `electron` validation profile likewise runs Windows + Linux only (its lanes are platform-independent; mac legs only produced stuck acquisition-timeout runs).
- **Node LTS everywhere** — workflows use `node-version: lts/*` (never an unsupported/Current-only pin); `actions/cache` v4→v6 and `actions/upload-artifact` v4→v7 (v4 majors target the deprecated Node 20 runner runtime).
- **`electron` profile is validation-only** — packaging steps moved to `electron-package`; run-time `onlyIfFile`/`whenEnv` evaluation lets producer/consumer step pairs (package → installer) run in one gate execution.

### Fixed

- **Global suite shell-scan exemption in CI** — the lab's own runner files are now exempt in sibling lab/target checkouts when byte-identical (previously every lab CI run failed on the runner's own `shell:true` spawns; regression tests cover both layouts).

## [0.1.0] - 2026-12-14

### Added

- `test-matrix.yml` — the cross-platform test gate as one reusable workflow
  (`workflow_call`) plus ad-hoc runs (`workflow_dispatch`) against any HELIX
  repository and ref: the same gate command (typecheck · suite · build) on
  `windows-latest`, `ubuntu-latest` and `macos-latest`.
- `scripts/sync-org-secrets.mjs` — syncs the org folder's `.env` into GitHub
  **org** secrets, with the file-backed mapping of the legacy
  `upload-helix-origin-secrets` scripts (key files under
  `certificates/certs/`), values via stdin, nothing printed, no deletions.
- `.env.example` — the org-wide secret names, documented; real values stay
  outside every repository.
- `docs/` — usage documentation (getting started, workflow anatomy, secrets
  model, the local gate). This repository deliberately ships **no portal
  site**; the docs folder is the documentation surface.
