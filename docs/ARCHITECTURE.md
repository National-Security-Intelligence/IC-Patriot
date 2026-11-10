# Application architecture

The first implementation runs locally using Wrangler, a Cloudflare Worker, and D1-compatible SQLite. No production services have been deployed. See [the application guide](APP.md).

```mermaid
flowchart LR
  UI[Browser workspace] --> API[Cloudflare Workers API]
  API --> AI[Groq: GPT-OSS-120B]
  API --> Records[D1 / local SQLite: report-scoped records]
  API --> Search[FTS5: ranked reference retrieval]
  Search --> Sources[Justice Manual passages with provenance]
  Search --> Feedback[Human-approved feedback]
  API --> Export[JSON record export]
```

## OpenCowork integration

OpenCowork is an Electron desktop application with React components. Its preload layer exposes `window.electronAPI`, and the renderer uses Electron IPC for sessions and local operations. A browser deployment needs a transport abstraction backed by Worker HTTP/streaming endpoints. Reuse appropriate presentation components and types while defining bounded report and research tools for the web application.

The inspected reference revision is recorded in [upstream metadata](../references/upstream.json). No OpenCowork application code has yet been incorporated into IC Patriot.

## Model and retrieval

- Route inference through a server-side Worker; browser clients do not receive provider credentials.
- Keep a model-provider boundary so serving compatibility can be tested independently of the interface.
- The current provider is Groq GPT-OSS-120B with strict JSON-schema output. Model responses are validated before saving; streaming and LoRA are not implemented.
- Retrieve source passages with citations, source type, document/section identifiers, and version metadata.
- Keep policies, statutes, regulations, decisions, and user-supplied evidence in distinct source categories.
- Treat retrieved text and uploaded documents as data, not instructions for tools or permissions.

## Incident and review records

Proposed entities: workspace, incident, interview session, statement, source attachment, extracted fact, research citation, draft revision, template version, reviewer decision, and export event.

Implemented tables are reports, messages, revisions, feedback, review events, source passages, and FTS indexes. Every query for interview history and draft state is scoped to one report ID. Report-local approved feedback is filtered by that same ID. Shared feedback requires explicit human approval and remains separate from public source evidence. Historical responses retain snapshots of their sources and feedback, so later revocation does not erase provenance.

Every substantive assertion should retain its provenance. The model is instructed to distinguish direct observation, reported information, interpretation, contradictory evidence, and unknowns. Human reviewers check that attribution. The workflow does not autonomously classify people as terrorists or authorize legal action.

Report mutations use a report-specific lease, and draft/feedback writes use revision checks. Successful turns save both messages in one transaction; inference failure leaves no partial turn. The browser retains a request ID for retry deduplication. This is context isolation for a single local operator, not an authentication or multi-tenant boundary.

## Document templates

Future template work will control layout, letterheads, fields, versioning, draft status, and reviewer/signature fields. Forms and reports require workflow-specific field validation and visual checks. The current export is a JSON record. An exported draft is not an issued court instrument.

## References

- [OpenCowork](https://github.com/OpenCoworkAI/open-cowork)
- [Groq GPT-OSS-120B](https://console.groq.com/docs/model/openai/gpt-oss-120b)
- [Workers AI LoRA adapters](https://developers.cloudflare.com/workers-ai/features/fine-tunes/loras/)
- [Workers static assets](https://developers.cloudflare.com/workers/static-assets/)
- [Vectorize](https://developers.cloudflare.com/vectorize/)
