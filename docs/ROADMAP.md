# Development roadmap

## Completed foundation

- Preserve the two source PDFs and earlier OCR outputs.
- Extract all 237 pages from the original 2016 PDF, preserving physical page order.
- Repair interleaved spelling-list columns using separate image crops.
- Keep original model output, correction history, OCR comparisons, and unresolved review flags.
- Collect 134 public Justice Manual chapters and produce 1,718 source-linked retrieval chunks.
- Inspect OpenCowork at the pinned revision in `references/upstream.json`.
- Build a local Worker/browser chatbot using Groq GPT-OSS-120B, 1,718 indexed policy passages, independent report histories, versioned drafts, and explicit feedback approval/rejection/revocation.
- Verify report isolation, concurrency, retries, draft revision checks, and feedback retrieval gates with automated SQLite-backed tests.

## Milestones

| Milestone | Deliverable | Exit condition |
| --- | --- | --- |
| 1. Model integration | Implemented: local Worker calling Groq GPT-OSS-120B with validated structured responses | Live fictional interview; streaming deferred |
| 2. Browser workspace | Implemented: original browser chat, source panel, editable draft, saved reports | A fictional interview can be saved and resumed; OpenCowork integration remains planned |
| 3. Incident interview | Neutral questions and an editable structured incident record | Every extracted detail has a source or is labeled as an allegation, uncertainty, or unknown |
| 4. Legal research | Implemented baseline: FTS5 retrieval with section citations, source type, retrieval date, and source version | Next: held-out retrieval evaluation, semantic search, additional primary sources |
| 4a. Feedback | Implemented: pending/approved/rejected/revoked feedback with report-local or reusable scope | Only approved relevant guidance reaches future requests; authenticated reviewers are deferred to security work |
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

- Evaluate whether LoRA improves on the Groq + retrieval baseline before choosing an adapter host.
- Choose a training environment after compatibility and memory requirements are established.
- Review the manual's unresolved transcription flags before approving training data.
- Select and version primary statutes, regulations, and relevant decisions separately from DOJ policy.
- Obtain the actual document templates for each intended workflow.
- Choose a license for original project code and review upstream dependencies before distribution.
