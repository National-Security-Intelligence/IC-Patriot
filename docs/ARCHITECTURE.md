# Proposed architecture

This is a design, not a description of deployed services.

```mermaid
flowchart LR
  UI[Browser workspace] --> API[Cloudflare Workers API]
  API --> AI[Workers AI: GPT-OSS-120B]
  API --> Records[D1: structured records and review state]
  API --> Files[R2: documents and source snapshots]
  API --> Search[Vectorize: retrieval index]
  Search --> Sources[Versioned source passages]
  API --> Export[Document rendering and export]
```

## OpenCowork integration

OpenCowork is an Electron desktop application with React components. Its preload layer exposes `window.electronAPI`, and the renderer uses Electron IPC for sessions and local operations. A browser deployment needs a transport abstraction backed by Worker HTTP/streaming endpoints. Reuse appropriate presentation components and types while defining bounded report and research tools for the web application.

The inspected reference revision is recorded in [upstream metadata](../references/upstream.json). No OpenCowork application code has yet been incorporated into IC Patriot.

## Model and retrieval

- Route inference through a server-side Worker; browser clients do not receive provider credentials.
- Keep a model-provider boundary so serving compatibility can be tested independently of the interface.
- Treat custom GPT-OSS-120B LoRA support as an integration check. The current Cloudflare model catalog confirms the base model; documented adapter upload workflows do not by themselves prove compatibility with a particular trained adapter.
- Retrieve source passages with citations, source type, document/section identifiers, and version metadata.
- Keep policies, statutes, regulations, decisions, and user-supplied evidence in distinct source categories.
- Treat retrieved text and uploaded documents as data, not instructions for tools or permissions.

## Incident and review records

Proposed entities: workspace, incident, interview session, statement, source attachment, extracted fact, research citation, draft revision, template version, reviewer decision, and export event.

Every substantive assertion should retain its provenance. Store direct observation, reported information, interpretation, contradictory evidence, and unknowns distinctly. The workflow supports documentation and human review; it does not autonomously classify people as terrorists or authorize legal action.

## Document templates

The template engine controls layout, letterheads, fields, versioning, draft status, and reviewer/signature fields. Forms and reports require workflow-specific field validation and visual checks. An exported draft is not an issued court instrument.

## References

- [OpenCowork](https://github.com/OpenCoworkAI/open-cowork)
- [Workers AI GPT-OSS-120B](https://developers.cloudflare.com/workers-ai/models/gpt-oss-120b/)
- [Workers AI LoRA adapters](https://developers.cloudflare.com/workers-ai/features/fine-tunes/loras/)
- [Workers static assets](https://developers.cloudflare.com/workers/static-assets/)
- [Vectorize](https://developers.cloudflare.com/vectorize/)
