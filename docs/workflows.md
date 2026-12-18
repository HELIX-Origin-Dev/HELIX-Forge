# Workflow anatomy — `test-matrix.yml`

One reusable workflow, gate profiles, three operating systems.

## Triggers

- **`workflow_call`** — reusable: app repos call it from a thin `ci.yml`
  (see [getting started](getting-started.md)). `secrets: inherit` forwards
  org secrets the *checkout* may need (the PAT pattern) — app credentials
  are never forwarded into gate jobs (see [secrets](secrets.md)).
- **`workflow_dispatch`** — ad-hoc: run it from the Actions tab against any
  repository/ref without touching that repo.

## Inputs

| Input | Default | Purpose |
|---|---|---|
| `repository` | *(required)* | Target repo, e.g. `HELIX-Origin-Dev/nh-reader` |
| `ref` | `main` | Branch, tag or SHA to test |
| `profile` | `electron` | Gate profile from `tests/{node,electron,powershell}/profiles/*.json` or `tests/shared/profiles/none.json` |
| `test_command` | `''` | Compatibility override: one custom command instead of a profile |
| `smoke_command` | `''` | Override for the powershell profile's smoke step |
| `os_json` | `''` | Override the profile's OS legs, e.g. `["ubuntu-latest"]` |
| `lab_ref` | `main` | Ref of this lab to check out for the gate runner |

## Profiles — the gate definition

The gate itself lives in per-framework profile files under
`tests/{node,electron,powershell}/profiles/*.json` and
`tests/shared/profiles/none.json`, executed by `tests/shared/core/gate.mjs`
(or directly per framework via `tests/{node,electron,powershell}/test.mjs`
plus `tests/powershell/test.ps1`).
A profile is the full, authoritative test definition for a project
class: its matrix legs and its ordered steps. App repos carry no test
logic of their own — their `ci.yml` names a profile.

| Profile | Projects | Legs | Steps |
|---|---|---|---|
| `electron` | Electron desktop apps | windows + ubuntu (macOS packaging builds run post-publish) | install · global suite · typecheck · lint · build (`--no-package`) |
| `node` | Node tooling | windows + ubuntu | install · global suite · `npm test` (plus optional `build` / `lint` if wired) |
| `powershell` | Windows PowerShell tools | windows × (powershell 5.1, pwsh 7) | global suite · framework smoke check · Pester tests (when present) |
| `none` | Placeholder repos | ubuntu | global suite (lenient) only |

Step kinds: `cmd` (shell command in the target root), `audit`
(`tests/shared/core/audit.mjs`), `artifact` (packaged paths must
exist), `powershell-smoke` (`tests/powershell/modules/smoke.mjs` or a
caller `smoke_command`). Steps can be gated by OS/shell, by an env var's
presence, or by a file's existence. Placeholders: `{root}`, `{lab}`,
`{shell}`, `{os}`, `{hostPlatform}`, `{hostArch}`.

The `setup` job resolves the profile into a matrix
(`tests/shared/core/matrix.mjs`, `fail-fast: false` — differences
between platforms are exactly what the run is for). Each test job
checks out the target and this lab side by side, installs the lab's
own deps, and runs `node lab/tests/shared/core/gate.mjs --profile <p>`.

Running the same gate locally against a clone is the same command:

```
node ../helix-test-lab/tests/shared/core/gate.mjs --profile electron --root .
node ../helix-test-lab/tests/shared/core/gate.mjs --profile electron --root . --list   # plan only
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

- **New gate step**: add it to the profile under
  `tests/{framework}/profiles/<name>.json` (keep it OS-neutral, or gate it by
  `os`/`shell`).
- **New project class**: add a framework folder (`tests/<framework>/`) with
  `test.<ext>` and `{config,core,helpers,modules,profiles,shared,utilities}/`,
  keeping callers thin one-liners.
- **One-off command**: use the `test_command` override instead of
  forking the workflow.
- **Node version**: `lts/*` via `actions/setup-node` (never an
  unsupported or Current-only pin), shared by every calling repo.
