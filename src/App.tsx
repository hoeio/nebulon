import { useEffect, useState } from 'react'
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth'
import { auth } from './firebase'
import {
  confirmAsk,
  createWorld,
  destroyWorld,
  listWorlds,
  myWorlds,
  notify,
  useStore,
  type World,
} from './store'
import { Dialogs } from './views'
import { Workspace } from './Workspace'
import { Viewer } from './Viewer'

function useHash() {
  const [h, setH] = useState(() => location.hash)
  useEffect(() => {
    const f = () => setH(location.hash)
    addEventListener('hashchange', f)
    return () => removeEventListener('hashchange', f)
  }, [])
  return h
}

export function App() {
  const hash = useHash()
  const s = useStore()
  if (!s.authReady) return <div className="boot">…</div>

  const w = /^#\/w\/(.+)$/.exec(hash)
  const v = /^#\/v\/(.+)$/.exec(hash)
  return (
    <>
      {w ? <Workspace id={w[1]} /> : v ? <Viewer id={v[1]} /> : <Home />}
      {/* one prompt/toast layer for every route */}
      <Dialogs />
    </>
  )
}

/* ------------------------------------------------------------------- home */

function Home() {
  const s = useStore()
  const [top, setTop] = useState<World[]>([])
  const [recent, setRecent] = useState<World[]>([])
  const [mine, setMine] = useState<World[]>([])
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    listWorlds()
      .then(({ top, recent }) => {
        setTop(top)
        setRecent(recent)
      })
      .catch(() => {})
  }, [])
  useEffect(() => {
    myWorlds().then(setMine).catch(() => {})
  }, [s.uid])

  async function make(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true)
    try {
      const id = await createWorld(name.trim())
      location.hash = `#/w/${id}`
    } catch (err: any) {
      notify(err.message, true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="home">
      <header className="topbar">
        <div className="brand">
          NEBULON<span>◦</span>
        </div>
        <Auth />
      </header>

      <section className="split">
        <div className="panel notice">
          <h2>Dispatches</h2>
          <ul>
            <li>
              <b>MVP live.</b> Timeline, map and wiki share one clock — drag the year slider and
              watch all three move.
            </li>
            <li>
              <b>Co-creator.</b> The AI proposes; you accept. It can never overwrite your canon.
            </li>
            <li>
              <b>Keys.</b> <kbd>Shift</kbd>+<kbd>←→</kbd> cycle pages, <kbd>Alt</kbd>+<kbd>←→</kbd>{' '}
              pin a panel, <kbd>⌘Z</kbd> undo 50 deep.
            </li>
          </ul>
        </div>
        <div className="panel ranked">
          <h2>Most visited</h2>
          <div className="rankrow">
            {top.length === 0 && <p className="dim">No public worlds yet. Be the first.</p>}
            {top.map((w, i) => (
              <a className="rank" key={w.id} href={`#/v/${w.id}`}>
                <span className="num">{i + 1}</span>
                <b>{w.name}</b>
                <span className="dim">{w.blurb || 'No description'}</span>
                <span className="views">{w.views || 0} visits</span>
              </a>
            ))}
          </div>
        </div>
      </section>

      <section className="grids">
        {s.uid && (
          <>
            <div className="gridhead">
              <h2>Your worlds</h2>
              <form onSubmit={make} className="newworld">
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Name a new world…"
                />
                <button disabled={busy}>Create</button>
              </form>
            </div>
            <div className="grid">
              {mine.map((w) => (
                <div className="card" key={w.id}>
                  <a href={`#/w/${w.id}`}>
                    <b>{w.name}</b>
                    <span className="dim">{w.blurb || 'No description'}</span>
                  </a>
                  <div className="cardfoot">
                    <span className="dim">{w.pub ? 'public' : 'private'}</span>
                    <button
                      className="ghost"
                      onClick={async () => {
                        const ok = await confirmAsk(
                          `Delete "${w.name}"?`,
                          'Its documents, map and guestbook go with it. This cannot be undone.',
                          'Delete world'
                        )
                        if (!ok) return
                        try {
                          await destroyWorld(w.id)
                          setMine(await myWorlds())
                          notify(`"${w.name}" deleted.`)
                        } catch (e: any) {
                          notify(e?.message || 'delete failed', true)
                        }
                      }}
                    >
                      delete
                    </button>
                  </div>
                </div>
              ))}
              {!mine.length && <p className="dim">Nothing yet — name one above.</p>}
            </div>
          </>
        )}

        <div className="gridhead">
          <h2>Explore</h2>
        </div>
        <div className="grid">
          {recent.map((w) => (
            <a className="card" key={w.id} href={`#/v/${w.id}`}>
              <b>{w.name}</b>
              <span className="dim">{w.blurb || 'No description'}</span>
              <span className="views">{w.views || 0} visits</span>
            </a>
          ))}
          {!recent.length && <p className="dim">The commons is empty. Publish a world.</p>}
        </div>
      </section>
    </div>
  )
}

function Auth() {
  const s = useStore()
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')

  if (s.uid)
    return (
      <div className="auth">
        <span className="dim">{s.email || 'guest'}</span>
        <button className="ghost" onClick={() => signOut(auth)}>
          sign out
        </button>
      </div>
    )

  async function go(mode: 'in' | 'up') {
    setErr('')
    try {
      if (mode === 'up') await createUserWithEmailAndPassword(auth, email, pw)
      else await signInWithEmailAndPassword(auth, email, pw)
    } catch (e: any) {
      setErr(String(e.code || e.message).replace('auth/', ''))
    }
  }

  return (
    <form className="auth" onSubmit={(e) => (e.preventDefault(), go('in'))}>
      <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="email" />
      <input
        type="password"
        value={pw}
        onChange={(e) => setPw(e.target.value)}
        placeholder="password"
      />
      <button>sign in</button>
      <button type="button" className="ghost" onClick={() => go('up')}>
        register
      </button>
      {err && <span className="bad">{err}</span>}
    </form>
  )
}
