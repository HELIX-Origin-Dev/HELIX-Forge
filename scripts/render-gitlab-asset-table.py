#!/usr/bin/env python3
"""Render a marker-free Platform & Architecture download table from live release
assets (`assets.links`). Only attached platforms and architectures appear.

Usage:
  python3 scripts/render-gitlab-asset-table.py --assets-json <file> [--out <file>]
  python3 scripts/render-gitlab-asset-table.py --stdin

Replaces the section headed by `## 📦 Downloads by Platform` inside an existing
release description when `--description-file <file>` is supplied, preserving
all surrounding prose cleanly without HTML comment markers.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

SECTION_HEADING = "## 📦 Downloads by Platform"


def classify_asset(name: str) -> tuple[str, str, str] | None:
    """Return (platform, arch, format_label) for a release asset filename."""
    lower = name.lower()
    if lower == "sha256sums.txt":
        return ("Verification", "All", "SHA-256 Checksums")

    if "arm64" in lower or "aarch64" in lower:
        arch = "arm64"
    elif "x86_64" in lower or "amd64" in lower or "x64" in lower:
        arch = "x64"
    elif "armv7" in lower:
        arch = "armv7"
    elif lower.endswith(".apk") or lower.endswith(".ipa"):
        arch = "Universal"
    elif lower.endswith(".tar.gz"):
        arch = "Source"
    else:
        arch = "All"

    if lower.endswith(".deb"):
        return ("Linux", arch, "Debian Package (`.deb`)")
    if lower.endswith(".appimage"):
        return ("Linux", arch, "AppImage (`.AppImage`)")
    if lower.endswith(".rpm"):
        return ("Linux", arch, "RPM Package (`.rpm`)")
    if lower.endswith(".exe"):
        return ("Windows", arch, "NSIS Installer (`.exe`)")
    if lower.endswith(".msi"):
        return ("Windows", arch, "MSI Installer (`.msi`)")
    if lower.endswith(".dmg"):
        return ("macOS", arch, "Disk Image (`.dmg`)")
    if lower.endswith(".ipa"):
        return ("iOS", arch, "Unsigned IPA (`.ipa`)")
    if lower.endswith(".apk"):
        return ("Android", arch, "Android Package (`.apk`)")
    if lower.endswith(".tar.gz"):
        return ("Package", arch, "Source Archive (`.tar.gz`)")
    return None


PLATFORM_ORDER = {
    "Linux": 0,
    "Windows": 1,
    "macOS": 2,
    "Android": 3,
    "iOS": 4,
    "Package": 5,
    "Verification": 6,
}


def render_table(links: list[dict]) -> str:
    """Build a clean Markdown table containing only attached assets."""
    rows: list[tuple[int, str, str, str, str, str]] = []
    for link in links:
        name = str(link.get("name") or "").strip()
        url = str(link.get("url") or "").strip()
        if not name or not url:
            continue
        info = classify_asset(name)
        if info is None:
            continue
        platform, arch, fmt = info
        rows.append((PLATFORM_ORDER.get(platform, 99), arch, fmt, platform, name, url))

    if not rows:
        return ""

    rows.sort(key=lambda r: (r[0], r[1], r[2], r[4]))
    lines = [
        SECTION_HEADING,
        "",
        "| Platform | Arch | Format | Download |",
        "| :--- | :--- | :--- | :--- |",
    ]
    for _, arch, fmt, platform, name, url in rows:
        lines.append(f"| {platform} | `{arch}` | {fmt} | [`{name}`]({url}) |")
    return "\n".join(lines) + "\n"


def upsert_section(description: str, table_md: str) -> str:
    """Replace an existing Downloads by Platform section or append cleanly."""
    if not table_md:
        return description
    pattern = re.compile(
        rf"^{re.escape(SECTION_HEADING)}\s*$.*?(?=^##\s+|\Z)",
        re.MULTILINE | re.DOTALL,
    )
    if pattern.search(description):
        return pattern.sub(table_md.rstrip() + "\n\n", description).rstrip() + "\n"
    sep = "\n\n" if description.strip() else ""
    return f"{description.rstrip()}{sep}{table_md}"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--assets-json", help="Path to JSON array of {name, url} links")
    parser.add_argument("--stdin", action="store_true", help="Read assets JSON array from stdin")
    parser.add_argument("--description-file", help="Optional release notes markdown to update")
    parser.add_argument("--out", help="Output file path (default: stdout)")
    args = parser.parse_args()

    if args.stdin:
        raw = sys.stdin.read()
    elif args.assets_json:
        raw = Path(args.assets_json).read_text(encoding="utf-8")
    else:
        parser.error("Provide --assets-json or --stdin")

    data = json.loads(raw)
    if isinstance(data, dict):
        links = data.get("links") or (data.get("assets") or {}).get("links") or []
    elif isinstance(data, list):
        links = data
    else:
        raise SystemExit("Assets JSON must be an array or release object containing links")

    table_md = render_table(links)
    if args.description_file:
        base = Path(args.description_file).read_text(encoding="utf-8")
        result = upsert_section(base, table_md)
    else:
        result = table_md

    if args.out:
        Path(args.out).write_text(result, encoding="utf-8")
    else:
        sys.stdout.write(result)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
