# Przelicza f1-circuits.geojson (bacinger/f1-circuits, MIT) na src/data/circuits.json:
# python3 scripts/circuits.py f1-circuits.geojson src/data/circuits.json
import json, math, sys
src, out = sys.argv[1], sys.argv[2]
d = json.load(open(src))

# Kierunek jazdy (Wikipedia: List of Formula One circuits). None = ósemka / bez zmian.
CW = True; ACW = False
DIRECTION = {
 'au-1953': CW, 'bh-2002': CW, 'cn-2004': CW, 'es-1991': CW, 'mc-1929': CW, 'ca-1978': CW, 'fr-1969': CW,
 'at-1969': CW, 'gb-1948': CW, 'de-1932': CW, 'hu-1986': CW, 'be-1925': CW, 'it-1922': CW, 'sg-2008': ACW,
 'ru-2014': CW, 'jp-1962': None, 'us-2012': ACW, 'mx-1962': CW, 'br-1940': ACW, 'ae-2009': ACW,
 'it-1953': ACW, 'de-1927': CW, 'pt-2008': CW, 'it-1914': CW, 'my-1999': CW, 'tr-2005': ACW, 'nl-1948': CW,
 'fr-1960': CW, 'pt-1972': CW, 'br-1977': ACW, 'sa-2021': ACW, 'us-2022': ACW, 'qa-2004': CW, 'es-2026': CW,
 'az-2016': ACW, 'us-2023': ACW, 'us-1909': CW, 'ar-1952': CW, 'za-1961': None, 'us-1956': CW,
}
# Sezony F1, w których obecny kształt toru odpowiada układowi użytemu w wyścigu.
# (od, do) – do=None oznacza "do dziś". Brak wpisu = mapy nie pokazujemy (tory historyczne / niepewne).
SEASONS = {
 'au-1953': (2022, None),  # przebudowa 2022 (usunięta szykana 9-10)
 'bh-2002': (2004, None),
 'cn-2004': (2004, None),
 'es-1991': (2023, None),  # bez szykany przed ostatnim zakrętem od 2023
 'mc-1929': (2004, None),  # zmiany przy basenie 2003 i Rascasse 2004
 'ca-1978': (2002, None),
 'fr-1969': (2018, None),
 'at-1969': (1997, None),  # A1-Ring / Red Bull Ring
 'gb-1948': (2011, None),  # układ Arena i nowa linia startu od 2011
 'de-1932': (2002, None),
 'hu-1986': (2003, None),
 'be-1925': (2007, None),
 'it-1922': (2000, None),
 'sg-2008': (2023, None),  # nowy odcinek przy zatoce od 2023
 'ru-2014': (2014, None),
 'jp-1962': (2003, None),
 'us-2012': (2012, None),
 'mx-1962': (2015, None),
 'br-1940': (2000, None),
 'ae-2009': (2021, None),  # przebudowa 2021
 'it-1953': (2020, None),
 'de-1927': (2002, None),
 'pt-2008': (2020, None),
 'it-1914': (2020, None),
 'my-1999': (1999, None),
 'tr-2005': (2005, None),
 'nl-1948': (2021, None),
 'fr-1960': (2003, None),
 'br-1977': (1981, 1989),
 'sa-2021': (2021, None),
 'us-2022': (2022, None),
 'qa-2004': (2021, None),
 'es-2026': (2026, None),
 'az-2016': (2016, None),
 'us-2023': (2023, None),
}

def signed_area(xy):
    # dodatnie = zgodnie z ruchem wskazówek zegara na ekranie (oś y w dół)
    return sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(xy, xy[1:] + xy[:1])) / 2

res = []
for f in d['features']:
    p = f['properties']
    cid = p['id']
    pts = f['geometry']['coordinates']
    if pts[0] == pts[-1]:
        pts = pts[:-1]
    lat0 = sum(c[1] for c in pts) / len(pts)
    lon0 = sum(c[0] for c in pts) / len(pts)
    k = math.cos(math.radians(lat0))
    xy = [((c[0] - lon0) * k, -(c[1] - lat0)) for c in pts]
    want = DIRECTION.get(cid)
    reversed_ = False
    if want is not None and (signed_area(xy) > 0) != want:
        xy = [xy[0]] + xy[:0:-1]  # odwrócenie kierunku, start/meta zostaje w tym samym miejscu
        reversed_ = True
    minx = min(x for x, _ in xy); maxx = max(x for x, _ in xy)
    miny = min(y for _, y in xy); maxy = max(y for _, y in xy)
    s = 1000 / max(maxx - minx, maxy - miny)
    path = [[round((x - minx) * s, 1), round((y - miny) * s, 1)] for x, y in xy]
    path.append(path[0])
    seasons = SEASONS.get(cid)
    res.append({'id': cid, 'name': p['Name'], 'lat': round(lat0, 4), 'lon': round(lon0, 4),
                'from': seasons[0] if seasons else None, 'to': seasons[1] if seasons else None,
                'w': round((maxx - minx) * s, 1), 'h': round((maxy - miny) * s, 1), 'path': path})
    print(f"{cid:8} {'reversed' if reversed_ else 'ok      '} seasons={seasons}")
json.dump(res, open(out, 'w'), separators=(',', ':'))
