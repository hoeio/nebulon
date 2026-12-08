/**
 * The one store. Every change to a world goes through commit(), which records
 * undo history and schedules the save. AI proposals reach the world only via
 * resolveProposal(accept=true) -> commit(), so they're undoable like anything else.
 */
import { useSyncExternalStore } from 'react'
import { alive, centroid, clamp, factionAt, stateAt, withKey } from './lib/geo.ts'
import { genTerrain } from './lib/terrain.ts'
import { findByTitle } from './lib/wiki.ts'
import { FACTION_COLORS } from './lib/types.ts'
import { normalizeWorld, withoutEnt } from './lib/world.ts'
import type { ChatMsg, Doc, Ent, EntType, Proposal, World, WorldSummary } from './lib/types.ts'

/* ------------------------------------------------------------------ types */

export type Tool = 'select' | 'place' | 'person' | 'event' | 'faction' | 'terrain' | 'route'
export type Tab = 'year' | 'index' | 'ai'
export type Field = { key: string; label: string; value?: string; type?: 'text' | 'number' | 'textarea' | 'select'; options?: { value: string; label: string }[] }
export type Dialog = { title: string; message?: string; fields?: Field[]; ok?: string; danger?: boolean }
type Snap = { label: string; at: number; world: World }

export type State = {
  route: { name: 'library' } | { name: 'world'; id: string }
  library: { worlds: WorldSummary[]; broken: string[] } | null
  world: World | null
  past: Snap[]
  future: Snap[]
  save: 'saved' | 'saving' | 'error'
  saveError: string | null
  tab: Tab
  page: { kind: 'doc'; id: string } | { kind: 'ent'; id: string } | null
  tool: Tool
  terrainKind: string
  redraw: string | null // faction id being redrawn for the current year
  routeFrom: string | null
  playing: boolean
  palette: boolean
  chat: ChatMsg[]
  thinking: boolean
  ai: { on: boolean; model: string } | null
  dialog: (Dialog & { resolve: (v: Record<string, string> | null) => void }) | null
  toasts: { id: number; text: string; bad?: boolean }[]
}

let state: State = {
  route: { name: 'library' },
  library: null,
  world: null,
  past: [],
  future: [],
  save: 'saved',
  saveError: null,
  tab: 'year',
  page: null,
  tool: 'select',
  terrainKind: 'mountain',
  redraw: null,
  routeFrom: null,
  playing: false,
  palette: false,
  chat: [],
  thinking: false,
  ai: null,
  dialog: null,
  toasts: [],
}

const subs = new Set<() => void>()
export function set(patch: Partial<State>) {
  state = { ...state, ...patch }
  subs.forEach((f) => f())
}
export const get = () => state
export const useStore = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => state
  )

export const uid = () => crypto.randomUUID().replace(/-/g, '').slice(0, 10)

/* ---------------------------------------------------- dialogs and toasts */

/** Imperative await-a-value prompt, rendered by <Dialogs/>. Never window.prompt. */
export function ask(d: Dialog): Promise<Record<string, string> | null> {
  state.dialog?.resolve(null)
  return new Promise((resolve) => set({ dialog: { ...d, resolve } }))
}
export function closeDialog(v: Record<string, string> | null) {
  state.dialog?.resolve(v)
  set({ dialog: null })
}
export const confirmAsk = async (title: string, message: string, ok: string) =>
  !!(await ask({ title, message, ok, danger: true }))

let toastSeq = 0
export function notify(text: string, bad = false) {
  const id = ++toastSeq
  set({ toasts: [...state.toasts, { id, text, bad }] })
  setTimeout(() => set({ toasts: state.toasts.filter((t) => t.id !== id) }), bad ? 6000 : 3200)
}

/* --------------------------------------------------------------- history */

const HISTORY = 100
const COALESCE_MS = 1500

/**
 * The only way to change a world. Same-label commits within 1.5s merge into
 * one undo step, so typing a title is one step rather than one per keystroke.
 */
export function commit(label: string, fn: (w: World) => World) {
  const w = state.world
  if (!w) return
  const next = fn(w)
  if (next === w) return
  const now = Date.now()
  const last = state.past.at(-1)
  const merge = last && last.label === label && now - last.at < COALESCE_MS
  const past = merge ? [...state.past.slice(0, -1), { ...last, at: now }] : [...state.past, { label, at: now, world: w }].slice(-HISTORY)
  set({ world: { ...next, updatedAt: now }, past, future: [] })
  scheduleSave()
}

function travel(from: 'past' | 'future') {
  const stack = state[from]
  const snap = stack.at(-1)
  if (!snap || !state.world) return
  const other = from === 'past' ? 'future' : 'past'
  // The year is where you're looking, not part of the edit — keep it.
  const world = { ...snap.world, year: clamp(state.world.year, snap.world.from, snap.world.to), updatedAt: Date.now() }
  set({
    world,
    [from]: stack.slice(0, -1),
    [other]: [...state[other], { label: snap.label, at: 0, world: state.world }],
    page: pageStillExists(world) ? state.page : null,
  } as Partial<State>)
  scheduleSave()
  notify(`${from === 'past' ? '실행 취소' : '다시 실행'}: ${snap.label}`)
}
export const undo = () => travel('past')
export const redo = () => travel('future')

const pageStillExists = (w: World) =>
  !state.page || (state.page.kind === 'doc' ? w.docs : w.ents).some((x) => x.id === state.page!.id)

/* ----------------------------------------------------------- persistence */

/*
 * `pending` is the newest world not yet on disk. Saves carry their own
 * snapshot, so nothing here depends on which world is open by the time a save
 * or retry runs. `base` is the updatedAt the file had when we last loaded or
 * saved it; the server refuses (409) if another tab has saved since.
 */
let saveTimer: ReturnType<typeof setTimeout> | undefined
let inFlight: Promise<void> | null = null
let pending: World | null = null
let base: { id: string; at: number } | null = null
let conflict = false

function scheduleSave() {
  pending = state.world
  set({ save: 'saving' })
  clearTimeout(saveTimer)
  if (!conflict) saveTimer = setTimeout(flush, 600)
}

/** One save at a time; edits made during a save trigger exactly one more. */
export async function flush(force = false): Promise<void> {
  clearTimeout(saveTimer)
  if (inFlight) {
    await inFlight
    return pending ? flush(force) : undefined
  }
  if (!pending || (conflict && !force)) return
  const w = pending
  pending = null
  const headers: Record<string, string> = {}
  if (!force && base?.id === w.id) headers['x-nebulon-base'] = String(base.at)
  inFlight = api(`/api/worlds/${w.id}`, { method: 'PUT', body: JSON.stringify(w), headers })
    .then(() => {
      base = { id: w.id, at: w.updatedAt }
      conflict = false
      set({ save: pending ? 'saving' : 'saved', saveError: null })
    })
    .catch((e) => {
      pending ??= w
      set({ save: 'error', saveError: e.message })
      if (e.status === 409) {
        conflict = true
        resolveConflict(w)
      } else saveTimer = setTimeout(flush, 5000) // keep trying; the data is still in memory
    })
    .finally(() => (inFlight = null))
  return inFlight
}

async function resolveConflict(w: World) {
  const keep = await confirmAsk(
    '다른 곳에서 바뀐 세계',
    `“${w.name}”이(가) 다른 탭이나 창에서 저장되었습니다. 이 탭의 내용으로 덮어쓰거나, 저장된 내용을 다시 불러올 수 있습니다.`,
    '이 탭 내용으로 덮어쓰기'
  )
  if (keep) return flush(true)
  pending = null
  conflict = false
  if (state.world?.id === w.id) openWorld(w.id)
}

/** Before leaving a world: save, and if that fails, ask before throwing edits away. */
async function canLeave(): Promise<boolean> {
  await flush()
  if (!pending) return true
  const drop = await confirmAsk(
    '저장되지 않은 변경',
    `변경 내용을 저장하지 못했습니다${state.saveError ? ` (${state.saveError})` : ''}. 지금 나가면 이 변경을 잃습니다.`,
    '버리고 나가기'
  )
  if (drop) {
    pending = null
    conflict = false
    clearTimeout(saveTimer)
  }
  return drop
}

window.addEventListener('beforeunload', (e) => {
  if (pending || inFlight) e.preventDefault()
})

async function api(path: string, init: RequestInit = {}) {
  const r = await fetch(path, { ...init, headers: { 'content-type': 'application/json', ...init.headers } })
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(body.error ?? `HTTP ${r.status}`), { status: r.status })
  return body
}

/* ---------------------------------------------------------------- library */

export async function loadLibrary() {
  try {
    set({ library: await api('/api/worlds') })
  } catch (e: any) {
    notify(`세계 목록을 읽지 못했습니다: ${e.message}`, true)
  }
}

export function blankWorld(name: string, blurb = ''): World {
  return {
    id: `${Date.now().toString(36)}-${uid().slice(0, 4)}`,
    name, blurb, from: 0, to: 1000, year: 0, w: 1600, h: 1000,
    ents: [], docs: [], updatedAt: Date.now(),
  }
}

export async function saveNewWorld(w: World) {
  await api(`/api/worlds/${w.id}`, { method: 'PUT', body: JSON.stringify(w) })
  location.hash = `#/w/${w.id}`
}

export async function createWorld() {
  const v = await ask({
    title: '새 세계',
    ok: '만들기',
    fields: [
      { key: 'name', label: '이름', value: '' },
      { key: 'from', label: '시작 연도', value: '0', type: 'number' },
      { key: 'to', label: '끝 연도', value: '1000', type: 'number' },
      { key: 'seed', label: '지형', value: 'gen', type: 'select', options: [{ value: 'gen', label: '대륙을 생성해 시작' }, { value: 'blank', label: '빈 바다에서 시작' }] },
    ],
  })
  if (!v) return
  const from = Math.round(Number(v.from) || 0)
  const to = Math.max(from + 1, Math.round(Number(v.to) || from + 1000))
  const w = { ...blankWorld(v.name.trim() || '이름 없는 세계'), from, to, year: from }
  if (v.seed === 'gen') w.ents = terrainEnts(Math.floor(Math.random() * 1e9), w)
  await saveNewWorld(w).catch((e) => notify(`만들지 못했습니다: ${e.message}`, true))
}

export async function removeWorld(s: WorldSummary) {
  if (!(await confirmAsk(`“${s.name}” 삭제`, '세계 파일이 디스크에서 지워집니다. 되돌릴 수 없습니다.', '삭제'))) return
  try {
    await api(`/api/worlds/${s.id}`, { method: 'DELETE' })
    notify('삭제했습니다')
  } catch (e: any) {
    notify(`삭제하지 못했습니다: ${e.message}`, true)
  }
  loadLibrary()
}

export async function importWorld(file: File) {
  try {
    let raw: any
    try {
      raw = JSON.parse(await file.text())
    } catch {
      throw new Error('JSON 파일이 아닙니다')
    }
    if (!Array.isArray(raw?.ents) || !Array.isArray(raw?.docs)) throw new Error('Nebulon 세계 파일이 아닙니다')
    await saveNewWorld({ ...normalizeWorld(raw, blankWorld('').id), updatedAt: Date.now() })
  } catch (e: any) {
    notify(`가져오지 못했습니다: ${e.message}`, true)
  }
}

export function exportWorld(w: World) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(w, null, 1)], { type: 'application/json' }))
  a.download = `${w.name.replace(/[^\p{L}\p{N}]+/gu, '-')}.nebulon.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000) // Safari/Firefox still need it right after click()
}

/* ------------------------------------------------------------------ world */

/** Callers make sure the previous world is saved or abandoned (see canLeave). */
export async function openWorld(id: string) {
  aiRequest++ // a reply still on its way belongs to the world it was asked in
  set({ world: null, past: [], future: [], page: null, tool: 'select', redraw: null, routeFrom: null, playing: false, chat: loadChat(id), thinking: false, save: 'saved', saveError: null })
  try {
    const w: World = await api(`/api/worlds/${id}`)
    if (state.route.name === 'world' && state.route.id === id) {
      base = { id, at: w.updatedAt }
      set({ world: w })
    }
  } catch (e: any) {
    notify(e.status === 404 ? '그런 세계가 없습니다' : `열지 못했습니다: ${e.message}`, true)
    location.hash = '#/'
  }
  if (!state.ai) api('/api/status').then((s) => set({ ai: { on: s.ai, model: s.model } }), () => set({ ai: { on: false, model: '' } }))
}

/** The year is a view setting: saved with the world, but not an undo step. */
export function setYear(y: number) {
  const w = state.world
  if (!w) return
  const year = Math.round(clamp(y, w.from, w.to))
  if (year === w.year) return
  set({ world: { ...w, year } })
  scheduleSave()
}

export const setWorldMeta = (patch: Partial<Pick<World, 'name' | 'blurb' | 'from' | 'to'>>) =>
  commit('세계 정보 수정', (w) => {
    const next = { ...w, ...patch }
    if (next.to <= next.from) next.to = next.from + 1
    return { ...next, year: clamp(next.year, next.from, next.to) }
  })

/* ------------------------------------------------------------------- docs */

export function openDoc(id: string) {
  set({ page: { kind: 'doc', id } })
}

export function openEnt(id: string) {
  set({ page: { kind: 'ent', id }, routeFrom: null })
}

export async function newDoc(title?: string) {
  const w = state.world
  if (!w) return
  if (title === undefined) {
    const v = await ask({ title: '새 문서', ok: '만들기', fields: [{ key: 'title', label: '제목', value: '' }] })
    if (!v) return
    title = v.title.trim() || '제목 없음'
  }
  const existing = findByTitle(w.docs, title)
  if (existing) return openDoc(existing.id)
  const doc: Doc = { id: uid(), title, body: '', year: w.year }
  commit('문서 만들기', (w) => ({ ...w, docs: [...w.docs, doc] }))
  openDoc(doc.id)
}

/** Follow a [[link]]: open the page, or create it. */
export function followLink(title: string) {
  const w = state.world
  if (!w) return
  const d = findByTitle(w.docs, title)
  d ? openDoc(d.id) : newDoc(title)
}

export const patchDoc = (id: string, patch: Partial<Doc>, label = '문서 편집') =>
  commit(label, (w) => ({ ...w, docs: w.docs.map((d) => (d.id === id ? { ...d, ...patch, stub: false } : d)) }))

export async function removeDoc(id: string) {
  const d = state.world?.docs.find((x) => x.id === id)
  if (!d || !(await confirmAsk(`“${d.title}” 삭제`, '이 문서를 지웁니다. 실행 취소(⌘Z)로 되돌릴 수 있습니다.', '삭제'))) return
  commit('문서 삭제', (w) => ({
    ...w,
    docs: w.docs.filter((x) => x.id !== id),
    ents: w.ents.map((e) => (e.docId === id ? { ...e, docId: undefined } : e)),
  }))
  set({ page: null })
}

/* ------------------------------------------------------------------- ents */

/** An entity and its page share one name; renaming either renames both. */
export function renameEnt(id: string, name: string) {
  commit(`이름 바꾸기 ${id}`, (w) => {
    const e = w.ents.find((x) => x.id === id)
    return {
      ...w,
      ents: w.ents.map((x) => (x.id === id ? { ...x, name } : x)),
      docs: w.docs.map((d) => (d.id === e?.docId ? { ...d, title: name } : d)),
    }
  })
}

export async function editWorldSettings() {
  const w = state.world!
  const v = await ask({
    title: '세계 설정',
    ok: '저장',
    fields: [
      { key: 'name', label: '이름', value: w.name },
      { key: 'blurb', label: '한 줄 소개', value: w.blurb, type: 'textarea' },
      { key: 'from', label: '시작 연도', value: String(w.from), type: 'number' },
      { key: 'to', label: '끝 연도', value: String(w.to), type: 'number' },
    ],
  })
  if (!v) return
  const from = Math.round(Number(v.from))
  const to = Math.round(Number(v.to))
  setWorldMeta({
    name: v.name.trim() || w.name,
    blurb: v.blurb.trim(),
    from: Number.isFinite(from) ? from : w.from,
    to: Number.isFinite(to) ? to : w.to,
  })
}

/** Give an entity that has no page one, linked to it. */
export function attachDoc(entId: string) {
  const w = state.world!
  const e = w.ents.find((x) => x.id === entId)
  if (!e) return
  const doc: Doc = { id: uid(), title: uniqueTitle(w, e.name ?? '제목 없음'), body: '', year: e.start }
  commit('문서 만들기', (w) => ({ ...w, docs: [...w.docs, doc], ents: w.ents.map((x) => (x.id === entId ? { ...x, docId: doc.id } : x)) }))
}

export const patchEnt = (id: string, patch: Partial<Ent>, label = '지도 편집') =>
  commit(label, (w) => ({ ...w, ents: w.ents.map((e) => (e.id === id ? { ...e, ...patch } : e)) }))

export async function removeEnt(id: string) {
  const e = state.world?.ents.find((x) => x.id === id)
  if (!e) return
  commit('지도에서 삭제', (w) => withoutEnt(w, id))
  set({ page: null })
  notify(`${e.name ?? '요소'}를 지웠습니다 · ⌘Z로 되돌리기`)
}

const TYPE_WORD: Record<EntType, string> = {
  place: '장소', person: '인물', event: '사건', faction: '세력', terrain: '지형', route: '길',
}
export const typeWord = (t: EntType) => TYPE_WORD[t]

/** A pin and its page, created together. Lifespan follows its faction, else all of time. */
export async function addPin(type: 'place' | 'person' | 'event', x: number, y: number) {
  const w = state.world
  if (!w) return
  const v = await ask({
    title: `새 ${TYPE_WORD[type]}`,
    ok: '놓기',
    fields: [
      { key: 'name', label: '이름', value: '' },
      ...(type === 'place'
        ? [{ key: 'kind', label: '종류', value: 'town', type: 'select' as const, options: Object.entries(KIND_OPTIONS).map(([value, label]) => ({ value, label })) }]
        : []),
    ],
  })
  if (!v) return
  const name = v.name.trim() || `이름 없는 ${TYPE_WORD[type]}`
  const fac = type === 'event' ? undefined : factionAt(w.ents, x, y, w.year)
  const span =
    type === 'event' ? [w.year, w.year]
    : type === 'person' ? [w.year, Math.min(w.to, w.year + 70)]
    : fac ? [fac.start, fac.end] : [w.from, w.to]
  const doc: Doc = { id: uid(), title: uniqueTitle(w, name), body: '', year: w.year, stub: true }
  const ent: Ent = {
    id: uid(), type, name, x: Math.round(x), y: Math.round(y), start: span[0], end: span[1],
    kind: type === 'place' ? v.kind : undefined, factionId: fac?.id, docId: doc.id,
  }
  commit(`${TYPE_WORD[type]} 추가`, (w) => ({ ...w, ents: [...w.ents, ent], docs: [...w.docs, doc] }))
  openEnt(ent.id)
}

const KIND_OPTIONS: Record<string, string> = { city: '도시', town: '마을', fort: '요새', port: '항구', temple: '신전', ruin: '유적', landmark: '명소' }
export const kindWord = (k?: string) => (k ? KIND_OPTIONS[k] ?? k : '')

const uniqueTitle = (w: World, t: string) => {
  let title = t
  for (let i = 2; findByTitle(w.docs, title); i++) title = `${t} (${i})`
  return title
}

/** Finish a drawn polygon: a new faction, a terrain feature, or a faction's new era. */
export async function addShape(points: number[][]) {
  const w = state.world
  if (!w || points.length < 3) return
  const pts = points.map(([x, y]) => [Math.round(x), Math.round(y)])
  if (state.redraw) {
    const id = state.redraw
    set({ redraw: null, tool: 'select' })
    return recordTerritory(id, pts)
  }
  if (state.tool === 'terrain') {
    commit('지형 그리기', (w) => ({ ...w, ents: [...w.ents, { id: uid(), type: 'terrain', kind: state.terrainKind, points: pts, start: w.from, end: w.to }] }))
    return
  }
  const v = await ask({ title: '새 세력', ok: '만들기', fields: [{ key: 'name', label: '이름', value: '' }] })
  if (!v) return
  const name = v.name.trim() || '이름 없는 세력'
  const used = new Set(w.ents.map((e) => e.color))
  const color = FACTION_COLORS.find((c) => !used.has(c)) ?? FACTION_COLORS[w.ents.length % FACTION_COLORS.length]
  const [cx, cy] = centroid(pts)
  const parent = factionAt(w.ents, cx, cy, w.year)
  const doc: Doc = { id: uid(), title: uniqueTitle(w, name), body: '', year: w.year, stub: true }
  const ent: Ent = { id: uid(), type: 'faction', name, points: pts, color, start: w.year, end: w.to, parentId: parent?.id, docId: doc.id }
  commit('세력 추가', (w) => ({ ...w, ents: [...w.ents, ent], docs: [...w.docs, doc] }))
  openEnt(ent.id)
}

/** Territory as of now. The first redraw also pins the old shape at the start, so the past stays put. */
export function recordTerritory(id: string, pts: number[][]) {
  const w = state.world!
  commit('영토 기록', (w) => ({
    ...w,
    ents: w.ents.map((e) => {
      if (e.id !== id) return e
      const base = e.keys?.length ? e.keys : e.points && w.year !== e.start ? [{ year: e.start, points: e.points }] : []
      return { ...e, keys: withKey(base, { year: w.year, points: pts }) }
    }),
  }))
  notify(`${w.year}년의 영토를 기록했습니다`)
}

/** Move a pin. Pins that track movement record a position for this year instead. */
export function movePin(id: string, x: number, y: number) {
  const w = state.world!
  const e = w.ents.find((v) => v.id === id)
  if (!e) return
  const p = { x: Math.round(x), y: Math.round(y) }
  patchEnt(id, e.keys?.length ? { keys: withKey(e.keys, { year: w.year, ...p }) } : p, `이동: ${e.name ?? ''}`)
}

export function trackMovement(id: string, on: boolean) {
  const w = state.world!
  const e = w.ents.find((v) => v.id === id)!
  if (on) {
    patchEnt(id, { keys: [{ year: w.year, x: e.x, y: e.y }] }, '이동 기록 시작')
  } else {
    const s = stateAt(e, w.year)
    patchEnt(id, { keys: undefined, x: Math.round(s.x!), y: Math.round(s.y!) }, '이동 기록 해제')
  }
}

export const removeKey = (id: string, year: number) =>
  commit('시대 기록 삭제', (w) => ({
    ...w,
    ents: w.ents.map((e) => {
      if (e.id !== id) return e
      const keys = e.keys?.filter((k) => k.year !== year)
      if (keys?.length) return { ...e, keys }
      // Removing the last era freezes the entity where that era had it.
      const s = stateAt(e, year)
      return { ...e, keys: undefined, points: s.points, x: s.x, y: s.y }
    }),
  }))

export function routeClick(placeId: string) {
  const from = state.routeFrom
  if (!from || from === placeId) return set({ routeFrom: placeId })
  const w = state.world!
  if (w.ents.some((e) => e.type === 'route' && ((e.from === from && e.to === placeId) || (e.from === placeId && e.to === from)))) {
    set({ routeFrom: placeId })
    return notify('이미 이어진 길입니다')
  }
  const a = w.ents.find((e) => e.id === from)!
  const b = w.ents.find((e) => e.id === placeId)!
  commit('길 잇기', (w) => ({
    ...w,
    ents: [...w.ents, { id: uid(), type: 'route', from, to: placeId, start: Math.max(a.start, b.start), end: Math.min(a.end, b.end) }],
  }))
  set({ routeFrom: placeId }) // keep chaining: click the next town to extend the road
}

function terrainEnts(seed: number, w: World): Ent[] {
  return genTerrain(seed, w.w, w.h).map((s) => ({ id: uid(), type: 'terrain' as const, kind: s.kind, points: s.points, start: w.from, end: w.to }))
}

export async function regenerateTerrain() {
  if (!(await confirmAsk('지형 다시 생성', '지금 지형을 새 대륙으로 바꿉니다. 세력, 장소, 문서는 그대로 남고, ⌘Z로 되돌릴 수 있습니다.', '생성'))) return
  commit('지형 생성', (w) => ({ ...w, ents: [...terrainEnts(Math.floor(Math.random() * 1e9), w), ...w.ents.filter((e) => e.type !== 'terrain')] }))
}

/* ----------------------------------------------------------------- chat */

const chatKey = (id: string) => `nebulon.chat.${id}`
function loadChat(id: string): ChatMsg[] {
  try {
    return JSON.parse(localStorage.getItem(chatKey(id)) ?? '[]')
  } catch {
    return []
  }
}
function storeChat(id: string, chat: ChatMsg[]) {
  try {
    localStorage.setItem(chatKey(id), JSON.stringify(chat.slice(-60)))
  } catch {
    /* storage full or blocked: the chat still works for this session */
  }
}
function setChat(chat: ChatMsg[]) {
  set({ chat })
  if (state.world) storeChat(state.world.id, chat)
}
export const clearChat = () => setChat([])

/** What the model sees of past turns: text, plus what happened to its proposals. */
const asHistory = (m: ChatMsg): ChatMsg => ({
  role: m.role,
  text:
    m.text +
    (m.proposals?.length
      ? '\n[proposals: ' + m.proposals.map((p) => `${p.op} ${p.title ?? p.name ?? ''} -> ${p.state ?? 'open'}`).join('; ') + ']'
      : ''),
})

let aiRequest = 0

export async function sendToAI(text: string) {
  const w = state.world
  if (!w || !text.trim() || state.thinking) return
  const chat = [...state.chat.filter((m) => !m.error), { role: 'user' as const, text: text.trim() }]
  setChat(chat)
  set({ thinking: true, tab: 'ai' })
  const mine = ++aiRequest
  let reply: ChatMsg
  try {
    const r = await api('/api/ai', { method: 'POST', body: JSON.stringify({ world: w, year: w.year, messages: chat.map(asHistory) }) })
    reply = { role: 'model', text: r.reply, proposals: r.proposals.map((p: Proposal) => ({ ...p, state: 'open' })), followups: r.followups }
  } catch (e: any) {
    const msg = e.message === 'no-key' ? 'GEMINI_API_KEY가 설정되지 않았습니다. 서버를 키와 함께 다시 시작해 주세요.' : `응답을 받지 못했습니다: ${e.message}`
    reply = { role: 'model', text: msg, error: true }
  }
  if (state.world?.id === w.id) {
    setChat([...state.chat, reply])
    if (mine === aiRequest) set({ thinking: false })
  } else if (!reply.error) {
    // The user left for another world while we waited. File the answer with the
    // world it was about, where its proposals' ids mean something.
    storeChat(w.id, [...chat, reply])
    notify(`“${w.name}”에 대한 답이 도착했습니다. 그 세계의 공동 창작에서 볼 수 있습니다.`)
  }
}

export function resolveProposal(mi: number, pi: number, accept: boolean) {
  const p = state.chat[mi]?.proposals?.[pi]
  if (!p || p.state !== 'open') return
  if (accept && !applyProposal(p, `제안 ${mi}.${pi}`)) return
  setChat(state.chat.map((m, i) => (i !== mi ? m : { ...m, proposals: m.proposals!.map((q, j) => (j === pi ? { ...q, state: accept ? 'accepted' : 'rejected' } : q)) })))
}

/** Returns false (and says why) when the proposal's target no longer exists. */
function applyProposal(p: Proposal, label: string): boolean {
  const w = state.world!
  const stale = () => (notify('대상이 이미 사라져 적용할 수 없습니다', true), false)
  const year = p.year ?? w.year
  const pin = (type: EntType, span: [number, number]) => {
    const name = p.name || p.title || TYPE_WORD[type]
    const x = clamp(p.x ?? w.w / 2, 0, w.w)
    const y = clamp(p.y ?? w.h / 2, 0, w.h)
    const doc: Doc = { id: uid(), title: uniqueTitle(w, name), body: p.body?.trim() ?? '', year, stub: !p.body?.trim() }
    const ent: Ent = { id: uid(), type, name, x, y, start: span[0], end: span[1], docId: doc.id, color: p.color }
    if (type === 'place') {
      const fac = factionAt(w.ents, x, y, w.year)
      ent.kind = 'town'
      ent.factionId = fac?.id
    }
    commit(label, (w) => ({ ...w, ents: [...w.ents, ent], docs: [...w.docs, doc] }))
  }
  switch (p.op) {
    case 'createDoc': {
      const doc: Doc = { id: uid(), title: uniqueTitle(w, p.title || '제목 없음'), body: p.body ?? '', year }
      commit(label, (w) => ({ ...w, docs: [...w.docs, doc] }))
      return true
    }
    case 'updateDoc': {
      const d = w.docs.find((x) => x.id === p.docId)
      if (!d) return stale()
      patchDoc(d.id, { body: p.body ?? d.body, title: p.title || d.title, year: p.year ?? d.year }, label)
      return true
    }
    case 'deleteDoc':
      if (!w.docs.some((x) => x.id === p.docId)) return stale()
      commit(label, (w) => ({ ...w, docs: w.docs.filter((d) => d.id !== p.docId), ents: w.ents.map((e) => (e.docId === p.docId ? { ...e, docId: undefined } : e)) }))
      return true
    case 'createPlace':
      pin('place', [p.year ?? w.from, p.end ?? w.to])
      return true
    case 'createPerson':
      pin('person', [year, p.end ?? Math.min(w.to, year + 70)])
      return true
    case 'createEvent':
      pin('event', [year, year])
      return true
    case 'createFaction': {
      const name = p.name || '이름 없는 세력'
      const doc: Doc = { id: uid(), title: uniqueTitle(w, name), body: p.body?.trim() ?? '', year, stub: !p.body?.trim() }
      const pts = (p.points ?? []).map(([x, y]) => [clamp(x, 0, w.w), clamp(y, 0, w.h)])
      commit(label, (w) => ({
        ...w,
        docs: [...w.docs, doc],
        ents: [...w.ents, { id: uid(), type: 'faction', name, points: pts, color: p.color || FACTION_COLORS[w.ents.length % FACTION_COLORS.length], start: p.year ?? w.year, end: p.end ?? w.to, docId: doc.id }],
      }))
      return true
    }
    case 'updateEnt': {
      const e = w.ents.find((x) => x.id === p.entId)
      if (!e) return stale()
      const patch: Partial<Ent> = {}
      if (p.name) patch.name = p.name
      if (p.color) patch.color = p.color
      if (p.year != null) patch.start = p.year
      if (p.end != null) patch.end = p.end
      const pos = p.x != null && p.y != null ? { x: clamp(p.x, 0, w.w), y: clamp(p.y, 0, w.h) } : null
      const poly = p.points?.length && e.type === 'faction' ? p.points.map(([x, y]) => [clamp(x, 0, w.w), clamp(y, 0, w.h)]) : null
      if (e.keys?.length) {
        // Entities with eras change "as of now": record it for the current year.
        let keys = e.keys
        if (pos) keys = withKey(keys, { ...(keys.find((k) => k.year === w.year) ?? {}), year: w.year, ...pos })
        if (poly) keys = withKey(keys, { ...(keys.find((k) => k.year === w.year) ?? {}), year: w.year, points: poly })
        if (keys !== e.keys) patch.keys = keys
      } else {
        if (pos) Object.assign(patch, pos)
        if (poly) patch.points = poly
      }
      if (!Object.keys(patch).length) {
        notify('바꿀 내용이 없는 제안입니다', true)
        return false
      }
      patchEnt(e.id, patch, label)
      return true
    }
    case 'deleteEnt':
      if (!w.ents.some((x) => x.id === p.entId)) return stale()
      commit(label, (w) => withoutEnt(w, p.entId!))
      return true
  }
}

/** Short human description of a proposal for its card. */
export function describe(p: Proposal, w: World): string {
  const doc = w.docs.find((d) => d.id === p.docId)
  const ent = w.ents.find((e) => e.id === p.entId)
  switch (p.op) {
    case 'createDoc': return `새 문서 · ${p.title}`
    case 'updateDoc': return `문서 수정 · ${doc?.title ?? '?'}`
    case 'deleteDoc': return `문서 삭제 · ${doc?.title ?? '?'}`
    case 'createPlace': return `새 장소 · ${p.name}`
    case 'createPerson': return `새 인물 · ${p.name}`
    case 'createEvent': return `새 사건 · ${p.name} (${p.year})`
    case 'createFaction': return `새 세력 · ${p.name}`
    case 'updateEnt': return `수정 · ${ent?.name ?? '?'}`
    case 'deleteEnt': return `지도에서 삭제 · ${ent?.name ?? '?'}`
  }
}

/* --------------------------------------------------------------- routing */

async function route() {
  const m = location.hash.match(/^#\/w\/([a-z0-9-]+)/)
  const target = m?.[1] ?? null
  const current = state.world?.id ?? null
  if (current && current !== target && !(await canLeave())) {
    history.replaceState(null, '', `#/w/${current}`) // stay; replaceState fires no hashchange
    return
  }
  if (target) {
    set({ route: { name: 'world', id: target } })
    if (current !== target) openWorld(target)
  } else {
    aiRequest++
    set({ route: { name: 'library' }, world: null, page: null, thinking: false })
    loadLibrary()
  }
}
window.addEventListener('hashchange', route)
route()

/** Things alive this year, for the "this year" list and the palette. */
export const liveEnts = (w: World) => w.ents.filter((e) => e.type !== 'terrain' && e.type !== 'route' && alive(e, w.year))
