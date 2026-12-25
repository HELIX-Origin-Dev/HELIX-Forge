# VS Code — proven method (portable zip)

## Artifact
- Portable zip via update service: `https://update.code.visualstudio.com/latest/win32-x64-archive/stable` redirects to `VSCode-win32-x64-<ver>.zip` (verified 1.151.1; ~348 MB). Do NOT use the `thank-you?dv=win64&build=stable` page (interstitial, yields no file) or `win32-x64` (system setup exe) / `win32-x64-user` (per-user setup exe).
- Zip layout is the commit-folder layout at archive root (`Code.exe`, `bin\`, `<commit>\resources\app\...`) — extract IN PLACE over the target, no flattening. Same-commit extraction over a system install is safe.

## Placement + portable mode (proven)
- Target: `D:\Program Files\Microsoft VS Code` (mirrored `Program Files\Microsoft VS Code`).
- `tar.exe -xf <zip>` in target, then create `data\` — presence of `data\` switches VS Code to portable mode (official behavior): user data in `data\user-data`, extensions in `data\extensions`.

## Config/auth migration (official portable locations)
- Copy existing roaming profile: robocopy `%APPDATA%\Code` -> `<target>\data\user-data` (copy, keep originals as backup; includes `User\settings.json`, globalStorage, secret-storage state for this machine/user).
- Copy extensions: robocopy `~\.vscode\extensions` -> `<target>\data\extensions`.
- Settings: merge low-memory keys into `<target>\data\user-data\User\settings.json` (telemetry off, crash reporter off, update.mode=manual, extensions autoUpdate/autoCheckUpdates off, git.autofetch off, window.restoreWindows=none, workbench.startupEditor=none, terminal shellIntegration off, `github.copilot.enable={"*":false}`, chat.agent.enabled=false). Canonical ini source: `../config/app.ini` `[vscode]` section.
- Gotcha: VS Code must NOT be running during extraction/data migration (file locks). Check `tasklist | findstr Code.exe` first (must be empty).

## Registration intent
- PATH (user): `<target>\bin` (code.cmd). App Paths: `Code` -> `<target>\Code.exe`. Uninstall entry `HelixPortable-vscode` (warning: portable data\ is inside target and removed with it).
- Uninstall-first (proven 2026-12-24): if a system/user installer-based VS Code exists, run its uninstaller BEFORE portable placement — leftover sparse/provisioned AppX registrations (`Microsoft.VisualStudioCode`) and HKLM/HKCU shell keys collide with portable registration (duplicate context-menu entries; loose AppX re-register fails `0x80073CFB` while a provisioned packaged version exists). Context menus for the portable install are the HKCU classic verbs (`*\shell\VSCode`, `Directory\shell\VSCode`, `Directory\Background\shell\VSCode`, `Drive\shell\VSCode` → `"<target>\Code.exe" "%1"/"%V"`, `Icon` = Code.exe) written via `reg.exe` — the PS registry provider glob-expands `*` paths and must not be used for the `*` scope.

## Verify
- `<target>\<commit>\resources\app\product.json` version matches latest stable.
- `data\user-data\User\settings.json` exists with migrated + low-memory keys; `data\extensions` populated.
