/**
 * Symulacja 3D (three.js) – ładowana leniwie tylko w symulacji, osobny chunk.
 * Kamery: Helikopter (orbita), Za bolidem, Transmisja (automatyczny reżyser).
 * Nagrywanie klipu: canvas.captureStream + MediaRecorder, z nakładką z nazwą GP i wieżą.
 */
import { useEffect, useRef, useState, type RefObject } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import {
  CLIP_LENGTHS,
  clipFileName,
  clipSize,
  damp,
  directorCars,
  directShot,
  eventsBetween,
  initialDirector,
  layoutLabels,
  pickRecorderFormat,
  type ClipAspect,
  type DirectorState,
  type Shot,
} from '../lib/broadcast'
import { loadPitLane, type LiveSetup } from '../lib/livepos'
import { adaptPixelRatio } from '../lib/simclock'
import { stateAt, type ReplayDriver, type ReplayModel } from '../lib/replay'
import type { P3, Scene3DSource } from '../lib/scene3d'

export type CameraMode = 'heli' | 'chase' | 'tv'

/** Dodatki rysowane w 3D, czytane w każdej klatce (zmiana nie przebudowuje sceny). */
export interface SimExtras {
  /** przybliżone położenie samochodu bezpieczeństwa w chwili t albo null */
  scAt?: (t: number) => P3 | null
  /** strefy DRS jako linie w układzie mapy */
  drsZones?: P3[][]
}

export interface Track3DProps {
  model: ReplayModel
  source: Scene3DSource
  /** bieżący czas wyścigu (s) – czytany w każdej klatce, bez przerysowywania Reacta */
  tRef: RefObject<number>
  live?: LiveSetup
  season: string
  raceTitle: string
  raceName: string
  playing: boolean
  onPlay: () => void
  extras?: RefObject<SimExtras>
}

const SHOT_LABEL: Record<Shot['kind'], string> = {
  leader: 'Lider',
  battle: 'Walka o pozycję',
  pit: 'Zjazd do boksu',
  pass: 'Wyprzedzenie',
}
const FASTEST = '#b65cff'
const TRAIL_N = 48
const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

/* ---------- geometria ---------- */

/** Wstęga wzdłuż linii (w płaszczyźnie toru), przesunięta w bok o `offset`. */
function ribbon(pts: THREE.Vector3[], width: number, offset = 0, closed = true, lift = 0) {
  const n = pts.length
  const pos = new Float32Array(n * 2 * 3 + (closed ? 6 : 0))
  const idx: number[] = []
  const total = closed ? n + 1 : n
  for (let k = 0; k < total; k++) {
    const i = k % n
    const prev = pts[closed ? (i - 1 + n) % n : Math.max(0, i - 1)]
    const next = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)]
    const dx = next.x - prev.x
    const dz = next.z - prev.z
    const l = Math.hypot(dx, dz) || 1
    const nx = -dz / l
    const nz = dx / l
    const p = pts[i]
    const a = offset - width / 2
    const b = offset + width / 2
    pos.set([p.x + nx * a, p.y + lift, p.z + nz * a, p.x + nx * b, p.y + lift, p.z + nz * b], k * 6)
    if (k > 0) {
      const o = (k - 1) * 2
      idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setIndex(idx)
  return g
}

function radialTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const x = c.getContext('2d')!
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(0.25, 'rgba(255,255,255,0.55)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  x.fillStyle = g
  x.fillRect(0, 0, 64, 64)
  return new THREE.CanvasTexture(c)
}

function labelTexture(text: string, color: string) {
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 48
  const x = c.getContext('2d')!
  x.fillStyle = 'rgba(6,9,14,0.85)'
  x.beginPath()
  x.roundRect(2, 6, 124, 36, 6)
  x.fill()
  x.fillStyle = color
  x.fillRect(2, 6, 8, 36)
  x.fillStyle = '#fff'
  x.font = '700 26px "JetBrains Mono", ui-monospace, monospace'
  x.textAlign = 'center'
  x.textBaseline = 'middle'
  x.fillText(text, 68, 25)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function checkerTexture() {
  const c = document.createElement('canvas')
  c.width = 64
  c.height = 16
  const x = c.getContext('2d')!
  for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) {
    x.fillStyle = (i + j) % 2 ? '#fff' : '#111'
    x.fillRect(i * 4, j * 4, 4, 4)
  }
  const t = new THREE.CanvasTexture(c)
  t.magFilter = THREE.NearestFilter
  return t
}

/* ---------- nakładka nagrania ---------- */

function drawOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  info: { title: string; lap: number; total: number; top: { code: string; color: string; gap: string }[] | null; shot: string },
) {
  const u = Math.min(w, h) / 720
  ctx.save()
  // nazwa GP i okrążenie
  ctx.fillStyle = 'rgba(5,8,12,0.78)'
  const titleW = Math.min(w - 40 * u, 560 * u)
  ctx.fillRect(24 * u, 24 * u, titleW, 64 * u)
  ctx.fillStyle = '#e10600'
  ctx.fillRect(24 * u, 24 * u, 6 * u, 64 * u)
  ctx.fillStyle = '#fff'
  ctx.font = `700 ${22 * u}px Inter, system-ui, sans-serif`
  ctx.textBaseline = 'top'
  ctx.fillText(info.title, 42 * u, 32 * u, titleW - 30 * u)
  ctx.fillStyle = '#4ff0ff'
  ctx.font = `600 ${17 * u}px "JetBrains Mono", ui-monospace, monospace`
  ctx.fillText(`OKR ${info.lap}/${info.total}${info.shot ? `  ·  ${info.shot.toUpperCase()}` : ''}`, 42 * u, 60 * u)
  // wieża top 5
  if (info.top) {
    const y0 = 104 * u
    info.top.forEach((r, i) => {
      const y = y0 + i * 34 * u
      ctx.fillStyle = 'rgba(5,8,12,0.78)'
      ctx.fillRect(24 * u, y, 210 * u, 30 * u)
      ctx.fillStyle = r.color
      ctx.fillRect(24 * u, y, 5 * u, 30 * u)
      ctx.fillStyle = '#fff'
      ctx.font = `700 ${16 * u}px "JetBrains Mono", ui-monospace, monospace`
      ctx.textBaseline = 'middle'
      ctx.fillText(`${i + 1}`, 38 * u, y + 15 * u)
      ctx.fillText(r.code, 64 * u, y + 15 * u)
      ctx.fillStyle = '#9aa3ad'
      ctx.font = `500 ${14 * u}px "JetBrains Mono", ui-monospace, monospace`
      ctx.textAlign = 'right'
      ctx.fillText(r.gap, 226 * u, y + 15 * u)
      ctx.textAlign = 'left'
    })
  }
  // znak PitWall
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'right'
  ctx.font = `800 ${24 * u}px Inter, system-ui, sans-serif`
  ctx.fillStyle = 'rgba(255,255,255,0.9)'
  ctx.fillText('PitWall', w - 24 * u, h - 44 * u)
  ctx.font = `500 ${11 * u}px Inter, system-ui, sans-serif`
  ctx.fillStyle = 'rgba(255,255,255,0.6)'
  ctx.fillText('Dane: F1DB (CC BY 4.0), OpenF1 · niekomercyjnie', w - 24 * u, h - 26 * u)
  ctx.fillText('Symulacja – PitWall nie jest związany z Formułą 1', w - 24 * u, h - 12 * u)
  ctx.restore()
}

/* ---------- komponent ---------- */

interface Recording {
  aspect: ClipAspect
  len: number
  started: number
  rec: MediaRecorder
  comp: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
}

export default function Track3D(props: Track3DProps) {
  const { model, source, tRef, live, extras } = props
  const wrap = useRef<HTMLDivElement>(null)
  const [cam, setCam] = useState<CameraMode>('tv')
  const [follow, setFollow] = useState<string>('')
  const [shotLabel, setShotLabel] = useState('')
  const [aspect, setAspect] = useState<ClipAspect>('16:9')
  const [clipLen, setClipLen] = useState<number>(20)
  const [withTower, setWithTower] = useState(true)
  const [recLeft, setRecLeft] = useState<number | null>(null)
  const [clip, setClip] = useState<{ url: string; name: string } | null>(null)
  const [recError, setRecError] = useState('')

  // stan czytany przez pętlę rysowania (bez restartu sceny)
  const opts = useRef({ cam, follow, withTower, title: props.raceTitle })
  useEffect(() => {
    opts.current = { cam, follow, withTower, title: props.raceTitle }
  }, [cam, follow, withTower, props.raceTitle])
  const recording = useRef<Recording | null>(null)
  const api = useRef<{ resize: () => void } | null>(null)
  const format = typeof MediaRecorder !== 'undefined' ? pickRecorderFormat((m) => MediaRecorder.isTypeSupported(m)) : null

  useEffect(() => {
    const host = wrap.current
    if (!host) return
    const reduced = reducedMotion()

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    // rozdzielczość: do 2× ekranu; na słabym GPU (telefon) obniżana stopniowo – patrz adaptPixelRatio
    let maxRatio = Math.min(window.devicePixelRatio || 1, 2)
    renderer.setPixelRatio(maxRatio)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.domElement.className = 'sim3d-canvas'
    host.prepend(renderer.domElement)

    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#05070b')
    scene.fog = new THREE.Fog('#05070b', 900, 2600)

    // układ: środek toru w (0,0); x w prawo, z „w dół mapy”, y w górę
    const xs = source.path.map((p) => p[0])
    const ys = source.path.map((p) => p[1])
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) || 1000
    const v = (p: P3, out = new THREE.Vector3()) => out.set(p[0] - cx, p[2], p[1] - cy)
    const pts = source.path.map((p) => v(p))
    const W = span / 90 // szerokość toru

    const disposables: { dispose: () => void }[] = []
    const add = <T extends THREE.Object3D>(o: T) => {
      scene.add(o)
      return o
    }
    const mat = <M extends THREE.Material>(m: M) => (disposables.push(m), m)
    const geo = <G extends THREE.BufferGeometry>(g: G) => (disposables.push(g), g)

    // podłoże i siatka HUD
    const grid = add(new THREE.GridHelper(span * 3, 60, '#12303a', '#0b1a22'))
    grid.position.y = -0.5
    disposables.push(grid.geometry, grid.material as THREE.Material)

    // tor: poświata, krawędzie, nawierzchnia, linia środkowa
    add(new THREE.Mesh(geo(ribbon(pts, W * 3.2, 0, true, -0.2)), mat(new THREE.MeshBasicMaterial({ color: '#0e4a5a', transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }))))
    add(new THREE.Mesh(geo(ribbon(pts, W, 0, true, 0)), mat(new THREE.MeshBasicMaterial({ color: '#1b1f27', side: THREE.DoubleSide }))))
    const edgeMat = mat(new THREE.MeshBasicMaterial({ color: '#4ff0ff', side: THREE.DoubleSide }))
    add(new THREE.Mesh(geo(ribbon(pts, W * 0.08, W / 2, true, 0.15)), edgeMat))
    add(new THREE.Mesh(geo(ribbon(pts, W * 0.08, -W / 2, true, 0.15)), edgeMat))
    // podpory pod wzniesieniami (gdy tor ma wysokości)
    const maxH = Math.max(...source.path.map((p) => p[2]))
    if (maxH > 1) {
      const wall = new Float32Array(pts.length * 6)
      const idx: number[] = []
      pts.forEach((p, i) => {
        wall.set([p.x, p.y, p.z, p.x, -0.5, p.z], i * 6)
        const j = (i + 1) % pts.length
        idx.push(i * 2, i * 2 + 1, j * 2, i * 2 + 1, j * 2 + 1, j * 2)
      })
      const g = geo(new THREE.BufferGeometry())
      g.setAttribute('position', new THREE.BufferAttribute(wall, 3))
      g.setIndex(idx)
      add(new THREE.Mesh(g, mat(new THREE.MeshBasicMaterial({ color: '#0f6f80', transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }))))
    }

    // linia start/meta – szachownica w poprzek toru
    {
      const a = pts[0]
      const b = pts[1]
      const ang = Math.atan2(b.x - a.x, b.z - a.z)
      const g = geo(new THREE.PlaneGeometry(W * 1.15, W * 0.28))
      const m = new THREE.Mesh(g, mat(new THREE.MeshBasicMaterial({ map: checkerTexture(), side: THREE.DoubleSide })))
      disposables.push((m.material as THREE.MeshBasicMaterial).map!)
      m.rotation.order = 'YXZ'
      m.rotation.y = ang
      m.rotation.x = -Math.PI / 2
      m.position.set(a.x, a.y + 0.3, a.z)
      add(m)
    }

    // aleja serwisowa (OpenF1: przejazd przez boks) – dociągamy w tle
    let alive = true
    if (live && source.fromRaw) {
      const d = model.drivers.find((x) => x.finalPos === '1' && x.pits.length) ?? model.drivers.find((x) => x.pits.length && x.number)
      const p = d?.pits.find((x) => x.lap > 1 && x.lap < d.cum.length - 1)
      if (d && p) {
        const at = live.live.startMs + d.cum[p.lap] * 1000
        loadPitLane(live.live, d.number, at - 30000, at + 40000)
          .then((lane) => {
            if (!alive || !lane) return
            const lp = lane.map((q) => v(source.fromRaw!(q)))
            add(new THREE.Mesh(geo(ribbon(lp, W * 0.55, 0, false, 0.1)), mat(new THREE.MeshBasicMaterial({ color: '#ffb020', transparent: true, opacity: 0.75, side: THREE.DoubleSide }))))
          })
          .catch(() => {})
      }
    }

    // bolidy
    const glowTex = radialTexture()
    disposables.push(glowTex)
    const carGeo = geo(new THREE.BoxGeometry(W * 0.5, W * 0.22, W * 1.05))
    const cars = new Map<string, { g: THREE.Group; d: ReplayDriver; head: THREE.Vector3; label: THREE.Sprite; stem: THREE.Sprite; tick: THREE.Sprite }>()
    const stemMat = mat(new THREE.SpriteMaterial({ color: '#cfe9ef', depthTest: false, transparent: true, opacity: 0.7, sizeAttenuation: false }))
    for (const d of model.drivers) {
      const g = new THREE.Group()
      const body = new THREE.Mesh(carGeo, mat(new THREE.MeshBasicMaterial({ color: d.color })))
      body.position.y = W * 0.15
      g.add(body)
      const glow = new THREE.Sprite(mat(new THREE.SpriteMaterial({ map: glowTex, color: d.color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })))
      glow.scale.setScalar(W * 3)
      glow.position.y = W * 0.2
      g.add(glow)
      const lt = labelTexture(d.code, d.color)
      disposables.push(lt)
      const label = new THREE.Sprite(mat(new THREE.SpriteMaterial({ map: lt, depthTest: false, transparent: true, sizeAttenuation: false })))
      label.scale.set(0.075, 0.028, 1)
      label.center.set(0.5, -0.4)
      label.position.y = W * 0.5
      label.renderOrder = 10
      g.add(label)
      // cienka linia od bolidu do podniesionego podpisu
      const stem = new THREE.Sprite(stemMat)
      stem.center.set(0.5, 0)
      stem.position.y = W * 0.5
      stem.renderOrder = 9
      stem.visible = false
      g.add(stem)
      // krótki znacznik w kolorze zespołu, gdy na pełny podpis nie ma miejsca
      const tick = new THREE.Sprite(mat(new THREE.SpriteMaterial({ color: d.color, depthTest: false, sizeAttenuation: false })))
      tick.scale.set(0.006, 0.012, 1)
      tick.center.set(0.5, -0.6)
      tick.position.y = W * 0.5
      tick.renderOrder = 10
      tick.visible = false
      g.add(tick)
      g.visible = false
      add(g)
      cars.set(d.id, { g, d, head: new THREE.Vector3(0, 0, 1), label, stem, tick })
    }

    // samochód bezpieczeństwa (pozycja przybliżona – OpenF1 jej nie podaje)
    const sc = new THREE.Group()
    const scBody = new THREE.Mesh(carGeo, mat(new THREE.MeshBasicMaterial({ color: '#ffb020' })))
    scBody.position.y = W * 0.15
    sc.add(scBody)
    const scTex = labelTexture('SC ≈', '#ffb020')
    disposables.push(scTex)
    const scLabel = new THREE.Sprite(mat(new THREE.SpriteMaterial({ map: scTex, depthTest: false, transparent: true, sizeAttenuation: false })))
    scLabel.scale.set(0.075, 0.028, 1)
    scLabel.center.set(0.5, -0.4)
    scLabel.position.y = W * 0.5
    scLabel.renderOrder = 10
    sc.add(scLabel)
    sc.visible = false
    add(sc)
    const scHead = new THREE.Vector3(0, 0, 1)

    // strefy DRS – budowane, gdy dane dotrą
    let drsDrawn: P3[][] | undefined
    const drsGroup = add(new THREE.Group())
    const drsMat = mat(new THREE.MeshBasicMaterial({ color: '#3bff7a', transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }))

    // ślad za liderem
    const trailPos = new Float32Array(TRAIL_N * 2 * 3)
    const trailCol = new Float32Array(TRAIL_N * 2 * 3)
    const trailIdx: number[] = []
    for (let i = 0; i < TRAIL_N - 1; i++) {
      const o = i * 2
      trailIdx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2)
    }
    const trailGeo = geo(new THREE.BufferGeometry())
    trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3))
    trailGeo.setAttribute('color', new THREE.BufferAttribute(trailCol, 3))
    trailGeo.setIndex(trailIdx)
    const trail = add(new THREE.Mesh(trailGeo, mat(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }))))
    trail.frustumCulled = false

    // błysk najszybszego okrążenia
    const flashGeo = geo(new THREE.RingGeometry(0.8, 1, 48))
    const flashMat = mat(new THREE.MeshBasicMaterial({ color: FASTEST, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }))
    const flash = add(new THREE.Mesh(flashGeo, flashMat))
    flash.rotation.x = -Math.PI / 2
    flash.visible = false
    let flashInfo: { id: string; at: number } | null = null

    // kamera
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 1, span * 8)
    camera.position.set(0, span * 0.75, span * 0.75)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = !reduced
    controls.maxPolarAngle = Math.PI * 0.48
    controls.minDistance = span * 0.05
    controls.maxDistance = span * 2.5
    controls.target.set(0, 0, 0)
    const heliSaved = { pos: camera.position.clone(), target: new THREE.Vector3() }
    const camTarget = new THREE.Vector3()
    let lastMode: CameraMode | null = null
    let director: DirectorState = initialDirector()
    let lastShot: Shot | null = null
    let prevT = tRef.current ?? 0

    function size() {
      const rec = recording.current
      if (rec) {
        const { w, h } = clipSize(rec.aspect)
        renderer.setPixelRatio(1)
        renderer.setSize(w, h, false)
        camera.aspect = w / h
      } else {
        const w = host!.clientWidth
        const h = host!.clientHeight
        renderer.setPixelRatio(maxRatio)
        renderer.setSize(w, h, false)
        camera.aspect = w / Math.max(1, h)
      }
      camera.updateProjectionMatrix()
    }
    size()
    const ro = new ResizeObserver(size)
    ro.observe(host)
    api.current = { resize: size }

    const trailPts = Array.from({ length: TRAIL_N }, () => new THREE.Vector3())
    let labelShot: Shot | null = null
    const tmp = new THREE.Vector3()
    const tmp2 = new THREE.Vector3()
    const posAt = (d: ReplayDriver, t: number, out: THREE.Vector3) => {
      const p = source.carAt(d, t)
      return p ? v(p, out) : null
    }

    let raf = 0
    let ensured = -1
    let frameNo = 0
    const proj = new THREE.Vector3()
    let lastWall = performance.now()
    const perf = adaptPixelRatio()
    const col = new THREE.Color()
    const frame = (wall: number) => {
      raf = requestAnimationFrame(frame)
      const dt = Math.min(0.1, (wall - lastWall) / 1000)
      lastWall = wall
      const nextRatio = perf.push(dt, maxRatio)
      if (nextRatio !== maxRatio && !recording.current) {
        maxRatio = nextRatio
        size()
      }
      const now = wall / 1000
      const t = tRef.current ?? 0
      // prawdziwe pozycje dociągamy kawałkami z OpenF1 (co 10 s czasu wyścigu wystarczy)
      if (live) {
        const bucket = Math.floor(t / 10)
        if (bucket !== ensured) {
          ensured = bucket
          live.live.ensure(live.live.startMs + t * 1000)
        }
      }
      const state = stateAt(model, t)
      const order = new Map(state.map((c, i) => [c.d.id, i]))

      const ex = extras?.current
      if (ex?.drsZones !== drsDrawn) {
        drsDrawn = ex?.drsZones
        for (const m of [...drsGroup.children]) {
          drsGroup.remove(m)
          ;(m as THREE.Mesh).geometry.dispose()
        }
        for (const z of drsDrawn ?? []) {
          if (z.length < 2) continue
          drsGroup.add(new THREE.Mesh(ribbon(z.map((p) => v(p)), W * 0.3, 0, false, 0.25), drsMat))
        }
      }
      const scp = ex?.scAt?.(t)
      if (scp) {
        v(scp, tmp)
        if (sc.visible) {
          tmp2.subVectors(tmp, sc.position)
          if (tmp2.lengthSq() > 1e-4 && tmp2.length() < span * 0.2) scHead.lerp(tmp2.normalize(), 1 - Math.exp(-10 * dt))
        }
        sc.position.copy(tmp)
        scBody.rotation.y = Math.atan2(scHead.x, scHead.z)
        sc.visible = true
      } else sc.visible = false

      // bolidy
      for (const car of cars.values()) {
        const p = posAt(car.d, t, tmp)
        if (!p) {
          car.g.visible = false
          continue
        }
        if (car.g.visible) {
          tmp2.subVectors(p, car.g.position)
          if (tmp2.lengthSq() > 1e-4 && tmp2.length() < span * 0.2) car.head.lerp(tmp2.normalize(), 1 - Math.exp(-10 * dt))
        }
        car.g.visible = true
        car.g.position.copy(p)
        car.g.children[0].rotation.y = Math.atan2(car.head.x, car.head.z)
        const i = order.get(car.d.id) ?? 99
        ;(car.label.material as THREE.SpriteMaterial).opacity = i < 10 ? 1 : 0.6
      }

      // ślad lidera (ostatnie ~sekundy wyścigu)
      const leader = state.find((c) => !c.out)
      if (leader) {
        const step = 0.12
        col.set(leader.d.color)
        let n = 0
        for (let k = 0; k < TRAIL_N; k++) {
          const p = posAt(leader.d, t - k * step, trailPts[k])
          if (!p || (k > 0 && p.distanceTo(trailPts[k - 1]) > span * 0.08)) break
          n = k + 1
        }
        for (let k = 0; k < n; k++) {
          const p = trailPts[k]
          tmp2.subVectors(trailPts[Math.max(0, k - 1)], trailPts[Math.min(n - 1, k + 1)])
          const l = Math.hypot(tmp2.x, tmp2.z) || 1
          const w = W * 0.18 * (1 - k / TRAIL_N)
          const nx = (-tmp2.z / l) * w
          const nz = (tmp2.x / l) * w
          trailPos.set([p.x + nx, p.y + 0.4, p.z + nz, p.x - nx, p.y + 0.4, p.z - nz], k * 6)
          const f = 1 - k / TRAIL_N
          trailCol.set([col.r * f, col.g * f, col.b * f, col.r * f, col.g * f, col.b * f], k * 6)
        }
        trailGeo.setDrawRange(0, Math.max(0, n - 1) * 6)
        trailGeo.attributes.position.needsUpdate = true
        trailGeo.attributes.color.needsUpdate = true
        trail.visible = n > 1
      } else trail.visible = false

      // zdarzenia od poprzedniej klatki: błysk najszybszego okrążenia + reżyser
      const fresh = eventsBetween(model, prevT, t)
      prevT = t
      const fl = fresh.filter((e) => e.kind === 'fastest' && e.driverId).pop()
      if (fl) flashInfo = { id: fl.driverId!, at: now }
      if (flashInfo) {
        const age = now - flashInfo.at
        const c = cars.get(flashInfo.id)
        if (age > 1.6 || !c?.g.visible) {
          flash.visible = false
          flashInfo = null
        } else {
          flash.visible = true
          flash.position.copy(c.g.position).y += 0.6
          const s = reduced ? W * 2.5 : W * (1 + age * 4)
          flash.scale.setScalar(s)
          flashMat.opacity = reduced ? 0.8 : Math.max(0, 1 - age / 1.6)
        }
      }

      const o = opts.current
      if (o.cam === 'tv') {
        // bolid bez pozycji (dane jeszcze się wczytują) nie może dostać ujęcia
        const dc = directorCars(model, state).map((c) => (cars.get(c.id)?.g.visible ? c : { ...c, out: true }))
        director = directShot(director, dc, fresh, now)
        if (director.shot && director.shot !== labelShot) {
          labelShot = director.shot
          const s = director.shot
          const d = model.drivers.find((x) => x.id === s.driverId)
          setShotLabel(`${SHOT_LABEL[s.kind]} · ${d?.code ?? ''}`)
        }
      }

      // kamera
      const mode = o.cam
      const switched = mode !== lastMode
      if (switched) {
        if (lastMode === 'heli') {
          heliSaved.pos.copy(camera.position)
          heliSaved.target.copy(controls.target)
        }
        if (mode === 'heli') {
          camera.position.copy(heliSaved.pos)
          controls.target.copy(heliSaved.target)
        }
        controls.enabled = mode === 'heli'
        if (mode !== 'tv') setShotLabel('')
        labelShot = null
        lastMode = mode
        lastShot = null
      }
      if (mode === 'heli') {
        controls.update()
      } else {
        const id = mode === 'tv' ? director.shot?.driverId : o.follow || leader?.d.id
        const car = id ? cars.get(id) : undefined
        if (car?.g.visible) {
          const P = car.g.position
          const H = car.head
          const cut = mode === 'tv' && director.shot !== lastShot
          lastShot = director.shot
          let desired: THREE.Vector3
          let look: THREE.Vector3
          let lambda: number
          if (mode === 'chase') {
            desired = tmp.set(P.x - H.x * W * 5, P.y + W * 1.9, P.z - H.z * W * 5)
            look = tmp2.set(P.x + H.x * W * 3, P.y + W * 0.4, P.z + H.z * W * 3)
            lambda = 5
          } else {
            // kamera „żurawia” z boku, trochę z tyłu i wysoko – jak w transmisji
            const sx = -H.z
            const sz = H.x
            const f = camera.aspect < 1 ? 1.7 : 1 // w pionie oddalamy, żeby zmieścić walkę
            desired = tmp.set(P.x + (sx * 9 - H.x * 6) * W * f, P.y + W * 6 * f, P.z + (sz * 9 - H.z * 6) * W * f)
            look = tmp2.copy(P)
            lambda = 2.2
          }
          if (reduced) lambda *= 3
          if (cut || switched || reduced) {
            camera.position.copy(desired)
            camTarget.copy(look)
          } else {
            camera.position.set(
              damp(camera.position.x, desired.x, lambda, dt),
              damp(camera.position.y, desired.y, lambda, dt),
              damp(camera.position.z, desired.z, lambda, dt),
            )
            // cel patrzenia bez opóźnienia – przy 30×–120× bolid inaczej uciekałby z kadru
            camTarget.copy(look)
          }
          camera.lookAt(camTarget)
        }
      }

      // podpisy bez nakładania – układ liczony co 3 klatki (lekko)
      if (frameNo++ % 3 === 0) {
        const vw = renderer.domElement.width / renderer.getPixelRatio()
        const vh = renderer.domElement.height / renderer.getPixelRatio()
        const pm = camera.projectionMatrix.elements
        const lw = (0.075 * pm[0] * vw) / 2
        const lh = (0.028 * pm[5] * vh) / 2
        const focus = mode === 'tv' ? director.shot?.driverId : mode === 'chase' ? o.follow || leader?.d.id : undefined
        const items = []
        for (const c of cars.values()) {
          if (!c.g.visible) continue
          proj.copy(c.g.position)
          proj.y += W * 0.5
          proj.project(camera)
          if (proj.z > 1 || Math.abs(proj.x) > 1.2 || Math.abs(proj.y) > 1.2) continue
          // podpis stoi nad punktem zaczepienia (center.y = -0.4 → dół podpisu 0,4 wysokości wyżej)
          items.push({ id: c.d.id, x: ((proj.x + 1) / 2) * vw, y: ((1 - proj.y) / 2) * vh - 0.4 * lh, rank: c.d.id === focus ? -1 : (order.get(c.d.id) ?? 99) })
        }
        const lay = new Map(layoutLabels(items, lw, lh, 3, 2).map((l) => [l.id, l]))
        const step = (lh + 2) / lh
        for (const c of cars.values()) {
          const l = lay.get(c.d.id)
          const full = !l || l.mode === 'full'
          c.label.visible = full
          c.tick.visible = !full
          const lift = l && full ? l.lift : 0
          c.label.center.y = -0.4 - lift * step
          c.stem.visible = lift > 0
          if (lift > 0) c.stem.scale.set(0.0015, 0.028 * (0.4 + lift * step), 1)
        }
      }

      renderer.render(scene, camera)

      // nagrywanie: kopiujemy klatkę i dorysowujemy nakładkę
      const rec = recording.current
      if (rec) {
        const { w, h } = clipSize(rec.aspect)
        rec.ctx.drawImage(renderer.domElement, 0, 0, w, h)
        const lead = state[0]
        drawOverlay(rec.ctx, w, h, {
          title: o.title,
          lap: Math.min(model.totalLaps, (lead?.lap ?? 0) + (lead?.done ? 0 : 1)),
          total: model.totalLaps,
          top: o.withTower ? state.filter((c) => !c.out).slice(0, 5).map((c) => ({ code: c.d.code, color: c.d.color, gap: c.gap })) : null,
          shot: o.cam === 'tv' && director.shot ? SHOT_LABEL[director.shot.kind] : '',
        })
      }
    }
    raf = requestAnimationFrame(frame)

    return () => {
      alive = false
      cancelAnimationFrame(raf)
      ro.disconnect()
      controls.dispose()
      if (recording.current?.rec.state === 'recording') recording.current.rec.stop()
      for (const m of drsGroup.children) (m as THREE.Mesh).geometry.dispose()
      for (const d of disposables) d.dispose()
      renderer.dispose()
      renderer.domElement.remove()
      api.current = null
    }
  }, [model, source, live, tRef, extras])

  // odliczanie i automatyczny stop nagrania
  useEffect(() => {
    if (recLeft == null) return
    const id = setInterval(() => {
      const r = recording.current
      if (!r) return
      const left = r.len - (performance.now() - r.started) / 1000
      if (left <= 0) stopRec()
      else setRecLeft(Math.ceil(left))
    }, 250)
    return () => clearInterval(id)
  }, [recLeft == null]) // eslint-disable-line react-hooks/exhaustive-deps

  function startRec() {
    setRecError('')
    if (!format) return setRecError('Ta przeglądarka nie umie nagrywać wideo z obrazu (MediaRecorder).')
    const { w, h } = clipSize(aspect)
    const comp = document.createElement('canvas')
    comp.width = w
    comp.height = h
    const ctx = comp.getContext('2d')
    if (!ctx || !comp.captureStream) return setRecError('Nagrywanie nie jest dostępne w tej przeglądarce.')
    const stream = comp.captureStream(30)
    let rec: MediaRecorder
    try {
      rec = new MediaRecorder(stream, { mimeType: format.mime, videoBitsPerSecond: 6_000_000 })
    } catch {
      return setRecError('Nie udało się uruchomić nagrywania.')
    }
    const chunks: Blob[] = []
    const lapAtStart = (() => {
      const lead = stateAt(model, tRef.current ?? 0)[0]
      return Math.min(model.totalLaps, (lead?.lap ?? 0) + 1)
    })()
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data)
    rec.onstop = () => {
      const blob = new Blob(chunks, { type: format.mime.split(';')[0] })
      const name = clipFileName(props.season, props.raceName, lapAtStart, aspect, format.ext)
      const url = URL.createObjectURL(blob)
      setClip((old) => {
        if (old) URL.revokeObjectURL(old.url)
        return { url, name }
      })
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
    }
    recording.current = { aspect, len: clipLen, started: performance.now(), rec, comp, ctx }
    api.current?.resize()
    rec.start(500)
    setRecLeft(clipLen)
    if (!props.playing) props.onPlay()
  }

  function stopRec() {
    const r = recording.current
    recording.current = null
    setRecLeft(null)
    if (r && r.rec.state !== 'inactive') r.rec.stop()
    api.current?.resize()
  }

  const recOn = recLeft != null
  return (
    <div className="sim3d">
      <div className="sim3d-bar">
        <div className="seg" role="group" aria-label="Kamera">
          {(
            [
              ['tv', 'Transmisja'],
              ['heli', 'Helikopter'],
              ['chase', 'Za bolidem'],
            ] as const
          ).map(([k, l]) => (
            <button key={k} className={cam === k ? 'active' : ''} aria-pressed={cam === k} onClick={() => setCam(k)}>
              {l}
            </button>
          ))}
        </div>
        {cam === 'chase' && (
          <select value={follow} onChange={(e) => setFollow(e.target.value)} aria-label="Kierowca">
            <option value="">Lider</option>
            {model.drivers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.code} · {d.name}
              </option>
            ))}
          </select>
        )}
        {cam === 'tv' && shotLabel && <span className="sim3d-shot mono small">● {shotLabel}</span>}
        {cam === 'heli' && <span className="muted small hide-sm">Przeciągnij, aby obrócić · kółko/szczypanie – zoom</span>}
      </div>
      <div ref={wrap} className={`sim3d-view${recOn ? ` rec rec-${aspect === '9:16' ? 'v' : 'h'}` : ''}`}>
        {recOn && <div className="sim3d-rec mono">● REC {recLeft}s</div>}
      </div>
      <div className="sim3d-recbar">
        <strong className="small">Nagraj klip</strong>
        <div className="seg" role="group" aria-label="Format klipu">
          {(['16:9', '9:16'] as const).map((a) => (
            <button key={a} disabled={recOn} className={aspect === a ? 'active' : ''} aria-pressed={aspect === a} onClick={() => setAspect(a)}>
              {a === '16:9' ? 'Poziomy 16:9' : 'Pionowy 9:16'}
            </button>
          ))}
        </div>
        <select value={clipLen} disabled={recOn} onChange={(e) => setClipLen(Number(e.target.value))} aria-label="Długość klipu">
          {CLIP_LENGTHS.map((s) => (
            <option key={s} value={s}>
              {s} s
            </option>
          ))}
        </select>
        <label className="small">
          <input type="checkbox" checked={withTower} onChange={(e) => setWithTower(e.target.checked)} /> wieża top 5
        </label>
        {recOn ? (
          <button className="btn small rec-btn on" onClick={stopRec}>
            ■ Zatrzymaj
          </button>
        ) : (
          <button className="btn small rec-btn" onClick={startRec} disabled={!format}>
            ● Nagraj ({format?.ext.toUpperCase() ?? 'niedostępne'})
          </button>
        )}
        {clip && !recOn && (
          <a className="small" href={clip.url} download={clip.name}>
            Pobierz ostatni klip
          </a>
        )}
        {recError && <span className="small error-text">{recError}</span>}
      </div>
      <p className="muted small sim3d-legal">
        Klip to animacja z danych, nie nagranie z wyścigu. Dane: F1DB (CC BY 4.0), OpenF1 (użytek niekomercyjny). PitWall nie jest
        związany z Formułą 1, FIA ani FOM.
      </p>
    </div>
  )
}
