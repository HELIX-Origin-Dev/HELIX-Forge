# Secrets

Secrets are **org-wide** — GitHub org secrets with visibility *all repositories* (and their GitLab counterparts for the catalogue workflows) — never per-repo. Values live in exactly one place on disk and never inside any repository.

## Where things live

| Thing | Location | Tracked? |
|---|---|---|
| Secret **names** (documentation) | this document | yes |
| Secret **values** | the workspace `signing/.env.secrets` at the org folder root | **never** |
| Key/certificate material | the org folder's local signing material (path-referenced from `.env.secrets`) | **never** |
| Sync tooling | none — values are applied per-secret (`gh secret set` / GitLab settings) when they rotate | n/a |

There is no sync script: the former `sync-org-secrets.mjs` was deleted. When a value rotates, set it directly in each store that consumes it (GitHub org secrets; GitLab group variables for the catalogue workflows; the Cloudflare Worker secrets for `edge-services`). Documented names only ever appear in tracked files — never values, lengths, or partial values.

## The active secret inventory

| Secret | Purpose |
|---|---|
| `PAT_TOKEN` | GitHub cross-repo automation (non-public checkouts, dispatch) — the org's `PAT_TOKEN \|\| GITHUB_TOKEN` privileged pattern |
| `GL_PAT_TOKEN` | GitLab API access for the unified release and admin workflows (Forge `gitlab-releases.yml`, `gitlab-admin.yml`) |
| `CLOUDFLARE_TOKEN` | `*.helix-origin.club` DNS/CDN automation |
| `NODE_AUTH_TOKEN` | GitHub Packages registry PAT for npm installs in CI |
| `WINDOWS_CERTIFICATE` / `WINDOWS_CERTIFICATE_PASSWORD` / `WINDOWS_CODESIGN_PFX_PASSWORD` | Windows Authenticode signing material (PFX + password, staged into runner temp only and deleted after signing) |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Tauri updater signing password |
| `GEMINI_API_KEY`, `NUGET_API_KEY` | Tooling/service keys for specific lanes |

Retired: `CATALOG_REFRESH_SECRET` (the catalogue refresh webhook was removed; the catalogue is pull-only now).

## Safety properties — deliberate

- Values are passed via stdin/environment, never on the command line, and never printed (not values, not lengths).
- A missing source is skipped, never treated as a deletion — "update as needed" is the whole model.
- Secrets are set with visibility *all*, matching the org convention.

## App credentials are local-only — never org secrets

Org secrets above are *infrastructure* credentials (checkout PATs, code-signing certs, DNS, registry tokens). **Application account credentials are a different category and never enter GitHub or GitLab at all**: they live only in the org folder's local `.env.secrets` on the dev machine. Lanes that need live account access therefore run **only from the user's own clone** on the dev host. Hosted runners run the credential-free gate; they are never given app credentials via secrets, dispatch inputs, or uploaded env files. (A self-hosted runner on the dev machine could read the local env by path — possible future option, deliberately not the default.)

## Workflows consuming them

Use the org's privileged-token patterns:

```yaml
token: ${{ secrets.PAT_TOKEN || github.token }}   # GitHub side
# GitLab side: the GL_PAT_TOKEN org secret via PRIVATE-TOKEN header
```

With `secrets: inherit` on the reusable-workflow call, org secrets are available to the lab's jobs without ever being copied into app repos.
