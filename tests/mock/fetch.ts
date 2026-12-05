import { vi } from 'vitest'
// @ts-expect-error – moduł JS bez typów
import { handle } from './api.mjs'

/** Podmienia fetch tak, by zapytania do Jolpica dostawały dane testowe. Zwraca listę wywołanych adresów. */
export function mockApi() {
  const calls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(url)
      if (url.includes('openf1')) return new Response('not found', { status: 404 })
      // Statyczne pliki F1DB – w testach ekranów ich nie ma, więc działa ścieżka API (atrapa).
      if (/(^|\/)data\//.test(url) && !url.includes('jolpi')) return new Response('not found', { status: 404 })
      // Jolpica od grudnia 2026 odrzuca klasyfikację kierowcy bez sezonu
      if (/\/f1\/drivers\/[^/]+\/driverStandings/.test(url))
        return new Response(JSON.stringify({ detail: "Bad Request: Missing one of the required parameters ['season_year']." }), { status: 400 })
      if (url.includes('wikipedia.org')) return new Response(JSON.stringify(wiki(url)), { status: 200 })
      return new Response(JSON.stringify(handle(url)), { status: 200, headers: { 'content-type': 'application/json' } })
    }),
  )
  return calls
}

/** Odpowiedź MediaWiki: angielski artykuł z linkiem do polskiego, polski ze wstępem. */
function wiki(url: string) {
  const u = new URL(url)
  const title = u.searchParams.get('titles') ?? ''
  if (u.hostname.startsWith('pl.'))
    return { query: { pages: [{ title, extract: `${title} – brytyjski kierowca wyścigowy, testowa biografia po polsku.` }] } }
  return { query: { pages: [{ title, extract: 'English intro that should not be shown here.', langlinks: [{ lang: 'pl', title }] }] } }
}
