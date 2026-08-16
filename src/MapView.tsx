import { useMemo, useRef, useState } from 'react'
import {
  DEFAULT_KINDS,
  MAP_H,
  MAP_W,
  addEnt,
  addPin,
  alive,
  ask,
  commit,
  confirmAsk,
  factionChain,
  generateTerrain,
  kindOf,
  kindsOf,
  notify,
  openPage,
  patchEnt,
  pointInPoly,
  removeEnt,
  removeKeyframe,
  removeKind,
  saveKind,
  setKeyframe,
  setYear,
  stateAt,
  terrainAt,
  uid,
  useStore,
  type Ent,
  type EntType,
  type World,
} from './store'

type Tool =
  | 'select'
  | 'marker'
  | 'character'
  | 'event'
  | 'route'
  | 'faction'
  | 'land'
  | 'mountain'
  | 'river'
  | 'lake'
  | 'forest'
  | 'stamp'

/** Tools that build a closed polygon by clicking vertices. */
const DRAW: Tool[] = ['faction', 'land', 'mountain', 'river', 'lake', 'forest']
const TERRAIN_TOOLS: Tool[] = ['land', 'mountain', 'river', 'lake', 'forest', 'stamp']

const TERRAIN: Record<string, { fill: string; stroke: string; label: string }> = {
  land: { fill: '#2b2822', stroke: '#6e6250', label: 'Land' },
  mountain: { fill: '#4b4337', stroke: '#8a7c68', label: 'Mountains' },
  river: { fill: '#2f5f8f', stroke: '#5b9ad1', label: 'River' },
  lake: { fill: '#27506f', stroke: '#4f8ab5', label: 'Lake' },
  forest: { fill: '#2c4433', stroke: '#5c8f63', label: 'Forest' },
}
const STAMPS = ['⛰', '🌲', '🌊', '🏜', '🌋', '❄', '🪨', '🌾']
const FACTION_COLORS = ['#c8683c', '#7a5cc4', '#3f8f8a', '#b2913a', '#a8425f', '#4a7dc0']
const LAYERS: EntType[] = ['terrain', 'faction', 'marker', 'route', 'character', 'event']
const LAYER_LABEL: Record<EntType, string> = {
  terrain: 'terrain',
  faction: 'factions',
  marker: 'markers',
  route: 'roads',
  character: 'characters',
  event: 'events',
}
const CHAR_COLOR = '#d9c27a'
const EVENT_COLOR = '#d0724a'

/** A character's diamond, drawn as a path so it never collides with `.marker circle`. */
const diamond = (x: number, y: number, r: number) =>
  `M ${x} ${y - r} L ${x + r} ${y} L ${x} ${y + r} L ${x - r} ${y} Z`

export function MapView({ readonly }: { readonly: boolean }) {
  const s = useStore()
  const w = s.world!
  const svg = useRef<SVGSVGElement>(null)
  const [tool, setTool] = useState<Tool>('select')
  const [draft, setDraft] = useState<number[][]>([])
  const [routeFrom, setRouteFrom] = useState<string | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [view, setView] = useState({ x: 0, y: 0, w: MAP_W, h: MAP_H })
  const [stamp, setStamp] = useState(STAMPS[0])
  const [kind, setKind] = useState('city')
  const [cursor, setCursor] = useState<number[] | null>(null)
  const [off, setOff] = useState<EntType[]>([])
  const [labels, setLabels] = useState(true)
  // While set, the next shape or click records an era for this entity instead
  // of creating something new.
  const [keyFor, setKeyFor] = useState<{ id: string; mode: 'shape' | 'pos' } | null>(null)
  const pan = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null)

  // Geometry as of the current year, for every entity: territory and travelling
  // pins are interpolated between their recorded eras (spec 4.3, evolution).
  const at = useMemo(
    () => new Map(w.ents.map((e) => [e.id, stateAt(e, s.year)])),
    [w.ents, s.year]
  )
  const visible = w.ents.filter((e) => alive(e, s.year) && !off.includes(e.type))
  const layer = (t: EntType | 'stamp' | 'terrain-solid') =>
    visible.filter((e) =>
      t === 'stamp'
        ? e.type === 'terrain' && e.kind === 'stamp'
        : t === 'terrain-solid'
          ? e.type === 'terrain' && e.kind !== 'stamp' && e.kind !== 'land'
          : e.type === t
    )
  const selected = w.ents.find((e) => e.id === sel) || null
  const drawing = DRAW.includes(tool) || keyFor?.mode === 'shape'
  const kinds = kindsOf(w)

  /**
   * Screen point to map point, via the SVG's own matrix. Doing this by hand
   * from the bounding box is wrong: the viewBox is letterboxed inside the pane
   * (preserveAspectRatio defaults to xMidYMid meet), so a proportional guess
   * drifts by however much empty space sits above the map — which put every
   * click far enough off to miss the mountain the user aimed at.
   */
  function toWorld(e: { clientX: number; clientY: number }) {
    const m = svg.current!.getScreenCTM()!
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse())
    return [p.x, p.y]
  }

  /** Screen pixels per map unit — uniform, and the scale panning must divide by. */
  const pxPerUnit = () => svg.current!.getScreenCTM()!.a

  function onWheel(e: React.WheelEvent) {
    e.preventDefault()
    const [mx, my] = toWorld(e)
    const k = e.deltaY > 0 ? 1.15 : 1 / 1.15
    const nw = Math.min(MAP_W * 2, Math.max(200, view.w * k))
    const nh = nw * (MAP_H / MAP_W)
    setView({ x: mx - (mx - view.x) * (nw / view.w), y: my - (my - view.y) * (nh / view.h), w: nw, h: nh })
  }

  function onDown(e: React.MouseEvent) {
    if (e.button === 1 || e.button === 2 || (tool === 'select' && e.target === svg.current)) {
      pan.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y }
    }
  }
  function onMove(e: React.MouseEvent) {
    setCursor(toWorld(e))
    if (!pan.current) return
    const k = pxPerUnit()
    setView({
      ...view,
      x: pan.current.vx - (e.clientX - pan.current.x) / k,
      y: pan.current.vy - (e.clientY - pan.current.y) / k,
    })
  }
  const onUp = () => (pan.current = null)

  const cancelKey = () => {
    setKeyFor(null)
    setDraft([])
    setTool('select')
  }

  async function onClick(e: React.MouseEvent) {
    if (readonly || pan.current) return
    const p = toWorld(e).map(Math.round)
    if (keyFor?.mode === 'pos') {
      setKeyframe(keyFor.id, { year: s.year, x: p[0], y: p[1] })
      notify(`Position recorded for year ${s.year}.`)
      cancelKey()
      return
    }
    if (drawing) return setDraft([...draft, p])
    if (tool === 'stamp')
      return addEnt(
        { type: 'terrain', kind: 'stamp', name: stamp, x: p[0], y: p[1], start: w.tMin, end: w.tMax },
        'place stamp'
      )
    if (tool === 'marker' || tool === 'character' || tool === 'event') {
      const what = tool === 'event' ? 'Event' : tool === 'character' ? 'Character' : 'Marker'
      const on = terrainAt(w, p[0], p[1], s.year)
        .map((t) => TERRAIN[t.kind!]?.label || t.kind)
        .join(', ')
      const r = await ask({
        title: `Name this ${what.toLowerCase()}`,
        message: on ? `On ${on}.` : undefined,
        fields: [{ key: 'name', label: what }],
        ok: 'Place',
      })
      if (!r) return
      const made = addPin(tool, p[0], p[1], r.name, kind)
      if (made) setSel(made.entId)
      return
    }
    if (tool === 'select') setSel(null)
  }

  async function finish() {
    if (draft.length < 3) return setDraft([])
    if (keyFor?.mode === 'shape') {
      setKeyframe(keyFor.id, { year: s.year, points: draft })
      notify(`Territory recorded for year ${s.year}.`)
      return cancelKey()
    }
    if (tool === 'faction') {
      const centroid = [
        draft.reduce((a, p) => a + p[0], 0) / draft.length,
        draft.reduce((a, p) => a + p[1], 0) / draft.length,
      ]
      // A faction drawn inside another is treated as subsumed by it (spec 4.3D).
      const parent = w.ents.find(
        (e) =>
          e.type === 'faction' &&
          at.get(e.id)?.points &&
          pointInPoly(centroid, at.get(e.id)!.points!)
      )
      const seed = FACTION_COLORS[w.ents.filter((e) => e.type === 'faction').length % FACTION_COLORS.length]
      const r = await ask({
        title: 'Name this power',
        message: 'A nation, religion, culture or alliance.',
        fields: [
          { key: 'name', label: 'Name', value: 'Unnamed power' },
          { key: 'color', label: 'Colour', value: seed, type: 'color' },
        ],
        ok: 'Draw',
      })
      if (!r) return setDraft([])
      addEnt(
        {
          type: 'faction',
          name: r.name.trim() || 'Unnamed power',
          points: draft,
          parentId: parent?.id,
          color: r.color || seed,
          start: s.year,
          end: w.tMax,
        },
        'draw faction'
      )
    } else {
      addEnt(
        { type: 'terrain', kind: tool, points: draft, start: w.tMin, end: w.tMax },
        `draw ${tool}`
      )
    }
    setDraft([])
  }

  function clickEnt(e: Ent, ev: React.MouseEvent) {
    if (tool === 'route' && e.type === 'marker' && !readonly) {
      ev.stopPropagation()
      if (!routeFrom) return setRouteFrom(e.id)
      if (routeFrom === e.id) return setRouteFrom(null)
      const a = w.ents.find((x) => x.id === routeFrom)!
      addEnt(
        {
          type: 'route',
          from: a.id,
          to: e.id,
          start: Math.max(a.start, e.start),
          end: Math.min(a.end, e.end),
        },
        'lay road'
      )
      setRouteFrom(null)
      return
    }
    // Any other tool must fall through to the canvas, so a marker can be placed
    // on top of a mountain instead of merely selecting it (spec 4.3C).
    if (tool !== 'select') return
    ev.stopPropagation()
    setSel(e.id)
  }

  async function generate() {
    const has = w.ents.some((e) => e.type === 'terrain')
    const r = await ask({
      title: 'Generate terrain',
      message: 'A seeded continent: coastline, mountain ranges, woods, lakes and a river.',
      fields: [
        { key: 'seed', label: 'Seed', value: String(Math.floor(Math.random() * 99999)), type: 'number' },
        ...(has ? [{ key: 'replace', label: 'Replace existing terrain', type: 'check' as const, value: '1' }] : []),
      ],
      ok: 'Generate',
    })
    if (!r) return
    generateTerrain(Number(r.seed) || 1, !!r.replace)
    notify('Terrain generated — ⌘Z if you dislike it.')
  }

  async function newKind(edit?: string) {
    const cur = kinds.find((k) => k.id === edit)
    const r = await ask({
      title: cur ? `Edit "${cur.label}"` : 'New marker type',
      message: 'A glyph is optional — leave it empty for a plain dot.',
      fields: [
        { key: 'label', label: 'Name', value: cur?.label ?? '' },
        { key: 'glyph', label: 'Glyph', value: cur?.glyph ?? '' },
        { key: 'color', label: 'Colour', value: cur?.color ?? '#e8e2d5', type: 'color' },
      ],
      ok: cur ? 'Save' : 'Register',
    })
    if (!r) return
    const label = r.label.trim()
    if (!label) return notify('A marker type needs a name.', true)
    const id = cur?.id ?? uid()
    saveKind({ id, label, glyph: r.glyph.slice(0, 2), color: r.color })
    setKind(id)
  }

  async function dropKind() {
    const cur = kinds.find((k) => k.id === kind)
    if (!cur) return
    if (kinds.length < 2) return notify('Keep at least one marker type.', true)
    const used = w.ents.filter((e) => e.type === 'marker' && e.kind === cur.id).length
    const ok = await confirmAsk(
      `Delete the "${cur.label}" type?`,
      used ? `${used} marker${used > 1 ? 's' : ''} will fall back to ${kinds[0].label}.` : undefined,
      'Delete type'
    )
    if (!ok) return
    removeKind(cur.id)
    setKind(kinds.find((k) => k.id !== cur.id)!.id)
  }

  const pick = (t: Tool) => {
    setTool(t)
    setDraft([])
    setRouteFrom(null)
    setKeyFor(null)
  }
  const Tb = ({ t, children }: { t: Tool; children?: React.ReactNode }) => (
    <button className={tool === t && !keyFor ? 'on' : ''} onClick={() => pick(t)}>
      {children ?? t}
    </button>
  )

  function record(e: Ent) {
    const mode = e.points?.length ? 'shape' : 'pos'
    setKeyFor({ id: e.id, mode })
    setDraft([])
    setRouteFrom(null)
    if (mode === 'shape') setTool(e.type === 'faction' ? 'faction' : ((e.kind as Tool) ?? 'land'))
  }

  return (
    <div className="map">
      {!readonly && (
        <div className="tools">
          <Tb t="select">select</Tb>
          <span className="tgroup">
            <Tb t="marker">marker</Tb>
            <Tb t="character">character</Tb>
            <Tb t="event">event</Tb>
            <Tb t="route">road</Tb>
          </span>
          <span className="tgroup">
            <Tb t="faction">faction</Tb>
          </span>
          <span className="tgroup">
            {TERRAIN_TOOLS.map((t) => (
              <Tb key={t} t={t} />
            ))}
            <button className="ghost" onClick={generate} title="procedural continent">
              ✦ generate
            </button>
          </span>

          {tool === 'marker' && (
            <span className="hint">
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                {kinds.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.glyph ? `${k.glyph} ` : ''}
                    {k.label}
                  </option>
                ))}
              </select>
              <button className="ghost" title="register a marker type" onClick={() => newKind()}>
                ＋
              </button>
              <button className="ghost" title="edit this type" onClick={() => newKind(kind)}>
                ✎
              </button>
              <button className="ghost" title="delete this type" onClick={dropKind}>
                🗑
              </button>
            </span>
          )}
          {tool === 'stamp' && !keyFor && (
            <select value={stamp} onChange={(e) => setStamp(e.target.value)}>
              {STAMPS.map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
          )}
          {keyFor && (
            <span className="hint keying">
              {keyFor.mode === 'shape'
                ? `redraw the territory as it stood in ${s.year} · ${draft.length} points`
                : `click where it stands in ${s.year}`}
              {keyFor.mode === 'shape' && (
                <button onClick={finish} disabled={draft.length < 3}>
                  save era
                </button>
              )}
              <button className="ghost" onClick={cancelKey}>
                cancel
              </button>
            </span>
          )}
          {drawing && !keyFor && (
            <span className="hint dim">
              click to add points · {draft.length} placed
              <button onClick={finish} disabled={draft.length < 3}>
                close shape
              </button>
              <button className="ghost" onClick={() => setDraft([])}>
                cancel
              </button>
            </span>
          )}
          {tool === 'route' && (
            <span className="hint dim">
              {routeFrom ? 'now click the destination marker' : 'click a marker to start'} · straight
              line = shortest path
            </span>
          )}
        </div>
      )}

      <div className="layers">
        <span className="dim">layers</span>
        {LAYERS.map((t) => (
          <button
            key={t}
            className={'chip' + (off.includes(t) ? ' out' : '')}
            onClick={() => setOff(off.includes(t) ? off.filter((x) => x !== t) : [...off, t])}
          >
            {LAYER_LABEL[t]}
          </button>
        ))}
        <button className={'chip' + (labels ? '' : ' out')} onClick={() => setLabels(!labels)}>
          names
        </button>
        {off.length > 0 && (
          <button className="ghost" onClick={() => setOff([])}>
            show all
          </button>
        )}
      </div>

      <div className="mapstage">
        <svg
          ref={svg}
          viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
          className={'canvas tool-' + tool}
          onWheel={onWheel}
          onMouseDown={onDown}
          onMouseMove={onMove}
          onMouseUp={onUp}
          onMouseLeave={onUp}
          onClick={onClick}
          onDoubleClick={() => drawing && finish()}
          onContextMenu={(e) => e.preventDefault()}
        >
          <defs>
            <linearGradient id="seaGrad" x1="0" y1="0" x2="0.3" y2="1">
              <stop offset="0" stopColor="#101d28" />
              <stop offset="1" stopColor="#0a141d" />
            </linearGradient>
            <radialGradient id="vignette" cx="0.5" cy="0.5" r="0.75">
              <stop offset="0.55" stopColor="#000" stopOpacity="0" />
              <stop offset="1" stopColor="#000" stopOpacity="0.5" />
            </radialGradient>
            <pattern id="hatch" width="8" height="8" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
              <line x1="0" y1="0" x2="0" y2="8" stroke="#ffffff10" strokeWidth="2" />
            </pattern>
            {/* A hand-drawn wobble on the coast and features, not on labels. */}
            <filter id="rough" x="-5%" y="-5%" width="110%" height="110%">
              <feTurbulence type="fractalNoise" baseFrequency="0.014" numOctaves="2" seed="9" result="n" />
              <feDisplacementMap in="SourceGraphic" in2="n" scale="7" xChannelSelector="R" yChannelSelector="G" />
            </filter>
            <filter id="coastGlow" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="10" />
            </filter>
          </defs>

          <rect x={0} y={0} width={MAP_W} height={MAP_H} fill="url(#seaGrad)" />
          <g className="grid">
            {Array.from({ length: MAP_W / 200 + 1 }, (_, i) => (
              <line key={'v' + i} x1={i * 200} y1={0} x2={i * 200} y2={MAP_H} />
            ))}
            {Array.from({ length: MAP_H / 200 + 1 }, (_, i) => (
              <line key={'h' + i} x1={0} y1={i * 200} x2={MAP_W} y2={i * 200} />
            ))}
          </g>

          {/* land, then features on it, then influence tints, then routes and pins */}
          <g filter="url(#rough)">
            <g className="coastglow" filter="url(#coastGlow)">
              {layer('terrain')
                .filter((e) => e.kind === 'land')
                .map((e) => (
                  <polygon key={e.id} points={pts(at.get(e.id)?.points)} fill="#8fb7d6" fillOpacity={0.22} />
                ))}
            </g>
            {layer('terrain')
              .filter((e) => e.kind === 'land')
              .map((e) => (
                <polygon
                  key={e.id}
                  points={pts(at.get(e.id)?.points)}
                  fill={e.color || TERRAIN.land.fill}
                  stroke={sel === e.id ? '#fff' : TERRAIN.land.stroke}
                  strokeWidth={2.5}
                  onClick={(ev) => clickEnt(e, ev)}
                />
              ))}
            {layer('terrain-solid').map((e) => (
              <polygon
                key={e.id}
                points={pts(at.get(e.id)?.points)}
                fill={e.color || TERRAIN[e.kind!]?.fill}
                stroke={sel === e.id ? '#fff' : TERRAIN[e.kind!]?.stroke}
                strokeWidth={2}
                onClick={(ev) => clickEnt(e, ev)}
              />
            ))}
          </g>

          {layer('faction').map((e) => (
            <g key={e.id}>
              <polygon
                points={pts(at.get(e.id)?.points)}
                fill={e.color}
                fillOpacity={sel === e.id ? 0.34 : 0.17}
                stroke={e.color}
                strokeWidth={3}
                strokeDasharray="12 8"
                onClick={(ev) => clickEnt(e, ev)}
              />
              <polygon points={pts(at.get(e.id)?.points)} fill="url(#hatch)" className="nohit" />
            </g>
          ))}

          {layer('route').map((e) => {
            const a = at.get(e.from || '')
            const b = at.get(e.to || '')
            if (!a || !b || a.x == null || b.x == null) return null
            const mid = e.points?.length ? e.points : []
            const line = [[a.x!, a.y!], ...mid, [b.x!, b.y!]]
            return (
              <polyline
                key={e.id}
                points={pts(line)}
                className={'road' + (sel === e.id ? ' sel' : '')}
                onClick={(ev) => clickEnt(e, ev)}
              />
            )
          })}

          {layer('stamp').map((e) => (
            <text
              key={e.id}
              x={at.get(e.id)?.x}
              y={at.get(e.id)?.y}
              className="stamp"
              fontSize={44}
              textAnchor="middle"
              onClick={(ev) => clickEnt(e, ev)}
            >
              {e.name}
            </text>
          ))}

          {layer('marker').map((e) => {
            const g = at.get(e.id)!
            const k = kindOf(w, e.kind)
            return (
              <g
                key={e.id}
                className={'marker' + (sel === e.id ? ' sel' : '') + (routeFrom === e.id ? ' from' : '')}
                onClick={(ev) => clickEnt(e, ev)}
              >
                <circle cx={g.x} cy={g.y} r={11} fill={e.color || k.color} />
                {k.glyph && (
                  <text className="glyph" x={g.x} y={g.y! + 5} textAnchor="middle" fontSize={14}>
                    {k.glyph}
                  </text>
                )}
                {labels && (
                  <text x={g.x} y={g.y! - 18} textAnchor="middle" fontSize={26}>
                    {e.name}
                  </text>
                )}
              </g>
            )
          })}

          {layer('character').map((e) => {
            const g = at.get(e.id)!
            return (
              <g
                key={e.id}
                className={'pin char' + (sel === e.id ? ' sel' : '')}
                onClick={(ev) => clickEnt(e, ev)}
              >
                <path d={diamond(g.x!, g.y!, 11)} fill={e.color || CHAR_COLOR} />
                {labels && (
                  <text x={g.x} y={g.y! - 18} textAnchor="middle" fontSize={24}>
                    {e.name}
                  </text>
                )}
              </g>
            )
          })}

          {layer('event').map((e) => {
            const g = at.get(e.id)!
            return (
              <g
                key={e.id}
                className={'pin evt' + (sel === e.id ? ' sel' : '')}
                onClick={(ev) => clickEnt(e, ev)}
              >
                <circle cx={g.x} cy={g.y} r={16} className="evtring" stroke={e.color || EVENT_COLOR} />
                <text
                  className="evtglyph"
                  x={g.x}
                  y={g.y! + 10}
                  textAnchor="middle"
                  fontSize={28}
                  fill={e.color || EVENT_COLOR}
                >
                  ✦
                </text>
                {labels && (
                  <text x={g.x} y={g.y! - 22} textAnchor="middle" fontSize={24}>
                    {e.name}
                  </text>
                )}
              </g>
            )
          })}

          {/* in-progress polygon */}
          {draft.length > 0 && (
            <>
              <polygon
                points={pts([...draft, ...(cursor ? [cursor] : [])])}
                className={'draft' + (keyFor ? ' era' : '')}
              />
              {draft.map((p, i) => (
                <circle key={i} cx={p[0]} cy={p[1]} r={5} className="handle" />
              ))}
            </>
          )}

          <rect x={0} y={0} width={MAP_W} height={MAP_H} fill="url(#vignette)" className="nohit" />
        </svg>

        <Timeline />
      </div>

      {selected && (
        <Inspector
          e={selected}
          readonly={readonly}
          onClose={() => setSel(null)}
          onRecord={record}
        />
      )}
    </div>
  )
}

const pts = (p?: number[][] | null) => (p || []).map((q) => q.join(',')).join(' ')

/** Right-side year slider: the single clock the map, wiki and AI all read. */
function Timeline() {
  const s = useStore()
  const w = s.world!
  const readonly = w.ownerUid !== s.uid
  const span = w.tMax - w.tMin || 1
  const pctOf = (y: number) => Math.max(0, Math.min(100, ((y - w.tMin) / span) * 100))
  const events = w.ents.filter((e) => e.type === 'event')

  return (
    <div className="timeline">
      <input
        className="tnum"
        type="number"
        value={w.tMax}
        disabled={readonly}
        onChange={(e) =>
          commit('set end of time', ({ world }) => ({
            world: { ...world, tMax: Number(e.target.value) },
          }))
        }
      />
      <div className="track">
        <input
          className="yslider"
          type="range"
          min={w.tMin}
          max={w.tMax}
          value={s.year}
          onChange={(e) => setYear(Number(e.target.value))}
        />
        {/* Events are moments, so they get a tick you can jump to. */}
        <div className="ticks">
          {events.map((e) => (
            <i
              key={e.id}
              style={{ bottom: `${pctOf(e.start)}%` }}
              title={`${e.name} · ${e.start}`}
              onClick={() => setYear(e.start)}
            />
          ))}
        </div>
      </div>
      <input
        className="tnum"
        type="number"
        value={w.tMin}
        disabled={readonly}
        onChange={(e) =>
          commit('set start of time', ({ world }) => ({
            world: { ...world, tMin: Number(e.target.value) },
          }))
        }
      />
      <div className="ynow">{s.year}</div>
    </div>
  )
}

function Inspector({
  e,
  readonly,
  onClose,
  onRecord,
}: {
  e: Ent
  readonly: boolean
  onClose: () => void
  onRecord: (e: Ent) => void
}) {
  const s = useStore()
  const w = s.world!
  const factions = w.ents.filter((x) => x.type === 'faction' && x.id !== e.id)
  const chain = factionChain(w.ents, e.type === 'faction' ? e.parentId : e.factionId)
  const kinds = kindsOf(w)
  const here = stateAt(e, s.year)
  const on =
    here.x != null ? terrainAt(w, here.x, here.y!, s.year).filter((t) => t.id !== e.id) : []
  const colored = e.type !== 'route' && e.kind !== 'stamp'
  const evolves = e.type !== 'route' && (!!e.points?.length || here.x != null)
  const eras = (e.keys || []).slice().sort((a, b) => a.year - b.year)

  return (
    <aside className="inspector">
      <div className="panehead">
        <b>
          {e.type}
          {e.type === 'marker' ? ` · ${kindOf(w, e.kind).label}` : e.kind ? ` · ${e.kind}` : ''}
        </b>
        <button className="ghost" onClick={onClose}>
          ✕
        </button>
      </div>
      {e.type !== 'route' && (
        <input
          value={e.name || ''}
          disabled={readonly}
          onChange={(ev) => patchEnt(e.id, { name: ev.target.value }, 'rename')}
        />
      )}
      {e.type === 'marker' && (
        <select
          value={kinds.some((k) => k.id === e.kind) ? e.kind : kinds[0].id}
          disabled={readonly}
          onChange={(ev) => patchEnt(e.id, { kind: ev.target.value }, 'change marker kind')}
        >
          {kinds.map((k) => (
            <option key={k.id} value={k.id}>
              {k.glyph ? `${k.glyph} ` : ''}
              {k.label}
            </option>
          ))}
        </select>
      )}
      {colored && (
        <label className="dim row">
          colour
          <input
            type="color"
            value={e.color || defaultColor(w, e)}
            disabled={readonly}
            onChange={(ev) => patchEnt(e.id, { color: ev.target.value }, 'recolour')}
          />
          {e.color && !readonly && (
            <button className="ghost" title="back to the default" onClick={() => patchEnt(e.id, { color: undefined }, 'recolour')}>
              reset
            </button>
          )}
        </label>
      )}
      <label className="dim">
        {e.type === 'event' ? 'happens in' : 'exists from'}
        <input
          type="number"
          value={e.start}
          disabled={readonly}
          onChange={(ev) => {
            const start = Number(ev.target.value)
            patchEnt(e.id, e.type === 'event' ? { start, end: start } : { start }, 'set lifespan')
          }}
        />
      </label>
      {e.type !== 'event' && (
        <label className="dim">
          until
          <input
            type="number"
            value={e.end}
            disabled={readonly}
            onChange={(ev) => patchEnt(e.id, { end: Number(ev.target.value) }, 'set lifespan')}
          />
        </label>
      )}

      {(e.type === 'faction' || e.type === 'marker' || e.type === 'character') && (
        <label className="dim">
          {e.type === 'faction' ? 'subsumed by' : 'aligned with'}
          <select
            value={(e.type === 'faction' ? e.parentId : e.factionId) || ''}
            disabled={readonly}
            onChange={(ev) =>
              patchEnt(
                e.id,
                e.type === 'faction'
                  ? { parentId: ev.target.value || undefined }
                  : { factionId: ev.target.value || undefined },
                'set allegiance'
              )
            }
          >
            <option value="">— unaligned —</option>
            {factions.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {chain.length > 0 && <p className="dim chain">{chain.map((f) => f.name).join(' › ')}</p>}
      {on.length > 0 && (
        <p className="dim chain">
          on {on.map((t) => TERRAIN[t.kind!]?.label || t.kind).join(' · ')}
        </p>
      )}

      {evolves && (
        <div className="eras">
          <span className="dim">
            eras {eras.length > 1 ? `· ${eras[0].year}–${eras[eras.length - 1].year}` : ''}
          </span>
          <div className="erarow">
            {eras.map((k) => (
              <span className="badge" key={k.year}>
                {k.year}
                {!readonly && (
                  <b title="drop this era" onClick={() => removeKeyframe(e.id, k.year)}>
                    ×
                  </b>
                )}
              </span>
            ))}
          </div>
          {!readonly && (
            <button className="ghost" onClick={() => onRecord(e)}>
              {e.points?.length ? `record territory at ${s.year}` : `record position at ${s.year}`}
            </button>
          )}
        </div>
      )}

      {e.docId && (
        <button onClick={() => openPage({ kind: 'doc', docId: e.docId! })}>open document</button>
      )}
      {!readonly && (
        <button className="ghost bad" onClick={() => (removeEnt(e.id), onClose())}>
          delete
        </button>
      )}
    </aside>
  )
}

function defaultColor(w: World, e: Ent) {
  if (e.type === 'marker') return kindOf(w, e.kind).color
  if (e.type === 'character') return CHAR_COLOR
  if (e.type === 'event') return EVENT_COLOR
  if (e.type === 'terrain') return TERRAIN[e.kind!]?.fill || TERRAIN.land.fill
  if (e.type === 'faction') return FACTION_COLORS[0]
  return DEFAULT_KINDS[0].color
}
