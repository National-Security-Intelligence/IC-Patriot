#!/usr/bin/env python3
"""Validate checked-in corpus integrity without credentials or network access."""
import hashlib
from html.parser import HTMLParser
import json
import re
from urllib.parse import urlsplit, unquote

from project_paths import PROJECT_ROOT, SOURCE_PDF, DIA_CORPUS, JUSTICE_CORPUS


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def read_jsonl(path):
    return [json.loads(line) for line in path.read_text(encoding='utf-8').splitlines() if line.strip()]


def require(condition, message):
    if not condition:
        raise ValueError(message)


class Anchors(HTMLParser):
    def __init__(self):
        super().__init__()
        self.values = set()

    def handle_starttag(self, tag, attrs):
        self.values.update(value for key, value in attrs if key in {'id', 'name'} and value)


def validate_manual():
    report = read_json(DIA_CORPUS / 'report.json')
    source_hash = hashlib.sha256(SOURCE_PDF.read_bytes()).hexdigest()
    records = [read_json(p) for p in sorted((DIA_CORPUS / 'pages').glob('*.json'))]
    total = report['total_pages']
    require([r['pdf_page'] for r in records] == list(range(1, total + 1)), 'Manual page coverage is incomplete or duplicated')
    require(report['extracted_pages'] == total and not report['missing_pages'], 'Manual report shows missing pages')
    require(report['source_sha256'] == source_hash, 'Manual source hash changed')
    require(all(r['source_sha256'] == source_hash for r in records), 'A page record belongs to another source')
    pages = (DIA_CORPUS / 'all-pages.txt').read_text(encoding='utf-8').split('\f')
    require(len(pages) == total, 'Full transcript page count differs')
    require(all(text.strip() == r['text'].strip() for text, r in zip(pages, records)), 'Full transcript is stale relative to page records')
    manual = (DIA_CORPUS / 'manual.txt').read_text(encoding='utf-8').split('\f')
    require(len(manual) == total - 3, 'Manual export has the wrong release-page offset')
    require(all(text.strip() == r['text'].strip() for text, r in zip(manual, records[3:])), 'Manual page order or text differs')
    rows = read_jsonl(DIA_CORPUS / 'manual-corpus.jsonl')
    expected = [r for r in records[3:] if r['text'] != '[BLANK]']
    require([r['pdf_page'] for r in rows] == [r['pdf_page'] for r in expected], 'Training corpus page sequence differs')
    require(all(r['text'] == original['text'] for r, original in zip(rows, expected)), 'Training corpus text is stale')
    require(all(r['review_required'] and not r['training_approved'] for r in rows), 'Unreviewed candidate corpus was marked training-approved')
    for name in ['failures.json', 'proofread-failures.json']:
        require(not read_json(DIA_CORPUS / name), f'Unresolved requests in {name}')
    return {'pages': total, 'manual_pages': len(manual), 'candidate_rows': len(rows), 'words': report['words']}


def validate_justice():
    manifest = read_json(JUSTICE_CORPUS / 'manifest.json')
    docs = read_jsonl(JUSTICE_CORPUS / 'documents.jsonl')
    chunks = read_jsonl(JUSTICE_CORPUS / 'chunks.jsonl')
    require(not manifest['failures'], 'Justice Manual collection has failures')
    require(len(docs) == manifest['downloaded_chapters'] == manifest['indexed_chapter_urls'], 'Justice Manual chapter coverage differs')
    require(len(chunks) == manifest['retrieval_chunks'], 'Retrieval chunk count differs')
    require(len({c['id'] for c in chunks}) == len(chunks), 'Duplicate retrieval chunk IDs')
    by_id = {d['id']: d for d in docs}
    require(len(by_id) == len(docs), 'Duplicate source document IDs')
    anchors = {}
    for doc in docs:
        raw = (JUSTICE_CORPUS / doc['raw_file']).read_bytes()
        require(hashlib.sha256(raw).hexdigest() == doc['source_sha256'], f'Source snapshot hash differs: {doc["id"]}')
        require(read_json(JUSTICE_CORPUS / 'documents' / (doc['id'] + '.json')) == doc, f'Individual source record differs: {doc["id"]}')
        parser = Anchors()
        parser.feed(raw.decode('utf-8'))
        anchors[doc['id']] = parser.values
    for chunk in chunks:
        doc = by_id[chunk['document_id']]
        _, section_index, offset, text_hash = chunk['id'].rsplit(':', 3)
        section = doc['sections'][int(section_index)]
        words = '\n\n'.join(section['blocks']).split()
        require(chunk['text'] == ' '.join(words[int(offset):int(offset) + 600]), f'Chunk does not match its source section: {chunk["id"]}')
        require(hashlib.sha256(chunk['text'].encode()).hexdigest().startswith(text_hash), 'Chunk text hash differs')
        require(chunk['source_sha256'] == doc['source_sha256'], 'Chunk source hash differs')
        require(chunk['section_id'] == section['section_id'], 'Chunk section citation differs')
        url = urlsplit(chunk['source_url'])
        require(url.scheme == 'https' and url.hostname == 'www.justice.gov', 'Unexpected legal source host')
        require(not url.fragment or unquote(url.fragment) in anchors[doc['id']], f'Citation anchor is absent from source: {chunk["source_url"]}')
    for section_id in ['9-90.010', '9-90.020', '9-2.136']:
        require(any(c['section_id'] == section_id for c in chunks), f'Missing required section {section_id}')
    return {'chapters': len(docs), 'chunks': len(chunks)}


if __name__ == '__main__':
    results = {'manual': validate_manual(), 'justice_manual': validate_justice()}
    print(json.dumps(results, indent=2))
    print('PASS: source hashes, page order, export consistency, chunk provenance, and citation anchors.')
