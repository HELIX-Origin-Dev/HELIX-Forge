# HELIX Test Lab — Documentation

This repository is the **cross-platform test gate** for HELIX Origin. It
contains workflows and tooling only: no application code lives here, ever.
Documentation lives in this folder (the repo deliberately ships no portal
site).

| Document | What it covers |
|---|---|
| [Getting started](getting-started.md) | Run the gate in two minutes — ad-hoc and from an app repo |
| [Workflow anatomy](workflows.md) | How `test-matrix.yml` works, its inputs, tokens, and how to extend it |
| [Secrets](secrets.md) | The org-wide secrets model, `.env` convention, and the sync tool |
| [The local gate](local-gate.md) | Windows + Linux locally, all three OSes in CI — and why |

## The rule this repository exists to enforce

**A green run on one platform is never enough.** The apps ship to Windows,
macOS and Linux, and tests have already caught bugs on one OS that another
structurally could not see — a test silently skipping itself on Linux, plural
grammar that only CLDR rules get right, filesystem path semantics. Every test
run therefore includes the platform legs:

- **Locally (fast loop):** Windows + a Linux VM, every run.
- **In CI (full matrix):** `windows-latest`, `ubuntu-latest`, `macos-latest`
  — the macOS leg is the one no local machine here can replace.
