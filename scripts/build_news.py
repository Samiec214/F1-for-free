#!/usr/bin/env python3
"""
Buduje public/data/news.json z oficjalnych kanałów RSS serwisów F1.

Zapisujemy tylko to, co wydawcy sami udostępniają w RSS: tytuł, link do artykułu,
datę i krótki zajawkowy fragment (do ~240 znaków) – pełne teksty czyta się u źródła.
Wcześniejsze newsy dociągamy z opublikowanej strony, więc lista nie znika,
gdy któryś kanał chwilowo nie działa.

  python3 scripts/build_news.py                 # pobiera kanały
  python3 scripts/build_news.py --fixtures DIR [--out PLIK]  # test na plikach lokalnych (CI)
"""
import email.utils
import hashlib
import html
import json
import os
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone

OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'data', 'news.json')
PREVIOUS = 'https://samiec214.github.io/F1-for-free/data/news.json'
UA = 'Mozilla/5.0 (compatible; PitWall/1.0; +https://samiec214.github.io/F1-for-free/)'

FEEDS = [
    {'id': 'f1', 'name': 'Formula1.com', 'url': 'https://www.formula1.com/en/latest/all.xml'},
    {'id': 'autosport', 'name': 'Autosport', 'url': 'https://www.autosport.com/rss/f1/news/'},
    {'id': 'therace', 'name': 'The Race', 'url': 'https://the-race.com/category/formula-1/feed/'},
    {'id': 'racefans', 'name': 'RaceFans', 'url': 'https://www.racefans.net/feed/'},
    {'id': 'bbc', 'name': 'BBC Sport', 'url': 'https://feeds.bbci.co.uk/sport/formula1/rss.xml'},
]

KEEP_DAYS = 7
MAX_ITEMS = 100  # na stronie widać z tego tylko ważne (ocena „imp” z translate_news.py); tylko najważniejsze: ten sam temat z kilku serwisów łączymy w jeden news (patrz stories())
STORY_HOURS = 48
# Galerie, przeglądy linków, sprzedaż biletów i inne mało ważne wpisy pomijamy.
MINOR_RE = re.compile(r"^(pictures|gallery|in pictures|social media|spotlight|quiz)\b|\b(presale|tickets?|f1® the show|"
                      r"best images|best photos|wallpapers?|merch\w*|giveaway)\b", re.I)
STOP = set('the a an and or of to in on at for with from by as is are was be has have his her their its after before over '
           'into about vs v f1 formula one 1 grand prix gp new says say said will could would can why how what who '
           'season race'.split())
EXCERPT = 240

# Kategorie po słowach kluczowych (tytuł + zajawka). Kolejność = priorytet przy wyborze głównej.
CATEGORIES = [
    ('transfery', 'Transfery i kontrakty', r"\b(sign(s|ed|ing)?(?! off)|contract|deal|extension|extends?|seat|line-?up|joins?|joining|replace[sd]?|replacement|move to|switch(es)? to|leav(e|es|ing)|depart(s|ure)?|announce[sd]? .{0,30}(driver|partner)|reserve driver|rookie|sacked|axed|dropped)\b"),
    ('fia', 'FIA i przepisy', r"\b(fia|steward(s)?|penalt(y|ies)|investigation|disqualif\w*|appeal|protest|regulations?|rules?|budget cap|cost cap|breach|sanction|reprimand|grid drop)\b"),
    ('zespoly', 'Zespoły i technika', r"\b(team principal|upgrade[sd]?|power ?unit|engine|chassis|aero\w*|floor|wing|livery|launch|wind tunnel|technical director|car|factory|sponsor\w*|title partner|ownership|takeover|budget)\b"),
    ('wyscigi', 'Wyścigi', r"\b(grand prix|gp|race|qualifying|sprint|practice|fp[123]|pole|podium|win(s|ner)?|victory|result|lap|strategy|crash)\b"),
    ('kalendarz', 'Kalendarz', r"\b(calendar|venue|host(s|ing)?|circuit|track|returns? to)\b"),
]
CAT_RE = [(cid, name, re.compile(rx, re.I)) for cid, name, rx in CATEGORIES]
# Nie-F1 (np. ogólne kanały) i treści sponsorowane / bukmacherskie odrzucamy.
SKIP_RE = re.compile(r"\b(betting|bet builder|odds|tips|predictions?|motogp|indycar|nascar|formula e|wec|le mans|wrc|podcast|quiz|competition|win a)\b", re.I)
F1_RE = re.compile(r"\b(f1|formula 1|formula one|grand prix|gp)\b", re.I)


def text(el, *names):
    for n in names:
        found = el.find(n)
        if found is not None and (found.text or '').strip():
            return found.text.strip()
        if found is not None and found.get('href'):
            return found.get('href')
    return ''


def clean(s):
    s = re.sub(r'<[^>]+>', ' ', s or '')
    s = html.unescape(s)
    s = re.sub(r'\s+', ' ', s).strip()
    s = re.sub(r'\s*(Keep reading|Read more|Continue reading|The post .* appeared first on .*)\W*$', '', s, flags=re.I)
    return s


def strip_suffix(title):
    """„Tytuł | Formula 1”, „Tytuł | Brief” – dopiski działu/serwisu po kresce zbędne w nagłówku."""
    return re.sub(r'(?:\s+\|\s+[^|]{1,60})+$', '', title).strip() or title


def excerpt(s):
    s = clean(s)
    if len(s) <= EXCERPT:
        return s
    cut = s[:EXCERPT].rsplit(' ', 1)[0].rstrip(',;:-–')
    return cut + '…'


def parse_date(s):
    if not s:
        return None
    try:
        d = email.utils.parsedate_to_datetime(s)
    except (TypeError, ValueError):
        try:
            d = datetime.fromisoformat(s.replace('Z', '+00:00'))
        except ValueError:
            return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    return d.astimezone(timezone.utc)


def source_key(item):
    """Krótki odcisk oryginału – po zmianie tytułu lub zajawki tłumaczymy od nowa."""
    return hashlib.sha1(f"{item['title']}\n{item.get('excerpt', '')}".encode()).hexdigest()[:12]


def norm_title(t):
    return re.sub(r'[^a-z0-9]+', ' ', t.lower()).strip()


MEDIA = '{http://search.yahoo.com/mrss/}'
IMG_RE = re.compile(r'<img[^>]+src=["\'](https://[^"\']+)["\']', re.I)


def image_of(it, desc_raw):
    """Miniatura, którą wydawca sam dołącza do wpisu RSS (media:thumbnail/content, enclosure albo <img>)."""
    cands = []
    for el in it.iter():
        tag = el.tag if isinstance(el.tag, str) else ''
        if tag in (f'{MEDIA}thumbnail', f'{MEDIA}content') and el.get('url'):
            if tag.endswith('content') and el.get('medium', 'image') != 'image' and not (el.get('type') or '').startswith('image'):
                continue
            cands.append((int(el.get('width') or 0), el.get('url')))
        elif tag == 'enclosure' and (el.get('type') or '').startswith('image') and el.get('url'):
            cands.append((0, el.get('url')))
    if not cands:
        m = IMG_RE.search(desc_raw or '')
        if m:
            cands.append((0, html.unescape(m.group(1))))
    cands = [(w, u.replace('http://', 'https://', 1)) for w, u in cands if u.startswith(('https://', 'http://'))]
    if not cands:
        return None
    # największa sensowna miniatura (do ~1000 px), inaczej pierwsza
    fit = [c for c in cands if c[0] <= 1100]
    return max(fit or cands, key=lambda c: c[0])[1]


def parse_feed(xml_bytes, feed):
    root = ET.fromstring(xml_bytes)
    atom = '{http://www.w3.org/2005/Atom}'
    items = root.findall('./channel/item') or root.findall(f'{atom}entry')
    out = []
    for it in items:
        title = strip_suffix(clean(text(it, 'title', f'{atom}title')))
        link = text(it, 'link', f'{atom}link', 'guid')
        if not title or not link.startswith('http'):
            continue
        desc = text(it, 'description', f'{atom}summary', f'{atom}content')
        encoded = text(it, '{http://purl.org/rss/1.0/modules/content/}encoded')
        date = parse_date(text(it, 'pubDate', f'{atom}published', f'{atom}updated', '{http://purl.org/dc/elements/1.1/}date'))
        blob = f'{title} {clean(desc)}'
        if SKIP_RE.search(title) or MINOR_RE.search(title):
            continue
        # ogólne kanały (np. RaceFans) mają też inne serie – zostawiamy tylko F1
        if feed['id'] == 'racefans' and not F1_RE.search(blob) and not any(r.search(blob) for _, _, r in CAT_RE[:3]):
            continue
        cats = [cid for cid, _, rx in CAT_RE if rx.search(blob)]
        out.append({
            'id': re.sub(r'[^a-z0-9]+', '-', link.lower())[-90:].strip('-'),
            'title': title,
            'url': link,
            'source': feed['id'],
            'sourceName': feed['name'],
            'date': date.isoformat().replace('+00:00', 'Z') if date else None,
            'excerpt': excerpt(desc),
            'tags': cats[:2],
            'image': image_of(it, f'{desc} {encoded}'),
        })
    return out


def fetch(url, timeout=25):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/rss+xml, application/xml, text/xml, */*'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def merge(fresh, previous, now):
    """Łączy nowe i poprzednie wpisy: bez duplikatów (po linku i tytule), najnowsze pierwsze."""
    seen_url, seen_title, out = set(), set(), []
    first_seen = {p['url']: p.get('date') for p in previous}
    # gotowe polskie tłumaczenia przenosimy, dopóki wydawca nie zmienił tekstu – każdy news tłumaczymy raz
    pl = {p['url']: p['pl'] for p in previous if p.get('pl')}
    # przy duplikatach wygrywa wpis z datą (kanały bez dat dają tylko „pierwsze zauważenie”)
    fresh = sorted(fresh, key=lambda i: i.get('date') is None)
    for item in fresh + previous:
        item['title'] = strip_suffix(item['title'])
        key_t = norm_title(item['title'])
        if item['url'] in seen_url or key_t in seen_title:
            continue
        if not item.get('date'):
            # kanał bez dat (np. Formula1.com): data pierwszego zauważenia
            item['date'] = first_seen.get(item['url']) or now.isoformat().replace('+00:00', 'Z')
        old = pl.get(item['url'])
        if old and old.get('src') == source_key(item):
            item['pl'] = old
        seen_url.add(item['url'])
        seen_title.add(key_t)
        out.append(item)
    cutoff = now - timedelta(days=KEEP_DAYS)
    out = [i for i in out if parse_date(i['date']) and parse_date(i['date']) >= cutoff and parse_date(i['date']) <= now + timedelta(hours=1)]
    out.sort(key=lambda i: i['date'], reverse=True)
    out = [i for i in out if not MINOR_RE.search(i['title'])]
    return stories(out)[:MAX_ITEMS]


def words(t):
    """Znaczące słowa tytułu, przycięte do 5 liter (start/starting, penalty/penalties)."""
    return {w[:5] for w in re.findall(r"[a-z]+", t.lower().replace("'s", '')) if len(w) > 2 and w not in STOP}


def same_story(a, b):
    wa, wb = words(a['title']), words(b['title'])
    shared = len(wa & wb)
    return shared >= 3 and shared >= 0.5 * min(len(wa), len(wb))


def stories(items):
    """Ten sam temat z kilku serwisów (np. 5 tekstów o karze dla Norrisa) → jeden news z dopiskiem o innych źródłach.
    Zostaje najpełniejszy wpis (ze zdjęciem i dłuższą zajawką), reszta trafi do „also”."""
    groups = []
    for it in items:  # od najnowszych
        d = parse_date(it['date'])
        for g in groups:
            if abs((parse_date(g[0]['date']) - d).total_seconds()) <= STORY_HOURS * 3600 and any(same_story(it, x) for x in g):
                g.append(it)
                break
        else:
            groups.append([it])
    out = []
    for g in groups:
        best = max(g, key=lambda i: (bool(i.get('image')), len(i.get('excerpt') or ''), i['date']))
        main = {k: v for k, v in best.items() if k != 'also'}
        main['date'] = max(i['date'] for i in g)
        also, seen = [], {main['url']}
        for i in g:
            for a in [i] + list(i.get('also') or []):
                if a['url'] not in seen and a['source'] not in {x['source'] for x in also} | {main['source']}:
                    seen.add(a['url'])
                    also.append({'source': a['source'], 'sourceName': a['sourceName'], 'url': a['url']})
        if also:
            main['also'] = also[:4]
        out.append(main)
    out.sort(key=lambda i: i['date'], reverse=True)
    return out


def main(argv):
    now = datetime.now(timezone.utc).replace(microsecond=0)
    fixtures = argv[argv.index('--fixtures') + 1] if '--fixtures' in argv else None
    fresh, status = [], {}
    for feed in FEEDS:
        try:
            if fixtures:
                path = os.path.join(fixtures, f"{feed['id']}.xml")
                if not os.path.exists(path):
                    continue
                data = open(path, 'rb').read()
            else:
                data = fetch(feed['url'])
            items = parse_feed(data, feed)
            fresh += items
            status[feed['id']] = len(items)
        except Exception as e:  # jeden zepsuty kanał nie może zatrzymać publikacji
            status[feed['id']] = f'błąd: {type(e).__name__}'
    previous = []
    if not fixtures:
        try:
            previous = json.loads(fetch(PREVIOUS, 15)).get('items', [])
        except Exception:
            previous = []
    items = merge(fresh, previous, now)
    sources = [{'id': f['id'], 'name': f['name']} for f in FEEDS]
    result = {'updated': now.isoformat().replace('+00:00', 'Z'), 'sources': sources, 'items': items,
              'categories': [{'id': c, 'name': n} for c, n, _ in CATEGORIES]}
    out = argv[argv.index('--out') + 1] if '--out' in argv else OUT
    if fixtures:
        print(json.dumps({'status': status, 'count': len(items)}, ensure_ascii=False))
        assert items, 'brak newsów z plików testowych'
        if '--out' not in argv:
            return
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    with open(out, 'w', encoding='utf-8') as f:
        json.dump(result, f, ensure_ascii=False, separators=(',', ':'))
    print('news:', status, '→', len(items), 'wpisów')


if __name__ == '__main__':
    main(sys.argv)
