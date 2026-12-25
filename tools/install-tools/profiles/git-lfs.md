# Git LFS — proven method

## Artifact
- `https://github.com/git-lfs/git-lfs/releases/download/v<ver>/git-lfs-windows-amd64-v<ver>.zip` (e.g. v3.8.1). NOTE: asset pattern is `git-lfs-windows-amd64-*.zip`; a `git-lfs-windows-v<ver>.exe` installer also exists but the zip is the portable path.

## Placement (proven)
- Extract zip anywhere (e.g. installer cache `git-lfs-extract\`), then copy `git-lfs.exe` into the Git tree at BOTH:
  - `<GitTarget>\mingw64\bin\git-lfs.exe`
  - `<GitTarget>\mingw64\libexec\git-core\git-lfs.exe`
- Run official init: `git lfs install` (writes filter config into the global config git resolves). Run it from a neutral cwd with a full/relative git path — running the copy inside `mingw64\bin` fails with `exec: "git": cannot run executable found relative to current directory` because git-lfs refuses a relative git from cwd.

## Config (official mechanism only)
- Filters land in global git config via `git lfs install` itself — never hand-edit. With `GIT_CONFIG_GLOBAL` unset they go to `~/.gitconfig` (correct file). Uninstall: `git lfs uninstall` + delete the two exe copies.

## Registration intent
- App Paths: `git-lfs` -> `<GitTarget>\mingw64\bin\git-lfs.exe`. Uninstall entry `HelixPortable-gitlfs` (InstallLocation = Git target). No extra PATH (covered by Git's bin dirs).

## Verify
- `git lfs version` -> `git-lfs/3.8.1 ...`.
- Global config contains `[filter "lfs"]` clean/smudge/process/required.
