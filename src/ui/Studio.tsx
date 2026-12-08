import { useEffect, useState } from 'react'
import type { Tool } from '../state.ts'
import { editWorldSettings, get, redo, set, setWorldMeta, setYear, undo, useStore } from '../state.ts'
import { isTyping, MapStage } from './MapStage.tsx'
import { Palette } from './Palette.tsx'
import { Side } from './Side.tsx'
import { Timeline } from './Timeline.tsx'

const TOOLS: { id: Tool; key: string; label: string; icon: string }[] = [
  { id: 'select', key: 'v', label: '선택', icon: '↖' },
  { id: 'place', key: 'p', label: '장소', icon: '◉' },
  { id: 'person', key: 'c', label: '인물', icon: '○' },
  { id: 'event', key: 'e', label: '사건', icon: '◆' },
  { id: 'faction', key: 'f', label: '세력 영토', icon: '⬡' },
  { id: 'route', key: 'r', label: '길', icon: '⋯' },
  { id: 'terrain', key: 't', label: '지형', icon: '≈' },
]

export function Studio() {
  const { world, tool, palette, save, saveError, past, future } = useStore()
  const w = world!

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      // e.code, not e.key: with the Korean IME on, V arrives as "ㅍ".
      if (mod && e.code === 'KeyK') {
        e.preventDefault()
        return set({ palette: !get().palette })
      }
      // Text fields keep their own undo, selection and spaces.
      if (isTyping(e) || get().dialog || get().palette) return
      if (mod && e.code === 'KeyZ') {
        e.preventDefault()
        return e.shiftKey ? redo() : undo()
      }
      if (mod && e.code === 'KeyY') return (e.preventDefault(), redo())
      if (mod || e.altKey) return
      const y = get().world!.year
      const step = e.shiftKey ? 10 : 1
      if (e.code === 'BracketLeft') return setYear(y - step)
      if (e.code === 'BracketRight') return setYear(y + step)
      if (e.code === 'Space') {
        e.preventDefault()
        return set({ playing: !get().playing })
      }
      if (e.key === 'Escape') return set({ tool: 'select', redraw: null, routeFrom: null })
      const t = TOOLS.find((t) => e.code === `Key${t.key.toUpperCase()}`)
      if (t) set({ tool: t.id, redraw: null, routeFrom: null })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="studio">
      <header className="topbar">
        <a href="#/" className="back" aria-label="세계 목록">
          Nebulon
        </a>
        <WorldName name={w.name} />
        <span className={`save save-${save}`} title={saveError ?? undefined}>
          {save === 'saved' ? '저장됨' : save === 'saving' ? '저장 중' : '저장 실패 · 다시 시도 중'}
        </span>
        <span className="spacer" />
        <button className="ghost small" onClick={editWorldSettings}>
          세계 설정
        </button>
        <button className="search-btn" onClick={() => set({ palette: true })}>
          <span>찾기</span>
          <kbd>⌘K</kbd>
        </button>
        <div className="history" role="group" aria-label="기록">
          <button className="ghost icon" onClick={undo} disabled={!past.length} title={past.length ? `실행 취소: ${past.at(-1)!.label}` : '실행 취소'} aria-label="실행 취소">
            ↶
          </button>
          <button className="ghost icon" onClick={redo} disabled={!future.length} title={future.length ? `다시 실행: ${future.at(-1)!.label}` : '다시 실행'} aria-label="다시 실행">
            ↷
          </button>
        </div>
      </header>

      <nav className="rail" aria-label="지도 도구">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            className={tool === t.id ? 'on' : ''}
            aria-pressed={tool === t.id}
            onClick={() => set({ tool: t.id, redraw: null, routeFrom: null })}
            title={`${t.label} (${t.key.toUpperCase()})`}
          >
            <span className="rail-icon" aria-hidden="true">
              {t.icon}
            </span>
            <span className="rail-label">{t.label}</span>
          </button>
        ))}
      </nav>

      <MapStage key={w.id} />
      <Side />
      <Timeline />
      {palette && <Palette />}
    </div>
  )
}

function WorldName({ name }: { name: string }) {
  const [v, setV] = useState(name)
  useEffect(() => setV(name), [name])
  return (
    <input
      className="world-title"
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v.trim() && v !== name && setWorldMeta({ name: v.trim() })}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      aria-label="세계 이름"
    />
  )
}
