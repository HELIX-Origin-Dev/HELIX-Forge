# HELIX Forge — Documentation

This repository is HELIX Origin's **internal test gate and shared automation infrastructure**. It contains workflows and tooling only: no application code lives here, ever. Documentation lives in this folder (the repo deliberately ships no portal site).

| Document | What it covers |
|---|---|
| [Getting started](getting-started.md) | Run the gate in two minutes — ad-hoc and from an app repo |
| [Workflow anatomy](workflows.md) | How `test-matrix.yml` works, its inputs, tokens, the GitLab catalogue workflows, and how to extend it |
| [Secrets](secrets.md) | The org-wide secrets model and where values live |
| [The local gate](local-gate.md) | Windows + Linux locally, hosted CI validation in CI — and why |

## The rule this repository exists to enforce

**A green run on one platform is never enough.** The apps ship to Windows, macOS and Linux, and tests have already caught bugs on one OS that another structurally could not see — a test silently skipping itself on Linux, plural grammar that only CLDR rules get right, filesystem path semantics. Every test run therefore includes platform legs:

- **Locally (fast loop):** host OS against the local clone, every run.
- **In CI (validation matrix):** `windows-latest` + `ubuntu-latest` quality lanes. The test suite never consumes macOS runners and never packages; macOS/iOS compile correctness is proven by the packaging workflows (`gitlab-releases.yml` `mode=backfill-macos`) — a green Windows build says nothing about the macOS leg.
