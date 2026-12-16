---
title: "Workflow Anatomy"
description: "How test-matrix.yml works: inputs, gate profiles, tokens, and extending the gate."
slug: "developer/workflows"
category: "Developer"
weight: 2
---
One reusable workflow, gate profiles, three operating systems.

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
| `upload_artifacts` | `false` | Upload the gate's packaged distributables (`build/app/*.{dmg,deb,tar.gz,AppImage}`, `build/installer/release/*.exe`, `build/release/**`) — the `electron-package` profile's outputs, reused by release workflows by SHA |

## Profiles — the gate definition

The gate itself lives in `profiles.json` next to `scripts/gate.mjs`.
A profile is the full, authoritative test definition for a project
class: its matrix legs and its ordered steps. App repos carry no test
logic of their own — their `ci.yml` names a profile.

| Profile | Projects | Legs | Steps |
|---|---|---|---|
| `electron` | nh-reader, r34v-player (lz-launcher when its code lands) | windows + ubuntu + macos | install · Electron binary · global suite · typecheck · lint — validation only, for branch/PR pushes; never builds or packages |
| `electron-package` | nh-reader, r34v-player | windows + ubuntu + macos | the full validation set · build · package · (Windows) NSIS + signed installer + signature verification — runs only when dispatched with a tag ref by the app's release workflow, or on manual `test-matrix` dispatch; pair with `upload_artifacts` |
| `node` | xplat-lab, helix-test-lab itself | windows + ubuntu + macos | install · global suite · `npm test` |
| `powershell` | windows-utility-manager, windows-cfa-manager, windows-mklink-tui | windows × (powershell 5.1, pwsh 7) | global suite · `tests/Run-Tests.ps1` · headless launcher smoke |
| `none` | placeholder repos with no code yet | ubuntu | global suite (lenient) only |

Step kinds: `cmd` (shell command in the target root), `global`
(`scripts/global-suite.mjs`), `artifact` (packaged paths must exist),
`powershell-smoke` (the repo's `Start-*.ps1 -List -Json`, or a caller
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
