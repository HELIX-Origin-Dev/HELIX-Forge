#!/usr/bin/env python3
"""Mirror catalogue releases from GitLab into this repo's GitHub releases.

Every HELIX Origin app ships from its private GitLab catalogue repo.
This display repo carries the public face of those releases: for each
GitLab release a matching GitHub release is created under a
slug-prefixed tag (`<slug>-<tag>`, e.g. `lewdzone-v0.13.1-rc.1`) with
the release notes copied verbatim. No assets are mirrored — binaries
stay in the App Catalogue (store.helix-origin.club downloads).
Existing mirrors whose notes changed are updated in place.
Idempotent: safe to run hourly and by hand.
"""
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
import pathlib

GL_API = 'https://gitlab.com/api/v4'
GH_API = 'https://api.github.com'
GROUPS = [
    'HELIX-Origin/Taurifier/Catalogue',
    'HELIX-Origin/Taurifier',
    'HELIX-Origin/Taurifier/Crates',
    'HELIX-Origin/Taurifier/Plugins',
]
GH_REPO = os.environ.get('GH_REPO', 'HELIX-Origin-Dev/Release-Hub').strip()
SLUG_FILTER = (sys.argv[1] if len(sys.argv) > 1 else os.environ.get('SLUG', '')).strip().lower()
TAG_FILTER = (sys.argv[2] if len(sys.argv) > 2 else os.environ.get('TAG', '')).strip()


def _request(req):
    for attempt in range(6):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.status, r.read().decode()
        except urllib.error.HTTPError as e:
            body = e.read().decode()
            if e.code in (429, 502, 503) and attempt < 5:
                wait = 15 * (attempt + 1)
                print(f'  HTTP {e.code}; waiting {wait}s (attempt {attempt + 1})', flush=True)
                time.sleep(wait)
                continue
            return e.code, body[:300]
    return 429, ''


def gitlab(method, path, payload=None):
    tok = os.environ.get('GL_PAT_TOKEN', '').strip()
    body = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(f'{GL_API}/{path}', data=body, method=method,
                                 headers={'PRIVATE-TOKEN': tok, 'Content-Type': 'application/json'})
    st, raw = _request(req)
    if st >= 300:
        return st, raw[:200]
    try:
        return st, (json.loads(raw) if raw else {})
    except Exception:
        return st, raw[:200]


def github(method, path, payload=None):
    tok = os.environ.get('GH_TOKEN', '').strip()
    body = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(f'{GH_API}/{path}', data=body, method=method, headers={
        'Authorization': f'Bearer {tok}',
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
    })
    st, raw = _request(req)
    if st >= 300:
        return st, raw[:300]
    try:
        return st, (json.loads(raw) if raw else {})
    except Exception:
        return st, raw[:200]


def github_releases():
    """tag_name -> {'id': int, 'name': str, 'body': str} for every existing mirror."""
    out = {}
    page = 1
    while True:
        st, rels = github('GET', f'repos/{GH_REPO}/releases?per_page=100&page={page}')
        if not isinstance(rels, list) or not rels:
            break
        for r in rels:
            out[r.get('tag_name')] = {
                'id': r.get('id'),
                'name': r.get('name') or '',
                'body': r.get('body') or '',
            }
        if len(rels) < 100:
            break
        page += 1
    return out


def display_name(pid, tag, slug, fallback_name=None):
    st, raw = _request(urllib.request.Request(
        f'{GL_API}/projects/{pid}/repository/files/catalog.json/raw?ref={urllib.parse.quote(tag, safe="")}',
        headers={'PRIVATE-TOKEN': os.environ.get('GL_PAT_TOKEN', '').strip()}))
    if st == 200 and raw:
        try:
            name = json.loads(raw).get('displayName')
            if name:
                return str(name).strip()
        except Exception:
            pass
    if fallback_name and str(fallback_name).strip():
        return str(fallback_name).strip()
    return slug


def main():
    if not os.environ.get('GL_PAT_TOKEN', '').strip():
        raise SystemExit('GL_PAT_TOKEN is missing')
    if not os.environ.get('GH_TOKEN', '').strip():
        raise SystemExit('GH_TOKEN is missing')
    existing = github_releases()
    print(f'Mirrored tags already present: {len(existing)}')

    seen_ids = set()
    projects = []
    for grp in GROUPS:
        gid = urllib.parse.quote(grp, safe='')
        st, batch = gitlab('GET', f'groups/{gid}/projects?per_page=100&simple=true')
        if not isinstance(batch, list):
            print(f'GitLab group list WARN for {grp}: {st} {batch}', flush=True)
            continue
        for proj in batch:
            pid = proj.get('id')
            ns = str(proj.get('path_with_namespace') or '')
            if not pid or pid in seen_ids:
                continue
            if 'deletion_scheduled' in ns or ns.endswith('gitlab-profile'):
                continue
            if proj.get('visibility') != 'public':
                continue
            seen_ids.add(pid)
            projects.append(proj)
    if not projects:
        raise SystemExit('No public GitLab projects found across configured groups')
    created = updated = skipped = failed = 0
    latest_by_slug = {}
    proj_names = {}
    for proj in projects:
        slug = (proj.get('path') or '').lower()
        pid = proj.get('id')
        if not slug or not pid:
            continue
        proj_name = (proj.get('name') or '').strip()
        if proj_name:
            proj_names[slug] = proj_name
        if SLUG_FILTER and slug != SLUG_FILTER:
            continue
        st, rels = gitlab('GET', f'projects/{pid}/releases?per_page=100')
        if not isinstance(rels, list):
            print(f'{slug}: releases list ERR {st}', flush=True)
            failed += 1
            continue
        if rels:
            first_tag = rels[0].get('tag_name') or ''
            if first_tag:
                latest_by_slug[slug] = first_tag
        for rel in rels:
            tag = rel.get('tag_name') or ''
            if not tag or (TAG_FILTER and tag != TAG_FILTER):
                continue
            gh_tag = f'{slug}-{tag}'
            resolved_name = display_name(pid, tag, slug, proj_name)
            name = f'{resolved_name} {tag}'
            body = (rel.get('description') or '').strip()
            if not body:
                body = f'{tag} — see the App Catalogue for assets and details.'
            # Normalize legacy slug-cased crate/plugin headings to display name.
            if resolved_name != slug:
                body = re.sub(
                    rf'^(#\s+\U0001F4E6\s+){re.escape(slug)}(\s+{re.escape(tag)}\b)',
                    rf'\g<1>{resolved_name}\g<2>',
                    body,
                    count=1,
                    flags=re.MULTILINE,
                )
            is_pre = bool(re.search(r'-(alpha|beta|rc)\.', tag))
            cur = existing.get(gh_tag)
            if cur:
                patch = {}
                if cur['body'].strip() != body:
                    patch['body'] = body
                if cur.get('name', '').strip() != name:
                    patch['name'] = name
                if not patch:
                    skipped += 1
                    continue
                st2, resp = github('PATCH', f'repos/{GH_REPO}/releases/{cur["id"]}', patch)
                if st2 < 300:
                    print(f'UPDATED {gh_tag} ({", ".join(sorted(patch))})', flush=True)
                    updated += 1
                else:
                    print(f'{gh_tag}: PATCH FAILED {st2} {resp}', flush=True)
                    failed += 1
                time.sleep(0.4)
                continue
            st2, resp = github('POST', f'repos/{GH_REPO}/releases', {
                'tag_name': gh_tag,
                'name': name,
                'body': body,
                'prerelease': is_pre,
                'draft': False,
            })
            if st2 < 300:
                print(f'CREATED {gh_tag} ({name})', flush=True)
                created += 1
            elif st2 == 422 and 'already_exists' in str(resp):
                print(f'{gh_tag}: already exists (race), skipped', flush=True)
                skipped += 1
            else:
                print(f'{gh_tag}: CREATE FAILED {st2} {resp}', flush=True)
                failed += 1
            time.sleep(0.4)
    # Keep README card wrappers pinned to each app's actual latest
    # mirrored release. (SVG-internal links are inert inside <img>
    # embeds, so the wrapper anchor is the clickable path on GitHub;
    # an unpinned /releases list URL lands on whichever app's
    # release happens to be newest overall.)
    hub_dir = os.environ.get('RELEASE_HUB_DIR', '').strip()
    readme = (pathlib.Path(hub_dir) if hub_dir else pathlib.Path(__file__).resolve().parent.parent) / 'README.md'
    if readme.is_file() and latest_by_slug:
        text = readme.read_text()
        original = text
        # Auto-insert any newly published crate/plugin cards under their section
        # so new packages always appear on Release Hub without manual README edits.
        def card_html(slug_name, latest_tag):
            label = proj_names.get(slug_name) or slug_name.replace('-', ' ').title()
            pinned_tag = f'{slug_name}-{latest_tag}'
            return (
                f'<a href="https://github.com/HELIX-Origin-Dev/Release-Hub/releases/tag/{pinned_tag}">'
                f'<img src="https://health.helix-origin.club/catalog/release-card/{slug_name}.svg?grid=1&v={latest_tag}" '
                f'alt="{label} latest release" width="47%" style="margin:6px" /></a>'
            )

        for section_header, prefix in (('### 📦 Crates', 'taurifier-crate-'), ('### 🔌 Plugins', 'taurifier-plugin-')):
            section_slugs = sorted(s for s in latest_by_slug if s.startswith(prefix))
            if not section_slugs or section_header not in text:
                continue
            card_row = ' '.join(card_html(s, latest_by_slug[s]) for s in section_slugs)
            sec_re = re.compile(
                rf'({re.escape(section_header)}\n\n)(.*?)(?=\n\n##|\n\n###|\Z)',
                re.DOTALL,
            )
            text = sec_re.sub(lambda m: m.group(1) + card_row, text, count=1)

        for slug, latest in sorted(latest_by_slug.items()):
            pattern = re.compile(
                r'(<a href=")https://github\.com/HELIX-Origin-Dev/Release-Hub/releases(?:/tag/[^"]*)?'
                r'("><img src="https://health\.helix-origin\.club/catalog/release-card/'
                + re.escape(slug) + r'\.svg)'
            )
            pinned = f'{slug}-{latest}'
            text = pattern.sub(rf'\g<1>https://github.com/HELIX-Origin-Dev/Release-Hub/releases/tag/{pinned}\2', text)
            # Cache-bust standard: GitHub's camo image proxy caches by
            # full URL, so stale card renders otherwise stick. Tie the
            # query to release identity (&v=<latest tag>) — a new
            # release automatically busts its card, no manual bumps.
            text = re.sub(
                r'(release-card/' + re.escape(slug) + r'\.svg\?grid=1)(?:&v=[^"]*)?',
                rf'\1&v={latest}',
                text,
            )
        if text != original:
            readme.write_text(text)
            print('README card links refreshed to latest mirrored tags', flush=True)

    print(f'DONE created={created} updated={updated} skipped={skipped} failed={failed}')


if __name__ == '__main__':
    main()
