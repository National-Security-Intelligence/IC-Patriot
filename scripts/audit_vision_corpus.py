#!/usr/bin/env python3
"""Recompute OCR agreement and write a compact review queue. No text changes."""
from collections import Counter
import json
from pathlib import Path
import re
import unicodedata

from extract_vision_corpus import atomic_json, words
from project_paths import DIA_CORPUS


def normalized_words(text):
    text = ''.join(c for c in unicodedata.normalize('NFKD', text) if not unicodedata.combining(c))
    text = re.sub(r'(?<=\w)-\s*\n\s*(?=\w)', '', text)
    return words(text)


def audit(output):
    queue = []
    for path in sorted((output / 'pages').glob('*.json')):
        r = json.loads(path.read_text())
        textwords = words(r['text'])
        r['word_count'] = sum(textwords.values())
        for name, key in [('embedded', 'embedded_ocr'), ('tesseract', 'tesseract_ocr')]:
            ref = words(r[key])
            overlap = sum((ref & textwords).values())
            r['comparisons'][name] = {
                'word_count': sum(ref.values()),
                'token_recall': overlap / sum(ref.values()) if ref else None,
                'token_precision': overlap / sum(textwords.values()) if textwords else None,
                'missing_tokens': dict((ref - textwords).most_common(45)),
            }
        consensus = normalized_words(r['embedded_ocr']) & normalized_words(r['tesseract_ocr'])
        normalized = normalized_words(r['text'])
        missing = consensus - normalized
        # Avoid known broken running-header fragments. All other disagreements
        # remain suggestions for review, never automatic spelling corrections.
        missing = {w: c for w, c in missing.items()
                   if len(w) >= 4 and w not in {'uncl', 'unci', 'assif', 'assi', 'unclass', 'assifi'}
                   and not any(w in full and w != full for full in normalized)}
        r['ocr_consensus_missing_tokens'] = missing
        flags = []
        for name, comparison in r['comparisons'].items():
            if comparison['word_count'] > 40 and comparison['token_recall'] < .85:
                flags.append(name + '_disagreement')
        for marker, flag in [('[ILLEGIBLE]', 'illegible_text'), ('[REDACTED]', 'source_redaction'), ('[BLANK]', 'blank_page')]:
            if marker in r['text']:
                flags.append(flag)
        if len(textwords) < 10 and max(len(r['embedded_ocr']),len(r['tesseract_ocr'])) > 400:
            flags.append('possible_omission')
        proofread = r.get('vision_proofread', {})
        if proofread.get('unresolved'):
            flags.append('proofread_uncertainty')
        if proofread.get('rejected'):
            flags.append('unapplied_proofread_suggestions')
        if missing:
            flags.append('ocr_consensus_difference')
        r['review_flags'] = flags
        atomic_json(path, r)
        if flags:
            queue.append({'pdf_page': r['pdf_page'], 'flags': flags,
                          'ocr_consensus_missing_tokens': missing,
                          'illegible_spans': r['text'].count('[ILLEGIBLE]'),
                          'proofread_uncertainties': proofread.get('unresolved', []),
                          'note': 'OCR disagreements can be errors in either OCR or vision; inspect the PDF.'})
    atomic_json(output / 'review-queue.json', queue)
    print(json.dumps({'review_queue_pages': len(queue),
                      'consensus_difference_pages': sum(bool(q['ocr_consensus_missing_tokens']) for q in queue)}))


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, nargs='?', default=DIA_CORPUS)
    audit(parser.parse_args().output)
