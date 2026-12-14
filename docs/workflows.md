# Workflow anatomy — `test-matrix.yml`

One workflow file, two triggers, three operating systems.

## Triggers

- **`workflow_call`** — reusable: app repos call it from a thin `ci.yml`
  (see [getting started](getting-started.md)). `secrets: inherit` forwards
  the org secrets it may need.
- **`workflow_dispatch`** — ad-hoc: run it from the Actions tab against any
  repository/ref without touching that repo.

## Inputs

| Input | Default | Purpose |
|---|---|---|
| `repository` | *(required)* | Target repo, e.g. `HELIX-Origin-Dev/nh-reader` |
| `ref` | `main` | Branch, tag or SHA to test |
| `test_command` | typecheck · suite · build | The gate command run inside the repo |

The default `test_command` matches the Electron apps'
`scripts/check/typecheck.mjs`, `vitest` and `scripts/build/all.mjs`
conventions. For a repo with another toolchain:

```yaml
with:
  repository: HELIX-Origin-Dev/windows-utility-manager
  test_command: powershell -File tests/Run-Tests.ps1 -List -Json
```

## The matrix

```yaml
strategy:
  fail-fast: false
  matrix:
    os: [windows-latest, ubuntu-latest, macos-latest]
```

`fail-fast: false` matters: a failure on one OS must not cancel the other
legs — the *differences between platforms* are exactly what the run is for.

## Tokens and checkout

```yaml
token: ${{ secrets.PAT_TOKEN || github.token }}
```

Public targets are fetched with the workflow's own token; non-public targets
need the org `PAT_TOKEN` (the org's standard privileged-token pattern). The
lab repository itself only ever holds `contents: read`.

## Concurrency

Runs are grouped by `repository`-`ref` with `cancel-in-progress: true` —
pushing again to the same ref cancels the stale run instead of queueing
duplicate matrices.

## Extending

- **New gate step** (coverage, lint, packaging smoke): add a step after the
  gate command — keep it OS-neutral, or gate it by `matrix.os`.
- **New toolchain**: prefer overriding `test_command` at the call site over
  forking the workflow. The workflow's job is the *platform matrix*; the
  target's scripts own the *gate definition*.
- **Node version**: pinned to the current LTS (26) with npm caching. Bump the
  pin deliberately — it is shared by every calling repo.
