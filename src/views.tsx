import { useEffect, useMemo, useRef, useState } from 'react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import { diffLines } from 'diff'
import {
  askAI,
  closeDialog,
  confirmAsk,
  dismissToast,
  newDoc,
  openPage,
  patchDoc,
  removeDoc,
  resolveProposal,
  searchDocs,
  setGuide,
  useStore,
  type Doc,
  type Proposal,
} from './store'

export const md = (src: string) =>
  DOMPurify.sanitize(marked.parse(src || '', { async: false }) as string)

export function Markdown({ src }: { src: string }) {
  return <div className="md" dangerouslySetInnerHTML={{ __html: md(src) }} />
}

/* --------------------------------------------------------------- native ui */

/**
 * The app's own prompt and notification layer, mounted once at the root. It
 * exists so nothing in Nebulon has to fall back to a browser dialog, which
 * can't be styled, blocks the main thread, and looks like a phishing attempt
 * sitting on top of a dark editor.
 */
export function Dialogs() {
  const s = useStore()
  return (
    <>
      {s.dialog && <DialogBox key={s.dialog.title + (s.dialog.fields?.length ?? 0)} />}
      <div className="toasts">
        {s.toasts.map((t) => (
          <div className={'toast' + (t.bad ? ' bad' : '')} key={t.id} onClick={() => dismissToast(t.id)}>
            {t.text}
          </div>
        ))}
      </div>
    </>
  )
}

function DialogBox() {
  const s = useStore()
  const d = s.dialog!
  const [vals, setVals] = useState<Record<string, string>>(() =>
    Object.fromEntries((d.fields || []).map((f) => [f.key, f.value ?? '']))
  )
  const first = useRef<HTMLInputElement | HTMLSelectElement>(null)
  const ok = useRef<HTMLButtonElement>(null)
  useEffect(() => (first.current || ok.current)?.focus(), [])

  // Capture phase: Escape must close the dialog and never reach the workspace
  // handler, which would otherwise dismiss the pop-out behind it instead.
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      closeDialog(null)
    }
    addEventListener('keydown', f, true)
    return () => removeEventListener('keydown', f, true)
  }, [])

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    closeDialog(vals)
  }

  return (
    <div className="overlay dlgwrap" onMouseDown={() => closeDialog(null)}>
      <form className="dlg" onSubmit={submit} onMouseDown={(e) => e.stopPropagation()}>
        <h3>{d.title}</h3>
        {d.message && <p className="dim">{d.message}</p>}
        {(d.fields || []).map((f, i) => (
          <label className="dim" key={f.key}>
            {f.label}
            {f.type === 'check' ? (
              <input
                ref={i === 0 ? (first as any) : undefined}
                type="checkbox"
                checked={!!vals[f.key]}
                onChange={(e) => setVals({ ...vals, [f.key]: e.target.checked ? '1' : '' })}
              />
            ) : f.type === 'select' ? (
              <select
                ref={i === 0 ? (first as any) : undefined}
                value={vals[f.key]}
                onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })}
              >
                {(f.options || []).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                ref={i === 0 ? (first as any) : undefined}
                type={f.type === 'color' ? 'color' : f.type === 'number' ? 'number' : 'text'}
                value={vals[f.key]}
                onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })}
              />
            )}
          </label>
        ))}
        <div className="dlgfoot">
          <button type="button" className="ghost" onClick={() => closeDialog(null)}>
            Cancel
          </button>
          <button ref={ok} className={d.danger ? 'danger' : ''}>
            {d.ok || 'OK'}
          </button>
        </div>
      </form>
    </div>
  )
}

/* ------------------------------------------------------------------- wiki */

export function Wiki({ readonly }: { readonly: boolean }) {
  const s = useStore()
  const [q, setQ] = useState('')
  const [showEmpty, setShowEmpty] = useState(false)
  const list = useMemo(() => searchDocs(s.docs, q, showEmpty), [s.docs, q, showEmpty])
  const guide = s.docs.find((d) => d.guide)
  const emptyCount = s.docs.filter((d) => d.empty && !d.guide).length

  return (
    <div className="wiki">
      <div className="wikibar">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search titles and text…"
        />
        {!readonly && (
          <button onClick={() => openPage({ kind: 'doc', docId: newDoc() })}>+ Document</button>
        )}
      </div>

      {guide && (
        <div className="guiderow" onClick={() => openPage({ kind: 'doc', docId: guide.id })}>
          <span className="badge">guide</span>
          <b>{guide.title}</b>
          <span className="dim">shown to visitors · withheld from the AI</span>
        </div>
      )}

      <ul className="doclist">
        {list.map((d) => (
          <li key={d.id} onClick={() => openPage({ kind: 'doc', docId: d.id })}>
            <span className={'year' + (d.year === s.year ? ' now' : '')}>{d.year}</span>
            <b>{d.title}</b>
            {d.empty && <span className="badge dim">empty</span>}
            {d.x != null && <span className="badge">on map</span>}
            <span className="dim excerpt">{d.body.replace(/[#*`>\-\n]/g, ' ').slice(0, 90)}</span>
          </li>
        ))}
        {!list.length && <li className="dim">Nothing here. {q ? 'No match.' : 'Write something.'}</li>}
      </ul>

      {emptyCount > 0 && (
        <label className="emptytoggle dim">
          <input
            type="checkbox"
            checked={showEmpty}
            onChange={(e) => setShowEmpty(e.target.checked)}
          />
          show {emptyCount} empty placeholder{emptyCount > 1 ? 's' : ''} from map markers
        </label>
      )}
    </div>
  )
}

/* ---------------------------------------------------------------- document */

export function DocView({ docId, readonly }: { docId: string; readonly: boolean }) {
  const s = useStore()
  const d = s.docs.find((x) => x.id === docId)
  const [preview, setPreview] = useState(false)
  if (!d) return <p className="dim pad">This document was deleted.</p>
  if (readonly) return <ReadDoc d={d} />

  return (
    <div className="doc">
      <div className="docbar">
        <input
          className="dtitle"
          value={d.title}
          onChange={(e) => patchDoc(docId, { title: e.target.value }, 'retitle')}
        />
        <label className="dim">
          year
          <input
            className="dyear"
            type="number"
            value={d.year}
            onChange={(e) => patchDoc(docId, { year: Number(e.target.value) }, 'set year')}
          />
        </label>
        <button className="ghost" onClick={() => setPreview(!preview)}>
          {preview ? 'edit' : 'preview'}
        </button>
        <button className="ghost" onClick={() => setGuide(docId)} disabled={d.guide}>
          {d.guide ? 'is guide' : 'make guide'}
        </button>
        <button
          className="ghost bad"
          onClick={async () => {
            if (await confirmAsk(`Delete "${d.title}"?`, 'This cannot be undone by reload, but ⌘Z will bring it back.', 'Delete'))
              removeDoc(docId)
          }}
        >
          delete
        </button>
      </div>
      {d.x != null && (
        <div className="coords dim">
          exists at ({Math.round(d.x)}, {Math.round(d.y!)}) ·{' '}
          <a onClick={() => openPage({ kind: 'map' })}>show on map</a>
        </div>
      )}
      {preview ? (
        <Markdown src={d.body} />
      ) : (
        <textarea
          className="body"
          value={d.body}
          spellCheck={false}
          placeholder="# Markdown&#10;&#10;Write the world."
          onChange={(e) => patchDoc(docId, { body: e.target.value }, 'write')}
        />
      )}
    </div>
  )
}

export function ReadDoc({ d }: { d: Doc }) {
  return (
    <div className="doc read">
      <h1>{d.title}</h1>
      <p className="dim">year {d.year}</p>
      <Markdown src={d.body || '_Nothing written here yet._'} />
    </div>
  )
}

/* --------------------------------------------------------------------- ai */

export function Chat({ readonly }: { readonly: boolean }) {
  const s = useStore()
  const [text, setText] = useState('')
  const box = useRef<HTMLDivElement>(null)

  function send(e?: React.FormEvent) {
    e?.preventDefault()
    const t = text.trim()
    if (!t) return
    setText('')
    askAI(t).then(() => box.current?.scrollTo(0, 1e6))
  }

  const lastUser = [...s.chat].reverse().find((m) => m.role === 'user')

  return (
    <div className="chat">
      <div className="msgs" ref={box}>
        {!s.chat.length && (
          <div className="dim pad">
            <p>
              The co-creator reads your wiki, map and timeline — except the visitor guide, which
              stays private.
            </p>
            <p>
              It cannot write. It proposes; you accept or reject. Accepted changes join the same
              undo stack as your own.
            </p>
            <p className="hint">
              Try: <i>"Invent a rival port city to the south and give it a founding year."</i>
            </p>
          </div>
        )}
        {s.chat.map((m, i) => (
          <div className={'msg ' + m.role} key={i}>
            {m.role === 'assistant' ? <Markdown src={m.text} /> : <p>{m.text}</p>}
            {m.proposals?.map((p, j) => (
              <ProposalCard key={j} p={p} onResolve={(ok) => resolveProposal(i, j, ok)} />
            ))}
          </div>
        ))}
        {s.thinking && <div className="msg assistant dim">thinking…</div>}
      </div>
      {readonly ? (
        <p className="dim pad">Only the world's owner can talk to the co-creator.</p>
      ) : (
        <form className="ask" onSubmit={send}>
          <textarea
            value={text}
            placeholder="Ask, or request a change…  (⌘↵ to send)"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send()
            }}
          />
          <div className="askfoot">
            {lastUser && !s.thinking && (
              <button type="button" className="ghost" onClick={() => askAI(lastUser.text)}>
                regenerate
              </button>
            )}
            <button disabled={s.thinking}>send</button>
          </div>
        </form>
      )}
    </div>
  )
}

function ProposalCard({ p, onResolve }: { p: Proposal; onResolve: (ok: boolean) => void }) {
  const s = useStore()
  const target = p.docId ? s.docs.find((d) => d.id === p.docId) : undefined
  const verb = {
    createDoc: 'New document',
    updateDoc: 'Edit document',
    deleteDoc: 'Delete document',
    createMarker: 'Place map marker',
    createCharacter: 'Add character',
    createEvent: 'Add event',
  }[p.op]

  return (
    <div className={'prop ' + (p.state || 'open')}>
      <div className="prophead">
        <span className="badge">{verb}</span>
        <b>{p.title || p.name || target?.title || '—'}</b>
        {p.year != null && <span className="dim">year {p.year}</span>}
        {p.op !== 'createDoc' && p.op !== 'updateDoc' && p.op !== 'deleteDoc' && p.x != null && (
          <span className="dim">
            at ({p.x}, {p.y})
          </span>
        )}
      </div>
      <p className="reason dim">{p.reason}</p>

      {p.op === 'updateDoc' && target && <Diff a={target.body} b={p.body ?? target.body} />}
      {p.op === 'createDoc' && p.body && <Diff a="" b={p.body} />}
      {p.op === 'deleteDoc' && target && <Diff a={target.body} b="" />}

      {p.state === 'open' ? (
        <div className="propfoot">
          <button onClick={() => onResolve(true)}>Accept</button>
          <button className="ghost" onClick={() => onResolve(false)}>
            Reject
          </button>
        </div>
      ) : (
        <p className={'dim ' + p.state}>{p.state}</p>
      )}
    </div>
  )
}

function Diff({ a, b }: { a: string; b: string }) {
  const parts = useMemo(() => diffLines(a || '', b || ''), [a, b])
  return (
    <pre className="diff">
      {parts.map((part, i) => {
        const cls = part.added ? 'add' : part.removed ? 'del' : 'same'
        const lines = part.value.replace(/\n$/, '').split('\n')
        // Unchanged runs collapse: a proposal review shouldn't be a wall of context.
        const show = cls === 'same' && lines.length > 4 ? [lines[0], `⋯ ${lines.length - 2} unchanged lines`, lines[lines.length - 1]] : lines
        return show.map((l, j) => (
          <span className={cls} key={`${i}.${j}`}>
            {cls === 'add' ? '+' : cls === 'del' ? '−' : ' '} {l}
          </span>
        ))
      })}
    </pre>
  )
}
