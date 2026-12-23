"""
Godziny sesji z kilku źródeł: F1DB (baza strony), Jolpica i sportstimes/f1 (tylko plik JSON z godzinami).

Reguła rozstrzygania różnic (dla każdej sesji osobno):
  1. Głosują źródła, które mają ten weekend (dopasowanie po dacie wyścigu ±3 dni, bez numeru rundy).
  2. Jeśli co najmniej dwa źródła podają tę samą godzinę – wygrywa ta godzina (większość).
     Przykład: Miami 2026, wyścig – F1DB 17:00, sportstimes 17:00, Jolpica 20:00 → 17:00 UTC.
  3. Gdy nie ma większości (każde źródło inaczej albo godzinę zna tylko jedno), wygrywa źródło
     o wyższym priorytecie: F1DB > Jolpica. Sportstimes nigdy nie ustala godziny samo – liczy się
     tylko jako drugi głos potwierdzający F1DB albo Jolpikę. Gdy godzinę zna wyłącznie sportstimes,
     sesja zostaje bez godziny (jak dziś), a log to odnotowuje. Tak pojedyncze źródło dodatkowe
     nie narzuci błędnej godziny (np. treningi 2027 w sportstimes różnią się o godzinę od F1DB).
  4. Sesja albo cały weekend jest „odwołany” tylko wtedy, gdy większość działających źródeł go nie ma
     (np. F1DB ma, a Jolpica i sportstimes – oba poprawnie pobrane i z pełnym sezonem – nie).
     Źródło, które się nie pobrało albo ma pusty/niepełny sezon, nie głosuje.
Każda rozbieżność trafia do logu budowania.

Dane z zewnątrz są tylko danymi: limit rozmiaru i czasu pobierania, sprawdzenie schematu, daty
w UTC i w zakresie sezonu. Żaden błąd źródła nie przerywa budowania – wtedy po prostu nie głosuje.
"""
import json
import re
import urllib.request
from datetime import datetime, timedelta, timezone

JOLPICA_URL = 'https://api.jolpi.ca/ergast/f1/{season}.json?limit=100'
SPORTSTIMES_URL = 'https://raw.githubusercontent.com/sportstimes/f1/main/_db/f1/{season}.json'
MAX_BYTES = 512 * 1024
TIMEOUT = 20
PRIORITY = ['f1db', 'jolpica', 'sportstimes']
KINDS = ['fp1', 'fp2', 'fp3', 'sq', 'sprint', 'quali', 'race']
# klucze w formacie Ergast/Jolpica (race = pola date/time wyścigu)
ERGAST = {
    'fp1': 'FirstPractice', 'fp2': 'SecondPractice', 'fp3': 'ThirdPractice', 'sq': 'SprintQualifying',
    'sprint': 'Sprint', 'quali': 'Qualifying',
}
SPORTSTIMES = {
    'fp1': 'fp1', 'fp2': 'fp2', 'fp3': 'fp3', 'sprintQualifying': 'sq', 'sprint': 'sprint',
    'qualifying': 'quali', 'gp': 'race',
}
MATCH_DAYS = 3


def log(msg):
    print(msg, flush=True)


def fetch_json(url, max_bytes=MAX_BYTES, timeout=TIMEOUT):
    """Pobiera JSON z limitem rozmiaru i czasu. Błąd → None (źródło nie głosuje)."""
    try:
        req = urllib.request.Request(url, headers={'User-Agent': 'PitWall-build', 'Accept': 'application/json'})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read(max_bytes + 1)
        if len(raw) > max_bytes:
            log(f'UWAGA: {url} – plik większy niż {max_bytes} B, pomijam')
            return None
        return json.loads(raw.decode('utf-8'))
    except Exception as e:  # noqa: BLE001 – każde źródło może zawieść, budowanie idzie dalej
        log(f'UWAGA: {url} – nie udało się pobrać ({type(e).__name__})')
        return None


def parse_utc(s):
    """'2026-05-03T17:00:00Z' → datetime UTC; inne strefy i śmieci → None."""
    if not isinstance(s, str) or len(s) > 30:
        return None
    m = re.fullmatch(r'(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?(?:\.0+)?(Z|\+00:00)', s)
    if not m:
        return None
    try:
        return datetime.fromisoformat(f'{m[1]}T{m[2]}:{m[3] or "00"}+00:00')
    except ValueError:
        return None


def ergast_time(date, time):
    """date 'YYYY-MM-DD' + time 'HH:MM:SSZ' → datetime UTC (albo None, gdy brak godziny)."""
    if not isinstance(date, str) or not isinstance(time, str):
        return None
    t = time if time.endswith('Z') else f'{time}Z'
    return parse_utc(f'{date}T{t}')


def in_season(dt, season):
    return dt is not None and datetime(season - 1, 12, 1, tzinfo=timezone.utc) <= dt <= datetime(season + 1, 1, 31, tzinfo=timezone.utc)


def valid_date(s, season):
    if not isinstance(s, str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', s):
        return None
    try:
        d = datetime.fromisoformat(f'{s}T12:00:00+00:00')
    except ValueError:
        return None
    return d if in_season(d, season) else None


def norm_ergast(race, season):
    """Wyścig w formacie Ergast → {'date': datetime (12:00), 'sessions': {kind: datetime|'date'}}.
    'date' oznacza: sesja jest w programie, ale bez ogłoszonej godziny."""
    d = valid_date(race.get('date'), season)
    if not d:
        return None
    sessions = {}
    t = ergast_time(race.get('date'), race.get('time'))
    sessions['race'] = t if in_season(t, season) else 'date'
    for kind, key in ERGAST.items():
        s = race.get(key)
        if not isinstance(s, dict) or not valid_date(s.get('date'), season):
            continue
        t = ergast_time(s.get('date'), s.get('time'))
        sessions[kind] = t if in_season(t, season) else 'date'
    return {'date': d, 'sessions': sessions}


def parse_jolpica(data, season):
    """Odpowiedź Jolpica → lista weekendów albo None, gdy format się nie zgadza."""
    try:
        races = data['MRData']['RaceTable']['Races']
    except (KeyError, TypeError):
        return None
    if not isinstance(races, list) or len(races) > 40:
        return None
    out = []
    for r in races:
        if not isinstance(r, dict) or str(r.get('season')) != str(season):
            return None
        n = norm_ergast(r, season)
        if n:
            out.append(n)
    return out


def parse_sportstimes(data, season):
    """Plik sportstimes/f1 _db/f1/<rok>.json → lista weekendów albo None (zły format)."""
    if not isinstance(data, dict) or not isinstance(data.get('races'), list) or len(data['races']) > 40:
        return None
    out = []
    for r in data['races']:
        if not isinstance(r, dict) or not isinstance(r.get('sessions'), dict):
            return None
        sessions = {}
        for key, val in r['sessions'].items():
            kind = SPORTSTIMES.get(key)
            if kind is None:
                continue  # nieznane rodzaje sesji ignorujemy
            t = parse_utc(val)
            if not in_season(t, season):
                return None  # data spoza sezonu = podejrzany plik, nie używamy go wcale
            sessions[kind] = t
        if 'race' not in sessions:
            continue
        g = sessions['race']
        out.append({'date': datetime(g.year, g.month, g.day, 12, tzinfo=timezone.utc), 'sessions': sessions})
    return out


def load_sources(season, fetch=fetch_json):
    return {
        'jolpica': (lambda d: parse_jolpica(d, season) if d is not None else None)(fetch(JOLPICA_URL.format(season=season))),
        'sportstimes': (lambda d: parse_sportstimes(d, season) if d is not None else None)(fetch(SPORTSTIMES_URL.format(season=season))),
    }


def match(base_date, others):
    best = None
    for o in others or []:
        diff = abs((o['date'] - base_date).days)
        if diff <= MATCH_DAYS and (best is None or diff < best[0]):
            best = (diff, o)
    return best[1] if best else None


def decide(values):
    """values: {źródło: datetime | 'date' | None (źródło ma weekend, ale nie tę sesję)}.
    Zwraca (godzina albo None, ile źródeł ją potwierdza, czy odwołana, opis rozbieżności albo None)."""
    timed = {s: v for s, v in values.items() if isinstance(v, datetime)}
    present = sum(1 for v in values.values() if v is not None)
    absent = sum(1 for v in values.values() if v is None)
    if absent > present:
        return None, 0, True, None
    if not timed:
        return None, 0, False, None
    groups = {}
    for s, v in timed.items():
        groups.setdefault(v, []).append(s)
    best = max(groups.items(), key=lambda kv: (len(kv[1]), -min(PRIORITY.index(s) for s in kv[1])))
    value, who = best
    if who == ['sportstimes']:
        # źródło dodatkowe bez potwierdzenia nie ustala godziny (np. treningi 2027, których F1DB jeszcze nie ma)
        return None, 0, False, f'tylko sportstimes={value:%Y-%m-%d %H:%M} – bez potwierdzenia, nie używam'
    note = None
    if len(groups) > 1:
        rule = f'większość {len(who)}/{len(timed)}' if len(who) >= 2 else f'brak większości – pierwszeństwo {who[0]}'
        note = ', '.join(f'{s}={v:%Y-%m-%d %H:%M}' for s, v in sorted(timed.items(), key=lambda kv: PRIORITY.index(kv[0]))) + f' → {value:%H:%M} UTC ({rule})'
    return value, len(who), False, note


def season_ok(src, base_count):
    """Źródło głosuje tylko, gdy ma pełny sezon (co najmniej połowę weekendów z F1DB)."""
    return src is not None and len(src) >= max(3, base_count // 2)


def reconcile_season(season, base_races, sources, now):
    """base_races: wyścigi F1DB (format Ergast, modyfikowane w miejscu).
    Zwraca (lista wyników per wyścig, lista komunikatów)."""
    notes = []
    active = {name: src for name, src in sources.items() if season_ok(src, len(base_races))}
    for name, src in sources.items():
        if name not in active:
            notes.append(f'{season}: źródło {name} nie głosuje ({"brak danych" if src is None else f"tylko {len(src)} weekendów"})')
    out = []
    unconfirmed = 0
    for race in base_races:
        base = norm_ergast(race, season)
        if not base:
            out.append({'race': race, 'times': {}, 'agree': {}, 'cancelled': False})
            continue
        matched = {name: match(base['date'], src) for name, src in active.items()}
        future = base['date'] + timedelta(days=2) > now
        votes_for = 1 + sum(1 for m in matched.values() if m)
        votes_against = sum(1 for m in matched.values() if not m)
        cancelled = future and votes_against > votes_for
        if votes_against and future:
            missing = [n for n, m in matched.items() if not m]
            notes.append(f"{season} {race.get('raceName')}: brak w {', '.join(missing)}" + (' → uznany za odwołany' if cancelled else ''))
        times, agree = {}, {}
        for kind in KINDS:
            values = {'f1db': base['sessions'].get(kind)}
            for name, m in matched.items():
                if m:
                    values[name] = m['sessions'].get(kind)
            if all(v is None for v in values.values()):
                continue
            value, n, gone, note = decide(values)
            if note and note.startswith('tylko sportstimes'):
                unconfirmed += 1
            elif note:
                notes.append(f"{season} {race.get('raceName')} {kind}: {note}")
            if gone:
                times[kind] = 'cancelled'
                if future:
                    notes.append(f"{season} {race.get('raceName')} {kind}: brak w większości źródeł → pomijam")
            elif value:
                times[kind] = value
                agree[kind] = n
        out.append({'race': race, 'times': times, 'agree': agree, 'cancelled': cancelled})
    if unconfirmed:
        notes.append(f'{season}: {unconfirmed} sesji ma godzinę tylko w sportstimes – bez potwierdzenia, pominięte')
    return out, notes


def apply_times(result):
    """Wpisuje uzgodnione godziny do wyścigu w formacie Ergast (to samo widzi strona i Worker)."""
    race = result['race']
    for kind, v in result['times'].items():
        if kind == 'race':
            if isinstance(v, datetime):
                race['date'], race['time'] = f'{v:%Y-%m-%d}', f'{v:%H:%M:%S}Z'
            continue
        key = ERGAST[kind]
        if v == 'cancelled':
            race.pop(key, None)
        elif isinstance(v, datetime):
            race[key] = {'date': f'{v:%Y-%m-%d}', 'time': f'{v:%H:%M:%S}Z'}
    if result['cancelled']:
        race['cancelled'] = True
