# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). The version source is the repository-root `VERSION` file.

## [Unreleased]

### Removed

- **Branding kit generator (`tools/branding/`):** deleted — the generator is retired (its outputs already live committed in each repo's `.github/branding/` kit), along with its LFS recovery copies/specs and the README's clone-without-branding-assets instructions. HELIX Forge is internal infrastructure, not a generic public project.

### Changed

- **Docs audited repo-wide:** root README/SECURITY/ROADMAP corrected (Forge naming, no sync script or machine paths, GitLab catalogue release model, hub.json retired — file deleted).

### Changed

- **Docs audited and rewritten:** `tauri` gate profile documented (getting-started/workflows/local-gate + profile description), GitLab catalogue workflows documented (release/promote/sweep/macOS-weekly/cleanup/deploy), secrets page rewritten (deleted sync tool and machine paths removed; current org secret inventory), macOS-leg claims corrected to the validation/packaging split, Forge (not Test Lab) naming throughout.

## [0.7.0] - 2026-12-30

### Fixed

- **Tracker markdown escaping:** `escapeCell` in both tracker scripts now escapes backslashes first, then pipes, then newlines (CodeQL `js/incomplete-sanitization` ×2 cleared).
- **GitLab release notes rendered from CHANGELOG:** the catalogue publish job now renders the canonical release-notes template (summary blockquote, at-a-glance table, emoji What-changed) from the tagged tree's CHANGELOG section, instead of a static one-liner — with the static text kept as fallback. Asset slots/table are omitted entirely in GitLab notes (conditional slot hiding needs HTML-comment markers GitLab markdown cannot host inside tables; GitLab lists release assets natively below the notes — markers remain for the decoupled multi-runner GitHub templates).
- **Promotion completeness is manifest-driven:** rc → stable promotion now derives required platform legs from each project's manifest (`targetPlatforms`) instead of demanding an `.apk` unconditionally — desktop-only apps (LZ Launcher, Pandora, YouTube, YouTube Music) can now promote (LZ `v0.13.0` was blocked by the old gate).

### Changed

- **Taurifier pin v55.4.1:** `gitlab-release.yml` pins `TAURIFIER_REF` to v55.4.1 (wrap frontend-generation fix for stock `tauri init` scaffolds).
- **No bundle-target overrides:** release legs no longer pass `--targets`; Tauri native per-platform bundle defaults apply within each manifest-selected leg.
- **Release naming:** release titles now use **HELIX Forge** (were `HELIX Test Lab`, the pre-rename name).
- **Docs alignment:** roadmap no longer lists a branding toolkit (generator deleted with `tools/branding/`).

## [0.6.1] - 2026-12-30

### Changed

- **Dependencies:** chore(deps): bump actions/download-artifact (#5) (automated Dependabot patch release)

## [0.6.0] - 2026-12-22

### Added

- **Tauri v2 gate profile (`tauri`):** new framework `tests/tauri/` with `profiles/tauri.json` (install, repo audit, frontend typecheck + build on Windows + Linux; validation only — never compiles Rust or packages), `config/defaults.json`, and `modules/audit.mjs` enforcing graduated `src-tauri` identity (real productName/version/identifier, app-named Cargo package, tauri v2), Tauri release workflows with no Electron remnants, and the native-webview rule (no CDP/debug-port surfaces; `cfg(target_os)` outside platform modules warns). Registered in `tests/shared/utilities/paths.mjs` (`FRAMEWORKS`), `gate.mjs` (ecosystem `node`), `audit.mjs`, and `test-matrix.yml` profile inputs.
- **Tauri release template type (`templates/release/tauri/`):** publish-first `release.yml` + hourly `release-scan.yml` + `release-notes-template.md` generalized from LZ Launcher's realized workflows — per-platform Tauri CLI bundle legs (Windows NSIS+MSI, macOS DMG, Linux deb/AppImage/rpm, Android APK+AAB; x64 + arm64), stock Tauri installers only, version-free canonical asset names, per-arch slots, SHA256SUMS recompute, genuine-failure reporting.

### Changed

- **`electron/` release type is legacy:** the templates README now lists `electron/` as legacy and `tauri/` as the type for Taurifier rebuilds (LZ Launcher, NH Reader, R34V Player).

### Removed

- **`scripts/sync-org-secrets.mjs`:** deleted (no remaining references).

## [0.5.0] - 2026-12-18

### Added

- **Release failure-issue error logs:** added `scripts/render-release-failure-issue.mjs` and updated `templates/release-failure-issue.md` (`## 📋 Error logs` + updated `## ✅ Next steps`), synced across `templates/release/`.
- **Hardened multi-gate autofix PR support:** added `scripts/release-autofix.mjs`, `.github/workflows/release-autofix.yml`, and `templates/release-autofix-pr.md` enforcing kill-switch (`autofix-disabled` / `HELIX_AUTOFIX_DISABLED`), 15-minute cooldown, single open PR per tag, bounded attempt cap (`3`), evidence-gated deterministic rules, protected-path & `package.json` dependency/script immutability, security-threat & memory/resource-leak diff checks, `<= 5` files / `<= 120` lines blast-radius caps, full verification gate + exact allowlisted staging, Draft PRs promoted only after required CI checks register & pass (auto-rejecting and closing on failure), and permanently disabled auto-merge.
- **Cross-project benchmark runner & unit tests:** added `scripts/bench.mjs` (`npm run bench`) and unit tests under `tests/{bench,release-autofix,release-failure-issue}.test.mjs`, plus `portal/_docs/user/running-the-gate.md` documentation.

### Fixed

- **Org hub identity gate:** `scripts/global-suite.mjs` section `6d` now skips satellite portal checks when `.github/hub.json` sets `"exclude": true`.
- **Portal table wrapping:** updated shared `portal/_sass/content.scss` and `portal/scripts/build-pages.mjs` (`ASSET_VERSION = '20261218a'`) for responsive table scrolling and clean column wrapping.

## [0.4.0] - 2026-12-18

### Added

- **Capacitor Android gate & signing secrets:** `global-suite.mjs` section `7c` validates `@capacitor/android` projects (`scripts/build/android.mjs`, disabled cleartext traffic & `allowBackup="false"` in `AndroidManifest.xml`, and `android-apk` wiring in `release.yml` / `release-scan.yml`); `profiles.json`, `.env.example`, `scripts/sync-org-secrets.mjs`, and Secrets docs include optional `ANDROID_KEYSTORE_*` org signing secrets.

## [0.3.0] - 2026-12-18

### Added

- **Line-ending + LFS gate checks (global suite):** every repo must carry `.gitattributes` declaring `* text=auto eol=lf` (LF normalization, OS-independent) and tracking `*.exe` via Git LFS — missing or nonconforming `.gitattributes` now fails the standards gate instead of drifting silently.

## [0.2.0] - 2026-12-18

### Added

- **Org scan (scheduled sweep + reusable runner):** `scripts/org-scan.mjs` + `scripts/org-projects.json` + `.github/workflows/org-scan.yml` run the global suite over every org project on a weekly schedule (and per-repo on push via the reusable workflow), folding in CodeQL, Dependabot, and secret-scanning alerts plus recent run health. Actionable findings open/update one durable per-project issue in the scanned project (label `org-scan`) with a Mermaid flow diagram, grouped findings, and reproduction steps; a passing rescan comments and closes it. `--dry-run` prints bodies without touching GitHub. This supersedes the scattered default security scans with one unified, explained report per project.
- **Workflow YAML gate hardening:** canonical short display names per workflow filename and mandatory non-blank `run-name:` (trigger + ref) for non-reusable workflows, enforced in global-suite check 3.
- **Org cleanup sweep (lab-owned, daily):** `scripts/cleanup-runs.mjs` + `.github/workflows/cleanup-runs.yml` (daily 03:17 UTC + manual dispatch with dry-run) delete only superseded failed/cancelled runs across every org project (newest run per workflow+branch always preserved; repos with nothing to delete skipped; `--dry-run` preview). Per-repo `cleanup-runs.yml` workflows are retired org-wide; global-suite check 7c fails any non-lab repo that carries one.

### Changed

- **Release-failure issue template reformatted:** `templates/release-failure-issue.md` is now a detailed human-readable report (emoji headings, at-a-glance table, Mermaid flow diagram, failed-legs list, impact, next-steps codeblock) instead of three plain paragraphs; wording updated for the hourly scan and manual `release.yml` dispatch. Apps fetch this template at run time, so the new format applies org-wide without per-app changes.
- **Defined as org-internal test infrastructure:** the lab now sets `"exclude": true` in `hub.json` (excluded from the org hub catalog by design) and is documented as HELIX Origin's own internal test infrastructure for the org's repos — primarily org-internal use.
- **Dependabot PRs retired org-wide:** Dependabot version-update configs and the auto-merge workflow are removed (the global suite now fails if they reappear); dependency/security alerts surface through org-scan issues for manual handling instead of automated dependency PRs.

### Fixed

- **Gate smoke accepts the generic `app.ps1` launcher:** powershell-smoke discovery looks for a single `Start-*.ps1` *or* the org-standard generic `app.ps1` entry (the trio CI legs failed after the entry rename until this fix landed).
- **UTF-8 BOM is now a gate failure** for non-ASCII PowerShell files (was advisory): Windows PowerShell 5.1 ANSI-decodes BOM-less files and misparses literals (caught live by the trio CI legs).
- **Test suite no longer consumes macOS runners or packages (root-cause fix for Mac pool scarcity):** `resolve-matrix` single/custom mode no longer defaults to `macos-latest`, and any explicit `macos-*` leg is dropped with a warning in every mode; the `electron-package` profile and the test-matrix packaging steps (cert prep, artifact upload, lab CI packaging-smoke job) are retired. Quality testing (validation profiles, global suite; CodeQL via each repo's own workflow) is all the lab does — assets are built only by each app's combined `release.yml` packaging jobs (publish first, per-platform attaches as completed — no queue gates or cross-platform waiting) with the schedule-only hourly `release-scan.yml` backup. Global suite 7b now enforces that combined shape (and forbids the retired standalone packaging workflow and CI-artifact searching in release workflows).

## [0.1.0] - 2026-12-17

### Changed

- **Prepackaged macOS builds dropped** — the `electron-package` profile no longer runs a macOS leg (macOS hosted runners repeatedly failed to come online). Electron releases ship Windows + Linux artifacts; macOS is source-build only, built by users on their own machines. The `electron` validation profile likewise runs Windows + Linux only (its lanes are platform-independent; mac legs only produced stuck acquisition-timeout runs).
- **Node LTS everywhere** — workflows use `node-version: lts/*` (never an unsupported/Current-only pin); `actions/cache` v4→v6 and `actions/upload-artifact` v4→v7 (v4 majors target the deprecated Node 20 runner runtime).
- **Test suite never packages or consumes macOS runners:** the `electron-package` profile and test-matrix packaging steps (cert prep, artifact upload, CI packaging-smoke job) are retired, and `resolve-matrix` single/custom mode no longer defaults to `macos-latest` (explicit `macos-*` legs are dropped with a warning in every mode). Quality lanes only — validation profiles, global suite, and CodeQL via each repo's own workflow; assets are built by each app's standalone `packaging-build.yml`.
- **Global suite 7b (packaging boundary):** Electron repos must carry the standalone `packaging-build.yml` (daily schedule, manual dispatch, per-platform stagger slot-fill matrix, attach-only) and a notes-only release workflow with pre-appended slots; release workflows that search CI packaging artifacts fail the gate.
- **`electron` profile is validation-only** — packaging steps moved to `electron-package`; run-time `onlyIfFile`/`whenEnv` evaluation lets producer/consumer step pairs (package → installer) run in one gate execution.

### Added

- **`electron-package` profile** — the full Electron gate (global/typecheck/lint) plus build, packaging, and the signed Windows installer compile, with signature verification. App release workflows dispatch their repo's `ci.yml` with the release tag as ref to run it and reuse its uploaded artifacts by SHA; branch-push CI is validation-only (`electron`), so packaging happens exactly once, at release scope, triggered by the release workflow alone.
- **Windows installer signing in the gate** — when the org `WINDOWS_CERTIFICATE*` secrets are present and the profile is `electron-package`, `test-matrix.yml` prepares the thumbprint-verified PFX (`HELIX_CODESIGN_PFX`) so the CI-built installer is signed with the same cert as releases.
- **Electron binary caching** — `.electron-cache` via `electron_config_cache` (the env var `electron/install.js` reads), keyed by the target lockfile.
- **Lab CI integration legs** — gate-relevant pushes now also run the `electron` profile against nh-reader + r34v-player and `powershell` against windows-utility-manager (at the change's lab ref), since most gate features are only exercised by consumer repos; an `electron-package` packaging smoke against nh-reader is available via manual dispatch (`run_package_smoke`). Triggers are path-scoped to gate-relevant files (portal/docs-only pushes deploy via Pages instead).
- `test-matrix.yml` — the cross-platform test gate as one reusable workflow (`workflow_call`) plus ad-hoc runs (`workflow_dispatch`) against any HELIX repository and ref: the same gate command (typecheck · suite · build) on `windows-latest`, `ubuntu-latest` and `macos-latest`.
- `scripts/sync-org-secrets.mjs` — syncs the org folder's `.env` into GitHub **org** secrets, with the file-backed mapping of the legacy `upload-helix-origin-secrets` scripts (key files under `certificates/certs/`), values via stdin, nothing printed, no deletions.
- `.env.example` — the org-wide secret names, documented; real values stay outside every repository.
- `docs/` — usage documentation (getting started, workflow anatomy, secrets model, the local gate). This repository deliberately ships **no portal site**; the docs folder is the documentation surface.

### Fixed

- **Global suite shell-scan exemption in CI** — the lab's own runner files are now exempt in sibling lab/target checkouts when byte-identical (previously every lab CI run failed on the runner's own `shell:true` spawns; regression tests cover both layouts).
