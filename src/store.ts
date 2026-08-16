import { useSyncExternalStore } from 'react'
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit as fLimit,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore'
import { auth, db } from './firebase'
import {
  alive,
  chainOf,
  cycleSlots,
  genTerrain,
  pointInPoly,
  rankDocs,
  stateAt,
  type Key,
} from './pure'

export { alive, pointInPoly, stateAt }
export type { Key }

export const HISTORY = 50
export const MAP_W = 2000
export const MAP_H = 1200

export type Doc = {
  id: string
  title: string
  body: string
  year: number
  x?: number
  y?: number
  empty?: boolean // auto-created from a map marker and never edited
  guide?: boolean // visitor guide: shown to visitors, hidden from the AI
}

export type EntType = 'terrain' | 'marker' | 'faction' | 'route' | 'character' | 'event'

/** Things that carry a position and a linked wiki document (spec 4.3C). */
export const PIN_TYPES = ['marker', 'character', 'event'] as const
export type PinType = (typeof PIN_TYPES)[number]

export type Ent = {
  id: string
  type: EntType
  start: number
  end: number
  kind?: string // terrain: land | mountain | river | lake | forest | stamp ; marker: a kind id
  name?: string
  points?: number[][] // terrain, faction, custom routes
  x?: number
  y?: number
  docId?: string
  factionId?: string // marker / character allegiance
  parentId?: string // faction hierarchy
  color?: string
  from?: string // route endpoints (marker ids)
  to?: string
  keys?: Key[] // recorded eras: territory and positions evolve between them
}

/** A user-registered marker type. 'city' is the only one every world starts with. */
export type MarkerKind = { id: string; label: string; glyph: string; color: string }
export const DEFAULT_KINDS: MarkerKind[] = [
  { id: 'city', label: 'City', glyph: '', color: '#e8e2d5' },
]
export const kindsOf = (w: World) => (w.kinds?.length ? w.kinds : DEFAULT_KINDS)
export const kindOf = (w: World, id?: string) =>
  kindsOf(w).find((k) => k.id === id) ?? kindsOf(w)[0]

export type World = {
  id: string
  name: string
  blurb: string
  ownerUid: string
  pub: boolean
  tMin: number
  tMax: number
  ents: Ent[]
  kinds?: MarkerKind[]
  views?: number
  updatedAt?: number
}

export type Page =
  | { kind: 'wiki' }
  | { kind: 'map' }
  | { kind: 'chat' }
  | { kind: 'doc'; docId: string }

export type ChatMsg = { role: 'user' | 'assistant'; text: string; proposals?: Proposal[] }
export type Proposal = {
  op: 'createDoc' | 'updateDoc' | 'deleteDoc' | 'createMarker' | 'createCharacter' | 'createEvent'
  reason: string
  docId?: string
  title?: string
  body?: string
  year?: number
  name?: string
  x?: number
  y?: number
  state?: 'open' | 'accepted' | 'rejected'
}

type Snap = { label: string; world: World; docs: Doc[] }

/** Nebulon's own prompt, in place of a browser dialog. */
export type Field = {
  key: string
  label: string
  value?: string
  type?: 'text' | 'color' | 'number' | 'check' | 'select'
  options?: { value: string; label: string }[]
}
export type Dialog = {
  title: string
  message?: string
  fields?: Field[]
  ok?: string
  danger?: boolean
}
export type Toast = { id: string; text: string; bad?: boolean }

type State = {
  authReady: boolean
  uid: string | null
  email: string | null
  world: World | null
  docs: Doc[]
  past: Snap[]
  future: Snap[]
  saving: boolean
  err: string | null
  pages: Page[]
  slots: [number, number]
  locks: [boolean, boolean]
  solo: 0 | 1 | null
  popup: Page | null
  year: number
  chat: ChatMsg[]
  thinking: boolean
  dialog: Dialog | null
  toasts: Toast[]
}

let state: State = {
  authReady: false,
  uid: null,
  email: null,
  world: null,
  docs: [],
  past: [],
  future: [],
  saving: false,
  err: null,
  pages: [{ kind: 'wiki' }, { kind: 'map' }, { kind: 'chat' }],
  slots: [0, 1],
  locks: [false, false],
  solo: null,
  popup: null,
  year: 0,
  chat: [],
  thinking: false,
  dialog: null,
  toasts: [],
}

const subs = new Set<() => void>()
function set(patch: Partial<State>) {
  state = { ...state, ...patch }
  subs.forEach((f) => f())
}
const subscribe = (f: () => void) => {
  subs.add(f)
  return () => subs.delete(f)
}
// ponytail: whole-state subscription, so every change re-renders the workspace.
// Add selectors when a profile actually shows this hurting.
export const useStore = () => useSyncExternalStore(subscribe, () => state)
export const get = () => state

export const uid = () => crypto.randomUUID().slice(0, 12)
const clean = <T extends object>(o: T): T =>
  JSON.parse(JSON.stringify(o, (_k, v) => (v === undefined ? null : v)))

/**
 * Firestore has no array-of-arrays type, so polygons cannot be stored as
 * `number[][]` — a write carrying one is rejected outright and nothing in the
 * batch lands. Geometry therefore travels as an SVG-style "x,y x,y" string and
 * is decoded on the way back in. It is also fewer bytes per vertex than a list
 * of maps would be, which matters against the 1 MiB ceiling on the world doc.
 */
const encPts = (p?: number[][] | null) =>
  p && p.length ? p.map((q) => q.join(',')).join(' ') : null
const decPts = (v: unknown): number[][] | undefined => {
  if (typeof v === 'string')
    return v ? v.split(' ').map((q) => q.split(',').map(Number)) : undefined
  return Array.isArray(v) ? (v as number[][]) : undefined // tolerate any legacy shape
}
const entToWire = (e: Ent) => ({
  ...e,
  points: encPts(e.points),
  keys: e.keys?.map((k) => ({ ...k, points: encPts(k.points) })) ?? null,
})
const entFromWire = (e: any): Ent => ({
  ...e,
  points: decPts(e.points),
  keys: Array.isArray(e.keys)
    ? e.keys.map((k: any) => ({ ...k, points: decPts(k.points) }))
    : undefined,
})

/* ------------------------------------------------------------- native ui */

/**
 * Nebulon draws its own prompts. These keep the imperative shape of the browser
 * dialogs they replaced — await a value, get null on cancel — so call sites read
 * the same, but they render inside the app and can carry colour and select
 * fields a `prompt()` never could.
 */
let answer: ((v: Record<string, string> | null) => void) | null = null

export function ask(dialog: Dialog): Promise<Record<string, string> | null> {
  answer?.(null) // a second dialog cancels the first rather than orphaning its promise
  set({ dialog })
  return new Promise((res) => (answer = res))
}

export function closeDialog(v: Record<string, string> | null) {
  const res = answer
  answer = null
  set({ dialog: null })
  res?.(v)
}

/** Yes/no with no fields. Resolves true only on an explicit confirm. */
export const confirmAsk = async (title: string, message?: string, ok = 'Confirm', danger = true) =>
  (await ask({ title, message, ok, danger })) != null

export function notify(text: string, bad = false) {
  const id = uid()
  set({ toasts: [...state.toasts, { id, text, bad }] })
  setTimeout(() => set({ toasts: state.toasts.filter((t) => t.id !== id) }), 4500)
}

export const dismissToast = (id: string) =>
  set({ toasts: state.toasts.filter((t) => t.id !== id) })

/* ---------------------------------------------------------------- history */

const COALESCE_MS = 1500
let lastCommit: { label: string; t: number } | null = null

/** Every user or accepted-AI mutation goes through here, so undo covers all modules. */
export function commit(
  label: string,
  fn: (s: { world: World; docs: Doc[] }) => { world?: World; docs?: Doc[] }
) {
  const cur = state
  if (!cur.world) return
  const out = fn({ world: cur.world, docs: cur.docs })
  // A burst of same-kind edits (typing a title, dragging a slider) is one undo
  // step, not one per keystroke — otherwise 50 steps buys you half a sentence.
  const now = Date.now()
  const merge = lastCommit?.label === label && now - lastCommit.t < COALESCE_MS && cur.past.length > 0
  lastCommit = { label, t: now }
  set({
    world: out.world ?? cur.world,
    docs: out.docs ?? cur.docs,
    // ponytail: full snapshots, but they structurally share unchanged docs, so
    // 50 of them is cheap. Switch to patches if a world outgrows memory.
    past: merge ? cur.past : [...cur.past, { label, world: cur.world, docs: cur.docs }].slice(-HISTORY),
    future: [], // branching rule: a new action truncates redo
  })
  schedule()
}

export function undo() {
  const s = state
  const prev = s.past[s.past.length - 1]
  if (!prev || !s.world) return
  lastCommit = null // the next edit starts a fresh step
  set({
    world: prev.world,
    docs: prev.docs,
    past: s.past.slice(0, -1),
    future: [{ label: prev.label, world: s.world, docs: s.docs }, ...s.future].slice(0, HISTORY),
  })
  schedule()
}

export function redo() {
  const s = state
  const next = s.future[0]
  if (!next || !s.world) return
  lastCommit = null
  set({
    world: next.world,
    docs: next.docs,
    past: [...s.past, { label: next.label, world: s.world, docs: s.docs }].slice(-HISTORY),
    future: s.future.slice(1),
  })
  schedule()
}

/* ------------------------------------------------------------ persistence */

let saved: { world: string; docs: Record<string, string> } = { world: '', docs: {} }
let timer: number | undefined

function snapshotSaved() {
  const s = state
  saved = {
    world: s.world ? JSON.stringify(s.world) : '',
    docs: Object.fromEntries(s.docs.map((d) => [d.id, JSON.stringify(d)])),
  }
}

function schedule() {
  clearTimeout(timer)
  timer = setTimeout(flush, 700) as unknown as number
}

/** One batched write per burst of edits — cheap on the Firestore free tier. */
export async function flush() {
  const s = state
  if (!s.world || s.world.ownerUid !== s.uid) return
  const wid = s.world.id
  const nowWorld = JSON.stringify(s.world)

  if (nowWorld.length > 900_000) {
    set({ err: 'Map data is near the 1MB document limit — split this world.' })
    return
  }
  set({ saving: true, err: null })
  // Batch assembly is inside the try: an unrepresentable value makes set()
  // throw here, not at commit(), and this runs from a timer — so an escaping
  // throw would lose the edit with nothing shown to the user.
  try {
    const b = writeBatch(db)
    let n = 0

    if (nowWorld !== saved.world) {
      const { id, ents, ...rest } = s.world
      b.set(doc(db, 'worlds', wid), clean({ ...rest, ents: ents.map(entToWire), updatedAt: Date.now() }))
      n++
    }
    for (const d of s.docs) {
      if (JSON.stringify(d) !== saved.docs[d.id]) {
        const { id, ...rest } = d
        b.set(doc(db, 'worlds', wid, 'docs', d.id), clean(rest))
        n++
      }
    }
    for (const id of Object.keys(saved.docs)) {
      if (!s.docs.some((d) => d.id === id)) {
        b.delete(doc(db, 'worlds', wid, 'docs', id))
        n++
      }
    }
    if (!n) return set({ saving: false })

    await b.commit()
    snapshotSaved()
    set({ saving: false })
  } catch (e: any) {
    set({ saving: false, err: e?.message || 'save failed' })
  }
}

/* ------------------------------------------------------------------- auth */

export function watchAuth() {
  auth.onAuthStateChanged((u) => {
    set({ authReady: true, uid: u?.uid ?? null, email: u?.email ?? null })
  })
}

/* ----------------------------------------------------------------- worlds */

export async function listWorlds() {
  const top = await getDocs(
    query(collection(db, 'worlds'), where('pub', '==', true), orderBy('views', 'desc'), fLimit(3))
  )
  const recent = await getDocs(
    query(
      collection(db, 'worlds'),
      where('pub', '==', true),
      orderBy('updatedAt', 'desc'),
      fLimit(48)
    )
  )
  const map = (s: any) => s.docs.map((d: any) => ({ id: d.id, ...d.data() }) as World)
  return { top: map(top), recent: map(recent) }
}

export async function myWorlds() {
  if (!state.uid) return []
  const r = await getDocs(
    query(collection(db, 'worlds'), where('ownerUid', '==', state.uid), orderBy('updatedAt', 'desc'))
  )
  return r.docs.map((d) => ({ id: d.id, ...d.data() }) as World)
}

export async function createWorld(name: string) {
  const u = state.uid
  if (!u) throw new Error('sign in first')
  const id = uid()
  const world: World = {
    id,
    name,
    blurb: '',
    ownerUid: u,
    pub: false,
    tMin: 0,
    tMax: 1000,
    ents: [],
    views: 0,
  }
  const guide: Doc = {
    id: uid(),
    title: 'Visitor Guide',
    body: `# ${name}\n\nWelcome. Write here what a first-time reader should know.\n\nThis document is shown to visitors and is never sent to the AI.`,
    year: 0,
    guide: true,
  }
  const { id: _drop, ...rest } = world
  await setDoc(doc(db, 'worlds', id), clean({ ...rest, updatedAt: Date.now() }))
  const { id: _g, ...grest } = guide
  await setDoc(doc(db, 'worlds', id, 'docs', guide.id), clean(grest))
  return id
}

export async function openWorld(id: string, opts: { countView?: boolean } = {}) {
  const w = await getDoc(doc(db, 'worlds', id))
  if (!w.exists()) throw new Error('world not found')
  const ds = await getDocs(collection(db, 'worlds', id, 'docs'))
  const raw = { id, ents: [], ...(w.data() as any) }
  const world = { ...raw, ents: (raw.ents as any[]).map(entFromWire) } as World
  const docs = ds.docs.map((d) => ({ id: d.id, ...(d.data() as any) }) as Doc)
  set({
    world,
    docs,
    past: [],
    future: [],
    year: world.tMin,
    chat: [],
    pages: [{ kind: 'wiki' }, { kind: 'map' }, { kind: 'chat' }],
    slots: [0, 1],
    locks: [false, false],
    solo: null,
    popup: null,
    err: null,
  })
  snapshotSaved()
  if (opts.countView && world.ownerUid !== state.uid) {
    updateDoc(doc(db, 'worlds', id), { views: increment(1) }).catch(() => {})
  }
  return world
}

export async function destroyWorld(id: string) {
  // Subcollections don't cascade — clear both or they linger as orphans.
  for (const sub of ['docs', 'comments']) {
    const ds = await getDocs(collection(db, 'worlds', id, sub))
    await Promise.all(ds.docs.map((d) => deleteDoc(d.ref)))
  }
  await deleteDoc(doc(db, 'worlds', id))
}

/* ------------------------------------------------------------------- wiki */

export function newDoc(partial: Partial<Doc> = {}) {
  const id = uid()
  commit('new document', ({ docs }) => ({
    docs: [
      ...docs,
      {
        id,
        title: partial.title ?? 'Untitled',
        body: partial.body ?? '',
        year: partial.year ?? state.year,
        ...partial,
      } as Doc,
    ],
  }))
  return id
}

export function patchDoc(id: string, patch: Partial<Doc>, label = 'edit document') {
  commit(label, ({ docs }) => ({
    // Any real edit graduates an auto-created placeholder into a real document.
    docs: docs.map((d) => (d.id === id ? { ...d, ...patch, empty: false } : d)),
  }))
}

export function removeDoc(id: string) {
  commit('delete document', ({ docs, world }) => ({
    docs: docs.filter((d) => d.id !== id),
    world: { ...world, ents: world.ents.filter((e) => e.docId !== id) },
  }))
}

export function setGuide(id: string) {
  commit('set visitor guide', ({ docs }) => ({
    docs: docs.map((d) => ({ ...d, guide: d.id === id })),
  }))
}

export const searchDocs = (docs: Doc[], q: string, showEmpty: boolean) =>
  rankDocs(docs, q, showEmpty)

/* -------------------------------------------------------------------- map */

export function addEnt(e: Omit<Ent, 'id'>, label = 'add to map') {
  const id = uid()
  commit(label, ({ world }) => ({ world: { ...world, ents: [...world.ents, { ...e, id }] } }))
  return id
}

export function patchEnt(id: string, patch: Partial<Ent>, label = 'edit map') {
  commit(label, ({ world }) => ({
    world: { ...world, ents: world.ents.map((e) => (e.id === id ? { ...e, ...patch } : e)) },
  }))
}

export function removeEnt(id: string) {
  commit('delete from map', ({ world }) => ({
    world: {
      ...world,
      // Routes that lose an endpoint go with it.
      ents: world.ents.filter((e) => e.id !== id && e.from !== id && e.to !== id),
    },
  }))
}

/** Which faction holds this spot in the current year — territory moves, so ask the year. */
export function factionAt(w: World, x: number, y: number, year: number) {
  return w.ents.find((e) => {
    if (e.type !== 'faction' || !alive(e, year)) return false
    const pts = stateAt(e, year).points
    return !!pts && pointInPoly([x, y], pts)
  })
}

/** The natural features under a spot, so a marker can sit on a named mountain (spec 4.3B/C). */
export function terrainAt(w: World, x: number, y: number, year: number) {
  return w.ents.filter((e) => {
    if (e.type !== 'terrain' || e.kind === 'stamp' || !alive(e, year)) return false
    const pts = stateAt(e, year).points
    return !!pts && pointInPoly([x, y], pts)
  })
}

/**
 * Placing a marker, character or event also creates its linked wiki document
 * and inherits a lifespan (spec 4.3C): a marker takes its faction's span, or all
 * of time if unaligned; a character starts now and runs to the end; an event is
 * a single year.
 */
export function addPin(
  type: PinType,
  x: number,
  y: number,
  name: string,
  kind = 'city',
  year = state.year
) {
  const s = state
  if (!s.world) return
  const w = s.world
  const faction = factionAt(w, x, y, year)
  const span: Record<PinType, [number, number]> = {
    marker: faction ? [faction.start, faction.end] : [w.tMin, w.tMax],
    character: [year, faction ? faction.end : w.tMax],
    event: [year, year],
  }
  const [start, end] = span[type]
  const docId = uid()
  const entId = uid()
  const titled = name.trim() || (type === 'event' ? 'Untitled event' : 'Unnamed')
  const label = type === 'event' ? 'record event' : `place ${type}`
  commit(label, ({ world, docs }) => ({
    world: {
      ...world,
      ents: [
        ...world.ents,
        {
          id: entId,
          type,
          kind: type === 'marker' ? kind : undefined,
          name: titled,
          x,
          y,
          docId,
          factionId: faction?.id,
          start,
          end,
        },
      ],
    },
    docs: [
      ...docs,
      {
        id: docId,
        title: titled,
        body: '',
        year: start,
        x,
        y,
        empty: true, // hidden placeholder until someone writes in it
      },
    ],
  }))
  return { entId, docId }
}

export const addMarker = (x: number, y: number, name: string, kind = 'city') =>
  addPin('marker', x, y, name, kind)

/**
 * Record the entity's current geometry as an era. The first recording also
 * captures where it started, so there are always two ends to interpolate
 * between rather than one shape and a jump.
 */
export function setKeyframe(id: string, key: Key) {
  commit('record era', ({ world }) => ({
    world: {
      ...world,
      ents: world.ents.map((e) => {
        if (e.id !== id) return e
        const seeded = e.keys?.length
          ? e.keys
          : [{ year: e.start, points: e.points, x: e.x, y: e.y }]
        return {
          ...e,
          keys: [...seeded.filter((k) => k.year !== key.year), key].sort((a, b) => a.year - b.year),
        }
      }),
    },
  }))
}

export function removeKeyframe(id: string, year: number) {
  commit('drop era', ({ world }) => ({
    world: {
      ...world,
      ents: world.ents.map((e) =>
        e.id === id ? { ...e, keys: (e.keys || []).filter((k) => k.year !== year) } : e
      ),
    },
  }))
}

export function saveKind(k: MarkerKind) {
  commit('marker types', ({ world }) => {
    const kinds = kindsOf(world)
    return {
      world: {
        ...world,
        kinds: kinds.some((x) => x.id === k.id)
          ? kinds.map((x) => (x.id === k.id ? k : x))
          : [...kinds, k],
      },
    }
  })
}

/** Markers of a deleted type fall back to the first remaining one when drawn. */
export function removeKind(id: string) {
  commit('marker types', ({ world }) => {
    const kinds = kindsOf(world).filter((k) => k.id !== id)
    return { world: { ...world, kinds: kinds.length ? kinds : DEFAULT_KINDS } }
  })
}

/** Procedural continent. `replace` clears the terrain layer; factions and pins stay. */
export function generateTerrain(seed: number, replace: boolean) {
  commit('generate terrain', ({ world }) => ({
    world: {
      ...world,
      ents: [
        ...(replace ? world.ents.filter((e) => e.type !== 'terrain') : world.ents),
        ...genTerrain(seed, MAP_W, MAP_H).map(
          (s) =>
            ({
              id: uid(),
              type: 'terrain',
              kind: s.kind,
              points: s.points,
              start: world.tMin,
              end: world.tMax,
            }) as Ent
        ),
      ],
    },
  }))
}

export const factionChain = (ents: Ent[], id?: string) => chainOf(ents, id)

export const setBlurb = (blurb: string) =>
  commit('describe world', ({ world }) => ({ world: { ...world, blurb } }))

export const setYear = (year: number) => set({ year })
export const setErr = (err: string | null) => set({ err })

/* ------------------------------------------------------------ panels / ui */

const sameP = (a: Page, b: Page) =>
  a.kind === b.kind && (a.kind !== 'doc' || (b as any).docId === a.docId)

/**
 * Shift+Arrow moves every unlocked slot to the next page that isn't pinned.
 * [1,2],3 -> 1,[2,3]   and with the left slot locked -> [1,3],2   (spec 3.2)
 */
export function cyclePages(dir: 1 | -1) {
  const s = state
  set({ slots: cycleSlots(s.pages.length, s.slots, s.locks, dir) })
}

export function toggleLock(slot: 0 | 1) {
  const locks = [...state.locks] as [boolean, boolean]
  locks[slot] = !locks[slot]
  set({ locks })
}

export function openPage(p: Page, opts: { popup?: boolean; slot?: 0 | 1 } = {}) {
  if (opts.popup) return set({ popup: p })
  const s = state
  let pages = s.pages
  let idx = pages.findIndex((x) => sameP(x, p))
  if (idx < 0) {
    pages = [...pages, p]
    idx = pages.length - 1
  }
  // Reuse the slot already showing this page; otherwise take a slot that isn't pinned.
  let slot = opts.slot
  if (slot == null) {
    if (s.slots[0] === idx) slot = 0
    else if (s.slots[1] === idx) slot = 1
    else slot = s.locks[1] && !s.locks[0] ? 0 : 1
  }
  const slots = [...s.slots] as [number, number]
  slots[slot] = idx
  set({ pages, slots })
}

export function closePage(idx: number) {
  const s = state
  if (s.pages.length <= 1) return
  const pages = s.pages.filter((_, i) => i !== idx)
  const fix = (v: number) => Math.min(v > idx ? v - 1 : v, pages.length - 1)
  set({ pages, slots: s.slots.map(fix) as [number, number], solo: null })
}

export const setSolo = (solo: 0 | 1 | null) => set({ solo })
export const setPopup = (popup: Page | null) => set({ popup })

/* -------------------------------------------------------------------- ai */

export function pushChat(m: ChatMsg) {
  set({ chat: [...state.chat, m] })
}

export async function askAI(text: string) {
  const s = state
  if (!s.world || s.thinking) return
  const history: ChatMsg[] = [...s.chat, { role: 'user', text }]
  set({ chat: history, thinking: true, err: null })
  try {
    const token = await auth.currentUser?.getIdToken()
    if (!token) throw new Error('sign in to use the co-creator')
    const r = await fetch('/api/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        world: s.world,
        docs: s.docs,
        messages: history.map((m) => ({ role: m.role, text: m.text })),
      }),
    })
    const out = await r.json()
    if (!r.ok) throw new Error(out.error || 'AI failed')
    set({
      thinking: false,
      chat: [
        ...history,
        {
          role: 'assistant',
          text: out.reply,
          proposals: (out.proposals || []).map((p: Proposal) => ({ ...p, state: 'open' })),
        },
      ],
    })
  } catch (e: any) {
    set({ thinking: false, err: e?.message || 'AI failed', chat: history })
  }
}

/** AI never writes directly: a proposal only lands when accepted here. */
export function resolveProposal(msgIdx: number, pIdx: number, accept: boolean) {
  const s = state
  const msg = s.chat[msgIdx]
  const p = msg?.proposals?.[pIdx]
  if (!p || p.state !== 'open') return
  if (accept) applyProposal(p)
  const chat = s.chat.map((m, i) =>
    i !== msgIdx
      ? m
      : {
          ...m,
          proposals: m.proposals!.map((x, j) =>
            j === pIdx ? { ...x, state: accept ? 'accepted' : ('rejected' as const) } : x
          ),
        }
  ) as ChatMsg[]
  set({ chat })
}

function applyProposal(p: Proposal) {
  switch (p.op) {
    case 'createDoc':
      newDoc({ title: p.title || 'Untitled', body: p.body || '', year: p.year ?? state.year })
      break
    case 'updateDoc': {
      if (!p.docId) return
      const patch: Partial<Doc> = {}
      if (p.title != null) patch.title = p.title
      if (p.body != null) patch.body = p.body
      if (p.year != null) patch.year = p.year
      patchDoc(p.docId, patch, 'AI: update document')
      break
    }
    case 'deleteDoc':
      if (p.docId) removeDoc(p.docId)
      break
    case 'createMarker':
    case 'createCharacter':
    case 'createEvent': {
      const type: PinType =
        p.op === 'createCharacter' ? 'character' : p.op === 'createEvent' ? 'event' : 'marker'
      // The model supplies coordinates; clamp them so a bad number can't land
      // something off-canvas where the user can never select it again.
      addPin(
        type,
        Math.max(0, Math.min(MAP_W, p.x ?? MAP_W / 2)),
        Math.max(0, Math.min(MAP_H, p.y ?? MAP_H / 2)),
        p.name || p.title || 'Unnamed',
        'city',
        p.year ?? state.year
      )
      break
    }
  }
}
