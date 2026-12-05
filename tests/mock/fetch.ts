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
      return new Response(JSON.stringify(handle(url)), { status: 200, headers: { 'content-type': 'application/json' } })
    }),
  )
  return calls
}
