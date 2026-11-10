# Processing history

The history below records work performed on November 9, 2026. Git history begins with the organized research foundation; earlier experiments are represented by retained files and logs, not fabricated commits.

1. Compared the two supplied PDFs and found missing colored text in the Safari-generated copy.
2. Selected the 237-page original 2016 PDF for extraction.
3. Ran vision transcription with page checkpoints and independent OCR comparisons.
4. Retried connection/rate-limit failures until all pages were represented.
5. Re-read spelling-list pages 178, 179, 180, 182, and 183 as separate columns.
6. Preserved direct visual corrections and targeted model proofreading in each page record.
7. Exported 237 source pages, 234 manual pages, and 233 nonblank candidate training rows.
8. Downloaded the public Justice Manual index and 134 linked chapters, retaining raw HTML and source hashes.
9. Inspected OpenCowork at the revision recorded in `references/upstream.json`.
10. Organized the project as IC Patriot and verified file checksums during relocation.

## Evidence of the work

- `reorganization.json`: before/after/final paths and checksums at relocation time. A file can appear more than once if it moved through an intermediate path. Later script and documentation edits are tracked by Git.
- `original-extraction-notes.txt`: original processing notes, retained as historical evidence. Its old paths are historical; use the current README for commands.
- `../../artifacts/logs/`: original run logs, retries, and proofreading logs.
- `../../data/corpora/dia-style-manual/pages/`: original and corrected transcripts, source hashes, layout maps, and model diagnostics.
- `../../data/corpora/justice-manual/manifest.json`: legal source provenance.

## Missing older experiments

Earlier chat inventory included `deepseek-2016-test`, `deepseek-smoke`, and an empty `moondream-2016-test` directory. These were absent before reorganization. An older Swift extraction script appeared in the earliest inventory and was already absent before the current extraction work.

No file from Trash was restored, moved, or deleted. The original PDFs, complete current page audit, retained pilot, run logs, and Justice Manual snapshots are present. The missing older experiments are not required to reproduce or inspect the current results; recovering them would be useful only for a fuller history of those earlier trials.
