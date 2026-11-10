#!/usr/bin/env python3
"""Snapshot public index-linked DOJ Justice Manual chapters for cited retrieval.

This corpus contains DOJ policy, not a complete or authoritative statement of
all national-security law. Source HTML, URLs, hashes, and section IDs are retained.
"""
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import time
from urllib.parse import urljoin, urlparse

from bs4 import BeautifulSoup, Tag
import requests
from project_paths import JUSTICE_CORPUS

ROOT=JUSTICE_CORPUS
INDEX='https://www.justice.gov/jm/justice-manual'


def digest(data):return hashlib.sha256(data).hexdigest()


def render(node):
    if not isinstance(node,Tag):return str(node).strip()
    if node.name in {'script','style','hr'}:return ''
    if node.name=='table':
        return '\n'.join('\t'.join(cell.get_text(' ',strip=True) for cell in row.find_all(['td','th'],recursive=False))
                         for row in node.find_all('tr'))
    if node.name in {'ul','ol'}:
        return '\n'.join(('- ' if node.name=='ul' else str(i)+'. ')+li.get_text(' ',strip=True)
                         for i,li in enumerate(node.find_all('li',recursive=False),1))
    if node.name in {'div','section'}:
        return '\n\n'.join(text for child in node.children if (text:=render(child)))
    return node.get_text(' ',strip=True)


def collect(url):
    slug=urlparse(url).path.rsplit('/',1)[-1]
    rawpath=ROOT/'raw'/(slug+'.html')
    docpath=ROOT/'documents'/(slug+'.json')
    if docpath.exists():return json.loads(docpath.read_text())
    time.sleep(.4)
    response=requests.get(url,timeout=60,headers={'User-Agent':'Public-source research corpus snapshot; requests/2'})
    response.raise_for_status()
    raw=response.content
    soup=BeautifulSoup(raw,'html.parser')
    article=soup.select_one('article.book-page')
    body=article.select_one('.field_body') if article else None
    if body is None:raise ValueError('Chapter body not found')
    title=article.find('h1').get_text(' ',strip=True)
    sections=[]
    current={'heading':title,'section_id':None,'source_url':response.url,'blocks':[]}
    for node in body.children:
        if isinstance(node,Tag) and node.name in {'h2','h3','h4'}:
            if current['blocks']:sections.append(current)
            heading=node.get_text(' ',strip=True)
            match=re.search(r'\b\d+-\d+\.\d+\b',heading)
            anchor=node.get('id')
            a=node.find('a',attrs={'id':True}) or node.find('a',attrs={'name':True})
            if a:anchor=a.get('id') or a.get('name')
            current={'heading':heading,'section_id':match.group(0) if match else None,
                     'source_url':response.url+('#'+anchor if anchor else ''),'blocks':[]}
        else:
            text=render(node)
            if text:current['blocks'].append(text)
    if current['blocks']:sections.append(current)
    links=[{'text':a.get_text(' ',strip=True),'url':urljoin(response.url,a['href'])}
           for a in body.select('a[href]')]
    record={'id':slug,'title':title,'source_url':response.url,
            'retrieved_at_utc':datetime.now(timezone.utc).isoformat(),
            'source_type':'doj_policy','jurisdiction':'United States federal',
            'source_sha256':digest(raw),'raw_file':str(rawpath.relative_to(ROOT)),
            'http_last_modified':response.headers.get('Last-Modified'),
            'sections':sections,'outgoing_references':links,
            'text':'\n\n'.join(([title]+[render(child) for child in body.children if render(child)]))}
    rawpath.write_bytes(raw)
    docpath.write_text(json.dumps(record,ensure_ascii=False,indent=2)+'\n')
    return record


def write_jsonl(path,records):
    with path.open('w',encoding='utf-8') as f:
        for r in records:f.write(json.dumps(r,ensure_ascii=False)+'\n')


def main():
    for folder in ['raw','documents']: (ROOT/folder).mkdir(parents=True,exist_ok=True)
    response=requests.get(INDEX,timeout=60);response.raise_for_status()
    (ROOT/'raw'/'justice-manual.html').write_bytes(response.content)
    soup=BeautifulSoup(response.content,'html.parser')
    urls=sorted({urljoin(INDEX,a['href']).split('#')[0] for a in soup.select('a[href]')
                 if re.match(r'^/jm/jm-\d+-\d+',a['href'])})
    documents=[];failures=[]
    with ThreadPoolExecutor(max_workers=3) as pool:
        jobs={pool.submit(collect,u):u for u in urls}
        for i,f in enumerate(as_completed(jobs),1):
            try:
                r=f.result();documents.append(r);print(f'{i}/{len(urls)} {r["title"]}',flush=True)
            except Exception as exc:
                failures.append({'url':jobs[f],'error':str(exc)})
                print('ERROR',jobs[f],str(exc),flush=True)
    documents.sort(key=lambda r:r['id'])
    for doc in documents:
        parent_id=None
        parent_heading=None
        for section in doc['sections']:
            match=re.search(r'\b\d+-\d+\.\d+\b',section['heading'])
            if match:
                parent_id=match.group(0)
                parent_heading=section['heading']
            section['section_id']=parent_id
            section['parent_section_heading']=parent_heading
            section['source_update_notes']=re.findall(r'\[(?:updated|added|revised)[^\]]+\]',
                                                       '\n'.join(section['blocks']),flags=re.I)
        (ROOT/'documents'/(doc['id']+'.json')).write_text(json.dumps(doc,ensure_ascii=False,indent=2)+'\n')
    chunks=[]
    for doc in documents:
        for section_index,section in enumerate(doc['sections']):
            # The initial unnumbered block on sectioned chapters is usually the
            # chapter TOC. Keep it in documents, exclude it from retrieval chunks.
            if len(doc['sections'])>1 and section_index==0 and section['heading']==doc['title']:continue
            words='\n\n'.join(section['blocks']).split()
            for offset in range(0,len(words),520):
                text=' '.join(words[offset:offset+600])
                if not text:continue
                key=f'{doc["id"]}:{section_index}:{offset}:{digest(text.encode())[:12]}'
                chunks.append({'id':key,'document_id':doc['id'],'title':doc['title'],
                               'section_id':section['section_id'],'section_heading':section['heading'],
                               'parent_section_heading':section['parent_section_heading'],
                               'source_update_notes':section['source_update_notes'],
                               'text':text,'source_url':section['source_url'],
                               'retrieved_at_utc':doc['retrieved_at_utc'],
                               'source_sha256':doc['source_sha256'],'source_type':'doj_policy',
                               'word_offset_in_section':offset,'embedding_status':'not_created'})
                if offset+600>=len(words):break
    write_jsonl(ROOT/'documents.jsonl',documents)
    write_jsonl(ROOT/'chunks.jsonl',chunks)
    sources=[{k:r[k] for k in ['id','title','source_url','retrieved_at_utc','source_sha256','source_type','raw_file']}
             for r in documents]
    manifest={'index_url':INDEX,'index_sha256':digest(response.content),
              'indexed_chapter_urls':len(urls),'downloaded_chapters':len(documents),
              'section_count':sum(len(d['sections']) for d in documents),'retrieval_chunks':len(chunks),
              'failures':failures,'sources':sources,
              'scope':'Numbered chapter links present in the public Justice Manual index at retrieval time.',
              'limitations':['DOJ policy is not a comprehensive collection of statutes, regulations, or precedent.',
                            'Linked external documents and Criminal Resource Manual supplements are not downloaded.',
                            'This is a source snapshot; currency and applicability require review.',
                            'Chunks are not yet embedded or deployed to a vector index.']}
    (ROOT/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({k:manifest[k] for k in ['indexed_chapter_urls','downloaded_chapters','section_count','retrieval_chunks','failures']}))


if __name__=='__main__':main()
