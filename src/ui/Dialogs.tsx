import { useEffect, useRef, useState } from 'react'
import { closeDialog, useStore } from '../state.ts'

/** The app's only modal. Replaces alert/confirm/prompt with an awaitable value. */
export function Dialogs() {
  const { dialog, toasts } = useStore()
  return (
    <>
      {dialog && <Dialog key={dialog.title + (dialog.fields?.length ?? 0)} />}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={t.bad ? 'toast bad' : 'toast'}>
            {t.text}
          </div>
        ))}
      </div>
    </>
  )
}

function Dialog() {
  const d = useStore().dialog!
  const [vals, setVals] = useState<Record<string, string>>(() =>
    Object.fromEntries((d.fields ?? []).map((f) => [f.key, f.value ?? '']))
  )
  const ref = useRef<HTMLFormElement>(null)
  useEffect(() => {
    const first = ref.current?.querySelector<HTMLElement>('input, textarea, select, button.primary')
    first?.focus()
  }, [])
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && closeDialog(null)}>
      <form
        ref={ref}
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label={d.title}
        onSubmit={(e) => {
          e.preventDefault()
          closeDialog(vals)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            closeDialog(null)
          }
        }}
      >
        <h2>{d.title}</h2>
        {d.message && <p className="dialog-msg">{d.message}</p>}
        {d.fields?.map((f) => (
          <label key={f.key} className="field">
            <span>{f.label}</span>
            {f.type === 'select' ? (
              <select value={vals[f.key]} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })}>
                {f.options!.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : f.type === 'textarea' ? (
              <textarea rows={5} value={vals[f.key]} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })} />
            ) : (
              <input
                type={f.type === 'number' ? 'number' : 'text'}
                value={vals[f.key]}
                onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })}
              />
            )}
          </label>
        ))}
        <div className="dialog-actions">
          <button type="button" className="ghost" onClick={() => closeDialog(null)}>
            취소
          </button>
          <button type="submit" className={d.danger ? 'primary danger' : 'primary'}>
            {d.ok ?? '확인'}
          </button>
        </div>
      </form>
    </div>
  )
}
