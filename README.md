# IC Patriot

Source-cited incident documentation, policy research, and human-reviewed report drafting.

**Status: research foundation.** The source-processing tools and reference corpora are available. The browser application, interview workflow, agency templates, retrieval service, and LoRA adapter are planned; they have not been deployed.

## Start here

- [Development roadmap](docs/ROADMAP.md)
- [Proposed architecture](docs/ARCHITECTURE.md)
- [Data sources and quality](docs/DATA_SOURCES.md)
- [Processing history](docs/provenance/README.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)

## Available data

| Collection | Coverage | Status |
| --- | --- | --- |
| DIA style manual | 237 source PDF pages; 234 manual pages; 77,966 words | Candidate transcription, with per-page audit and correction history |
| Manual training corpus | 233 nonblank manual-page records | Review required; no records approved for training |
| DOJ Justice Manual | 134 index-linked chapters; 1,718 retrieval chunks | Public-source snapshot with section references, source URLs, HTML, and SHA-256 hashes |

The Justice Manual is DOJ policy guidance, not a complete collection of national-security statutes, regulations, or court decisions. The snapshot is not a deployed retrieval index. See [data limitations](docs/DATA_SOURCES.md).

## Repository layout

```text
scripts/                         Extraction, collection, audit, and validation tools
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

## Product direction

The first milestone is one fictional incident: a neutral chatbot interview, inspectable evidence and source references, a draft report, and explicit human review. The proposed browser interface adapts suitable OpenCowork components to Cloudflare. GPT-OSS-120B is the intended model; custom adapter compatibility and the training environment remain to be verified.

The application will keep allegations, direct observations, source-supported facts, and unknowns distinct. Agency profiles and letterhead templates are planned features and do not represent agency endorsement or operational authorization.

## Contributing and licensing

See [CONTRIBUTING.md](CONTRIBUTING.md). No open-source license has been selected for original IC Patriot code. Third-party software and source documents retain their own terms; the OpenCowork reference is MIT-licensed.
