import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { getSeasons } from '../api/f1'
import { useSeason } from '../season'
import { useCardSpotlight } from '../hooks/useCardSpotlight'

export default function Layout() {
  const season = useSeason()
  const [seasons, setSeasons] = useState<string[]>([])
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const location = useLocation()
  useCardSpotlight()

  useEffect(() => {
    getSeasons().then(setSeasons).catch(() => setSeasons([]))
  }, [])

  useEffect(() => {
    setOpen(false)
    window.scrollTo({ top: 0 })
  }, [location.pathname])

  function changeSeason(s: string) {
    const m = location.pathname.match(/^\/\d{4}\/(kalendarz|klasyfikacja|kierowcy)/)
    navigate(m ? `/${s}/${m[1]}` : `/${s}/klasyfikacja`)
  }

  const options = seasons.length ? seasons : [season]

  return (
    <div className="app">
      <div className="hud-scan" aria-hidden="true" />
      <header className="topbar">
        <div className="topbar-inner">
          <NavLink to="/" className="brand">
            <span className="brand-mark" />
            <span>
              Pit<b>Wall</b>
            </span>
          </NavLink>
          <span className="hud-live" aria-hidden="true">
            <i />
            Telemetria online
          </span>
          <button className="menu-toggle" onClick={() => setOpen((o) => !o)} aria-label="Menu">
            <span />
            <span />
            <span />
          </button>
          <nav className={open ? 'open' : ''}>
            <NavLink to="/" end>
              Start
            </NavLink>
            <NavLink to={`/${season}/kalendarz`}>Kalendarz</NavLink>
            <NavLink to={`/${season}/klasyfikacja`}>Klasyfikacje</NavLink>
            <NavLink to={`/${season}/kierowcy`}>Kierowcy</NavLink>
            <NavLink to="/newsy">Newsy</NavLink>
            <NavLink to="/symulacja">Symulacja na żywo</NavLink>
            <NavLink to="/swiatla">Światła startowe</NavLink>
            <NavLink to="/aplikacja" className="nav-app" title="Aplikacja i powiadomienia">
              <span aria-hidden="true">🔔</span>
              <span className="nav-app-label">Aplikacja</span>
            </NavLink>
          </nav>
          <label className="season-picker">
            <span>Sezon</span>
            <select value={season} onChange={(e) => changeSeason(e.target.value)}>
              {options.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>
      <main className="container">
        <Outlet />
      </main>
      <footer className="footer">
        <p>
          Nieoficjalna aplikacja fanowska, niezwiązana z Formułą 1 ani FIA. Wyniki od 1950 r.:{' '}
          <a href="https://github.com/f1db/f1db" target="_blank" rel="noreferrer">
            F1DB
          </a>{' '}
          (CC BY 4.0, aktualizowane co noc); najnowszy wyścig i okrążenia:{' '}
          <a href="https://github.com/jolpica/jolpica-f1" target="_blank" rel="noreferrer">
            Jolpica F1
          </a>
          ; pozycje na torze:{' '}
          <a href="https://openf1.org" target="_blank" rel="noreferrer">
            OpenF1
          </a>
          ; biografie: Wikipedia (CC BY-SA 4.0); zdjęcia: Wikimedia Commons (autorzy i licencje w profilach kierowców i pod zdjęciem na stronie głównej); miniatury newsów: z kanałów RSS wydawców, z podpisem i linkiem do artykułu, a gdy ich brak – zdjęcia z Wikimedia Commons z podpisem autora i licencji. Godziny w Twojej strefie czasowej.
        </p>
      </footer>
    </div>
  )
}
