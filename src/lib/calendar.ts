/**
 * Adresy subskrypcji kalendarza ICS. Pliki calendar/*.ics buduje scripts/build_data.py razem z danymi
 * i publikuje obok strony (GitHub Pages i Cloudflare), więc adres liczymy względem bieżącej strony
 * (base './' w Vite, routing po #).
 */
export function calendarLinks(file: string, baseUri: string = document.baseURI) {
  const u = new URL(`calendar/${file}`, baseUri)
  u.hash = ''
  u.search = ''
  const https = u.href
  const webcal = https.replace(/^https?:/, 'webcal:')
  return { https, webcal, google: `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}` }
}
