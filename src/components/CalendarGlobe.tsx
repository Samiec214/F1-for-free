import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Race } from '../api/types'
import { fmtSession, raceSessions, weekendRange } from '../lib/format'
import { arc, clamp, decodeLand, latLonToVec, rotate, shortestDelta, viewMatrix, type Vec3 } from '../lib/globe'
import { LAND_MASK, LAND_N } from '../lib/globeLand'
import { raceShortPl } from '../lib/pl'
import { Flag } from './ui'

/**
 * Globus 3D z kalendarzem sezonu: własny, mały WebGL (bez bibliotek), punkty lądów,
 * świecące tory, trasa sezonu po kolei i karta GP po kliknięciu.
 * Rysuje klatki tylko wtedy, gdy coś się rusza i globus jest widoczny.
 */

const VS = `
attribute vec3 aPos;
attribute vec4 aColor;
attribute float aSize;
uniform mat3 uRot;
uniform vec2 uScale;
uniform float uBack;
varying vec4 vColor;
void main() {
  vec3 p = uRot * aPos;
  float front = smoothstep(-0.12, 0.08, p.z);
  vColor = vec4(aColor.rgb, aColor.a * mix(uBack, 1.0, front));
  gl_Position = vec4(p.xy * uScale, -p.z * 0.4, 1.0);
  gl_PointSize = aSize * (0.55 + 0.45 * front);
}`
const FS = `
precision mediump float;
varying vec4 vColor;
uniform float uRound;
void main() {
  float a = 1.0;
  if (uRound > 0.5) {
    vec2 c = gl_PointCoord * 2.0 - 1.0;
    float d = dot(c, c);
    if (d > 1.0) discard;
    a = uRound > 1.5 ? pow(1.0 - d, 2.2) : smoothstep(1.0, 0.6, d);
  }
  gl_FragColor = vec4(vColor.rgb * vColor.a * a, vColor.a * a);
}`

const CYAN: [number, number, number] = [0.31, 0.94, 1]
const MG: [number, number, number] = [1, 0.24, 0.5]
const LIME: [number, number, number] = [0.71, 1, 0.24]

interface Pin {
  race: Race
  vec: Vec3
  lat: number
  lon: number
}

interface Buf {
  buf: WebGLBuffer
  count: number
}

function pack(points: Vec3[] | Float32Array, color: [number, number, number, number], size: number) {
  const n = points instanceof Float32Array ? points.length / 3 : points.length
  const out = new Float32Array(n * 8)
  for (let i = 0; i < n; i++) {
    const p = points instanceof Float32Array ? [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]] : points[i]
    out.set([p[0], p[1], p[2], ...color, size], i * 8)
  }
  return out
}

export default function CalendarGlobe({ races, season, nextIdx }: { races: Race[]; season: string; nextIdx: number }) {
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const pinEls = useRef<(HTMLButtonElement | null)[]>([])
  const [failed, setFailed] = useState(false)
  const pins = useMemo<Pin[]>(
    () =>
      races
        .map((race) => {
          const lat = Number(race.Circuit.Location.lat)
          const lon = Number(race.Circuit.Location.long)
          return { race, lat, lon, vec: latLonToVec(lat, lon) }
        })
        .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon)),
    [races],
  )
  const focusIdx = nextIdx >= 0 ? nextIdx : pins.length - 1
  const [selected, setSelected] = useState<number>(-1)
  const api = useRef<{ focus: (i: number) => void } | null>(null)

  useEffect(() => {
    const cv = canvas.current
    const box = wrap.current
    if (!cv || !box) return
    const gl = cv.getContext('webgl', { antialias: true, premultipliedAlpha: true, alpha: true })
    if (!gl) {
      setFailed(true)
      return
    }
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches

    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      return s
    }
    const prog = gl.createProgram()!
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS))
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS))
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      setFailed(true)
      return
    }
    gl.useProgram(prog)
    const aPos = gl.getAttribLocation(prog, 'aPos')
    const aColor = gl.getAttribLocation(prog, 'aColor')
    const aSize = gl.getAttribLocation(prog, 'aSize')
    const uRot = gl.getUniformLocation(prog, 'uRot')
    const uScale = gl.getUniformLocation(prog, 'uScale')
    const uBack = gl.getUniformLocation(prog, 'uBack')
    const uRound = gl.getUniformLocation(prog, 'uRound')

    const make = (data: Float32Array): Buf => {
      const buf = gl.createBuffer()!
      gl.bindBuffer(gl.ARRAY_BUFFER, buf)
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
      return { buf, count: data.length / 8 }
    }
    const dpr = Math.min(2, devicePixelRatio || 1)
    const land = make(pack(decodeLand(LAND_MASK, LAND_N), [0.31, 0.94, 1, 0.55], 2.1 * dpr))
    // równik i siatka co 30° – delikatne linie HUD
    const grid: Vec3[] = []
    const gridLines: number[] = []
    const pushLine = (pts: Vec3[]) => {
      gridLines.push(grid.length, pts.length)
      grid.push(...pts)
    }
    for (let lat = -60; lat <= 60; lat += 30) pushLine(Array.from({ length: 121 }, (_, i) => latLonToVec(lat, i * 3 - 180)))
    for (let lon = -180; lon < 180; lon += 30) pushLine(Array.from({ length: 61 }, (_, i) => latLonToVec(i * 3 - 90, lon)))
    const gridBuf = make(pack(grid, [0.31, 0.94, 1, 0.09], 1))

    const done = (i: number) => nextIdx === -1 || i < nextIdx
    const routeSegs: { buf: Buf; past: boolean }[] = []
    for (let i = 1; i < pins.length; i++) {
      const past = done(i)
      const c = past ? [...CYAN, 0.28] : [...MG, 0.85]
      routeSegs.push({ buf: make(pack(arc(pins[i - 1].vec, pins[i].vec), c as [number, number, number, number], 1)), past })
    }
    const glow = make(
      new Float32Array(
        pins.flatMap((p, i) => {
          const c = i === focusIdx && nextIdx >= 0 ? LIME : done(i) ? CYAN : MG
          return [...p.vec, ...c, i === focusIdx ? 0.9 : 0.6, (i === focusIdx ? 34 : 20) * dpr]
        }),
      ),
    )
    const cores = make(
      new Float32Array(pins.flatMap((p, i) => [...p.vec, 1, 1, 1, 1, (i === focusIdx ? 7 : 5) * dpr])),
    )

    const bind = (b: Buf) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, b.buf)
      gl.enableVertexAttribArray(aPos)
      gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 32, 0)
      gl.enableVertexAttribArray(aColor)
      gl.vertexAttribPointer(aColor, 4, gl.FLOAT, false, 32, 12)
      gl.enableVertexAttribArray(aSize)
      gl.vertexAttribPointer(aSize, 1, gl.FLOAT, false, 32, 28)
    }
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

    // stan widoku
    const start = pins[focusIdx] ?? { lat: 20, lon: 10 }
    const st = {
      yaw: start.lon,
      pitch: clamp(start.lat, -60, 60) * 0.6,
      zoom: 1,
      vYaw: 0,
      vPitch: 0,
      target: null as null | { yaw: number; pitch: number },
      auto: !reduce,
      dragging: false,
      idleUntil: 0,
      w: 0,
      h: 0,
      radius: 0,
    }

    const resize = () => {
      const r = box.getBoundingClientRect()
      st.w = r.width
      st.h = r.height
      cv.width = Math.round(r.width * dpr)
      cv.height = Math.round(r.height * dpr)
      gl.viewport(0, 0, cv.width, cv.height)
      kick()
    }

    let raf = 0
    let visible = true
    let last = performance.now()
    const draw = (now: number) => {
      raf = 0
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      let moving = false
      if (st.target) {
        const k = 1 - Math.pow(0.0015, dt)
        const dy = shortestDelta(st.yaw, st.target.yaw)
        const dp = st.target.pitch - st.pitch
        st.yaw += dy * k
        st.pitch += dp * k
        if (Math.abs(dy) < 0.05 && Math.abs(dp) < 0.05) st.target = null
        moving = true
      } else if (!st.dragging) {
        if (Math.abs(st.vYaw) > 0.5 || Math.abs(st.vPitch) > 0.5) {
          st.yaw += st.vYaw * dt
          st.pitch = clamp(st.pitch + st.vPitch * dt, -80, 80)
          const f = Math.pow(0.04, dt)
          st.vYaw *= f
          st.vPitch *= f
          moving = true
        } else if (st.auto && now > st.idleUntil) {
          st.yaw += 4 * dt
          moving = true
        }
      }
      st.yaw = ((st.yaw + 540) % 360) - 180

      const m = viewMatrix(st.yaw, st.pitch)
      const base = Math.min(st.w, st.h) * 0.42
      st.radius = base * st.zoom
      box.style.setProperty('--globe-r', `${st.radius}px`)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.uniformMatrix3fv(uRot, false, m)
      gl.uniform2f(uScale, (st.radius * 2) / st.w, (st.radius * 2) / st.h)

      gl.uniform1f(uBack, 0)
      gl.uniform1f(uRound, 0)
      bind(gridBuf)
      for (let i = 0; i < gridLines.length; i += 2) gl.drawArrays(gl.LINE_STRIP, gridLines[i], gridLines[i + 1])
      gl.uniform1f(uBack, 0.06)
      gl.uniform1f(uRound, 1)
      bind(land)
      gl.drawArrays(gl.POINTS, 0, land.count)
      gl.uniform1f(uRound, 0)
      gl.uniform1f(uBack, 0.1)
      for (const s of routeSegs) {
        bind(s.buf)
        gl.drawArrays(gl.LINE_STRIP, 0, s.buf.count)
      }
      gl.uniform1f(uBack, 0)
      gl.uniform1f(uRound, 2)
      bind(glow)
      gl.drawArrays(gl.POINTS, 0, glow.count)
      gl.uniform1f(uRound, 1)
      bind(cores)
      gl.drawArrays(gl.POINTS, 0, cores.count)

      // przyciski torów (dostępne z klawiatury i dotykiem) idą za punktami
      pins.forEach((p, i) => {
        const el = pinEls.current[i]
        if (!el) return
        const q = rotate(m, p.vec)
        const x = st.w / 2 + q[0] * st.radius
        const y = st.h / 2 - q[1] * st.radius
        const front = q[2] > 0.05
        el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
        el.style.visibility = front ? 'visible' : 'hidden'
      })

      if ((moving || st.dragging) && visible) raf = requestAnimationFrame(draw)
    }
    function kick() {
      if (!raf && visible) {
        last = performance.now()
        raf = requestAnimationFrame(draw)
      }
    }

    // obsługa myszy i dotyku (bezwładność + pinch zoom)
    const pts = new Map<number, { x: number; y: number }>()
    let lastMove = { t: 0, x: 0, y: 0 }
    let pinch = 0
    let moved = 0
    const onDown = (e: PointerEvent) => {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
      st.dragging = true
      st.target = null
      st.vYaw = st.vPitch = 0
      moved = 0
      lastMove = { t: performance.now(), x: e.clientX, y: e.clientY }
      if (pts.size === 2) {
        const [a, b] = [...pts.values()]
        pinch = Math.hypot(a.x - b.x, a.y - b.y)
      }
      kick()
    }
    const onMove = (e: PointerEvent) => {
      const prev = pts.get(e.pointerId)
      if (!prev) return
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pts.size === 2) {
        const [a, b] = [...pts.values()]
        const d = Math.hypot(a.x - b.x, a.y - b.y)
        if (pinch) st.zoom = clamp(st.zoom * (d / pinch), 0.7, 2.6)
        pinch = d
        moved += 10
        return
      }
      const dx = e.clientX - prev.x
      const dy = e.clientY - prev.y
      moved += Math.abs(dx) + Math.abs(dy)
      const k = 90 / Math.max(80, st.radius)
      st.yaw -= dx * k
      st.pitch = clamp(st.pitch + dy * k, -80, 80)
      const now = performance.now()
      const dt = Math.max(8, now - lastMove.t) / 1000
      st.vYaw = (-(e.clientX - lastMove.x) * k) / dt
      st.vPitch = ((e.clientY - lastMove.y) * k) / dt
      lastMove = { t: now, x: e.clientX, y: e.clientY }
    }
    const onUp = (e: PointerEvent) => {
      if (!pts.delete(e.pointerId)) return
      if (pts.size) return
      st.dragging = false
      pinch = 0
      if (performance.now() - lastMove.t > 80) st.vYaw = st.vPitch = 0
      st.idleUntil = performance.now() + 6000
      kick()
    }
    const onClickCapture = (e: MouseEvent) => {
      if (moved > 6) {
        e.stopPropagation()
        e.preventDefault()
      }
    }
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      st.zoom = clamp(st.zoom * Math.exp(-e.deltaY * 0.0015), 0.7, 2.6)
      st.idleUntil = performance.now() + 6000
      kick()
    }
    box.addEventListener('pointerdown', onDown)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    box.addEventListener('click', onClickCapture, true)
    box.addEventListener('wheel', onWheel, { passive: false })

    const ro = new ResizeObserver(resize)
    ro.observe(box)
    const io = new IntersectionObserver(([en]) => {
      visible = en.isIntersecting && !document.hidden
      if (visible) kick()
    })
    io.observe(box)
    const onVis = () => {
      visible = !document.hidden
      if (visible) kick()
    }
    document.addEventListener('visibilitychange', onVis)
    const onLost = (e: Event) => {
      e.preventDefault()
      setFailed(true)
    }
    cv.addEventListener('webglcontextlost', onLost)

    api.current = {
      focus(i) {
        const p = pins[i]
        if (!p) return
        st.target = { yaw: p.lon, pitch: clamp(p.lat, -80, 80) }
        st.vYaw = st.vPitch = 0
        st.idleUntil = performance.now() + 15000
        if (reduce) {
          st.yaw = st.target.yaw
          st.pitch = st.target.pitch
          st.target = null
        }
        kick()
      },
    }
    resize()

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      document.removeEventListener('visibilitychange', onVis)
      box.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      box.removeEventListener('click', onClickCapture, true)
      box.removeEventListener('wheel', onWheel)
      cv.removeEventListener('webglcontextlost', onLost)
      gl.getExtension('WEBGL_lose_context')?.loseContext()
      api.current = null
    }
  }, [pins, nextIdx, focusIdx])

  if (failed || !pins.length) return null

  const sel = pins[selected]
  const choose = (i: number) => {
    setSelected(i)
    api.current?.focus(i)
  }

  return (
    <section className="globe-panel" aria-label="Globus z kalendarzem sezonu">
      <div className="globe" ref={wrap}>
        <canvas ref={canvas} aria-hidden="true" />
        {pins.map((p, i) => (
          <button
            key={p.race.round}
            ref={(el) => {
              pinEls.current[i] = el
            }}
            type="button"
            className={`globe-pin ${i === focusIdx && nextIdx >= 0 ? 'next' : ''} ${i === selected ? 'sel' : ''}`}
            aria-label={`Runda ${p.race.round}: ${raceShortPl(p.race.raceName)}`}
            aria-pressed={i === selected}
            onClick={() => choose(i)}
          >
            {i === focusIdx && nextIdx >= 0 && <span className="globe-pin-label">Następny · {raceShortPl(p.race.raceName)}</span>}
          </button>
        ))}
        <p className="globe-hint mono" aria-hidden="true">
          Przeciągnij · przybliż · kliknij tor
        </p>
      </div>
      <aside className={`globe-card ${sel ? 'open' : ''}`} aria-live="polite">
        {sel ? (
          <>
            <div className="globe-card-top">
              <span className="round">R{sel.race.round}</span>
              {selected === nextIdx && <span className="chip live">Następny</span>}
              {sel.race.Sprint && <span className="chip">Sprint</span>}
              <button type="button" className="globe-close" aria-label="Zamknij kartę" onClick={() => setSelected(-1)}>
                ×
              </button>
            </div>
            <h3>
              <Flag country={sel.race.Circuit.Location.country} size={22} /> {raceShortPl(sel.race.raceName)}
            </h3>
            <p className="muted small">
              {sel.race.Circuit.circuitName} · {sel.race.Circuit.Location.locality}
            </p>
            <p className="race-date">{weekendRange(sel.race)}</p>
            <ul className="sessions">
              {raceSessions(sel.race).map((s) => (
                <li key={s.key}>
                  <span>{s.label}</span>
                  <span>{fmtSession(s)}</span>
                </li>
              ))}
            </ul>
            <p className="muted small">Godziny w Twojej strefie czasowej.</p>
            <Link className="btn" to={`/${season}/wyscig/${sel.race.round}${nextIdx !== -1 && selected >= nextIdx ? '?tab=program' : ''}`}>
              Szczegóły wyścigu →
            </Link>
            <div className="globe-nav">
              <button type="button" disabled={selected <= 0} onClick={() => choose(selected - 1)}>
                ← Poprzedni
              </button>
              <button type="button" disabled={selected >= pins.length - 1} onClick={() => choose(selected + 1)}>
                Następny →
              </button>
            </div>
          </>
        ) : (
          <div className="globe-card-empty">
            <p className="kicker">Trasa sezonu {season}</p>
            <p className="muted">
              {pins.length} torów połączonych w kolejności rund. Kliknij świecący punkt, żeby zobaczyć godziny sesji.
            </p>
            {focusIdx >= 0 && (
              <button type="button" className="btn" onClick={() => choose(focusIdx)}>
                {nextIdx >= 0 ? 'Pokaż najbliższe GP' : 'Pokaż ostatnie GP'}
              </button>
            )}
          </div>
        )}
      </aside>
    </section>
  )
}
