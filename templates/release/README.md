# Release workflow templates (per project type)

Canonical release workflows live here, one set per project type, so each format is correct by construction. Copy the type's `release.yml` (and `release-scan.yml` where the type has assets) into a repo's `.github/workflows/` and adapt the `REPLACE` blocks / `__MARKERS__`.

| Type | Projects | Shape |
| --- | --- | --- |
| `electron/` | (legacy Electron apps) | Publish-first notes + preset per-arch slots; per-platform build/attach jobs (attach-as-built); report sweep; hourly scan builds missing legs |
| `tauri/` | LZ Launcher, NH Reader, R34V Player (Taurifier rebuilds) | Publish-first notes + preset per-arch slots; per-platform Tauri CLI bundle jobs (Windows NSIS+MSI, macOS DMG, Linux deb/AppImage/rpm, Android APK+AAB; x64 + arm64) attach-as-built with version-free canonical asset names; report sweep; hourly scan builds missing legs |
| `powershell/` | Windows MKLink TUI, Windows CFA Manager, Windows Utility Manager, Dynamic Drive Compaction Manager, HELIX Electron Build Manager | Publish-first notes + single `windows-x64` slot; verify (PS 5.1 + 7+) → package (zip) → attach + SHA256SUMS; report sweep + failure issue; hourly scan attaches a missing zip |
| `no-asset/` | HELIX Standards, HELIX Test Lab, XPlat Lab | Publish-only org-format notes (no assets, no slots, no scan — nothing to backfill) |

Shared by all types:

- `release-notes-template.md` (one single template for every project type) — the org notes format spec (no title heading, one-line summary blockquote, at-a-glance table, What changed, single generic upgrade row, Verification, Links, Thanks; asset-free main body plus one conditional `## 📦 Assets` single table for types that ship assets).
- `../release-failure-issue.md` + `../../scripts/render-release-failure-issue.mjs` — the genuine-failure issue format every type's report job uses (one issue per run; capacity/startup skips never open issues), automatically fetching and attaching sanitized error-log snippets from failed jobs under `## 📋 Error logs`.
- **Release autofix is removed from all release workflows** (user, 2026-12-22): automated fix PRs kept getting skipped/failing in practice, so the `autofix` jobs were stripped from every release template and consuming repo until a better implementation exists. The machinery (`../release-autofix-pr.md`, `../../.github/workflows/release-autofix.yml`, `../../scripts/release-autofix.mjs`) stays in the lab dormant for that redesign. Dependency updates remain covered by **Dependabot** (kept intentionally), whose PR comments follow the org comment standards (emoji-headed sections, no checkbox lists in follow-up comments, verification evidence up top).
- Runner-failed-start gate everywhere: zero-step legs are capacity skips (manual-build slot notes / scan retry), legs that ran and failed are genuine and block/report — never silently dropped.
