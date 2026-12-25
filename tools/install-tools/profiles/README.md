# Per-tool install profiles (proven manual methods)

These profiles record the exact manual methods that **worked** on this dev box (2026-12-24), per tool, so the toolchain TUI can be rebuilt on verified steps instead of invented ones. Each profile: official portable artifact, placement, official config/auth location + migration, registration intent, verification commands, gotchas.

Layout rule (user): versioned toolchains install to `<toolchain>\<major>` (e.g. `Python\3`, `ImageMagick\7`) so updates do not strand mismatched version folders.

| Tool | Profile | Artifact | Config home (official) |
|---|---|---|---|
| Git | [git.md](git.md) | PortableGit SFX (.7z.exe) | `~/.gitconfig` via `git config --global` |
| Git LFS | [git-lfs.md](git-lfs.md) | windows-amd64 zip | filters via `git lfs install` into global config |
| GitHub CLI | [gh.md](gh.md) | `gh_*_windows_amd64.zip` | `%APPDATA%\GitHub CLI` + Windows keyring; `gh auth setup-git` |
| Node.js | [node.md](node.md) | `node-<LTS>-win-x64.zip` | `~/.npmrc` (active: `C:\Users\Joshu\.npmrc`) |
| Python | [python.md](python.md) | `python-<ver>-embed-amd64.zip` | embed `_pth` + pip bootstrap; pip config `%APPDATA%\pip\pip.ini` |
| ImageMagick | [imagemagick.md](imagemagick.md) | `*-portable-Q16-HDRI-x64.7z` | none (policies file beside exe if needed) |
| Rustup | [rustup.md](rustup.md) | `rustup-init.exe` (no zip exists) | `RUSTUP_HOME`/`CARGO_HOME` env → `~/.rustup`, `~/.cargo` |
| RipGrep | [ripgrep.md](ripgrep.md) | `ripgrep-*-x86_64-pc-windows-msvc.zip` | none |
| VS Code | [vscode.md](vscode.md) | `win32-x64-archive` zip | portable: `<app>\data\user-data`, `<app>\data\extensions` |

Registration intent for every tool (manual batch + future TUI): HKCU portable Uninstall entry (`HelixPortable-<id>`), HKCU App Paths for the main exe, and user PATH entries for its bin dir(s). Uninstall reverses registration + removes the target dir.

Permissions (required step, proven 2026-12-24): portable archives extracted under `D:\Program Files\...` inherit RX-only ACLs (Users: read/execute), so any tool that writes beside its exe fails EPERM (VS Code portable `data\` proven; a failed sparse-AppX registration also replaced the ACL with package ACEs and no user write). Every portable install root therefore gets `icacls <target> /inheritance:e` + `/grant <user>:(OI)(CI)F /T` as part of placement, verified by a write-test file in the root. The TUI's Install/Migrate steps must include this grant.

Uninstall-first (required, proven 2026-12-24): placing a portable build over an existing installer-based install without running the old install's official uninstaller first leaves its registrations behind — HKLM shell/context-menu keys, sparse/provisioned AppX packages, uninstall entries — which then collide with the portable registration (duplicate/stale context-menu entries, `0x80073CFB` on re-register, dead paths). Migrate/Install must therefore run the existing install's official uninstaller (Inno `unins*.exe`, MSI `msiexec /x`, AppX `Remove-AppxPackage` + provisioned removal where present) BEFORE placing the portable archive + registering, and verify no stale registrations remain (uninstall keys, `PackagedCom` packages, shell keys).
