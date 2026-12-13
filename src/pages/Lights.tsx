import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  DRIVER_BENCHMARKS,
  average,
  emptyStats,
  fmt,
  isJumpStart,
  loadStats,
  randomHold,
  recordJump,
  recordTime,
  saveStats,
  scalePos,
  verdict,
} from '../lib/reaction'

type Phase = 'idle' | 'lighting' | 'out' | 'done' | 'jump'
const STEP = 1000 // światła zapalają się co ~1 s

/** Pełnoekranowy test świateł startowych. */
export default function Lights() {
  const navigate = useNavigate()
  const [phase, setPhase] = useState<Phase>('idle')
  const [lit, setLit] = useState(0)
  const [time, setTime] = useState<number | null>(null)
  const [stats, setStats] = useState(loadStats)
  const [newBest, setNewBest] = useState(false)
  const timers = useRef<number[]>([])
  const outAt = useRef<number | null>(null)
  const phaseRef = useRef<Phase>('idle')

  const clear = () => {
    timers.current.forEach((t) => window.clearTimeout(t))
    timers.current = []
  }
  useEffect(() => clear, [])

  const statsRef = useRef(stats)
  const update = (fn: (s: typeof stats) => typeof stats) => {
    const n = fn(statsRef.current)
    statsRef.current = n
    saveStats(n)
    setStats(n)
  }

  const start = useCallback(() => {
    clear()
    outAt.current = null
    setTime(null)
    setNewBest(false)
    setLit(0)
    phaseRef.current = 'lighting'
    setPhase('lighting')
    for (let i = 1; i <= 5; i++) timers.current.push(window.setTimeout(() => setLit(i), i * STEP))
    timers.current.push(
      window.setTimeout(() => {
        outAt.current = performance.now()
        setLit(0)
        phaseRef.current = 'out'
        setPhase('out')
      }, 5 * STEP + randomHold()),
    )
  }, [])

  const press = useCallback(() => {
    const now = performance.now()
    const p = phaseRef.current
    if (p === 'idle' || p === 'done' || p === 'jump') return start()
    if (isJumpStart(now, outAt.current)) {
      clear()
      setLit(0)
      phaseRef.current = 'jump'
      setPhase('jump')
      update(recordJump)
      return
    }
    const ms = Math.round(now - outAt.current!)
    setTime(ms)
    phaseRef.current = 'done'
    setPhase('done')
    setNewBest(statsRef.current.best === null || ms < statsRef.current.best)
    update((s) => recordTime(s, ms))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start])

  const close = useCallback(() => {
    clear()
    if (window.history.length > 1) navigate(-1)
    else navigate('/')
  }, [navigate])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return close()
      if ((e.code === 'Space' || e.key === ' ') && !e.repeat) {
        e.preventDefault()
        press()
      }
    }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [press, close])

  const reset = () => {
    if (!window.confirm('Wyzerować statystyki i rekord?')) return
    update(() => emptyStats())
  }

  const avg = average(stats.recent)
  const message =
    phase === 'idle'
      ? 'Kliknij, dotknij ekranu lub naciśnij spację, aby zacząć'
      : phase === 'lighting'
        ? 'Czekaj na zgaśnięcie świateł…'
        : phase === 'out'
          ? 'START!'
          : phase === 'jump'
            ? 'FALSTART'
            : fmt(time!)

  return (
    <div className={`lights-game ${phase}`} role="dialog" aria-modal="true" aria-label="Test świateł startowych">
      <div className="lg-top" onPointerDown={(e) => e.stopPropagation()}>
        <h1>Światła startowe</h1>
        <button type="button" className="lg-close" onClick={close} aria-label="Zamknij (Esc)">
          ✕ <span>Zamknij</span>
        </button>
      </div>

      <div
        className="lg-stage"
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.preventDefault()
          press()
        }}
      >
        <div className="lg-gantry" aria-hidden="true">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className={`lg-pod${lit >= i ? ' on' : ''}`}>
              <i />
              <i />
            </div>
          ))}
        </div>

        <div className="lg-msg" aria-live="assertive" aria-atomic="true">
          <strong>{message}</strong>
          {phase === 'jump' && <span>Ruszyłeś przed zgaśnięciem świateł – próba się nie liczy. Falstarty: {stats.jumps}</span>}
          {phase === 'done' && (
            <span>
              {newBest && <b className="lg-best">Nowy rekord! </b>}
              {verdict(time!)}
            </span>
          )}
          {(phase === 'done' || phase === 'jump') && <em>Kliknij lub spacja – jeszcze raz</em>}
        </div>

        {phase === 'done' && time !== null && <Compare ms={time} />}
      </div>

      <div className="lg-stats" onPointerDown={(e) => e.stopPropagation()}>
        <dl>
          <div>
            <dt>Rekord</dt>
            <dd>{stats.best ? fmt(stats.best) : '–'}</dd>
          </div>
          <div>
            <dt>Średnia (ost. 5)</dt>
            <dd>{avg ? fmt(avg) : '–'}</dd>
          </div>
          <div>
            <dt>Próby</dt>
            <dd>{stats.attempts}</dd>
          </div>
          <div>
            <dt>Falstarty</dt>
            <dd>{stats.jumps}</dd>
          </div>
        </dl>
        <button type="button" className="lg-reset" onClick={reset}>
          Wyzeruj
        </button>
      </div>
    </div>
  )
}

function Compare({ ms }: { ms: number }) {
  return (
    <figure className="lg-compare" onPointerDown={(e) => e.stopPropagation()}>
      <div className="lg-scale">
        {DRIVER_BENCHMARKS.map((b) => (
          <span key={b.label} className="lg-mark" style={{ left: `${scalePos(b.ms)}%` }}>
            <i />
            <small>
              {b.label}
              <br />~{fmt(b.ms)}
            </small>
          </span>
        ))}
        <span className="lg-you" style={{ left: `${scalePos(ms)}%` }}>
          <b>Ty · {fmt(ms)}</b>
        </span>
      </div>
      <div className="lg-axis" aria-hidden="true">
        <span>0,1 s</span>
        <span>0,3 s</span>
        <span>0,5 s+</span>
      </div>
      <figcaption>Czasy kierowców są przybliżone (szacunkowy typowy zakres reakcji na starcie F1), nie są oficjalnymi pomiarami.</figcaption>
    </figure>
  )
}
