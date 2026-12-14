# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
The version source is the repository-root `VERSION` file.

## [Unreleased]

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
