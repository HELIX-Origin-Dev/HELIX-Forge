# Release notes format (canonical spec — single template for all project types)

Every HELIX release body follows this one template, whatever the project type. It is implemented by the render builders embedded in each repo's `release.yml` / `release-scan.yml` so a given tag always re-renders identical notes — builders are versioned with the tag, never fetched live at publish time. Keep builders in sync with this file. The asset table section at the bottom is conditional: project types that ship assets render it; asset-free types omit it entirely.

```markdown
> {{SUMMARY — one-line summary derived from the changelog section}}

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
| Platform assets | see tables below | Attached via the lab Test Matrix build and per-platform attach jobs, each verifying its own assets |
| Secret hygiene | passed | No secrets/local paths in tracked notes |

## 🔗 Links

- Comparison: {{COMPARE_URL}}
- Changelog: {{CHANGELOG_URL}}

## 🙏 Thanks

Thanks to everyone who contributed.

## 📦 Assets

| Platform | Arch | Format | File |
|---|---|---|---|
<!-- slot:windows-x64 -->
| Windows | x64 | *Pending package upload.* | |
<!-- /slot:windows-x64 -->
<!-- slot:windows-arm64 -->
| Windows | arm64 | *Pending package upload.* | |
<!-- /slot:windows-arm64 -->
<!-- slot:linux-x64 -->
| Linux | x64 | *Pending package upload.* | |
<!-- /slot:linux-x64 -->
<!-- slot:linux-arm64 -->
| Linux | arm64 | *Pending package upload.* | |
<!-- /slot:linux-arm64 -->
<!-- slot:macos-x64 -->
| macOS | x64 | *Pending package upload.* | |
<!-- /slot:macos-x64 -->
<!-- slot:macos-arm64 -->
| macOS | arm64 | *Pending package upload.* | |
<!-- /slot:macos-arm64 -->
<!-- slot:android-apk -->
| Android | apk/aab | *Pending package upload.* | |
<!-- /slot:android-apk -->
<!-- slot:ios-ipa -->
| iOS | ipa | *Pending package upload.* | |
<!-- /slot:ios-ipa -->
```

Rules:

1. **No title heading:** GitHub already displays the release title above the body, so the body never repeats it as an `#` heading. The body opens with the summary blockquote.
2. **Summary is a real one-liner:** the opening `> …` line is a short summary of this release, derived by the publish builder from the tagged `CHANGELOG.md` version section — the section's leading blockquote if present, else its first bullet, else its first prose line — stripped of markdown emphasis, collapsed to one line, and truncated at a sentence boundary (~280 chars). Never a placeholder pointer ("see What changed below").
3. **Main notes are asset-free:** no platform/asset-specific information in the main body (no per-platform upgrade rows, no asset lists, no missing-platform dumps). The single generic upgrade row above is the only action row.
4. **Conditional single asset table:** types that ship assets append ONE `## 📦 Assets` section at the very bottom holding a single organized table (`Platform | Arch | Format | File`); types without assets omit the whole asset section. **GitLab exception:** GitLab catalogue releases omit the asset table and slot markers entirely — GitLab markdown breaks tables around HTML-comment lines (the conditional-hiding mechanism cannot be rendered there), only supported methods are used, and GitLab lists release assets natively below the notes. Comment-marked slots live inside the table body (`<!-- slot:<name>-<arch> -->` … `<!-- /slot:<name>-<arch> -->`, one per arch/platform). Each packaging runner fills ONLY its own arch slots (strict protocol: replace its marked block, or its own previously filled rows; abort that arch untouched on malformed slots; no fallbacks).
5. **One writer per slot:** the release workflow writes everything except slot contents; packaging runners write only inside their arch slots. Re-running the release workflow never rewrites an existing release.
6. **Changelog is the source:** the What-changed section and the summary are rendered from the tagged `CHANGELOG.md` version section (emoji sub-headings added by the builder); no separately maintained notes files.
7. **Arch separation is mandatory:** a reader must always be able to tell which platform and arch a package belongs to, even when an arch ships several formats. The single table carries Platform and Arch as the first columns with one row per package, e.g.

   ```
   | Linux | x64 | `.deb` | `pkg_amd64.deb` |
   | Linux | x64 | `.AppImage` | `pkg_x86_64.AppImage` |
   ```

   A missing/failed arch gets one manual-build row per expected format (`| Linux | x64 | \`.rpm\` | Build from source: \`cmd\` |`), so skipped/failed assets always keep a manual-build section in the table; a pending arch gets the pending placeholder row. When a later backfill attaches the asset, the manual row is replaced by the asset row. Never emit bare per-format lines without their platform/arch grouping, and slot fills must recognize rows a previous run already wrote (table rows plus legacy list shapes) and simply replace them.

Tauri notes: asset filenames are the version-free canonical set (`app-windows-<arch>-setup.exe`, `app-windows-<arch>.msi`, `app-linux-<arch>.{deb,AppImage,rpm}`, `app-macos-<arch>.dmg`, `app-android.{apk,aab}`, `app-ios.ipa` where shipped) produced by normalizing Tauri bundle outputs. The single asset table follows the platform set shipped by the workflow; platform + arch labels stay mandatory per rule 7.
