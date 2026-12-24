---
title: "Getting Started"
description: "What the HELIX test lab is, how its profiles and gate work, and which leg runs where."
slug: "user/getting-started"
category: "User"
weight: 1
---

The **HELIX Test Lab (HTL)** is the org's single test gate: per-framework profiles under `tests/{node,electron,powershell}/profiles/*.json` and `tests/shared/profiles/none.json` executed through `tests/shared/core/gate.mjs` (plus direct framework entrypoints under `tests/{node,electron,powershell}/test.mjs` and `test.ps1`) so a green run means the same thing everywhere.

## The Three Legs

```mermaid
flowchart LR
    Local["Local leg<br/>(your machine)"] --> Gate["tests/shared/core/gate.mjs<br/>(per-framework profiles)"]
    CI["CI legs<br/>(windows / ubuntu / macos runners)"] --> Gate
    Gate --> Suite["Project suites + smoke"]
    Gate --> Global["Org global suite<br/>(shared standards)"]
```

| Leg | Where | When |
| --- | --- | --- |
| Local (host OS) | Your clone | Every test run, tight loop |
| Hosted runners | GitHub Actions (`test-matrix.yml`) | Push / PR / dispatch |

## Profiles

| Profile | For |
| --- | --- |
| `electron` | Legacy Electron apps — validation lanes only (typecheck/lint/build), never packaging |
| `tauri` | Taurifier/Tauri apps — validation gate in CI; release packaging builds through the same workflow's reusable calls (`skip_tests` mode) invoked by each app's release workflow |
| `powershell` | PowerShell TUIs/scripts — suite on PS 5.1 **and** PS 7+ |
| `node` | Node tools and libraries |

Validation lanes never package. Release packaging builds through the lab's per-platform composites (one runner per platform, warnings as errors) called from each app's own release workflow, which attaches the assets to its GitHub releases.

## Next Steps

- Run the gate locally: see [Running the Gate](/user/running-the-gate/).
- Developer detail (definitions, secrets model): [The Local Gate](/developer/testing-and-ci/).
