# ⚠️ [release] Packaging build failed for {{TAG}}

> One or more packaging legs genuinely failed during the release run. Only the legs listed under **🔎 What failed** are affected — their notes slots say so (manual build) — and the published release is left intact (not deleted or withheld).

## 📊 Release at a glance

| Field | Value |
|---|---|
| Tag | `{{TAG}}` |
| Run | [{{RUN_URL}}]({{RUN_URL}}) |
| Published release | Left intact (notes-only publish already happened) |
| Issue type | Genuine failures only — capacity/startup skips never open issues |

## 🗺️ How this fits together

```mermaid
flowchart TD
    A["Release published (notes + slots)"] --> B["Per-platform builds<br/>(Windows · Linux · macOS, parallel)"]
    B --> C{"Any leg ran<br/>and failed?"}
    C -->|"Yes — genuine"| D["This issue + manual-build slot notes"]
    C -->|"No — capacity only"| E["No issue<br/>hourly scan retries missing assets"]
    D --> F["Release stays live<br/>fix lands next run/scan"]
```

## 🔎 What failed

{{FAILED_LINES}}

## 📋 Error logs

{{ERROR_LOGS}}

## 🧭 What this means

- **The release is already live.** By the time a rescheduled runner runs, the release cannot be withheld or deleted by this run, so it stays intact.
- **Only the legs above failed.** Every other platform/arch is unaffected, and their assets (if built) are already attached.
- **Capacity skips are not failures.** Legs whose runners never came online (zero steps) are noted as manual builds in the release notes and retried by the next hourly scan — they never open issues like this one.

## ✅ Next steps

1. Review the **📋 Error logs** section above (or open the linked workflow run for the full step log) to pinpoint the cause for each failed leg.
2. Fix the cause on `main`, then re-run the release workflow for this tag:

```bash
gh workflow run release.yml -f tag={{TAG}}
```

3. Or simply wait — the hourly `release-scan.yml` retries any missing assets automatically until the release is complete.
