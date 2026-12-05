#!/usr/bin/env python3
"""
Zdjęcia kierowców z Wikipedii / Wikimedia Commons (tylko wolne licencje), wybierane przy budowie strony.

Dla każdego kierowcy z public/data/drivers/ szuka artykułu w angielskiej Wikipedii, bierze jego
główne zdjęcie (PageImages, `pilicense=free`) oraz autora i licencję z Commons. Wynik:
public/data/photos.json  { driverId: { title, src, w, h, file, artist, license, licenseUrl } }

Błąd sieci nie przerywa budowy strony – wtedy zostają inicjały zamiast zdjęć.
"""
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

API = 'https://en.wikipedia.org/w/api.php'
UA = 'PitWall-F1-fan-app-build/1.0 (static site build; contact via GitHub)'
DATA = os.path.join(os.path.dirname(__file__), '..', 'public', 'data')
RACING = re.compile(r'(racing|racecar|race car|motor|rally|Formula|sports car)[\w -]{0,20}driver|Formula One|Formula 1|Grand Prix', re.I)
SIZE = 960


def get(params, tries=4):
    qs = urllib.parse.urlencode({'format': 'json', 'formatversion': '2', 'maxlag': '5', **params})
    for i in range(tries):
        try:
            req = urllib.request.Request(f'{API}?{qs}', headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=60) as r:
                data = json.load(r)
            if 'error' in data and data['error'].get('code') == 'maxlag':
                raise RuntimeError('maxlag')
            return data
        except Exception as e:  # noqa: BLE001
            if i == tries - 1:
                raise
            print(f'  ponawiam ({e})', file=sys.stderr)
            time.sleep(3 * (i + 1))


def chunks(xs, n):
    for i in range(0, len(xs), n):
        yield xs[i:i + n]


def lookup(titles):
    """Strony dla tytułów (z przekierowaniami): tytuł wejściowy -> strona."""
    out = {}
    for part in chunks(titles, 50):
        d = get({
            'action': 'query', 'titles': '|'.join(part), 'redirects': '1',
            'prop': 'pageimages|pageprops|description', 'piprop': 'thumbnail|name|original',
            'pithumbsize': str(SIZE), 'pilicense': 'free', 'ppprop': 'disambiguation',
        })
        q = d.get('query', {})
        alias = {}
        for k in ('normalized', 'redirects'):
            for m in q.get(k, []):
                alias[m['from']] = m['to']
        pages = {p['title']: p for p in q.get('pages', [])}
        for t in part:
            final = t
            while final in alias:
                final = alias[final]
            if final in pages:
                out[t] = pages[final]
        time.sleep(0.5)
    return out


def ok(page, family):
    return (
        page and not page.get('missing') and 'disambiguation' not in page.get('pageprops', {})
        and RACING.search(page.get('description') or '')
    )


def search(name, family):
    d = get({'action': 'query', 'list': 'search', 'srsearch': f'{name} racing driver', 'srlimit': '5'})
    for r in d.get('query', {}).get('search', []):
        snippet = re.sub(r'<[^>]+>', '', r.get('snippet', ''))
        if family.lower() in r['title'].lower() and RACING.search(snippet):
            return r['title']
    return None


def strip_html(s):
    s = re.sub(r'<[^>]+>', '', s or '')
    return re.sub(r'\s+', ' ', s).strip()


def main():
    ddir = os.path.join(DATA, 'drivers')
    drivers = {}
    for f in sorted(os.listdir(ddir)):
        d = json.load(open(os.path.join(ddir, f), encoding='utf-8'))['Driver']
        drivers[d['driverId']] = (f"{d['givenName']} {d['familyName']}", d['familyName'])

    names = {did: n for did, (n, _) in drivers.items()}
    pages = lookup(sorted(set(names.values())))
    title_of = {}
    misses = []
    for did, (name, family) in drivers.items():
        p = pages.get(name)
        if ok(p, family):
            title_of[did] = p['title']
        else:
            misses.append(did)
    print(f'Wikipedia: {len(title_of)} trafionych wprost, {len(misses)} do wyszukania')
    for did in misses:
        name, family = drivers[did]
        try:
            t = search(name, family)
        except Exception as e:  # noqa: BLE001
            print(f'  wyszukiwanie {name}: {e}', file=sys.stderr)
            t = None
        if t:
            title_of[did] = t
        time.sleep(0.3)
    found = lookup(sorted(set(title_of.values())))

    photos = {}
    files = {}
    for did, t in title_of.items():
        p = found.get(t)
        if not p:
            continue
        entry = {'title': p['title']}
        th = p.get('thumbnail')
        if th:
            entry.update({'src': th['source'], 'w': th.get('width'), 'h': th.get('height'), 'file': p.get('pageimage')})
            files.setdefault(p.get('pageimage'), []).append(did)
        photos[did] = entry

    # Autor i licencja każdego zdjęcia (Commons extmetadata).
    for part in chunks([f for f in files if f], 50):
        d = get({
            'action': 'query', 'titles': '|'.join('File:' + f for f in part), 'prop': 'imageinfo',
            'iiprop': 'extmetadata', 'iiextmetadatafilter': 'Artist|LicenseShortName|LicenseUrl',
        })
        q = d.get('query', {})
        alias = {m['from']: m['to'] for m in q.get('normalized', [])}
        by_title = {p['title']: p for p in q.get('pages', [])}
        for f in part:
            t = 'File:' + f
            p = by_title.get(alias.get(t, t)) or by_title.get(t)
            meta = ((p or {}).get('imageinfo') or [{}])[0].get('extmetadata', {})
            for did in files[f]:
                photos[did]['artist'] = strip_html(meta.get('Artist', {}).get('value'))[:120]
                photos[did]['license'] = strip_html(meta.get('LicenseShortName', {}).get('value'))
                photos[did]['licenseUrl'] = meta.get('LicenseUrl', {}).get('value', '')
        time.sleep(0.5)

    with open(os.path.join(DATA, 'photos.json'), 'w', encoding='utf-8') as f:
        json.dump(photos, f, ensure_ascii=False, separators=(',', ':'))
    with_photo = sum(1 for p in photos.values() if p.get('src'))
    print(f'OK: {len(photos)}/{len(drivers)} kierowców z artykułem, {with_photo} ze zdjęciem')
    for did in ['lewis_hamilton', 'george_russell', 'juan_manuel_fangio', 'carlos_sainz_jr', 'robert_kubica']:
        print(' ', did, '→', photos.get(did, {}).get('title'), '|', (photos.get(did, {}).get('src') or '')[-60:], '|', photos.get(did, {}).get('license'))


if __name__ == '__main__':
    try:
        main()
    except Exception as e:  # noqa: BLE001
        # Zdjęcia są dodatkiem – brak sieci nie może zablokować publikacji wyników.
        print(f'UWAGA: zdjęcia pominięte ({e})', file=sys.stderr)
        if not os.path.exists(os.path.join(DATA, 'photos.json')):
            with open(os.path.join(DATA, 'photos.json'), 'w') as f:
                f.write('{}')
