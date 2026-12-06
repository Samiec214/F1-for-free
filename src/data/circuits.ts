/**
 * Zdjęcie do nagłówka strony głównej i krótki opis toru – dla każdego toru z kalendarza.
 * Zdjęcia: Wikimedia Commons, tylko wolne licencje; autor i licencja są pobierane z Commons
 * i podpisywane na zdjęciu. Opisy: własne, krótkie.
 *
 * Klucze to identyfikatory torów z Jolpica (np. `albert_park`) i z F1DB (np. `melbourne`),
 * bo kalendarz przyszłego sezonu pochodzi z F1DB, a bieżący – z Jolpica.
 */
export interface CircuitInfo {
  /** plik na Wikimedia Commons (bez „File:”) */
  photo: string
  /** 1–2 zdania po polsku */
  about: string
}

interface Entry extends CircuitInfo {
  ids: string[]
}

const ENTRIES: Entry[] = [
  {
    ids: ['bahrain'],
    photo: 'Bahrain Grandstands 2010.jpg',
    about:
      'Tor w Sakhir na pustyni Bahrajnu, od 2004 r. w kalendarzu F1. Wyścig odbywa się po zmroku, w świetle reflektorów, a piasek nawiewany na asfalt utrudnia hamowanie.',
  },
  {
    ids: ['jeddah'],
    photo: 'Jeddah Corniche 37.jpg',
    about:
      'Uliczny tor wzdłuż nabrzeża Morza Czerwonego w Dżuddzie. Jeden z najszybszych torów ulicznych świata: wąskie, szybkie zakręty między betonowymi ścianami, ściganie nocą.',
  },
  {
    ids: ['albert_park', 'melbourne'],
    photo: "Albert Park circuit main straight, pictured from above teams' garages in 2022.jpg",
    about:
      'Tor wokół jeziora w parku Albert Park w Melbourne, na co dzień zwykłe ulice parkowe. Szybki i płynny po przebudowie z 2022 r., zwykle z kompletem kibiców na trybunach.',
  },
  {
    ids: ['suzuka'],
    photo: 'Suzukacircuit main-straight.jpg',
    about:
      'Jedyny w kalendarzu tor w kształcie ósemki, zbudowany przez Hondę. Kierowcy uwielbiają „esy” w pierwszym sektorze i szybki zakręt 130R; błąd kosztuje tu żwir albo ścianę.',
  },
  {
    ids: ['shanghai'],
    photo: 'Formula 1 Circuit (Shanghai) - panoramio.jpg',
    about:
      'Tor w Szanghaju o kształcie inspirowanym chińskim znakiem „shang”. Słynie z długiego, zacieśniającego się pierwszego zakrętu i jednej z najdłuższych prostych w F1.',
  },
  {
    ids: ['miami'],
    photo: 'Miami Grand Prix startfinish.jpg',
    about:
      'Tymczasowy tor wokół stadionu Hard Rock Stadium w Miami Gardens, w kalendarzu od 2022 r. Długie proste, ciasna sekcja wolnych zakrętów i wysokie temperatury.',
  },
  {
    ids: ['villeneuve', 'montreal'],
    photo: 'Circuit Gilles Villeneuve in 2026.jpg',
    about:
      'Tor na sztucznej wyspie Notre-Dame w Montrealu, nazwany imieniem Gillesa Villeneuve’a. Proste, szykany i słynna „Ściana Mistrzów” przy ostatniej szykanie.',
  },
  {
    ids: ['monaco'],
    photo: 'Monaco 02.jpg',
    about:
      'Ulice Monte Carlo: najwolniejszy i najbardziej prestiżowy wyścig sezonu. Wąsko, bez pobocza, wyprzedzanie prawie niemożliwe, więc kwalifikacje są tu kluczowe.',
  },
  {
    ids: ['portimao'],
    photo: 'Algarve International Circuit (Unsplash).jpg',
    about:
      'Autódromo Internacional do Algarve koło Portimão. Tor jak kolejka górska: duże różnice wysokości i ślepe szczyty, za którymi zakręt widać dopiero w ostatniej chwili.',
  },
  {
    ids: ['silverstone'],
    photo: 'Silverstone Circuit, UK (Ank Kumar, Infosys Limited) 01.jpg',
    about:
      'Dawne lotnisko wojskowe, na którym w 1950 r. odbył się pierwszy wyścig mistrzostw świata F1. Szybkie łuki Maggotts, Becketts i Copse to klasyka Formuły 1.',
  },
  {
    ids: ['red_bull_ring', 'spielberg'],
    photo: 'United Autosports ELMS Red Bull Ring 2017-218.jpg',
    about:
      'Krótki tor w Spielbergu wśród gór Styrii. Mało zakrętów, ostre podjazdy i hamowania, a okrążenie trwa nieco ponad minutę, więc stawka jest bardzo ściśnięta.',
  },
  {
    ids: ['spa', 'spa_francorchamps'],
    photo: '2022 6 Hours of Spa-Francorchamps - Eau Rouge Corner.jpg',
    about:
      'Spa-Francorchamps w belgijskich Ardenach: najdłuższy tor w kalendarzu, z legendarnym podjazdem Eau Rouge i Raidillon. Pogoda potrafi być inna na każdym końcu toru.',
  },
  {
    ids: ['hungaroring'],
    photo: 'Hungaroring, Mogyoród 13.jpg',
    about:
      'Kręty tor w Mogyoród pod Budapesztem, często porównywany do toru kartingowego. Mało okazji do wyprzedzania, dużo pracy dla strategów i opon w letnim upale.',
  },
  {
    ids: ['monza'],
    photo: 'Autodromo Nazionale di Monza, Italy (Ank Kumar) 02.jpg',
    about:
      'Autodromo Nazionale w królewskim parku w Monzy, czyli „Świątynia Prędkości”. Najwyższe prędkości w sezonie i tifosi Ferrari zalewający tor po wyścigu.',
  },
  {
    ids: ['madring'],
    photo: 'Gran Vía (Madrid) 1.jpg',
    about:
      'Madring: nowy tor w Madrycie, częściowo uliczny, wokół targów IFEMA. Ma bardzo długi, nachylony zakręt nazwany La Monumental.',
  },
  {
    ids: ['baku'],
    photo: 'Aerial View of Baku, May 2012.jpg',
    about:
      'Uliczny tor w Baku: bardzo długa prosta wzdłuż Morza Kaspijskiego i ekstremalnie wąski odcinek przy murach Starego Miasta. Często wygrywa ten, kto unika ścian.',
  },
  {
    ids: ['istanbul'],
    photo: 'Istanbul Park aerial.jpg',
    about:
      'Istanbul Park po azjatyckiej stronie Stambułu. Słynie z długiego, wielowierzchołkowego zakrętu nr 8, który mocno obciąża kierowców i opony.',
  },
  {
    ids: ['marina_bay'],
    photo: '1 singapore f1 night race 2012 city skyline.jpg',
    about:
      'Nocny wyścig na ulicach Singapuru, w świetle tysięcy lamp. Wilgoć, upał i dużo zakrętów sprawiają, że to jeden z najbardziej męczących wyścigów sezonu.',
  },
  {
    ids: ['americas', 'austin'],
    photo: '2018 US Grand Prix at the Circuit of the Americas.jpg',
    about:
      'Circuit of the Americas pod Austin w Teksasie. Start pod stromą górę do zakrętu nr 1, sekcja szybkich „esów” wzorowana na Silverstone i wieża widokowa nad torem.',
  },
  {
    ids: ['rodriguez', 'mexico_city'],
    photo: 'Vista aérea del Autódromo Hermanos Rodríguez 01.jpg',
    about:
      'Autódromo Hermanos Rodríguez w Meksyku, ok. 2200 m n.p.m. Rozrzedzone powietrze to mniejszy docisk i słabsze chłodzenie, a meta prowadzi przez stadion Foro Sol.',
  },
  {
    ids: ['interlagos'],
    photo: 'Autódromo de Interlagos em Dezembro de 2023.jpg',
    about:
      'Interlagos w São Paulo: krótki tor jeżdżony przeciwnie do ruchu wskazówek zegara, ze słynną „Esse do Senna”. Zmienna pogoda często miesza tu w wynikach.',
  },
  {
    ids: ['vegas', 'las_vegas'],
    photo: '2024 Las Vegas Grand Prix at the Sphere - Saturday, November 23, Orbi.jpg',
    about:
      'Nocny wyścig ulicami Las Vegas, m.in. po słynnym Stripie i obok kuli Sphere. Bardzo długie proste i chłodne listopadowe noce utrudniają rozgrzanie opon.',
  },
  {
    ids: ['losail', 'lusail'],
    photo: 'Grand Stand.JPG',
    about:
      'Tor Lusail pod Dohą w Katarze, zbudowany dla motocykli. Wyścig po zmroku; płynne, szybkie zakręty mocno obciążają opony.',
  },
  {
    ids: ['yas_marina'],
    photo: 'Yas Marina Circuit, Abu Dhabi.jpg',
    about:
      'Yas Marina w Abu Zabi, finał sezonu. Wyścig zaczyna się o zachodzie słońca i kończy w świetle reflektorów, a nad torem przechodzi hotel.',
  },
]

const BY_ID = new Map(ENTRIES.flatMap((e) => e.ids.map((id) => [id, e] as const)))

export function circuitInfo(circuitId: string | undefined): CircuitInfo | undefined {
  return circuitId ? BY_ID.get(circuitId.replace(/-/g, '_')) : undefined
}

export const CIRCUIT_INFO_COUNT = ENTRIES.length
