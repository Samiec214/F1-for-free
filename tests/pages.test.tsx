import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { mockApi } from './mock/fetch'

async function open(hash: string) {
  mockApi()
  window.location.hash = hash
  const { default: App } = await import('../src/App')
  return render(<App />)
}

const T = { timeout: 15000 }

describe('ekrany aplikacji (dane testowe)', () => {
  it('Start: nagłówek sezonu, podium i klasyfikacja', async () => {
    await open('#/')
    expect(await screen.findByText('Ostatni wyścig', {}, T)).toBeInTheDocument()
    expect(screen.getByText('Kierowcy', { selector: 'h2' })).toBeInTheDocument()
    expect(screen.getByText('Konstruktorzy', { selector: 'h2' })).toBeInTheDocument()
    expect(screen.getByText(/Odtwórz ten wyścig/)).toBeInTheDocument()
  })

  it('Kalendarz: wszystkie rundy i oznaczenie sprintu', async () => {
    await open('#/2025/kalendarz')
    expect(await screen.findByText('R1', {}, T)).toBeInTheDocument()
    expect(screen.getByText('R11')).toBeInTheDocument()
    expect(screen.getAllByText('Sprint').length).toBeGreaterThan(0)
  })

  it('Wyścig: tabela 20 kierowców i zwycięzca', async () => {
    await open('#/2025/wyscig/5')
    expect(await screen.findByText('Zwycięzca', {}, T)).toBeInTheDocument()
    const table = await screen.findByRole('table', {}, T)
    expect(within(table).getAllByRole('row')).toHaveLength(21)
    expect(screen.getByRole('tab', { name: 'Kwalifikacje' })).toBeInTheDocument()
  })

  it('Klasyfikacje: kierowcy z punktami', async () => {
    await open('#/2025/klasyfikacja')
    const table = await screen.findByRole('table', {}, T)
    expect(within(table).getAllByRole('row')).toHaveLength(21)
    expect(await screen.findByText('Punkty runda po rundzie', {}, T)).toBeInTheDocument()
  })

  it('Kierowcy: karty kierowców', async () => {
    await open('#/2025/kierowcy')
    expect(await screen.findByText('20 kierowców · kliknij, aby zobaczyć profil i statystyki kariery', {}, T)).toBeInTheDocument()
  })

  it('Profil kierowcy: statystyki kariery', async () => {
    await open('#/kierowca/norris')
    expect(await screen.findByRole('heading', { name: 'Lando Norris' }, T)).toBeInTheDocument()
    expect(screen.getByText('Starty')).toBeInTheDocument()
    expect(screen.getByText('Sezon po sezonie')).toBeInTheDocument()
    expect(await screen.findByText(/Lando Norris – brytyjski kierowca wyścigowy/, {}, T)).toBeInTheDocument()
    expect(screen.getByText('CC BY-SA 4.0')).toBeInTheDocument()
  })

  it('Symulacja: wieża czasowa z 20 kierowcami i przyciskiem startu', async () => {
    await open('#/symulacja/2025/5')
    expect(await screen.findByText('Klasyfikacja na żywo', {}, T)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Start/ })).toBeInTheDocument()
    expect(document.querySelectorAll('.tower-row')).toHaveLength(20)
    // prawdziwa mapa Monako zamiast schematu
    expect(document.querySelector('svg.track.real .track-surface')).not.toBeNull()
    // podpis z nazwą toru pojawia się, gdy OpenF1 (w testach 404) odpadnie – czekamy na to, zamiast zakładać kolejność
    expect(await screen.findByText(/Circuit de Monaco/, {}, T)).toBeInTheDocument()
  })

  it('Nieznany adres pokazuje komunikat', async () => {
    await open('#/cos/zlego/tutaj')
    expect(await screen.findByText(/Nie ma takiej strony/, {}, T)).toBeInTheDocument()
  })
})
