"""Repository paths shared by the extraction tools."""
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
SOURCE_PDF = PROJECT_ROOT / 'data/sources/dia-style-manual/DIAstyleManualIntelProd_2016.pdf'
DIA_CORPUS = PROJECT_ROOT / 'data/corpora/dia-style-manual'
JUSTICE_CORPUS = PROJECT_ROOT / 'data/corpora/justice-manual'
