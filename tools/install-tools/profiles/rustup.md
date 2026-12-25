# Rustup — proven method

## Artifact
- No portable zip exists upstream. Official payload is the bootstrapper `https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/rustup-init.exe` — placed/run directly (it is not an MSI/Inno system installer; it lays down homes + proxies).

## Correct homes (this box)
- `RUSTUP_HOME=D:\Users\Joshu\.rustup`, `CARGO_HOME=D:\Users\Joshu\.cargo` (set per-invocation in cmd: `set RUSTUP_HOME=...&& set CARGO_HOME=...&& rustup-init.exe -y --no-modify-path`).
- WRONG legacy home `D:\Tools\Rust\` (`rustup\` + `cargo\` + stray `rustup-init.exe`) caused init to warn/adopt the existing install. It was officially uninstalled first: `rustup self uninstall` with ITS homes in env (pipe `echo y|`), toolchain + rustup home removed; leftover cargo dir (locked by cwd), `rustup-gc-*.exe` and the stray init exe deleted manually; `D:\Tools\Rust` removed.
- Lesson: uninstall any pre-existing rustup (official self-uninstall under ITS env homes) BEFORE init, or init adopts the old install instead of installing clean to the correct homes.

## Placement (proven)
- `rustup-init.exe -y --no-modify-path` with correct homes in env: updates/creates default toolchain (stable, verified rustc 1.101.0) and proxy binaries in `CARGO_HOME\bin`. `--no-modify-path` keeps PATH handling with our registration step (single owner).

## Config/auth
- Settings: `<RUSTUP_HOME>\settings.toml` (default toolchain/profile). Overrides are per-directory via rustup overrides — untouched by placement.
- Credentials none (crates registry tokens live in `~/.cargo/credentials.toml` if used — preserved with the home).

## Registration intent
- PATH (user): `<CARGO_HOME>\bin` only (rustup proxies). App Paths: `rustup` -> `<CARGO_HOME>\bin\rustup.exe`. Uninstall entry `HelixPortable-rustup` (removal = `rustup self uninstall` under correct homes + registration removal; TUI/manual choice).

## Verify
- `<CARGO_HOME>\bin\rustup.exe --version` and `rustc.exe --version` (1.101.0) from the correct home; `D:\Tools\Rust` absent.
