/**
 * A small static server that behaves like GitHub Pages for a project site,
 * for the sub-path smoke suite (playwright.pages.config.ts). Run with
 * `node e2e/pages/server.ts` after building into dist-pages.
 *
 * What it imitates:
 * - the site lives under the prefix; the prefix without its slash is
 *   redirected to it (301), as Pages does;
 * - a file that exists is served with status 200, a directory serves its
 *   index.html;
 * - anything else under the prefix, including an address that cannot be
 *   decoded, is answered with the site's 404.html and status 404: Pages has
 *   no rewrite rules;
 * - every response says `Cache-Control: max-age=600`, the lifetime Pages
 *   gives everything; no other header is sent (no CSP, no Referrer-Policy);
 * - anything outside the prefix gets a bare 404, as another site would.
 *
 * It does not imitate Pages' CDN, compression or HTTPS.
 */
import { createReadStream, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { PAGES_OUT_DIR, PAGES_PORT, PAGES_PREFIX } from './site.ts'

const root = resolve(process.argv[2] ?? PAGES_OUT_DIR)
const port = Number(process.argv[3] ?? PAGES_PORT)
const prefix = PAGES_PREFIX

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
}

function fileAt(path: string): string | null {
  try {
    const stats = statSync(path)
    if (stats.isFile()) return path
    if (stats.isDirectory()) {
      const index = resolve(path, 'index.html')
      return statSync(index).isFile() ? index : null
    }
  } catch {
    // Missing: the caller answers 404.
  }
  return null
}

createServer((req, res) => {
  const pathname = new URL(req.url ?? '/', 'http://localhost').pathname
  const send = (status: number, file: string | null, headers: Record<string, string> = {}) => {
    res.writeHead(status, {
      'Cache-Control': 'max-age=600',
      ...(file ? { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' } : {}),
      ...headers,
    })
    if (!file || req.method === 'HEAD') {
      res.end(file ? undefined : 'Not found')
      return
    }
    createReadStream(file).pipe(res)
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, null)
  if (`${pathname}/` === prefix) return send(301, null, { Location: prefix })
  if (!pathname.startsWith(prefix)) return send(404, null)

  const notFound = () => send(404, resolve(root, '404.html'))
  let rel: string
  try {
    rel = decodeURIComponent(pathname.slice(prefix.length))
  } catch {
    return notFound()
  }
  const target = resolve(root, rel)
  if (target !== root && !target.startsWith(root + sep)) return notFound()
  const file = fileAt(target)
  return file ? send(200, file) : notFound()
}).listen(port, 'localhost', () => {
  console.log(`GitHub Pages imitation: http://localhost:${port}${prefix} serves ${root}`)
})
