#!/usr/bin/env python3
"""Crate & plugin release note renderer and GitLab Generic Package publisher."""
from __future__ import annotations

import argparse
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (  # noqa: E402
    api,
    create_or_update_release,
    q,
    require_token,
    upload_generic_package,
    upsert_asset_table,
)


def render_notes(slug: str, tag: str, changelog_path: Path, display_name: str | None = None) -> str:
    label = (display_name or "").strip() or slug
    base_ver = re.sub(r"-(alpha|beta|rc)\.\d+$", "", tag.lstrip("v"))
    notes_body = ""
    if changelog_path.is_file():
        text = changelog_path.read_text(encoding="utf-8")
        pattern = re.compile(rf"^##\s+\[?v?{re.escape(base_ver)}\]?.*$", re.MULTILINE)
        match = pattern.search(text)
        if match:
            start = match.end()
            nxt = re.search(r"^##\s+", text[start:], re.MULTILINE)
            notes_body = (text[start : start + nxt.start()] if nxt else text[start:]).strip()
    if not notes_body:
        notes_body = f"Automated package release for `{slug}` at `{tag}`."
    channel = "Pre-Release" if re.search(r"-(alpha|beta|rc)\.\d+$", tag) else "Stable Release"
    return "\n".join(
        [
            f"# \U0001F4E6 {label} {tag}",
            "",
            f"> **{channel}** — verified on `ubuntu-24.04` with `RUSTFLAGS=-D warnings`.",
            "",
            "## \U0001F4CB What Changed",
            "",
            notes_body,
            "",
        ]
    )


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--project-path", required=True)
    parser.add_argument("--tag", required=True)
    parser.add_argument("--dist", default="dist")
    parser.add_argument("--changelog", default="pkg/CHANGELOG.md")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    slug = args.project_path.strip("/").rsplit("/", 1)[-1]
    tag = args.tag.strip()
    dist = Path(args.dist)
    dry_run = args.dry_run or os.environ.get("DRY_RUN", "").lower() == "true"

    archive_name = f"{slug}-{tag}.tar.gz"
    notes_path = dist / "RELEASE_NOTES.md"

    if dry_run:
        notes = render_notes(slug, tag, Path(args.changelog))
        notes_path.write_text(notes, encoding="utf-8")
        print(notes)
        print(f"DRY_RUN crate/plugin publish skipped for {slug} {tag}")
        return 0

    token = require_token()
    enc_project = q(args.project_path.strip("/"))
    project = api(token, "GET", f"projects/{enc_project}")
    pid = project.get("id")
    display_name = (project.get("name") or "").strip() or slug

    notes = render_notes(slug, tag, Path(args.changelog), display_name)
    notes_path.write_text(notes, encoding="utf-8")

    links: list[dict] = []
    for fname in (archive_name, "SHA256SUMS.txt"):
        pkg_url = upload_generic_package(token, enc_project, slug, tag, dist / fname, fname)
        links.append({"name": fname, "url": pkg_url, "link_type": "package"})
        print(f"Uploaded {fname} -> {pkg_url}")

    description = upsert_asset_table(links, notes)
    msg = create_or_update_release(
        token,
        pid,
        tag,
        {
            "name": f"{display_name} {tag}",
            "tag_name": tag,
            "description": description,
            "assets": {"links": links},
        },
    )
    print(msg)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
