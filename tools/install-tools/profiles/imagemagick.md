# ImageMagick — proven method

## Artifact
- Portable archive is `.7z` (no zip published): `https://github.com/ImageMagick/ImageMagick/releases/download/<ver>/ImageMagick-<ver>-portable-Q16-HDRI-x64.7z` (verified 7.1.2-38 via GitHub API latest-release assets). NOTE: a `*-portable-Q16-HDRI-x64.zip` pattern does NOT exist — the earlier script guessed it; use the `.7z`.

## Placement (proven)
- Layout rule `<toolchain>\<major>`: target `D:\Program Files\ImageMagick\7`.
- Download with curl, extract with 7-Zip from inside the target (relative path avoids quoted-space args): `..\..\7-Zip\7z.exe x -y <archive>`. Files land at target root (magick.exe etc.), no flatten needed.
- Legacy portable copy at `D:\Tools\ImageMagick\7.1.2-38` was left in place (duplicate program files only; no config/auth involved).

## Config/auth
- None required. Optional policy file `policy.xml` sits beside magick.exe if ever needed.

## Registration intent
- PATH (user): `<target>`. App Paths: `magick` -> `<target>\magick.exe`. Uninstall entry `HelixPortable-imagemagick` (InstallLocation = `<target>`, DisplayVersion from `magick -version`).

## Verify
- `magick.exe -version` -> `ImageMagick 7.1.2-38 Q16-HDRI x64 ...`.
