#!/usr/bin/env python3
"""
Tłumaczy tytuły i zajawki newsów (public/data/news.json) na polski – za darmo i offline.

Silnik: otwarty model Argos Translate en→pl (licencja MIT/CC), uruchamiany przez
CTranslate2 (+ SentencePiece albo Moses/BPE – zależnie od paczki), bez żadnych płatnych API. Tłumaczymy tylko to, co jest
nowe albo zmienione – gotowe tłumaczenia build_news.py przenosi z poprzedniej publikacji.
Jeśli cokolwiek pójdzie nie tak, newsy zostają po angielsku (strona pokazuje oryginał).

  python3 scripts/translate_news.py [news.json] [--model DIR] [--limit N]
"""
import argparse
import glob
import io
import json
import os
import re
import sys
import urllib.request
import zipfile

sys.path.insert(0, os.path.dirname(__file__))
from build_news import OUT, UA, source_key  # noqa: E402

MODEL_URL = 'https://argos-net.com/v1/translate-en_pl-1_9.argosmodel'
MODEL_DIR = os.environ.get('NEWS_MODEL_DIR', os.path.expanduser('~/.cache/pitwall/argos-en-pl-1_9'))
SENT_RE = re.compile(r'(?<=[.!?…])\s+(?=["“‘\'A-Z0-9])')

def ensure_model(path):
    if not glob.glob(os.path.join(path, '**', 'model.bin'), recursive=True):
        os.makedirs(path, exist_ok=True)
        req = urllib.request.Request(MODEL_URL, headers={'User-Agent': UA})
        with urllib.request.urlopen(req, timeout=180) as r:
            zipfile.ZipFile(io.BytesIO(r.read())).extractall(path)
    model = os.path.dirname(glob.glob(os.path.join(path, '**', 'model.bin'), recursive=True)[0])
    root = os.path.dirname(model)
    for name in ('sentencepiece.model', 'bpe.model'):
        if os.path.exists(os.path.join(root, name)):
            return model, os.path.join(root, name)
    raise FileNotFoundError(f'brak tokenizera w paczce: {sorted(os.listdir(root))}')


class SentencePiece:
    def __init__(self, file):
        import sentencepiece
        self.sp = sentencepiece.SentencePieceProcessor(model_file=file)

    def encode(self, s):
        return self.sp.encode(s)

    def decode(self, tokens):
        return self.sp.decode(tokens)


class MosesBPE:
    """Tokenizacja jak w Argos Translate dla paczek z bpe.model (Moses + subword-nmt)."""

    def __init__(self, file):
        from sacremoses import MosesDetokenizer, MosesPunctNormalizer, MosesTokenizer
        from subword_nmt.apply_bpe import BPE
        self.norm, self.tok, self.detok = MosesPunctNormalizer(lang='en'), MosesTokenizer('en'), MosesDetokenizer('pl')
        with open(file, encoding='utf-8') as f:
            self.bpe = BPE(f)

    def encode(self, s):
        words = ' '.join(self.tok.tokenize(self.norm.normalize(s), escape=False))
        return self.bpe.segment_tokens(words.strip().split(' '))

    def decode(self, tokens):
        return self.detok.detokenize(' '.join(tokens).replace('@@ ', '').split(' '))


class Translator:
    def __init__(self, path):
        import ctranslate2
        model, tok = ensure_model(path)
        self.tr = ctranslate2.Translator(model, device='cpu', inter_threads=2, intra_threads=2)
        self.sp = SentencePiece(tok) if tok.endswith('sentencepiece.model') else MosesBPE(tok)

    def batch(self, texts):
        """Tłumaczy listę tekstów (zdanie po zdaniu), zachowując kolejność."""
        sents, owner = [], []
        for i, t in enumerate(texts):
            for s in SENT_RE.split(t.strip()) if t.strip() else []:
                sents.append(s)
                owner.append(i)
        if not sents:
            return ['' for _ in texts]
        res = self.tr.translate_batch([self.sp.encode(s) for s in sents], beam_size=4,
                                      max_batch_size=32, replace_unknowns=True, length_penalty=0.2)
        out = [[] for _ in texts]
        for i, r in zip(owner, res):
            out[i].append(self.sp.decode(r.hypotheses[0]))
        return [polish(' '.join(parts)) for parts in out]


def polish(s):
    s = re.sub(r'\s+([,.;:!?…])', r'\1', s)
    s = re.sub(r'\s+', ' ', s).strip()
    return s[:1].upper() + s[1:]


def translate_items(items, translator, limit=None):
    todo = [i for i in items if not (i.get('pl') and i['pl'].get('src') == source_key(i))]
    if limit:
        todo = todo[:limit]
    for start in range(0, len(todo), 16):
        chunk = todo[start:start + 16]
        titles = translator.batch([i['title'] for i in chunk])
        excerpts = translator.batch([i.get('excerpt', '') for i in chunk])
        for item, t, e in zip(chunk, titles, excerpts):
            if t:
                item['pl'] = {'title': t, 'excerpt': e, 'src': source_key(item)}
    return len(todo)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('path', nargs='?', default=OUT)
    ap.add_argument('--model', default=MODEL_DIR)
    ap.add_argument('--limit', type=int)
    ap.add_argument('--show', action='store_true', help='wypisz przykładowe tłumaczenia')
    a = ap.parse_args()
    data = json.load(open(a.path, encoding='utf-8'))
    n = translate_items(data['items'], Translator(a.model), a.limit)
    with open(a.path, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    done = sum(1 for i in data['items'] if i.get('pl'))
    print(f'tłumaczenia: {n} nowych, {done}/{len(data["items"])} newsów po polsku')
    if a.show:
        for i in data['items'][:a.limit or 8]:
            print('-', i['title'], '\n  →', i.get('pl', {}).get('title'), '\n  →', i.get('pl', {}).get('excerpt'))


if __name__ == '__main__':
    main()
