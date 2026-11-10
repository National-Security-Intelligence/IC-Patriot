# Data sources and processing

Snapshot assembled November 9, 2026 (America/Detroit). Per-document retrieval timestamps are recorded in UTC.

## DIA style manual

The active source is `data/sources/dia-style-manual/DIAstyleManualIntelProd_2016.pdf`: 237 physical PDF pages, including three release-document pages and 234 manual pages. The other source PDF is retained for comparison. Visual comparison found blue abbreviation labels absent from that 234-page Safari-generated copy; it is not the active transcription source.

Current output lives in `data/corpora/dia-style-manual/`:

| File | Purpose |
| --- | --- |
| `all-pages.txt` | All 237 physical pages, separated by form-feed |
| `manual.txt` | Manual pages only, excluding the first three release-document pages |
| `manual-corpus.jsonl` | 233 nonblank candidate records with source page and review status |
| `pages/NNNN.json` | Layout, transcript, source hash, independent OCR, corrections, and diagnostics |
| `report.json` | Coverage and processing counts |
| `review-queue.json` | Remaining OCR differences and uncertainties |

All candidate rows remain `review_required=true` and `training_approved=false`. This is a plain-text export: typography such as bold and italics is not encoded. That typography can affect the meaning of style examples, so review the PDF where needed.

### Workflow

```sh
# Network/model calls for missing pages; completed pages are reused by source hash.
.venv/bin/python scripts/extract_vision_corpus.py

# Local comparison diagnostics; updates page metadata and the review queue.
.venv/bin/python scripts/audit_vision_corpus.py

# Targeted model proofreading; retains correction history.
.venv/bin/python scripts/proofread_vision_corpus.py

# Refresh diagnostics, exports, and the report after corrections.
.venv/bin/python scripts/audit_vision_corpus.py
.venv/bin/python scripts/extract_vision_corpus.py --assemble-only
python3 scripts/validate_data.py
```

The separate-column repair is specific to this manual's spelling-list layout: `scripts/fix_column_order.py`. It is not a general PDF column detector. Page records retain the original interleaved text, crop bounds, and replacement column text.

The older general OCR and two-pass vision utilities remain in `scripts/`. Prior text outputs and the retained pilot are in `data/archive/`. Logs include failed attempts and retries; final failure files are empty.

## DOJ Justice Manual

Source index: <https://www.justice.gov/jm/justice-manual>.

`data/corpora/justice-manual/` contains 134 numbered chapters linked from the public index at collection time, 1,566 extracted sections/subsections, and 1,718 retrieval chunks. Coverage is scoped to those index links; it is not a claim that every DOJ publication or linked supplement was collected.

- `raw/`: original downloaded HTML.
- `documents/` and `documents.jsonl`: structured source records.
- `chunks.jsonl`: section-linked chunks, up to 600 words with 80-word overlap within long sections.
- `manifest.json`: source URLs, hashes, retrieval dates, coverage, and limitations.

The corpus includes JM 9-90 national-security policy and JM 9-2.136 counterterrorism policy. The Justice Manual itself describes its contents as [internal DOJ guidance](https://www.justice.gov/jm/jm-1-1000-introduction). Statutes, regulations, decisions, and Criminal Resource Manual supplements need separate ingestion and source-type labels. Retrieval dates do not establish that a provision applies to a particular matter.

The chunks have not been embedded or uploaded to a vector index.

### Collector behavior

```sh
.venv/bin/python scripts/collect_justice_manual.py
python3 scripts/validate_data.py
```

The collector refreshes the index and reuses existing chapter records. **It is not an automatic legal-update monitor.** A future update workflow must create a new dated snapshot, compare changes, and retain the earlier version. Do not delete historical source files to simulate a refresh.

## Integrity versus accuracy

The offline validator checks byte hashes, page coverage/order, matching exports, source-linked chunks, and real HTML citation anchors. Those checks catch broken paths, missing files, stale exports, and damaged provenance. They do not establish that every transcription character is correct or that legal material is current, controlling, or applicable.

## Publication scope

This repository contains public reference material and processing artifacts. It contains no real incident dossiers, trained LoRA adapter, deployed retrieval service, or issued legal documents. Source documents retain their attribution and any applicable third-party terms.
