import { useEffect, useState } from 'react'
import {
  addDoc,
  collection,
  deleteDoc,
  doc as fdoc,
  getDocs,
  limit,
  orderBy,
  query,
} from 'firebase/firestore'
import { signInAnonymously } from 'firebase/auth'
import { auth, db } from './firebase'
import { get, notify, openWorld, searchDocs, useStore } from './store'
import { MapView } from './MapView'
import { ReadDoc } from './views'
import { Fail } from './Workspace'

type Comment = { id: string; uid: string; name: string; text: string; at: number }

export function Viewer({ id }: { id: string }) {
  const s = useStore()
  const [err, setErr] = useState('')
  const [open, setOpen] = useState<string | null>(null)

  useEffect(() => {
    openWorld(id, { countView: true })
      .then(() => setOpen(get().docs.find((d) => d.guide)?.id ?? null))
      .catch((e) =>
        setErr(e.message === 'world not found' ? 'No such world.' : 'This world is private.')
      )
  }, [id])

  if (err) return <Fail msg={err} />
  if (!s.world) return <div className="boot">opening world…</div>
  const w = s.world
  const guide = s.docs.find((d) => d.guide)
  const shown = s.docs.find((d) => d.id === (open ?? guide?.id))
  // Visitors see real documents only — empty placeholders stay hidden.
  const list = searchDocs(s.docs, '', false).filter((d) => !d.empty)

  return (
    <div className="viewer">
      <header className="topbar">
        <a className="brand" href="#/">
          NEBULON<span>◦</span>
        </a>
        <b>{w.name}</b>
        <span className="dim">{w.blurb}</span>
        <span className="dim">{w.views || 0} visits</span>
        {w.ownerUid === s.uid && (
          <a className="ghost btn" href={`#/w/${w.id}`}>
            edit
          </a>
        )}
      </header>

      <div className="vsplit">
        <div className="vread">
          {guide && (
            <button
              className={'ghost' + (shown?.id === guide.id ? ' on' : '')}
              onClick={() => setOpen(guide.id)}
            >
              ★ {guide.title}
            </button>
          )}
          <div className="vdocs">
            {list.map((d) => (
              <button
                key={d.id}
                className={'ghost' + (shown?.id === d.id ? ' on' : '')}
                onClick={() => setOpen(d.id)}
              >
                <span className="year">{d.year}</span> {d.title}
              </button>
            ))}
          </div>
          {shown ? <ReadDoc d={shown} /> : <p className="dim pad">This world has no public writing yet.</p>}
          <Guestbook worldId={id} />
        </div>
        <div className="vmap">
          <MapView readonly />
        </div>
      </div>
    </div>
  )
}

function Guestbook({ worldId }: { worldId: string }) {
  const s = useStore()
  const [items, setItems] = useState<Comment[]>([])
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)

  const load = () =>
    getDocs(
      query(collection(db, 'worlds', worldId, 'comments'), orderBy('at', 'desc'), limit(100))
    ).then((r) => setItems(r.docs.map((d) => ({ id: d.id, ...(d.data() as any) }))))

  useEffect(() => {
    load().catch(() => {})
  }, [worldId])

  async function post(e: React.FormEvent) {
    e.preventDefault()
    if (!text.trim() || busy) return
    setBusy(true)
    try {
      // Guests get an anonymous identity so they can sign the book and still
      // delete their own entry.
      const u = auth.currentUser ?? (await signInAnonymously(auth)).user
      await addDoc(collection(db, 'worlds', worldId, 'comments'), {
        uid: u.uid,
        name: (name.trim() || s.email?.split('@')[0] || 'traveller').slice(0, 40),
        text: text.trim().slice(0, 2000),
        at: Date.now(),
      })
      setText('')
      await load()
    } catch (err: any) {
      notify(err.message, true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="guestbook">
      <h2>Guestbook</h2>
      <form onSubmit={post}>
        {!s.email && (
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="your name" />
        )}
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Leave a note for the worldbuilder…"
        />
        <button disabled={busy}>sign</button>
      </form>
      <ul>
        {items.map((c) => (
          <li key={c.id}>
            <b>{c.name}</b>
            <span className="dim">{new Date(c.at).toLocaleDateString()}</span>
            <p>{c.text}</p>
            {c.uid === s.uid && (
              <button
                className="ghost"
                onClick={async () => {
                  await deleteDoc(fdoc(db, 'worlds', worldId, 'comments', c.id))
                  load()
                }}
              >
                remove
              </button>
            )}
          </li>
        ))}
        {!items.length && <li className="dim">No one has written here yet.</li>}
      </ul>
    </section>
  )
}
