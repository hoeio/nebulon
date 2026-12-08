/**
 * The co-creator reads and proposes. Each proposal is a card with a diff and
 * two buttons; nothing touches the world until Accept.
 */
import { diffLines } from 'diff'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Proposal, World } from '../lib/types.ts'
import { clearChat, confirmAsk, describe, followLink, resolveProposal, sendToAI, useStore } from '../state.ts'
import { md, onLinkClick } from './md.ts'

const STARTERS = [
  '이 세계에서 아직 이름 없는 곳을 하나 제안해 줘',
  '지금 연도에 일어날 법한 사건을 만들어 줘',
  '빈 문서들 중 하나를 채워 줘',
]

export function CoCreator() {
  const { chat, thinking, ai, world } = useStore()
  const w = world!
  const [draft, setDraft] = useState('')
  const log = useRef<HTMLDivElement>(null)
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight, behavior: 'smooth' })
  }, [chat.length, thinking])

  const send = (text: string) => {
    if (!text.trim()) return
    sendToAI(text)
    setDraft('')
  }

  if (ai && !ai.on)
    return (
      <div className="pane scroll pad">
        <h2 className="ai-title">공동 창작이 꺼져 있습니다</h2>
        <p>공동 창작은 Gemini로 세계를 읽고 변경을 <em>제안</em>합니다. 제안은 수락하기 전까지 아무것도 바꾸지 않습니다.</p>
        <p>켜려면 서버를 키와 함께 다시 시작하세요.</p>
        <pre className="code">GEMINI_API_KEY=… npm start</pre>
        <p className="muted small">키는 서버만 읽습니다. 브라우저나 세계 파일에는 저장되지 않습니다.</p>
      </div>
    )

  return (
    <div className="pane co">
      <div className="scroll co-log" ref={log}>
        {chat.length === 0 && (
          <div className="co-empty">
            <p>
              <strong>{w.name}</strong>의 지도, 연표, 문서를 읽고 <span className="num">{w.year}</span>년을 기준으로 답합니다. 바꾸자고 하면 제안 카드를 만들고, 수락한 것만 세계에 들어갑니다.
            </p>
            <div className="followups">
              {STARTERS.map((s) => (
                <button key={s} className="chip-btn" onClick={() => send(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {chat.map((m, i) =>
          m.role === 'user' ? (
            <div key={i} className="msg user">
              {m.text}
            </div>
          ) : (
            <div key={i} className={`msg model${m.error ? ' error' : ''}`}>
              <div className="prose small" onClick={(e) => onLinkClick(e, followLink)} dangerouslySetInnerHTML={{ __html: md(m.text, w.docs) }} />
              {m.proposals?.map((p, j) => (
                <ProposalCard key={j} p={p} w={w} onAccept={() => resolveProposal(i, j, true)} onReject={() => resolveProposal(i, j, false)} />
              ))}
              {i === chat.length - 1 && !!m.followups?.length && (
                <div className="followups">
                  {m.followups.map((f) => (
                    <button key={f} className="chip-btn" onClick={() => send(f)}>
                      {f}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        )}
        {thinking && <div className="msg model thinking">세계를 읽는 중…</div>}
      </div>
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault()
          send(draft)
        }}
      >
        <textarea
          rows={2}
          value={draft}
          placeholder={`${w.year}년의 이 세계에 대해 묻거나 부탁하세요`}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send(draft)
            }
          }}
          aria-label="공동 창작에게 보낼 메시지"
        />
        <div className="composer-bar">
          {chat.length > 0 && (
            <button type="button" className="ghost small" onClick={async () => (await confirmAsk('대화 지우기', '이 세계의 대화 기록을 지웁니다. 세계 자체는 바뀌지 않습니다.', '지우기')) && clearChat()}>
              대화 지우기
            </button>
          )}
          <span className="spacer" />
          <button type="submit" className="primary small" disabled={thinking || !draft.trim()}>
            보내기
          </button>
        </div>
      </form>
    </div>
  )
}

function ProposalCard({ p, w, onAccept, onReject }: { p: Proposal; w: World; onAccept: () => void; onReject: () => void }) {
  const [open, setOpen] = useState(p.op === 'updateDoc')
  const old = p.op === 'updateDoc' ? (w.docs.find((d) => d.id === p.docId)?.body ?? '') : ''
  const parts = useMemo(() => (p.op === 'updateDoc' ? diffLines(old, p.body ?? '') : []), [old, p.body, p.op])
  const hasBody = !!p.body?.trim()
  const destructive = p.op === 'deleteDoc' || p.op === 'deleteEnt'
  return (
    <div className={`proposal is-${p.state}${destructive ? ' is-destructive' : ''}`}>
      <div className="proposal-head">
        <span className="proposal-what">{describe(p, w)}</span>
        {p.state !== 'open' && <span className="proposal-state">{p.state === 'accepted' ? '수락함' : '거절함'}</span>}
      </div>
      {p.reason && <p className="proposal-why">{p.reason}</p>}
      {hasBody && (
        <button className="link small" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? '내용 접기' : p.op === 'updateDoc' ? '바뀌는 부분 보기' : '내용 보기'}
        </button>
      )}
      {open && hasBody &&
        (p.op === 'updateDoc' ? (
          <pre className="diff">
            {parts.map((part, i) => (
              <span key={i} className={part.added ? 'add' : part.removed ? 'del' : 'same'}>
                {part.value}
              </span>
            ))}
          </pre>
        ) : (
          <div className="prose small preview" dangerouslySetInnerHTML={{ __html: md(p.body!, w.docs) }} />
        ))}
      {p.state === 'open' && (
        <div className="proposal-actions">
          <button className="ghost small" onClick={onReject}>
            거절
          </button>
          <button className={`primary small${destructive ? ' danger' : ''}`} onClick={onAccept}>
            수락
          </button>
        </div>
      )}
    </div>
  )
}
