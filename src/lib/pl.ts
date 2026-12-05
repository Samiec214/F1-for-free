import { plural } from './format'

/** Polskie nazwy wyświetlane w aplikacji (dane źródłowe są po angielsku). */

export const countN = (n: number, one: string, few: string, many: string) => `${n} ${plural(n, one, few, many)}`

// [krótka nazwa na kartę, pełna nazwa]
const GP: Record<string, [string, string]> = {
  '70th Anniversary': ['70-lecie F1', 'Grand Prix 70-lecia F1'],
  'Abu Dhabi': ['Abu Zabi', 'Grand Prix Abu Zabi'],
  Argentine: ['Argentyna', 'Grand Prix Argentyny'],
  Australian: ['Australia', 'Grand Prix Australii'],
  Austrian: ['Austria', 'Grand Prix Austrii'],
  Azerbaijan: ['Azerbejdżan', 'Grand Prix Azerbejdżanu'],
  Bahrain: ['Bahrajn', 'Grand Prix Bahrajnu'],
  'Barcelona-Catalunya': ['Barcelona', 'Grand Prix Barcelony-Katalonii'],
  Belgian: ['Belgia', 'Grand Prix Belgii'],
  Brazilian: ['Brazylia', 'Grand Prix Brazylii'],
  British: ['Wielka Brytania', 'Grand Prix Wielkiej Brytanii'],
  'Caesars Palace': ['Caesars Palace', 'Grand Prix Caesars Palace'],
  Canadian: ['Kanada', 'Grand Prix Kanady'],
  Chinese: ['Chiny', 'Grand Prix Chin'],
  Dallas: ['Dallas', 'Grand Prix Dallas'],
  Detroit: ['Detroit', 'Grand Prix Detroit'],
  Dutch: ['Holandia', 'Grand Prix Holandii'],
  Eifel: ['Eifel', 'Grand Prix Eifel'],
  'Emilia Romagna': ['Emilia-Romania', 'Grand Prix Emilii-Romanii'],
  European: ['Europa', 'Grand Prix Europy'],
  French: ['Francja', 'Grand Prix Francji'],
  German: ['Niemcy', 'Grand Prix Niemiec'],
  Hungarian: ['Węgry', 'Grand Prix Węgier'],
  Indian: ['Indie', 'Grand Prix Indii'],
  Italian: ['Włochy', 'Grand Prix Włoch'],
  Japanese: ['Japonia', 'Grand Prix Japonii'],
  Korean: ['Korea', 'Grand Prix Korei'],
  'Las Vegas': ['Las Vegas', 'Grand Prix Las Vegas'],
  Luxembourg: ['Luksemburg', 'Grand Prix Luksemburga'],
  Malaysian: ['Malezja', 'Grand Prix Malezji'],
  Mexican: ['Meksyk', 'Grand Prix Meksyku'],
  'Mexico City': ['Meksyk', 'Grand Prix Meksyku'],
  Miami: ['Miami', 'Grand Prix Miami'],
  Monaco: ['Monako', 'Grand Prix Monako'],
  Moroccan: ['Maroko', 'Grand Prix Maroka'],
  Pacific: ['Pacyfik', 'Grand Prix Pacyfiku'],
  Pescara: ['Pescara', 'Grand Prix Pescary'],
  Portuguese: ['Portugalia', 'Grand Prix Portugalii'],
  Qatar: ['Katar', 'Grand Prix Kataru'],
  Russian: ['Rosja', 'Grand Prix Rosji'],
  Sakhir: ['Sakhir', 'Grand Prix Sakhiru'],
  'San Marino': ['San Marino', 'Grand Prix San Marino'],
  'Saudi Arabian': ['Arabia Saudyjska', 'Grand Prix Arabii Saudyjskiej'],
  Singapore: ['Singapur', 'Grand Prix Singapuru'],
  'South African': ['RPA', 'Grand Prix RPA'],
  Spanish: ['Hiszpania', 'Grand Prix Hiszpanii'],
  Styrian: ['Styria', 'Grand Prix Styrii'],
  Swedish: ['Szwecja', 'Grand Prix Szwecji'],
  Swiss: ['Szwajcaria', 'Grand Prix Szwajcarii'],
  'São Paulo': ['São Paulo', 'Grand Prix São Paulo'],
  Turkish: ['Turcja', 'Grand Prix Turcji'],
  Tuscan: ['Toskania', 'Grand Prix Toskanii'],
  'United States': ['USA', 'Grand Prix USA'],
  'United States Grand Prix West': ['USA Zachód', 'Grand Prix USA Zachód'],
}

function gpEntry(raceName: string): [string, string] | undefined {
  if (raceName === 'Indianapolis 500') return ['Indianapolis 500', 'Indianapolis 500']
  if (GP[raceName]) return GP[raceName]
  const m = raceName.match(/^(.*) Grand Prix$/)
  return m ? GP[m[1]] : undefined
}

/** "Australian Grand Prix" → "Grand Prix Australii" */
export const raceNamePl = (raceName: string) => gpEntry(raceName)?.[1] ?? raceName
/** "Australian Grand Prix" → "Australia" (nagłówek karty) */
export const raceShortPl = (raceName: string) => gpEntry(raceName)?.[0] ?? raceName.replace(' Grand Prix', '')

const NAT: Record<string, string> = {
  American: 'USA', Argentine: 'Argentyna', Australian: 'Australia', Austrian: 'Austria', Belgian: 'Belgia',
  Brazilian: 'Brazylia', British: 'Wielka Brytania', Canadian: 'Kanada', Chilean: 'Chile', Chinese: 'Chiny',
  Colombian: 'Kolumbia', Czech: 'Czechy', Danish: 'Dania', Dutch: 'Holandia', Finnish: 'Finlandia',
  French: 'Francja', German: 'Niemcy', Hungarian: 'Węgry', Indian: 'Indie', Indonesian: 'Indonezja',
  Irish: 'Irlandia', Italian: 'Włochy', Japanese: 'Japonia', Liechtensteiner: 'Liechtenstein',
  Malaysian: 'Malezja', Mexican: 'Meksyk', Monegasque: 'Monako', Moroccan: 'Maroko',
  'New Zealander': 'Nowa Zelandia', Polish: 'Polska', Portuguese: 'Portugalia', Russian: 'Rosja',
  'South African': 'RPA', Spanish: 'Hiszpania', Swedish: 'Szwecja', Swiss: 'Szwajcaria', Thai: 'Tajlandia',
  Uruguayan: 'Urugwaj', Venezuelan: 'Wenezuela', Zimbabwean: 'Zimbabwe',
  'East German': 'NRD', 'Rhodesian': 'Rodezja', Swazi: 'Eswatini',
}
/** "British" → "Wielka Brytania" (kraj, bez odmiany przez płeć) */
export const nationalityPl = (n?: string) => (n ? (NAT[n] ?? n) : '')
