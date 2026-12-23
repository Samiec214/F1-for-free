#!/usr/bin/env python3
"""
Buduje statyczne pliki danych aplikacji z bazy F1DB (https://github.com/f1db/f1db, CC BY 4.0).

Wynik trafia do public/data/ i jest publikowany razem ze stroną, więc przeglądanie
wyników nie wysyła żadnych zapytań do zewnętrznych API. Pliki mają format odpowiedzi
Ergast/Jolpica (MRData), dzięki czemu reszta aplikacji się nie zmienia.

Użycie:
  python3 scripts/build_data.py                 # pobiera najnowsze wydanie F1DB
  python3 scripts/build_data.py path/to/f1db-json-splitted.zip
"""
import io
import json
import os
import sys
import urllib.request
import zipfile
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import schedule_outputs  # noqa: E402
import schedule_sources  # noqa: E402

RELEASE_URL = 'https://github.com/f1db/f1db/releases/latest/download/f1db-json-splitted.zip'
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'data')

# Kilka demonimów F1DB zapisujemy tak, jak zna je reszta aplikacji (flagi).
DEMONYM_ALIASES = {'Monégasque': 'Monegasque'}

QUAL_SKIP = {'DNPQ', 'DNQ', 'DNP', 'EX'}
POS_TEXT = {'DNF': 'R', 'DSQ': 'D', 'DNS': 'W', 'NC': 'N'}
STATUS = {'DNF': 'Retired', 'DSQ': 'Disqualified', 'DNS': 'Did not start', 'NC': 'Not classified'}


def gid(x):
    return x.replace('-', '_') if x else x


def num(v):
    if v is None:
        return '0'
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v)


def load_zip(arg):
    if arg:
        return zipfile.ZipFile(arg)
    with urllib.request.urlopen(RELEASE_URL, timeout=120) as r:
        return zipfile.ZipFile(io.BytesIO(r.read()))


def main():
    z = load_zip(sys.argv[1] if len(sys.argv) > 1 else None)

    def L(name):
        return json.loads(z.read(f'f1db-{name}.json'))

    countries = {c['id']: c for c in L('countries')}

    def demonym(cid):
        d = countries.get(cid, {}).get('demonym')
        return DEMONYM_ALIASES.get(d, d)

    drivers = {}
    for d in L('drivers'):
        drivers[d['id']] = {
            'driverId': gid(d['id']),
            **({'permanentNumber': d['permanentNumber']} if d.get('permanentNumber') else {}),
            **({'code': d['abbreviation']} if d.get('abbreviation') else {}),
            'givenName': d['firstName'],
            'familyName': d['lastName'],
            **({'dateOfBirth': d['dateOfBirth']} if d.get('dateOfBirth') else {}),
            **({'dateOfDeath': d['dateOfDeath']} if d.get('dateOfDeath') else {}),
            **({'nationality': demonym(d['nationalityCountryId'])} if d.get('nationalityCountryId') else {}),
        }
    constructors = {
        c['id']: {'constructorId': gid(c['id']), 'name': c['name'], 'nationality': demonym(c['countryId'])}
        for c in L('constructors')
    }
    circuits = {
        c['id']: {
            'circuitId': gid(c['id']),
            'circuitName': c['fullName'],
            'Location': {
                'lat': str(c['latitude']),
                'long': str(c['longitude']),
                'locality': c['placeName'],
                'country': countries.get(c['countryId'], {}).get('name', ''),
            },
        }
        for c in L('circuits')
    }
    gps = {g['id']: g for g in L('grands-prix')}

    def session(date, time):
        if not date:
            return None
        return {'date': date, **({'time': f'{time}:00Z'} if time else {})}

    races = {}
    by_year = defaultdict(list)
    for r in L('races'):
        race = {
            'season': str(r['year']),
            'round': str(r['round']),
            'raceName': gps[r['grandPrixId']]['fullName'],
            'Circuit': circuits[r['circuitId']],
            'date': r['date'],
            **({'time': f"{r['time']}:00Z"} if r.get('time') else {}),
        }
        for key, d, t in [
            ('FirstPractice', 'freePractice1Date', 'freePractice1Time'),
            ('SecondPractice', 'freePractice2Date', 'freePractice2Time'),
            ('ThirdPractice', 'freePractice3Date', 'freePractice3Time'),
            ('Qualifying', 'qualifyingDate', 'qualifyingTime'),
            ('SprintQualifying', 'sprintQualifyingDate', 'sprintQualifyingTime'),
            ('Sprint', 'sprintRaceDate', 'sprintRaceTime'),
        ]:
            s = session(r.get(d), r.get(t))
            if s:
                race[key] = s
        races[r['id']] = race
        by_year[r['year']].append(r['id'])

    # Ogłoszone, ale jeszcze nieobecne w F1DB sezony (np. kalendarz na przyszły rok) – scripts/upcoming/*.json.
    up_dir = os.path.join(os.path.dirname(__file__), 'upcoming')
    last_circuit = {}
    for r in sorted(L('races'), key=lambda r: (r['year'], r['round'])):
        last_circuit[r['grandPrixId']] = r['circuitId']
    upcoming_notes = {}
    next_id = max(races) + 1
    for fn in sorted(os.listdir(up_dir)) if os.path.isdir(up_dir) else []:
        up = json.load(open(os.path.join(up_dir, fn), encoding='utf-8'))
        y = up['season']
        if y in by_year:
            continue  # F1DB ma już ten sezon – jego dane są ważniejsze
        upcoming_notes[y] = up.get('note')
        for u in up['races']:
            cid = u.get('circuit') or last_circuit[u['gp']]
            race = {
                'season': str(y),
                'round': str(u['round']),
                'raceName': gps[u['gp']]['fullName'],
                'Circuit': circuits[cid],
                'date': u['date'],
                'FirstPractice': {'date': u['start']},
                # sprint zawsze w sobotę, dzień przed wyścigiem
                **({'Sprint': {'date': str(date.fromisoformat(u['date']) - timedelta(days=1))}} if u.get('sprint') else {}),
                **({'tbc': True} if u.get('tbc') else {}),
            }
            races[next_id] = race
            by_year[y].append(next_id)
            next_id += 1

    fastest = {}
    for f in L('races-fastest-laps'):
        fastest[(f['raceId'], f['driverId'])] = f

    def result_row(x, sprint=False):
        pt = x['positionText']
        if pt in QUAL_SKIP:
            return None
        finished = x['positionNumber'] is not None
        if finished:
            if x.get('gapLaps'):
                status = f"+{x['gapLaps']} Lap" + ('s' if x['gapLaps'] > 1 else '')
            else:
                status = 'Finished'
        else:
            status = x.get('reasonRetired') or STATUS.get(pt, pt)
        row = {
            'number': x.get('driverNumber') or '',
            'position': str(x['positionDisplayOrder']),
            'positionText': pt if finished else POS_TEXT.get(pt, pt),
            'points': num(x.get('points')),
            'Driver': drivers[x['driverId']],
            'Constructor': constructors[x['constructorId']],
            'grid': x.get('gridPositionText') if (x.get('gridPositionText') or '').isdigit() else '0',
            'laps': str(x.get('laps') or 0),
            'status': status,
        }
        t = x.get('time') if x['positionDisplayOrder'] == 1 else x.get('gap')
        if finished and t and not x.get('gapLaps'):
            row['Time'] = {'time': t, **({'millis': str(x['timeMillis'])} if x.get('timeMillis') else {})}
        if not sprint:
            f = fastest.get((x['raceId'], x['driverId']))
            if f or x.get('fastestLap'):
                row['FastestLap'] = {
                    **({'rank': str(f['positionNumber'])} if f and f.get('positionNumber') else {}),
                    **({'rank': '1'} if x.get('fastestLap') else {}),
                    'lap': str(f['lap']) if f and f.get('lap') else '',
                    **({'Time': {'time': f['time']}} if f and f.get('time') else {}),
                }
        return row

    results = defaultdict(list)
    for x in L('races-race-results'):
        row = result_row(x)
        if row:
            results[x['raceId']].append(row)
    sprints = defaultdict(list)
    for x in L('races-sprint-race-results'):
        row = result_row(x, sprint=True)
        if row:
            sprints[x['raceId']].append(row)
    quali = defaultdict(list)
    for x in L('races-qualifying-results'):
        if x['positionNumber'] is None and x['positionText'] in QUAL_SKIP:
            continue
        row = {
            'number': x.get('driverNumber') or '',
            'position': str(x['positionDisplayOrder']),
            'Driver': drivers[x['driverId']],
            'Constructor': constructors[x['constructorId']],
        }
        q1 = x.get('q1') or x.get('time')
        for k, v in [('Q1', q1), ('Q2', x.get('q2')), ('Q3', x.get('q3'))]:
            if v:
                row[k] = v
        quali[x['raceId']].append(row)

    # Zespoły i wygrane kierowcy w sezonie – do tabel klasyfikacji.
    season_teams = defaultdict(dict)  # (year, driverId) -> {constructorId: Constructor}
    season_wins = defaultdict(int)
    team_wins = defaultdict(int)
    for x in L('races-race-results'):
        if x['positionText'] in QUAL_SKIP:
            continue
        season_teams[(x['year'], x['driverId'])].setdefault(x['constructorId'], constructors[x['constructorId']])
        if x['positionNumber'] == 1:
            season_wins[(x['year'], x['driverId'])] += 1
            team_wins[(x['year'], x['constructorId'])] += 1

    def mr(**table):
        return {'series': 'f1', 'limit': '1000', 'offset': '0', 'total': '0', **table}

    def write(path, data):
        full = os.path.join(OUT, path)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, separators=(',', ':'))

    # Godziny sesji bieżącego i następnego sezonu: uzgadniamy F1DB z Jolpica i sportstimes/f1
    # (reguła w scripts/schedule_sources.py). Błąd któregokolwiek źródła nie przerywa budowania.
    now = datetime.now(timezone.utc)
    reconciled, complete = {}, {}
    for y in (now.year, now.year + 1):
        if y not in by_year:
            continue
        base = sorted((races[i] for i in by_year[y]), key=lambda r: int(r['round']))
        try:
            srcs = {} if os.environ.get('PITWALL_OFFLINE') else schedule_sources.load_sources(y)
            res, notes = schedule_sources.reconcile_season(y, base, srcs, now)
            ok = sum(1 for s in srcs.values() if schedule_sources.season_ok(s, len(base)))
            complete[y] = ok == 2
            for r in res:
                schedule_sources.apply_times(r)
            reconciled[y] = res
            for n in notes:
                print(f'Harmonogram: {n}')
            print(f'Harmonogram {y}: {len(base)} weekendów, głosujące źródła dodatkowe: {ok}/2')
        except Exception as e:  # noqa: BLE001
            complete[y] = False
            print(f'UWAGA: uzgadnianie godzin {y} nie powiodło się ({type(e).__name__}: {e}) – zostają godziny z F1DB')
            reconciled[y], _ = schedule_sources.reconcile_season(y, base, {}, now)

    years = sorted(by_year)
    write('seasons.json', mr(SeasonTable={'Seasons': [{'season': str(y)} for y in years]}))

    d_stand = defaultdict(list)
    for s in L('seasons-driver-standings'):
        d_stand[s['year']].append(s)
    c_stand = defaultdict(list)
    for s in L('seasons-constructor-standings'):
        c_stand[s['year']].append(s)

    career = defaultdict(list)  # driverId -> [race with Results:[row]]
    career_standings = defaultdict(list)
    last = None
    for y in years:
        ids = sorted(by_year[y], key=lambda i: races[i]['round'] and int(races[i]['round']))
        write(f'{y}/schedule.json', mr(RaceTable={'season': str(y), 'Races': [races[i] for i in ids]}))
        write(f'{y}/results.json', mr(RaceTable={'season': str(y), 'Races': [{**races[i], 'Results': results[i]} for i in ids if results[i]]}))
        write(f'{y}/qualifying.json', mr(RaceTable={'season': str(y), 'Races': [{**races[i], 'QualifyingResults': quali[i]} for i in ids if quali[i]]}))
        write(f'{y}/sprint.json', mr(RaceTable={'season': str(y), 'Races': [{**races[i], 'SprintResults': sprints[i]} for i in ids if sprints[i]]}))
        done = [i for i in ids if results[i]]
        if done:
            last = done[-1]
        round_done = races[done[-1]]['round'] if done else '0'
        ds = [
            {
                'position': str(s['positionNumber']) if s['positionNumber'] else '',
                'positionText': s['positionText'],
                'points': num(s['points']),
                'wins': str(season_wins[(y, s['driverId'])]),
                'Driver': drivers[s['driverId']],
                'Constructors': list(season_teams[(y, s['driverId'])].values()),
            }
            for s in sorted(d_stand[y], key=lambda s: s['positionDisplayOrder'])
        ]
        cs = [
            {
                'position': str(s['positionNumber']) if s['positionNumber'] else '',
                'positionText': s['positionText'],
                'points': num(s['points']),
                'wins': str(team_wins[(y, s['constructorId'])]),
                'Constructor': constructors[s['constructorId']],
            }
            for s in sorted(c_stand[y], key=lambda s: s['positionDisplayOrder'])
        ]
        write(f'{y}/driverStandings.json', mr(StandingsTable={'season': str(y), 'StandingsLists': [{'season': str(y), 'round': round_done, 'DriverStandings': ds}] if ds else []}))
        write(f'{y}/constructorStandings.json', mr(StandingsTable={'season': str(y), 'StandingsLists': [{'season': str(y), 'round': round_done, 'ConstructorStandings': cs}] if cs else []}))
        seen = {}
        for i in ids:
            for row in results[i]:
                seen.setdefault(row['Driver']['driverId'], row['Driver'])
                career[row['Driver']['driverId']].append({**races[i], 'Results': [row]})
        write(f'{y}/drivers.json', mr(DriverTable={'season': str(y), 'Drivers': list(seen.values())}))
        ranked = set()
        for s in ds:
            ranked.add(s['Driver']['driverId'])
            career_standings[s['Driver']['driverId']].append({'season': str(y), 'round': round_done, 'DriverStandings': [s]})
        # Dawne sezony w F1DB klasyfikują tylko punktujących – reszta startujących ma 0 pkt.
        for did, drv in seen.items():
            if did not in ranked:
                fid = next(k for k, v in drivers.items() if v is drv)
                career_standings[did].append({'season': str(y), 'round': round_done, 'DriverStandings': [{
                    'position': '', 'positionText': '–', 'points': '0', 'wins': str(season_wins[(y, fid)]),
                    'Driver': drv, 'Constructors': list(season_teams[(y, fid)].values()),
                }]})

    if last:
        write('last.json', mr(RaceTable={'Races': [{**races[last], 'Results': results[last]}]}))

    for d in drivers.values():
        did = d['driverId']
        write(f'drivers/{did}.json', {
            'Driver': d,
            'Races': career.get(did, []),
            'StandingsLists': career_standings.get(did, []),
        })

    names = schedule_outputs.gp_names_pl(os.path.join(os.path.dirname(__file__), '..', 'src', 'lib', 'pl.ts'))
    sessions, cancelled = schedule_outputs.collect(reconciled, names)
    write('push-sessions.json', schedule_outputs.push_json(sessions, now, complete))
    ics = schedule_outputs.write_ics(os.path.join(OUT, '..'), sessions, cancelled, now)
    print(f"Harmonogram: {len(sessions)} sesji z godziną, {len(cancelled)} odwołanych; kalendarze: {', '.join(ics)}; sezony z kompletem źródeł: {[y for y, ok in complete.items() if ok]}")

    meta = {
        'source': 'F1DB',
        'license': 'CC BY 4.0',
        'url': 'https://github.com/f1db/f1db',
        'lastRace': {'season': races[last]['season'], 'round': races[last]['round'], 'raceName': races[last]['raceName']} if last else None,
        'upcoming': {str(y): n for y, n in upcoming_notes.items()},
    }
    write('meta.json', meta)
    print(f"OK: {len(years)} sezonów, {sum(len(v) for v in by_year.values())} wyścigów, {len(drivers)} kierowców; ostatni: {meta['lastRace']}")


if __name__ == '__main__':
    main()
