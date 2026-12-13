import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { fmt, loadStats } from '../lib/reaction'

const animate = () =>
  typeof window !== 'undefined' && !!window.matchMedia && !window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Liczba odliczana od zera przy pierwszym pokazaniu (np. punkty). Bez animacji przy „ogranicz ruch”. */
export function CountUp({ value, duration = 1100 }: { value: string | number; duration?: number }) {
  const target = Number(value)
  const [shown, setShown] = useState<number | null>(() => (animate() && Number.isFinite(target) && target > 0 ? 0 : null))
  useEffect(() => {
    if (shown === null) return
    let raf = 0
    const t0 = performance.now()
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / duration)
      const eased = 1 - Math.pow(1 - k, 3)
      if (k < 1) {
        setShown(Math.round(target * eased))
        raf = requestAnimationFrame(tick)
      } else setShown(null)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
    // animacja tylko raz, przy pierwszym pokazaniu
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return <>{shown === null ? value : shown}</>
}

/** Mały widżet na stronie głównej: pokazuje rekord i otwiera pełnoekranowy test świateł. */
export function StartLights() {
  const [best] = useState(() => loadStats().best)
  return (
    <Link to="/swiatla" className="start-lights idle" aria-label="Światła startowe: sprawdź swój refleks">
      <span className="gantry" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((i) => (
          <span key={i} className="pod">
            <i />
            <i />
          </span>
        ))}
      </span>
      <span className="sl-label">
        Sprawdź refleks
        {best && <em>rekord {fmt(best)}</em>}
      </span>
    </Link>
  )
}
