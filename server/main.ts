/** `npm start`: API + the built app on http://localhost:4317, bound to this machine only. */
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { handle } from './api.ts'
import { dataDir } from './files.ts'

const PORT = Number(process.env.PORT ?? 4317)
const DIST = fileURLToPath(new URL('../dist', import.meta.url))
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json',
}

async function serveStatic(path: string, res: import('node:http').ServerResponse) {
  let decoded: string
  try {
    decoded = decodeURIComponent(path)
  } catch {
    return void res.writeHead(400).end('bad path')
  }
  const rel = normalize(decoded).replace(/^(\.\.[/\\])+/, '')
  let p = join(DIST, rel)
  if (!p.startsWith(DIST) || !(await stat(p).then((s) => s.isFile(), () => false))) p = join(DIST, 'index.html')
  const body = await readFile(p)
  res.writeHead(200, {
    'content-type': TYPES[extname(p)] ?? 'application/octet-stream',
    'cache-control': p.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  })
  res.end(body)
}

createServer(async (req, res) => {
  try {
    if (!(await handle(req, res))) await serveStatic(new URL(req.url ?? '/', 'http://local').pathname, res)
  } catch (e) {
    console.error(e)
    res.writeHead(500).end('Nebulon could not serve this request. Was `npm run build` run?')
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`\n  Nebulon  http://localhost:${PORT}`)
  console.log(`  worlds   ${dataDir()}`)
  console.log(`  ai       ${process.env.GEMINI_API_KEY ? 'on' : 'off — set GEMINI_API_KEY to enable the co-creator'}\n`)
})
