import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { World } from '../src/lib/types.ts'

process.env.NEBULON_DATA = await mkdtemp(join(tmpdir(), 'nebulon-'))
const { listWorlds, readWorld, writeWorld } = await import('./files.ts')
const { filterProposals } = await import('./ai.ts')

const world = (id: string): World => ({
  id, name: 'Test', blurb: '', from: 0, to: 100, year: 0, w: 100, h: 100, updatedAt: 1,
  ents: [{ id: 'e1', type: 'place', start: 0, end: 100, x: 1, y: 1 }],
  docs: [{ id: 'd1', title: 'Aster', body: 'x', year: 0 }],
})

test('write then read round-trips, leaving no temp files', async () => {
  await writeWorld(world('alpha'))
  assert.equal((await readWorld('alpha'))?.name, 'Test')
  assert.deepEqual(await readdir(process.env.NEBULON_DATA!), ['alpha.json'])
})

test('ids that could escape the data dir are rejected', async () => {
  await assert.rejects(readWorld('../etc/passwd'), /invalid world id/)
  await assert.rejects(writeWorld({ ...world('x'), id: '../x' }), /invalid world id/)
})

test('a corrupt file is reported, the rest still list', async () => {
  await writeFile(join(process.env.NEBULON_DATA!, 'broken.json'), '{nope')
  const { worlds, broken } = await listWorlds()
  assert.deepEqual(worlds.map((w) => w.id), ['alpha'])
  assert.deepEqual(broken, ['broken.json'])
})

test('a save based on an old version is refused with 409; without a base it goes through', async () => {
  const w = world('beta')
  await writeWorld(w)
  await writeWorld({ ...w, name: 'tab A', updatedAt: 2 }, 1)
  await assert.rejects(writeWorld({ ...w, name: 'stale tab B', updatedAt: 3 }, 1), (e: any) => e.status === 409)
  assert.equal((await readWorld('beta'))?.name, 'tab A')
  await writeWorld({ ...w, name: 'forced', updatedAt: 4 })
  assert.equal((await readWorld('beta'))?.name, 'forced')
})

test('valid JSON in the wrong shape still opens; the filename decides the id', async () => {
  await writeFile(join(process.env.NEBULON_DATA!, 'copy.json'), JSON.stringify({ id: 'alpha', name: 'Copy', docs: [{ id: 'd' }], ents: 'nope' }))
  const w = await readWorld('copy')
  assert.equal(w?.id, 'copy')
  assert.deepEqual(w?.docs[0], { id: 'd', title: '제목 없음', body: '', year: 0 })
  assert.deepEqual(w?.ents, [])
  const { worlds } = await listWorlds()
  assert.ok(worlds.some((x) => x.id === 'copy' && x.name === 'Copy'))
})

test('filterProposals drops unknown targets, bodyless pages and repeats', () => {
  const w = world('alpha')
  const out = filterProposals(
    [
      { op: 'updateDoc', reason: '', docId: 'd1', body: 'new' },
      { op: 'updateDoc', reason: '', docId: 'd1', body: 'new' },
      { op: 'updateDoc', reason: '', docId: 'ghost', body: 'new' },
      { op: 'createDoc', reason: '', title: 'Empty', body: ' ' },
      { op: 'deleteEnt', reason: '', entId: 'nope', body: '' },
      { op: 'createPlace', reason: '', name: 'Nowhere', body: '' },
      { op: 'deleteEnt', reason: '', entId: 'e1', body: '' },
    ],
    w
  )
  assert.deepEqual(out.map((p) => [p.op, p.docId ?? p.entId]), [['updateDoc', 'd1'], ['deleteEnt', 'e1']])
})
