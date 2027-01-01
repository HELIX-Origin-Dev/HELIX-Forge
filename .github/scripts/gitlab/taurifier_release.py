#!/usr/bin/env python3
"""Taurifier builder binary release publisher."""
from __future__ import annotations

import argparse
import os
import re
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (  # noqa: E402
    TAG_RE,
    api,
    create_or_update_release,
    q,
    require_token,
    upload_generic_package,
    upsert_asset_table,
    write_sha256sums,
)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--project-path", default="HELIX-Origin/Taurifier/taurifier")
    parser.add_argument("--tag", required=True)
    parser.add_argument("--collected", default="collected")
    parser.add_argument("--changelog", default="src/CHANGELOG.md")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    token = require_token()
    tag = args.tag.strip()
    if not TAG_RE.fullmatch(tag):
        raise SystemExit(f"tag must look like v55.1.0 or v55.1.0-rc.1, got: {tag!r}")
    version = TAG_RE.fullmatch(tag).group(1)
    dry_run = args.dry_run or os.environ.get("DRY_RUN", "").lower() == "true"

    files: dict[str, str] = {}
    for root, _dirs, fns in os.walk(args.collected):
        for fn in fns:
            if fn == "SHA256SUMS.txt":
                continue
            files[fn.replace(" ", "-")] = os.path.join(root, fn)
    if not files:
        print("::error::No release assets found to upload")
        return 1
    print(f"Collected {len(files)} asset(s): {sorted(files)}")

    os.makedirs("release-assets", exist_ok=True)
    staged: dict[str, str] = {}
    for name, src in sorted(files.items()):
        dst = os.path.join("release-assets", name)
        shutil.copyfile(src, dst)
        staged[name] = dst
    sums_path = write_sha256sums("release-assets", staged)
    all_names = sorted(staged) + ["SHA256SUMS.txt"]

    genuine = "failure" in (
        os.environ.get("BUILD_LINUX_OUTCOME", ""),
        os.environ.get("BUILD_WINDOWS_OUTCOME", ""),
    )
    print(f"TEST assets={all_names} genuine_failure={genuine}")

    notes = f"Taurifier {tag}"
    try:
        changelog = Path(args.changelog).read_text(encoding="utf-8")
        m = re.search(rf"(?ms)^## \[{re.escape(version)}\].*?(?=^## \[|\Z)", changelog)
        if m:
            notes = m.group(0).strip()
    except OSError:
        pass

    if dry_run:
        print(f"DRY_RUN publish plan for taurifier {tag}: {all_names}")
        return 0

    enc_project = q(args.project_path.strip("/"))
    project = api(token, "GET", f"projects/{enc_project}")
    pid = project.get("id")

    links: list[dict] = []
    for name in all_names:
        local = staged[name] if name in staged else str(sums_path)
        pkg_url = upload_generic_package(token, enc_project, "taurifier", tag, local, name)
        links.append({"name": name, "url": pkg_url, "link_type": "package"})
        print(f"UPLOADED {name}")

    description = upsert_asset_table(links, notes)
    msg = create_or_update_release(
        token,
        pid,
        tag,
        {
            "tag_name": tag,
            "name": f"Taurifier {tag}",
            "description": description,
            "assets": {"links": links},
        },
    )
    print(msg)

    if genuine:
        print("::error::a build leg genuinely failed — release published with partial assets")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
