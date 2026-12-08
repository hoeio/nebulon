/** Wiki logic: search, [[links]], backlinks, and "what matters this year". */
import { alive } from './geo.ts'
import type { Doc, Ent } from './types.ts'

const norm = (s: string) => s.trim().toLowerCase()

/** Full-text search. Stubs (auto-created, never written) always rank last. */
export function rankDocs(docs: Doc[], q: string): Doc[] {
  const s = norm(q)
  return docs
    .filter((d) => !s || norm(d.title).includes(s) || norm(d.body).includes(s))
    .map((d) => {
      const t = norm(d.title)
      let score = 0
      if (s) {
        if (t === s) score += 100
        if (t.startsWith(s)) score += 60
        if (t.includes(s)) score += 40
        if (norm(d.body).includes(s)) score += 10
      }
      if (d.stub) score -= 1000
      return { d, score }
    })
    .sort((a, b) => b.score - a.score || a.d.year - b.d.year || a.d.title.localeCompare(b.d.title))
    .map((x) => x.d)
}

const LINK = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g

/** Titles a body links to, in order, de-duplicated. */
export function linksIn(body: string): string[] {
  const out: string[] = []
  for (const m of body.matchAll(LINK)) {
    const t = m[1].trim()
    if (!out.some((o) => norm(o) === norm(t))) out.push(t)
  }
  return out
}

export const findByTitle = (docs: Doc[], title: string) => docs.find((d) => norm(d.title) === norm(title))

/** Documents whose body links to `title`. */
export const backlinks = (docs: Doc[], title: string) =>
  docs.filter((d) => linksIn(d.body).some((t) => norm(t) === norm(title)))

/**
 * Turn [[Title|label]] into anchors before markdown parsing. Missing targets
 * get class "missing" so the UI can offer to create them.
 */
export function linkify(body: string, docs: Doc[]): string {
  return body.replace(LINK, (_, title: string, label?: string) => {
    const t = title.trim()
    const text = (label ?? t).replace(/[<>]/g, '')
    const safe = t.replace(/"/g, '&quot;').replace(/[<>]/g, '')
    return `<a href="#" data-link="${safe}"${findByTitle(docs, t) ? '' : ' class="missing"'}>${text}</a>`
  })
}

/**
 * Documents that matter in a year: pages of entities alive then, and pages
 * dated close to it. Closest first. `window` is in years.
 */
export function nearYear(docs: Doc[], ents: Ent[], year: number, window: number): Doc[] {
  const live = new Set(ents.filter((e) => e.docId && alive(e, year)).map((e) => e.docId))
  return docs
    .filter((d) => !d.stub)
    .map((d) => ({ d, gap: Math.abs(d.year - year), live: live.has(d.id) }))
    .filter((x) => x.live || x.gap <= window)
    .sort((a, b) => a.gap - b.gap || a.d.title.localeCompare(b.d.title))
    .map((x) => x.d)
}

/** Plain-text excerpt for list rows: strips markdown and links. */
export const excerpt = (body: string, n = 120) =>
  body
    .replace(LINK, (_, t: string, l?: string) => l ?? t)
    .replace(/[#>*_`~-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n)
