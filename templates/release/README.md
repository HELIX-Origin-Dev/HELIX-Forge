# Release workflow templates (per project type)

Canonical release workflows live here, one set per project type, so
each format is correct by construction. Copy the type's
`release.yml` (and `release-scan.yml` where the type has assets) into
a repo's `.github/workflows/` and adapt the `REPLACE` blocks /
`__MARKERS__`.

| Type | Projects | Shape |
| --- | --- | --- |
| `electron/` | (legacy Electron apps) | Publish-first notes + preset per-arch slots; per-platform build/attach jobs (attach-as-built); report sweep; hourly scan builds missing legs |
| `tauri/` | LZ Launcher, NH Reader, R34V Player (Taurifier rebuilds) | Publish-first notes + preset per-arch slots; per-platform Tauri CLI bundle jobs (Windows NSIS+MSI, macOS DMG, Linux deb/AppImage/rpm, Android APK+AAB; x64 + arm64) attach-as-built with version-free canonical asset names; report sweep; hourly scan builds missing legs |
| `powershell/` | Windows MKLink TUI, Windows CFA Manager, Windows Utility Manager, Dynamic Drive Compaction Manager, HELIX Electron Build Manager | Publish-first notes + single `windows-x64` slot; verify (PS 5.1 + 7+) → package (zip) → attach + SHA256SUMS; report sweep + failure issue; hourly scan attaches a missing zip |
| `no-asset/` | HELIX Standards, HELIX Test Lab, XPlat Lab | Publish-only org-format notes (no assets, no slots, no scan — nothing to backfill) |

Shared by all types:

- `release-notes-template.md` per type — the org notes format spec
  (emoji headings, at-a-glance table, What changed, single generic
  upgrade row, Verification, Links, Thanks; asset-free main body).
- `../release-failure-issue.md` + `../../scripts/render-release-failure-issue.mjs` —
  the genuine-failure issue format every type's report job uses (one
  issue per run; capacity/startup skips never open issues), automatically
  fetching and attaching sanitized error-log snippets from failed jobs
  under `## 📋 Error logs`.
- `../release-autofix-pr.md` + `../../.github/workflows/release-autofix.yml`
  (`../../scripts/release-autofix.mjs`) — triggered automatically when a
  release-failure issue is opened with defense-in-depth multi-gate
  hardening: pre-flight gates (kill-switch `autofix-disabled` /
  `HELIX_AUTOFIX_DISABLED`, 15-minute cooldown, single active PR per tag,
  bounded max attempts default `3`), strictly evidence-gated fixes,
  protected-path denylist + `package.json` dependency/script immutability,
  security-threat & memory/resource-leak diff scanning with `<= 5` files /
  `<= 120` lines blast-radius caps, full local verification gate before
  staging only exact allowlisted files, opening as a **Draft PR** until all
  required CI & CodeQL checks pass (auto-rejecting/closing & deleting the
  branch if checks fail), and permanently keeping auto-merge disabled so
  a maintainer must manually review and merge.
- Runner-failed-start gate everywhere: zero-step legs are capacity
  skips (manual-build slot notes / scan retry), legs that ran and
  failed are genuine and block/report — never silently dropped.
