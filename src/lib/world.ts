/** World-level operations shared by the server and the client. */
import type { Doc, Ent, EntType, World } from './types.ts'

const TYPES: EntType[] = ['terrain', 'place', 'faction', 'route', 'person', 'event']
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d)
const pts = (v: unknown) =>
  Array.isArray(v) ? v.filter((p) => Array.isArray(p) && p.length >= 2 && p.every((n) => Number.isFinite(n))).map((p) => [p[0], p[1]]) : undefined

/**
 * Make a hand-edited or imported file safe to render: fill defaults, drop what
 * can't be drawn. Throws only when it isn't a world at all.
 */
export function normalizeWorld(raw: any, id: string): World {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('not a world')
  const from = num(raw.from, 0)
  const to = Math.max(from + 1, num(raw.to, from + 1000))
  const docs: Doc[] = (Array.isArray(raw.docs) ? raw.docs : [])
    .filter((d: any) => d && typeof d.id === 'string')
    .map((d: any) => ({ id: d.id, title: str(d.title, '제목 없음'), body: str(d.body), year: num(d.year, from), ...(d.stub ? { stub: true } : {}) }))
  const ents: Ent[] = (Array.isArray(raw.ents) ? raw.ents : [])
    .filter((e: any) => e && typeof e.id === 'string' && TYPES.includes(e.type))
    .map((e: any) => {
      const start = num(e.start, from)
      const out: Ent = { ...e, start, end: Math.max(start, num(e.end, to)) }
      if (e.points !== undefined) out.points = pts(e.points)
      if (Array.isArray(e.keys))
        out.keys = e.keys
          .filter((k: any) => k && Number.isFinite(k.year))
          .map((k: any) => ({ year: k.year, ...(k.points ? { points: pts(k.points) } : {}), ...(Number.isFinite(k.x) && Number.isFinite(k.y) ? { x: k.x, y: k.y } : {}) }))
          .filter((k: any) => (k.points?.length ?? 0) > 2 || k.x != null)
      else delete out.keys
      return out
    })
  return {
    id,
    name: str(raw.name, '이름 없는 세계'),
    blurb: str(raw.blurb),
    from,
    to,
    year: Math.min(to, Math.max(from, num(raw.year, from))),
    w: num(raw.w, 1600),
    h: num(raw.h, 1000),
    ents,
    docs,
    updatedAt: num(raw.updatedAt, 0),
  }
}

/** Remove an entity and everything that pointed at it (routes, allegiances, parents). */
export function withoutEnt(w: World, id: string): World {
  return {
    ...w,
    ents: w.ents
      .filter((x) => x.id !== id && x.from !== id && x.to !== id)
      .map((x) => ({
        ...x,
        factionId: x.factionId === id ? undefined : x.factionId,
        parentId: x.parentId === id ? undefined : x.parentId,
      })),
  }
}

/** Gemini wants turns that alternate and open with the user. */
export function alternating<T extends { role: 'user' | 'model'; text: string }>(turns: T[]): T[] {
  const out: T[] = []
  for (const t of turns) {
    const last = out.at(-1)
    if (last && last.role === t.role) out[out.length - 1] = { ...last, text: `${last.text}\n\n${t.text}` }
    else out.push(t)
  }
  while (out[0]?.role === 'model') out.shift()
  return out
}
