---
title: "Testing & CI"
description: "Running the same gate locally against a clone — Windows + Linux locally, all three OSes in CI."
slug: "developer/testing-and-ci"
category: "Developer"
weight: 4
---
One gate definition (`profiles.json` + `scripts/gate.mjs`), two
executors:

| Leg | Where | When |
|---|---|---|
| Host OS | the dev machine, against the local clone | every test run |
| All three OSes | GitHub-hosted runners via `test-matrix.yml` | on push / dispatch |

Windows, Ubuntu and macOS legs all run in CI. The macOS leg is the one
nothing local can replace (macOS may only be virtualized on Apple
hardware); the Ubuntu leg is a real Linux kernel on a real filesystem,
which is what filesystem-semantics bugs need.

The former local Linux VM leg (QEMU via xplat-lab) is **retired** from
the gate: hosted Ubuntu runners provide the same Linux ground truth
without a local hypervisor, and the final VM cycle additionally proved
the Linux packaging layout end-to-end before the switch.

## Running the gate locally

Against any clone, with the lab checked out as a sibling:

```
node ../helix-test-lab/scripts/gate.mjs --profile electron --root .
node ../helix-test-lab/scripts/gate.mjs --profile powershell --root . --shell pwsh
node ../helix-test-lab/scripts/gate.mjs --profile node --root .
```

`--list` prints the resolved plan without executing anything.
`--only <ids>` runs a subset of steps.

## Why not just one place?

- **Speed:** the local loop is seconds to minutes; a CI matrix
  round-trip is not. The local leg keeps the tight loop honest.
- **Reality:** CI legs test against real kernels/filesystems on each
  OS — path semantics, byte-level filename limits, XDG layout. A
  green run on one OS is never enough.
- **Licensing:** macOS may only be virtualized on Apple hardware, so
  genuine macOS runs happen on GitHub's runners.
- **Secrets stay local:** lanes that need live account credentials
  (e.g. nh-reader's CDP authenticated/pin suites) run only from the
  user's own clone against the local auth env file. They are never
  given hosted-runner secrets (see [secrets](/developer/secrets/)).

## The standing rule

> **Every test run includes the platform legs.** A single-OS green run
> never closes a section or lands in the docs as "passing" — the
> tri-platform matrix is the gate, and the local leg is its fast
> preview, not a substitute.

That rule lives in the org's `AGENTS.md`/`HANDOFF.md`; this repository
is its enforcement point in CI.

## Gate Flow

```mermaid
flowchart TD
    Push["Push / PR / dispatch"] --> Matrix["test-matrix.yml<br/>(reusable, in lab)"]
    Matrix --> Legs["OS legs: windows · ubuntu · macos"]
    Legs --> Checkout["Checkout target + lab<br/>(sibling paths)"]
    Checkout --> Global["Global suite<br/>(org standards)"]
    Checkout --> Suite["Profile suite<br/>(electron / powershell / node)"]
    Suite --> Smoke["Headless smoke command"]
    Global --> Verdict{"All legs green?"}
    Suite --> Verdict
    Smoke --> Verdict
    Verdict -- "yes" --> Pass["Gate PASS"]
    Verdict -- "no" --> Fail["Gate FAIL (per-leg logs)"]
```
