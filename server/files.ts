/** One JSON file per world. Copy the directory and you've backed up everything. */
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { World, WorldSummary } from '../src/lib/types.ts'

export const dataDir = () => process.env.NEBULON_DATA ?? fileURLToPath(new URL('../data/worlds', import.meta.url))

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/
export const validId = (id: string) => ID.test(id)

const file = (id: string) => {
  // Ids become filenames; the pattern is what stops "../" from escaping the data dir.
  if (!validId(id)) throw Object.assign(new Error(`invalid world id: ${id}`), { status: 400 })
  return join(dataDir(), `${id}.json`)
}

export async function readWorld(id: string): Promise<World | null> {
  try {
    return JSON.parse(await readFile(file(id), 'utf8'))
  } catch (e: any) {
    if (e.code === 'ENOENT') return null
    if (e instanceof SyntaxError) throw Object.assign(new Error(`${id}.json is not valid JSON`), { status: 500 })
    throw e
  }
}

/** Atomic: a crash or a racing save leaves the old file or the new one, never half of one. */
export async function writeWorld(w: World): Promise<void> {
  if (!w || typeof w !== 'object' || !Array.isArray(w.ents) || !Array.isArray(w.docs) || typeof w.name !== 'string')
    throw Object.assign(new Error('not a world'), { status: 400 })
  const target = file(w.id)
  await mkdir(dataDir(), { recursive: true })
  const tmp = `${target}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  await writeFile(tmp, JSON.stringify(w, null, 1))
  await rename(tmp, target)
}

export const deleteWorld = (id: string) => rm(file(id), { force: true })

/** Summaries for the library. A corrupt file is reported, not fatal. */
export async function listWorlds(): Promise<{ worlds: WorldSummary[]; broken: string[] }> {
  let names: string[] = []
  try {
    names = (await readdir(dataDir())).filter((n) => n.endsWith('.json'))
  } catch (e: any) {
    if (e.code !== 'ENOENT') throw e
  }
  const worlds: WorldSummary[] = []
  const broken: string[] = []
  for (const n of names) {
    try {
      const w: World = JSON.parse(await readFile(join(dataDir(), n), 'utf8'))
      worlds.push({
        id: w.id, name: w.name, blurb: w.blurb, from: w.from, to: w.to, updatedAt: w.updatedAt,
        docs: w.docs.filter((d) => !d.stub).length, ents: w.ents.filter((e) => e.type !== 'terrain').length,
      })
    } catch {
      broken.push(n)
    }
  }
  worlds.sort((a, b) => b.updatedAt - a.updatedAt)
  return { worlds, broken }
}
