# GitHub CLI (gh) — proven method

## Artifact
- Portable zip: `https://github.com/cli/cli/releases/download/v<ver>/gh_<ver>_windows_amd64.zip` (confirmed in latest-release assets; zip layout is flat: `bin/gh.exe` + `LICENSE` at archive root, no nested folder).

## Placement (proven)
- Download with curl to the installer cache, extract with `tar.exe -xf` in the target dir, then copy `bin\gh.exe` -> `<target>\gh.exe` (registered exe is root-level; overwrites any MSI-era root exe of the same version).
- Target: `D:\Program Files\GitHub CLI` (mirrored `Program Files\GitHub CLI`).

## Config/auth (official mechanisms only — migrated, not re-created)
- Auth token lives in the Windows keyring (`gh auth status` shows `keyring`); portable placement preserves it with zero migration. Account on this box: `og-nimbi`, scopes incl. admin:org/workflow.
- Config dir: `%APPDATA%\GitHub CLI` (`config.yml`, `hosts.yml`) — on this box junctioned to the D: mirror, untouched by placement.
- Git credential helper: run official `gh auth setup-git` (with `GIT_CONFIG_GLOBAL` unset so it writes `~/.gitconfig`). It rewrites helpers to `!<gh exe> auth git-credential` for github.com + gist.github.com and clears the empty reset helper entries. Do not hand-edit helper lines.

## Registration intent
- PATH (user): `<target>` (root, exe dir). App Paths: `gh` -> `<target>\gh.exe`. Uninstall entry `HelixPortable-gh`.

## Verify
- `gh.exe --version` (2.108.0), `gh.exe auth status` (logged in, keyring).
- `~/.gitconfig` credential helpers point at the new gh path.
