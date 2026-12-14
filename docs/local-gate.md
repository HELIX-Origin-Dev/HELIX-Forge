# The local gate — and where each OS is tested

The full test gate has three legs. Two run locally on every test run; the
third lives in CI because nothing local can provide it.

| Leg | Where | When |
|---|---|---|
| Windows | the dev machine | every test run |
| Linux | the local test VM (`D:\VMs\linux-dev`) | every test run |
| macOS | `macos-latest` here in CI | on demand / releases |

## Why not just one place?

- **Speed:** the local loop is seconds to minutes; a CI matrix round-trip is
  not. The local gate keeps the tight loop honest.
- **Reality:** the Linux VM tests against a real kernel and real ext4 —
  path semantics, byte-level filename limits, XDG layout. Windows-only runs
  have passed suites that *silently skipped themselves* the moment they ran
  on Linux.
- **Licensing:** macOS may only be virtualized on Apple hardware. No local
  setup here can host it, so genuine macOS runs happen on GitHub's runners.

## The local Linux VM

Headless Ubuntu 24.04 on QEMU (`D:\VMs\linux-dev`, harness `vm.mjs`):

```
node vm.mjs start        # boot (WHPX acceleration — near-native)
node vm.mjs wait         # block until SSH is genuinely up
node vm.mjs run --cwd /home/dev/<repo> npm ci
node vm.mjs run --cwd /home/dev/<repo> node node_modules/vitest/vitest.mjs run
node vm.mjs stop         # on-demand sessions only — the host has 4 GB RAM
```

## One gate definition, two executors

The command that constitutes "the tests pass" is **shared**: the local VM
runner and this repository's `test-matrix.yml` run the same gate
(typecheck · suite · build). When the gate changes, it changes in one place —
and the planned `run-tests` runner makes the pairing a single command so the
platform legs cannot be skipped by omission.

## The standing rule

> **Every test run includes the platform legs.** A Windows-only green run
> never closes a section or lands in the docs as "passing".

That rule lives in the org's `AGENTS.md`/`HANDOFF.md`; this repository is its
enforcement point in CI.
