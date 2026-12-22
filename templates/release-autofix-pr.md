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

## 🗺️ Failure point & recovery path

```mermaid
flowchart TD
    F["📍 Failure point: issue #{{ISSUE_NUMBER}}<br/>failed packaging legs in {{TAG}} · release left intact"]
    F --> A["Autofix attempt {{ATTEMPT}} / {{MAX_ATTEMPTS}}<br/>evidence-gated fix from the failed job logs<br/>(pre-flight: budget · cooldown · kill-switch)"]
    A --> G{"Guard + local verification<br/>all green?"}
    G -->|"No / no safe fix"| R["Auto-reject & revert<br/>comment on #{{ISSUE_NUMBER}} · manual fix required"]
    G -->|"Yes"| P["Draft PR opened<br/>(auto-merge OFF)"]
    P --> M{"Maintainer approves<br/>+ required CI green?"}
    M -->|"Yes"| X["Merge manually → release-scan backfills<br/>only the missing legs for {{TAG}}"]
    M -->|"No"| R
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
