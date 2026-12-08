/** Procedural continent: heightmap -> marching-squares coastline, ridges, forests, a river, lakes. */
import { clamp, pointInPoly } from "./geo.ts"

/* -------------------------------------------------- procedural terrain gen */

/** mulberry32: a seeded generator, so the same seed always draws the same land. */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type Shape = { kind: string; points: number[][] }
const TAU = Math.PI * 2

/* --- value noise: a hashed lattice smoothly interpolated, cheaper than Perlin --- */

function hash2(ix: number, iy: number, seed: number) {
  let h = (ix * 374761393 + iy * 668265263 + seed * 2147483647) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}
const smooth = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
function valueNoise(x: number, y: number, seed: number) {
  const xi = Math.floor(x), yi = Math.floor(y)
  const u = smooth(x - xi), v = smooth(y - yi)
  const n00 = hash2(xi, yi, seed), n10 = hash2(xi + 1, yi, seed)
  const n01 = hash2(xi, yi + 1, seed), n11 = hash2(xi + 1, yi + 1, seed)
  const a = n00 + (n10 - n00) * u
  const b = n01 + (n11 - n01) * u
  return a + (b - a) * v
}
/** Fractal Brownian motion: value noise stacked at doubling frequency, halving amplitude. */
function fbm(x: number, y: number, seed: number, octaves: number) {
  let amp = 0.5, freq = 1, sum = 0, norm = 0
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq, y * freq, seed + i * 101)
    norm += amp
    amp *= 0.5
    freq *= 2
  }
  return sum / norm
}
/** Ridged fBm: fold each octave around its midpoint, so peaks form sharp elongated ridges instead of rolling hills. */
function ridgedFbm(x: number, y: number, seed: number, octaves: number) {
  let amp = 0.5, freq = 1, sum = 0, norm = 0
  for (let i = 0; i < octaves; i++) {
    sum += amp * (1 - Math.abs(valueNoise(x * freq, y * freq, seed + i * 101) * 2 - 1))
    norm += amp
    amp *= 0.5
    freq *= 2
  }
  return sum / norm
}

const shoelaceArea = (p: number[][]) =>
  Math.abs(p.reduce((a, [x, y], i) => a + (x * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * y), 0)) / 2

/**
 * Marching squares: turn a scalar field sampled on a grid into closed contour
 * polygons at `threshold` — the same technique that turns a noise heightmap
 * into a coastline or a mountain range in most fantasy map generators, instead
 * of a hand-drawn blob. The saddle ambiguity (a cell with opposite corners
 * both "inside") is split by the cell's average value; either resolution is a
 * valid non-self-crossing contour, they only differ in whether a narrow strait
 * pinches shut, which is cosmetic at this scale.
 */
function marchContours(
  gx: number,
  gy: number,
  cell: number,
  field: (i: number, j: number) => number,
  threshold: number
): number[][][] {
  const lerp = (a: number[], b: number[], va: number, vb: number) => {
    const t = (threshold - va) / (vb - va)
    return [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t)]
  }
  const pointOf = new Map<string, number[]>()
  const adj = new Map<string, string[]>()
  const key = (p: number[]) => `${p[0]},${p[1]}`
  const link = (a: number[], b: number[]) => {
    const ka = key(a), kb = key(b)
    pointOf.set(ka, a)
    pointOf.set(kb, b)
    adj.set(ka, [...(adj.get(ka) ?? []), kb])
    adj.set(kb, [...(adj.get(kb) ?? []), ka])
  }
  for (let j = 0; j < gy; j++) {
    for (let i = 0; i < gx; i++) {
      const tl = [i * cell, j * cell], tr = [(i + 1) * cell, j * cell]
      const br = [(i + 1) * cell, (j + 1) * cell], bl = [i * cell, (j + 1) * cell]
      const vtl = field(i, j), vtr = field(i + 1, j), vbr = field(i + 1, j + 1), vbl = field(i, j + 1)
      const above = (v: number) => v >= threshold
      const edges = [
        { on: above(vtl) !== above(vtr), p: () => lerp(tl, tr, vtl, vtr) },
        { on: above(vtr) !== above(vbr), p: () => lerp(tr, br, vtr, vbr) },
        { on: above(vbl) !== above(vbr), p: () => lerp(bl, br, vbl, vbr) },
        { on: above(vtl) !== above(vbl), p: () => lerp(tl, bl, vtl, vbl) },
      ]
      const hit = edges.filter((e) => e.on).map((e) => e.p())
      if (hit.length === 2) link(hit[0], hit[1])
      else if (hit.length === 4) {
        if ((vtl + vtr + vbr + vbl) / 4 >= threshold) {
          link(hit[0], hit[3])
          link(hit[1], hit[2])
        } else {
          link(hit[0], hit[1])
          link(hit[2], hit[3])
        }
      }
    }
  }
  const seen = new Set<string>()
  const polys: number[][][] = []
  for (const k0 of adj.keys()) {
    if (seen.has(k0)) continue
    const poly: number[][] = []
    let cur: string | null = k0
    let prev: string | null = null
    while (cur && !seen.has(cur)) {
      seen.add(cur)
      poly.push(pointOf.get(cur)!)
      const options: string[] = (adj.get(cur) ?? []).filter((n) => n !== prev)
      prev = cur
      cur = options.find((n) => !seen.has(n)) ?? options[0] ?? null
    }
    if (poly.length > 3) polys.push(poly)
  }
  return polys
}

const CELL = 16 // world units per grid cell — finer than this buys smoothness noise-limited already, not shape
const SEA = 0.38
const MOUNTAIN = 0.76 // threshold on the ridge field (median ~0.64, so this keeps only the sharpest ~15%)
const FOREST = 0.48
const MIN_AREA = 900 // drop noise-sized speckles marching squares can't help but produce at threshold

/**
 * Domain-warped fBm blended with a radial island shape, so the coast is noise
 * rather than a perturbed circle, but a continent reliably fills a good part
 * of the canvas instead of shrinking to whatever patch of noise got lucky —
 * the "average noise with a shape" recipe most heightmap-based generators use.
 */
function makeFields(seed: number, w: number, h: number) {
  const rnd = rng(seed)
  const mcx = w * (0.47 + rnd() * 0.06)
  const mcy = h * (0.47 + rnd() * 0.06)
  // Keep the mask radius inside however close the center landed to an edge —
  // any point ON the canvas boundary is then guaranteed >= mr from the
  // center, so the mask (and elevation, gated below) is provably zero there.
  // Marching squares only forms closed loops when the contour never touches
  // the edge of the sampled field.
  const safeR = Math.min(mcx, w - mcx, mcy, h - mcy)
  const mr = safeR * (0.92 + rnd() * 0.08)
  const gx = Math.round(w / CELL)
  const gy = Math.round(h / CELL)
  const elev = new Float64Array((gx + 1) * (gy + 1))
  const moist = new Float64Array((gx + 1) * (gy + 1))
  const ridge = new Float64Array((gx + 1) * (gy + 1))
  for (let j = 0; j <= gy; j++) {
    for (let i = 0; i <= gx; i++) {
      const x = i * CELL, y = j * CELL
      const nx = x / w, ny = y / h
      const qx = fbm(nx * 2 + 11, ny * 2 + 7, seed + 11, 4)
      const qy = fbm(nx * 2 + 3, ny * 2 + 29, seed + 23, 4)
      const e = fbm(nx * 3.2 + qx * 1.5, ny * 3.2 + qy * 1.5, seed, 5)
      const d = Math.hypot(x - mcx, y - mcy) / mr
      const shape = Math.max(0, 1 - d * d)
      const idx = j * (gx + 1) + i
      elev[idx] = shape <= 0 ? 0 : e * 0.45 + shape * 0.55
      moist[idx] = fbm(nx * 4.5 + 50, ny * 4.5 + 50, seed + 777, 4)
      // Independent of the coastline mask, so ranges cut across the continent
      // in patches instead of tracing a ring concentric with the coast.
      ridge[idx] = ridgedFbm(nx * 5 + qx * 1.2, ny * 5 + qy * 1.2, seed + 555, 5)
    }
  }
  return { gx, gy, elev, moist, ridge }
}

/** Steepest-descent walk from a highland seed to the coast, instead of a blind random walk. */
function riverPath(elev: Float64Array, gx: number, gy: number, w: number, h: number, land: number[][], rnd: () => number) {
  const sample = (x: number, y: number) =>
    elev[clamp(Math.round(y / CELL), 0, gy) * (gx + 1) + clamp(Math.round(x / CELL), 0, gx)]
  // Prefer a highland source; fall back to any mid-elevation point rather
  // than skipping the river entirely.
  let start: number[] | null = null
  for (const minH of [SEA + 0.25, SEA + 0.12]) {
    for (let k = 0; k < 150 && !start; k++) {
      const p = [rnd() * w, rnd() * h]
      if (pointInPoly(p, land) && sample(p[0], p[1]) > minH) start = p
    }
    if (start) break
  }
  if (!start) return []
  const path = [start]
  let [x, y] = start
  const step = 26
  for (let i = 0; i < 70; i++) {
    const here = sample(x, y)
    let bestAngle = 0
    let bestH = here
    for (let a = 0; a < 8; a++) {
      const ang = (a / 8) * TAU + rnd() * 0.3
      const hh = sample(x + Math.cos(ang) * step, y + Math.sin(ang) * step)
      if (hh < bestH) {
        bestH = hh
        bestAngle = ang
      }
    }
    if (bestH >= here) break // pooled in a basin — the river ends here rather than climbing back out
    x = clamp(x + Math.cos(bestAngle) * step, 2, w - 2)
    y = clamp(y + Math.sin(bestAngle) * step, 2, h - 2)
    path.push([Math.round(x), Math.round(y)])
    if (sample(x, y) <= SEA) break
  }
  return path
}

/**
 * A continent built the way most fantasy map generators do it: an elevation
 * heightmap (domain-warped fBm under a radial mask) contoured into a
 * coastline, an independent ridge field contoured into mountain ranges and
 * gated to land, moisture noise contoured into forest cover, and a river
 * that descends the elevation heightmap to the sea. Lakes stay simple
 * rounded blobs — reusing the rejection-sample technique below is plenty for
 * a small, roughly circular feature.
 */
export function genTerrain(seed: number, w: number, h: number): Shape[] {
  const { gx, gy, elev, moist, ridge } = makeFields(seed, w, h)
  const at = (arr: Float64Array, i: number, j: number) => arr[j * (gx + 1) + i]
  const onLand = (i: number, j: number) => at(elev, i, j) >= SEA
  // Lake radius, river width and the noise-speckle cutoff below were tuned
  // against the default 2000x1200 canvas (min dimension 1200). A caller
  // targeting a smaller area (spec: generate into a chosen bounding box) gets
  // those absolute pixel sizes scaled down too, or a 78px lake dwarfs a 300px
  // box instead of looking like a lake.
  const scale = Math.min(w, h) / 1200

  const contoursAt = (field: (i: number, j: number) => number, threshold: number) =>
    marchContours(gx, gy, CELL, field, threshold)
      .map((p) => ({ p, a: shoelaceArea(p) }))
      .filter((s) => s.a > MIN_AREA * scale * scale)
      .sort((a, b) => b.a - a.a)

  const land = contoursAt((i, j) => at(elev, i, j), SEA)
  if (!land.length) return genTerrain(seed + 1, w, h) // an unlucky mask drew no coast at all — reseed once

  const shapes: Shape[] = land.slice(0, 3).map((s) => ({ kind: 'land', points: s.p }))

  // Ranges come from a ridge field independent of the coastline mask, gated
  // to land, so they cut across the continent instead of tracing a ring
  // concentric with the coast.
  const mountains = contoursAt((i, j) => (onLand(i, j) ? at(ridge, i, j) : -1), MOUNTAIN).slice(0, 4)
  for (const m of mountains) shapes.push({ kind: 'mountain', points: m.p })

  const forests = contoursAt(
    (i, j) => (onLand(i, j) && at(ridge, i, j) < MOUNTAIN ? at(moist, i, j) : -1),
    FOREST
  ).slice(0, 4)
  for (const f of forests) shapes.push({ kind: 'forest', points: f.p })

  const rnd = rng(seed + 999)
  const insideLand = () => {
    for (let k = 0; k < 120; k++) {
      const p = [rnd() * w, rnd() * h]
      if (pointInPoly(p, land[0].p)) return p
    }
    return [w / 2, h / 2]
  }
  const blob = (c: number[], rad: number, jag: number, n: number) => {
    const q = rnd() * TAU
    return Array.from({ length: n }, (_, i) => {
      const a = (i / n) * TAU
      const k = 1 + jag * (0.6 * Math.sin(3 * a + q) + 0.4 * Math.sin(5 * a + q * 2))
      return [
        Math.round(clamp(c[0] + Math.cos(a) * rad * k, 2, w - 2)),
        Math.round(clamp(c[1] + Math.sin(a) * rad * k * 0.72, 2, h - 2)),
      ]
    })
  }
  // A lake wants flat lowland, not a spot right on the coast or up a mountain.
  for (let i = 0; i < 2; i++) {
    let best = insideLand()
    let bestDiff = Infinity
    for (let k = 0; k < 6; k++) {
      const c = insideLand()
      const hgt = at(elev, clamp(Math.round(c[0] / CELL), 0, gx), clamp(Math.round(c[1] / CELL), 0, gy))
      const diff = Math.abs(hgt - (SEA + 0.06))
      if (diff < bestDiff) {
        bestDiff = diff
        best = c
      }
    }
    shapes.push({ kind: 'lake', points: blob(best, (34 + rnd() * 44) * scale, 0.24, 13) })
  }

  const path = riverPath(elev, gx, gy, w, h, land[0].p, rnd)
  if (path.length > 2) {
    const left: number[][] = []
    const right: number[][] = []
    path.forEach((p, i) => {
      const a = path[Math.max(i - 1, 0)]
      const b = path[Math.min(i + 1, path.length - 1)]
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
      const m = Math.hypot(dx, dy) || 1
      const wid = (6 + i * 2.2) * scale
      left.push([Math.round(p[0] - (dy / m) * wid), Math.round(p[1] + (dx / m) * wid)])
      right.unshift([Math.round(p[0] + (dy / m) * wid), Math.round(p[1] - (dx / m) * wid)])
    })
    shapes.push({ kind: 'river', points: [...left, ...right] })
  }

  return shapes
}

