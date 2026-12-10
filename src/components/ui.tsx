import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { getPhoto, photoNow, photoUrl, type Photo } from '../api/photos'
import type { Constructor, Driver } from '../api/types'
import { countryFlag, nationalityFlag } from '../lib/flags'
import { nationalityPl } from '../lib/pl'
import { commonsFilePage, teamLogo, teamShort } from '../lib/logos'
import { teamColor } from '../lib/teams'
import { media, type BannerName } from '../lib/media'

export function Loader({ label = 'Ładowanie danych…', progress }: { label?: string; progress?: number }) {
  return (
    <div className="loader">
      <div className="loader-lights">
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} style={{ animationDelay: `${i * 0.18}s` }} />
        ))}
      </div>
      <p>{label}</p>
      {progress != null && (
        <div className="progress">
          <div style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      )}
    </div>
  )
}

export function ErrorBox({ error }: { error?: Error }) {
  return (
    <div className="error-box">
      <strong>Nie udało się pobrać danych.</strong>
      <p>{error?.message ?? 'Spróbuj ponownie za chwilę.'}</p>
      <p className="muted">Publiczne API ma limity zapytań – odśwież stronę za kilkanaście sekund.</p>
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}

export function Flag({ nationality, country, size = 18 }: { nationality?: string; country?: string; size?: number }) {
  const src = nationality ? nationalityFlag(nationality) : countryFlag(country)
  if (!src) return null
  return (
    <img
      className="flag"
      src={src}
      alt={nationality ? nationalityPl(nationality) : (country ?? '')}
      title={nationality ? nationalityPl(nationality) : country}
      style={{ height: size * 0.7, width: size }}
      loading="lazy"
      onError={(e) => (e.currentTarget.style.display = 'none')}
    />
  )
}

export function TeamTag({ team }: { team?: Constructor }) {
  if (!team) return null
  return (
    <span className="team-tag" style={{ ['--team' as string]: teamColor(team.constructorId) }}>
      <i />
      {team.name}
    </span>
  )
}

/** Znaczek zespołu: logo z Wikimedia Commons (wolna licencja) albo odznaka w kolorach zespołu. */
export function TeamBadge({ team, height = 30 }: { team?: Constructor; height?: number }) {
  const [broken, setBroken] = useState(false)
  if (!team) return null
  const logo = teamLogo(team.constructorId)
  const style = { ['--team' as string]: teamColor(team.constructorId), height, width: Math.round(height * 1.9) }
  if (logo && !broken)
    return (
      <span className="team-badge logo" style={style} title={`${team.name} – logo: Wikimedia Commons (${logo.license})`}>
        <img src={logo.src} alt={team.name} loading="lazy" decoding="async" onError={() => setBroken(true)} />
      </span>
    )
  return (
    <span className="team-badge" style={{ ...style, fontSize: height * 0.42 }} title={team.name} aria-hidden>
      {teamShort(team.constructorId, team.name)}
    </span>
  )
}

/** Źródła logotypów wymagających podania licencji – pod tabelą konstruktorów. */
export function LogoCredits({ ids }: { ids: string[] }) {
  const used = [...new Map(ids.map((id) => teamLogo(id)).filter((l) => l && /CC BY/.test(l.license)).map((l) => [l!.file, l!])).values()]
  return (
    <p className="muted small logo-credits">
      Logotypy: Wikimedia Commons (domena publiczna{used.length ? ' lub ' : ''}
      {used.map((l, i) => (
        <span key={l.file}>
          {i > 0 && ', '}
          <a href={commonsFilePage(l.file)} target="_blank" rel="noreferrer">
            {l.license}
          </a>
        </span>
      ))}
      ). Znaki towarowe należą do ich właścicieli; zespoły bez wolnego logo mają odznakę w swoich kolorach.
    </p>
  )
}

/**
 * Awatar kierowcy. Numer startowy podajemy jawnie (`number`), bo numery zmieniały się w czasie –
 * w wynikach historycznych pokazujemy numer z danego wyścigu, a nie obecny.
 */
export function DriverAvatar({ driver, team, size = 44, number }: { driver: Driver; team?: Constructor; size?: number; number?: string }) {
  const color = teamColor(team?.constructorId)
  const initials = (driver.code ?? `${driver.givenName[0]}${driver.familyName.slice(0, 2)}`).toUpperCase()
  const [photo, setPhoto] = useState<Photo | null | undefined>(() => photoNow(driver.driverId))
  const [broken, setBroken] = useState(false)
  useEffect(() => {
    let alive = true
    getPhoto(driver.driverId, `${driver.givenName} ${driver.familyName}`).then((p) => alive && setPhoto(p))
    return () => {
      alive = false
    }
  }, [driver.driverId, driver.givenName, driver.familyName])
  const src = photo && !broken ? photoUrl(photo, size) : undefined
  // Małe zdjęcia (tabele): numer obok zdjęcia, żeby nie zasłaniał twarzy; duże – plakietka w kolorze zespołu.
  const beside = size < 48
  const avatar = (
    <div
      className={src ? 'avatar has-photo' : 'avatar'}
      style={{ ['--team' as string]: color, width: size, height: size, fontSize: size * 0.3 }}
      aria-hidden
    >
      {src ? (
        <img src={src} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} />
      ) : (
        <span>{initials}</span>
      )}
      {number && !beside && <em>{number}</em>}
    </div>
  )
  if (!number || !beside) return avatar
  return (
    <>
      {avatar}
      <span className="num-tag" style={{ ['--team' as string]: color }} aria-label={`numer ${number}`}>
        {number}
      </span>
    </>
  )
}

export function DriverLink({ driver, short }: { driver: Driver; short?: boolean }) {
  return (
    <Link className="driver-link" to={`/kierowca/${driver.driverId}`}>
      {short ? (
        <>
          <span className="given">{driver.givenName}</span> <strong>{driver.familyName}</strong>
        </>
      ) : (
        <>
          {driver.givenName} <strong>{driver.familyName}</strong>
        </>
      )}
    </Link>
  )
}

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { id: T; label: string; disabled?: boolean }[]
  value: T
  onChange: (id: T) => void
}) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={t.id === value}
          disabled={t.disabled}
          className={t.id === value ? 'active' : ''}
          onClick={() => onChange(t.id)}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}

export function PageHeader({
  kicker,
  title,
  children,
  banner,
}: {
  kicker?: ReactNode
  title: ReactNode
  children?: ReactNode
  /** grafika w tle nagłówka (public/media/bg-<nazwa>.webp) */
  banner?: BannerName
}) {
  return (
    <header className={`page-header${banner ? ' banner' : ''}`}>
      {banner && (
        <div className="banner-media" aria-hidden="true">
          <img src={media(`bg-${banner}.webp`)} alt="" decoding="async" />
        </div>
      )}
      <div className="banner-content">
        {kicker && <div className="kicker">{kicker}</div>}
        <h1>{title}</h1>
        {children}
      </div>
    </header>
  )
}

export function Stat({ label, value, accent }: { label: string; value: ReactNode; accent?: boolean }) {
  return (
    <div className={`stat ${accent ? 'accent' : ''}`}>
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  )
}

export function PosBadge({ pos }: { pos: string }) {
  const n = Number(pos)
  const cls = n === 1 ? 'gold' : n === 2 ? 'silver' : n === 3 ? 'bronze' : ''
  return <span className={`pos ${cls}`}>{pos}</span>
}
