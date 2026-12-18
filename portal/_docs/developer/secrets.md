---
title: "Secrets"
description: "The org-wide secrets model: org-scoped GitHub secrets, the .env convention, and the sync tool."
slug: "developer/secrets"
category: "Developer"
weight: 3
---
Secrets are **org-wide** — GitHub org secrets with visibility *all repositories*
— never per-repo. Values live in exactly one place on disk and never inside
any repository.

## Where things live

| Thing | Location | Tracked? |
|---|---|---|
| Secret **names** (documentation) | `helix-test-lab/.env.example` | yes |
| Secret **values** | `<org-root>/.env` (untracked org folder root) | **never** |
| Key/certificate material | `<org-root>/signing/certs/` (untracked org signing folder) | **never** |
| Sync tool | `helix-test-lab/scripts/sync-org-secrets.mjs` | yes |

The `.env` uses **path indirection** for file-backed material: keys like
`WINDOWS_CODESIGN_PFX_BASE64_PATH` hold a path, and the sync tool resolves
the file contents into the corresponding GitHub secret. This is exactly the
mapping of the legacy `upload-helix-origin-secrets.ps1`, kept identical on
purpose.

## The mapping

| Org secret | Source in `.env` |
|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | file at `TAURI_SIGNING_PRIVATE_KEY_PATH` (raw key) |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | inline value |
| `TAURI_SIGNING_PUBLIC_KEY` | inline value, else file at `TAURI_SIGNING_PUBLIC_KEY_PATH` |
| `WINDOWS_CERTIFICATE` | trimmed contents of file at `WINDOWS_CODESIGN_PFX_BASE64_PATH` (base64 PFX) |
| `WINDOWS_CERTIFICATE_PASSWORD` | inline value (alias: `WINDOWS_CODESIGN_PFX_PASSWORD`) |
| `WINDOWS_CODESIGN_CERT_THUMBPRINT` | inline value |
| `ANDROID_KEYSTORE_BASE64` | inline base64 or file at `ANDROID_KEYSTORE_BASE64_PATH` (optional Android release keystore; APK builds unsigned when unset) |
| `ANDROID_KEYSTORE_PASSWORD` | inline value (optional Android keystore storepass) |
| `ANDROID_KEY_ALIAS` | inline value (optional Android signing key alias) |
| `ANDROID_KEY_PASSWORD` | inline value (optional Android key password) |
| `PAT_TOKEN` | inline value — cross-repo automation (non-public checkouts, dispatch) |
| `CLOUDFLARE_TOKEN` | inline value — `*.helix-origin.club` DNS/CDN automation |

## Syncing

```
node scripts/sync-org-secrets.mjs          # push resolved secrets
node scripts/sync-org-secrets.mjs --list   # dry run: names + source kinds
```

Safety properties — deliberate, and covered by the security policy:

- Values pass to `gh` via **stdin**, never on the command line.
- Nothing is printed — not values, not lengths of values.
- **No deletions**: a missing or empty source is *skipped*, leaving whatever
  GitHub already has untouched. "Update as needed" is the whole model.
- Secret values are set with `--visibility all`, matching the org convention.

## App credentials are local-only — never org secrets

Org secrets above are *infrastructure* credentials (checkout PAT,
code-signing certs, DNS). **Application account credentials are a
different category and never enter GitHub at all**: e.g. nh-reader's
`NH_API_KEY` / `NH_TEST_PIN` live only in the org folder's local
`.env` on the dev machine. Lanes that need live account access (the
CDP authenticated/pin suites) therefore run **only from the user's
own clone** on the dev host. Hosted runners run the credential-free
gate (unit/build/package); they are never given app credentials via
secrets, dispatch inputs, or uploaded env files. (A self-hosted
runner on the dev machine could read the local env by path — possible
future option, deliberately not the default.)

## Workflows consuming them

Use the org's privileged-token pattern:

```yaml
token: ${{ secrets.PAT_TOKEN || github.token }}
```

With `secrets: inherit` on the reusable-workflow call, org secrets are
available to the lab's jobs without ever being copied into app repos.
