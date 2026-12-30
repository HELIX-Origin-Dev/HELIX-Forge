# Workflow anatomy — `test-matrix.yml` and the GitLab catalogue workflows

One reusable validation workflow, gate profiles, hosted validation legs — plus the GitLab catalogue release family that ships every app.

## Triggers

- **`workflow_call`** — reusable: app repos call it from a thin `ci.yml` (see [getting started](getting-started.md)). `secrets: inherit` forwards org secrets the *checkout* may need (the PAT pattern) — app credentials are never forwarded into gate jobs (see [secrets](secrets.md)).
- **`workflow_dispatch`** — ad-hoc: run it from the Actions tab against any repository/ref without touching that repo.

## Inputs

| Input | Default | Purpose |
|---|---|---|
| `repository` | *(required)* | Target repo, e.g. `HELIX-Origin-Dev/NH-Reader` |
| `ref` | `main` | Branch, tag or SHA to test |
| `profile` | `electron` | Gate profile from `tests/{node,electron,powershell,tauri}/profiles/*.json` or `tests/shared/profiles/none.json` |
| `test_command` | `''` | Compatibility override: one custom command instead of a profile |
| `smoke_command` | `''` | Override for the powershell profile's smoke step |
| `os_json` | `''` | Override the profile's OS legs, e.g. `["ubuntu-latest"]` |
| `lab_ref` | `main` | Ref of this lab to check out for the gate runner |

## Profiles — the gate definition

The gate itself lives in per-framework profile files under `tests/{node,electron,powershell,tauri}/profiles/*.json` and `tests/shared/profiles/none.json`, executed by `tests/shared/core/gate.mjs` (or directly per framework via `tests/{node,electron,powershell,tauri}/test.mjs` plus `tests/powershell/test.ps1`). A profile is the full, authoritative test definition for a project class: its matrix legs and its ordered steps. App repos carry no test logic of their own — their `ci.yml` names a profile.

| Profile | Projects | Legs | Steps |
|---|---|---|---|
| `electron` | Legacy Electron desktop apps | windows + ubuntu | install · global suite · typecheck · lint · build (`--no-package`) |
| `tauri` | Tauri v2 apps | windows + ubuntu | install · global suite (repo audit) · frontend typecheck + build — validation only: never compiles Rust or packages |
| `node` | Node tooling | windows + ubuntu | install · global suite · `npm test` (plus optional `build` / `lint` if wired) |
| `powershell` | Windows PowerShell tools | windows × (powershell 5.1, pwsh 7) | global suite · framework smoke check · Pester tests (when present) |
| `none` | Placeholder repos | ubuntu | global suite (lenient) only |

Step kinds: `cmd` (shell command in the target root), `audit` (`tests/shared/core/audit.mjs`), `artifact` (packaged paths must exist), `powershell-smoke` (`tests/powershell/modules/smoke.mjs` or a caller `smoke_command`). Steps can be gated by OS/shell, by an env var's presence, or by a file's existence. Placeholders: `{root}`, `{lab}`, `{shell}`, `{os}`, `{hostPlatform}`, `{hostArch}`.

The `setup` job resolves the profile into a matrix (`tests/shared/core/matrix.mjs`, `fail-fast: false` — differences between platforms are exactly what the run is for). Each test job checks out the target and this lab side by side, installs the lab's own deps, and runs `node lab/tests/shared/core/gate.mjs --profile <p>`.

Running the same gate locally against a clone is the same command:

```
node ../helix-forge/tests/shared/core/gate.mjs --profile electron --root .
node ../helix-forge/tests/shared/core/gate.mjs --profile electron --root . --list   # plan only
```

## Tokens and checkout

```yaml
token: ${{ secrets.PAT_TOKEN || github.token }}
```

Public targets are fetched with the workflow's own token; non-public targets need the org `PAT_TOKEN` (the org's standard privileged-token pattern). The lab repository itself only ever holds `contents: read`.

## What is deliberately not in CI

- **Live-account lanes.** Suites that need app credentials run from the user's own clone against the local env — credentials are never uploaded as org/repo secrets or passed through hosted runners. The gate scripts' env-gating exists for local use; hosted CI simply never sets those variables.
- **Nested virtualization.** VM lifecycle checks never run in CI.

## Extending

- **New gate step**: add it to the profile under `tests/{framework}/profiles/<name>.json` (keep it OS-neutral, or gate it by `os`/`shell`).
- **New project class**: add a framework folder (`tests/<framework>/`) with `test.<ext>` and `{config,core,helpers,modules,profiles,shared,utilities}/`, keeping callers thin one-liners.
- **One-off command**: use the `test_command` override instead of forking the workflow.
- **Node version**: `lts/*` via `actions/setup-node` (never an unsupported or Current-only pin), shared by every calling repo.

## GitLab catalogue workflows

The test gate above is quality-only. Shipping runs in the shared GitLab catalogue workflows in this repo (`.github/workflows/gitlab-*.yml`), dispatched per app slug + tag:

| Workflow | Trigger | What it does |
|---|---|---|
| `gitlab-release.yml` | manual dispatch (`slug`, `tag`, optional `attempt`/`dry_run`) | Plans legs from the manifest's `targetPlatforms`, builds Linux/Windows/Android natively (macOS/iOS manual-only), carries forward unchanged platforms from the previous release, attaches publish-first, and renders notes from the tagged CHANGELOG. Bounded auto-retry (max 3) re-dispatches only on cancelled (capacity-zero-step) legs — never on genuine failures, which open one `[release]` issue per run |
| `gitlab-promote-rc.yml` | hourly `:47` + dispatch | Promotes complete `-rc.N` sets to stable `vX.Y.Z` (manifest-driven completeness); alpha→beta and beta→rc hops additionally require the `<!-- helix-approved -->` token in the source notes. Shipped tags are never moved or deleted |
| `gitlab-asset-sweep.yml` | daily 06:23 + dispatch | Compares each catalogue project's latest release assets against its manifest legs and re-dispatches `gitlab-release.yml` for any missing leg (exists-aware attach builds only what's missing; capped per sweep) |
| `gitlab-macos-weekly.yml` | weekly Sun 06:17 + dispatch (`slug`/`tag`) | Backfills macOS/iOS assets onto the latest stable release; projects already carrying them are skipped. Releases are never gated on this pool |
| `cleanup-runs.yml` | daily + dispatch | Lab-owned sweep deleting only superseded failed/cancelled runs org-wide (skipped always eligible; cancelled all-clear only under the explicit scope flag); newest run per workflow+branch always preserved |
| `edge-services-deploy.yml` | dispatch (`target`) | Deploys the selected edge-services workers (health/cloud/ci) from the private edge-services repo |

Release channels: `-alpha.N` (rare, experimental) and `-beta.N` (rare, community trial) never auto-promote without maintainer approval; `-rc.N` is the standard verification gate and auto-promotes to stable once its asset set is complete. Internal versions stay clean `X.Y.Z` — suffixes live only in tags.
