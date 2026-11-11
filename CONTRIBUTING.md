# Contributing

1. Use a short-lived branch and keep changes focused.
2. Preserve source documents and provenance. Do not silently replace historical snapshots.
3. Keep credentials, local environments, generated previews, and personal case information out of commits.
4. Run `python3 scripts/validate_data.py` after corpus or path changes.
5. Run `.venv/bin/python -m compileall -q scripts` after Python changes.
6. Describe behavior changes, validation, and remaining limitations in the pull request.

For application changes, run `npm run check`, `npm test`, and `npm run build`.
Authentication, sharing, and encryption changes require negative-path tests with
synthetic credentials and fictional records. See [AGENTS.md](AGENTS.md) and the
[OpenCode setup](docs/OPENCODE.md) for the development workflow.

Transcription corrections must retain the original text, the corrected text, the source page, and the basis for the change. Automated agreement or proofreading does not constitute human approval for training.

The offline check does not call a model or download sources. Commands that extract, proofread, or refresh sources can perform network operations; consult `docs/DATA_SOURCES.md` before running them.
