/** One JSON file per world. Copy the directory and you've backed up everything. */
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeWorld } from '../src/lib/world.ts'
import type { World, WorldSummary } from '../src/lib/types.ts'

export const dataDir = () => process.env.NEBULON_DATA ?? fileURLToPath(new URL('../data/worlds', import.meta.url))

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/
export const validId = (id: string) => ID.test(id)
const fail = (message: string, status: number) => Object.assign(new Error(message), { status })

const file = (id: string) => {
  // Ids become filenames; the pattern is what stops "../" from escaping the data dir.
  if (!validId(id)) throw fail(`invalid world id: ${id}`, 400)
  return join(dataDir(), `${id}.json`)
}

/** The filename is the id, whatever the file says — a copied file is its own world. */
export async function readWorld(id: string): Promise<World | null> {
  let text: string
  try {
    text = await readFile(file(id), 'utf8')
  } catch (e: any) {
    if (e.code === 'ENOENT') return null
    throw e
  }
  try {
    return normalizeWorld(JSON.parse(text), id)
  } catch {
    throw fail(`${id}.json is not a readable world file`, 500)
  }
}

/**
 * Atomic: a crash or a racing save leaves the old file or the new one, never
 * half of one. With `base`, refuses (409) when the file on disk has moved on
 * since that version — another tab saved — instead of silently overwriting it.
 * ponytail: check-then-rename isn't locked; two saves landing in the same tick can both pass.
 */
export async function writeWorld(w: World, base?: number): Promise<void> {
  if (!w || typeof w !== 'object' || !Array.isArray(w.ents) || !Array.isArray(w.docs) || typeof w.name !== 'string')
    throw fail('not a world', 400)
  const target = file(w.id)
  if (base !== undefined) {
    const current = await readWorld(w.id).catch(() => null)
    if (current && current.updatedAt !== base) throw fail('changed elsewhere', 409)
  }
  await mkdir(dataDir(), { recursive: true })
  const tmp = `${target}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  await writeFile(tmp, JSON.stringify(w, null, 1))
  await rename(tmp, target)
}

export const deleteWorld = (id: string) => rm(file(id), { force: true })

/** Summaries for the library. A file that can't be read is reported, not fatal. */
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
    const id = n.slice(0, -5)
    try {
      if (!validId(id)) throw new Error('bad name')
      const w = normalizeWorld(JSON.parse(await readFile(join(dataDir(), n), 'utf8')), id)
      worlds.push({
        id, name: w.name, blurb: w.blurb, from: w.from, to: w.to, updatedAt: w.updatedAt,
        docs: w.docs.filter((d) => !d.stub).length, ents: w.ents.filter((e) => e.type !== 'terrain').length,
      })
    } catch {
      broken.push(n)
    }
  }
  worlds.sort((a, b) => b.updatedAt - a.updatedAt)
  return { worlds, broken }
}
