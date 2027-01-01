#!/usr/bin/env python3
"""Hourly channel promotion chain: alpha -> beta -> rc -> stable (completeness + helix-approved)."""
from __future__ import annotations

import argparse
import os
import re
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (  # noqa: E402
    ApiError,
    api,
    download_asset,
    get_all,
    has_complete_assets,
    is_scannable_catalogue_project,
    manifest_platforms_remote,
    q,
    require_token,
    upload_generic_package,
)

TAG_PARSE_RE = re.compile(r"^(v)(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta|rc)\.(\d+))?$")


def parse_tag(tag: str):
    m = TAG_PARSE_RE.match(tag or "")
    if not m:
        return None
    base = f"v{m.group(2)}.{m.group(3)}.{m.group(4)}"
    channel = m.group(5)
    num = int(m.group(6)) if m.group(6) else 0
    return (base, channel, num)


def base_key(base: str) -> tuple[int, ...]:
    return tuple(int(x) for x in base[1:].split("."))


def release_exists(token: str, pid: int, tag: str) -> bool:
    try:
        api(token, "GET", f"projects/{pid}/releases/{q(tag)}")
        return True
    except ApiError as exc:
        if exc.code == 404:
            return False
        raise


def tag_exists(token: str, pid: int, tag: str) -> bool:
    try:
        api(token, "GET", f"projects/{pid}/repository/tags/{q(tag)}")
        return True
    except ApiError as exc:
        if exc.code == 404:
            return False
        raise


def republish_assets(token: str, group_path: str, slug: str, target_tag: str, links: list[dict]) -> list[dict]:
    enc_project = q(f"{group_path}/{slug}")
    new_links: list[dict] = []
    with tempfile.TemporaryDirectory() as tmp:
        for link in links:
            file_name = str(link["name"]).replace(" ", "-")
            local = os.path.join(tmp, file_name)
            download_asset(token, link["url"], local)
            pkg_url = upload_generic_package(token, enc_project, slug, target_tag, local, file_name)
            new_links.append({"name": file_name, "url": pkg_url, "link_type": "package"})
            print(f"  republished {file_name} under {target_tag}")
    return new_links


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--group-path", default="HELIX-Origin/Taurifier/Catalogue")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    token = require_token()
    group_path = args.group_path.strip("/")
    dry_run = args.dry_run or os.environ.get("DRY_RUN", "").lower() == "true"

    projects = get_all(token, f"groups/{q(group_path)}/projects")
    print(f"Scanned group {group_path}: {len(projects)} project(s)")

    promoted = 0
    failures = 0
    for proj in projects:
        if not is_scannable_catalogue_project(proj):
            continue
        path = proj.get("path", "")
        pid = proj.get("id")
        if not pid:
            continue
        try:
            releases = get_all(token, f"projects/{pid}/releases", per_page=20, max_pages=3)
            by_base: dict[str, dict] = {}
            for rel in releases:
                parsed = parse_tag(rel.get("tag_name", ""))
                if not parsed:
                    continue
                base, channel, num = parsed
                links = [
                    l for l in ((rel.get("assets") or {}).get("links") or []) if l.get("name") and l.get("url")
                ]
                entry = by_base.setdefault(base, {"stable": False, "alpha": [], "beta": [], "rc": []})
                if channel is None:
                    entry["stable"] = True
                else:
                    entry[channel].append((num, rel.get("tag_name", ""), links, rel.get("description") or ""))
            if not by_base:
                continue

            def try_promote(src_tag: str, dst_tag: str, links: list[dict], kind: str, src_desc: str = "") -> bool:
                if kind in ("alpha->beta", "beta->rc") and "helix-approved" not in src_desc.lower():
                    print(
                        f"SKIP {path} {src_tag}: awaiting maintainer approval "
                        f"(add `helix-approved` to {src_tag} release description)"
                    )
                    return False
                rc_tag_info = api(token, "GET", f"projects/{pid}/repository/tags/{q(src_tag)}")
                commit_sha = (rc_tag_info.get("commit") or {}).get("id")
                if not commit_sha:
                    print(f"SKIP {path} {src_tag}: missing commit SHA")
                    return False
                if release_exists(token, pid, dst_tag):
                    print(f"SKIP {path} {dst_tag}: target release already exists")
                    return False
                if dry_run:
                    print(f"DRY_RUN promote {path}: {src_tag} -> {dst_tag} ({commit_sha[:7]}, {len(links)} assets) [{kind}]")
                    return True
                asset_links = republish_assets(token, group_path, path, dst_tag, links)
                if not tag_exists(token, pid, dst_tag):
                    api(token, "POST", f"projects/{pid}/repository/tags", {"tag_name": dst_tag, "ref": commit_sha})
                try:
                    api(
                        token,
                        "POST",
                        f"projects/{pid}/releases",
                        {
                            "name": f"{path} {dst_tag}",
                            "tag_name": dst_tag,
                            "description": (
                                f"Promoted from verified pre-release `{src_tag}` ({commit_sha[:7]}); "
                                f"assets re-published under `{dst_tag}`. Channel chain: "
                                "alpha -> beta -> rc -> release."
                            ),
                            "assets": {"links": asset_links},
                        },
                    )
                except ApiError as exc:
                    if exc.code == 409:
                        print(f"SKIP {path} {dst_tag}: target release already exists (race)")
                        return False
                    raise
                print(f"PROMOTED {path}: {src_tag} -> {dst_tag} ({len(asset_links)} assets) [{kind}]")
                return True

            hopped = False
            for base in sorted(by_base.keys(), key=base_key, reverse=True):
                if hopped:
                    break
                entry = by_base[base]
                if entry["stable"]:
                    continue
                complete_rcs = sorted(
                    c
                    for c in entry["rc"]
                    if has_complete_assets(c[2], manifest_platforms_remote(token, pid, c[1]))
                )
                if complete_rcs:
                    _num, src_tag, links, desc = complete_rcs[-1]
                    hopped = try_promote(src_tag, base, links, "rc->release", desc)
                    continue
                if entry["beta"] and not entry["rc"]:
                    _num, src_tag, links, desc = sorted(entry["beta"])[-1]
                    if has_complete_assets(links, manifest_platforms_remote(token, pid, src_tag)):
                        hopped = try_promote(src_tag, f"{base}-rc.1", links, "beta->rc", desc)
                    continue
                if entry["alpha"] and not entry["beta"]:
                    _num, src_tag, links, desc = sorted(entry["alpha"])[-1]
                    if has_complete_assets(links, manifest_platforms_remote(token, pid, src_tag)):
                        hopped = try_promote(src_tag, f"{base}-beta.1", links, "alpha->beta", desc)
                    continue
            if hopped:
                promoted += 1
        except ApiError as exc:
            failures += 1
            print(f"WARN {path}: {exc}")
        except Exception as exc:
            failures += 1
            print(f"WARN {path}: unexpected error: {exc}")

    print(f"Done. promoted={promoted} failures={failures} dry_run={dry_run}")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
