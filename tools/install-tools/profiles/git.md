# Git — proven method

## Artifact
- PortableGit SFX: `https://github.com/git-for-windows/git/releases/download/v<tag>/PortableGit-<ver>-64-bit.7z.exe` (e.g. `v2.56.1.windows.2` / `PortableGit-2.56.1.2-64-bit.7z.exe`). Confirmed via GitHub API latest-release assets. MinGit zips exist but lack full bash tooling — do not use.

## Placement (proven)
- Extract with 7-Zip directly into the target (same tree layout as installer): from workdir `D:\Program Files\Git`: `..\7-Zip\7z.exe x -y <PortableGit .7z.exe>`. Output: `Everything is Ok`, ~9,541 files.
- Target: `D:\Program Files\Git` (mirrored `Program Files\Git`).

## Config (official mechanism only)
- Global config is `~/.gitconfig` (this box: `C:\Users\Joshu\.gitconfig`, HOME from HOMEDRIVE+HOMEPATH). Write it ONLY with `git config --global <key> <value>` (and `--add` for `safe.directory`).
- Migration source on this box was the old portable pin `GIT_CONFIG_GLOBAL=D:\Tools\Git\data\gitconfig` (agent-session env). To write the correct file, unset it for the invocation: `set GIT_CONFIG_GLOBAL=&& git.exe config --global ...` (each key from the source file: user.name/email, core.longpaths, core.excludesFile, init.defaultBranch, safe.directory x4).
- Global ignore: copy source `gitignore_global` to `D:\Users\Joshu\.gitignore_global`; set `core.excludesFile` to that path.
- Gotcha: repeating `--add safe.directory` over an already-populated file duplicates entries — set once from empty or dedupe after.

## Registration intent
- PATH (user): `<target>\cmd`, `<target>\mingw64\bin`, `<target>\usr\bin`.
- App Paths: `git` -> `<target>\bin\git.exe`. Uninstall entry `HelixPortable-git`.

## Verify
- `<target>\bin\git.exe --version` and `<target>\usr\bin\bash.exe --version`.
- `git config --list --show-origin` (with and without the session pin) shows user/safe/core/init from `~/.gitconfig`.
