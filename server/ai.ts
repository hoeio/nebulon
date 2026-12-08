/**
 * The co-creator. Reads the world, answers, and PROPOSES changes. It has no
 * write path: proposals go back to the browser, where only an explicit Accept
 * applies them through the same commit() as the user's own edits.
 */
import { alive, stateAt } from '../src/lib/geo.ts'
import { alternating } from '../src/lib/world.ts'
import type { ChatMsg, Proposal, World } from '../src/lib/types.ts'

const MODEL = () => process.env.GEMINI_MODEL ?? 'gemini-2.5-flash'
const MAX_CONTEXT_CHARS = 40_000
const OPS = ['createDoc', 'updateDoc', 'deleteDoc', 'createPlace', 'createPerson', 'createEvent', 'createFaction', 'updateEnt', 'deleteEnt']

const system = (w: World) => `You are the co-creator inside Nebulon, a worldbuilding tool. You help one author
build a fictional world: its wiki, its map and its timeline.

HARD RULE: you never change anything yourself. When the author asks for a change,
answer in prose AND emit "proposals": operations the author will Accept or Reject.
Never claim a change is done.

- "currentYear" is where the author's timeline is right now. Use it when something
  needs a year and none was given.
- Stay consistent with established facts. If you must contradict one, say so.
- Every document has a "year". Infer a sensible one.
- Few substantial proposals beat many small ones. At most 6. Never repeat one.
- A pin on the map already has a page (its "docId" in the map context). Fill that page
  with updateDoc instead of creating a second page for the same thing.
- Map: places (createPlace), people (createPerson), moments (createEvent: "year" is when
  it happens), territories (createFaction: "points" polygon, 5-12 vertices, roughly convex,
  inside 0-${w.w} x / 0-${w.h} y; "year" and "end" bound its lifespan). Coordinates must
  sit on land near related places — read existing positions in the map context.
- To edit or remove an existing map entity use updateEnt / deleteEnt with an "entId"
  from the map context. To edit or remove a page use updateDoc / deleteDoc with a "docId"
  from the wiki context. Never invent ids.
- Write in the language the author writes in.

DOCUMENTS: a createDoc/updateDoc "body" is the COMPLETE page after the change, in
Markdown, never a fragment and never empty. Structure it like a wiki entry:
a one-line "> " hook, then "## " sections that fit the subject, lists for
enumerable facts. Link other pages with [[Exact Title]] — that is how the wiki
links pages; use it for every mention of an existing page and for things that
deserve a page of their own.

Every reply carries "followups": 2-3 short, concrete next requests grounded in
this world (an unnamed neighbour, a character mentioned but not written up).`

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    reply: { type: 'STRING' },
    followups: { type: 'ARRAY', items: { type: 'STRING' } },
    proposals: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          op: { type: 'STRING', enum: OPS },
          reason: { type: 'STRING', description: 'One line: why.' },
          docId: { type: 'STRING' },
          entId: { type: 'STRING' },
          title: { type: 'STRING' },
          // Required, because Gemini's structured output silently drops optional
          // fields — it once returned updateDoc with no body. "" for non-doc ops.
          body: { type: 'STRING', description: 'Complete Markdown page for createDoc/updateDoc, else "".' },
          year: { type: 'INTEGER' },
          end: { type: 'INTEGER' },
          name: { type: 'STRING' },
          x: { type: 'INTEGER' },
          y: { type: 'INTEGER' },
          color: { type: 'STRING' },
          points: { type: 'ARRAY', items: { type: 'ARRAY', items: { type: 'INTEGER' } } },
        },
        required: ['op', 'reason', 'body'],
      },
    },
  },
  required: ['reply', 'proposals', 'followups'],
}

/** World as JSON the model can read. Most relevant pages first, so truncation drops the least relevant. */
export function buildContext(w: World, year: number, latest: string): string {
  const words = latest.toLowerCase().split(/[\s,.!?;:()"']+/).filter((x) => x.length > 1)
  const score = (d: World['docs'][number]) => {
    const t = d.title.toLowerCase()
    const b = d.body.toLowerCase()
    let s = 0
    for (const x of words) s += (t.includes(x) ? 5 : 0) + (b.includes(x) ? 1 : 0)
    return s - Math.min(50, Math.abs(d.year - year)) * 0.1 - (d.stub ? 100 : 0)
  }
  const ctx = {
    world: { name: w.name, blurb: w.blurb, timeRange: [w.from, w.to], currentYear: year, mapSize: [w.w, w.h] },
    map: w.ents
      .filter((e) => e.type !== 'terrain')
      .map((e) => {
        const s = stateAt(e, year)
        return {
          id: e.id, type: e.type, kind: e.kind, name: e.name, docId: e.docId, factionId: e.factionId,
          parentId: e.parentId, lifespan: [e.start, e.end], aliveNow: alive(e, year),
          at: s.x != null ? [Math.round(s.x), Math.round(s.y!)] : undefined,
          from: e.from, to: e.to,
        }
      }),
    wiki: w.docs
      .map((d) => ({ d, s: score(d) }))
      .sort((a, b) => b.s - a.s)
      .map(({ d }) => ({ id: d.id, title: d.title, year: d.year, stub: !!d.stub, body: d.body.slice(0, 2500) })),
  }
  let json = JSON.stringify(ctx)
  if (json.length > MAX_CONTEXT_CHARS) {
    ctx.wiki = ctx.wiki.map((d) => ({ ...d, body: d.body.slice(0, 300) })) // titles + years keep the timeline coherent
    json = JSON.stringify(ctx)
  }
  return json.slice(0, MAX_CONTEXT_CHARS)
}

/** Drop what can't apply: unknown targets, bodyless pages, bad polygons, repeats. */
export function filterProposals(list: Proposal[], w: World): Proposal[] {
  const docIds = new Set(w.docs.map((d) => d.id))
  const entIds = new Set(w.ents.map((e) => e.id))
  const seen = new Set<string>()
  return (list ?? [])
    .filter((p) => {
      if (!OPS.includes(p.op)) return false
      if ((p.op === 'createDoc' || p.op === 'updateDoc') && !p.body?.trim()) return false
      if ((p.op === 'updateDoc' || p.op === 'deleteDoc') && !docIds.has(p.docId!)) return false
      if ((p.op === 'updateEnt' || p.op === 'deleteEnt') && !entIds.has(p.entId!)) return false
      if (p.points !== undefined && !(Array.isArray(p.points) && p.points.every((q) => Array.isArray(q) && q.length >= 2 && Number.isFinite(q[0]) && Number.isFinite(q[1]))))
        return false
      if (p.op === 'createFaction' && !(p.points && p.points.length >= 4)) return false
      if (['createPlace', 'createPerson', 'createEvent'].includes(p.op) && (p.x == null || p.y == null)) return false
      const k = JSON.stringify([p.op, p.docId, p.entId, p.title, p.body, p.name, p.x, p.y, p.points])
      return seen.has(k) ? false : (seen.add(k), true)
    })
    .slice(0, 6)
}

export class AiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export async function askGemini(w: World, year: number, history: ChatMsg[]) {
  const key = process.env.GEMINI_API_KEY
  if (!key) throw new AiError('no-key', 503)
  const turns = alternating(history.slice(-12))
  if (turns.at(-1)?.role !== 'user') throw new AiError('nothing to answer', 400)
  const latest = turns.at(-1)!.text
  const contents = [
    { role: 'user', parts: [{ text: `WORLD CONTEXT (JSON):\n${buildContext(w, year, latest)}` }] },
    { role: 'model', parts: [{ text: '{"reply":"Ready.","proposals":[],"followups":[]}' }] },
    ...turns.map((m) => ({ role: m.role, parts: [{ text: m.text }] })),
  ]
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL()}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system(w) }] },
      contents,
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: SCHEMA,
        temperature: 0.8,
        thinkingConfig: { thinkingBudget: 0 },
      },
    }),
    signal: AbortSignal.timeout(90_000),
  })
  if (!r.ok) {
    const detail = (await r.text()).slice(0, 300)
    throw new AiError(`Gemini ${r.status}: ${detail}`, 502)
  }
  const data: any = await r.json()
  const text = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? '').join('') ?? ''
  let out: any
  try {
    out = JSON.parse(text)
  } catch {
    throw new AiError('Gemini returned something that was not JSON', 502)
  }
  return {
    reply: String(out.reply ?? ''),
    proposals: filterProposals(out.proposals, w),
    followups: (out.followups ?? []).slice(0, 3).map(String),
  }
}
