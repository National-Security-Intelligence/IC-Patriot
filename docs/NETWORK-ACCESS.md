# Network access policy

Production currently sets `NETWORK_POLICY=cloudflare-tor`. All API requests,
including signup, login, recovery, re-verification and bearer-token requests, reject
Cloudflare edge metadata with country or continent `T1`. Missing country metadata
or an unrecognized policy fails closed with 503. Logout remains available so a
blocked connection can revoke its session. Public sign-in and help pages remain
readable. Local development has the policy disabled.

This is **Tor detection only**, not a complete proxy/VPN prohibition. There is no
reliable inference that a network is direct merely because it is not classified
as Tor. The application ignores client-supplied country, forwarded-IP, and proxy
headers for this decision. It sends no IP addresses to an additional vendor.

## Broader coverage pending provider selection

On November 11, 2026 the zone API reports the Free Website plan. Cloudflare's
managed `$cf.anonymizer` list requires Enterprise and covers known proxies, VPNs,
and Tor. The available Wrangler credential also lacks WAF ruleset access. No plan
upgrade or purchase has been made. A separately licensed IP reputation provider
is another option; choose its service and retention terms before sending visitor
IP addresses to it. Broader proxy blocking is not enabled yet.

For Enterprise, deploy a block rule scoped to `http.host eq "theintel.report"`
and API paths, excluding `/api/auth/logout`, with `ip.src in $cf.anonymizer`.
Preserve unrelated rules and the separate `flux.theintel.report` service. Validate
the rule through Cloudflare's rule tooling before activation. Coordinate Onion
Routing settings as Cloudflare recommends; no zone-wide setting was changed here.

A provider integration must cover both authentication options and verification,
recovery and active report/API access, so switching networks after login is checked.
Use only Cloudflare-authoritative source IP data, strict response validation,
bounded timeouts and cache lifetime, and deny access when required checks fail.
Never substitute an empty result for a clean reputation response.

IP reputation can misclassify shared networks and miss new or residential proxies.
It does not prove identity or physical location. Provide a clear rejection message
and a review process; keep passkeys and account authorization as separate controls.

Sources: [Worker request metadata](https://developers.cloudflare.com/workers/runtime-apis/request/),
[Cloudflare country codes](https://developers.cloudflare.com/fundamentals/reference/http-headers/),
[Tor policy](https://developers.cloudflare.com/waf/custom-rules/use-cases/block-tor-traffic/),
[Managed lists and plan requirement](https://developers.cloudflare.com/waf/tools/lists/managed-lists/).
