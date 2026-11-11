# API v1

The public contract is served at `/openapi.json`; readable documentation is at
`/api-docs`. Production base URL: `https://theintel.report/api/v1`.

API tokens are account-owned, hashed at rest, expiring (1–90 days), scoped, shown
once, and revocable through `/tokens`. Creation/revocation requires a recently
verified browser session. Recovery invalidates all old tokens through the account
epoch. Signing out a browser does not revoke independently issued API tokens.

Scopes: `reports:read`, `reports:write`, `ai:run`. Write operations return updated
report details and therefore also require read scope. AI report turns require all
three. Human-review approval, sharing, and security management are not permitted
through API tokens. Machine tokens do not attest a human is present and do not use
the browser's periodic verification. A bearer token copied into an integration
remains a credential capable of its scopes until revoked/expired.

Production also rejects Cloudflare-detected Tor connections, including API calls.
Broader proxy/VPN detection is pending; see [network policy](NETWORK-ACCESS.md).

Use server-to-server HTTPS and an Authorization bearer header. Tokens in query
strings, cookie-plus-bearer ambiguity, and cross-origin browser requests are not
supported. Keep tokens in a backend secret manager. OAuth consent/delegation, SDKs,
organization roles, and cross-origin browser clients are future work.

Routes live in the existing report services behind centralized principal/scope and
ownership checks. `/api/*` remains the same-origin browser facade; `/api/v1/*`
normalizes to those services only after bearer authentication. Worker instances are
stateless; D1 stores accounts, challenges, revocation, report leases, and records.

Limits are per account across browser and API clients: 120 API requests/minute and
10 AI requests/minute. 429 returns Retry-After. API errors expose stable status-based
codes, safe messages, and correlation IDs, not provider bodies or stack traces.

The v1 JSON contract is an initial integration surface, without pagination or a
service-level guarantee. Check create outcomes before retrying: only AI turns with
a stable `request_id` and chronology inserts with stable `event_id` have idempotent
retry semantics. Versioned updates reject stale revisions. An API update is attributed
to the account with an API marker; it is not represented as a passkey-verified review.
