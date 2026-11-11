# Palm-first enrollment and Plaid evaluation

Researched November 11, 2026. Status: provider selection and licensed access required;
no biometric enrollment or identity matching is enabled in the deployed application.

## Findings

Plaid Identity Verification supports identity-document checks, live selfie verification,
and later selfie re-checks against the original selfie. No palm feature was documented
in the reviewed product guide. This could supply the identity-proofing/face portion,
subject to product approval and a suitable commercial agreement. It does not establish
that someone is a government employee, or substantiate the contents of a report.
[Plaid IDV documentation](https://plaid.com/docs/identity-verification/).

The official Node API client is MIT-licensed, allowing modifications with its notice
preserved. This is client integration code, not the hosted recognition engine.
[SDK license](https://github.com/plaid/plaid-node/blob/master/LICENSE).
Plaid's developer policy restricts reverse engineering, deriving underlying algorithms,
and derivative works of its service. We have not found a license granting rights to
copy or modify Plaid's biometric engine. Obtain any additional rights in writing rather
than treating the SDK license as an algorithm license.
[Developer policy](https://plaid.com/developer-policy/).

A commercial palm provider is a separate option. Redrock Biometrics' PalmID terms
describe an Edge SDK and matching service, grant limited integration/use rights, and
reserve the underlying technology to the vendor. That is an evaluation candidate,
not an approved purchase or security endorsement. Its actual license, hosting,
retention, biometric-template handling, and independent liveness/matching results
must be reviewed for this application.
[PalmID terms](https://palmid.com/terms).

Palm prints and palm veins are different measurements. As a concrete example,
Tencent's browser SDK documents palm-print capture and says browser cameras cannot
capture palm veins. A normal camera scan must not be labeled vein verification.
[Browser SDK distinction](https://api-docs.intl.palm.tencent.com/docs/kyc-api/mobile-h5).
No Tencent integration is selected or installed.

## Integration design

Keep three separate states: passkey account authentication, identity proofing, and
palm enrollment. A successful selfie or palm check does not approve a report.

1. Register a passkey account, obtain explicit biometric consent, and present the
   provider, purpose, retention/deletion policy, and recovery/accessibility alternative.
2. Start an account-bound, expiring provider enrollment challenge on the Worker.
   An ID/face provider can attest legal-identity proofing separately if required.
3. Launch the licensed palm capture/liveness SDK in a narrowly permitted enrollment
   surface. Use 1:1 verification against this account, not identification across users.
4. Verify signed callbacks and retrieve the authoritative result server-side. Reject
   expired, replayed, cross-account, or client-only success claims. Bind the result
   to account ID, challenge ID, provider ID, and server timestamp.
5. Store a minimal provider reference and decision metadata. Prefer provider-managed
   encrypted templates over collecting raw palm/face images ourselves. No biometric
   material goes into reports, RAG, Groq, coding assistants, or training datasets.
6. Support withdrawal/deletion and re-enrollment. Keep biometric recovery independent
   of the biometric being recovered. Do not silently downgrade failed checks.

The application currently denies camera/microphone access. Enabling capture requires
an actual integration and a narrowly scoped policy change; no placeholder photo
upload will be presented as verified identity. New server routes belong in a dedicated
identity-provider module and must have integration tests before activation.

## Build-versus-license decision

Start by evaluating a licensed SDK. Building an independent proprietary matcher is
possible as a research project, but requires a consented training/evaluation corpus,
license review, capture-quality controls, presentation-attack testing, measured false
accept/reject rates across devices and populations, and independent assessment.
A general vision model comparing two images is not an authentication mechanism.

Immediate dependency: a chosen provider with approved use, SDK/API documentation,
sandbox credentials, and commercial terms. The user is researching providers and pricing; selection is deferred. Production
Plaid IDV has usage fees, with rates available through sales/production onboarding;
the free trial Identity product is different. See [Plaid billing](https://plaid.com/docs/account/billing/). No vendor account, contract, or paid plan
has been created or accepted on their behalf.
