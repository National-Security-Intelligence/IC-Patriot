# Cloudflare deployment

Production is the `production` environment in root `wrangler.jsonc`, targeting
Worker `theintel-report` and the exact-host route `https://theintel.report/*`. It uses a separate
US-jurisdiction D1 database, not the local database or unrelated Cloudflare projects.
The apex already has proxied DNS records, so this deployment uses a Worker route
without deleting or replacing DNS. The separate `flux.theintel.report` service is untouched.
Only public reference passages are seeded. Legacy local reports are not uploaded.

## Release workflow

```sh
npm ci
npm run check
npm test
npm run build:production
npm run db:migrate:production
npm run db:seed:production
node scripts/deployment/provision-secrets.mjs
npm run deploy:production
```

Seed only when reference content changes. Apply additive migrations before deployment;
inspect any future destructive migration independently. Secret provisioning is for
initial setup or intentional rotation, not every ordinary code release. It preserves
the existing production keyring. Never put secrets in Wrangler vars or Git.

The production encryption keyring is stored locally at
`~/.config/theintel.report/production-keyring.json` with owner-only permissions,
separate from this repository. Back it up securely and independently. Losing the
keyring makes stored report content unrecoverable even if D1 is restored. A second,
operator-managed key backup and restore drill remain outstanding.

## Verification and recovery

For an automated disposable account check, run `node scripts/deployment/smoke.mjs`.
It uses synthetic credentials and fictional text, calls Groq, and removes only its
own QA account and records. It does not enroll a real user passkey.

Check HTTPS `/signin`, `/api-docs`, and `/openapi.json`; unauthenticated report APIs
must return 401 and private pages must redirect to sign-in. Check WebAuthn options
bind exactly to `theintel.report`, and Secure/HttpOnly cookies and no-store headers
are present. Complete the real passkey device prompt manually, then save recovery
codes outside the repository. Localhost passkeys are separate credentials.

D1 Time Travel is always enabled. Inspect the actual retention window/bookmark for
this database before relying on it; restoring data does not restore missing encryption
keys. A database rollback can restore old sessions, tokens, and recovery codes: revoke
credentials/advance account epochs as part of a restoration procedure. Do not treat a
Worker code rollback as a database rollback.

Use `wrangler deployments list --env production` and the provider's rollback workflow
for Worker releases. Confirm schema compatibility first. Never restore or drop the
production database just to roll back a UI change.

Application code does not log report content, provider bodies, or credentials.
Worker observability is disabled in this initial configuration to avoid collecting
request content by accident. Cloudflare still processes operational metadata; there
is no zero-retention claim. Hourly cleanup removes expired auth flows, sessions,
rate counters, and old expired/revoked API-token records. Report data is not pruned.

## Current operational limits

This is an initial live release, not an independent security certification. Provider
retention settings, a dedicated Groq project/key, backup restore drills, account/report
deletion tooling, incident response, and independent assessment remain follow-up work.
Groq's zero-data-retention account setting has not been verified or changed. Report
interview/draft context is sent to Groq only for the user's AI actions; chronology is
not automatically included. There is no biometric image capture or KYC claim.

References: [Cloudflare custom domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/),
[D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/),
[Groq data controls](https://console.groq.com/docs/your-data).
