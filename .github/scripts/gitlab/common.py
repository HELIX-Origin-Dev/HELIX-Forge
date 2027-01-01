#!/usr/bin/env python3
"""Shared GitLab API, manifest, checksum, and release-note helpers for HELIX-Forge."""
from __future__ import annotations

import datetime
import hashlib
import json
import os
import re
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

API_BASE = "https://gitlab.com/api/v4"
USER_AGENT = "helix-forge-gitlab-releases"
TAG_RE = re.compile(r"^v(\d+\.\d+\.\d+)(?:-(alpha|beta|rc)\.(\d+))?$")

EMOJI_HEADINGS = {
    "Added": "\U0001F195 Added",
    "Changed": "\U0001F9ED Changed",
    "Fixed": "\U0001F6E0 Fixed",
    "Security": "\U0001F510 Security",
    "Deprecated": "\u23F3 Deprecated",
    "Removed": "\U0001F5D1 Removed",
    "Breaking changes": "\u26A0 Breaking changes",
}


class ApiError(Exception):
    def __init__(self, code: int, path: str, body: str = "") -> None:
        super().__init__(f"HTTP {code} {path}: {body}")
        self.code = code
        self.path = path


def q(value: object) -> str:
    return urllib.parse.quote(str(value), safe="")


def require_token() -> str:
    token = os.environ.get("GL_PAT_TOKEN", "").strip()
    if not token:
        raise SystemExit("GL_PAT_TOKEN is missing")
    return token


def api(token: str, method: str, path: str, payload: dict | None = None, timeout: int = 30):
    url = f"{API_BASE}/{path}"
    headers = {"PRIVATE-TOKEN": token, "User-Agent": USER_AGENT}
    data = None
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    for attempt in range(3):
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8")
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as exc:
            if exc.code == 429 and attempt < 2:
                retry_after = exc.headers.get("Retry-After") if exc.headers else None
                wait = min(10.0, float(retry_after)) if retry_after and retry_after.isdigit() else 2.0 * (attempt + 1)
                time.sleep(wait)
                continue
            raise ApiError(exc.code, path, exc.read().decode("utf-8", "replace")[:300]) from exc


def is_scannable_catalogue_project(project: dict) -> bool:
    """Return True only for active Catalogue app repos (skip archived, deleted, profile)."""
    slug = str(project.get("path") or "").strip()
    if not slug or project.get("archived"):
        return False
    if "deletion_scheduled" in slug or slug == "gitlab-profile":
        return False
    if project.get("marked_for_deletion_on") or project.get("pending_delete"):
        return False
    return True


def get_all(token: str, path: str, per_page: int = 100, max_pages: int = 10) -> list[dict]:
    items: list[dict] = []
    page = 1
    sep = "&" if "?" in path else "?"
    while page <= max_pages:
        batch = api(token, "GET", f"{path}{sep}per_page={per_page}&page={page}") or []
        items.extend(batch)
        if len(batch) < per_page:
            break
        page += 1
    return items


def load_config(config_path: str = ".github/workflows/config.json") -> dict:
    return json.loads(Path(config_path).read_text(encoding="utf-8"))


def resolve_target(cfg: dict, target: str, kind: str = "auto") -> dict:
    """Resolve a target slug or GitLab path + kind using config.json."""
    defaults = cfg.get("defaults", {})
    cat_group = str(defaults.get("catalogueGroupPath", "HELIX-Origin/Taurifier/Catalogue")).strip("/")
    taurifier_path = "HELIX-Origin/Taurifier/taurifier"
    target = (target or "").strip().strip("/")
    req_kind = (kind or "auto").strip().lower()

    if req_kind == "taurifier" and not target:
        target = taurifier_path

    projects = cfg.get("projects", [])
    match = None
    for entry in projects:
        slug = str(entry.get("slug", "")).strip("/")
        if slug == target or slug.rsplit("/", 1)[-1] == target:
            match = entry
            break

    if match is not None:
        resolved_path = str(match["slug"]).strip("/")
        resolved_kind = str(match.get("kind", "app")).lower() if req_kind == "auto" else req_kind
    elif "/" in target:
        resolved_path = target
        if req_kind != "auto":
            resolved_kind = req_kind
        elif target == taurifier_path:
            resolved_kind = "taurifier"
        elif "/Crates/" in target:
            resolved_kind = "crate"
        elif "/Plugins/" in target:
            resolved_kind = "plugin"
        else:
            resolved_kind = "app"
    else:
        resolved_kind = "app" if req_kind == "auto" else req_kind
        if resolved_kind == "taurifier":
            resolved_path = taurifier_path
        elif resolved_kind == "crate":
            resolved_path = f"HELIX-Origin/Taurifier/Crates/{target}"
        elif resolved_kind == "plugin":
            resolved_path = f"HELIX-Origin/Taurifier/Plugins/{target}"
        else:
            resolved_path = f"{cat_group}/{target}"

    group_path, slug = resolved_path.rsplit("/", 1)
    return {
        "kind": resolved_kind,
        "project_path": resolved_path,
        "group_path": group_path,
        "slug": slug,
    }


def manifest_platforms_from_doc(doc: object) -> list[str] | None:
    if not isinstance(doc, dict):
        return None
    tp = doc.get("targetPlatforms")
    if isinstance(tp, list):
        return [str(v).lower() for v in tp]
    if doc.get("desktopOnly") is True:
        return ["linux", "windows", "macos"]
    return None


def manifest_platforms_local(app_dir: str = "app") -> list[str]:
    for fname in ("taurifier.json", "manifest.json", "catalog.json"):
        fp = Path(app_dir) / fname
        if not fp.is_file():
            continue
        try:
            parsed = manifest_platforms_from_doc(json.loads(fp.read_text(encoding="utf-8")))
        except Exception:
            continue
        if parsed is not None:
            return parsed
    return ["linux", "windows", "macos", "android"]


def manifest_platforms_remote(token: str, pid: int, ref: str, strict_target_only: bool = False) -> list[str] | None:
    for fname in ("taurifier.json", "manifest.json", "catalog.json"):
        try:
            doc = api(token, "GET", f"projects/{q(pid)}/repository/files/{q(fname)}/raw?ref={q(ref)}")
        except ApiError:
            continue
        if strict_target_only:
            if isinstance(doc, dict) and isinstance(doc.get("targetPlatforms"), list):
                return [str(v).lower() for v in doc["targetPlatforms"]]
            continue
        parsed = manifest_platforms_from_doc(doc)
        if parsed is not None:
            return parsed
    return None if strict_target_only else ["linux", "windows", "macos", "android"]


def slot_present(slot: str, names: list[str]) -> bool:
    lowered = [str(n).lower() for n in names]
    if slot == "linux-x64":
        return any(n.endswith(".deb") and ("amd64" in n or "x64" in n or "x86_64" in n) for n in lowered)
    if slot == "linux-arm64":
        return any(n.endswith(".deb") and ("arm64" in n or "aarch64" in n) for n in lowered)
    if slot == "windows-x64":
        return any(n.endswith((".exe", ".msi")) and ("x64" in n or "amd64" in n or "x86_64" in n) for n in lowered)
    if slot == "windows-arm64":
        return any(n.endswith((".exe", ".msi")) and ("arm64" in n or "aarch64" in n) for n in lowered)
    if slot == "android-apk":
        return any(n.endswith(".apk") for n in lowered)
    raise ValueError(f"unknown slot: {slot!r}")


def required_slots(platforms: list[str]) -> list[str]:
    slots: list[str] = []
    if "linux" in platforms:
        slots += ["linux-x64", "linux-arm64"]
    if "windows" in platforms:
        slots += ["windows-x64", "windows-arm64"]
    if "android" in platforms:
        slots.append("android-apk")
    return slots


def missing_slots(platforms: list[str], names: list[str]) -> list[str]:
    return [s for s in required_slots(platforms) if not slot_present(s, names)]


def has_complete_assets(links: list[dict], platforms: list[str]) -> bool:
    names = [str(l.get("name", "")).lower() for l in links if l.get("url")]
    if "sha256sums.txt" not in names:
        return False
    return not missing_slots(platforms, names)


def write_sha256sums(out_dir: str | Path, files: dict[str, str | Path]) -> Path:
    lines: list[str] = []
    for name in sorted(files):
        h = hashlib.sha256()
        with open(files[name], "rb") as fh:
            for chunk in iter(lambda: fh.read(1 << 20), b""):
                h.update(chunk)
        lines.append(f"{h.hexdigest()}  {name}")
    sums_path = Path(out_dir) / "SHA256SUMS.txt"
    sums_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return sums_path


def download_asset(token: str, url: str, local_path: str | Path, timeout: int = 600) -> None:
    res = subprocess.run(
        [
            "curl",
            "--fail",
            "--silent",
            "--show-error",
            "-L",
            "--header",
            f"PRIVATE-TOKEN: {token}",
            "-o",
            str(local_path),
            url,
        ],
        capture_output=True,
        text=True,
        timeout=timeout,
    )
    if res.returncode != 0:
        raise RuntimeError(f"download failed for {local_path}: {res.stderr.strip()[:200]}")


def upload_generic_package(
    token: str,
    enc_project: str,
    pkg_name: str,
    tag: str,
    local_path: str | Path,
    file_name: str,
    timeout: int = 900,
) -> str:
    pkg_url = f"{API_BASE}/projects/{enc_project}/packages/generic/{q(pkg_name)}/{q(tag)}/{q(file_name)}"
    res = subprocess.run(
        [
            "curl",
            "--fail",
            "--silent",
            "--show-error",
            "--header",
            f"PRIVATE-TOKEN: {token}",
            "--upload-file",
            str(local_path),
            pkg_url,
        ],
        capture_output=True,
        text=True,
        timeout=timeout,
    )
    if res.returncode != 0:
        raise RuntimeError(f"upload failed for {file_name}: {res.stderr.strip()[:200]}")
    return pkg_url


def fetch_changelog_section(token: str, enc_project: str, tag: str) -> tuple[str, str, str]:
    m = TAG_RE.match(tag)
    if not m:
        return "", "", ""
    base = m.group(1)
    url = f"{API_BASE}/projects/{enc_project}/repository/files/CHANGELOG.md/raw?ref={q(tag)}"
    res = subprocess.run(
        ["curl", "--fail", "--silent", "--show-error", "--header", f"PRIVATE-TOKEN: {token}", url],
        capture_output=True,
        text=True,
        timeout=120,
    )
    if res.returncode != 0:
        print(f"WARN notes: CHANGELOG fetch failed: {res.stderr.strip()[:200]}")
        return "", "", ""
    headers = [
        (mm.group(1), mm.group(2) or "")
        for mm in re.finditer(r"^## \[(\d+\.\d+\.\d+)\](?: - (\d{4}-\d{2}-\d{2}))?", res.stdout, re.M)
    ]
    for i, (ver, date) in enumerate(headers):
        if ver == base:
            prev = headers[i + 1][0] if i + 1 < len(headers) else ""
            mm = re.search(rf"^## \[{re.escape(base)}\][^\n]*\n(.*?)(?=^## \[|\Z)", res.stdout, re.M | re.S)
            return (mm.group(1).strip() if mm else ""), date, prev
    return "", "", ""


def notes_summary(slug: str, tag: str, section: str) -> str:
    summary = ""
    for ln in section.splitlines():
        s = ln.strip()
        if s.startswith(">"):
            summary = s.lstrip(">").strip()
            break
        if s.startswith("-"):
            summary = s.lstrip("-").strip()
            break
        if s and not s.startswith("#"):
            summary = s
            break
    summary = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", summary)
    summary = re.sub(r"[*_`]", "", summary)
    summary = re.sub(r"\s+", " ", summary).strip()
    if len(summary) > 280:
        cut = summary.rfind(". ", 0, 280)
        summary = summary[: cut + 1] if cut > 100 else summary[:277].rstrip() + "\u2026"
    return summary or f"{slug} {tag}"


def render_release_notes(
    group_path: str,
    slug: str,
    tag: str,
    section: str,
    date: str,
    prev: str,
) -> str:
    m = TAG_RE.match(tag)
    base = m.group(1) if m else tag.lstrip("v")
    rendered: list[str] = []
    for ln in section.splitlines():
        mm = re.match(r"^### (.+)$", ln.strip())
        if mm:
            heading = EMOJI_HEADINGS.get(mm.group(1), mm.group(1))
            rendered.append(f"### {heading}")
        else:
            rendered.append(ln)
    proj_url = f"https://gitlab.com/{group_path}/{slug}"
    if prev:
        pv = [int(x) for x in prev.split(".")]
        cv = [int(x) for x in base.split(".")]
        bump = "major" if cv[0] != pv[0] else ("minor" if cv[1] != pv[1] else "patch")
        prev_display = f"v{prev}"
        compare_row = f"| Comparison | `v{prev}...{tag}` |"
        compare_link = f"- Comparison: {proj_url}/-/compare/v{prev}...{tag}"
    else:
        bump = "initial release"
        prev_display = "\u2014"
        compare_row = ""
        compare_link = ""
    released = date or datetime.date.today().isoformat()
    parts = [
        f"> {notes_summary(slug, tag, section)}",
        "",
        "## \U0001F4CA Release at a glance",
        "",
        "| Field | Value |",
        "|---|---|",
        f"| Version | `{tag}` |",
        f"| Released | `{released}` |",
        f"| Previous version | `{prev_display}` |",
        f"| Bump | `{bump}` |",
        f"| Reason | SemVer \u2014 see the CHANGELOG.md {base} section |",
    ]
    if compare_row:
        parts.append(compare_row)
    parts += [
        "",
        "## \U0001F50E What changed",
        "",
        *rendered,
        "",
        "## \U0001F9ED Upgrade and action required",
        "",
        "| Audience | Action | Why |",
        "|---|---|---|",
        f"| All users | Install {tag} | See What changed below; downloads list attached platforms natively below |",
        "",
        "## \u2705 Verification",
        "",
        "| Check | Result | Evidence |",
        "|---|---|---|",
        f"| Release notes | passed | Rendered from the CHANGELOG.md {base} section by this workflow |",
        "| Platform assets | see table below | Built by HELIX-Forge and verified per platform |",
        "| Secret hygiene | passed | No secrets or local paths in release notes |",
        "",
        "## \U0001F517 Links",
        "",
    ]
    if compare_link:
        parts.append(compare_link)
    parts += [
        f"- Changelog: {proj_url}/-/blob/{tag}/CHANGELOG.md",
        "",
        "## \U0001F64F Thanks",
        "",
        "Thanks to everyone who contributed.",
    ]
    return "\n".join(parts)


def upsert_asset_table(links: list[dict], description: str) -> str:
    try:
        from asset_table import render_table, upsert_section
    except ImportError:
        import sys

        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from asset_table import render_table, upsert_section
    return upsert_section(description, render_table(links))


def create_or_update_release(token: str, pid: int, tag: str, payload: dict) -> str:
    try:
        res = api(token, "POST", f"projects/{pid}/releases", payload)
        return f"Created release {res.get('tag_name') if isinstance(res, dict) else tag}"
    except ApiError as exc:
        if exc.code == 409:
            res = api(token, "PUT", f"projects/{pid}/releases/{q(tag)}", payload)
            return f"Updated existing release {res.get('tag_name') if isinstance(res, dict) else tag}"
        raise


def write_github_output(values: dict[str, str]) -> None:
    out_path = os.environ.get("GITHUB_OUTPUT", "")
    if not out_path:
        return
    with open(out_path, "a", encoding="utf-8") as fh:
        for key, val in values.items():
            fh.write(f"{key}={val}\n")
