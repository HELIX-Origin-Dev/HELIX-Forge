---
title: "HELIX Test Lab Documentation"
description: "Documentation for HELIX Test Lab — the org's reusable cross-platform test gate (Windows and Linux), gate profiles, global standards suite, and secrets model."
permalink: /
layout: docs
book: docs
modal: false
hero:
  eyebrow: HELIX Origin • Documentation
  title: "HELIX Test Lab"
  lead: "HELIX Test Lab is the org's reusable cross-platform test gate: one gate definition (profiles.json + the gate runner) executed identically in CI on Windows and Linux and locally against any clone."
  actions:
    - label: "Getting Started"
      url: /developer/getting-started/
      style: primary
    - label: GitHub Repository
      url: https://github.com/HELIX-Origin-Dev/helix-test-lab
---

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="/assets/img/readme-banner-1280x320-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="/assets/img/readme-banner-1280x320-light.png" />
    <img alt="HELIX Test Lab Banner" src="/assets/img/readme-banner-1280x320-dark.png" width="100%" />
  </picture>
</p>

**HELIX Test Lab** is HELIX Origin's own internal test infrastructure: the test gate every HELIX Origin repository runs through. It exists for the org's own repos and workflows and is primarily for org-internal use; the project is **excluded from the org hub catalog** by design, and this site is its own documentation surface. App repos carry no test logic of their own — each ships a thin `ci.yml` naming a gate profile, and the lab executes quality validation on Windows and Linux alongside a global org-standards suite (file conventions, secret scans, platform discipline, workflow validity), without consuming macOS runners or packaging anything.

```mermaid
flowchart LR
    Repo["Target Repo ci.yml"] --> Matrix["test-matrix.yml"]
    Matrix --> Resolve["resolve-matrix.mjs<br/>(Windows / Linux)"]
    Resolve --> Gate["gate.mjs"]
    Gate --> Global["global-suite.mjs<br/>(org standards)"]
    Gate --> Steps["Profile Steps<br/>(typecheck · lint · test · smoke)"]
```

- **User docs:** [Getting Started](/user/getting-started/) · [Running the Gate](/user/running-the-gate/)
- **Developer docs:** [Getting Started](/developer/getting-started/) · [Architecture](/developer/architecture/) · [Secrets](/developer/secrets/) · [Testing & CI](/developer/testing-and-ci/)
