/**
 * Logotypy zespołów z Wikimedia Commons – tylko pliki w domenie publicznej lub na licencji CC.
 * Zespoły bez wolnego logo (np. Ferrari, Racing Bulls) dostają odznakę w kolorach zespołu.
 * Znaki towarowe należą do ich właścicieli; pokazujemy je wyłącznie w celu identyfikacji zespołu.
 */
export interface TeamLogo {
  src: string
  file: string
  license: string
  author?: string
}

const T = 'https://thumb.wikimedia.org/wikipedia/commons/thumb'

const MERCEDES: TeamLogo = { src: `${T}/f/fc/Mercedes-AMG_Petronas_F1_Team_logo_%282026%29.svg/250px-Mercedes-AMG_Petronas_F1_Team_logo_%282026%29.svg.png`, file: 'Mercedes-AMG_Petronas_F1_Team_logo_(2026).svg', license: 'domena publiczna' }
const MCLAREN: TeamLogo = { src: `${T}/c/cb/McLaren_Speedmark.svg/250px-McLaren_Speedmark.svg.png`, file: 'McLaren_Speedmark.svg', license: 'domena publiczna' }
const WILLIAMS: TeamLogo = { src: `${T}/1/12/Atlassian_Williams_F1_Team_logo.svg/250px-Atlassian_Williams_F1_Team_logo.svg.png`, file: 'Atlassian_Williams_F1_Team_logo.svg', license: 'domena publiczna' }
const ALPINE: TeamLogo = { src: `${T}/4/4a/BWT_Alpine_F1_Team_Logo.png/250px-BWT_Alpine_F1_Team_Logo.png`, file: 'BWT_Alpine_F1_Team_Logo.png', license: 'domena publiczna' }
const HAAS: TeamLogo = { src: `${T}/1/18/TGR_Haas_F1_Team_Logo_%282026%29.svg/250px-TGR_Haas_F1_Team_Logo_%282026%29.svg.png`, file: 'TGR_Haas_F1_Team_Logo_(2026).svg', license: 'domena publiczna' }
const AUDI: TeamLogo = { src: `${T}/0/03/Audif1.com_logo17_%28cropped%29.svg/250px-Audif1.com_logo17_%28cropped%29.svg.png`, file: 'Audif1.com_logo17_(cropped).svg', license: 'domena publiczna' }
const SAUBER: TeamLogo = { src: `${T}/9/94/Logo_sauber_2023.jpg/250px-Logo_sauber_2023.jpg`, file: 'Logo_sauber_2023.jpg', license: 'CC BY-SA 4.0' }
const CADILLAC: TeamLogo = { src: `${T}/d/d8/Cadillac_Formula_1_Team_logo.png/250px-Cadillac_Formula_1_Team_logo.png`, file: 'Cadillac_Formula_1_Team_logo.png', license: 'CC0', author: 'TedNauru' }
const ASTON: TeamLogo = { src: `${T}/0/03/Aston_Martin_F1_Team_logo_2024.jpg/250px-Aston_Martin_F1_Team_logo_2024.jpg`, file: 'Aston_Martin_F1_Team_logo_2024.jpg', license: 'CC BY 4.0' }
const RED_BULL: TeamLogo = { src: `${T}/9/9f/Red_Bull_Racing_-_2005_Logo.png/250px-Red_Bull_Racing_-_2005_Logo.png`, file: 'Red_Bull_Racing_-_2005_Logo.png', license: 'domena publiczna' }

const LOGOS: Record<string, TeamLogo> = {
  mercedes: MERCEDES,
  mclaren: MCLAREN,
  williams: WILLIAMS,
  alpine: ALPINE,
  haas: HAAS,
  audi: AUDI,
  sauber: SAUBER,
  kick_sauber: SAUBER,
  cadillac: CADILLAC,
  aston_martin: ASTON,
  red_bull: RED_BULL,
}

export const teamLogo = (constructorId?: string): TeamLogo | undefined => (constructorId ? LOGOS[constructorId] : undefined)

export const commonsFilePage = (file: string) => `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file)}`

/** Skrót na odznakę: „Ferrari” → FER, „Racing Bulls” → RB, „Red Bull” → RBR… */
const SHORT: Record<string, string> = { ferrari: 'SF', racing_bulls: 'RB', rb: 'RB', alphatauri: 'AT', toro_rosso: 'STR', red_bull: 'RBR', alfa_romeo: 'ALF' }
export function teamShort(constructorId: string, name: string): string {
  if (SHORT[constructorId]) return SHORT[constructorId]
  const words = name.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean)
  return (words.length > 1 ? words.map((w) => w[0]).join('').slice(0, 3) : name.slice(0, 3)).toUpperCase()
}

/** Lista logotypów do podpisu źródeł (tylko te, które wymagają uznania autorstwa). */
export const attributedLogos = () => [...new Set(Object.values(LOGOS))].filter((l) => /CC BY/.test(l.license))
