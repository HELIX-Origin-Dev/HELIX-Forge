# RipGrep — proven method

## Artifact
- `https://github.com/BurntSushi/ripgrep/releases/download/<ver>/ripgrep-<ver>-x86_64-pc-windows-msvc.zip` (verified 16.0.0). Zip contains one top folder `ripgrep-<ver>-x86_64-pc-windows-msvc\rg.exe`.

## Placement (proven)
- Extract and FLATTEN the top folder into the target (`rg.exe` at target root; an early scripted attempt left it nested and probes failed — flatten is mandatory).
- Target: `D:\Users\Joshu\AppData\Local\Microsoft\WinGet\Packages\BurntSushi.ripgrep.MSVC` (mirrored WinGet packages path).

## Config/auth
- None. Optional config via `RIPGREP_CONFIG_PATH` env pointing at a ripgrep.conf — untouched by placement.

## Registration intent
- PATH (user): `<target>`. App Paths: `rg` -> `<target>\rg.exe`. Uninstall entry `HelixPortable-ripgrep`.

## Verify
- `rg.exe --version` -> `ripgrep 16.0.0 ... +pcre2`.
- Registry: `HKCU\...\Uninstall\HelixPortable-ripgrep` DisplayVersion 16.0.0 (verified live via reg query).
