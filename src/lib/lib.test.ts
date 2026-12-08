import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chainOf, factionAt, labelSpot, pointInPoly, stateAt, withKey } from './geo.ts'
import { genTerrain } from './terrain.ts'
import { backlinks, linkify, linksIn, nearYear, rankDocs } from './wiki.ts'
import { alternating, normalizeWorld, withoutEnt } from './world.ts'
import type { Doc, Ent } from './types.ts'

const sq = (x: number, y: number, s: number) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]]
const doc = (id: string, title: string, body = '', year = 0, stub = false): Doc => ({ id, title, body, year, stub })

test('pointInPoly', () => {
  assert.equal(pointInPoly([5, 5], sq(0, 0, 10)), true)
  assert.equal(pointInPoly([15, 5], sq(0, 0, 10)), false)
})

test('stateAt: static without keys, interpolated between keys, clamped outside', () => {
  assert.deepEqual(stateAt({ x: 1, y: 2 }, 50), { points: undefined, x: 1, y: 2 })
  const e = { keys: [{ year: 0, x: 0, y: 0 }, { year: 100, x: 100, y: 50 }] }
  assert.deepEqual(stateAt(e, 50), { points: undefined, x: 50, y: 25 })
  assert.equal(stateAt(e, -10).x, 0)
  assert.equal(stateAt(e, 999).x, 100)
})

test('stateAt morphs territory between eras', () => {
  const e = { keys: [{ year: 0, points: sq(0, 0, 10) }, { year: 10, points: sq(0, 0, 30) }] }
  const mid = stateAt(e, 5).points!
  const maxX = Math.max(...mid.map((p) => p[0]))
  assert.ok(maxX > 15 && maxX < 25, `mid-morph width ${maxX}`)
})

test('withKey replaces same-year key and sorts', () => {
  const k = withKey([{ year: 5, x: 1, y: 1 }, { year: 1, x: 0, y: 0 }], { year: 5, x: 9, y: 9 })
  assert.deepEqual(k.map((x) => [x.year, x.x]), [[1, 0], [5, 9]])
})

test('factionAt picks the innermost territory alive that year', () => {
  const ents: Ent[] = [
    { id: 'empire', type: 'faction', start: 0, end: 100, points: sq(0, 0, 100) },
    { id: 'duchy', type: 'faction', start: 0, end: 50, points: sq(10, 10, 20) },
  ]
  assert.equal(factionAt(ents, 15, 15, 10)?.id, 'duchy')
  assert.equal(factionAt(ents, 15, 15, 60)?.id, 'empire')
  assert.equal(factionAt(ents, 500, 500, 10), undefined)
})

test('labelSpot stays inside the territory and away from a pin at its centre', () => {
  const poly = sq(0, 0, 200)
  const p = labelSpot(poly, [[100, 100]])
  assert.ok(pointInPoly(p, poly))
  assert.ok(Math.hypot(p[0] - 100, p[1] - 100) > 30, `label at ${p} sits on the pin`)
  assert.deepEqual(labelSpot(poly, []).map(Math.round), [100, 100])
})

test('chainOf survives a parent cycle', () => {
  const n = [{ id: 'a', parentId: 'b' }, { id: 'b', parentId: 'a' }]
  assert.deepEqual(chainOf(n, 'a').map((x) => x.id), ['b', 'a'])
})

test('linksIn parses plain and labelled links, de-duplicated', () => {
  assert.deepEqual(linksIn('See [[Aster]] and [[aster|the city]] and [[Vell Pass]].'), ['Aster', 'Vell Pass'])
})

test('backlinks is case-insensitive', () => {
  const docs = [doc('1', 'Aster'), doc('2', 'Road', 'to [[aster]]'), doc('3', 'Sea', 'nothing')]
  assert.deepEqual(backlinks(docs, 'Aster').map((d) => d.id), ['2'])
})

test('linkify marks missing targets and escapes markup in titles', () => {
  const html = linkify('[[Aster]] [[Nowhere]] [[<b>x</b>]]', [doc('1', 'Aster')])
  assert.match(html, /data-link="Aster">Aster<\/a>/)
  assert.match(html, /data-link="Nowhere" class="missing"/)
  assert.doesNotMatch(html, /<b>/)
})

test('rankDocs: title hits first, stubs last', () => {
  const docs = [doc('1', 'Stub', 'aster', 0, true), doc('2', 'Notes', 'aster here'), doc('3', 'Aster')]
  assert.deepEqual(rankDocs(docs, 'aster').map((d) => d.id), ['3', '2', '1'])
})

test('nearYear: live entity pages and nearby dates, closest first', () => {
  const docs = [doc('a', 'A', '', 100), doc('b', 'B', '', 500), doc('c', 'C', '', 108), doc('s', 'S', '', 100, true)]
  const ents: Ent[] = [{ id: 'e', type: 'place', start: 0, end: 1000, docId: 'b' }]
  assert.deepEqual(nearYear(docs, ents, 100, 25).map((d) => d.id), ['a', 'c', 'b'])
})

test('genTerrain is deterministic and draws land', () => {
  const a = genTerrain(7, 1600, 1000)
  assert.ok(a.some((s) => s.kind === 'land'))
  assert.deepEqual(a, genTerrain(7, 1600, 1000))
})

test('normalizeWorld makes a hand-edited file renderable and drops what cannot be drawn', () => {
  const w = normalizeWorld(
    {
      name: 'X', from: 100, to: 50,
      docs: [{ id: 'd', title: 'A' }, { title: 'no id' }],
      ents: [
        { id: 'a', type: 'place', x: 1, y: 2 },
        { id: 'b', type: 'dragon' },
        { id: 'c', type: 'faction', start: 10, end: 5, points: [[0, 0], [1], ['x', 2], [3, 3]], keys: [{ year: 1, points: [[0, 0]] }, { year: 2, x: 1, y: 1 }] },
      ],
    },
    'file-id'
  )
  assert.equal(w.id, 'file-id')
  assert.equal(w.to, 101)
  assert.deepEqual(w.docs, [{ id: 'd', title: 'A', body: '', year: 100 }])
  assert.deepEqual(w.ents.map((e) => e.id), ['a', 'c'])
  assert.deepEqual(w.ents[0], { id: 'a', type: 'place', x: 1, y: 2, start: 100, end: 101 })
  assert.deepEqual(w.ents[1].points, [[0, 0], [3, 3]])
  assert.equal(w.ents[1].end, 10)
  assert.deepEqual(w.ents[1].keys, [{ year: 2, x: 1, y: 1 }])
  assert.throws(() => normalizeWorld([], 'x'))
})

test('withoutEnt removes routes to it and clears allegiances and parents', () => {
  const w = normalizeWorld(
    {
      ents: [
        { id: 'f', type: 'faction' }, { id: 'g', type: 'faction', parentId: 'f' },
        { id: 'p', type: 'place', factionId: 'f' }, { id: 'q', type: 'place' },
        { id: 'r', type: 'route', from: 'p', to: 'q' },
      ],
    },
    'x'
  )
  const out = withoutEnt(withoutEnt(w, 'f'), 'p')
  assert.deepEqual(out.ents.map((e) => [e.id, e.parentId, e.factionId]), [['g', undefined, undefined], ['q', undefined, undefined]])
})

test('alternating merges same-speaker turns and opens with the user', () => {
  const turns: { role: 'user' | 'model'; text: string }[] = [
    { role: 'model', text: 'm0' }, { role: 'user', text: 'a' }, { role: 'user', text: 'b' }, { role: 'model', text: 'm1' },
  ]
  assert.deepEqual(alternating(turns), [{ role: 'user', text: 'a\n\nb' }, { role: 'model', text: 'm1' }])
})
