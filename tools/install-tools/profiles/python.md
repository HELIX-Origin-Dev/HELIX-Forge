# Python — proven method (embeddable zip)

## Artifact
- Embeddable zip: `https://www.python.org/ftp/python/<ver>/python-<ver>-embed-amd64.zip` (resolve <ver> from the FTP listing/index; verified 3.15.2, HTTP 200). Files extract at archive root (python.exe, python315._pth, python315.zip, DLLs).

## Placement + layout (proven, user layout rule)
- Target: `<toolchain>\<major>` — `D:\Users\Joshu\AppData\Local\Programs\Python\3` (major only, so updates stay in the same folder; NOT `Python315`, NOT `3.15.2`).
- `tar.exe -xf` the embed zip directly in the target dir.

## Make it a real interpreter (official embeddable steps)
1. Edit `python<ver>._pth`: uncomment `import site` and add `Lib\site-packages` line (documented embeddable configuration).
2. `mkdir Lib\site-packages`.
3. Bootstrap pip officially: download `https://bootstrap.pypa.io/get-pip.py`, run `<target>\python.exe get-pip.py --no-warn-script-location`.
4. After ANY folder move/rename, re-run get-pip from the final location — `Scripts\pip.exe` launchers embed the python path from bootstrap time.

## Config/auth (official mechanisms only)
- pip user config: `%APPDATA%\pip\pip.ini` (junctioned to mirror on this box) — untouched by placement.
- Cache growth: `%LOCALAPPDATA%\pip\cache` junctioned to mirror (contents moved first) — pending in manual pass, do with registration batch.

## Registration intent
- PATH (user): `<target>`, `<target>\Scripts`. App Paths: `python` -> `<target>\python.exe`. Uninstall entry `HelixPortable-python`.

## Verify
- `python.exe --version` -> Python 3.15.2 (from final `Python\3`).
- `Scripts\pip.exe --version` -> pip from `...\Python\3\Lib\site-packages\pip (python 3.15)`.
