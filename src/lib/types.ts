/** The whole data model. One World is one JSON file on disk. */

/** One recorded era of an entity's geometry. */
export type Key = { year: number; points?: number[][]; x?: number; y?: number }

export type EntType = 'terrain' | 'place' | 'faction' | 'route' | 'person' | 'event'
export type TerrainKind = 'land' | 'mountain' | 'forest' | 'lake' | 'river'

export type Ent = {
  id: string
  type: EntType
  start: number
  end: number
  name?: string
  kind?: string // terrain: TerrainKind · place: city|town|fort|ruin|temple|port|landmark
  points?: number[][] // terrain, faction
  x?: number
  y?: number
  keys?: Key[] // eras: territory and positions evolve between them
  docId?: string // place/person/event/faction -> its wiki page
  factionId?: string // place/person -> allegiance
  parentId?: string // faction -> the faction that subsumes it
  from?: string // route endpoints (place ids)
  to?: string
  color?: string
}

export type Doc = {
  id: string
  title: string
  body: string // markdown, may contain [[Title]] links
  year: number
  stub?: boolean // auto-created with a pin and never written in
}

export type World = {
  id: string
  name: string
  blurb: string
  from: number
  to: number
  year: number // where the timeline was left
  w: number
  h: number
  ents: Ent[]
  docs: Doc[]
  updatedAt: number
}

export type WorldSummary = Pick<World, 'id' | 'name' | 'blurb' | 'from' | 'to' | 'updatedAt'> & {
  docs: number
  ents: number
}

export type ProposalOp =
  | 'createDoc'
  | 'updateDoc'
  | 'deleteDoc'
  | 'createPlace'
  | 'createPerson'
  | 'createEvent'
  | 'createFaction'
  | 'updateEnt'
  | 'deleteEnt'

export type Proposal = {
  op: ProposalOp
  reason: string
  docId?: string
  entId?: string
  title?: string
  body?: string
  year?: number
  end?: number
  name?: string
  x?: number
  y?: number
  color?: string
  points?: number[][]
  state?: 'open' | 'accepted' | 'rejected'
}

export type ChatMsg = {
  role: 'user' | 'model'
  text: string
  proposals?: Proposal[]
  followups?: string[]
  error?: boolean
}

export const PLACE_KINDS: Record<string, { label: string; glyph: string }> = {
  city: { label: 'City', glyph: '◉' },
  town: { label: 'Town', glyph: '●' },
  fort: { label: 'Fortress', glyph: '◆' },
  port: { label: 'Port', glyph: '⚓' },
  temple: { label: 'Temple', glyph: '✦' },
  ruin: { label: 'Ruin', glyph: '◌' },
  landmark: { label: 'Landmark', glyph: '▲' },
}

export const FACTION_COLORS = ['#c7745c', '#5f9fb3', '#a98bc4', '#86a65b', '#c9a24a', '#c76a8f', '#6fb39a']
