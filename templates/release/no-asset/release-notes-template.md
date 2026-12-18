# Release notes format — no-asset projects (canonical spec)

For repos whose releases carry no built artifacts (standards/tooling
repos). Every release body follows this template. It is implemented
by the render builder embedded in
`templates/release/no-asset/release.yml` (and its release-scan twin)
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
| All users | Install {{TAG}} | See What changed below |

## ✅ Verification

| Check | Result | Evidence |
|---|---|---|
| Release notes | passed | Rendered from the CHANGELOG.md {{VERSION}} section by this workflow |
| Platform assets | n/a | No-asset release by design (see the repository) |
| Secret hygiene | passed | No secrets/local paths in tracked notes |

## 🔗 Links

- Comparison: {{COMPARE_URL}}
- Changelog: {{CHANGELOG_URL}}

## 🙏 Thanks

Thanks to everyone who contributed.
```

Rules:

1. **Asset-free main notes:** no platform/asset-specific information
   anywhere in the body (there are no assets, and never fake any). The
   single generic upgrade row above is the only action row.
2. **No slots:** no packaging runners exist for this type, so no
   comment-marked slots are preset. The release body is final at
   publish time.
3. **Never rewrite:** re-running the release workflow over an existing
   release leaves it untouched. The hourly release-scan only creates
   the release when the latest tag has none.
4. **Changelog is the source:** the What-changed section is rendered
   from the tagged `CHANGELOG.md` version section (emoji sub-headings
   added by the builder); no separately maintained notes files.
