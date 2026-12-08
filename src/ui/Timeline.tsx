/**
 * The shared clock. Every lane shows something that exists in time — territory
 * lifespans, lives, events, pages — so you can see where history is dense
 * before you scrub to it.
 */
import { useEffect, useMemo, useRef } from 'react'
import { clamp } from '../lib/geo.ts'
import { get, openDoc, openEnt, set, setYear, useStore } from '../state.ts'

const STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000]

export function Timeline() {
  const { world, playing } = useStore()
  const w = world!
  const track = useRef<HTMLDivElement>(null)
  const span = w.to - w.from
  const pct = (y: number) => `${((y - w.from) / span) * 100}%`

  const ticks = useMemo(() => {
    const step = STEPS.find((s) => span / s <= 12) ?? STEPS.at(-1)!
    const out: number[] = []
    for (let y = Math.ceil(w.from / step) * step; y <= w.to; y += step) out.push(y)
    return out
  }, [w.from, w.to, span])

  const factions = w.ents.filter((e) => e.type === 'faction')
  const people = w.ents.filter((e) => e.type === 'person')
  const events = w.ents.filter((e) => e.type === 'event')
  const pages = w.docs.filter((d) => !d.stub && !w.ents.some((e) => e.docId === d.id))

  /* ---- play: about 12 seconds end to end, whatever the span */
  useEffect(() => {
    if (!playing) return
    let raf = 0
    let last = performance.now()
    let acc = get().world!.year
    if (acc >= w.to) acc = w.from
    const perMs = span / 12000
    const tick = (now: number) => {
      acc += (now - last) * perMs
      last = now
      if (acc >= w.to) {
        setYear(w.to)
        return set({ playing: false })
      }
      setYear(acc)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, w.from, w.to, span])

  const yearAt = (clientX: number) => {
    const r = track.current!.getBoundingClientRect()
    return w.from + clamp((clientX - r.left) / r.width, 0, 1) * span
  }
  const onDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.tl-mark')) return
    track.current!.setPointerCapture(e.pointerId)
    set({ playing: false })
    setYear(yearAt(e.clientX))
  }
  const onMove = (e: React.PointerEvent) => {
    if (track.current!.hasPointerCapture(e.pointerId)) setYear(yearAt(e.clientX))
  }

  // Stack faction bars into lanes so overlapping lifespans don't hide each other.
  const lanes: { end: number }[] = []
  const factionLane = new Map<string, number>()
  for (const f of [...factions].sort((a, b) => a.start - b.start)) {
    let i = lanes.findIndex((l) => l.end < f.start)
    if (i < 0) i = lanes.push({ end: f.end }) - 1
    else lanes[i].end = f.end
    factionLane.set(f.id, i)
  }

  return (
    <footer className="timeline" aria-label="연표">
      <div className="tl-controls">
        <button className="tl-play" onClick={() => set({ playing: !playing })} aria-label={playing ? '멈춤' : '재생'} title="재생 (Space)">
          {playing ? '❚❚' : '▶'}
        </button>
        <label className="tl-year">
          <input
            type="number"
            className="num"
            value={w.year}
            min={w.from}
            max={w.to}
            onChange={(e) => setYear(Number(e.target.value))}
            aria-label="현재 연도"
          />
          <span>년</span>
        </label>
      </div>

      <div
        ref={track}
        className="tl-track"
        onPointerDown={onDown}
        onPointerMove={onMove}
        role="slider"
        tabIndex={0}
        aria-label="연도"
        aria-valuemin={w.from}
        aria-valuemax={w.to}
        aria-valuenow={w.year}
        onKeyDown={(e) => {
          const d = e.shiftKey ? 10 : 1
          if (e.key === 'ArrowRight') setYear(w.year + d)
          else if (e.key === 'ArrowLeft') setYear(w.year - d)
          else if (e.key === 'Home') setYear(w.from)
          else if (e.key === 'End') setYear(w.to)
          else return
          e.preventDefault()
        }}
      >
        <div className="tl-lanes" style={{ '--lanes': Math.max(1, lanes.length) } as React.CSSProperties}>
          {factions.map((f) => (
            <button
              key={f.id}
              className="tl-mark tl-faction"
              style={{ left: pct(f.start), width: pct(w.from + f.end - f.start), top: `calc(${factionLane.get(f.id)} * var(--lane))`, '--c': f.color } as React.CSSProperties}
              title={`${f.name} · ${f.start}–${f.end}`}
              onClick={() => openEnt(f.id)}
            >
              <span>{f.name}</span>
              {f.keys?.map((k) => <i key={k.year} className="tl-key" style={{ left: `${((k.year - f.start) / Math.max(1, f.end - f.start)) * 100}%` }} />)}
            </button>
          ))}
        </div>
        <div className="tl-lives">
          {people.map((p) => (
            <button key={p.id} className="tl-mark tl-life" style={{ left: pct(p.start), width: pct(w.from + p.end - p.start) }} title={`${p.name} · ${p.start}–${p.end}`} onClick={() => openEnt(p.id)} />
          ))}
        </div>
        <div className="tl-points">
          {pages.map((d) => (
            <button key={d.id} className="tl-mark tl-page" style={{ left: pct(d.year) }} title={`${d.title} · ${d.year}`} onClick={() => openDoc(d.id)} />
          ))}
          {events.map((e) => (
            <button key={e.id} className={`tl-mark tl-event${Math.abs(e.start - w.year) <= span / 200 ? ' is-now' : ''}`} style={{ left: pct(e.start) }} title={`${e.name} · ${e.start}`} onClick={() => (setYear(e.start), openEnt(e.id))} />
          ))}
        </div>
        <div className="tl-ruler" aria-hidden="true">
          {ticks.map((t) => (
            <span key={t} className="tl-tick num" style={{ left: pct(t) }}>
              {t}
            </span>
          ))}
        </div>
        <div className="tl-head" style={{ left: pct(w.year) }} aria-hidden="true" />
      </div>
    </footer>
  )
}
