# Account and report security

This milestone implements passkeys, recovery codes, account authorization, explicit
recipient sharing, and server-managed encryption of new report content. It has
offline integration tests and a Worker dry-run build; it is not a production security
certification or an independent audit. See DEPLOYMENT.md for the production release and remaining operational work.

## Sign-in and recovery

Open `http://localhost:8791/signin`. Create an account with a display name or pseudonym
and complete the device's passkey prompt. Save the eight recovery codes in a password
manager or offline location outside the repository. A display name is not proof of a
real-world identity, employer, agency affiliation, or authority.

Passkeys require user verification and are checked by SimpleWebAuthn against a
one-use challenge, the configured origin, and RP ID. Only public credential material
is stored. The app does not receive a fingerprint, face image, or device PIN.
Passkeys created for localhost will not work for the production domain; those are
separate relying parties and require separate enrollment.

Sessions use random 256-bit tokens, stored hashed in D1 and in HttpOnly, SameSite
cookies. HTTPS cookies use the `__Host-` prefix and Secure. Sessions have a 12-hour outer lifetime and 30-minute idle limit. Browser sessions
also require randomized passkey re-verification: a nonblocking prompt appears
45–75 seconds after successful verification, with 30 seconds to complete it. The
server rejects the session after that deadline. Failed or cancelled checks sign out
the session. The report stays visible during the grace period; unsaved text can be
lost on sign-out. These are explicit passkey checks, not continuous person recognition.
API tokens are separate machine credentials without human-presence claims. Mutations require the exact Origin and JSON.
Key changes, recovery-code rotation, and sharing require a passkey check within five
minutes. Other sessions can be revoked; removing a key revokes its sessions. The
last key cannot be removed. Challenge creation has per-address rate limits in
production; production relies on Cloudflare's trusted client IP header.

A recovery code starts enrollment of a new passkey; it does not itself create a
report session. After the new passkey is verified, a transaction rotates all recovery
codes and revokes previous keys, sessions, and pending account challenges. Failed
enrollment preserves the code. Treat each code like a password capable of account
recovery. There is no email fallback, administrative bypass, or recovery without
a remaining passkey or recovery code. Back up passkeys and codes before relying on
an account for important records.

## Account separation and sharing

Every private API requires authentication. Reports have immutable account ownership
in this interface; guessed report IDs do not grant access. Review attribution comes
from the authenticated account, not a client-supplied reviewer field. Reusable
feedback remains within the owner's reports, after explicit human approval.

Sharing requires a recipient account ID, a preview, and explicit confirmation. The
recipient gets a read-only frozen snapshot of the saved draft and current chronology.
Interview messages, past versions, and feedback are excluded. Later edits do not
update that snapshot. Owners can revoke future access, but cannot erase a copy a
recipient already downloaded or recorded. There are no public report links.

## ML-KEM-768 encryption

New sensitive fields are sealed with the standardized ML-KEM-768 implementation in
`@noble/post-quantum`, HKDF-SHA-256, and AES-256-GCM. Each envelope has a fresh KEM
encapsulation and nonce. Authenticated context binds it to the table, report, record,
and field. The envelope records the key ID to support rotation. Nonempty legacy
plaintext and failed decryptions never fall back to silently displaying plaintext.

Encrypted fields: report titles/drafts; message text and context snapshots; revision
content/authors/notes/sources; feedback text/reasons/reviewers; review notes/reviewers;
chronology account/source/interpretation/correction text; and shared snapshots.
Account display names, record IDs, ownership, dates, status, and structural metadata
are not encrypted by this layer. Empty schema defaults contain no sensitive text.

`npm run keys:init` creates a 64-byte ML-KEM key-generation seed in the ignored local
`.env`, under `REPORT_KEM_KEYS`. It preserves existing keys. The keyring has an active
key ID plus retained old keys. Back up the keyring securely and separately from the
database: losing it makes encrypted content unreadable, even after account recovery.
To rotate, add a fresh key and change `active`; retain every old key until all envelopes
using it have been migrated and backup-retention obligations are resolved. Automatic
re-encryption, an operator rotation command, and restore drills are future work.

The server can decrypt these fields. This is **not end-to-end encryption**, nor an
entirely post-quantum system: passkeys use classical signatures and transport security
depends on the negotiated connection. The implementation is not FIPS validated.
This layer does not protect against a compromised authorized server, stolen session,
or an attacker holding both the database and keyring. Client exports are plaintext.
Interview requests deliberately send the selected report context to Groq; chronology
entries are not automatically sent to a model. Cloud-provider retention needs a
separate production decision.

## Existing records and production work

Migrations preserve older local reports with a null owner. They remain inaccessible
to new accounts and are not claimed by the first person to sign up. They may still
contain plaintext in the local database and old backups. Do not upload this local
database as a production seed. An explicit operator-reviewed ownership and encryption
migration is needed to recover these records into an account. Do not delete
`.wrangler/state/` to reset an account or clean a build.

Production uses a separate D1 database, exact HTTPS origin, Worker secrets, account
rate limits, and scheduled auth cleanup. Remaining operational work includes provider
retention review, deletion tooling, independent key backup and restore drills,
monitoring, and an independent security assessment. Device
enrollment requires the user to complete the real OS prompt. Offline tests use
synthetic authenticator keys and do not enroll a user's device.

## Network restrictions

Production denies Cloudflare-detected Tor traffic across authentication and private
APIs. This does not block every VPN or proxy. Broader coverage needs a licensed
provider or Cloudflare Enterprise; see [network policy](NETWORK-ACCESS.md).
