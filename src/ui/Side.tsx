import { useEffect, useMemo, useRef, useState } from 'react'
import { alive, chainOf, stateAt } from '../lib/geo.ts'
import { backlinks, excerpt, nearYear, rankDocs } from '../lib/wiki.ts'
import { PLACE_KINDS } from '../lib/types.ts'
import type { Doc, Ent, World } from '../lib/types.ts'
import {
  attachDoc, followLink, kindWord, newDoc, openDoc, openEnt, patchDoc, patchEnt, removeDoc, removeEnt, removeKey, renameEnt,
  set, setYear, trackMovement, typeWord, useStore,
} from '../state.ts'
import { CoCreator } from './CoCreator.tsx'
import { focusMap } from './MapStage.tsx'
import { md, onLinkClick } from './md.ts'

export function Side() {
  const { tab, page, world } = useStore()
  const w = world!
  const tabs: [typeof tab, string][] = [['year', '이 시대'], ['index', '문서'], ['ai', '공동 창작']]
  return (
    <aside className="side">
      {page ? (
        <PageView key={page.kind + page.id} />
      ) : (
        <>
          <nav className="tabs" role="tablist">
            {tabs.map(([k, label]) => (
              <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => set({ tab: k })}>
                {label}
                {k === 'index' && <span className="count">{w.docs.filter((d) => !d.stub).length}</span>}
              </button>
            ))}
          </nav>
          {tab === 'year' && <ThisYear />}
          {tab === 'index' && <Index />}
          {tab === 'ai' && <CoCreator />}
        </>
      )}
    </aside>
  )
}

/** Jump to an entity: open its page and point the map at it. */
export function goEnt(e: Ent, w: World) {
  openEnt(e.id)
  const s = stateAt(e, w.year)
  if (s.x != null) focusMap(s.x, s.y!)
  else if (s.points?.length) {
    const xs = s.points.map((p) => p[0]), ys = s.points.map((p) => p[1])
    focusMap((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2)
  }
}

/* ------------------------------------------------------------- this year */

function ThisYear() {
  const w = useStore().world!
  const win = Math.max(10, Math.round((w.to - w.from) / 20))
  const factions = w.ents.filter((e) => e.type === 'faction' && alive(e, w.year))
  const people = w.ents.filter((e) => e.type === 'person' && alive(e, w.year))
  const events = w.ents
    .filter((e) => e.type === 'event' && Math.abs(e.start - w.year) <= win * 2)
    .sort((a, b) => a.start - b.start)
  const docs = nearYear(w.docs, w.ents, w.year, win).filter((d) => !w.ents.some((e) => e.docId === d.id && (e.type === 'faction' || e.type === 'person' || e.type === 'event')))
  const empty = !factions.length && !people.length && !events.length && !docs.length
  const rel = (y: number) => (y === w.year ? '올해' : y < w.year ? `${w.year - y}년 전` : `${y - w.year}년 후`)

  return (
    <div className="pane scroll">
      <header className="era-head">
        <h2 className="num">{w.year}년</h2>
        <p>{empty ? '이 해에는 아직 기록된 것이 없습니다.' : `세력 ${factions.length}곳과 인물 ${people.length}명이 있고, 가까운 사건이 ${events.length}건 있습니다.`}</p>
      </header>

      {empty && (
        <div className="empty-hint">
          <p>왼쪽 도구로 세력을 그리거나 장소를 놓으면 이 해에 존재하는 것으로 기록됩니다.</p>
          <p>
            <kbd>[</kbd> <kbd>]</kbd> 로 한 해씩, <kbd>⇧</kbd>를 함께 누르면 10년씩 움직입니다.
          </p>
        </div>
      )}

      {events.length > 0 && (
        <section className="group">
          <h3>사건</h3>
          {events.map((e) => (
            <button key={e.id} className={`row event-row${e.start === w.year ? ' is-now' : ''}`} onClick={() => (setYear(e.start), goEnt(e, w))}>
              <span className="row-glyph event-glyph" aria-hidden="true">◆</span>
              <span className="row-main">{e.name}</span>
              <span className="row-aside num">{rel(e.start)}</span>
            </button>
          ))}
        </section>
      )}

      {factions.length > 0 && (
        <section className="group">
          <h3>세력</h3>
          {factions.map((f) => (
            <button key={f.id} className="row" onClick={() => goEnt(f, w)}>
              <span className="chip" style={{ background: f.color }} aria-hidden="true" />
              <span className="row-main">{f.name}</span>
              <span className="row-aside num">
                {f.start}–{f.end}
              </span>
            </button>
          ))}
        </section>
      )}

      {people.length > 0 && (
        <section className="group">
          <h3>살아 있는 인물</h3>
          {people.map((p) => (
            <button key={p.id} className="row" onClick={() => goEnt(p, w)}>
              <span className="row-glyph" aria-hidden="true">○</span>
              <span className="row-main">{p.name}</span>
              <span className="row-aside num">{w.year - p.start}세</span>
            </button>
          ))}
        </section>
      )}

      {docs.length > 0 && (
        <section className="group">
          <h3>이 무렵의 문서</h3>
          {docs.slice(0, 30).map((d) => (
            <DocRow key={d.id} d={d} aside={rel(d.year)} />
          ))}
        </section>
      )}
    </div>
  )
}

function DocRow({ d, aside }: { d: Doc; aside?: string }) {
  return (
    <button className={`row doc-row${d.stub ? ' is-stub' : ''}`} onClick={() => openDoc(d.id)}>
      <span className="row-main">
        <span className="doc-title">{d.title}</span>
        <span className="doc-excerpt">{d.stub ? '빈 문서' : excerpt(d.body) || '내용 없음'}</span>
      </span>
      <span className="row-aside num">{aside ?? `${d.year}년`}</span>
    </button>
  )
}

/* ----------------------------------------------------------------- index */

function Index() {
  const w = useStore().world!
  const [q, setQ] = useState('')
  const [showStubs, setShowStubs] = useState(false)
  const list = useMemo(() => rankDocs(w.docs, q), [w.docs, q])
  const real = list.filter((d) => !d.stub)
  const stubs = list.filter((d) => d.stub)
  return (
    <div className="pane">
      <div className="index-bar">
        <input type="search" placeholder="문서 검색" value={q} onChange={(e) => setQ(e.target.value)} aria-label="문서 검색" />
        <button onClick={() => newDoc(q.trim() || undefined)}>새 문서</button>
      </div>
      <div className="scroll">
        {real.map((d) => (
          <DocRow key={d.id} d={d} />
        ))}
        {!real.length && <p className="muted pad">{q ? `“${q}”가 들어간 문서가 없습니다.` : '아직 문서가 없습니다.'}</p>}
        {stubs.length > 0 && (
          <>
            <button className="stub-toggle" onClick={() => setShowStubs(!showStubs)} aria-expanded={showStubs}>
              {showStubs ? '빈 문서 숨기기' : `지도에서 생긴 빈 문서 ${stubs.length}개`}
            </button>
            {showStubs && stubs.map((d) => <DocRow key={d.id} d={d} />)}
          </>
        )}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------ page view */

function PageView() {
  const { page, world } = useStore()
  const w = world!
  const ent = page!.kind === 'ent' ? w.ents.find((e) => e.id === page!.id) : w.ents.find((e) => e.docId === page!.id)
  const doc = page!.kind === 'doc' ? w.docs.find((d) => d.id === page!.id) : w.docs.find((d) => d.id === ent?.docId)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target as HTMLElement).closest('input, textarea, select')) set({ page: null })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  if (!ent && !doc) return null
  return (
    <div className="pane page">
      <div className="page-bar">
        <button className="ghost small" onClick={() => set({ page: null })}>
          ← 목록
        </button>
        {ent && <span className="page-kind">{ent.type === 'place' ? kindWord(ent.kind) || '장소' : ent.type === 'terrain' ? '지형' : typeWord(ent.type)}</span>}
      </div>
      <div className="scroll">
        {ent && <Inspector e={ent} w={w} />}
        {doc ? <DocView key={doc.id} d={doc} w={w} owner={ent} /> : ent && ent.type !== 'terrain' && ent.type !== 'route' && <MakePage e={ent} />}
      </div>
    </div>
  )
}

function MakePage({ e }: { e: Ent }) {
  return (
    <div className="pad">
      <button onClick={() => attachDoc(e.id)}>이 {typeWord(e.type)}의 문서 만들기</button>
    </div>
  )
}

/* ------------------------------------------------------------- inspector */

function Inspector({ e, w }: { e: Ent; w: World }) {
  const factions = w.ents.filter((f) => f.type === 'faction' && f.id !== e.id)
  const chain = chainOf(w.ents.filter((x) => x.type === 'faction'), e.type === 'faction' ? e.parentId : e.factionId)
  const s = stateAt(e, w.year)
  const isPin = e.type === 'place' || e.type === 'person' || e.type === 'event'
  const here = alive(e, w.year)
  const num = (v: string, fallback: number) => (Number.isFinite(Number(v)) && v !== '' ? Math.round(Number(v)) : fallback)
  const routeEnds = e.type === 'route' ? [w.ents.find((x) => x.id === e.from), w.ents.find((x) => x.id === e.to)] : []

  return (
    <section className="inspector">
      {e.type !== 'terrain' && e.type !== 'route' && (
        <input className="ent-name" value={e.name ?? ''} onChange={(ev) => renameEnt(e.id, ev.target.value)} aria-label="이름" />
      )}
      {e.type === 'route' && (
        <h2 className="ent-name static">
          {routeEnds[0]?.name} — {routeEnds[1]?.name}
        </h2>
      )}
      {chain.length > 0 && (
        <p className="chain">
          {chain.map((f, i) => (
            <span key={f.id}>
              {i > 0 && <span className="chain-sep"> › </span>}
              <button className="link" onClick={() => goEnt(f, w)}>
                <span className="chip" style={{ background: f.color }} />
                {f.name}
              </button>
            </span>
          ))}
        </p>
      )}
      {!here && (
        <p className="not-now">
          {w.year}년에는 존재하지 않습니다.{' '}
          <button className="link" onClick={() => setYear(e.start)}>
            {e.start}년으로 이동
          </button>
        </p>
      )}

      <div className="props">
        {e.type === 'event' ? (
          <label>
            <span>연도</span>
            <input type="number" className="num" value={e.start} onChange={(ev) => { const y = num(ev.target.value, e.start); patchEnt(e.id, { start: y, end: y }, `연도 ${e.id}`) }} />
          </label>
        ) : (
          <>
            <label>
              <span>{e.type === 'person' ? '태어남' : '시작'}</span>
              <input type="number" className="num" value={e.start} onChange={(ev) => patchEnt(e.id, { start: Math.min(num(ev.target.value, e.start), e.end) }, `시작 ${e.id}`)} />
            </label>
            <label>
              <span>{e.type === 'person' ? '죽음' : '끝'}</span>
              <input type="number" className="num" value={e.end} onChange={(ev) => patchEnt(e.id, { end: Math.max(num(ev.target.value, e.end), e.start) }, `끝 ${e.id}`)} />
            </label>
          </>
        )}
        {e.type === 'place' && (
          <label>
            <span>종류</span>
            <select value={e.kind ?? 'town'} onChange={(ev) => patchEnt(e.id, { kind: ev.target.value }, '종류 바꾸기')}>
              {Object.entries(PLACE_KINDS).map(([k]) => (
                <option key={k} value={k}>
                  {kindWord(k)}
                </option>
              ))}
            </select>
          </label>
        )}
        {(e.type === 'place' || e.type === 'person') && (
          <label>
            <span>소속</span>
            <select value={e.factionId ?? ''} onChange={(ev) => patchEnt(e.id, { factionId: ev.target.value || undefined }, '소속 바꾸기')}>
              <option value="">없음</option>
              {factions.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {e.type === 'faction' && (
          <>
            <label>
              <span>상위 세력</span>
              <select value={e.parentId ?? ''} onChange={(ev) => patchEnt(e.id, { parentId: ev.target.value || undefined }, '상위 세력 바꾸기')}>
                <option value="">없음</option>
                {factions.filter((f) => !chainOf(w.ents, f.id).some((c) => c.id === e.id)).map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>색</span>
              <input type="color" value={e.color ?? '#999999'} onChange={(ev) => patchEnt(e.id, { color: ev.target.value }, `색 ${e.id}`)} />
            </label>
          </>
        )}
      </div>

      {(e.type === 'faction' || e.type === 'place' || e.type === 'person') && (
        <div className="eras">
          <div className="eras-head">
            <h3>시대별 기록</h3>
            {e.type === 'faction' ? (
              <button className="small" onClick={() => set({ redraw: e.id, tool: 'select' })} disabled={!here}>
                {w.year}년 영토 다시 그리기
              </button>
            ) : (
              <label className="toggle">
                <input type="checkbox" checked={!!e.keys?.length} onChange={(ev) => trackMovement(e.id, ev.target.checked)} />
                <span>이동 기록</span>
              </label>
            )}
          </div>
          {e.keys?.length ? (
            <ol className="era-list">
              {e.keys.map((k) => (
                <li key={k.year} className={k.year === w.year ? 'is-now' : ''}>
                  <button className="link num" onClick={() => setYear(k.year)}>
                    {k.year}년
                  </button>
                  <span className="muted">{k.points ? '영토' : '위치'}</span>
                  <button className="ghost small" aria-label={`${k.year}년 기록 삭제`} onClick={() => removeKey(e.id, k.year)}>
                    ×
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p className="muted small">
              {e.type === 'faction'
                ? '영토가 시대마다 같습니다. 연도를 옮기고 다시 그리면 그 사이가 부드럽게 변합니다.'
                : '위치가 고정되어 있습니다. 이동 기록을 켜고 연도마다 핀을 끌어 옮기세요.'}
            </p>
          )}
        </div>
      )}

      <div className="inspector-actions">
        {isPin && s.x != null && (
          <button className="ghost small" onClick={() => focusMap(s.x!, s.y!)}>
            지도에서 보기
          </button>
        )}
        <button className="ghost small danger-text" onClick={() => removeEnt(e.id)}>
          지도에서 삭제
        </button>
      </div>
    </section>
  )
}

/* -------------------------------------------------------------- document */

function DocView({ d, w, owner }: { d: Doc; w: World; owner?: Ent }) {
  const [editing, setEditing] = useState(!d.body)
  const area = useRef<HTMLTextAreaElement>(null)
  const html = useMemo(() => md(d.body, w.docs), [d.body, w.docs])
  const refs = useMemo(() => backlinks(w.docs, d.title).filter((x) => x.id !== d.id), [w.docs, d.title, d.id])
  useEffect(() => {
    if (editing) area.current?.focus()
  }, [editing])

  return (
    <article className="doc">
      <header className="doc-head">
        {owner ? (
          <h3 className="doc-section">문서</h3>
        ) : (
          <input className="doc-title-input" value={d.title} onChange={(e) => patchDoc(d.id, { title: e.target.value }, `제목 ${d.id}`)} aria-label="제목" />
        )}
        <div className="doc-meta">
          <label className="doc-year">
            <input type="number" className="num" value={d.year} onChange={(e) => patchDoc(d.id, { year: Math.round(Number(e.target.value) || 0) }, `연도 ${d.id}`)} aria-label="문서 연도" />
            <span>년</span>
          </label>
          <button className="link small" onClick={() => setYear(d.year)}>
            이 해로 이동
          </button>
          <span className="spacer" />
          <button className="ghost small" onClick={() => setEditing(!editing)} aria-pressed={editing}>
            {editing ? '완료' : '편집'}
          </button>
          <button className="ghost small danger-text" onClick={() => removeDoc(d.id)}>
            삭제
          </button>
        </div>
      </header>
      {editing ? (
        <textarea
          ref={area}
          className="doc-editor"
          value={d.body}
          placeholder={'마크다운으로 씁니다. [[다른 문서]]처럼 쓰면 링크가 됩니다.'}
          onChange={(e) => patchDoc(d.id, { body: e.target.value }, `본문 ${d.id}`)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              setEditing(false)
            }
          }}
        />
      ) : d.body ? (
        <div className="prose" onClick={(e) => onLinkClick(e, followLink)} onDoubleClick={() => setEditing(true)} dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <button className="empty-doc" onClick={() => setEditing(true)}>
          아직 비어 있습니다. 눌러서 쓰기 시작하거나, 공동 창작에게 초안을 부탁하세요.
        </button>
      )}
      {refs.length > 0 && (
        <footer className="backlinks">
          <h3>이 문서를 언급하는 문서</h3>
          {refs.map((r) => (
            <button key={r.id} className="link" onClick={() => openDoc(r.id)}>
              {r.title}
            </button>
          ))}
        </footer>
      )}
    </article>
  )
}
