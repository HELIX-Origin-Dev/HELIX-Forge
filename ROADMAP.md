# 🗺️ HELIX Forge — Project Roadmap

Shared cross-OS CI test matrix, release workflow templates, manual runner sandboxes, and repository automation infrastructure.

## 📊 Status At A Glance

| Area | Current State | Notes |
| --- | --- | --- |
| Test Gate | ✅ Live | Reusable 3-OS `test-matrix` workflow (validation lanes only — never packaging) |
| Release & Catalogue Workflows | ✅ Live | `gitlab-release.yml` dispatch (manifest legs, bounded cancelled-leg auto-retry) + hourly `:47` rc promotion + daily asset sweep + weekly macOS backfill |
| Org Operations | ✅ Live | Org scan, daily run-cleanup sweep, hub announcements, label sync/triage, shared `config.json` |
| Sandboxes & Mirrors | ✅ Live | Manual-dispatch Linux/macOS runner sandboxes and DryRun workflow mirrors (mutations stubbed) |

## 🧱 Infrastructure Architecture

```mermaid
flowchart LR
  CI["Repo CI Thin Triggers"] --> Matrix["test-matrix (Windows / macOS / Linux)"]
  Matrix --> Suites["Modular Suites (node / electron / tauri / powershell)"]
  Templates["Catalogue Workflows (release / promote / sweep / macOS weekly)"] --> Repos["Catalogue App Repos + GitLab Releases"]
  Sandbox["Manual Sandboxes"] --> Runners["On-Demand Hosted Runners"]
```

## ✅ Current State

- **Reusable Test Gate & Sandboxes:**
  - Runs modular validation suites (`node`, `electron`, `tauri`, `powershell`) across Windows, macOS, and Linux hosted runners.
  - Provides manual-dispatch Linux and macOS sandbox workflows for ad-hoc command checks and optional interactive debugging sessions.
- **Release Infrastructure & Templates:**
  - Maintains the GitLab catalogue workflow family: `gitlab-release.yml` (per-slug dispatch, manifest-driven legs, exists-aware attach, bounded auto-retry on cancelled legs only), `gitlab-promote-rc.yml` (hourly `:47` `-rc.N` → `vX.Y.Z`), `gitlab-asset-sweep.yml` (daily missing-leg backfill), and `gitlab-macos-weekly.yml` (weekly macOS/iOS backfill), alongside the GitHub release templates and DryRun mirrors.
  - Enforces bounded retry loops on `SHA256SUMS.txt` uploads to prevent parallel release-asset 422 races.
- **Automation:**
  - Automates org scans, stale/cancelled run cleanup, hub announcements, and label/triage synchronization.

## 🚫 Deliberately Absent

- **Packaging In The Gate:** Quality validation lanes only; packaging happens strictly in release workflows.
- **VM-In-VM Testing:** Full VM lifecycle checks run directly on physical dev hosts, never nested inside CI runners.
- **Publishing From Harnesses:** DryRun mirrors and sandboxes never create releases, attach assets, or open tracking issues.

## 🚀 Planned Milestones & Features

| Milestone | Status | Scope |
| --- | --- | --- |
| Forkable Test Suite Rebuild | Planned | Restructure as a standalone reusable test suite with setup/install scripts and TUI surfaces |
| Per-Platform Build Splits | Planned | Separate Windows/Linux/macOS/Mobile build workflows feeding release publish/promotion |
| Slug Rename Completion | Planned | Finalize local folder naming, `config.json` `dir` keys, and portal domain/CNAME alignment |

- **Reusable Suite Architecture:**
  - Rebuild into a clean, forkable test suite usable both locally and from CI workflows, integrating interactive three-pane TUI surfaces and host-side Linux VM verification tooling where helpful.
  - Keep the non-publishing devDependency-route regression harness intact across workflow migrations.
- **Workflow & Domain Cleanup:**
  - Split heavy packaging templates into dedicated per-platform build workflows feeding the release promotion workflow.
  - Complete slug rename alignment across config keys, local directories, and portal custom domain settings.
