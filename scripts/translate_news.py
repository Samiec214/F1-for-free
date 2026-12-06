#!/usr/bin/env python3
"""
Tłumaczy tytuły i zajawki newsów (public/data/news.json) na polski – za darmo i offline.

Silnik: otwarty model quickmt en→pl (licencja CC BY 4.0, CTranslate2 + SentencePiece), uruchamiany
w GitHub Actions bez płatnych API. W testach FLORES-200 wypada lepiej niż NLLB-200 1.3B i dużo lepiej
niż Argos. Tłumaczymy tylko to, co nowe albo zmienione (build_news.py przenosi gotowe tłumaczenia).
Słownik F1 poprawia typowe potknięcia modelu. Gdy coś zawiedzie, zostaje oryginał po angielsku.

  python3 scripts/translate_news.py [news.json] [--show]
"""
import argparse
import json
import os
import re
import sys
import time
import urllib.request

sys.path.insert(0, os.path.dirname(__file__))
from build_news import OUT, UA, source_key  # noqa: E402

MT = 'quickmt-en-pl'
MT_REPO = 'https://huggingface.co/quickmt/quickmt-en-pl/resolve/main/'
MT_FILES = ['config.json', 'model.bin', 'source_vocabulary.json', 'target_vocabulary.json', 'src.spm.model', 'tgt.spm.model']
MT_DIR = os.environ.get('NEWS_MT_DIR', os.path.expanduser('~/.cache/pitwall/quickmt-en-pl'))
SENT_RE = re.compile(r'(?<=[.!?…])\s+(?=["“‘\'A-Z0-9])')

def download(url, path, timeout=300):
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    tmp = path + '.part'
    with urllib.request.urlopen(req, timeout=timeout) as r, open(tmp, 'wb') as f:
        while chunk := r.read(1 << 20):
            f.write(chunk)
    os.replace(tmp, path)


class QuickMT:
    """Etap 1: szybkie tłumaczenie maszynowe, zdanie po zdaniu."""

    engine = MT

    def __init__(self, path=MT_DIR):
        import ctranslate2
        import sentencepiece
        os.makedirs(path, exist_ok=True)
        for name in MT_FILES:
            if not os.path.exists(os.path.join(path, name)):
                download(MT_REPO + name, os.path.join(path, name))
        self.tr = ctranslate2.Translator(path, device='cpu', inter_threads=1, intra_threads=os.cpu_count() or 2)
        self.src = sentencepiece.SentencePieceProcessor(model_file=os.path.join(path, 'src.spm.model'))
        self.tgt = sentencepiece.SentencePieceProcessor(model_file=os.path.join(path, 'tgt.spm.model'))

    def batch(self, texts):
        sents, owner = [], []
        for i, t in enumerate(texts):
            for s in SENT_RE.split(t.strip()) if t.strip() else []:
                sents.append(s)
                owner.append(i)
        if not sents:
            return ['' for _ in texts]
        res = self.tr.translate_batch([self.src.encode(s, out_type=str) for s in sents], beam_size=5,
                                      max_batch_size=32, replace_unknowns=True)
        out = [[] for _ in texts]
        for i, r in zip(owner, res):
            out[i].append(self.tgt.decode(r.hypotheses[0]))
        return [tidy(' '.join(parts)) for parts in out]

    def translate(self, items):
        titles = self.batch([i['title'] for i in items])
        excerpts = self.batch([i.get('excerpt', '') for i in items])
        return [{'title': t, 'excerpt': e} if t else None for t, e in zip(titles, excerpts)]


def tidy(s):
    s = re.sub(r'\s+([,.;:!?…])', r'\1', s or '')
    s = re.sub(r'\s+', ' ', s).strip().strip('"')
    return s[:1].upper() + s[1:]


def done_by(item, engines):
    pl = item.get('pl')
    return bool(pl and pl.get('src') == source_key(item) and pl.get('engine') in engines)


def run_mt(items, mt):
    todo = [i for i in items if not done_by(i, (MT,))]
    for start in range(0, len(todo), 16):
        chunk = todo[start:start + 16]
        for item, pl in zip(chunk, mt.translate(chunk)):
            if pl:
                item['pl'] = {**pl, 'src': source_key(item), 'engine': MT}
    return len(todo)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('path', nargs='?', default=OUT)
    ap.add_argument('--show', action='store_true', help='wypisz porównanie tłumaczeń')
    ap.add_argument('--strict', action='store_true', help='błąd, jeśli nie wszystko przetłumaczone (CI)')
    a = ap.parse_args()
    data = json.load(open(a.path, encoding='utf-8'))
    items = data['items']
    t0 = time.monotonic()
    try:
        n = run_mt(items, QuickMT())
        print(f'quickmt: {n} przetłumaczonych w {time.monotonic() - t0:.0f} s')
    except Exception as e:
        print('quickmt niedostępny:', type(e).__name__, e)
    for i in items:  # stare lub nieaktualne przekłady (np. z Argos) – lepiej pokazać oryginał
        if not done_by(i, (MT,)):
            i.pop('pl', None)
    with open(a.path, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    done = sum(1 for i in items if i.get('pl'))
    print(f'po polsku: {done}/{len(items)} newsów')
    if a.strict and done < len(items):
        sys.exit('nie wszystkie newsy przetłumaczone')
    if a.show:
        for i in items:
            print(f"\nEN: {i['title']}\n    {i.get('excerpt', '')}")
            pl = i.get('pl') or {}
            print(f"PL: {pl.get('title')}\n    {pl.get('excerpt')}")


if __name__ == '__main__':
    main()
