#!/usr/bin/env python3
"""Catalogue app release planner & publisher (called by gitlab-releases.yml)."""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (  # noqa: E402
    ApiError,
    api,
    create_or_update_release,
    download_asset,
    fetch_changelog_section,
    get_all,
    load_config,
    manifest_platforms_local,
    missing_slots,
    q,
    render_release_notes,
    require_token,
    resolve_target,
    slot_present,
    upload_generic_package,
    upsert_asset_table,
    write_github_output,
    write_sha256sums,
)


def cmd_plan(args: argparse.Namespace) -> int:
    cfg = load_config(args.config)
    defaults = cfg.get("defaults", {})
    info = resolve_target(cfg, args.target, args.kind)
    deps = defaults.get("dependencies", {})

    outputs = {
        "kind": info["kind"],
        "project_path": info["project_path"],
        "group_path": info["group_path"],
        "slug": info["slug"],
        "taurifier_ref": str(defaults.get("taurifierRef", "")),
        "catalogue_group_path": str(defaults.get("catalogueGroupPath", "HELIX-Origin/Taurifier/Catalogue")),
        "rustflags": str(defaults.get("rustflags", "-D warnings")),
        "tauri_cli_version": str(deps.get("tauriCli", "^2")),
    }

    if info["kind"] == "app" and args.mode == "release":
        token = os.environ.get("GL_PAT_TOKEN", "").strip()
        platforms = manifest_platforms_local(args.app_dir)
        need = {
            "linux_x64": True,
            "linux_arm64": True,
            "windows_x64": True,
            "windows_arm64": True,
            "android": True,
        }
        if token and args.tag:
            try:
                rel = api(token, "GET", f"projects/{q(info['project_path'])}/releases/{q(args.tag)}")
                names = [str(l.get("name", "")).lower() for l in ((rel.get("assets") or {}).get("links") or [])]
                need["linux_x64"] = not slot_present("linux-x64", names)
                need["linux_arm64"] = not slot_present("linux-arm64", names)
                need["windows_x64"] = not slot_present("windows-x64", names)
                need["windows_arm64"] = not slot_present("windows-arm64", names)
                need["android"] = not slot_present("android-apk", names)
            except Exception as exc:
                print(f"asset lookup skipped ({exc}); building all legs")
        outputs["platforms"] = json.dumps(platforms)
        for key, val in need.items():
            outputs[key] = str(val).lower()
        print(
            f"targetPlatforms for {info['slug']}: {platforms}; "
            f"missing legs: {[k for k, v in need.items() if v]}"
        )
    else:
        outputs["platforms"] = "[]"
        for key in ("linux_x64", "linux_arm64", "windows_x64", "windows_arm64", "android"):
            outputs[key] = "false"
        print(f"Resolved {args.mode}: {info}")

    write_github_output(outputs)
    return 0


def cmd_publish(args: argparse.Namespace) -> int:
    token = require_token()
    cfg = load_config(args.config)
    info = resolve_target(cfg, args.target, args.kind)
    slug = info["slug"]
    group_path = info["group_path"]
    enc_project = q(info["project_path"])
    tag = args.tag.strip()
    dry_run = args.dry_run or os.environ.get("DRY_RUN", "").lower() == "true"

    platforms = [str(v).lower() for v in json.loads(args.platforms or "[]")]
    outcomes = {
        "linux": os.environ.get("BUILD_LINUX_OUTCOME", ""),
        "windows": os.environ.get("BUILD_WINDOWS_OUTCOME", ""),
        "android": os.environ.get("BUILD_ANDROID_OUTCOME", ""),
    }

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

    project = api(token, "GET", f"projects/{enc_project}")
    pid = project.get("id")

    missing = missing_slots(platforms, list(files))
    carried: list[str] = []
    if missing and pid:
        prev_links: list[dict] = []
        try:
            for rel in get_all(token, f"projects/{pid}/releases", per_page=20, max_pages=2):
                if rel.get("tag_name") == tag:
                    continue
                prev_links = [
                    l for l in (((rel.get("assets") or {}).get("links")) or []) if l.get("name") and l.get("url")
                ]
                if prev_links:
                    print(f"Previous release for carry-forward: {rel.get('tag_name')} ({len(prev_links)} links)")
                    break
        except ApiError as exc:
            print(f"WARN carry-forward scan failed: {exc}")
        if prev_links:
            with tempfile.TemporaryDirectory() as tmp:
                for slot in list(missing):
                    cand = next((l for l in prev_links if slot_present(slot, [str(l["name"])])), None)
                    if not cand:
                        continue
                    safe = str(cand["name"]).replace(" ", "-")
                    if safe in files:
                        continue
                    local = os.path.join(tmp, safe)
                    try:
                        download_asset(token, cand["url"], local)
                    except Exception as exc:
                        print(f"WARN carry-forward download failed for {cand['name']}: {exc}")
                        continue
                    os.makedirs("carried-assets", exist_ok=True)
                    staged_path = os.path.join("carried-assets", safe)
                    shutil.copyfile(local, staged_path)
                    files[safe] = staged_path
                    carried.append(safe)
                    print(f"CARRY-FORWARD {slot}: {safe}")
            missing = missing_slots(platforms, list(files))

    os.makedirs("release-assets", exist_ok=True)
    staged: dict[str, str] = {}
    for name, src in sorted(files.items()):
        dst = os.path.join("release-assets", name)
        shutil.copyfile(src, dst)
        staged[name] = dst
    sums_path = write_sha256sums("release-assets", staged)
    all_names = sorted(staged) + ["SHA256SUMS.txt"]
    missing_after = missing_slots(platforms, all_names)
    genuine = any(outcomes[k] == "failure" for k in ("linux", "windows", "android"))
    capacity = any(v == "cancelled" for v in outcomes.values())
    has_mac = any(
        n.endswith((".dmg", ".app", ".ipa", ".pkg"))
        or "darwin" in n.lower()
        or "macos" in n.lower()
        or "-ios" in n.lower()
        for n in staged
    )
    print(
        f"TEST complete={not missing_after} missing={missing_after} "
        f"genuine_failure={genuine} capacity_cancelled={capacity} "
        f"carried_forward={carried} mac_ios_present={has_mac}"
    )
    print(f"Leg outcomes: {outcomes}")

    section, rel_date, prev_ver = fetch_changelog_section(token, enc_project, tag)
    if dry_run:
        rendered = render_release_notes(group_path, slug, tag, section, rel_date, prev_ver) if section else ""
        print(f"DRY_RUN publish plan for {slug} {tag}: {len(all_names)} files, missing={missing_after}")
        print(f"DRY_RUN notes: section={'found' if section else 'fallback'} rendered_chars={len(rendered)}")
        return 0

    links: list[dict] = []
    for name in all_names:
        local = staged[name] if name in staged else str(sums_path)
        pkg_url = upload_generic_package(token, enc_project, slug, tag, local, name)
        links.append({"name": name, "url": pkg_url, "link_type": "package"})
        print(f"  uploaded {name}")

    mac_note = (
        "Includes macOS/iOS artifacts when runners were available."
        if has_mac
        else "No macOS/iOS artifacts in this set (manual builds; automated legs are best-effort)."
    )
    if section:
        description = render_release_notes(group_path, slug, tag, section, rel_date, prev_ver)
        if carried:
            description += f"\n\nCarried forward from the previous release: {', '.join(carried)}."
        print(f"Notes: rendered from CHANGELOG section ({len(description)} chars)")
    else:
        description = (
            f"Built by HELIX-Forge GitHub Actions ({tag}). "
            f"Includes Linux (x64/arm64), Windows (x64/arm64), and Android APK by default; {mac_note}"
        )

    description = upsert_asset_table(links, description)
    msg = create_or_update_release(
        token,
        pid,
        tag,
        {
            "name": f"{slug} {tag}",
            "tag_name": tag,
            "description": description,
            "assets": {"links": links},
        },
    )
    print(msg)

    if missing_after:
        if genuine:
            print(
                f"::error::Incomplete required asset set published for {tag}: "
                f"missing {missing_after} after genuine leg failure(s); promotion gate will skip this set"
            )
            return 1
        print(
            f"::warning::Incomplete required asset set for {tag}: "
            f"missing {missing_after} (capacity-cancelled legs; auto-retry re-dispatches)"
        )
    return 0


def main() -> int:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_plan = sub.add_parser("plan")
    p_plan.add_argument("--config", default=".github/workflows/config.json")
    p_plan.add_argument("--mode", default="release")
    p_plan.add_argument("--target", default="")
    p_plan.add_argument("--kind", default="auto")
    p_plan.add_argument("--tag", default="")
    p_plan.add_argument("--app-dir", default="app")
    p_plan.set_defaults(func=cmd_plan)

    p_pub = sub.add_parser("publish")
    p_pub.add_argument("--config", default=".github/workflows/config.json")
    p_pub.add_argument("--target", required=True)
    p_pub.add_argument("--kind", default="app")
    p_pub.add_argument("--tag", required=True)
    p_pub.add_argument("--platforms", default="[]")
    p_pub.add_argument("--collected", default="collected")
    p_pub.add_argument("--dry-run", action="store_true")
    p_pub.set_defaults(func=cmd_publish)

    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
