---
title: "Running the Gate"
description: "Local gate commands, --list/--only, CI triggers, and how to read failures."
slug: "user/running-the-gate"
category: "User"
weight: 2
---

## Locally

With the lab checked out as a sibling of your project clone:

```bash
node ../helix-test-lab/tests/shared/core/gate.mjs --profile electron --root .
node ../helix-test-lab/tests/shared/core/gate.mjs --profile powershell --root . --shell pwsh
node ../helix-test-lab/tests/shared/core/gate.mjs --profile node --root .

# Direct framework runners:
node ../helix-test-lab/tests/node/test.mjs --root .
node ../helix-test-lab/tests/electron/test.mjs --root .
node ../helix-test-lab/tests/powershell/test.mjs --root . --shell pwsh
powershell -NoProfile -ExecutionPolicy Bypass -File ../helix-test-lab/tests/powershell/test.ps1 -Root .
```

- `--list` prints the resolved plan without executing anything.
- `--only <ids>` runs a subset of steps.
- `--shell <name>` selects the PowerShell flavor for the powershell profile (`powershell` for 5.1, `pwsh` for 7+).

## Benchmarks

Run cross-project benchmark and behavioral checks against any local repo checkout:

```bash
node ../helix-test-lab/tests/shared/modules/bench.mjs --root . [--only <ids>] [--list] [--json]
```

This discovers applicable benches (`portal-build`, `typecheck`, `lint`, `feed-backfill`, `installer-split`, `powershell-bench`) without mutating the repository or user profile.

## Release Failure Autofix Gates

When a genuine release failure opens a `[release] ...` issue, the lab's reusable `release-autofix.yml` runs behind fail-closed multi-layer gates:

- **Pre-flight gates:** kill-switch (`autofix-disabled` issue label or `HELIX_AUTOFIX_DISABLED=true`), 15-minute cooldown between attempts, single open PR per release tag, and bounded attempt limit (default `3`).
- **Blast-radius & immutability guards:** protected paths (`.github/workflows/`, lockfiles, certs/secrets, `preload`, `platform/`) and `package.json` dependency/script keys are immutable; diffs are capped at `5` files / `120` lines and staged via exact allowlisted paths only.
- **Security & memory-leak diff checks:** added diff lines reject code-execution/XSS/TLS/secret hazards, unpaired `setInterval`/event/IPC listeners/`createObjectURL` leaks, linter/type suppressions, and weakened or skipped tests.
- **Draft-until-CI-green & no auto-merge:** PRs open as **Draft** after all local checks pass, stay Draft unless all required PR CI checks pass (auto-closing and deleting the branch on failure), and never enable auto-merge — maintainer review and merge approval are always required.

## In CI

Every project repo carries a thin `ci.yml` that calls the lab's
reusable `test-matrix.yml` with its profile and one headless smoke
command. All test logic lives in the lab; the caller only names the
repo, profile, and smoke.

```yaml
jobs:
  cross-platform:
    uses: HELIX-Origin-Dev/helix-test-lab/.github/workflows/test-matrix.yml@main
    with:
      repository: ${{ github.repository }}
      ref: ${{ github.sha }}
      profile: powershell
      smoke_command: '{shell} -NoProfile -ExecutionPolicy Bypass -File app.ps1 -List -Json'
```

## Reading a Failure

The gate reports per-leg results: **suite** (the project's own tests),
**smoke** (headless launcher check), and **global** (org standards —
root files, workflow shape, BOM/CRLF hygiene, hub.json coherence). A
global-only failure usually means standards drift (missing root file,
CRLF in YAML, non-ASCII script without BOM), not a product bug.

## The Standing Rule

> **Every test run includes the platform legs.** A single-OS green run
> never closes a section — the cross-platform CI matrix (Windows and Linux)
> is the gate, and the local leg is its fast preview, not a substitute.
