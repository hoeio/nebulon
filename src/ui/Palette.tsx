/** ⌘K: one box to reach any page, entity, year or command. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { rankDocs } from '../lib/wiki.ts'
import { editWorldSettings, exportWorld, newDoc, openDoc, redo, regenerateTerrain, set, setYear, typeWord, undo, useStore } from '../state.ts'
import { goEnt } from './Side.tsx'

type Item = { id: string; label: string; hint?: string; run: () => void }

export function Palette() {
  const w = useStore().world!
  const [q, setQ] = useState('')
  const [i, setI] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [])
  const close = () => set({ palette: false })

  const items = useMemo<Item[]>(() => {
    const s = q.trim().toLowerCase()
    const out: Item[] = []
    const n = Number(s.replace(/년$/, ''))
    if (s && Number.isFinite(n) && /^-?\d+년?$/.test(s))
      out.push({ id: 'year', label: `${Math.max(w.from, Math.min(w.to, n))}년으로 이동`, hint: '연도', run: () => setYear(n) })
    const commands: Item[] = [
      { id: 'c-new', label: '새 문서', hint: '명령', run: () => newDoc(s && !Number.isFinite(n) ? q.trim() : undefined) },
      { id: 'c-ai', label: '공동 창작 열기', hint: '명령', run: () => set({ page: null, tab: 'ai' }) },
      { id: 'c-play', label: '역사 재생', hint: 'Space', run: () => set({ playing: true }) },
      { id: 'c-terrain', label: '지형 다시 생성', hint: '명령', run: regenerateTerrain },
      { id: 'c-undo', label: '실행 취소', hint: '⌘Z', run: undo },
      { id: 'c-redo', label: '다시 실행', hint: '⇧⌘Z', run: redo },
      { id: 'c-settings', label: '세계 설정 (이름, 연도 범위)', hint: '명령', run: editWorldSettings },
      { id: 'c-export', label: '세계 파일 내보내기', hint: '명령', run: () => exportWorld(w) },
      { id: 'c-lib', label: '세계 목록으로', hint: '명령', run: () => (location.hash = '#/') },
    ]
    out.push(...commands.filter((c) => !s || c.label.includes(s)))
    const ents = w.ents
      .filter((e) => e.name && e.type !== 'terrain' && (!s || e.name.toLowerCase().includes(s)))
      .slice(0, 8)
      .map((e) => ({ id: e.id, label: e.name!, hint: `${typeWord(e.type)} · ${e.type === 'event' ? e.start : `${e.start}–${e.end}`}`, run: () => goEnt(e, w) }))
    const docs = rankDocs(w.docs, s)
      .filter((d) => !d.stub || s)
      .filter((d) => !w.ents.some((e) => e.docId === d.id && ents.some((x) => x.id === e.id)))
      .slice(0, 10)
      .map((d) => ({ id: d.id, label: d.title, hint: `문서 · ${d.year}년`, run: () => openDoc(d.id) }))
    return s ? [...out.slice(0, 1), ...ents, ...docs, ...out.slice(1)] : [...docs.slice(0, 6), ...out]
  }, [q, w])

  useEffect(() => setI(0), [q])
  const run = (it?: Item) => {
    if (!it) return
    close()
    it.run()
  }

  return (
    <div className="scrim top" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="찾기">
        <input
          ref={input}
          value={q}
          placeholder="문서, 장소, 인물, 연도, 명령"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') (e.preventDefault(), setI((v) => Math.min(items.length - 1, v + 1)))
            else if (e.key === 'ArrowUp') (e.preventDefault(), setI((v) => Math.max(0, v - 1)))
            else if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.preventDefault(), run(items[i]))
            else if (e.key === 'Escape') (e.stopPropagation(), close())
          }}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={items[i] ? `pi-${items[i].id}` : undefined}
        />
        <ul id="palette-list" role="listbox">
          {items.map((it, k) => (
            <li
              key={it.id}
              id={`pi-${it.id}`}
              role="option"
              aria-selected={k === i}
              className={k === i ? 'on' : ''}
              onMouseEnter={() => setI(k)}
              onMouseDown={(e) => (e.preventDefault(), run(it))}
            >
              <span>{it.label}</span>
              {it.hint && <span className="hint-text">{it.hint}</span>}
            </li>
          ))}
          {!items.length && <li className="muted">찾는 것이 없습니다</li>}
        </ul>
      </div>
    </div>
  )
}
