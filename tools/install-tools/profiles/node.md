# Node.js LTS — proven method

## Artifact
- Portable zip: `https://nodejs.org/dist/<ver>/node-<ver>-win-x64.zip` (resolve <ver> from `https://nodejs.org/dist/index.json` first `lts` entry; verified v26.15.1, HTTP 200). Zip contains one top folder `node-<ver>-win-x64\`.

## Placement (proven)
- `curl -L -o node-<ver>-win-x64.zip <url>` to installer cache; `tar.exe -xf` in target; flatten top folder with relative robocopy from inside target: `robocopy node-<ver>-win-x64 . /E /MOVE` (robocopy exit 1/3 = success).
- Target: `D:\Program Files\nodejs` (mirrored `Program Files\nodejs`). Layout-identical to the MSI install dir (node.exe/npm/npx at root), so it can replace an MSI install in place.

## Config/auth (official mechanisms only)
- User config: `~/.npmrc`. On this box TWO files existed: `D:\Users\Joshu\.npmrc` (128 B, holds the GitHub Packages auth token) and the ACTIVE `C:\Users\Joshu\.npmrc` (35 B, no auth — npm resolves HOME=C:\Users\Joshu). Migration: back up the active file (`npmrc-c35-backup.txt`), copy the D: auth file over the C: path. Never print token values; verify by size + `npm config list` masking only if needed.
- Cache/appdata growth folders (junction to mirror drive, contents moved first): `%APPDATA%\npm`, `%LOCALAPPDATA%\npm-cache`, `%LOCALAPPDATA%\node-gyp`.

## Registration intent
- PATH (user): `<target>`. App Paths: `node` -> `<target>\node.exe`. Uninstall entry `HelixPortable-node`.

## Verify
- `node.exe --version` (v26.15.1), `npm.cmd --version` (11.21.3).
- `~/.npmrc` is the auth-bearing file (128 B) at the active HOME path.
