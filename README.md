# IC Patriot

Source-cited incident documentation, policy research, and human-reviewed report drafting.

## Owner's account and video commentary

Tim Astras describes the video as **“The truth about DOJ, local courts, and the
criminal justice system.”** It presents his personal account and opinions.

- [Tim Astras on LinkedIn](https://www.linkedin.com/in/timastras)
- [Tim Astras on X (@tim62646)](https://x.com/tim62646)
- [Watch the video on X](https://x.com/tim62646/status/2128265813656277309)
- [Download the 1080p video](unclassified/NatSecIntel-Upright-Studio.mp4)
  (approximately 976 MB; stored with Git LFS).

Astras reports filing **three whistleblower complaints with DOJ** and **25 IC3
reports with the FBI**, and reports receiving no response. Submission receipts,
case numbers, and agency correspondence have not been supplied here for
independent review.

He also requests investigation into his concerns about alleged CIA/FBI activity,
his own safety, and Jeffrey Epstein's death. These are attributed concerns and
allegations, not independently verified findings; this repository does not
establish the existence of a secret program, his involvement in one, or a causal
connection to Epstein's death.

To download the video with a clone, install Git LFS and run `git lfs pull`.

**Status: initial Cloudflare release, with a local development environment.** A browser chatbot uses Groq GPT-OSS-120B, ranked full-text retrieval over 1,718 Justice Manual passages, separate report histories, versioned drafts, and human-reviewed feedback. Passkey accounts, recovery codes, private ownership, explicit snapshot sharing, and ML-KEM-768 report encryption are implemented. The versioned API supports scoped account tokens. Independent security review, semantic retrieval, agency templates, and LoRA training remain future work.

## Use the application

Production: [theintel.report](https://theintel.report/signin). Create a passkey account
and save recovery codes. Browser sessions request a passkey re-check approximately
once per minute; a failed, cancelled, or missed check signs out the session. Palm/face
enrollment is not enabled; provider research is recorded in [the decision note](docs/decisions/biometric-enrollment.md).

Integrations: [API documentation](https://theintel.report/api-docs), [OpenAPI](https://theintel.report/openapi.json), and [deployment guide](docs/DEPLOYMENT.md).

## Run the chatbot locally

Use Node.js 24 or newer. Keep `GROQ_API_KEY` in the ignored root `.env` file; Wrangler loads it for local development.

```sh
npm ci
npm run setup
npm run dev
```

Open **http://localhost:8791/signin**. Create a passkey account and save its recovery codes outside the repository. Then create a report, interview the assistant, inspect retrieved passages, and generate a draft. Review actions are attributed to the signed-in account. Proposed feedback must be approved before retrieval can use it; reusable guidance stays within your account. Sharing requires an explicit recipient and snapshot preview.

Use **Research standards** in the header for a separate GPT-OSS research route. It researches fixed documentation topics using public references, shows live-versus-snapshot provenance, and can submit suggested questions to a report's pending feedback queue. It does not receive report histories or personal profiles.

`npm run setup` generates local encryption keys, migrates, and indexes the local database; rerunning it refreshes public reference passages without changing reports or feedback. Local records live in ignored `.wrangler/state/`. Export records from the app to preserve their interviews, revisions, source snapshots, and review decisions.

Back up the generated `REPORT_KEM_KEYS` keyring securely: losing it makes encrypted reports unreadable. Older local reports remain preserved but unassigned; they are not automatically claimed by new accounts. See [security and recovery](docs/SECURITY.md).

See the [application guide](docs/APP.md) for behavior, limits, testing, and the deployment workflow. The default development configuration rejects non-loopback hosts; the production environment binds the exact HTTPS origin.

## Start here

- [OpenCode development setup](docs/OPENCODE.md)
- [Account privacy and security](docs/SECURITY.md)
- [Development roadmap](docs/ROADMAP.md)
- [Proposed architecture](docs/ARCHITECTURE.md)
- [Data sources and quality](docs/DATA_SOURCES.md)
- [Processing history](docs/provenance/README.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)

## Available data

| Collection             | Coverage                                             | Status                                                                                |
| ---------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------- |
| DIA style manual       | 237 source PDF pages; 234 manual pages; 77,966 words | Candidate transcription, with per-page audit and correction history                   |
| Manual training corpus | 233 nonblank manual-page records                     | Review required; no records approved for training                                     |
| DOJ Justice Manual     | 134 index-linked chapters; 1,718 retrieval chunks    | Public-source snapshot with section references, source URLs, HTML, and SHA-256 hashes |

The Justice Manual is DOJ policy guidance, not a complete collection of national-security statutes, regulations, or court decisions. The snapshot is indexed locally for full-text retrieval; it is not a hosted vector index. See [data limitations](docs/DATA_SOURCES.md).

## Repository layout

```text
scripts/                         Extraction, collection, audit, and validation tools
app/server/                      Worker API, Groq inference, and ranked retrieval
app/public/                      Browser report workspace
app/migrations/                  D1/SQLite schema
app/tests/                       Isolation and review workflow tests
docs/                            Architecture, roadmap, and provenance
data/sources/dia-style-manual/    Original PDFs, retained unchanged
data/corpora/dia-style-manual/    Current text, page records, and review queue
data/corpora/justice-manual/      Source snapshots, sections, and retrieval chunks
data/archive/                    Earlier OCR and vision experiments
artifacts/logs/                  Processing logs, including retries and failures
artifacts/previews/              Local generated images (not tracked)
references/                      Upstream reference metadata; local clone is not tracked
```

## Verify the existing data

Python 3.12 is recommended. The integrity check uses only Python's standard library and does not access the network:

```sh
python3 scripts/validate_data.py
```

It checks source hashes, complete page coverage, transcript order, export consistency, legal-source chunk provenance, and citation anchors. It does **not** certify transcription accuracy or legal applicability.

## Set up the processing tools

```sh
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -r requirements.txt
```

Vision extraction also needs Tesseract and an authenticated Cloudflare Wrangler session. The legacy OCR utility additionally needs Poppler (`pdfinfo`, `pdftoppm`). Cloudflare inference calls may incur usage charges. Credentials are read through Wrangler and are not stored in this repository.

Rebuild exports from existing page records, without model calls:

```sh
.venv/bin/python scripts/extract_vision_corpus.py --assemble-only
.venv/bin/python scripts/validate_data.py
```

Other processing commands and their effects are documented in [data sources](docs/DATA_SOURCES.md).

## Local credentials

`GROQ_API_KEY` is configured locally in the ignored `.env` file. Keep credential values out of tracked files, logs, and browser code. `.env` variants (except a placeholder-only `.env.example`) and Wrangler `.dev.vars` files are ignored by Git.

The production Worker uses `GROQ_API_KEY` as an encrypted Cloudflare Worker secret, read only in server-side code. Do not put its value in Wrangler configuration or plain-text variables.

## Product direction

The first implementation supports a fictional incident interview, inspectable references, draft revisions, and human review using Groq GPT-OSS-120B. The browser interface is original code; OpenCowork integration remains planned. Model weights do not change when feedback is approved: approved guidance enters retrieval context. LoRA is a separate future experiment.

The application will keep allegations, direct observations, source-supported facts, and unknowns distinct. Agency profiles and letterhead templates are planned features and do not represent agency endorsement or operational authorization.

## Contributing and licensing

See [CONTRIBUTING.md](CONTRIBUTING.md). No open-source license has been selected for original IC Patriot code. Third-party software and source documents retain their own terms; the OpenCowork reference is MIT-licensed.

Network access: production rejects Cloudflare-detected Tor traffic. Broader
VPN/proxy blocking is pending provider selection; see [network policy](docs/NETWORK-ACCESS.md).
