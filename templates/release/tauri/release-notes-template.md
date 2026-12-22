# Release notes format (canonical spec)

Every HELIX release body follows this template. It is implemented by the
render builders embedded in the release workflows (Tauri bash render in
`templates/release/tauri/release.yml`) so a given tag
always re-renders identical notes — builders are versioned with the tag,
never fetched live at publish time. Keep builders in sync with this file.

```markdown
# 🎉 {{DISPLAY_NAME}} {{TAG}}

> {{one-paragraph summary}}

## 📊 Release at a glance

| Field | Value |
|---|---|
| Version | `{{TAG}}` |
| Released | `{{DATE}}` |
| Previous version | `{{PREV_TAG}}` |
| Bump | `{{major/minor/patch}}` |
| Reason | SemVer — see the CHANGELOG.md {{VERSION}} section |
| Comparison | `{{PREV_TAG}}...{{TAG}}` |

## 🔎 What changed

{{CHANGELOG_SECTION_RENDERED}}

## 🧭 Upgrade and action required

| Audience | Action | Why |
|---|---|---|
| All users | Install {{TAG}} | See What changed below; each platform packaging runner fills its own slot at the bottom of these notes |

## ✅ Verification

| Check | Result | Evidence |
|---|---|---|
| Release notes | passed | Rendered from the CHANGELOG.md {{VERSION}} section by this workflow |
| Platform assets | see slots below | Attached by the standalone packaging runners, each verifying its own build |
| Secret hygiene | passed | No secrets/local paths in tracked notes |

## 🔗 Links

- Comparison: {{COMPARE_URL}}
- Changelog: {{CHANGELOG_URL}}

## 🙏 Thanks

Thanks to everyone who contributed.
```

Rules:

1. **Main notes are asset-free:** no platform/asset-specific information in the
   main body (no per-platform upgrade rows, no asset lists, no missing-platform
   dumps). The single generic upgrade row above is the only action row.
2. **Slots, not sections:** platform outcomes live in pre-appended
   comment-marked slots at the very bottom (`<!-- slot:<name>-<arch> -->` …
   `<!-- /slot:<name>-<arch> -->`, one per arch), headed by the platform
   heading. Each packaging runner fills ONLY its own arch slots (strict
   protocol: replace its marked block, or its own previously filled lines;
   abort that arch untouched on malformed slots; no fallbacks).
3. **One writer per slot:** the release workflow writes everything except
   slot contents; packaging runners write only inside their arch slots.
   Re-running the release workflow never rewrites an existing release.
4. **Changelog is the source:** the What-changed section is rendered from the
   tagged `CHANGELOG.md` version section (emoji sub-headings added by the
   builder); no separately maintained notes files.
5. **Arch separation is mandatory:** a reader must always be able to tell
   which arch a package belongs to, even when an arch ships several
   formats. Filled slot contents are exactly one of:
   - one package: `**x64**: \`pkg\``
   - several packages for one arch: an arch sub-header with one format
     line per package under it, e.g.

     ```
     **x64**
     - `.deb`: `pkg_amd64.deb`
     - `.AppImage`: `pkg_x86_64.AppImage`
     - `.tar.gz`: `pkg-linux-x64.tar.gz`
     ```

   - missing/failed arch: `**x64**: Build from source: \`cmd\``

   Never emit bare per-format lines without their arch grouping, and
   slot fills must recognize lines a previous run already wrote (any of
   the shapes above, plus legacy wordings) and simply replace them.

Tauri notes: asset filenames are the version-free canonical set
(`app-windows-<arch>-setup.exe`, `app-windows-<arch>.msi`,
`app-linux-<arch>.{deb,AppImage,rpm}`, `app-macos-<arch>.dmg`,
`app-android.{apk,aab}`) produced by normalizing Tauri bundle outputs.
Slot headings follow the platform set shipped by the workflow
(Windows/Linux/macOS/Android); arch labels stay mandatory per rule 5.
