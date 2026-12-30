# The local gate — and where each OS is tested

One gate definition (per-framework profiles under `tests/{node,electron,powershell,tauri}/profiles/` + `tests/shared/profiles/none.json` alongside `tests/shared/core/gate.mjs`), two executors:

| Leg | Where | When |
|---|---|---|
| Host OS | the dev machine, against the local clone | every test run |
| All three OSes | GitHub-hosted runners via `test-matrix.yml` | on push / dispatch |

Windows and Ubuntu validation legs run in CI. The suite never consumes macOS runners and never packages — macOS/iOS compile correctness is proven by the packaging workflows (weekly backfill), since macOS may only be virtualized on Apple hardware. The Ubuntu leg is a real Linux kernel on a real filesystem, which is what filesystem-semantics bugs need.

The former local Linux VM leg (QEMU via xplat-lab) is **retired** from the gate: hosted Ubuntu runners provide the same Linux ground truth without a local hypervisor, and the final VM cycle additionally proved the Linux packaging layout end-to-end before the switch.

## Running the gate locally

Against any clone, with the lab checked out as a sibling:

```
node ../helix-forge/tests/shared/core/gate.mjs --profile electron --root .
node ../helix-forge/tests/shared/core/gate.mjs --profile powershell --root . --shell pwsh
node ../helix-forge/tests/shared/core/gate.mjs --profile node --root .
node ../helix-forge/tests/shared/core/gate.mjs --profile tauri --root .

# Direct framework runners (also accept --list / --only):
node ../helix-forge/tests/node/test.mjs --root .
node ../helix-forge/tests/electron/test.mjs --root .
node ../helix-forge/tests/powershell/test.mjs --root . --shell pwsh
powershell -NoProfile -ExecutionPolicy Bypass -File ../helix-forge/tests/powershell/test.ps1 -Root .
```

`--list` prints the resolved plan without executing anything. `--only <ids>` runs a subset of steps.

## Why not just one place?

- **Speed:** the local loop is seconds to minutes; a CI matrix round-trip is not. The local leg keeps the tight loop honest.
- **Reality:** CI legs test against real kernels/filesystems on each OS — path semantics, byte-level filename limits, XDG layout. A green run on one OS is never enough.
- **Licensing:** macOS may only be virtualized on Apple hardware, so genuine macOS runs happen on GitHub's runners.
- **Secrets stay local:** lanes that need live account credentials (e.g. nh-reader's CDP authenticated/pin suites) run only from the user's own clone against the local auth env file. They are never given hosted-runner secrets (see [secrets](secrets.md)).

## The standing rule

> **Every test run includes the platform legs.** A single-OS green run
> never closes a section or lands in the docs as "passing" — the
> tri-platform matrix is the gate, and the local leg is its fast
> preview, not a substitute.

That rule lives in the org's `AGENTS.md`; this repository is its enforcement point in CI.
