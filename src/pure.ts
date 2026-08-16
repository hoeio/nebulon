/**
 * Logic with no Firebase or React in it, so `npm test` can exercise the parts
 * that are actually easy to get wrong: panel cycling, search ranking, hit tests.
 */

export type Span = { start: number; end: number }
export type Node = { id: string; name?: string; parentId?: string }
export type Rankable = { title: string; body: string; year: number; empty?: boolean; guide?: boolean }

export const alive = (e: Span, year: number) => e.start <= year && year <= e.end

const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1])
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** Even-odd ray cast. Used to decide which faction a new marker was dropped into. */
export function pointInPoly(p: number[], poly: number[][]) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/**
 * Shift+Arrow: every unlocked slot advances to the next page that no locked
 * slot is holding. [0,1] of 3 -> [1,2]; with slot 0 locked -> [0,2]. (spec 3.2)
 */
export function cycleSlots(
  n: number,
  slots: [number, number],
  locks: [boolean, boolean],
  dir: 1 | -1
): [number, number] {
  if (n < 2) return slots
  const pinned = slots.filter((_, i) => locks[i])
  const step = (from: number) => {
    let x = from
    for (let k = 0; k < n; k++) {
      x = (x + dir + n) % n
      if (!pinned.includes(x)) return x
    }
    return from
  }
  return slots.map((v, i) => (locks[i] ? v : step(v))) as [number, number]
}

/** Faction chain from a node up to its root, for hierarchy display. */
export function chainOf<T extends Node>(nodes: T[], id?: string): T[] {
  const out: T[] = []
  const seen = new Set<string>()
  let cur = nodes.find((e) => e.id === id)
  while (cur && !seen.has(cur.id) && out.length < 8) {
    seen.add(cur.id)
    out.unshift(cur)
    cur = nodes.find((e) => e.id === cur!.parentId)
  }
  return out
}

/* ------------------------------------------------------- era interpolation */

/**
 * One recorded era of an entity's geometry. Firestore turns absent fields into
 * null on the way out, so every reader must treat null and undefined alike.
 */
export type Key = { year: number; points?: number[][] | null; x?: number | null; y?: number | null }
export type Evolving = { start: number; points?: number[][]; x?: number; y?: number; keys?: Key[] }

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
 * Morph one territory into another. Both are resampled to a common vertex
 * count, then B is rotated to the alignment that travels least — without that
 * the shape visibly twists inside out on the way between two eras.
 */
export function lerpPoly(a: number[][], b: number[][], t: number): number[][] {
  const A = resample(a, RES)
  const B = resample(b, RES)
  // ponytail: O(n²) over 48 vertices to find the best rotation. Precompute an
  // alignment per keyframe pair if a world ever has enough factions to feel it.
  let best = 0
  let bestCost = Infinity
  for (let r = 0; r < RES; r++) {
    let cost = 0
    for (let i = 0; i < RES; i++) {
      const p = A[i]
      const q = B[(i + r) % RES]
      cost += (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2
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

/**
 * Geometry as of a given year. With no keyframes an entity is static, exactly
 * as before; with them a territory expands, shrinks or drifts between eras and
 * a marker or character travels (spec 4.3: eras, not just on/off).
 */
export function stateAt<T extends Evolving>(
  e: T,
  year: number
): { points?: number[][]; x?: number; y?: number } {
  const keys = (e.keys || []).slice().sort((a, b) => a.year - b.year)
  const poly = keys.filter((k) => k.points && k.points.length > 2)
  const pos = keys.filter((k) => k.x != null && k.y != null)
  const span = <K extends Key>(ks: K[]): [K, K, number] | null => {
    if (!ks.length) return null
    if (year <= ks[0].year) return [ks[0], ks[0], 0]
    const last = ks[ks.length - 1]
    if (year >= last.year) return [last, last, 0]
    for (let i = 0; i < ks.length - 1; i++) {
      if (year <= ks[i + 1].year) {
        const d = ks[i + 1].year - ks[i].year
        return [ks[i], ks[i + 1], d ? (year - ks[i].year) / d : 0]
      }
    }
    return [last, last, 0]
  }
  const ps = span(poly)
  const xs = span(pos)
  return {
    points: ps ? (ps[2] === 0 ? ps[0].points! : lerpPoly(ps[0].points!, ps[1].points!, ps[2])) : e.points,
    x: xs ? xs[0].x! + (xs[1].x! - xs[0].x!) * xs[2] : e.x,
    y: xs ? xs[0].y! + (xs[1].y! - xs[0].y!) * xs[2] : e.y,
  }
}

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

/**
 * A continent: one noisy radial coastline, then mountain ridges, woods, lakes
 * and a river placed by rejection-sampling points that fall on the land.
 */
export function genTerrain(seed: number, w: number, h: number): Shape[] {
  const rnd = rng(seed)
  const at = (x: number, y: number) => [Math.round(clamp(x, 2, w - 2)), Math.round(clamp(y, 2, h - 2))]
  const ph = [rnd() * TAU, rnd() * TAU, rnd() * TAU]

  const land: number[][] = []
  for (let i = 0; i < 84; i++) {
    const a = (i / 84) * TAU
    const n =
      1 + 0.17 * Math.sin(3 * a + ph[0]) + 0.1 * Math.sin(5 * a + ph[1]) + 0.06 * Math.sin(11 * a + ph[2])
    land.push(at(w / 2 + Math.cos(a) * w * 0.41 * n, h / 2 + Math.sin(a) * h * 0.4 * n))
  }
  const out: Shape[] = [{ kind: 'land', points: land }]

  const inside = () => {
    for (let k = 0; k < 80; k++) {
      const p = [rnd() * w, rnd() * h]
      if (pointInPoly(p, land)) return p
    }
    return [w / 2, h / 2]
  }
  const blob = (c: number[], rad: number, jag: number, n: number) => {
    const q = rnd() * TAU
    return Array.from({ length: n }, (_, i) => {
      const a = (i / n) * TAU
      const k = 1 + jag * (0.6 * Math.sin(3 * a + q) + 0.4 * Math.sin(5 * a + q * 2))
      return at(c[0] + Math.cos(a) * rad * k, c[1] + Math.sin(a) * rad * k * 0.72)
    })
  }

  for (let i = 0; i < 2; i++) {
    let [x, y] = inside()
    const a = rnd() * TAU
    for (let j = 0; j < 4; j++) {
      out.push({ kind: 'mountain', points: blob([x, y], 70 + rnd() * 55, 0.34, 10) })
      x += Math.cos(a) * 100
      y += Math.sin(a) * 78
      if (!pointInPoly([x, y], land)) break
    }
  }
  for (let i = 0; i < 4; i++) out.push({ kind: 'forest', points: blob(inside(), 58 + rnd() * 70, 0.4, 12) })
  for (let i = 0; i < 2; i++) out.push({ kind: 'lake', points: blob(inside(), 38 + rnd() * 44, 0.24, 13) })

  // A river runs from inland until it leaves the coast, widening as it goes.
  const path = [inside()]
  let [rx, ry] = path[0]
  let ra = rnd() * TAU
  for (let i = 0; i < 16; i++) {
    ra += (rnd() - 0.5) * 0.9
    rx += Math.cos(ra) * 72
    ry += Math.sin(ra) * 72
    path.push([rx, ry])
    if (!pointInPoly([rx, ry], land)) break
  }
  if (path.length > 2) {
    const left: number[][] = []
    const right: number[][] = []
    path.forEach((p, i) => {
      const a = path[Math.max(i - 1, 0)]
      const b = path[Math.min(i + 1, path.length - 1)]
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
      const m = Math.hypot(dx, dy) || 1
      const wid = 3 + i * 1.6
      left.push(at(p[0] - (dy / m) * wid, p[1] + (dx / m) * wid))
      right.unshift(at(p[0] + (dy / m) * wid, p[1] - (dx / m) * wid))
    })
    out.push({ kind: 'river', points: [...left, ...right] })
  }
  return out
}

/**
 * Full-text search over the wiki. Auto-created placeholders are hidden by
 * default and always rank last so they can't clutter the list (spec 4.2).
 */
export function rankDocs<T extends Rankable>(docs: T[], q: string, showEmpty: boolean): T[] {
  const s = q.trim().toLowerCase()
  return docs
    .filter((d) => !d.guide)
    .filter((d) => showEmpty || !d.empty || !!s)
    .filter((d) => !s || d.title.toLowerCase().includes(s) || d.body.toLowerCase().includes(s))
    .map((d) => {
      const t = d.title.toLowerCase()
      let score = 0
      if (s) {
        if (t === s) score += 100
        if (t.includes(s)) score += 50
        if (d.body.toLowerCase().includes(s)) score += 10
      }
      if (d.empty) score -= 1000
      return { d, score }
    })
    .sort((a, b) => b.score - a.score || a.d.year - b.d.year || a.d.title.localeCompare(b.d.title))
    .map((x) => x.d)
}
