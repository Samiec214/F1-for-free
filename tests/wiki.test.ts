import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDriverBio, titleFromUrl, toParagraphs } from '../src/api/wiki'

describe('titleFromUrl', () => {
  it('odczytuje język i tytuł, także z kodowaniem URL', () => {
    expect(titleFromUrl('http://en.wikipedia.org/wiki/Lewis_Hamilton')).toEqual({ lang: 'en', title: 'Lewis Hamilton' })
    expect(titleFromUrl('https://en.wikipedia.org/wiki/Kimi_R%C3%A4ikk%C3%B6nen')).toEqual({ lang: 'en', title: 'Kimi Räikkönen' })
    expect(titleFromUrl('https://en.wikipedia.org')).toBeNull()
    expect(titleFromUrl(undefined)).toBeNull()
  })
})

describe('toParagraphs', () => {
  it('dzieli na akapity, pomija krótkie i ogranicza do 4', () => {
    const long = 'x'.repeat(50)
    expect(toParagraphs(`${long}\n\nkrótki\n${long}\n${long}\n${long}\n${long}`)).toHaveLength(4)
    expect(toParagraphs(undefined)).toEqual([])
  })
})

describe('getDriverBio', () => {
  const intro = (t: string) => `${t} to kierowca wyścigowy znany z bardzo wielu sukcesów w Formule 1.`
  let calls: string[]
  function stub(hasPolish: boolean) {
    calls = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url)
        const u = new URL(url)
        const title = u.searchParams.get('titles')!
        const page = u.hostname.startsWith('pl.')
          ? { title, extract: intro(title) }
          : { title, extract: `${title} is a racing driver with a long and successful career.`, langlinks: hasPolish ? [{ lang: 'pl', title }] : [] }
        return new Response(JSON.stringify({ query: { pages: [page] } }))
      }),
    )
  }
  beforeEach(() => localStorage.clear())
  afterEach(() => vi.unstubAllGlobals())

  it('woli polski artykuł', async () => {
    stub(true)
    const bio = await getDriverBio('http://en.wikipedia.org/wiki/Ayrton_Senna')
    expect(bio?.lang).toBe('pl')
    expect(bio?.paragraphs[0]).toBe(intro('Ayrton Senna'))
    expect(bio?.url).toBe('https://pl.wikipedia.org/wiki/Ayrton_Senna')
    expect(calls[0]).toContain('origin=*')
  })

  it('bez polskiej wersji bierze angielską i zapisuje w cache', async () => {
    stub(false)
    const bio = await getDriverBio('http://en.wikipedia.org/wiki/Some_Driver')
    expect(bio?.lang).toBe('en')
    expect(calls).toHaveLength(1)
    await getDriverBio('http://en.wikipedia.org/wiki/Some_Driver')
    expect(calls).toHaveLength(1)
  })
})

describe('searchTitle (kierowcy bez linku do Wikipedii)', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('strona ujednoznaczniająca → wynik wyszukiwania z nazwiskiem i wyścigami', async () => {
    const { searchTitle } = await import('../src/api/wiki')
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const u = new URL(url)
        if (u.searchParams.get('list') === 'search')
          return new Response(JSON.stringify({ query: { search: [
            { title: 'Season 1956', snippet: 'Formula One season' },
            { title: 'George Russell (racing driver)', snippet: 'British <b>racing driver</b>' },
          ] } }))
        return new Response(JSON.stringify({ query: { pages: [{ title: 'George Russell', extract: 'George Russell may refer to:', pageprops: { disambiguation: '' } }] } }))
      }),
    )
    expect(await searchTitle('George Russell')).toBe('George Russell (racing driver)')
  })
})

describe('photoUrl', () => {
  it('dobiera standardowy rozmiar miniatury Wikimedia (~2× rozmiar na ekranie)', async () => {
    const { photoUrl } = await import('../src/api/photos')
    const p = { title: 'X', src: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/X.jpg/960px-X.jpg' }
    expect(photoUrl(p, 34)).toMatch(/\/120px-X\.jpg$/)
    expect(photoUrl(p, 110)).toMatch(/\/250px-X\.jpg$/)
    expect(photoUrl(p, 150)).toMatch(/\/330px-X\.jpg$/)
    expect(photoUrl(p, 600)).toMatch(/\/960px-X\.jpg$/)
    expect(photoUrl({ title: 'Y', src: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Y.jpg' }, 34)).toMatch(/Y\.jpg$/)
    expect(photoUrl({ title: 'Z' }, 34)).toBeUndefined()
  })
})
