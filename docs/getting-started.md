# Getting started

Two ways to run the gate. Both execute the same command on all three
operating systems.

## 1. Ad-hoc run against any repo (no setup)

GitHub → **helix-test-lab** → *Actions* → **test-matrix** → *Run workflow*:

| Input | Example | Notes |
|---|---|---|
| `repository` | `HELIX-Origin-Dev/nh-reader` | Any HELIX repo |
| `ref` | `main`, a branch, tag or SHA | Defaults to `main` |
| `test_command` | *(leave default)* | See [workflows](workflows.md) |

That is the "run the full platform matrix on this branch **now**" button —
use it before releases, after platform-sensitive changes, or any time a
section of work claims "tests pass".

## 2. From an app repo (thin trigger)

Add a workflow that calls the reusable one — no test logic is duplicated into
the app repo:

```yaml
name: ci
on:
  push:
    branches: [main]
  workflow_dispatch:

jobs:
  cross-platform:
    uses: HELIX-Origin-Dev/helix-test-lab/.github/workflows/test-matrix.yml
    with:
      repository: HELIX-Origin-Dev/nh-reader
      ref: ${{ github.sha }}
    secrets: inherit
```

## What the gate runs

Inside the target repository, on each OS:

1. `npm ci`
2. the gate command — by default
   `node scripts/check/typecheck.mjs && node node_modules/vitest/vitest.mjs run && node scripts/build/all.mjs --no-package`
   (typecheck · full suite · build)

Repos with a different toolchain (the PowerShell TUI tools, for instance)
override `test_command` — see [workflows](workflows.md).

## Prerequisites

- The target repo must be fetchable: public targets need nothing; non-public
  targets are fetched with the org `PAT_TOKEN` (see [secrets](secrets.md)).
- The target repo's own install step must be `npm ci` with a committed
  lockfile (Electron apps). Toolchain-agnostic repos override
  `test_command` but keep the same checkout/Node setup.

## Relationship to the local gate

CI never *replaces* the local loop — it completes it. Locally, every test run
is Windows + the Linux test VM (see [local gate](local-gate.md)); CI adds the
genuine macOS leg and runs the whole matrix where results are visible to
everyone. One command definition, two executors.
