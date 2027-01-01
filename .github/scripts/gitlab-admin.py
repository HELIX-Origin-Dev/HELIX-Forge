#!/usr/bin/env python3
"""
Unified GitLab administration runner driven by .github/workflows/config.json.

Tasks:
  avatars         Apply project & group avatars from config.json + .github/assets/images/
  protect         Enforce main branch, v* tag, and generic package protection rules
  publicize       Sync group/project visibility (respecting visibility: "private")
  prune-scaffolds Delete empty scaffold repos declared in args (if zero tags/releases)
  all             Run publicize -> protect -> avatars (never runs destructive prune)
"""
import argparse
import json
import os
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request

API_BASE = "https://gitlab.com/api/v4"


def api(token, method, path, payload=None):
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(
        f"{API_BASE}/{path}",
        data=data,
        method=method,
        headers={"PRIVATE-TOKEN": token, "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            raw = resp.read().decode()
            return resp.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read().decode("utf-8", "replace")[:300]


def get_all(token, path):
    items, page = [], 1
    while True:
        sep = "&" if "?" in path else "?"
        st, batch = api(token, "GET", f"{path}{sep}per_page=100&page={page}")
        if st >= 300 or not isinstance(batch, list):
            raise RuntimeError(f"GET {path} failed ({st}): {batch}")
        items.extend(batch)
        if len(batch) < 100:
            return items
        page += 1


def upload_avatar(token, pid, icon_file, kind="projects"):
    res = subprocess.run(
        [
            "curl",
            "--fail-with-body",
            "--silent",
            "--show-error",
            "--request",
            "PUT",
            "--header",
            f"PRIVATE-TOKEN: {token}",
            "--form",
            f"avatar=@{icon_file}",
            "--url",
            f"{API_BASE}/{kind}/{pid}",
        ],
        capture_output=True,
        text=True,
        timeout=120,
    )
    return (200 if res.returncode == 0 else 400), (res.stdout or res.stderr)[:300]


def run_avatars(token, cfg, icon_dir, dry_run):
    group_icons = {e["slug"]: e["avatar"] for e in cfg.get("groups", []) if "avatar" in e}
    project_icons = {e["slug"]: e["avatar"] for e in cfg.get("projects", []) if "avatar" in e}
    named = {
        "org": os.path.join(icon_dir, "org.png"),
        "taurifier": os.path.join(icon_dir, "taurifier.png"),
        "gitlab": os.path.join(icon_dir, "gitlab.png"),
        "cloudflare": os.path.join(icon_dir, "cloudflare.png"),
    }

    def resolve_icon(spec):
        if isinstance(spec, str):
            p = named.get(spec)
            if not p:
                raise RuntimeError(f"unknown icon kind {spec!r}")
            return p
        if isinstance(spec, dict) and "icon" in spec:
            return os.path.join(icon_dir, spec["icon"])
        raise RuntimeError(f"bad avatar spec {spec!r}")

    done = failed = 0
    for path, spec in sorted(project_icons.items()):
        st, proj = api(token, "GET", f"projects/{urllib.parse.quote(path, safe='')}")
        if st >= 300 or not isinstance(proj, dict) or not proj.get("id"):
            print(f"PROJECT LOOKUP FAILED {st} {path}: {proj}")
            failed += 1
            continue
        icon_file = resolve_icon(spec)
        if not os.path.isfile(icon_file):
            print(f"FAILED {path}: icon file missing: {icon_file}")
            failed += 1
            continue
        if dry_run:
            print(f"[dry-run] Would set avatar on {path} -> {os.path.basename(icon_file)}")
            done += 1
            continue
        st, resp = upload_avatar(token, proj["id"], icon_file, "projects")
        if st < 300:
            print(f"PROJECT AVATAR SET {path}")
            done += 1
        else:
            print(f"FAILED {st} {path}: {resp}")
            failed += 1

    for gpath, spec in sorted(group_icons.items(), key=lambda kv: (kv[0].count("/") == 0, kv[0])):
        st, grp = api(token, "GET", f"groups/{urllib.parse.quote(gpath, safe='')}")
        if st >= 300 or not isinstance(grp, dict) or not grp.get("id"):
            print(f"GROUP LOOKUP FAILED {st} {gpath}: {grp}")
            failed += 1
            continue
        icon_file = resolve_icon(spec)
        if not os.path.isfile(icon_file):
            print(f"FAILED {gpath}: icon file missing: {icon_file}")
            failed += 1
            continue
        if dry_run:
            print(f"[dry-run] Would set group avatar on {gpath} -> {os.path.basename(icon_file)}")
            done += 1
            continue
        st, resp = upload_avatar(token, grp["id"], icon_file, "groups")
        if st < 300:
            print(f"GROUP AVATAR SET {gpath}")
            done += 1
        else:
            print(f"GROUP FAILED {st} {gpath}: {resp}")
            failed += 1
    print(f"AVATARS DONE set={done} failed={failed}")
    return failed


def run_protect(token, root_group, dry_run):
    gid = urllib.parse.quote(root_group, safe="")
    projects = get_all(token, f"groups/{gid}/projects?include_subgroups=true&simple=true")
    done = skipped = failed = 0
    levels = lambda entries: sorted(e.get("access_level") for e in entries or [])

    for p in projects:
        path = p.get("path_with_namespace", "")
        if "deletion_scheduled" in path:
            print(f"SKIP (deletion scheduled) {path}")
            skipped += 1
            continue
        pid = p["id"]
        errors = []
        try:
            branches = get_all(token, f"projects/{pid}/protected_branches")
            main = [b for b in branches if b.get("name") == "main"]
            compliant = (
                bool(main)
                and not main[0].get("allow_force_push")
                and levels(main[0].get("push_access_levels")) == [40]
                and levels(main[0].get("merge_access_levels")) == [40]
            )
            if compliant:
                print(f"BRANCH OK {path}")
            elif dry_run:
                print(f"[dry-run] Would protect main branch on {path}")
            else:
                if main:
                    st, resp = api(token, "DELETE", f"projects/{pid}/protected_branches/main")
                    if st >= 300:
                        raise RuntimeError(f"branch DELETE {st} {resp}")
                st, resp = api(
                    token,
                    "POST",
                    f"projects/{pid}/protected_branches",
                    {
                        "name": "main",
                        "push_access_level": 40,
                        "merge_access_level": 40,
                        "unprotect_access_level": 40,
                        "allow_force_push": False,
                    },
                )
                if st >= 300:
                    raise RuntimeError(f"branch POST {st} {resp}")
                print(f"BRANCH PROTECTED {path}")
        except Exception as exc:
            errors.append(f"branch: {exc}")

        try:
            tags = get_all(token, f"projects/{pid}/protected_tags")
            if any(t.get("name") == "v*" for t in tags):
                print(f"TAGS OK {path}")
            elif dry_run:
                print(f"[dry-run] Would protect v* tags on {path}")
            else:
                st, resp = api(
                    token,
                    "POST",
                    f"projects/{pid}/protected_tags",
                    {"name": "v*", "create_access_level": 40},
                )
                if st >= 300:
                    raise RuntimeError(f"tag POST {st} {resp}")
                print(f"TAGS PROTECTED {path}")
        except Exception as exc:
            errors.append(f"tags: {exc}")

        try:
            rules = get_all(token, f"projects/{pid}/packages/protection/rules")
            if any(r.get("package_name_pattern") == "*" and r.get("package_type") == "generic" for r in rules):
                print(f"PACKAGES OK {path}")
            elif dry_run:
                print(f"[dry-run] Would protect generic packages on {path}")
            else:
                st, resp = api(
                    token,
                    "POST",
                    f"projects/{pid}/packages/protection/rules",
                    {
                        "package_name_pattern": "*",
                        "package_type": "generic",
                        "minimum_access_level_for_push": "maintainer",
                    },
                )
                if st >= 300:
                    raise RuntimeError(f"package POST {st} {resp}")
                print(f"PACKAGES PROTECTED {path}")
        except Exception as exc:
            errors.append(f"packages: {exc}")

        if errors:
            print(f"FAILED {path}: {'; '.join(errors)}")
            failed += 1
        else:
            done += 1
    print(f"PROTECT DONE ok={done} skipped={skipped} failed={failed}")
    return failed


def run_publicize(token, cfg, root_group, dry_run):
    gid = urllib.parse.quote(root_group, safe="")
    keep_private = {
        str(entry.get("slug", "")).strip().lower()
        for entry in cfg.get("projects", [])
        if str(entry.get("visibility", "")).strip().lower() == "private"
    }
    flipped = skipped = failed = 0

    all_groups = []
    frontier = get_all(token, f"groups/{gid}/subgroups?simple=true")
    while frontier:
        nxt = []
        for g in frontier:
            all_groups.append(g)
            nxt.extend(get_all(token, f"groups/{g['id']}/subgroups?simple=true"))
        frontier = nxt

    for g in sorted(all_groups, key=lambda item: item.get("full_path", "").count("/")):
        full = g.get("full_path", "")
        if "deletion_scheduled" in full or g.get("visibility") == "public":
            continue
        if dry_run:
            print(f"[dry-run] Would set group public: {full}")
            continue
        st, resp = api(token, "PUT", f"groups/{g['id']}", {"visibility": "public"})
        if st < 300:
            print(f"GROUP PUBLIC {full}")
        else:
            print(f"GROUP FAILED {st} {full}: {resp}")
            failed += 1

    projects = get_all(token, f"groups/{gid}/projects?include_subgroups=true&simple=true")
    for p in projects:
        path = p.get("path_with_namespace", "")
        if "deletion_scheduled" in path:
            skipped += 1
            continue
        target_vis = "private" if path.lower() in keep_private else "public"
        if p.get("visibility") == target_vis:
            skipped += 1
            continue
        if dry_run:
            print(f"[dry-run] Would set {path} -> {target_vis}")
            flipped += 1
            continue
        st, resp = api(token, "PUT", f"projects/{p['id']}", {"visibility": target_vis})
        if st < 300:
            print(f"{target_vis.upper()} {path}")
            flipped += 1
        else:
            print(f"FAILED {st} {path}: {resp}")
            failed += 1
    print(f"PUBLICIZE DONE flipped={flipped} skipped={skipped} failed={failed}")
    return failed


def run_prune_scaffolds(token, catalogue_group, slugs, dry_run):
    deleted = refused = failed = 0
    for slug in slugs:
        path = f"{catalogue_group}/{slug}"
        enc = urllib.parse.quote(path, safe="")
        st, proj = api(token, "GET", f"projects/{enc}")
        if st == 404:
            print(f"ABSENT {path}")
            continue
        if st >= 300 or not isinstance(proj, dict) or not proj.get("id"):
            print(f"LOOKUP FAILED {st} {path}: {proj}")
            failed += 1
            continue
        pid = proj["id"]
        _, tags = api(token, "GET", f"projects/{pid}/repository/tags?per_page=1")
        _, rels = api(token, "GET", f"projects/{pid}/releases?per_page=1")
        has_tags = isinstance(tags, list) and len(tags) > 0
        has_rels = isinstance(rels, list) and len(rels) > 0
        if has_tags or has_rels:
            print(f"REFUSED (tags={has_tags} releases={has_rels}) {path}")
            refused += 1
            continue
        if dry_run:
            print(f"[dry-run] Would delete empty scaffold {path}")
            deleted += 1
            continue
        st, resp = api(token, "DELETE", f"projects/{pid}")
        if st < 300:
            print(f"DELETED {path}")
            deleted += 1
        else:
            print(f"FAILED {st} {path}: {resp}")
            failed += 1
    print(f"PRUNE DONE deleted={deleted} refused={refused} failed={failed}")
    return failed


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("task", choices=["all", "avatars", "protect", "publicize", "prune-scaffolds"])
    parser.add_argument("--config", default=".github/workflows/config.json")
    parser.add_argument("--icons", default=".github/assets/images")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--scaffolds", default="facebook,messenger,reddit,soundcloud,spotify,twitch")
    args = parser.parse_args()

    token = os.environ.get("GL_PAT_TOKEN", "").strip()
    if not token:
        raise SystemExit("GL_PAT_TOKEN is missing")
    cfg = json.loads(open(args.config, encoding="utf-8").read())
    defaults = cfg.get("defaults", {})
    root_group = defaults.get("gitlabRootGroup", "HELIX-Origin")
    catalogue_group = defaults.get("catalogueGroupPath", "HELIX-Origin/Taurifier/Catalogue")
    dry_run = args.dry_run or os.environ.get("DRY_RUN", "").lower() == "true"

    failures = 0
    if args.task in ("all", "publicize"):
        failures += run_publicize(token, cfg, root_group, dry_run)
    if args.task in ("all", "protect"):
        failures += run_protect(token, root_group, dry_run)
    if args.task in ("all", "avatars"):
        failures += run_avatars(token, cfg, args.icons, dry_run)
    if args.task == "prune-scaffolds":
        slugs = [s.strip() for s in args.scaffolds.split(",") if s.strip()]
        failures += run_prune_scaffolds(token, catalogue_group, slugs, dry_run)
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
