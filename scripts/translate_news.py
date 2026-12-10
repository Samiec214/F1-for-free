#!/usr/bin/env python3
"""
Tłumaczy tytuły i zajawki newsów (public/data/news.json) na polski – za darmo.

Silnik główny: model językowy Gemma 4 w Cloudflare Workers AI (darmowy limit 10 000 „neuronów” dziennie, z dużym
zapasem). Tłumaczy całe nagłówki naraz, z kontekstem F1 i słowniczkiem, więc brzmi jak polski serwis sportowy,
a nie słowo w słowo. Potrzebuje sekretów CLOUDFLARE_ACCOUNT_ID i CLOUDFLARE_AI_TOKEN (albo CLOUDFLARE_API_TOKEN
z uprawnieniem „Workers AI”). Gdy ich nie ma albo limit się skończy, działa zapas poniżej.

Zapas: otwarty model quickmt en→pl (licencja CC BY 4.0, CTranslate2 + SentencePiece), uruchamiany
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

MT = 'quickmt-en-pl-v12'  # zmiana wersji = ponowne tłumaczenie po poprawkach słownika
MT_REPO = 'https://huggingface.co/quickmt/quickmt-en-pl/resolve/main/'
MT_FILES = ['config.json', 'model.bin', 'source_vocabulary.json', 'target_vocabulary.json', 'src.spm.model', 'tgt.spm.model']
AI_MODEL = '@cf/google/gemma-4-26b-a4b-it'
AI = 'cf-gemma-4-v4'  # zmiana wersji = ponowne tłumaczenie wszystkiego po poprawkach polecenia
AI_BATCH = 5
AI_BUDGET = 15 * 60  # sekund na jedno uruchomienie; resztę dokończy następna publikacja
AI_PROMPT = """Jesteś redaktorem polskiego serwisu o Formule 1. Przetłumacz na polski tytuły i zajawki newsów z angielskich
serwisów. Pisz naturalnym, zwięzłym językiem polskiego dziennikarstwa sportowego, a nie słowo w słowo: idiomy i żargon
oddawaj sensem (np. „bid to overturn” = „próba zmiany”, „dig at” = „przytyk”, „maiden” = „pierwszy”, „storms to victory”
= „pewnie wygrywa”, „charging to victory” = „wygrywając po ataku”). Nie dodawaj ani nie pomijaj informacji,
nie dopisuj komentarzy ani kontekstu, którego nie ma w oryginale. Pisz poprawną polszczyzną, bez literówek.
Tytuł ma brzmieć jak tytuł polskiego portalu (krótko, bez kalk z angielskiego szyku).
Terminy F1: stewards = sędziowie; grid = pole startowe; pole (position) = pole position; pit lane / pits = aleja serwisowa;
pit stop = pit stop; constructors' championship / standings = klasyfikacja konstruktorów; drivers' championship =
klasyfikacja kierowców; Driver of the Day = Kierowca Dnia; rookie = debiutant; team-mate = kolega z zespołu;
podium = podium; DNF / retire = nie ukończyć / wycofać się z wyścigu; marshal = porządkowy; sprint = sprint;
practice = trening; qualifying = kwalifikacje; post-season test = testy posezonowe; pre-season testing = testy
przedsezonowe; reserve driver = kierowca rezerwowy; junior programme = program juniorski; race engineer = inżynier
wyścigowy; team principal = szef zespołu; power unit = jednostka napędowa; right of review = wniosek o ponowne
rozpatrzenie; Power Rankings, Beyond The Grid, F1 Academy, Spotlight – bez tłumaczenia.
Nazwisk, nazw zespołów, torów i Grand Prix nie tłumacz – zawsze „Abu Dhabi” (nigdy „Abu Zabi”), Miami, Yas Marina, ale odmieniaj je po polsku
(McLarena, Red Bulla, Verstappena). Zachowaj płeć osób (np. Ella Hakkinen to kobieta, Mika Hakkinen – mężczyzna).
Zajawki bywają ucięte i kończą się „…” – wtedy przetłumacz to, co jest, i też zakończ „…”.
W tekście używaj wyłącznie polskich cudzysłowów „…”, nigdy prostych "…" (psują JSON).
Oceń też, jak ważny jest news dla kibica F1 – pole "imp" od 1 do 5, surowo:
5 = przełomowe (mistrzostwo, transfer czołowego kierowcy, zmiana szefa zespołu, duża kara lub decyzja FIA, wypadek,
nowy zespół lub producent, wielka zmiana przepisów); 4 = ważne i konkretne (wynik wyścigu lub kwalifikacji, potwierdzony
kontrakt, oficjalny kalendarz lub zmiana przepisów, istotna kara, odwołanie, poważna awaria); 3 = zwykłe (zapowiedzi,
analizy, wywiady z ciekawą informacją); 2 = mało ważne (opinie, plotki bez konkretów, cytaty, ciekawostki, statystyki);
1 = zbędne (galerie, quizy, podcasty, reklamy, bilety, gadżety, rankingi redakcji, „zwycięzcy i przegrani”).
Odpowiedz WYŁĄCZNIE tablicą JSON w tej samej kolejności: [{"id": 0, "title": "...", "excerpt": "...", "imp": 3}, ...].
Pusta zajawka zostaje pusta."""
AI_FIX_PROMPT = """Jesteś korektorem polskiego serwisu o Formule 1. Dostajesz angielskie oryginały newsów i ich polskie
tłumaczenia. Popraw w tłumaczeniach błędy: literówki, złą odmianę nazwisk i nazw (np. „Miki Häkkinena”, „Leclerca”,
„Antonellego”), błędy gramatyczne i składniowe, kalki z angielskiego i zdania, które brzmią nienaturalnie po polsku.
Sprawdź, czy sens zgadza się z oryginałem; jeśli nie – popraw. Nie dopisuj niczego, czego nie ma w oryginale, nie skracaj
i nie zmieniaj tego, co jest dobre. Zawsze „Abu Dhabi”. Używaj tylko polskich cudzysłowów „…”, nigdy prostych "…".
Odpowiedz WYŁĄCZNIE tablicą JSON w tej samej kolejności: [{"id": 0, "title": "...", "excerpt": "..."}, ...].
Pusta zajawka zostaje pusta."""
MT_DIR = os.environ.get('NEWS_MT_DIR', os.path.expanduser('~/.cache/pitwall/quickmt-en-pl'))
SENT_RE = re.compile(r'(?<=[.!?…])\s+(?=["“‘\'A-Z0-9])')

ORDINALS = ('first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth '
            'fifteenth sixteenth seventeenth eighteenth nineteenth twentieth twenty-first twenty-second').split()
TEAMS = r"(McLaren|Red Bull|Ferrari|Mercedes|Williams|Haas|Alpine|Aston Martin|Racing Bulls|Audi|Cadillac|Sauber)"
PLACES = (r"(Abu Dhabi|Yas Marina|Qatar|Las Vegas|Brazil|Interlagos|Mexico|Austin|Singapore|Baku|Monza|Zandvoort|Spa|"
          r"Hungary|Silverstone|Austria|Spielberg|Barcelona|Madrid|Monaco|Imola|Miami|Jeddah|Bahrain|Suzuka|Japan|"
          r"China|Shanghai|Melbourne|Australia|Canada|Montreal)")
NUMBERS = 'one two three four five six seven eight nine ten eleven twelve'.split()
# Słownik F1. PRE: angielski „język nagłówków” zamieniamy na pełniejsze zdania, które model rozumie.
PRE = [
    # typografia: krzywe apostrofy myliły model („McLaren’s” zostawało po angielsku)
    (r"[’‘]", "'"),
    (r"(^|\s)'([^']{2,60})'(?=[\s.,:;!?-]|$)", r'\1"\2"'),
    # zespoły i osoby
    (TEAMS + r"'s? (?!" + PLACES + r")(?=(?:[A-Z][a-z]+ ){1,2}[A-Z][a-z]+\b)",
     lambda m: ('The' if m.start() == 0 else 'the') + f' {m.group(1)} driver '),
    (r"^Brown\b", 'Zak Brown'),
    (r"\b(\w+) on (?=[A-Z][\w']+(?:'s)? )", lambda m: m.group(0) if m.group(1)[0].islower() else m.group(1) + ' about '),
    # pole position, pole startowe, kwalifikacje
    (r"\bpole-?sitters?\b", 'driver who started in first place'),
    (r"\bPole-?sitters?\b", 'Driver who started in first place'),
    (r"\bpole position\b", 'POLEPOS'),
    (r"\b[Pp]ole\b(?! credentials)", 'POLEPOS'),
    (r"\bPOLEPOS credentials\b", 'chances for POLEPOS'),
    (r"\bpole credentials\b", 'chances for POLEPOS'),
    (r"\bPOLEPOS lap\b", 'lap that gave him POLEPOS'),
    (r"\bOFFICIAL GRID\b", 'Official starting positions'),
    (r"\b(full )?(official )?starting order\b", r'\1\2starting positions'),
    (r"\b(starting )?grid\b(?! penalty| drop)", 'starting positions'),
    (r"\bGrid\b", 'Starting positions'),
    (r"\bon the starting positions\b", 'in the starting positions'),
    (r"\bon the front row\b", 'in the first row at the start'),
    (r"\bfront row\b", 'first row at the start'),
    (r"\bopening lap\b", 'first lap'),
    (r"\bfinal flying lap\b", 'last fast lap'),
    (r"\bflying lap\b", 'fast lap'),
    (r"\b(?:at|in) [Tt]urn (\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b",
     lambda m: 'in the ' + ORDINALS[(int(m.group(1)) if m.group(1).isdigit() else NUMBERS.index(m.group(1)) + 1) - 1] + ' corner'),
    (r"\btowing tactics\b", 'tactics of driving in the slipstream'),
    (r"\bqualified behind (his teammate|his team mate|his team-mate|\w+)\b", r'was slower than \1 in qualifying'),
    (r"\b(after )?qualifying behind (his teammate|his team mate|his team-mate|\w+)( again)?\b",
     lambda m: f"{m.group(1) or ''}{m.group(2)} beat him in qualifying{m.group(3) or ''}"),
    (r"\bqualifying deficit\b", 'loss of time in qualifying'),
    (r"\bqualifying disappointment\b", 'disappointing qualifying'),
    (r"\bpace swing\b", 'change of pace'),
    (r"\bpractice pace\b", 'pace in free practice'),
    (r"\bcar's balance\b", "car's handling"),
    # wyprzedzanie i wyścig
    (r"\bmaiden (F1 |Formula 1 |GP |grand prix )?podium\b", 'first podium finish of his career'),
    (r"\bmaiden (F1 |Formula 1 |Formula One |GP |grand prix )?(win|victory|POLEPOS|points)\b", r'first \1\2 of his career'),
    (r"\bclaim(s|ed|ing)?\b(?= (his|her|their|its|a|an|the|first|maiden|victory|POLEPOS|\w+th|second|third|P\d))",
     lambda m: {'': 'take', 's': 'takes', 'ed': 'took', 'ing': 'taking'}[m.group(1) or '']),
    (r"\b(re)?pass(es|ed|ing)? (?=(?:[A-Z][a-z]+|four|three|two|five|several|\w+ cars)\b)",
     lambda m: {None: 'overtake', 'es': 'overtakes', 'ed': 'overtook', 'ing': 'overtaking'}[m.group(2)] + (' again ' if m.group(1) else ' ')),
    (r"\bovertake again (\w+)", r'overtake \1 again'),
    (r"\bwith (a |an )?(penultimate|final|last)-lap (move|pass|overtake)\b", r'with an overtake on the \2 lap'),
    (r"\b(penultimate|final|last)-lap (move|pass|overtake)\b", r'overtake on the \1 lap'),
    (r"\bwith a pass on\b", 'with an overtake on'),
    (r"\boverhauls\b", 'overtakes'),
    (r"\bstorms to (\w+ )?(victory|win)\b", r'takes a \1victory'),
    (r"\bstorms to\b", 'drives to'),
    (r"\bsnatches\b", 'takes'),
    (r"\bsnatched\b", 'took'),
    (PLACES + r" (?:GP )?(win|victory|thriller)\b", r'\2 in \1'),
    (r"\bone of his great(est)? (drives|races)\b", 'one of his best performances'),
    (r"\bhis great (drive|race)\b", 'his excellent performance'),
    (r"\bmakes major statement\b", 'sends a strong message'),
    (r"\bhero-to-zero drive\b", 'fall from hero to zero'),
    (r"\b(great|brilliant|stunning|superb|stellar) drive\b", r'\1 race'),
    (r"\brollercoaster\b", 'dramatic'),
    (r"\bfirst-lap nightmare\b", 'nightmare on the first lap'),
    (r"\bcrash(es|ed)? out\b", lambda m: {None: 'crash and drop out of the race', 'es': 'crashes and drops out of the race', 'ed': 'crashed and dropped out of the race'}[m.group(1)]),
    (r"\bretire(s|d)?\b(?! from)", lambda m: {None: 'drop out of the race', 's': 'drops out of the race', 'd': 'dropped out of the race'}[m.group(1)]),
    (r"\bDNF\b", 'retirement from the race'),
    (r"\bto the (chequered |checkered )?flag\b", 'until the finish'),
    (r"\bin (the )?pits\b", 'in the pit lane'),
    (r"\bone-stop strategy\b", 'strategy with one pit stop'),
    (r"\btwo-stop strategy\b", 'strategy with two pit stops'),
    (r"\bPitting a lap earlier\b", 'A pit stop one lap earlier'),
    (r"\bpitting a lap earlier\b", 'a pit stop one lap earlier'),
    (r"\bPitting\b", 'Making a pit stop'),
    (r"\bpitting\b", 'making a pit stop'),
    (r"\bfought his way back to the front\b", 'fought his way back to the lead'),
    (r"\bheld (\w+(?: \w+)?) back\b", r'slowed \1 down'),
    # kary, sędziowie, klasyfikacje
    (r"\b(was|has been|have been|is|were) (hit with|given|handed)( a| an)? (post-race |grid |time |five-second |ten-second )?penalty\b",
     r'received a \4penalty'),
    (r"\b(hit with|given|handed)( a| an)? (post-race |grid |time |five-second |ten-second )?penalty\b", r'receives a \3penalty'),
    (r"\bstewards penali[sz]e\b", 'race judges punish'),
    (r"\b[Ss]tewards\b", lambda m: 'Race judges' if m.group(0)[0] == 'S' else 'race judges'),
    (r"\b[Mm]arshals?\b", lambda m: ('T' if m.group(0)[0] == 'M' else 't') + 'rack worker' + ('s' if m.group(0).endswith('s') else '')),
    (r"\bslips to\b", 'drops to'),
    (r", dropping (\w+) (behind|to)\b", r', and \1 drops \2'),
    (r"\b(clinches|secures|seals) (\w+th|second|third|first)\b", r'finishes \2'),
    (r"\bP(1\d|2[0-2]|[1-9])\b", lambda m: ORDINALS[int(m.group(1)) - 1] + ' place'),
    (r"\b[Cc]onstructors' standings\b", "constructors' championship"),
    (r"\b[Tt]eams' (standings|championship)\b", "constructors' championship"),
    (r"\bcost cap\b", 'budget limit'),
    (r"\bgoverning body\b", 'federation'),
    (r"\bminor placings\b", 'lower places'),
    (r"\boutgoing world champion\b", "last year's world champion"),
    (r"\bpecking order shake-up\b", 'change in the order of strength'),
    # ludzie i wypowiedzi
    (r"\bis your (.{0,30}?)Driver of the Day\b", r'is the \1Driver of the Day'),
    (r"\bpicks up the Driver of the Day vote\b", 'wins the Driver of the Day vote'),
    (r"\bshares mixed emotions\b", 'has mixed emotions'),
    (r"\ba pain for the team\b", 'a burden for the team'),
    (r"'s slump\b", "'s drop in form"),
    (r"\bslump from\b", 'fall from'),
    (r"\b(ecstatic|delighted|happy) for\b", r'very happy for'),
    (r"\becstatic\b", 'delighted'),
    (r"\bstellar\b", 'excellent'),
    (r"\bglad to see the back of\b", 'glad to say goodbye to'),
    (r"\b(was|were|got|gets) caught out\b", r'\1 surprised'),
    (r"\bborderline unsafe\b", 'almost dangerous'),
    (r"\blanding a dig at\b", 'criticising'),
    (r"\bruffle feathers\b", 'cause irritation'),
    (r"\bunder-the-radar step\b", 'unnoticed step forward'),
    (r"\bjunior driver\b", 'junior'),
    (r"\blate uncle\b", 'deceased uncle'),
    (r"\bto sign off\b", 'to end the season'),
    (r"\blands (a |an )?(\d+-year )?contract\b", r'gets a \2contract'),
    (r"\bbest shot at\b", 'best chance of'),
    (r"\b(\w+) (proud|happy|delighted|frustrated|disappointed|furious) as\b", r'\1 is \2 because'),
    (r"\b(\w+) to stay at (\w+(?: \w+)?) as\b", r'\1 will stay at \2 because'),
    (r"\bas (the )?driver who started\b", "while the driver who started"),
    (r" as (?=[A-Z])", ', while '),
    (r"\b[Rr]ookie\b", 'debut driver'),
    (r"\bsilly season\b", 'driver transfer market'),
    (r"\bteam[- ]?mate\b", 'teammate'),
    (r"\b(charge|climb|drive) through the field\b", r'\1 past rivals'),
    (r"\bPOLEPOS\b", 'pole position'),
]
PRE_RE = [(re.compile(a), b) for a, b in PRE]
# POST: polskie poprawki typowych potknięć modelu i terminów F1.
POST = [
    (r"\b[Ss]tewardowie\b", 'Sędziowie'),
    (r"\bstewardów\b", 'sędziów'),
    (r"\brankingu konstruktorów\b", 'klasyfikacji konstruktorów'),
    (r"\branking konstruktorów\b", 'klasyfikacja konstruktorów'),
    (r"\bklasyfikacji drużyn\b", 'klasyfikacji konstruktorów'),
    (r"\blimit(u|ów)? kosztów\b", 'limitu budżetowego'),
    (r"\bKierowca McLaren\b", 'Kierowca McLarena'),
    (r"\bFerrari poprosił\b", 'Ferrari poprosiło'),
    (r"\bo jeden okrążenie\b", 'o jedno okrążenie'),
    (r"\bjeden okrążenie\b", 'jedno okrążenie'),
    (r"\b(?:pierwsze miejsce na podium|pierwsze podium) w (?:swojej )?karierze\b", 'pierwsze podium w karierze'),
    (r"\bprzechodzi na emeryturę z wyścigu\b", 'odpada z wyścigu'),
    (r"\bprzeszedł na emeryturę z wyścigu\b", 'odpadł z wyścigu'),
    (r"\b(rzędu |rząd |polu )?siatki startowej\b", lambda m: (m.group(1) or '') + 'pola startowego'),
    (r"\bsiatce startowej\b", 'polu startowym'),
    (r"\bna siatce\b", 'na polu startowym'),
    (r"\b[Ss]iatk(a|i|ę|ą) startow\w+\b", lambda m: ('P' if m.group(0)[0] == 'S' else 'p') + 'ole startowe'),
    (r"\bbiegun(ie|a|em)?\b", 'pole position'),
    (r"\b(?:w|na) dołach\b", 'w alei serwisowej'),
    (r"\b[Mm]arszał(ek|ka|kowi)\b", lambda m: ('P' if m.group(0)[0] == 'M' else 'p') + {'ek': 'orządkowy', 'ka': 'orządkowego', 'kowi': 'orządkowemu'}[m.group(1)]),
    (r"\bprzech(odzi|odząc|odził) na emeryturę\b", lambda m: {'odzi': 'odpada z wyścigu', 'odząc': 'odpadając z wyścigu', 'odził': 'odpadł z wyścigu'}[m.group(1)]),
    (r"\bprzeszedł na emeryturę\b", 'odpadł z wyścigu'),
    (r"\bz wyścigu z wyścigu\b", 'z wyścigu'),
    (r"\b[Pp]racownik (gąsienicowy|toru|torowy)\b", lambda m: ('P' if m.group(0)[0] == 'P' else 'p') + 'orządkowy'),
    (r"\bmistrzostw(ach|a|ie) drużyn\b", lambda m: {'ach': 'klasyfikacji', 'a': 'klasyfikacja', 'ie': 'klasyfikacji'}[m.group(1)] + ' konstruktorów'),
    (r"\bw rankingu\b", 'w klasyfikacji'),
    (r"\b([Kk]ierowc\w+) Red Bull F1\b", r'\1 Red Bulla'),
    (r"\b([Kk]ierowc\w+) (Red Bull|McLaren)\b(?!\w)", lambda m: f'{m.group(1)} {m.group(2)}a'),
    (r"\bw poślizgu\b", 'w cieniu aerodynamicznym'),
    (r"\b(\w+m) rogu\b", r'\1 zakręcie'),
    (r"\b[Zz]amówieni\w* (startow\w+|rozpoczęcia)\b", lambda m: ('K' if m.group(0)[0] == 'Z' else 'k') + 'olejność startowa'),
    (r"\bZAMÓWIENIE ROZPOCZĘCIA\b", 'KOLEJNOŚĆ STARTOWA'),
    (r"\b[Kk]ierowc(a|ą|ę|y|ę) [Dd]nia\b", lambda m: 'Kierowc' + m.group(1) + ' Dnia'),
    (r"\b[Kk]ierowcę weekendowego\b", 'Kierowcę Weekendu'),
    (r"\bna wybiegu\b", 'w padoku'),
    (r"\bmłodszy kierowca\b", 'junior'),
    (r"\bmłodszego kierowcy\b", 'juniora'),
    (r"\btempo praktyki\b", 'tempo z treningów'),
]
POST_RE = [(re.compile(a), b) for a, b in POST]


def pre(s):
    for rx, rep in PRE_RE:
        s = rx.sub(rep, s)
    return s


def post(s):
    for rx, rep in POST_RE:
        s = rx.sub(rep, s)
    # polskie cudzysłowy; niedomknięty cudzysłów usuwamy
    s = re.sub(r'["“]([^"”]+)["”]', r'„\1”', s)
    s = s.replace("'", '’') if s.count("'") == 1 else s
    if s.count('"') % 2:
        s = s.replace('"', '')
    return s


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
        self.tr = ctranslate2.Translator(path, device='cpu', compute_type='int8', inter_threads=1, intra_threads=os.cpu_count() or 2)
        self.src = sentencepiece.SentencePieceProcessor(model_file=os.path.join(path, 'src.spm.model'))
        self.tgt = sentencepiece.SentencePieceProcessor(model_file=os.path.join(path, 'tgt.spm.model'))

    def batch(self, texts):
        sents, owner = [], []
        for i, t in enumerate(texts):
            for s in SENT_RE.split(pre(t.strip())) if t.strip() else []:
                sents.append(s)
                owner.append(i)
        if not sents:
            return ['' for _ in texts]
        res = self.tr.translate_batch([self.src.encode(s, out_type=str) for s in sents], beam_size=5,
                                      max_batch_size=32, replace_unknowns=True)
        out = [[] for _ in texts]
        for i, r in zip(owner, res):
            out[i].append(self.tgt.decode(r.hypotheses[0]))
        return [post(tidy(' '.join(parts))) for parts in out]

    def translate(self, items):
        titles = self.batch([i['title'] for i in items])
        excerpts = self.batch([i.get('excerpt', '') for i in items])
        return [{'title': t, 'excerpt': e} if t else None for t, e in zip(titles, excerpts)]


class WorkersAI:
    """Etap główny: model językowy w Cloudflare Workers AI, po 10 newsów w jednym zapytaniu."""

    engine = AI

    def __init__(self):
        self.account = os.environ.get('CLOUDFLARE_ACCOUNT_ID', '').strip()
        self.token = (os.environ.get('CLOUDFLARE_AI_TOKEN') or os.environ.get('CLOUDFLARE_API_TOKEN') or '').strip()
        if not (self.account and self.token):
            raise RuntimeError('brak CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_AI_TOKEN')

    def ask(self, items, prompt=AI_PROMPT, drafts=None):
        payload = [{'id': n, 'title': i['title'], 'excerpt': i.get('excerpt', '')} for n, i in enumerate(items)]
        if drafts is not None:  # korekta: oryginał obok gotowego tłumaczenia
            payload = [{'id': n, 'en': {'title': i['title'], 'excerpt': i.get('excerpt', '')},
                        'pl': {'title': d['title'], 'excerpt': d['excerpt']}} for n, (i, d) in enumerate(zip(items, drafts))]
        body = json.dumps({
            'messages': [{'role': 'system', 'content': prompt},
                         {'role': 'user', 'content': json.dumps(payload, ensure_ascii=False)}],
            'temperature': 0.2,
            'max_completion_tokens': 6000,
            # Gemma 4 potrafi „myśleć” przed odpowiedzią: to zjada limit słów i czas, a tu jest zbędne
            'chat_template_kwargs': {'enable_thinking': False},
        }).encode()
        url = f'https://api.cloudflare.com/client/v4/accounts/{self.account}/ai/run/{AI_MODEL}'
        req = urllib.request.Request(url, data=body, method='POST', headers={
            'Authorization': f'Bearer {self.token}', 'Content-Type': 'application/json', 'User-Agent': UA})
        with urllib.request.urlopen(req, timeout=180) as r:
            data = json.load(r)
        text = answer_text(data)
        res = data.get('result', {}) if isinstance(data, dict) else {}
        choice = (res.get('choices') or [{}])[0] if isinstance(res, dict) else {}
        self.last = f"finish={choice.get('finish_reason')} usage={res.get('usage')} tekst={text[:300]!r}"
        return text

    def translate(self, items):
        text = self.ask(items)
        out, imp = parse_ai(text, items), parse_imp(text, len(items))
        if sum(1 for t, _ in out if t) < len(items):
            print(f'Workers AI: odrzucone {sum(1 for t, _ in out if not t)}/{len(items)} –', self.last)
        drafts = [{'title': polish(t), 'excerpt': polish(e), 'imp': i} if t else None for (t, e), i in zip(out, imp)]
        return self.proofread(items, drafts)

    def proofread(self, items, drafts):
        """Etap 2: korekta językowa każdego nowego tłumaczenia; gdy się nie uda, zostaje wersja z etapu 1."""
        idx = [n for n, d in enumerate(drafts) if d]
        if not idx:
            return drafts
        try:
            fixed = parse_ai(self.ask([items[n] for n in idx], AI_FIX_PROMPT, [drafts[n] for n in idx]),
                             [items[n] for n in idx])
        except Exception as e:
            print('Workers AI: korekta pominięta –', type(e).__name__, e)
            return drafts
        out = list(drafts)
        for n, (t, e) in zip(idx, fixed):
            if t:
                out[n] = {'title': polish(t), 'excerpt': polish(e), 'imp': drafts[n].get('imp')}
        return out


def answer_text(data):
    """Tekst odpowiedzi z Workers AI (nowsze modele: format OpenAI, starsze: result.response)."""
    res = data.get('result', data) if isinstance(data, dict) else {}
    if isinstance(res.get('response'), str):
        return res['response']
    if isinstance(res.get('response'), (list, dict)):
        return json.dumps(res['response'], ensure_ascii=False)
    choices = res.get('choices') or []
    return (choices[0].get('message') or {}).get('content') or '' if choices else ''


def parse_ai(text, items):
    """Zamienia odpowiedź modelu na pary (tytuł, zajawka); to, co podejrzane, odrzuca (None → zapas)."""
    text = re.sub(r'^\s*```(?:json)?|```\s*$', '', text or '').strip()
    start, end = text.find('['), text.rfind(']')
    try:
        rows = json.loads(text[start:end + 1]) if start >= 0 else []
    except ValueError:  # np. prosty cudzysłów w środku tekstu – wyciągamy pola wprost
        rows = [{'id': m.group(1), 'title': m.group(2), 'excerpt': m.group(3)} for m in re.finditer(
            r'"id"\s*:\s*"?(\d+)"?\s*,\s*"title"\s*:\s*"(.*?)"\s*,\s*"excerpt"\s*:\s*"(.*?)"\s*}', text, re.S)]
    if isinstance(rows, dict):  # czasem model owija tablicę w obiekt
        rows = next((v for v in rows.values() if isinstance(v, list)), [])
    rows = [r for r in rows if isinstance(r, dict)]
    by_id = {str(r.get('id')).strip(): r for r in rows}
    out = []
    for n, item in enumerate(items):
        r = by_id.get(str(n)) or (rows[n] if len(rows) == len(items) else {})
        t, e = str(r.get('title') or '').strip(), str(r.get('excerpt') or '').strip()
        src_e = item.get('excerpt', '').strip()
        ok = (t and len(t) < 3 * len(item['title']) + 40 and not re.search(r'[\u0400-\u04ff\u4e00-\u9fff]', t + e)
              and (bool(e) == bool(src_e)) and len(e) < 3 * len(src_e) + 40)
        out.append((t, e) if ok else (None, None))
    return out


def parse_imp(text, count):
    """Ocena ważności 1–5 dla każdego newsa (None, gdy model jej nie podał)."""
    found = {int(m.group(1)): int(m.group(2)) for m in re.finditer(
        r'"id"\s*:\s*"?(\d+)"?[^{}]*?"imp"\s*:\s*"?([1-5])', text or '', re.S)}
    return [found.get(n) for n in range(count)]


def polish(s):
    """Polskie cudzysłowy i porządek w odstępach."""
    s = re.sub(r'\s+', ' ', s or '').strip()
    s = re.sub(r'["“]([^"”„]+)["”]', r'„\1”', s)
    s = re.sub(r'\bAbu Zabi\b', 'Abu Dhabi', s)
    s = re.sub(r'\bpowystępow(\w+)', r'posezonow\1', s)
    return s.replace('...', '…')


def tidy(s):
    s = re.sub(r'\s+([,.;:!?…])', r'\1', s or '')
    s = re.sub(r'\s+', ' ', s).strip().strip('"')
    return s[:1].upper() + s[1:]


def done_by(item, engines):
    pl = item.get('pl')
    return bool(pl and pl.get('src') == source_key(item) and pl.get('engine') in engines)


def run_ai(items, ai):
    todo = [i for i in items if not done_by(i, (AI,))]
    done, t0 = 0, time.monotonic()
    for start in range(0, len(todo), AI_BATCH):
        if time.monotonic() - t0 > AI_BUDGET:
            print(f'Workers AI: limit czasu, zostało {len(todo) - start} na następny raz')
            break
        chunk = todo[start:start + AI_BATCH]
        try:
            res = ai.translate(chunk)
        except Exception as e:  # limit dzienny, sieć itp. – reszta zostaje dla zapasu albo na następny raz
            print('Workers AI: przerwano –', type(e).__name__, e)
            break
        for item, pl in zip(chunk, res):
            if not pl and len(chunk) > 1:  # nieudana paczka: ten news jeszcze raz, osobno
                try:
                    pl = ai.translate([item])[0]
                except Exception as e:
                    print('Workers AI: pojedynczy news –', type(e).__name__, e)
            if pl:
                item['pl'] = {**pl, 'src': source_key(item), 'engine': AI}
                done += 1
    return done


def run_mt(items, mt):
    todo = [i for i in items if not done_by(i, (AI, MT))]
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
        n = run_ai(items, WorkersAI())
        print(f'Workers AI ({AI_MODEL}): {n} przetłumaczonych w {time.monotonic() - t0:.0f} s')
    except Exception as e:
        print('Workers AI niedostępne:', type(e).__name__, e)
    if any(not done_by(i, (AI, MT)) for i in items):
        t0 = time.monotonic()
        try:
            n = run_mt(items, QuickMT())
            print(f'quickmt (zapas): {n} przetłumaczonych w {time.monotonic() - t0:.0f} s')
        except Exception as e:
            print('quickmt niedostępny:', type(e).__name__, e)
    for i in items:  # stare lub nieaktualne przekłady (np. z Argos) – lepiej pokazać oryginał
        if not done_by(i, (AI, MT)):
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
            print(f"PL [{pl.get('engine')}]: {pl.get('title')}\n    {pl.get('excerpt')}")


if __name__ == '__main__':
    main()
