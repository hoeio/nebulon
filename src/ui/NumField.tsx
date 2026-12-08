import { useEffect, useRef, useState } from 'react'

/**
 * A number you can actually type. Editing is free-form text; the value is
 * committed on Enter or blur, where the caller may clamp it. Committing per
 * keystroke made "600" impossible to reach when "6" clamped up to the minimum.
 */
export function NumField({ value, onCommit, label, className = 'num' }: { value: number; onCommit: (n: number) => void; label: string; className?: string }) {
  const [text, setText] = useState(String(value))
  const [editing, setEditing] = useState(false)
  const cancelled = useRef(false)
  useEffect(() => {
    if (!editing) setText(String(value))
  }, [value, editing])
  const commit = () => {
    setEditing(false)
    if (cancelled.current) {
      cancelled.current = false
      return setText(String(value))
    }
    const n = Math.round(Number(text))
    if (text.trim() !== '' && Number.isFinite(n) && n !== value) onCommit(n)
    else setText(String(value))
  }
  return (
    <input
      type="text"
      inputMode="numeric"
      className={className}
      value={text}
      aria-label={label}
      onFocus={() => setEditing(true)}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.target as HTMLInputElement).blur()
        if (e.key === 'Escape') {
          e.stopPropagation()
          cancelled.current = true
          ;(e.target as HTMLInputElement).blur()
        }
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault()
          const n = Math.round(Number(text) || value) + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1)
          setText(String(n))
          onCommit(n)
        }
      }}
    />
  )
}
