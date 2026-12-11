import { useEffect, useRef, useState } from 'react'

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

type Phase = 'idle' | 'lighting' | 'armed' | 'out' | 'done' | 'jump'

/** Światła startowe: pięć czerwonych świateł zapala się po kolei, gasną po losowej chwili – kliknij jak najszybciej. */
export function StartLights() {
  const [phase, setPhase] = useState<Phase>('idle')
  const [lit, setLit] = useState(0)
  const [time, setTime] = useState<number | null>(null)
  const [best, setBest] = useState<number | null>(() => {
    const b = Number(typeof localStorage !== 'undefined' ? localStorage.getItem('pitwall-best-reaction') : NaN)
    return Number.isFinite(b) && b > 0 ? b : null
  })
  const timers = useRef<number[]>([])
  const outAt = useRef(0)

  const clear = () => {
    timers.current.forEach((t) => window.clearTimeout(t))
    timers.current = []
  }
  useEffect(() => clear, [])

  function start() {
    clear()
    setTime(null)
    setLit(0)
    setPhase('lighting')
    for (let i = 1; i <= 5; i++) timers.current.push(window.setTimeout(() => setLit(i), i * 900))
    const hold = 5 * 900 + 300 + Math.random() * 2500
    timers.current.push(window.setTimeout(() => setPhase('armed'), 5 * 900))
    timers.current.push(
      window.setTimeout(() => {
        setLit(0)
        setPhase('out')
        outAt.current = performance.now()
      }, hold),
    )
  }

  function press() {
    if (phase === 'idle' || phase === 'done' || phase === 'jump') return start()
    if (phase === 'lighting' || phase === 'armed') {
      clear()
      setLit(0)
      setPhase('jump')
      return
    }
    if (phase === 'out') {
      const ms = Math.round(performance.now() - outAt.current)
      setTime(ms)
      setPhase('done')
      if (!best || ms < best) {
        setBest(ms)
        localStorage.setItem('pitwall-best-reaction', String(ms))
      }
    }
  }

  const label =
    phase === 'idle'
      ? 'Sprawdź refleks'
      : phase === 'lighting' || phase === 'armed'
        ? 'Czekaj…'
        : phase === 'out'
          ? 'START! Klikaj!'
          : phase === 'jump'
            ? 'Falstart! Jeszcze raz?'
            : `${(time! / 1000).toFixed(3)} s · jeszcze raz?`

  return (
    <button type="button" className={`start-lights ${phase}`} onClick={press} aria-label="Światła startowe: sprawdź swój refleks">
      <span className="gantry" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((i) => (
          <span key={i} className={`pod${lit >= i ? ' on' : ''}`}>
            <i />
            <i />
          </span>
        ))}
      </span>
      <span className="sl-label" aria-live="polite">
        {label}
        {best && <em>rekord {(best / 1000).toFixed(3)} s</em>}
      </span>
    </button>
  )
}
