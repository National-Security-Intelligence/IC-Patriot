# Chatbot and reporting guide

## Run and verify

From the repository root, use Node.js 24+ and run `npm ci`, `npm run setup`, and `npm run dev`. The local URL is http://localhost:8791. Wrangler reads `GROQ_API_KEY` from the root `.env` file. The key is not included in browser assets or tracked repository files.

`npm test` runs the Worker route and retrieval code against real in-memory SQLite with deterministic inference doubles. It covers report isolation, feedback state transitions, stale writes, concurrent generations, idempotent retries, provider failures, context limits, and citation IDs. `npm run check` validates syntax and whitespace. `npm run build` performs a Worker dry run without deployment.

The browser calls the Worker; the Worker sends the current report context and retrieved public passages to Groq. Inference is real and incurs the account's normal API usage. There is no fake-response fallback.

## Report lifecycle

1. Create a titled report. The server allocates a fresh report ID and empty conversation.
2. Interview the assistant. Each successful turn saves both messages atomically. Failed inference saves neither, so the browser retains the input for retry. A request ID prevents duplicate turns on retry.
3. Inspect the passages used by any assistant response. Each response retains full passage snapshots, source URL/hash/date, cited IDs, approved feedback used, token usage, and measured latency.
4. Generate a draft from this report's interview. Each generation creates a new revision; prior revisions remain available.
5. Edit the draft and save a correction with a reason attributed to the signed-in account. Stale revisions cannot overwrite newer versions.
6. Mark the saved draft reviewed. New interview turns or draft changes reset the status to draft. Review means a human reviewed the text; it is not legal authorization.
7. Export a JSON record containing the report, interview, draft revisions, feedback decisions, and source provenance.

## Report chronology

Open `/timeline.html` to keep a source-attributed chronology within one report. Five short steps capture an account, a full/partial/unknown date, optional supporting-record descriptions, optional interpretations/questions, and a review before saving. Short notes and spelling errors are welcome; a larger-text toggle supports reading preferences. No personal account is pre-populated. The interface and text export use report terminology: reported event, source references, and analysis/unresolved questions. This supports a chronology section for a report the participant intends to submit; it does not imply agency endorsement, establish the truth of an allegation, or submit anything to an agency.

Entries sort by the supplied date, with unknown dates last. Month/year-only and approximate dates retain their uncertainty. A date such as `2021-04` is never silently converted to April 1. The order of entries with partial dates is a presentation aid, not a claim about their exact sequence.

Corrections append a version with a required reason. Earlier wording remains available in the entry history. Stale updates are rejected. New-entry retries with the same event ID and content do not create duplicates. The form warns before discarding unsaved input or switching reports. It does not autosave unfinished entries.

`GET/POST /api/reports/:id/timeline` lists or creates entries; `PATCH /api/reports/:id/timeline/:eventId` appends a correction using the current revision. The report's JSON export includes current entries and all versions. The timeline page exports a plain-text chronology of the latest versions. Supporting-record descriptions do not upload or validate the underlying files.

Timeline entries remain outside model prompts, retrieval, shared feedback, and the report draft. Saving a timeline entry does not alter the draft's review status. The existing interview can still help with writing when the participant deliberately submits text there. Interview instructions now explicitly accept rough notes, keep questions short, preserve uncertainty, and avoid adding identities, motives, or causal links. Prompt instructions are not a guarantee of model behavior; generated wording still needs review.

Run `npm run setup` to generate local encryption keys and apply all migrations before running this version. New chronology content is encrypted at rest. Existing unowned reports remain preserved but inaccessible to new accounts. See [security and recovery](SECURITY.md).

## Feedback lifecycle

Feedback always begins as `pending`. A person can approve or reject it. Approved feedback can later be revoked; rejected/revoked entries remain in the audit history. To change rejected guidance, submit a new proposal.

- **This report:** Approved corrections are supplied only to this report. Treat corrections as attributed statements, not independently verified facts.
- **Reusable guidance:** A reviewer explicitly confirms that the text contains no report-specific facts or personal information. Approved guidance is ranked by keyword relevance for future reports within the same account. This is reusable writing/interview guidance, not a shared evidence database.

Pending, rejected, and revoked entries never enter new retrieval results. Revocation changes future requests; previously saved responses retain their historical context snapshots. Review decisions are atomic and version checked. The model cannot approve feedback or promote its own output into source evidence. Feedback does not change model weights.

## Retrieval and context

Public references use SQLite/D1 FTS5 with BM25 ranking, not embeddings. Account-scoped approved feedback is decrypted and ranked in memory; it has no plaintext FTS index. Six relevant Justice Manual passages and up to five approved reusable feedback entries are retrieved using the current question and the last two user turns. All approved report-local feedback is included for that report. Public policy and feedback stay distinct in the model's context packet.

Exact section identifiers are searchable. Interview messages receive stable labels such as S1 and S2, with their full database IDs retained in each response's metadata. Reference citations and statement labels are checked against the current context; this checks identity, not whether every claim is supported. Reviewers must still compare the wording to its source. Document text is treated as reference data, never tool instructions.

The complete current interview and current draft are supplied on each request. A conservative 100,000-character prompt budget rejects oversized reports explicitly instead of silently truncating history. Structured JSON output is returned as a complete response, with a waiting indicator; streaming is not implemented. Groq requests time out after 90 seconds. Model generation holds a report-scoped lease, allowing other reports to remain independent.

The candidate DIA OCR corpus remains excluded from live retrieval because its review flags are unresolved. Uploaded evidence, semantic search, query rewriting/reranking, PDF/Word export, and independent evaluation of retrieval quality are future milestones.

## Interview guide and separate research route

The interview now uses eight adaptive topics: purpose, direct observation versus hearsay, time/place, source provenance, reliability, alternative explanations, uncertainty, and review. It asks one main unanswered question at a time and accepts unknown/declined answers. A reported victim role is recorded as an allegation rather than confirmation that a crime occurred.

Open `/research.html` for the separate GPT-OSS research interface. `POST /api/research` accepts only a fixed topic ID (`interview`, `sources`, `writing`, or `scope`). It receives no report history, personal profile, or feedback database. Extra fields and arbitrary queries/URLs are rejected. No OSINT binaries, people-search integrations, or general shell access are installed.

The researcher attempts to retrieve the official DOJ Justice Manual introduction. It records the URL, timestamp, and source hash. If retrieval is unavailable, a visible warning identifies the dated repository snapshot and says current changes were not verified. The bundled fallback is derived from `data/corpora/justice-manual/documents/jm-1-1000-introduction.json`; preserve its provenance when updating it. A live check during development received HTTP 403 from DOJ in the Worker runtime.

The researcher also receives short attributed summaries of ICD 203 (section D.6.e, PDF pages 4–6) and the DIA style manual (printed pages 97 and 112). These selected writing passages were checked against the original PDF text; the full candidate OCR corpus remains excluded and unapproved. These sources support documentation practices, not legal authority or proof about any person.

Research output starts unreviewed and can be exported with its source record. An explicit UI action proposes the suggested questions as pending, report-local feedback; approval still occurs in the report workspace. Research results never automatically change report facts or become approved guidance.

Personal profile import is not implemented. The participant's chosen sources and specific fields must be established before adding an import path; no personal information was searched for during this change.

## Storage and deployment

The local database persists under `.wrangler/state/` and is ignored by Git. Do not delete that directory to clear a build cache: it contains report data. Use JSON exports for portable records. The seed command replaces only public reference rows, not interviews or feedback.

The application uses passkey accounts and server-enforced report ownership. Display
names remain user-chosen; passkeys do not establish a real-world identity or agency
role. Production runs at https://theintel.report with a separate D1 database and
exact HTTPS origin. Default local configuration remains loopback-only; public Worker
previews are disabled. Local reports have not been uploaded to production.

Random passkey checks appear 45–75 seconds after verification. The report stays
visible during the 30-second response window; failed, cancelled, or missed checks
end the session. Save unfinished entries regularly. These are device verification
checks, not continuous facial recognition. See [network restrictions](NETWORK-ACCESS.md)
for the currently limited Tor policy.

Production credentials are Worker secrets. See [deployment](DEPLOYMENT.md),
[API v1](API.md), and [security and recovery](SECURITY.md) for release steps, current
protections and outstanding operational work. Never put secrets in Wrangler vars,
client-side code, repository files or logs.

## Source documentation

- [Groq GPT-OSS-120B](https://console.groq.com/docs/model/openai/gpt-oss-120b)
- [Groq structured outputs](https://console.groq.com/docs/structured-outputs)
- [D1 SQL and FTS5](https://developers.cloudflare.com/d1/sql-api/sql-statements/)
- [Wrangler local secrets](https://developers.cloudflare.com/workers/local-development/environment-variables/)
