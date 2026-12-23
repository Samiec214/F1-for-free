"""Testy uzgadniania godzin i kalendarza ICS: python3 -m unittest discover -s scripts -p 'test_*.py'"""
import os
import sys
import unittest
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import schedule_outputs as out  # noqa: E402
import schedule_sources as src  # noqa: E402

UTC = timezone.utc


def ergast(rnd, date, time=None, circuit='c', **sess):
    r = {'season': '2026', 'round': str(rnd), 'raceName': 'Miami Grand Prix', 'Circuit': {'circuitId': circuit}, 'date': date}
    if time:
        r['time'] = time
    r.update(sess)
    return r


def st_race(**sessions):
    return {'name': 'X', 'round': 1, 'sessions': sessions}


def seasonful(race, n=10):
    """Źródło z pełnym sezonem (żeby głosowało): dany wyścig + wypełniacze w innych tygodniach."""
    return ([race] if race else []) + [{'date': datetime(2026, 8, 1 + i, 12, tzinfo=UTC), 'sessions': {}} for i in range(n)]


NOW = datetime(2026, 1, 1, tzinfo=UTC)


class Decide(unittest.TestCase):
    def test_miami_2026_majority_beats_jolpica(self):
        """Regresja: Jolpica 20:00, F1DB i sportstimes 17:00 → 17:00 UTC."""
        base = [ergast(4, '2026-05-03', '17:00:00Z', circuit='miami')]
        j = src.parse_jolpica({'MRData': {'RaceTable': {'Races': [ergast(4, '2026-05-03', '20:00:00Z')]}}}, 2026)
        s = src.parse_sportstimes({'races': [st_race(gp='2026-05-03T17:00:00Z')]}, 2026)
        res, notes = src.reconcile_season(2026, base, {'jolpica': seasonful(j[0]), 'sportstimes': seasonful(s[0])}, NOW)
        self.assertEqual(res[0]['times']['race'], datetime(2026, 5, 3, 17, tzinfo=UTC))
        self.assertEqual(res[0]['agree']['race'], 2)
        self.assertTrue(any('większość 2/3' in n for n in notes))
        src.apply_times(res[0])
        self.assertEqual(base[0]['time'], '17:00:00Z')

    def test_miami_without_f1db_time_jolpica_and_sportstimes_tie(self):
        """Bez godziny w F1DB: remis Jolpica–sportstimes → Jolpica (źródło dodatkowe samo nie wygrywa)."""
        t20, t17 = datetime(2026, 5, 3, 20, tzinfo=UTC), datetime(2026, 5, 3, 17, tzinfo=UTC)
        v, n, gone, note = src.decide({'f1db': 'date', 'jolpica': t20, 'sportstimes': t17})
        self.assertEqual(v, t20)
        self.assertEqual(n, 1)
        self.assertFalse(gone)
        self.assertIn('pierwszeństwo jolpica', note)

    def test_practice_2027_sportstimes_cannot_override_f1db(self):
        f1, st = datetime(2027, 4, 16, 5, 30, tzinfo=UTC), datetime(2027, 4, 16, 4, 30, tzinfo=UTC)
        v, n, _, _ = src.decide({'f1db': f1, 'sportstimes': st})
        self.assertEqual(v, f1)

    def test_sportstimes_alone_sets_no_time(self):
        st = datetime(2027, 4, 16, 4, 30, tzinfo=UTC)
        v, n, gone, note = src.decide({'f1db': 'date', 'sportstimes': st})
        self.assertIsNone(v)
        self.assertFalse(gone)
        self.assertIn('bez potwierdzenia', note)

    def test_session_dropped_only_by_majority(self):
        t = datetime(2026, 5, 2, 16, tzinfo=UTC)
        self.assertTrue(src.decide({'f1db': t, 'jolpica': None, 'sportstimes': None})[2])
        self.assertFalse(src.decide({'f1db': t, 'jolpica': None})[2])  # 1:1 – nie odwołujemy

    def test_failed_source_does_not_vote_or_cancel(self):
        base = [ergast(4, '2026-05-03', '17:00:00Z')]
        res, notes = src.reconcile_season(2026, base, {'jolpica': None, 'sportstimes': []}, NOW)
        self.assertFalse(res[0]['cancelled'])
        self.assertEqual(res[0]['times']['race'], datetime(2026, 5, 3, 17, tzinfo=UTC))
        self.assertTrue(any('nie głosuje' in n for n in notes))

    def test_race_cancelled_when_both_full_sources_lack_it(self):
        base = [ergast(4, '2026-05-03', '17:00:00Z')]
        res, notes = src.reconcile_season(2026, base, {'jolpica': seasonful(None), 'sportstimes': seasonful(None)}, NOW)
        self.assertTrue(res[0]['cancelled'])
        self.assertTrue(any('odwołany' in n for n in notes))

    def test_past_race_never_cancelled(self):
        base = [ergast(4, '2026-05-03', '17:00:00Z')]
        res, _ = src.reconcile_season(2026, base, {'jolpica': seasonful(None), 'sportstimes': seasonful(None)}, datetime(2026, 6, 1, tzinfo=UTC))
        self.assertFalse(res[0]['cancelled'])


class Validation(unittest.TestCase):
    def test_parse_utc_only(self):
        self.assertIsNotNone(src.parse_utc('2026-05-03T17:00:00Z'))
        self.assertIsNone(src.parse_utc('2026-05-03T17:00:00+02:00'))
        self.assertIsNone(src.parse_utc('<script>'))
        self.assertIsNone(src.parse_utc(17))

    def test_sportstimes_rejects_out_of_season_file(self):
        self.assertIsNone(src.parse_sportstimes({'races': [st_race(gp='2031-05-03T17:00:00Z')]}, 2026))
        self.assertIsNone(src.parse_sportstimes({'races': 'x'}, 2026))
        self.assertIsNone(src.parse_sportstimes({'races': [st_race()] * 41}, 2026))
        ok = src.parse_sportstimes({'races': [st_race(gp='2026-05-03T17:00:00Z', unknownSession='nonsense')]}, 2026)
        self.assertEqual(len(ok), 1)

    def test_jolpica_rejects_wrong_shape(self):
        self.assertIsNone(src.parse_jolpica({'x': 1}, 2026))
        self.assertIsNone(src.parse_jolpica({'MRData': {'RaceTable': {'Races': [{'season': '2025'}]}}}, 2026))

    def test_fetch_size_limit(self):
        import http.server
        import threading

        class H(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'[' + b'1,' * 2000 + b'1]')

            def log_message(self, *a):
                pass

        srv = http.server.HTTPServer(('127.0.0.1', 0), H)
        threading.Thread(target=srv.handle_request, daemon=True).start()
        self.assertIsNone(src.fetch_json(f'http://127.0.0.1:{srv.server_port}/', max_bytes=100, timeout=5))
        srv.server_close()


class Outputs(unittest.TestCase):
    def test_stable_ids_ignore_round(self):
        a = out.stable_ids(2026, [{'round': '4', 'Circuit': {'circuitId': 'miami'}}])
        b = out.stable_ids(2026, [{'round': '3', 'Circuit': {'circuitId': 'miami'}}])
        self.assertEqual(a, b)
        self.assertEqual(out.stable_ids(2020, [{'Circuit': {'circuitId': 'x'}}] * 2), ['2020-x', '2020-x-2'])

    def test_ics_escaping_and_folding(self):
        s = {'id': '2026-miami-race', 'kind': 'race', 'season': '2026', 'round': '4',
             'gp': 'Grand Prix; test, \\ <b>\n' + 'ż' * 60, 'start': datetime(2026, 5, 3, 17, tzinfo=UTC)}
        ics = out.build_ics([s], [], datetime(2026, 5, 1, tzinfo=UTC))
        self.assertIn('UID:2026-miami-race@pitwall-f1', ics)
        self.assertIn('Grand Prix\\; test\\, \\\\ b', ics)
        self.assertNotIn('<b>', ics)
        for line in ics.split('\r\n'):
            self.assertLessEqual(len(line.encode('utf-8')), 75)
        self.assertTrue(ics.endswith('END:VCALENDAR\r\n'))

    def test_ics_marks_cancelled(self):
        s = {'id': '2026-miami-race', 'kind': 'race', 'season': '2026', 'round': '4', 'gp': 'GP', 'start': datetime(2026, 5, 3, 17, tzinfo=UTC)}
        ics = out.build_ics([], [s], datetime(2026, 5, 1, tzinfo=UTC))
        self.assertIn('STATUS:CANCELLED', ics)
        self.assertIn('ODWOŁANE', ics)

    def test_push_json_only_upcoming_push_kinds(self):
        now = datetime(2026, 5, 1, tzinfo=UTC)
        mk = lambda k, d: {'id': f'x-{k}', 'kind': k, 'season': '2026', 'round': '4', 'gp': 'GP', 'start': d, 'agree': 2}
        j = out.push_json([mk('fp1', datetime(2026, 5, 2, tzinfo=UTC)), mk('race', datetime(2026, 5, 3, tzinfo=UTC)), mk('quali', datetime(2026, 4, 1, tzinfo=UTC))], now, {2026: True})
        self.assertEqual([s['id'] for s in j['sessions']], ['x-race'])
        self.assertEqual(j['complete'], ['2026'])

    def test_polish_names_from_pl_ts(self):
        names = out.gp_names_pl(os.path.join(os.path.dirname(__file__), '..', 'src', 'lib', 'pl.ts'))
        self.assertEqual(out.race_name_pl('Miami Grand Prix', names), 'Grand Prix Miami')
        self.assertEqual(out.race_name_pl('Saudi Arabian Grand Prix', names), 'Grand Prix Arabii Saudyjskiej')


if __name__ == '__main__':
    unittest.main()
