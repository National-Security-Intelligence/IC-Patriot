# Development roadmap

## Completed foundation

- Preserve the two source PDFs and earlier OCR outputs.
- Extract all 237 pages from the original 2016 PDF, preserving physical page order.
- Repair interleaved spelling-list columns using separate image crops.
- Keep original model output, correction history, OCR comparisons, and unresolved review flags.
- Collect 134 public Justice Manual chapters and produce 1,718 source-linked retrieval chunks.
- Inspect OpenCowork at the pinned revision in `references/upstream.json`.

## Milestones

| Milestone | Deliverable | Exit condition |
| --- | --- | --- |
| 1. Model integration | Server-side Worker calling GPT-OSS-120B; structured responses and streaming | Repeatable integration test; custom 120b adapter support confirmed separately |
| 2. Browser workspace | OpenCowork-derived chat interface, evidence panel, report preview, saved sessions | A fictional interview can be saved and resumed |
| 3. Incident interview | Neutral questions and an editable structured incident record | Every extracted detail has a source or is labeled as an allegation, uncertainty, or unknown |
| 4. Legal research | Retrieval with section citations, source type, retrieval date, and source version | Held-out questions retrieve supporting passages and expose insufficient support |
| 5. Report templates | Versioned document profiles, letterheads, reviewer state, Word/PDF export | Layout verification and reviewer sign-off for each template |
| 6. LoRA experiment | Reviewed examples, independent evaluation set, trained compatible adapter | Demonstrated improvement against the base-model baseline |
| 7. Deployment | Authentication, workspace isolation, access controls, revision and export audits | End-to-end fictional scenario passes; hosting/data-handling requirements are resolved for intended use |

## Agency profiles

Planned profiles: FBI, DIA, NSA, HSI, CBP, Department of State, CIA, and DOJ. Each profile needs its own source-provided document templates, applicable workflow, and versioned assets. Development exports remain clearly marked as drafts. The existing DIA manual is a style reference, not evidence of agency approval for this software.

## First vertical slice

1. Choose a fictional incident and define the draft report fields.
2. Ask a short sequence of neutral questions.
3. Show the extracted answers beside the original statements and attachments.
4. Retrieve relevant policy passages with exact source references.
5. Produce a draft with unresolved questions visible.
6. Record human corrections and approval before export.

## Learning sequence

Work through one milestone at a time. Explain each command, expected output, and verification result. Start with source review and a small set of checked draft-to-revision examples. Establish a base-model evaluation before training. RAG supplies source passages; LoRA is an experiment in improving interview and writing behavior.

## Open decisions

- Confirm the custom GPT-OSS-120B adapter format and serving support on Workers AI.
- Choose a training environment after compatibility and memory requirements are established.
- Review the manual's unresolved transcription flags before approving training data.
- Select and version primary statutes, regulations, and relevant decisions separately from DOJ policy.
- Obtain the actual document templates for each intended workflow.
- Choose a license for original project code and review upstream dependencies before distribution.
