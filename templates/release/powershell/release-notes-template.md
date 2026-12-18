# Release notes format — PowerShell projects (canonical spec)

Every HELIX PowerShell release body follows this template. It is
implemented by the render builder embedded in
`templates/release/powershell/release.yml` (and its release-scan twin)
so a given tag always re-renders identical notes — builders are
versioned with the tag, never fetched live at publish time. Keep
builders in sync with this file.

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
| All users | Install {{TAG}} | See What changed below; the packaging runner fills its slot at the bottom of these notes |

## ✅ Verification

| Check | Result | Evidence |
|---|---|---|
| Release notes | passed | Rendered from the CHANGELOG.md {{VERSION}} section by this workflow |
| Platform assets | see slot below | Attached by the packaging runner, verifying its own build |
| Secret hygiene | passed | No secrets/local paths in tracked notes |

## 🔗 Links

- Comparison: {{COMPARE_URL}}
- Changelog: {{CHANGELOG_URL}}

## 🙏 Thanks

Thanks to everyone who contributed.

## 🪟 Windows builds

<!-- slot:windows-x64 -->
**x64**: *`Pending package upload.`*
<!-- /slot:windows-x64 -->
```

Rules:

1. **Main notes are asset-free:** no platform/asset-specific information in the
   main body (no asset lists, no missing-platform dumps). The single
   generic upgrade row above is the only action row.
2. **One slot, one writer:** the release workflow publishes the notes
   above with the preset `windows-x64` slot (pending line exactly as
   shown) and never rewrites an existing release. The attach job
   replaces ONLY its marked block (or its own previously filled arch
   lines) with the filled shape; the hourly scan does the same when
   it has to build the zip. Malformed slots abort untouched.
3. **Filled slot shapes** (recognize previous fills and simply
   replace them — pending, filled, manual-build, and legacy wordings):
   - attached: `**x64**: \`<slug>-<tag>-win.zip\``
   - missing/failed: `**x64**: Build from source: \`<manual cmd>\``
   Never emit failure verbosity in the slot.
4. **Attach-as-built:** the zip is attached the moment packaging
   finishes; `SHA256SUMS.txt` is recomputed on every attach and again
   in the report sweep (non-blocking consistency).
5. **Changelog is the source:** the What-changed section is rendered
   from the tagged `CHANGELOG.md` version section (emoji sub-headings
   added by the builder); no separately maintained notes files.
