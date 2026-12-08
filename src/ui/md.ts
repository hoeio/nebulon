import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { linkify } from '../lib/wiki.ts'
import type { Doc } from '../lib/types.ts'

marked.setOptions({ gfm: true, breaks: false })

/**
 * Markdown -> HTML for user AND model text. DOMPurify is the security
 * boundary here (this goes into dangerouslySetInnerHTML), not decoration.
 */
export const md = (body: string, docs: Doc[] = []) =>
  DOMPurify.sanitize(marked.parse(linkify(body, docs), { async: false }), { ADD_ATTR: ['data-link'] })

/** Click handler for rendered markdown: routes [[links]] instead of navigating. */
export function onLinkClick(e: React.MouseEvent, follow: (title: string) => void) {
  const a = (e.target as HTMLElement).closest('a')
  if (!a) return
  const t = a.getAttribute('data-link')
  if (t) {
    e.preventDefault()
    follow(t)
  } else if (a.getAttribute('href')?.startsWith('http')) {
    a.setAttribute('target', '_blank')
    a.setAttribute('rel', 'noreferrer')
  }
}
