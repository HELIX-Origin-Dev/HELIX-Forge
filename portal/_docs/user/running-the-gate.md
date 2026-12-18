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
node ../helix-test-lab/scripts/gate.mjs --profile electron --root .
node ../helix-test-lab/scripts/gate.mjs --profile powershell --root . --shell pwsh
node ../helix-test-lab/scripts/gate.mjs --profile node --root .
```

- `--list` prints the resolved plan without executing anything.
- `--only <ids>` runs a subset of steps.
- `--shell <name>` selects the PowerShell flavor for the powershell profile (`powershell` for 5.1, `pwsh` for 7+).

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
> never closes a section — the tri-platform matrix is the gate, and
> the local leg is its fast preview, not a substitute.
