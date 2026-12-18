---
title: "Architecture"
description: "How test-matrix.yml works: inputs, gate profiles, tokens, and extending the gate."
slug: "developer/architecture"
category: "Developer"
weight: 2
---
One reusable workflow, gate profiles, Windows and Linux (quality validation only — never packages or consumes macOS runners).

## Triggers

- **`workflow_call`** — reusable: app repos call it from a thin `ci.yml`
  (see [getting started](/developer/getting-started/)). `secrets: inherit` forwards
  org secrets the *checkout* may need (the PAT pattern) — app credentials
  are never forwarded into gate jobs (see [secrets](/developer/secrets/)).
- **`workflow_dispatch`** — ad-hoc: run it from the Actions tab against any
  repository/ref without touching that repo.

## Inputs

| Input | Default | Purpose |
|---|---|---|
| `repository` | *(required)* | Target repo, e.g. `HELIX-Origin-Dev/nh-reader` |
| `ref` | `main` | Branch, tag or SHA to test |
| `profile` | `electron` | Gate profile from `profiles.json` (below) |
| `test_command` | `''` | Compatibility override: one custom command instead of a profile |
| `smoke_command` | `''` | Override for the powershell profile's smoke step |
| `os_json` | `''` | Override the profile's OS legs, e.g. `["ubuntu-latest"]` |
| `lab_ref` | `main` | Ref of this lab to check out for the gate runner |

## Profiles — the gate definition

The gate itself lives in `profiles.json` next to `scripts/gate.mjs`.
A profile is the full, authoritative test definition for a project
class: its matrix legs and its ordered steps. App repos carry no test
logic of their own — their `ci.yml` names a profile.

| Profile | Projects | Legs | Steps |
|---|---|---|---|
| `electron` | NH Reader, R34V Player, LZ Launcher | windows + ubuntu | install · Electron binary · global suite · typecheck · lint — validation only, for branch/PR pushes; never builds or packages |
| `node` | XPlat Lab, HELIX Test Lab | windows + ubuntu | install · global suite · `npm test` |
| `powershell` | Windows Utility Manager, Windows CFA Manager, Windows MKLink TUI, Dynamic Drive Compaction Manager, HELIX Electron Build Manager | windows × (powershell 5.1, pwsh 7) | global suite · `tests/Run-Tests.ps1` · headless launcher smoke |
| `none` | placeholder repos with no code yet | ubuntu | global suite (lenient) only |

Step kinds: `cmd` (shell command in the target root), `global`
(`scripts/global-suite.mjs`), `artifact` (packaged paths must exist),
`powershell-smoke` (`app.ps1 -List -Json`, or a caller
`smoke_command`). Steps can be gated by OS/shell, by an env var's
presence, or by a file's existence. Placeholders: `{root}`, `{lab}`,
`{shell}`, `{os}`, `{hostPlatform}`, `{hostArch}`.

The `setup` job resolves the profile into a matrix
(`scripts/resolve-matrix.mjs`, `fail-fast: false` — differences
between platforms are exactly what the run is for). Each test job
checks out the target and this lab side by side, installs the lab's
own deps, and runs `node lab/scripts/gate.mjs --profile <p>`.

Running the same gate locally against a clone is the same command:

```
node ../helix-test-lab/scripts/gate.mjs --profile electron --root .
node ../helix-test-lab/scripts/gate.mjs --profile electron --root . --list   # plan only
```

## Tokens and checkout

```yaml
token: ${{ secrets.PAT_TOKEN || github.token }}
```

Public targets are fetched with the workflow's own token; non-public
targets need the org `PAT_TOKEN` (the org's standard privileged-token
pattern). The lab repository itself only ever holds `contents: read`.

## What is deliberately not in CI

- **Live-account lanes.** CDP suites that need app credentials
  (nh-reader's authenticated/pin CDP lanes) run from the user's own
  clone against the local `auth.env` — credentials are never uploaded
  as org/repo secrets or passed through hosted runners. The gate
  scripts' env-gating exists for local use; hosted CI simply never
  sets those variables.
- **Nested virtualization.** VM lifecycle checks never run in CI.

## Extending

- **New gate step**: add it to the profile in `profiles.json` (keep it
  OS-neutral, or gate it by `os`/`shell`).
- **New project class**: add a profile; callers stay one-liners.
- **One-off command**: use the `test_command` override instead of
  forking the workflow.
- **Node version**: `lts/*` via `actions/setup-node` (never an
  unsupported or Current-only pin), shared by every calling repo.
