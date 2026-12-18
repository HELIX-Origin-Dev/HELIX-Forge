# 🛠️ [autofix] Attempted release fix for {{TAG}} (Issue #{{ISSUE_NUMBER}})

> [!IMPORTANT]
> **Manual maintainer approval is required.** Auto-merge is permanently disabled on automated release fixes. Any candidate fix that fails local verification or required CI checks is **automatically rejected**.

## 📊 Fix at a glance

| Field | Value |
|---|---|
| Release tag | `{{TAG}}` |
| Failure issue | #{{ISSUE_NUMBER}} |
| Triggering run | [{{RUN_URL}}]({{RUN_URL}}) |
| Attempt | `{{ATTEMPT}} / {{MAX_ATTEMPTS}}` |
| Branch | `{{BRANCH}}` |
| Auto-merge | **Disabled** (maintainer review + approval required) |
| Local verification | **{{VERIFICATION_STATUS}}** |

## 🛡️ Safety, security & blast-radius guards

{{GUARD_SUMMARY}}

## 🗺️ Remediation & verification flow

```mermaid
flowchart TD
    A["Release failure issue #{{ISSUE_NUMBER}}<br/>({{TAG}})"] --> P["Pre-flight gates<br/>(budget · 15m cooldown · kill-switch)"]
    P --> B["Inspect failed job logs<br/>(Attempt {{ATTEMPT}} / {{MAX_ATTEMPTS}})"]
    B --> C{"Evidence-gated fix<br/>found?"}
    C -->|"No / Gate blocked"| D["Comment on #{{ISSUE_NUMBER}}<br/>Manual fix required"]
    C -->|"Yes"| S["Security, leak & blast-radius guard<br/>(protected paths · package.json · <=5 files / <=120 lines)"]
    S -->|"Violation"| G["Auto-reject & revert<br/>Never push broken/unsafe code"]
    S -->|"Clean"| E["Local verification gate<br/>(global · typecheck · lint · build · tests · bench)"]
    E --> F{"Every check green +<br/>post-guard clean?"}
    F -->|"No — breaks checks"| G
    F -->|"Yes"| H["Stage allowlisted files &<br/>Open Draft PR (Auto-merge OFF)"]
    H --> I{"Required CI & CodeQL<br/>checks pass on PR?"}
    I -->|"No / Missing checks"| J["Auto-reject, close PR &<br/>delete branch · Comment #{{ISSUE_NUMBER}}"]
    I -->|"Yes"| K["Promote Draft to Ready<br/>(Manual maintainer approval required)"]
```

## 🔧 Root cause & changes applied

{{FIX_SUMMARY}}

### Changed files & diff summary

```diff
{{DIFF_SUMMARY}}
```

## ✅ Verification results

| Check | Status | Duration / Notes |
|---|---|---|
{{CHECK_ROWS}}

```text
{{CHECK_OUTPUT}}
```

## 👀 Maintainer review checklist

- [ ] Confirm the diff addresses the root cause shown in #{{ISSUE_NUMBER}} without touching unrelated code or unrelated tests.
- [ ] If a test was updated alongside the fix, confirm the update strictly matches the intended fix and no test assertions were weakened.
- [ ] Confirm all required CI status checks (Windows + Linux gate, CodeQL) and required test suites are green on this PR.
- [ ] Approve and merge manually (auto-merge is disabled), then re-run `release.yml` for `{{TAG}}` or let `release-scan.yml` backfill missing assets.

Refs #{{ISSUE_NUMBER}}
