/** Geometry over time. No React, no DOM — tested by lib.test.ts. */
import type { Ent, Key } from './types.ts'

export const alive = (e: { start: number; end: number }, year: number) => e.start <= year && year <= e.end

const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1])
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** Even-odd ray cast. */
export function pointInPoly(p: number[], poly: number[][]) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

export const centroid = (poly: number[][]) => {
  const n = poly.length || 1
  return [poly.reduce((a, p) => a + p[0], 0) / n, poly.reduce((a, p) => a + p[1], 0) / n]
}

/**
 * Where to write a territory's name: the grid point inside it that stays
 * clearest of pins, nudged toward the middle so labels don't hug borders.
 * ponytail: 12x12 grid sample, not a true pole-of-inaccessibility search.
 */
export function labelSpot(poly: number[][], avoid: number[][]): number[] {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1])
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const c = centroid(poly)
  const diag = Math.hypot(x1 - x0, y1 - y0) || 1
  let best = c
  let bestScore = -Infinity
  for (let i = 1; i < 12; i++) {
    for (let j = 1; j < 12; j++) {
      const p = [x0 + ((x1 - x0) * i) / 12, y0 + ((y1 - y0) * j) / 12]
      if (!pointInPoly(p, poly)) continue
      let clear = diag / 4 // a loop, not Math.min(...avoid): spreading thousands of pins overflows the call stack
      for (const a of avoid) clear = Math.min(clear, Math.hypot(a[0] - p[0], a[1] - p[1]) * 1.6 + Math.abs(a[1] - p[1]))
      const score = clear - Math.hypot(p[0] - c[0], p[1] - c[1]) * 0.35
      if (score > bestScore) {
        bestScore = score
        best = p
      }
    }
  }
  return best
}

/** Faction chain from a node up to its root. Cycle-safe. */
export function chainOf<T extends { id: string; parentId?: string }>(nodes: T[], id?: string): T[] {
  const out: T[] = []
  const seen = new Set<string>()
  let cur = nodes.find((e) => e.id === id)
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id)
    out.unshift(cur)
    cur = nodes.find((e) => e.id === cur!.parentId)
  }
  return out
}

/** Vertices at even arc length, so two polygons of different length can lerp. */
export function resample(poly: number[][], n: number): number[][] {
  if (poly.length < 2) return Array.from({ length: n }, () => [...(poly[0] ?? [0, 0])])
  const segs = poly.map((p, i) => dist(p, poly[(i + 1) % poly.length]))
  const total = segs.reduce((a, b) => a + b, 0)
  if (!total) return Array.from({ length: n }, () => [...poly[0]])
  const out: number[][] = []
  let i = 0
  let acc = 0
  for (let k = 0; k < n; k++) {
    const target = (k / n) * total
    while (i < segs.length - 1 && acc + segs[i] < target) acc += segs[i++]
    const t = segs[i] ? clamp((target - acc) / segs[i], 0, 1) : 0
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
  }
  return out
}

const RES = 48

/**
 * Morph one territory into another: resample both, then rotate B to the
 * alignment that travels least, or the shape twists inside out mid-morph.
 * ponytail: O(n²) over 48 vertices per frame per faction; cache per key pair if it ever shows.
 */
export function lerpPoly(a: number[][], b: number[][], t: number): number[][] {
  const A = resample(a, RES)
  const B = resample(b, RES)
  let best = 0
  let bestCost = Infinity
  for (let r = 0; r < RES; r++) {
    let cost = 0
    for (let i = 0; i < RES; i++) {
      const q = B[(i + r) % RES]
      cost += (A[i][0] - q[0]) ** 2 + (A[i][1] - q[1]) ** 2
    }
    if (cost < bestCost) {
      bestCost = cost
      best = r
    }
  }
  return A.map((p, i) => {
    const q = B[(i + best) % RES]
    return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]
  })
}

function bracket<K extends Key>(ks: K[], year: number): [K, K, number] | null {
  if (!ks.length) return null
  if (year <= ks[0].year) return [ks[0], ks[0], 0]
  for (let i = 0; i < ks.length - 1; i++) {
    if (year <= ks[i + 1].year) {
      const d = ks[i + 1].year - ks[i].year
      return [ks[i], ks[i + 1], d ? (year - ks[i].year) / d : 0]
    }
  }
  const last = ks[ks.length - 1]
  return [last, last, 0]
}

/**
 * Geometry as of a year. No keys: static. With keys: territory morphs and
 * pins travel between recorded eras. Every geometry reader goes through this.
 */
export function stateAt(e: Pick<Ent, 'points' | 'x' | 'y' | 'keys'>, year: number) {
  const keys = (e.keys ?? []).slice().sort((a, b) => a.year - b.year)
  const ps = bracket(keys.filter((k) => k.points && k.points.length > 2), year)
  const xs = bracket(keys.filter((k) => k.x != null && k.y != null), year)
  return {
    points: ps ? (ps[2] === 0 ? ps[0].points! : lerpPoly(ps[0].points!, ps[1].points!, ps[2])) : e.points,
    x: xs ? xs[0].x! + (xs[1].x! - xs[0].x!) * xs[2] : e.x,
    y: xs ? xs[0].y! + (xs[1].y! - xs[0].y!) * xs[2] : e.y,
  }
}

/** Record an era: replaces a key at the same year, keeps keys sorted. */
export function withKey(keys: Key[] | undefined, key: Key): Key[] {
  return [...(keys ?? []).filter((k) => k.year !== key.year), key].sort((a, b) => a.year - b.year)
}

/** The faction (innermost, i.e. smallest area) whose territory holds a point in a year. */
export function factionAt(ents: Ent[], x: number, y: number, year: number): Ent | undefined {
  const area = (p: number[][]) =>
    Math.abs(p.reduce((a, [px, py], i) => a + px * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * py, 0)) / 2
  return ents
    .filter((e) => e.type === 'faction' && alive(e, year))
    .map((e) => ({ e, pts: stateAt(e, year).points ?? [] }))
    .filter((f) => f.pts.length > 2 && pointInPoly([x, y], f.pts))
    .sort((a, b) => area(a.pts) - area(b.pts))[0]?.e
}

/** Smooth closed path through polygon vertices (Catmull-Rom → cubic Bézier). */
export function smoothPath(pts: number[][], closed = true): string {
  const n = pts.length
  if (n < 3) return pts.length ? `M${pts.map((p) => p.join(',')).join('L')}` : ''
  const at = (i: number) => (closed ? pts[(i + n) % n] : pts[clamp(i, 0, n - 1)])
  let d = `M${at(0)[0].toFixed(1)},${at(0)[1].toFixed(1)}`
  const last = closed ? n : n - 1
  for (let i = 0; i < last; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2)
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
    d += `C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`
  }
  return closed ? d + 'Z' : d
}
