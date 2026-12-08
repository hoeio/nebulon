/**
 * The whole HTTP API. Mounted by server/main.ts in production and by
 * vite.config.ts in dev. Returns false when the request isn't an API call.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { AiError, askGemini } from './ai.ts'
import { deleteWorld, listWorlds, readWorld, writeWorld } from './files.ts'
import { normalizeWorld } from '../src/lib/world.ts'

const MAX_BODY = 50 * 1024 * 1024

const send = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function readJson(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of req) {
    size += c.length
    if (size > MAX_BODY) throw Object.assign(new Error('request too large'), { status: 413 })
    chunks.push(c)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw Object.assign(new Error('body is not JSON'), { status: 400 })
  }
}

/**
 * Any web page the user visits can fire requests at localhost. Two guards:
 * the Host must be local (defeats DNS rebinding), and writes must be JSON
 * (a cross-origin JSON request needs a CORS preflight we never grant).
 */
const LOCAL = ['localhost', '127.0.0.1', '[::1]']
function trusted(req: IncomingMessage) {
  const host = (req.headers.host ?? '').replace(/:\d+$/, '')
  if (!LOCAL.includes(host)) return false
  // Belt and braces: browsers say where a request came from; refuse other sites outright.
  const origin = req.headers.origin
  if (origin && origin !== 'null') {
    try {
      if (!LOCAL.includes(new URL(origin).hostname)) return false
    } catch {
      return false
    }
  }
  if (req.method === 'GET' || req.method === 'DELETE') return true
  return (req.headers['content-type'] ?? '').startsWith('application/json')
}

export async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://local')
  if (!url.pathname.startsWith('/api/')) return false
  if (!trusted(req)) return send(res, 403, { error: 'forbidden' }), true
  const m = url.pathname.match(/^\/api\/worlds\/([^/]+)$/)
  try {
    if (url.pathname === '/api/status' && req.method === 'GET') {
      send(res, 200, { ai: !!process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL ?? 'gemini-2.5-flash' })
    } else if (url.pathname === '/api/worlds' && req.method === 'GET') {
      send(res, 200, await listWorlds())
    } else if (m && req.method === 'GET') {
      const w = await readWorld(m[1])
      w ? send(res, 200, w) : send(res, 404, { error: 'no such world' })
    } else if (m && req.method === 'PUT') {
      const w = await readJson(req)
      if (w?.id !== m[1]) return send(res, 400, { error: 'id mismatch' }), true
      const base = req.headers['x-nebulon-base']
      await writeWorld(w, base === undefined ? undefined : Number(base))
      send(res, 200, { ok: true })
    } else if (m && req.method === 'DELETE') {
      await deleteWorld(m[1])
      send(res, 200, { ok: true })
    } else if (url.pathname === '/api/ai' && req.method === 'POST') {
      const { world, year, messages } = await readJson(req)
      if (!Array.isArray(messages)) return send(res, 400, { error: 'messages must be a list' }), true
      send(res, 200, await askGemini(normalizeWorld(world, 'request'), Number(year) || 0, messages))
    } else {
      send(res, 404, { error: 'not found' })
    }
  } catch (e: any) {
    const status = e instanceof AiError ? e.status : (e.status ?? 500)
    if (status >= 500) console.error(e)
    send(res, status, { error: e.message })
  }
  return true
}
