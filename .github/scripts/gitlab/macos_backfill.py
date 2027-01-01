#!/usr/bin/env python3
"""Daily macOS/iOS backfill discovery and release attachment."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (  # noqa: E402
    api,
    download_asset,
    get_all,
    is_scannable_catalogue_project,
    manifest_platforms_remote,
    q,
    require_token,
    upload_generic_package,
    upsert_asset_table,
    write_github_output,
)


def cmd_discover(args: argparse.Namespace) -> int:
    token = require_token()
    group = args.group_path.strip("/")
    only_slug = args.slug.strip()
    only_tag = args.tag.strip()
    dry_run = args.dry_run or os.environ.get("DRY_RUN", "").lower() == "true"

    projects = get_all(token, f"groups/{q(group)}/projects")
    entries: list[dict] = []
    for project in projects:
        if not is_scannable_catalogue_project(project):
            continue
        slug = project.get("path")
        if only_slug and slug != only_slug:
            continue
        pid = project.get("id")
        releases = get_all(token, f"projects/{pid}/releases", per_page=20, max_pages=2)
        if only_tag:
            eligible = [r for r in releases if r.get("tag_name") == only_tag]
        else:
            eligible = [r for r in releases if re.fullmatch(r"v\d+\.\d+\.\d+(-rc\.\d+)?", r.get("tag_name") or "")]
        if not eligible:
            print(f"SKIP {slug}: no stable or rc release")
            continue
        rel = eligible[0]
        tag = rel.get("tag_name")
        links = [str(l.get("name", "")).lower() for l in ((rel.get("assets") or {}).get("links") or [])]
        want_mac = not any(n.endswith(".dmg") for n in links)
        want_ios = not any(n.endswith(".ipa") for n in links)
        target_platforms = manifest_platforms_remote(token, pid, tag, strict_target_only=True)
        if want_ios and (target_platforms is None or "ios" not in target_platforms):
            print(f"SKIP iOS {slug}: targetPlatforms={target_platforms} (no ios planned)")
            want_ios = False
        if want_mac and target_platforms is not None and "macos" not in target_platforms:
            print(f"SKIP macOS {slug}: targetPlatforms={target_platforms} (no macos planned)")
            want_mac = False
        print(f"{slug} {tag}: mac_missing={want_mac} ios_missing={want_ios}")
        if want_mac:
            for arch, runner, triple in [
                ("x64", "macos-15-intel", "x86_64-apple-darwin"),
                ("arm64", "macos-15", "aarch64-apple-darwin"),
            ]:
                entries.append(
                    {"slug": slug, "tag": tag, "arch": arch, "runner": runner, "triple": triple, "kind": "macos"}
                )
        if want_ios:
            entries.append(
                {
                    "slug": slug,
                    "tag": tag,
                    "arch": "arm64",
                    "runner": "macos-15",
                    "triple": "aarch64-apple-darwin",
                    "kind": "ios",
                }
            )

    matrix_macos = {"include": [e for e in entries if e["kind"] == "macos"]}
    matrix_ios = {"include": [e for e in entries if e["kind"] == "ios"]}
    write_github_output(
        {
            "any": "true" if entries else "false",
            "has_macos": "true" if matrix_macos["include"] else "false",
            "has_ios": "true" if matrix_ios["include"] else "false",
            "matrix_macos": json.dumps(matrix_macos),
            "matrix_ios": json.dumps(matrix_ios),
            "plan": json.dumps(entries),
        }
    )
    print(f"PLAN entries={len(entries)} macos={len(matrix_macos['include'])} ios={len(matrix_ios['include'])} dry_run={dry_run}")
    return 0


def cmd_attach(args: argparse.Namespace) -> int:
    token = require_token()
    group = args.group_path.strip("/")
    plan = json.loads(args.plan or "[]")
    dry_run = args.dry_run or os.environ.get("DRY_RUN", "").lower() == "true"

    targets = sorted({(e["slug"], e["tag"]) for e in plan})
    for slug, tag in targets:
        enc_project = q(f"{group}/{slug}")
        project = api(token, "GET", f"projects/{enc_project}")
        pid = project.get("id")
        rel = api(token, "GET", f"projects/{pid}/releases/{q(tag)}")
        existing = {
            str(link["name"]): str(link["url"])
            for link in ((rel.get("assets") or {}).get("links") or [])
            if link.get("name") and link.get("url")
        }
        new_files: dict[str, str] = {}
        for root, _dirs, fns in os.walk(args.collected):
            if f"macos-{slug}" in root or f"ios-{slug}" in root:
                for fn in fns:
                    new_files[fn.replace(" ", "-")] = os.path.join(root, fn)
        fresh = {n: p for n, p in new_files.items() if n not in existing}
        print(f"{slug} {tag}: new={sorted(fresh)} existing={sorted(existing)}")
        if dry_run or not fresh:
            continue

        for name, local in sorted(fresh.items()):
            pkg_url = upload_generic_package(token, enc_project, slug, tag, local, name)
            api(token, "POST", f"projects/{pid}/releases/{q(tag)}/assets/links", {"name": name, "url": pkg_url})
            existing[name] = pkg_url
            print(f"ATTACHED {slug} {tag}: {name}")

        with tempfile.TemporaryDirectory() as tmp:
            lines: list[str] = []
            for name in sorted(existing):
                if name == "SHA256SUMS.txt":
                    continue
                local = fresh.get(name)
                if local is None:
                    local = os.path.join(tmp, name)
                    download_asset(token, existing[name], local, timeout=900)
                h = hashlib.sha256()
                with open(local, "rb") as fh:
                    for chunk in iter(lambda: fh.read(1 << 20), b""):
                        h.update(chunk)
                lines.append(f"{h.hexdigest()}  {name}")
            sums_path = os.path.join(tmp, "SHA256SUMS.txt")
            Path(sums_path).write_text("\n".join(lines) + "\n", encoding="utf-8")
            pkg_url = upload_generic_package(token, enc_project, slug, tag, sums_path, "SHA256SUMS.txt", timeout=300)
            existing["SHA256SUMS.txt"] = pkg_url
            print(f"CHECKSUMS refreshed for {slug} {tag} ({len(lines)} files)")

        all_links = [{"name": n, "url": u} for n, u in sorted(existing.items())]
        updated_desc = upsert_asset_table(all_links, str(rel.get("description") or ""))
        api(token, "PUT", f"projects/{pid}/releases/{q(tag)}", {"description": updated_desc})
        print(f"NOTES table refreshed for {slug} {tag} ({len(all_links)} assets)")
    print("DONE macOS/iOS backfill")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_disc = sub.add_parser("discover")
    p_disc.add_argument("--group-path", default="HELIX-Origin/Taurifier/Catalogue")
    p_disc.add_argument("--slug", default="")
    p_disc.add_argument("--tag", default="")
    p_disc.add_argument("--dry-run", action="store_true")
    p_disc.set_defaults(func=cmd_discover)

    p_att = sub.add_parser("attach")
    p_att.add_argument("--group-path", default="HELIX-Origin/Taurifier/Catalogue")
    p_att.add_argument("--plan", default="[]")
    p_att.add_argument("--collected", default="collected")
    p_att.add_argument("--dry-run", action="store_true")
    p_att.set_defaults(func=cmd_attach)

    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
