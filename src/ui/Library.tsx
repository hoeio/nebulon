import { useMemo, useRef } from 'react'
import { demoWorld } from '../lib/demo.ts'
import { smoothPath } from '../lib/geo.ts'
import { genTerrain } from '../lib/terrain.ts'
import { blankWorld, createWorld, importWorld, notify, removeWorld, saveNewWorld, useStore } from '../state.ts'
import type { WorldSummary } from '../lib/types.ts'

const ago = (t: number) => {
  const s = (Date.now() - t) / 1000
  if (s < 60) return '방금'
  if (s < 3600) return `${Math.floor(s / 60)}분 전`
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}일 전`
  return new Date(t).toLocaleDateString('ko-KR')
}

export function Library() {
  const { library } = useStore()
  const file = useRef<HTMLInputElement>(null)
  const openDemo = () => saveNewWorld(demoWorld(blankWorld('').id)).catch((e) => notify(e.message, true))

  return (
    <main className="library">
      <Coastlines />
      <section className="lib-intro">
        <h1>Nebulon</h1>
        <p className="lib-lede">
          지도와 연표와 위키가 같은 해를 봅니다. 연도를 옮기면 국경이 움직이고, 그 시대의 문서가 앞으로 나옵니다.
        </p>
        <div className="lib-actions">
          <button className="primary" onClick={createWorld}>
            새 세계 만들기
          </button>
          <button onClick={openDemo}>예시 세계 열어보기</button>
          <button className="ghost" onClick={() => file.current?.click()}>
            파일에서 가져오기
          </button>
          <input
            ref={file}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) importWorld(f)
              e.target.value = ''
            }}
          />
        </div>
        <p className="lib-note">
          세계는 이 컴퓨터의 <code>data/worlds</code> 폴더에 파일 하나씩으로 저장됩니다.
        </p>
      </section>

      <section className="lib-list" aria-label="내 세계">
        <h2>내 세계</h2>
        {!library ? (
          <p className="muted">불러오는 중…</p>
        ) : library.worlds.length === 0 ? (
          <div className="lib-empty">
            <p>아직 세계가 없습니다.</p>
            <p className="muted">예시 세계를 열어 연도 막대를 끌어보면 무엇을 하는 도구인지 바로 보입니다.</p>
          </div>
        ) : (
          <ul>
            {library.worlds.map((w) => (
              <WorldRow key={w.id} w={w} />
            ))}
          </ul>
        )}
        {library?.broken.length ? (
          <p className="lib-broken">
            읽을 수 없는 파일: {library.broken.join(', ')} — JSON이 손상되었습니다. 파일을 고치거나 다른 곳으로 옮기면 사라집니다.
          </p>
        ) : null}
      </section>
    </main>
  )
}

function WorldRow({ w }: { w: WorldSummary }) {
  return (
    <li className="world-row">
      <a href={`#/w/${w.id}`} className="world-link">
        <span className="world-name">{w.name}</span>
        {w.blurb && <span className="world-blurb">{w.blurb}</span>}
        <span className="world-meta">
          <span className="num">
            {w.from}–{w.to}년
          </span>
          <span>문서 {w.docs}</span>
          <span>지도 요소 {w.ents}</span>
          <span>{ago(w.updatedAt)}</span>
        </span>
      </a>
      <div className="row-actions">
        <a className="btn ghost small" href={`/api/worlds/${w.id}`} download={`${w.name}.nebulon.json`}>
          내보내기
        </a>
        <button className="ghost small danger-text" onClick={() => removeWorld(w)}>
          삭제
        </button>
      </div>
    </li>
  )
}

/** A different continent each day, drawn as line art behind the library. */
function Coastlines() {
  const shapes = useMemo(() => {
    const seed = Math.floor(Date.now() / 86_400_000)
    return genTerrain(seed, 1600, 1000).filter((s) => s.kind === 'land' || s.kind === 'mountain' || s.kind === 'lake')
  }, [])
  return (
    <svg className="lib-coast" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {shapes.map((s, i) =>
        s.kind === 'land' ? (
          <g key={i}>
            {[34, 22, 12].map((sw) => (
              <path key={sw} d={smoothPath(s.points)} className="coast-ring" strokeWidth={sw} />
            ))}
            <path d={smoothPath(s.points)} className="coast-line" />
          </g>
        ) : (
          <path key={i} d={smoothPath(s.points)} className="coast-detail" />
        )
      )}
    </svg>
  )
}
