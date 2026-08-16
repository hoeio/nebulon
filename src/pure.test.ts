import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  alive,
  chainOf,
  cycleSlots,
  genTerrain,
  lerpPoly,
  pointInPoly,
  rankDocs,
  resample,
  rng,
  stateAt,
} from './pure.ts'

test('shift-arrow cycles both slots; a locked slot pins its page (spec 3.2)', () => {
  // [1,2],3  ->  1,[2,3]
  assert.deepEqual(cycleSlots(3, [0, 1], [false, false], 1), [1, 2])
  // left locked: [1,2],3  ->  [1,3],2
  assert.deepEqual(cycleSlots(3, [0, 1], [true, false], 1), [0, 2])
  // the unlocked slot skips the pinned page instead of duplicating it
  assert.deepEqual(cycleSlots(3, [0, 2], [true, false], 1), [0, 1])
  // backwards, and wrapping
  assert.deepEqual(cycleSlots(3, [0, 1], [false, false], -1), [2, 0])
  // nothing to cycle
  assert.deepEqual(cycleSlots(1, [0, 0], [false, false], 1), [0, 0])
})

test('lifespans gate what the timeline renders', () => {
  const city = { start: 100, end: 200 }
  assert.equal(alive(city, 100), true)
  assert.equal(alive(city, 200), true)
  assert.equal(alive(city, 99), false)
  assert.equal(alive(city, 201), false)
})

test('a marker knows which faction polygon it fell inside', () => {
  const square = [
    [0, 0],
    [100, 0],
    [100, 100],
    [0, 100],
  ]
  assert.equal(pointInPoly([50, 50], square), true)
  assert.equal(pointInPoly([150, 50], square), false)
  // concave: the notch is outside
  const c = [
    [0, 0],
    [100, 0],
    [100, 100],
    [60, 100],
    [60, 40],
    [40, 40],
    [40, 100],
    [0, 100],
  ]
  assert.equal(pointInPoly([50, 80], c), false)
  assert.equal(pointInPoly([20, 80], c), true)
})

test('empty placeholders hide by default and never outrank real documents', () => {
  const docs = [
    { title: 'Ashfall', body: 'a volcanic city', year: 300, empty: true },
    { title: 'Ashfall Rebellion', body: 'the revolt', year: 420 },
    { title: 'Visitor Guide', body: 'hello', year: 0, guide: true },
  ]
  // no query: placeholder and guide are both out of the list
  assert.deepEqual(
    rankDocs(docs, '', false).map((d) => d.title),
    ['Ashfall Rebellion']
  )
  // searching surfaces placeholders, but below real hits
  assert.deepEqual(
    rankDocs(docs, 'ashfall', false).map((d) => d.title),
    ['Ashfall Rebellion', 'Ashfall']
  )
  // exact title match wins
  assert.equal(rankDocs(docs, 'ashfall rebellion', true)[0].title, 'Ashfall Rebellion')
  // guide is never listed with the rest
  assert.equal(rankDocs(docs, 'hello', true).length, 0)
})

const SQ = [
  [0, 0],
  [100, 0],
  [100, 100],
  [0, 100],
]

test('resampling keeps the outline and returns the asked-for vertex count', () => {
  const r = resample(SQ, 8)
  assert.equal(r.length, 8)
  // every sample still sits on the square's border
  for (const [x, y] of r) assert.ok(x === 0 || x === 100 || y === 0 || y === 100)
  // degenerate input must not produce NaN
  assert.deepEqual(resample([[5, 5]], 3), [
    [5, 5],
    [5, 5],
    [5, 5],
  ])
})

test('territory morphs between two eras instead of snapping', () => {
  const big = SQ.map(([x, y]) => [x * 2, y * 2])
  const mid = lerpPoly(SQ, big, 0.5)
  assert.equal(mid.length, 48)
  // halfway between a 100 and a 200 square is a 150 square: same centroid ratio
  const cx = mid.reduce((a, p) => a + p[0], 0) / mid.length
  assert.ok(Math.abs(cx - 75) < 1, `centroid drifted: ${cx}`)
  // endpoints are exact
  assert.deepEqual(lerpPoly(SQ, big, 0)[0], resample(SQ, 48)[0])
})

test('keyframes drive era evolution; without them nothing changes', () => {
  const stat = { start: 0, points: SQ }
  assert.deepEqual(stateAt(stat, 500).points, SQ)

  const grow = {
    start: 100,
    points: SQ,
    keys: [
      { year: 100, points: SQ },
      { year: 200, points: SQ.map(([x, y]) => [x + 100, y]) },
    ],
  }
  // before the first and after the last era it holds that era's shape
  assert.equal(stateAt(grow, 50).points![0][0], 0)
  assert.ok(Math.abs(stateAt(grow, 200).points![0][0] - 100) < 1)
  // mid-era it is genuinely in between
  const half = stateAt(grow, 150).points!
  const minX = Math.min(...half.map((p) => p[0]))
  assert.ok(minX > 30 && minX < 70, `expected a shifted shape, got minX ${minX}`)

  // a marker's position interpolates the same way
  const walker = { start: 0, x: 0, y: 0, keys: [{ year: 0, x: 0, y: 0 }, { year: 10, x: 100, y: 50 }] }
  assert.deepEqual([stateAt(walker, 5).x, stateAt(walker, 5).y], [50, 25])
  // Firestore hands back nulls for absent fields — they must not become NaN
  const nulled = { start: 0, x: 7, y: 8, keys: [{ year: 0, points: null, x: null, y: null }] }
  assert.deepEqual([stateAt(nulled, 3).x, stateAt(nulled, 3).y], [7, 8])
})

test('terrain generation is seeded, on-canvas and topped by one landmass', () => {
  const a = genTerrain(42, 2000, 1200)
  assert.deepEqual(a, genTerrain(42, 2000, 1200)) // same seed, same world
  assert.notDeepEqual(a, genTerrain(43, 2000, 1200))
  assert.equal(a[0].kind, 'land')
  assert.ok(a.length > 6 && a.length < 24, `unexpected feature count ${a.length}`)
  for (const s of a) {
    assert.ok(s.points.length > 2)
    for (const [x, y] of s.points) {
      assert.ok(Number.isFinite(x) && x >= 0 && x <= 2000, `x out of bounds: ${x}`)
      assert.ok(Number.isFinite(y) && y >= 0 && y <= 1200, `y out of bounds: ${y}`)
    }
  }
  // features land on the continent, not in the open sea
  const land = a[0].points
  const feats = a.slice(1)
  const on = feats.filter((f) => pointInPoly(f.points[0], land) || pointInPoly(f.points[2], land))
  assert.ok(on.length > feats.length / 2, `only ${on.length}/${feats.length} features touched land`)
})

test('the seeded rng stays in range', () => {
  const r = rng(7)
  for (let i = 0; i < 200; i++) {
    const v = r()
    assert.ok(v >= 0 && v < 1)
  }
})

test('faction hierarchy walks to the root and survives a cycle', () => {
  const ents = [
    { id: 'union', name: 'Union' },
    { id: 'state', name: 'State', parentId: 'union' },
    { id: 'city', name: 'City', parentId: 'state' },
    { id: 'a', name: 'A', parentId: 'b' },
    { id: 'b', name: 'B', parentId: 'a' },
  ]
  assert.deepEqual(
    chainOf(ents, 'city').map((e) => e.name),
    ['Union', 'State', 'City']
  )
  assert.deepEqual(chainOf(ents, 'nope'), [])
  assert.equal(chainOf(ents, 'a').length, 2) // does not hang
})
