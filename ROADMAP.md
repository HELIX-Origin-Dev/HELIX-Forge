# 🗺️ HELIX Forge — Repo Roadmap

Current-state milestones for this repository. (Repository renamed from the former test-lab slug; local folder rename lands with the reference sweep.)

## 📊 Current State

| Area | State |
| --- | --- |
| **Test gate** | ✅ Reusable 3-OS test-matrix workflow consumed by org repos' CI thin triggers (validation lanes only — never packaging) |
| **Branding toolkit** | ✅ Spec-driven complete-kit generator (`tools/branding/`) + verify + raster stamp drivers; kits for all org projects generated here |
| **Org operations** | ✅ Org scan, run-cleanup sweep (daily, superseded/cancelled), announce-to-hub, label sync/triage automation, shared per-repo config registry (`config.json`) |
| **Release infrastructure** | ✅ Per-type release workflow templates + manual-trigger DryRun mirrors of consuming-app workflows (mutations stubbed); sandbox workflows (manual dispatch, Linux/macOS runners) for ad-hoc verification |
| **Sandboxes** | ✅ Manual-dispatch Linux/macOS sandbox workflows for on-demand runner verification (command input, optional interactive tmate session) |

```mermaid
flowchart LR
    CI["Repo CI thin trigger"] --> Matrix["test-matrix (reusable)<br/>Windows · macOS · Linux"]
    Matrix --> Suites["Modular suites<br/>node · electron · tauri · powershell"]
    Sandbox["Manual sandboxes"] --> Runners["On-demand hosted runners"]
    Branding["Branding toolkit"] --> Kits["Per-repo .github/branding kits"]
```

## 🚫 Deliberately Absent

- **Packaging in the gate** — quality lanes only; packaging runners are the sole consumers of packaging pools.
- **VM-in-VM testing** — VM lifecycle verification runs on hosts only (via the org's Linux VM tooling), never nested in CI runners.
- **Publishing from DryRun/sandbox workflows** — manual harnesses never create releases, attach assets, or open issues.

## 📋 Next

- [ ] **Rebuild as a reusable org-wide test suite (official direction)**: HELIX Forge is rebuilt from the ground up as a test suite any org can fork and build its own workflows on — proper structure plus setup/install scripts, usable locally and from workflows, and using the org's Linux VM tooling where it benefits (guest-side verification). Interactive surfaces use the org TUI engine: PowerShell scripts get the three-pane HELIX TUI, and Node/other-language tooling integrates the corresponding TUI variants as they land in that project. Current contents are the migration source, not the final shape; nothing here is load-bearing for other orgs until the rebuild lands
- [ ] **Per-platform workflow standard adoption**: release templates + DryRun mirrors move to the org standard — dedicated build workflows per platform (Windows/Linux/macOS/Mobile, matrix inside each) sending assets to the release workflow, with the hourly backfill as a release-workflow cron; manual devDependency-route regression harness stays non-publishing
- [ ] **Rename completion**: local folder rename to match the GitHub slug, `dir` keys in the shared config updated to match, portal domain/CNAME finalized on the new slug
