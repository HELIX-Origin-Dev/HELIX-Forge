---
title: "Getting Started"
description: "What the HELIX test lab is, how its profiles and gate work, and which leg runs where."
slug: "user/getting-started"
category: "User"
weight: 1
---

The **HELIX Test Lab (HTL)** is the org's single test gate: one set of
gate definitions (`profiles.json` + `scripts/gate.mjs`) executed the
same way locally and in CI, so a green run means the same thing
everywhere.

## The Three Legs

```mermaid
flowchart LR
    Local["Local leg<br/>(your machine)"] --> Gate["gate.mjs<br/>(profile definitions)"]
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
| `electron` | Electron apps — validation lanes only (typecheck/lint/build), never packaging |
| `powershell` | PowerShell TUIs/scripts — suite on PS 5.1 **and** PS 7+ |
| `node` | Node tools and libraries |

Packaging is never the lab's job: each app project packages itself
through its own release workflow. The lab only proves quality lanes.

## Next Steps

- Run the gate locally: see [Running the Gate](/user/running-the-gate/).
- Developer detail (definitions, secrets model): [The Local Gate](/developer/local-gate/).
