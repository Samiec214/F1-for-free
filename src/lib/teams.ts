/** Kolory zespołów (przybliżone barwy, używane tylko jako akcenty w interfejsie). */
const TEAM_COLORS: Record<string, string> = {
  red_bull: '#3671C6',
  ferrari: '#E8002D',
  mercedes: '#27F4D2',
  mclaren: '#FF8000',
  aston_martin: '#229971',
  alpine: '#0093CC',
  williams: '#64C4FF',
  rb: '#6692FF',
  racing_bulls: '#6692FF',
  alfa_romeo: '#C92D4B',
  lotus_racing: '#FFB800',
  alphatauri: '#5E8FAA',
  toro_rosso: '#469BFF',
  sauber: '#52E252',
  kick_sauber: '#52E252',
  audi: '#BB0A30',
  alfa: '#C92D4B',
  haas: '#B6BABD',
  cadillac: '#C9A227',
  racing_point: '#F596C8',
  force_india: '#F596C8',
  renault: '#FFF500',
  lotus_f1: '#FFB800',
  team_lotus: '#FFB800',
  lotus: '#FFB800',
  brawn: '#B8FD6E',
  bmw_sauber: '#6CD3FF',
  toyota: '#E10600',
  honda: '#CCCCCC',
  jaguar: '#0B5D1E',
  benetton: '#00A651',
  jordan: '#F9D71C',
  tyrrell: '#1D4E9E',
  brabham: '#1E5631',
  minardi: '#262626',
  ligier: '#0F4C81',
  march: '#E26A2C',
  maserati: '#B4001E',
  cooper: '#1F5F3A',
  vanwall: '#1C5235',
  brm: '#2E5E3E',
}

function hashColor(id: string): string {
  let h = 0
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 360
  return `hsl(${h} 70% 58%)`
}

export function teamColor(constructorId?: string): string {
  if (!constructorId) return '#8a8f98'
  return TEAM_COLORS[constructorId] ?? hashColor(constructorId)
}
