/**
 * The map. A hand-rolled SVG over a fictional canvas: pan/zoom is viewBox
 * arithmetic, every geometry read goes through stateAt(ent, year).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { alive, clamp, factionAt, labelSpot, smoothPath, stateAt } from '../lib/geo.ts'
import { PLACE_KINDS } from '../lib/types.ts'
import type { Ent, World } from '../lib/types.ts'
import { addPin, addShape, get, movePin, openEnt, routeClick, set, useStore } from '../state.ts'

type VB = { x: number; y: number; w: number; h: number }

/** Other components ask the map to look at something. */
export const mapBus = new EventTarget()
export const focusMap = (x: number, y: number) => mapBus.dispatchEvent(new CustomEvent('focus', { detail: [x, y] }))

const HINT: Record<string, string> = {
  place: '지도를 클릭해 장소를 놓습니다',
  person: '지도를 클릭해 인물을 놓습니다',
  event: '사건이 일어난 곳을 클릭합니다 — 지금 연도에 기록됩니다',
  faction: '클릭으로 꼭짓점을 찍거나 끌어서 그립니다 · 첫 점을 누르거나 Enter로 닫기',
  terrain: '클릭으로 꼭짓점을 찍거나 끌어서 그립니다 · Enter로 닫기',
  route: '장소를 차례로 클릭해 길을 잇습니다',
}

export function MapStage() {
  const { world, tool, page, redraw, routeFrom, terrainKind } = useStore()
  const w = world!
  const svg = useRef<SVGSVGElement>(null)
  const [vb, setVb] = useState<VB>(() => fit(w))
  const [px, setPx] = useState(1) // world units per screen pixel, for constant-size labels
  const [draft, setDraft] = useState<number[][]>([])
  const [drag, setDrag] = useState<{ id: string; x: number; y: number; moved: boolean } | null>(null)
  const pan = useRef<{ sx: number; sy: number; vb: VB; moved: boolean } | null>(null)
  const stroke = useRef<{ down: number[]; free: boolean } | null>(null)
  const selected = page?.kind === 'ent' ? page.id : w.ents.find((e) => page?.kind === 'doc' && e.docId === page.id)?.id

  /* ---- coordinates: the SVG letterboxes its viewBox, so never use the bounding box */
  const toWorld = useCallback((cx: number, cy: number) => {
    const s = svg.current!
    const p = new DOMPoint(cx, cy).matrixTransform(s.getScreenCTM()!.inverse())
    return [p.x, p.y]
  }, [])

  useEffect(() => {
    const s = svg.current!
    const ro = new ResizeObserver(() => {
      const r = s.getBoundingClientRect()
      setPx(Math.max(vb.w / r.width, vb.h / r.height))
    })
    ro.observe(s)
    const r = s.getBoundingClientRect()
    setPx(Math.max(vb.w / r.width, vb.h / r.height))
    return () => ro.disconnect()
  }, [vb.w, vb.h])

  /* ---- zoom around the cursor (non-passive, so the page itself doesn't scroll) */
  useEffect(() => {
    const s = svg.current!
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const [mx, my] = toWorld(e.clientX, e.clientY)
      const f = Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))
      setVb((v) => zoomed(v, w, f, mx, my))
    }
    s.addEventListener('wheel', onWheel, { passive: false })
    return () => s.removeEventListener('wheel', onWheel)
  }, [toWorld, w])

  useEffect(() => {
    const onFocus = (e: Event) => {
      const [x, y] = (e as CustomEvent<number[]>).detail
      setVb((v) => {
        const ww = Math.min(v.w, w.w * 0.6)
        const hh = (ww * v.h) / v.w
        return { x: x - ww / 2, y: y - hh / 2, w: ww, h: hh }
      })
    }
    const onFit = () => setVb(fit(w))
    const onZoom = (e: Event) => setVb((v) => zoomed(v, w, (e as CustomEvent<number>).detail, v.x + v.w / 2, v.y + v.h / 2))
    mapBus.addEventListener('focus', onFocus)
    mapBus.addEventListener('fit', onFit)
    mapBus.addEventListener('zoom', onZoom)
    return () => {
      mapBus.removeEventListener('focus', onFocus)
      mapBus.removeEventListener('fit', onFit)
      mapBus.removeEventListener('zoom', onZoom)
    }
  }, [w.w, w.h])

  const drawing = tool === 'faction' || tool === 'terrain' || !!redraw
  useEffect(() => setDraft([]), [tool, redraw])

  const finish = useCallback(
    (pts: number[][]) => {
      setDraft([])
      if (pts.length >= 3) addShape(pts)
    },
    []
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!drawing || isTyping(e)) return
      if (e.key === 'Enter') {
        // Consume it: the naming dialog opens and focuses its input before this
        // keystroke's keypress, which would otherwise submit the dialog empty.
        e.preventDefault()
        finish(draft)
      }
      if (e.key === 'Backspace') setDraft((d) => d.slice(0, -1))
      if (e.key === 'Escape') {
        if (draft.length) {
          e.stopImmediatePropagation()
          setDraft([])
        }
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [drawing, draft, finish])

  /* ---- pointer handling on the empty map */
  const onDown = (e: React.PointerEvent) => {
    if (e.button === 2) return
    const [x, y] = toWorld(e.clientX, e.clientY)
    if (drawing && e.button === 0) {
      svg.current!.setPointerCapture(e.pointerId)
      if (draft.length > 2 && Math.hypot(x - draft[0][0], y - draft[0][1]) < 14 * px) return finish(draft)
      stroke.current = { down: [e.clientX, e.clientY], free: false }
      setDraft((d) => [...d, [x, y]])
      return
    }
    svg.current!.setPointerCapture(e.pointerId)
    pan.current = { sx: e.clientX, sy: e.clientY, vb, moved: false }
  }
  const onMove = (e: React.PointerEvent) => {
    if (stroke.current && e.buttons === 1) {
      const [x, y] = toWorld(e.clientX, e.clientY)
      const moved = Math.hypot(e.clientX - stroke.current.down[0], e.clientY - stroke.current.down[1]) > 6
      if (moved) stroke.current.free = true
      if (stroke.current.free)
        setDraft((d) => {
          const last = d.at(-1)!
          return Math.hypot(x - last[0], y - last[1]) > 10 * px ? [...d, [x, y]] : d
        })
      return
    }
    if (drag) {
      const [x, y] = toWorld(e.clientX, e.clientY)
      setDrag({ ...drag, x, y, moved: true })
      return
    }
    const p = pan.current
    if (!p) return
    const k = p.vb.w / svg.current!.getBoundingClientRect().width
    const dx = (e.clientX - p.sx) * Math.max(k, p.vb.h / svg.current!.getBoundingClientRect().height)
    const dy = (e.clientY - p.sy) * Math.max(k, p.vb.h / svg.current!.getBoundingClientRect().height)
    if (Math.abs(e.clientX - p.sx) + Math.abs(e.clientY - p.sy) > 3) p.moved = true
    if (p.moved) setVb({ ...p.vb, x: p.vb.x - dx, y: p.vb.y - dy })
  }
  const onUp = (e: React.PointerEvent) => {
    if (stroke.current) {
      const free = stroke.current.free
      stroke.current = null
      if (free) finish(draft)
      return
    }
    if (drag) {
      if (drag.moved) movePin(drag.id, drag.x, drag.y)
      else openEnt(drag.id)
      setDrag(null)
      return
    }
    const p = pan.current
    pan.current = null
    if (!p || p.moved) return
    const [x, y] = toWorld(e.clientX, e.clientY)
    if (tool === 'place' || tool === 'person' || tool === 'event') {
      set({ tool: 'select' })
      addPin(tool, x, y)
    } else if (tool === 'select') {
      // Clicking empty water or land selects the territory under it, else clears.
      const hit = factionHit(w, x, y)
      hit ? openEnt(hit.id) : get().page?.kind === 'ent' && set({ page: null })
    }
  }

  // A gesture the browser takes away (system dialog, touch cancel) must not leave
  // a pin glued to the cursor for the next click to drop somewhere.
  const reset = () => {
    pan.current = null
    stroke.current = null
    setDrag(null)
  }

  const onPinDown = (e: React.PointerEvent, ent: Ent) => {
    if (e.button !== 0) return
    e.stopPropagation()
    if (tool === 'route') {
      if (ent.type === 'place') routeClick(ent.id)
      return
    }
    if (tool !== 'select') return
    svg.current!.setPointerCapture(e.pointerId)
    const s = stateAt(ent, w.year)
    setDrag({ id: ent.id, x: s.x!, y: s.y!, moved: false })
  }

  /* ---- what exists this year */
  const yr = w.year
  const span = w.to - w.from
  const eventWindow = Math.max(2, span / 50)
  const live = useMemo(() => {
    const terrain = w.ents.filter((e) => e.type === 'terrain' && alive(e, yr))
    const factions = w.ents
      .filter((e) => e.type === 'faction' && alive(e, yr))
      .map((e) => ({ e, pts: stateAt(e, yr).points ?? [] }))
      .filter((f) => f.pts.length > 2)
    const pins = w.ents
      .filter((e) => (e.type === 'place' || e.type === 'person') && alive(e, yr))
      .map((e) => ({ e, ...stateAt(e, yr) }))
    const events = w.ents
      .filter((e) => e.type === 'event' && Math.abs(e.start - yr) <= eventWindow)
      .map((e) => ({ e, ...stateAt(e, yr), near: 1 - Math.abs(e.start - yr) / eventWindow }))
    // Label spots depend only on this year's geometry, not on hover, drag or zoom.
    const avoid = [...pins, ...events].map((p) => [p.x!, p.y!])
    const labels = new Map(factions.map((f) => [f.e.id, labelSpot(f.pts, avoid)]))
    return { terrain, factions, pins, events, labels }
  }, [w.ents, yr, eventWindow])
  const pinPos = (e: Ent) => (drag?.id === e.id ? { x: drag.x, y: drag.y } : stateAt(e, yr))
  const lands = live.terrain.filter((t) => t.kind === 'land')
  const fs = (n: number) => n * px // font size in screen pixels

  return (
    <div className={`stage tool-${tool}${redraw ? ' tool-redraw' : ''}`}>
      <svg
        ref={svg}
        className="map"
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        style={{ '--px': px } as React.CSSProperties}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={reset}
        onLostPointerCapture={reset}
        onDoubleClick={() => drawing && finish(draft)}
        onContextMenu={(e) => e.preventDefault()}
        role="application"
        aria-label={`${w.name} 지도, ${yr}년`}
      >
        <defs>
          <pattern id="pat-mountain" width="34" height="22" patternUnits="userSpaceOnUse">
            <path d="M3 19 L11 7 L19 19 M15 19 L22 10 L29 19" className="hatch-mountain" />
          </pattern>
          <pattern id="pat-forest" width="18" height="16" patternUnits="userSpaceOnUse">
            <circle cx="5" cy="5" r="2.6" className="hatch-forest" />
            <circle cx="13" cy="12" r="2.6" className="hatch-forest" />
          </pattern>
          <pattern id="pat-grid" width="100" height="100" patternUnits="userSpaceOnUse">
            <path d="M100 0 L0 0 0 100" className="graticule" />
          </pattern>
          <clipPath id="clip-land">
            {lands.map((t) => (
              <path key={t.id} d={smoothPath(t.points!)} />
            ))}
          </clipPath>
        </defs>

        <rect x={-w.w} y={-w.h} width={w.w * 3} height={w.h * 3} className="sea" />
        <rect x={0} y={0} width={w.w} height={w.h} fill="url(#pat-grid)" />
        <rect x={0} y={0} width={w.w} height={w.h} className="map-edge" />

        {/* coastline: concentric rings under the land, the old atlas way of drawing shallows */}
        {lands.map((t) =>
          [26, 15, 7].map((sw) => <path key={t.id + sw} d={smoothPath(t.points!)} className="shallows" strokeWidth={sw} />)
        )}
        {live.terrain.map((t) => (
          <path
            key={t.id}
            d={smoothPath(t.points!)}
            className={`terrain terrain-${t.kind}${selected === t.id ? ' is-selected' : ''}`}
            onPointerDown={(e) => {
              if (tool === 'select' && e.altKey) {
                e.stopPropagation()
                openEnt(t.id)
              }
            }}
          />
        ))}

        <g clipPath={lands.length ? 'url(#clip-land)' : undefined}>
          {live.factions.map(({ e, pts }) => (
            <path
              key={e.id}
              d={smoothPath(pts)}
              className={`faction${selected === e.id ? ' is-selected' : ''}${redraw === e.id ? ' is-redrawing' : ''}`}
              style={{ '--c': e.color ?? '#999' } as React.CSSProperties}
            />
          ))}
          {live.factions.map(({ e, pts }) => (
            <path key={e.id} d={smoothPath(pts)} className={`faction-edge${selected === e.id ? ' is-selected' : ''}`} style={{ '--c': e.color ?? '#999' } as React.CSSProperties} />
          ))}
        </g>

        {w.ents
          .filter((r) => r.type === 'route' && alive(r, yr))
          .map((r) => {
            const a = w.ents.find((e) => e.id === r.from)
            const b = w.ents.find((e) => e.id === r.to)
            if (!a || !b || !alive(a, yr) || !alive(b, yr)) return null
            const pa = pinPos(a)
            const pb = pinPos(b)
            return (
              <line
                key={r.id}
                x1={pa.x} y1={pa.y} x2={pb.x} y2={pb.y}
                className={`route${selected === r.id ? ' is-selected' : ''}`}
                strokeWidth={2.2 * px}
                strokeDasharray={`${7 * px} ${5 * px}`}
                onPointerDown={(ev) => {
                  if (tool !== 'select') return
                  ev.stopPropagation()
                  openEnt(r.id)
                }}
              />
            )
          })}

        {live.factions.map(({ e, pts }) => {
          const [cx, cy] = live.labels.get(e.id)!
          const xs = pts.map((p) => p[0])
          const width = Math.max(...xs) - Math.min(...xs)
          const size = clamp(width / ((e.name?.length ?? 4) * 2.2), 12 * px, 30 * px)
          return (
            <text key={e.id} x={cx} y={cy} className="faction-label" fontSize={size} style={{ letterSpacing: `${size * 0.08}px` }}>
              {e.name}
            </text>
          )
        })}

        {live.events.map(({ e, x, y, near }) => (
          <g key={e.id} transform={`translate(${x},${y})`} className={`event${selected === e.id ? ' is-selected' : ''}`} style={{ opacity: 0.25 + near * 0.75 }} onPointerDown={(ev) => onPinDown(ev, e)}>
            <circle r={(10 + near * 14) * px} className="event-ring" strokeWidth={1.5 * px} />
            <path d={`M0 ${-7 * px} L${7 * px} 0 L0 ${7 * px} L${-7 * px} 0Z`} className="event-mark" />
            {near > 0.4 && (
              <text y={-16 * px - near * 10 * px} className="event-label" fontSize={fs(12.5)}>
                {e.name}
              </text>
            )}
          </g>
        ))}

        {live.pins.map(({ e }) => {
          const p = pinPos(e)
          const fc = w.ents.find((f) => f.id === e.factionId)?.color
          const isSel = selected === e.id
          const isFrom = routeFrom === e.id
          return (
            <g key={e.id} transform={`translate(${p.x},${p.y})`} className={`pin pin-${e.type}${isSel ? ' is-selected' : ''}${isFrom ? ' is-route-from' : ''}`} onPointerDown={(ev) => onPinDown(ev, e)}>
              <circle r={14 * px} className="pin-hit" />
              {(isSel || isFrom) && <circle r={13 * px} className="pin-halo" strokeWidth={2 * px} />}
              {e.type === 'place' ? (
                <text className="pin-glyph" fontSize={fs(e.kind === 'city' ? 17 : 14)} dy="0.35em" style={fc ? { fill: fc } : undefined}>
                  {PLACE_KINDS[e.kind ?? 'town']?.glyph ?? '●'}
                </text>
              ) : (
                <circle r={5.5 * px} className="person-dot" strokeWidth={2 * px} style={fc ? { stroke: fc } : undefined} />
              )}
              <text
                x={e.type === 'place' ? 0 : 10 * px}
                y={(e.type === 'place' ? 21 : 4) * px}
                className={e.type === 'place' ? 'pin-label' : 'person-label'}
                fontSize={fs(e.type === 'place' && e.kind === 'city' ? 14 : 12.5)}
              >
                {e.name}
              </text>
            </g>
          )
        })}

        {draft.length > 0 && (
          <g className="draft">
            <polyline points={draft.map((p) => p.join(',')).join(' ')} strokeWidth={2 * px} />
            <circle cx={draft[0][0]} cy={draft[0][1]} r={6 * px} strokeWidth={2 * px} />
          </g>
        )}
      </svg>

      <Hint />
      <YearMark year={yr} />
      <div className="zoom" role="group" aria-label="확대">
        <button aria-label="확대" onClick={() => mapBus.dispatchEvent(new CustomEvent('zoom', { detail: 0.7 }))}>+</button>
        <button aria-label="축소" onClick={() => mapBus.dispatchEvent(new CustomEvent('zoom', { detail: 1.4 }))}>−</button>
        <button aria-label="전체 보기" onClick={() => mapBus.dispatchEvent(new Event('fit'))}>⤢</button>
      </div>
      {tool === 'terrain' && <TerrainKinds current={terrainKind} />}
    </div>
  )
}

function Hint() {
  const { tool, redraw, world } = useStore()
  const target = redraw && world!.ents.find((e) => e.id === redraw)
  const text = target ? `${world!.year}년의 “${target.name}” 영토를 그립니다 · Esc 취소` : HINT[tool]
  return text ? <div className="hint">{text}</div> : null
}

function YearMark({ year }: { year: number }) {
  return (
    <div className="yearmark" aria-hidden="true">
      <span className="num">{year}</span>
      <span className="yearmark-unit">년</span>
    </div>
  )
}

function TerrainKinds({ current }: { current: string }) {
  const kinds = [['land', '땅'], ['mountain', '산맥'], ['forest', '숲'], ['lake', '호수'], ['river', '강']]
  return (
    <div className="terrain-kinds" role="radiogroup" aria-label="지형 종류">
      {kinds.map(([k, label]) => (
        <button key={k} role="radio" aria-checked={current === k} className={current === k ? 'on' : ''} onClick={() => set({ terrainKind: k })}>
          <span className={`swatch swatch-${k}`} />
          {label}
        </button>
      ))}
    </div>
  )
}

function fit(w: World): VB {
  const pad = 40
  return { x: -pad, y: -pad, w: w.w + pad * 2, h: w.h + pad * 2 }
}

function zoomed(v: VB, w: World, f: number, mx: number, my: number): VB {
  const nw = clamp(v.w * f, w.w * 0.06, w.w * 3)
  const k = nw / v.w
  return { x: mx - (mx - v.x) * k, y: my - (my - v.y) * k, w: nw, h: v.h * k }
}

const factionHit = (w: World, x: number, y: number) => factionAt(w.ents, x, y, w.year)

export const isTyping = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement
  return t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable
}
