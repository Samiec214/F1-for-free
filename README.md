# PitWall – wyniki F1 w jednym miejscu

Nieoficjalna, fanowska aplikacja webowa z wynikami Formuły 1: przejrzysta, ciemny „wyścigowy” motyw, kolory zespołów, działa na komputerze i telefonie.

> Aplikacja **nie** zawiera ani nie udostępnia transmisji wideo. Korzysta wyłącznie z otwartych danych
> ([F1DB](https://github.com/f1db/f1db), [Jolpica F1](https://github.com/jolpica/jolpica-f1), [OpenF1](https://openf1.org)). Nie jest związana z Formułą 1 ani FIA.

## Co jest w środku

| Ekran | Zawartość |
| --- | --- |
| **Start** | Najbliższy weekend z odliczaniem do kolejnej sesji, podium ostatniego wyścigu, top kierowców i konstruktorów, postęp sezonu |
| **Kalendarz** | Wszystkie rundy sezonu, weekendy ze sprintem, godziny sesji w Twojej strefie czasowej |
| **Wyścig** | Wyniki (start → meta, zyski/straty pozycji, najszybsze okrążenie), kwalifikacje Q1–Q3, sprint, program weekendu |
| **Klasyfikacje** | Kierowcy i konstruktorzy + wykres punktów runda po rundzie |
| **Kierowcy** | Karty kierowców sezonu |
| **Profil kierowcy** | Starty, zwycięstwa, podia, pole position, tytuły, punkty w każdym sezonie, ostatnie wyścigi |
| **Symulacja na żywo** | Odtworzenie wyścigu okrążenie po okrążeniu: wieża czasowa z odstępami, pit stopy, schematyczny tor z bolidami, komentarz (zmiany lidera, najszybsze okrążenia, awarie), wykres pozycji. Bolidy jeżdżą po prawdziwej mapie toru (40 torów; dla pozostałych schemat). Prędkość 1×–120×, Spacja = start/pauza, ←/→ = okrążenie. Dane od 1996 r. (pit stopy od 2011) |

Dostępne są wszystkie sezony od 1950 r. (wybór sezonu w prawym górnym rogu).

## Źródła danych

- Wyniki 1950–dziś: [F1DB](https://github.com/f1db/f1db) (licencja CC BY 4.0). `scripts/build_data.py` zamienia najnowsze
  wydanie F1DB na pliki statyczne w `public/data/` (format odpowiedzi Ergast/Jolpica), publikowane razem ze stroną.
  Przeglądanie wyników **nie wysyła więc żadnych zapytań do API** i nie zużywa limitów. Workflow publikacji odświeża
  dane co 6 godzin (F1DB wydaje nową wersję po każdym wyścigu).
- Najnowszy wyścig, którego F1DB jeszcze nie ma, oraz okrążenia/pit stopy do symulacji: [Jolpica F1](https://github.com/jolpica/jolpica-f1) (następca Ergast)
- Biografie kierowców: Wikipedia (CC BY-SA 4.0)
- Prawdziwe pozycje bolidów i kształt toru w symulacji (wyścigi od 2023): [OpenF1](https://openf1.org) (darmowe dane historyczne, użytek niekomercyjny)
- Kształty torów: [bacinger/f1-circuits](https://github.com/bacinger/f1-circuits) (licencja MIT, © Tomislav Bacinger), przeliczone do `src/data/circuits.json`

## Uruchomienie

Wymaga Node.js 20+.

```bash
npm install
python3 scripts/build_data.py   # pobiera F1DB i tworzy public/data/ (ok. 40 MB, nie trafia do gita)
npm run dev      # http://localhost:5173
npm run build    # wersja produkcyjna w katalogu dist/
```

`dist/` to statyczne pliki – można je wrzucić na GitHub Pages, Netlify itp. (aplikacja używa adresów z `#`, więc działa z dowolnego katalogu).

### Cloudflare Pages

Ten sam workflow `.github/workflows/deploy.yml` po zbudowaniu strony wysyła ją też na darmowe Cloudflare Pages
(projekt `pitwall-f1`; inną nazwę można podać w zmiennej repozytorium `CLOUDFLARE_PROJECT_NAME`). Adres strony Cloudflare pokazuje na stronie projektu – jeśli `pitwall-f1.pages.dev` był zajęty, dostaje dopisek, np. `pitwall-f1-abc.pages.dev`. Strona jest budowana w GitHub Actions, a nie przez Cloudflare, bo tylko tam powstają dane
z F1DB i polskie newsy. Jednorazowo trzeba:

1. W Cloudflare: **Workers & Pages → pitwall-f1 → Settings → Build → Branch control** – wyłączyć
   **automatic production branch deployments**, a gałąź podglądu ustawić na **None** (inaczej Cloudflare
   sam zbudowałby stronę bez danych).
2. W Cloudflare: **My Profile → API Tokens → Create Token → Custom token**, uprawnienie
   **Account → Cloudflare Pages → Edit**.
3. W GitHub: **Settings → Secrets and variables → Actions** – dodać sekrety `CLOUDFLARE_API_TOKEN` (token z punktu 2)
   i `CLOUDFLARE_ACCOUNT_ID` (Account ID z panelu Cloudflare).

Bez tych sekretów krok Cloudflare jest pomijany, a GitHub Pages działa jak dotąd.

### GitHub Pages

Workflow `.github/workflows/deploy.yml` buduje i publikuje aplikację po każdym pushu do `main`.
Jednorazowo trzeba włączyć Pages: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
Na darmowym koncie GitHub Pages działa tylko dla repozytoriów publicznych.
Zaplanowane uruchomienia (co 6 h) GitHub wyłącza po 60 dniach bez zmian w repozytorium – wtedy wystarczy je włączyć w zakładce **Actions**.

## Technologia

React 19 + TypeScript + Vite, routing `react-router-dom`, wykresy `recharts`. Brak własnego serwera.

Odpowiedzi API są zapisywane w `localStorage` (stare sezony na 30 dni, bieżący na 10 minut), a zapytania idą w kolejce,
żeby nie przekraczać limitów publicznego API (~4 zapytania/s, ~500/godz.).

```
src/
  api/        klient API (cache + kolejka) i funkcje pobierające dane
  lib/        formatowanie, kolory zespołów, flagi, model symulacji wyścigu
  components/ wspólne elementy interfejsu, wykres punktów, layout
  pages/      ekrany aplikacji
```

## Testy

```bash
npm test           # testy jednostkowe i ekranów na danych testowych (bez internetu)
npm run test:live  # testy na prawdziwym API Jolpica (wymaga internetu)
npm run audit      # pełny audyt 1950–dziś: kalendarze, daty, zwycięzcy, mistrzowie, mapy (raport: audit-report.md)
```

GitHub Actions (`.github/workflows/ci.yml`) uruchamia lint, sprawdzenie typów, testy na danych testowych i build przy każdym PR.
API Jolpica odrzuca zapytania z serwerów GitHub Actions (HTTP 403), dlatego `npm run test:live` i `npm run audit`
uruchamia się lokalnie, z domowego internetu.

Mapy torów w symulacji pokazujemy tylko dla sezonów, w których tor miał ten sam układ co mapa, i z poprawnym kierunkiem jazdy
(`scripts/circuits.py`). Dla starszych układów symulacja pokazuje schemat.
