import { useEffect, useState } from 'react'
import {
  closePage,
  commit,
  cyclePages,
  flush,
  openPage,
  openWorld,
  redo,
  setBlurb,
  setPopup,
  setSolo,
  toggleLock,
  undo,
  useStore,
  type Page,
} from './store'
import { Chat, DocView, Wiki } from './views'
import { MapView } from './MapView'

const label = (p: Page, titleOf: (id: string) => string) =>
  p.kind === 'doc' ? titleOf(p.docId) : p.kind === 'wiki' ? 'Akashic Record' : p.kind === 'map' ? 'Map & Timeline' : 'Co-creator'

export function Workspace({ id }: { id: string }) {
  const s = useStore()
  const [err, setErr] = useState('')

  useEffect(() => {
    openWorld(id).catch((e) => setErr(e.message))
  }, [id])

  // Save any pending edits when leaving the page.
  useEffect(() => {
    const f = () => flush()
    addEventListener('beforeunload', f)
    return () => {
      removeEventListener('beforeunload', f)
      flush()
    }
  }, [])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement
      const typing =
        t &&
        (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
      if (e.key === 'Escape') {
        if (typing) return (t as HTMLElement).blur()
        setPopup(null)
        setSolo(null)
        return
      }
      if (typing) return // never steal text selection or native undo
      const arrow = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
      if (arrow && e.shiftKey && !e.altKey) {
        e.preventDefault()
        cyclePages(arrow as 1 | -1)
      } else if (arrow && e.altKey) {
        e.preventDefault()
        toggleLock(arrow === -1 ? 0 : 1)
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        e.shiftKey ? redo() : undo()
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  if (err) return <Fail msg={err} />
  if (!s.world) return <div className="boot">opening world…</div>
  const w = s.world
  const readonly = w.ownerUid !== s.uid
  const titleOf = (docId: string) => s.docs.find((d) => d.id === docId)?.title || 'Untitled'
  const shown = s.solo != null ? [s.slots[s.solo]] : s.slots

  return (
    <div className="ws">
      <header className="topbar">
        <a className="brand" href="#/">
          NEBULON<span>◦</span>
        </a>
        <input
          className="wname"
          value={w.name}
          disabled={readonly}
          onChange={(e) => commit('rename world', ({ world }) => ({ world: { ...world, name: e.target.value } }))}
        />
        <input
          className="wblurb"
          value={w.blurb || ''}
          disabled={readonly}
          placeholder="Describe this world in a line…"
          title="Shown on the home page and to visitors"
          onChange={(e) => setBlurb(e.target.value)}
        />
        <div className="hist">
          <button className="ghost" onClick={undo} disabled={!s.past.length} title="⌘Z">
            ↶ {s.past.length}
          </button>
          <button className="ghost" onClick={redo} disabled={!s.future.length} title="⇧⌘Z">
            ↷ {s.future.length}
          </button>
        </div>
        <span className="save dim">
          {s.saving ? 'saving…' : readonly ? 'read-only' : 'saved'}
        </span>
        {!readonly && (
          <label className="pub">
            <input
              type="checkbox"
              checked={!!w.pub}
              onChange={(e) =>
                commit('publish', ({ world }) => ({ world: { ...world, pub: e.target.checked } }))
              }
            />
            public
          </label>
        )}
        <a className="ghost btn" href={`#/v/${w.id}`}>
          visitor view
        </a>
        {s.err && <span className="bad">{s.err}</span>}
      </header>

      <nav className="tabs">
        {s.pages.map((p, i) => (
          <span
            key={i}
            className={'tab' + (s.slots.includes(i) ? ' on' : '')}
            onClick={() => openPage(p)}
          >
            {label(p, titleOf)}
            {s.pages.length > 1 && (
              <b
                onClick={(e) => {
                  e.stopPropagation()
                  closePage(i)
                }}
              >
                ×
              </b>
            )}
          </span>
        ))}
        <span className="dim keyhint">
          <kbd>⇧</kbd>+<kbd>←→</kbd> cycle · <kbd>⌥</kbd>+<kbd>←→</kbd> pin
        </span>
      </nav>

      <main className={'panes' + (s.solo != null ? ' solo' : '')}>
        {shown.map((pageIdx, i) => {
          const slot = (s.solo != null ? s.solo : i) as 0 | 1
          const page = s.pages[pageIdx]
          if (!page) return null
          return (
            <section className={'pane' + (s.locks[slot] ? ' locked' : '')} key={slot}>
              <div className="panehead">
                <b>{label(page, titleOf)}</b>
                <div>
                  <button
                    className="ghost"
                    title={`pin (${slot === 0 ? '⌥←' : '⌥→'})`}
                    onClick={() => toggleLock(slot)}
                  >
                    {s.locks[slot] ? '📌' : '📍'}
                  </button>
                  <button
                    className="ghost"
                    title="full screen"
                    onClick={() => setSolo(s.solo != null ? null : slot)}
                  >
                    {s.solo != null ? '⤡' : '⤢'}
                  </button>
                  <button className="ghost" title="pop out" onClick={() => setPopup(page)}>
                    ▣
                  </button>
                </div>
              </div>
              <div className="panebody">
                <Body page={page} readonly={readonly} />
              </div>
            </section>
          )
        })}
      </main>

      {s.popup && (
        <div className="overlay" onClick={() => setPopup(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="panehead">
              <b>{label(s.popup, titleOf)}</b>
              <button className="ghost" onClick={() => setPopup(null)}>
                ✕ esc
              </button>
            </div>
            <div className="panebody">
              <Body page={s.popup} readonly={readonly} />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Body({ page, readonly }: { page: Page; readonly: boolean }) {
  if (page.kind === 'wiki') return <Wiki readonly={readonly} />
  if (page.kind === 'map') return <MapView readonly={readonly} />
  if (page.kind === 'chat') return <Chat readonly={readonly} />
  return <DocView docId={page.docId} readonly={readonly} />
}

export function Fail({ msg }: { msg: string }) {
  return (
    <div className="boot col">
      <p className="bad">{msg}</p>
      <a href="#/">← back to the commons</a>
    </div>
  )
}
