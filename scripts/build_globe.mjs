// Jednorazowy generator maski lądów do globusa (src/lib/globeLand.ts).
// Użycie: node scripts/build_globe.mjs <land-50m.json z world-atlas> <katalog topojson-client>
// Dane: Natural Earth (domena publiczna) przez pakiet world-atlas.
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const [landPath, topoDir] = process.argv.slice(2)
const { feature } = await import(pathToFileURL(`${topoDir}/dist/topojson-client.js`).href).catch(async () => {
  const m = await import(pathToFileURL(`${topoDir}/dist/topojson-client.min.js`).href)
  return m
})
const topo = JSON.parse(readFileSync(landPath, 'utf8'))
const land = feature(topo, topo.objects.land)
const polys = []
for (const f of land.features) {
  const g = f.geometry
  if (g.type === 'Polygon') polys.push(g.coordinates)
  else for (const p of g.coordinates) polys.push(p)
}
const boxes = polys.map((p) => {
  let a = 180, b = -180, c = 90, d = -90
  for (const [x, y] of p[0]) { a = Math.min(a, x); b = Math.max(b, x); c = Math.min(c, y); d = Math.max(d, y) }
  return [a, b, c, d]
})
function inRing(r, x, y) {
  let ins = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) ins = !ins
  }
  return ins
}
const isLand = (lon, lat) =>
  polys.some((p, k) => {
    const [a, b, c, d] = boxes[k]
    if (lon < a || lon > b || lat < c || lat > d) return false
    return inRing(p[0], lon, lat) && !p.slice(1).some((h) => inRing(h, lon, lat))
  })

const N = 48000
const bytes = new Uint8Array(Math.ceil(N / 8))
const golden = Math.PI * (3 - Math.sqrt(5))
let count = 0
for (let i = 0; i < N; i++) {
  const y = 1 - (2 * (i + 0.5)) / N
  const lat = (Math.asin(y) * 180) / Math.PI
  let lon = (((golden * i * 180) / Math.PI) % 360 + 540) % 360 - 180
  if (isLand(lon, lat)) { bytes[i >> 3] |= 1 << (i & 7); count++ }
}
const b64 = Buffer.from(bytes).toString('base64')
writeFileSync(
  'src/lib/globeLand.ts',
  `// Wygenerowane przez scripts/build_globe.mjs – nie edytuj ręcznie.\n// Maska lądów (Natural Earth, domena publiczna) dla ${N} punktów spirali Fibonacciego na kuli.\nexport const LAND_N = ${N}\nexport const LAND_MASK = '${b64}'\n`,
)
console.log(`lądy: ${count} z ${N} punktów, ${b64.length} znaków`)
