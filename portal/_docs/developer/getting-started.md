---
title: "Getting Started"
description: "Run the gate ad-hoc against any repo, or wire it into an app repo with a thin ci.yml."
slug: "developer/getting-started"
category: "Developer"
weight: 1
---
Two ways to run the gate. Both execute the same validation command across the profile's target platforms (Windows and Linux).

## 1. Ad-hoc run against any repo (no setup)

GitHub → **helix-test-lab** → *Actions* → **test-matrix** → *Run workflow*:

| Input | Example | Notes |
|---|---|---|
| `repository` | `HELIX-Origin-Dev/nh-reader` | Any HELIX repo |
| `ref` | `main`, a branch, tag or SHA | Defaults to `main` |
| `test_command` | *(leave default)* | See [Architecture](/developer/architecture/) |

That is the "run the full platform matrix on this branch **now**" button — use it before releases, after platform-sensitive changes, or any time a section of work claims "tests pass".

## 2. From an app repo (thin trigger)

Add a workflow that calls the reusable one — no test logic is duplicated into the app repo:

```yaml
name: ci
on:
  push:
    branches: [main]
  workflow_dispatch:

jobs:
  cross-platform:
    uses: HELIX-Origin-Dev/helix-test-lab/.github/workflows/test-matrix.yml@main
    with:
      repository: HELIX-Origin-Dev/nh-reader
      ref: ${{ github.sha }}
      profile: electron
    secrets: inherit
```

Profiles by project: `tauri` (NH Reader, LZ Launcher, R34V/R34G rebuilds — validation gate for CI, and release-mode builds via the same workflow's reusable calls from each app's release workflows), `electron` (legacy Electron apps only — validation only), `node` (XPlat Lab, HELIX Test Lab), `powershell` (the Windows TUI tools), `none` (placeholders with no code yet). See [Architecture](/developer/architecture/).

## What the gate runs

Inside the target repository, on each matrix leg: the profile's steps from `tests/{node,electron,powershell,tauri}/profiles/*.json` or `tests/shared/profiles/none.json`, executed by `tests/shared/core/gate.mjs` — dependency install, the global suite (org standards), typecheck, lint, test suite (`tests/{node,electron,powershell,tauri}/test.mjs` / `test.ps1`), and headless smoke, as applicable to the profile. The same command runs locally against a clone (see [Testing & CI](/developer/testing-and-ci/)), so there is exactly one definition of "tests pass".

One-off commands can override via the `test_command` input — see [Architecture](/developer/architecture/).

## Prerequisites

- The target repo must be fetchable: public targets need nothing; non-public targets are fetched with the org `PAT_TOKEN` (see [secrets](/developer/secrets/)).
- The target repo's own install step must be `npm ci` with a committed lockfile (Electron apps). Toolchain-agnostic repos override `test_command` but keep the same checkout/Node setup.

## Relationship to the local gate

CI never *replaces* the local loop — it completes it. Locally, the gate runs against your clone on the host OS (see [Testing & CI](/developer/testing-and-ci/)); CI runs the full Windows + Linux matrix where results are visible to everyone. One gate definition, two executors. Lanes that need live account credentials run only from your clone — they are never given hosted-runner secrets.
