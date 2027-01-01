#!/usr/bin/env python3
"""Daily catalogue asset sweep: re-dispatch gitlab-releases.yml for missing legs."""
from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (  # noqa: E402
    get_all,
    is_scannable_catalogue_project,
    manifest_platforms_remote,
    missing_slots,
    q,
    require_token,
)

MAX_DISPATCHES = 8
VER_RE = re.compile(r"v\d+\.\d+\.\d+(-[a-z]+\.\d+)?")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--group-path", default="HELIX-Origin/Taurifier/Catalogue")
    parser.add_argument("--slug", default="")
    parser.add_argument("--repo", default="HELIX-Origin-Dev/HELIX-Forge")
    parser.add_argument("--workflow", default="gitlab-releases.yml")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    token = require_token()
    group = args.group_path.strip("/")
    only_slug = args.slug.strip()
    dry_run = args.dry_run or os.environ.get("DRY_RUN", "").lower() == "true"

    projects = get_all(token, f"groups/{q(group)}/projects")
    dispatches = 0
    for project in projects:
        if not is_scannable_catalogue_project(project):
            continue
        slug = project.get("path")
        if only_slug and slug != only_slug:
            continue
        pid = project.get("id")
        releases = get_all(token, f"projects/{pid}/releases", per_page=20, max_pages=2)
        eligible = [r for r in releases if VER_RE.fullmatch(r.get("tag_name") or "")]
        if eligible:
            rel = eligible[0]
            tag = rel.get("tag_name")
            names = [str(l.get("name", "")) for l in ((rel.get("assets") or {}).get("links") or [])]
        else:
            tags = get_all(token, f"projects/{pid}/repository/tags", per_page=50, max_pages=1)
            versioned = [t.get("name") for t in tags if VER_RE.fullmatch(t.get("name") or "")]
            if not versioned:
                print(f"SKIP {slug}: no versioned release or tag")
                continue
            tag = versioned[0]
            names = []
        platforms = manifest_platforms_remote(token, pid, tag) or ["linux", "windows", "macos", "android"]
        missing = missing_slots(platforms, names)
        if not missing:
            print(f"OK {slug} {tag}: all platform legs present")
            continue
        print(f"MISSING {slug} {tag}: {', '.join(missing)} (platforms={platforms})")
        if dispatches >= MAX_DISPATCHES:
            print(f"CAP {slug}: dispatch cap {MAX_DISPATCHES} reached, deferred to next sweep")
            continue
        dispatches += 1
        if dry_run:
            print(f"DRY-RUN dispatch {args.workflow} mode=release target={slug} kind=app tag={tag}")
            continue
        res = subprocess.run(
            [
                "gh",
                "workflow",
                "run",
                args.workflow,
                "-R",
                args.repo,
                "-f",
                "mode=release",
                "-f",
                f"target={slug}",
                "-f",
                "kind=app",
                "-f",
                f"tag={tag}",
            ],
            capture_output=True,
            text=True,
        )
        print(res.stdout.strip() or res.stderr.strip()[:200])
        if res.returncode != 0:
            print(f"ERROR dispatching {slug}@{tag}")

    print(f"SWEEP DONE dispatches={dispatches} dry_run={dry_run}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
