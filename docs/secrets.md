# Secrets

Secrets are **org-wide** — GitHub org secrets with visibility *all repositories*
— never per-repo. Values live in exactly one place on disk and never inside
any repository.

## Where things live

| Thing | Location | Tracked? |
|---|---|---|
| Secret **names** (documentation) | `helix-test-lab/.env.example` | yes |
| Secret **values** | `D:\Projects\HELIX-Origin-Dev\.env` (org folder root) | **never** |
| Key/certificate material | `D:\Projects\HELIX-Origin-Dev\certificates\certs\` | **never** |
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

## Workflows consuming them

Use the org's privileged-token pattern:

```yaml
token: ${{ secrets.PAT_TOKEN || github.token }}
```

With `secrets: inherit` on the reusable-workflow call, org secrets are
available to the lab's jobs without ever being copied into app repos.
