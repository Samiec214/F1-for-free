"""
Pliki z uzgodnionym harmonogramem, publikowane razem ze stroną:
  data/push-sessions.json – sesje dla serwera powiadomień (Worker czyta go zamiast Jolpica),
  calendar/pitwall-f1.ics, calendar/pitwall-f1-wyscigi.ics – subskrypcja kalendarza (Google, Apple).

Identyfikator sesji jest stały: sezon + tor + rodzaj (bez numeru rundy, który zmienia się przy
odwołaniu innego wyścigu). Ten sam identyfikator jest UID-em w kalendarzu, więc zmiana godziny
aktualizuje wydarzenie, a nie tworzy nowe.
"""
import os
import re
from datetime import datetime, timedelta, timezone

PUSH_KINDS = {'quali', 'sprint', 'race'}
KIND_PL = {
    'fp1': 'Trening 1', 'fp2': 'Trening 2', 'fp3': 'Trening 3', 'sq': 'Kwalifikacje do sprintu',
    'sprint': 'Sprint', 'quali': 'Kwalifikacje', 'race': 'Wyścig',
}
DURATION_MIN = {'fp1': 60, 'fp2': 60, 'fp3': 60, 'sq': 45, 'sprint': 60, 'quali': 60, 'race': 120}
UID_DOMAIN = 'pitwall-f1'
SITE = 'https://samiec214.github.io/F1-for-free/'


def gp_names_pl(pl_ts_path):
    """Polskie nazwy Grand Prix z src/lib/pl.ts (jedno źródło nazw dla strony, powiadomień i kalendarza)."""
    names = {}
    try:
        with open(pl_ts_path, encoding='utf-8') as f:
            text = f.read()
    except OSError:
        return names
    for m in re.finditer(r"^\s*'?([^':\n]+?)'?: \['([^']+)', '([^']+)'\],?\s*$", text, re.M):
        names[m[1]] = m[3]
    return names


def race_name_pl(name, names):
    if name in names:
        return names[name]
    m = re.fullmatch(r'(.*) Grand Prix', name or '')
    return names.get(m[1], name) if m else name


def plain(s, limit=120):
    """Nazwy z danych jako zwykły tekst: bez znaków sterujących i znaczników."""
    s = re.sub(r'[\x00-\x1f\x7f<>]', '', str(s or ''))
    return s.strip()[:limit]


def stable_ids(season, races):
    """season-tor (z dopiskiem -2, gdy ten sam tor jest dwa razy w sezonie)."""
    seen, out = {}, []
    for r in races:
        cid = re.sub(r'[^a-z0-9_]', '', str(r.get('Circuit', {}).get('circuitId', '')).lower()) or f"r{r.get('round')}"
        seen[cid] = seen.get(cid, 0) + 1
        out.append(f'{season}-{cid}' + (f'-{seen[cid]}' if seen[cid] > 1 else ''))
    return out


def collect(results_by_season, names):
    """Lista sesji (wszystkie rodzaje) z uzgodnionych wyników; odwołane osobno."""
    sessions, cancelled = [], []
    for season, results in sorted(results_by_season.items()):
        ids = stable_ids(season, [x['race'] for x in results])
        for rid, res in zip(ids, results):
            race = res['race']
            gp = plain(race_name_pl(race.get('raceName', ''), names))
            for kind, v in res['times'].items():
                item = {'id': f'{rid}-{kind}', 'kind': kind, 'season': str(season), 'round': str(race.get('round', '')), 'gp': gp}
                if v == 'cancelled' or res['cancelled']:
                    if isinstance(v, datetime):
                        cancelled.append({**item, 'start': v})
                    continue
                if isinstance(v, datetime):
                    sessions.append({**item, 'start': v, 'agree': res['agree'].get(kind, 1)})
    sessions.sort(key=lambda s: s['start'])
    return sessions, cancelled


def push_json(sessions, now, complete):
    keep = [s for s in sessions if s['kind'] in PUSH_KINDS and s['start'] > now - timedelta(days=1)]
    return {
        'v': 1,
        'generated': now.strftime('%Y-%m-%dT%H:%M:%SZ'),
        # sezony, w których głosowały wszystkie źródła; tylko w nich Worker może uznać brak sesji za odwołanie
        'complete': sorted(str(y) for y, ok in complete.items() if ok),
        'sessions': [
            {
                'id': s['id'], 'kind': s['kind'], 'season': s['season'], 'round': s['round'], 'gp': s['gp'],
                'start': int(s['start'].timestamp() * 1000),
                # ile źródeł potwierdza godzinę (1 = słabe potwierdzenie)
                'n': s['agree'],
            }
            for s in keep
        ],
    }


# --- ICS (RFC 5545) ---

def ics_text(s):
    s = plain(s, 200)
    return s.replace('\\', '\\\\').replace(';', '\\;').replace(',', '\\,')


def fold(line):
    """Zawijanie linii do 75 bajtów (RFC 5545 3.1), bez dzielenia znaków UTF-8."""
    out, cur = [], ''
    for ch in line:
        if len((cur + ch).encode('utf-8')) > (75 if not out else 74):
            out.append(cur)
            cur = ch
        else:
            cur += ch
    out.append(cur)
    return '\r\n '.join(out)


def ics_time(dt):
    return dt.astimezone(timezone.utc).strftime('%Y%m%dT%H%M%SZ')


def build_ics(sessions, cancelled, now, kinds=None, name='PitWall – Formuła 1'):
    stamp = ics_time(now)
    lines = [
        'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//PitWall//F1 kalendarz//PL', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
        f'X-WR-CALNAME:{ics_text(name)}', 'X-WR-TIMEZONE:UTC',
        f'X-WR-CALDESC:{ics_text("Program weekendów F1 (godziny uzgodnione z kilku źródeł). " + SITE)}',
        # prośba o częste odświeżanie – Apple ją respektuje, Google odświeża po swojemu (zwykle co kilka–kilkanaście godzin)
        'REFRESH-INTERVAL;VALUE=DURATION:PT3H', 'X-PUBLISHED-TTL:PT3H',
    ]
    # zakres: wydarzenia od 30 dni wstecz (żeby świeżo minione nie znikały z kalendarza)
    since = now - timedelta(days=30)
    items = [(s, False) for s in sessions] + [(s, True) for s in cancelled]
    items = [(s, c) for s, c in items if s['start'] > since and (kinds is None or s['kind'] in kinds)]
    items.sort(key=lambda x: x[0]['start'])
    for s, is_cancelled in items:
        start = s['start']
        end = start + timedelta(minutes=DURATION_MIN.get(s['kind'], 60))
        title = f"{KIND_PL.get(s['kind'], s['kind'])} – {s['gp']}"
        lines += [
            'BEGIN:VEVENT',
            f"UID:{s['id']}@{UID_DOMAIN}",
            f'DTSTAMP:{stamp}',
            f'DTSTART:{ics_time(start)}',
            f'DTEND:{ics_time(end)}',
            f"SUMMARY:{ics_text(('ODWOŁANE: ' if is_cancelled else '') + 'F1 ' + title)}",
            f"DESCRIPTION:{ics_text('Program weekendu: ' + SITE + '#/' + s['season'] + '/wyscig/' + s['round'] + '?tab=program')}",
            f"URL:{SITE}#/{s['season']}/wyscig/{s['round']}?tab=program",
            f"STATUS:{'CANCELLED' if is_cancelled else 'CONFIRMED'}",
            'TRANSP:TRANSPARENT',
            'END:VEVENT',
        ]
    lines.append('END:VCALENDAR')
    return '\r\n'.join(fold(l) for l in lines) + '\r\n'


def write_ics(public_dir, sessions, cancelled, now):
    d = os.path.join(public_dir, 'calendar')
    os.makedirs(d, exist_ok=True)
    files = {
        'pitwall-f1.ics': build_ics(sessions, cancelled, now),
        'pitwall-f1-wyscigi.ics': build_ics(sessions, cancelled, now, kinds={'quali', 'sprint', 'race'}, name='PitWall – F1: kwalifikacje i wyścigi'),
    }
    for fn, text in files.items():
        with open(os.path.join(d, fn), 'w', encoding='utf-8', newline='') as f:
            f.write(text)
    return list(files)
