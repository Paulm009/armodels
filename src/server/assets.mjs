import { DurableObject } from 'cloudflare:workers'

const CHUNK_BYTES = 1024 * 1024
export const MAX_ASSET_BYTES = 32 * 1024 * 1024
const PUBLIC_PATH = /^\/(?:media|image-targets)\/[A-Za-z0-9][A-Za-z0-9_.-]{0,239}$/
const MIME_TYPES = {
  json: 'application/json',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  mp4: 'video/mp4',
}

export function assetMime(path) {
  return PUBLIC_PATH.test(path) && MIME_TYPES[path.split('.').pop().toLowerCase()] || null
}

function rangeFor(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value)
  if (!match || (!match[1] && !match[2])) return null
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1
  return start >= 0 && start <= end ? [start, end] : null
}

export class MediaFile extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
  }

  async fetch(request) {
    if (request.method === 'PUT') {
      const mime = request.headers.get('Content-Type')
      const bytes = await readLimited(request, MAX_ASSET_BYTES)
      if (!bytes.byteLength) return new Response('Archivo vacío.', { status: 400 })
      const digest = await crypto.subtle.digest('SHA-256', bytes)
      const etag = `"${Buffer.from(digest).toString('hex')}"`
      this.ctx.storage.transactionSync(() => {
        this.sql.exec('CREATE TABLE IF NOT EXISTS file (id INTEGER PRIMARY KEY, size INTEGER, type TEXT, etag TEXT, modified TEXT)')
        this.sql.exec('CREATE TABLE IF NOT EXISTS chunks (part INTEGER PRIMARY KEY, data BLOB NOT NULL)')
        this.sql.exec('DELETE FROM chunks')
        for (let offset = 0; offset < bytes.byteLength; offset += CHUNK_BYTES) {
          this.sql.exec('INSERT INTO chunks VALUES (?, ?)', offset / CHUNK_BYTES, bytes.subarray(offset, offset + CHUNK_BYTES))
        }
        this.sql.exec('INSERT OR REPLACE INTO file VALUES (1, ?, ?, ?, ?)', bytes.byteLength, mime, etag, new Date().toUTCString())
      })
      return new Response(null, { status: 204, headers: { ETag: etag } })
    }
    if (!this.sql.exec("SELECT 1 FROM sqlite_schema WHERE name = 'file' AND type = 'table'").toArray().length) {
      return new Response(null, { status: 404 })
    }
    if (request.method === 'DELETE') {
      this.ctx.storage.transactionSync(() => {
        this.sql.exec('DELETE FROM file')
        this.sql.exec('DELETE FROM chunks')
      })
      return new Response(null, { status: 204 })
    }
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 })
    const file = this.sql.exec('SELECT * FROM file WHERE id = 1').toArray()[0]
    if (!file) return new Response(null, { status: 404 })
    const headers = new Headers({
      'Content-Type': file.type,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=3600',
      'Last-Modified': file.modified,
      ETag: file.etag,
    })
    if (request.headers.get('If-None-Match')?.split(',').some((tag) => tag.trim() === file.etag || tag.trim() === '*')) {
      return new Response(null, { status: 304, headers })
    }
    const range = request.headers.get('Range')
    const validator = request.headers.get('If-Range')
    const requestedRange = range && (!validator || validator === file.etag || validator === file.modified)
    const bounds = requestedRange ? rangeFor(range, file.size) : [0, file.size - 1]
    if (!bounds) {
      headers.set('Content-Range', `bytes */${file.size}`)
      return new Response(null, { status: 416, headers })
    }
    const [start, end] = bounds
    const slices = []
    if (request.method === 'GET') {
      for (const { part, data } of this.sql.exec('SELECT part, data FROM chunks WHERE part BETWEEN ? AND ? ORDER BY part',
        Math.floor(start / CHUNK_BYTES), Math.floor(end / CHUNK_BYTES))) {
        const base = part * CHUNK_BYTES
        const first = Math.max(0, start - base)
        const last = Math.min(data.byteLength, end + 1 - base)
        slices.push(new Uint8Array(data, first, last - first))
      }
    }
    let index = 0
    let stream = null
    if (request.method === 'GET') {
      const { readable, writable } = new FixedLengthStream(end - start + 1)
      const source = new ReadableStream({
        pull(controller) {
          if (index < slices.length) controller.enqueue(slices[index++])
          else controller.close()
        },
      })
      this.ctx.waitUntil(source.pipeTo(writable).catch((err) => {
        if (err?.name !== 'AbortError') console.error(err)
      }))
      stream = readable
    }
    if (requestedRange) headers.set('Content-Range', `bytes ${start}-${end}/${file.size}`)
    headers.set('Content-Length', String(end - start + 1))
    return new Response(stream, { headers, status: requestedRange ? 206 : 200, encodeBody: 'manual' })
  }
}

export async function readLimited(request, limit) {
  const oversized = () => Object.assign(new Error('El archivo supera el límite permitido.'), { statusCode: 413 })
  if (Number(request.headers.get('Content-Length')) > limit) throw oversized()
  const reader = request.body?.getReader()
  if (!reader) return new Uint8Array()
  const pieces = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      throw oversized()
    }
    pieces.push(value)
  }
  return Buffer.concat(pieces, size)
}

export class AssetStore {
  constructor(env, origin) {
    this.env = env
    this.origin = origin
  }

  file(path) {
    return this.env.MEDIA_FILES.getByName(path)
  }

  async serve(request) {
    const path = new URL(request.url).pathname
    if (!assetMime(path) || !['GET', 'HEAD'].includes(request.method)) {
      return new Response(null, { status: 404 })
    }
    const stored = await this.file(path).fetch(request)
    if (stored.status !== 404) return stored
    if (this.env.PRESERVE_PRODUCTION_ASSETS === 'true') return stored
    const bundled = await this.env.ASSETS.fetch(request)
    if (bundled.headers.get('Content-Type')?.startsWith('text/html')) return stored
    return bundled
  }

  async exists(path) {
    if (!assetMime(path)) return false
    return (await this.serve(new Request(new URL(path, this.origin), { method: 'HEAD' }))).ok
  }

  async put(path, buffer, type = assetMime(path)) {
    const mime = assetMime(path)
    if (!mime || type !== mime) throw Object.assign(new Error('Ruta o tipo de archivo no válido.'), { statusCode: 400 })
    const response = await this.file(path).fetch(new URL(path, this.origin), {
      method: 'PUT', body: buffer, headers: { 'Content-Type': type },
    })
    if (!response.ok) throw new Error('No se pudo guardar el archivo.')
    return response.headers.get('ETag')
  }

  remove(path) {
    return this.file(path).fetch(new URL(path, this.origin), { method: 'DELETE' })
  }

  async readTarget(name) {
    const item = await this.env.DB.prepare('SELECT metadata FROM target_assets WHERE name = ?').bind(name).first()
    if (item) return JSON.parse(item.metadata)
    if (this.env.PRESERVE_PRODUCTION_ASSETS === 'true') return null
    const path = `/image-targets/${name}.json`
    if (!assetMime(path)) return null
    const response = await this.env.ASSETS.fetch(new Request(new URL(path, this.origin)))
    return response.ok ? response.json() : null
  }

  async listTargets() {
    const { results } = await this.env.DB.prepare('SELECT metadata, contrast_score FROM target_assets').all()
    const targets = results.map((item) => ({ metadata: JSON.parse(item.metadata), contrastScore: item.contrast_score }))
    if (this.env.PRESERVE_PRODUCTION_ASSETS === 'true') return targets
    const response = await this.env.ASSETS.fetch(new Request(new URL('/bundled-targets.json', this.origin)))
    if (!response.ok) return targets
    const names = new Set(targets.map((entry) => entry.metadata.name))
    const bundled = await response.json()
    return targets.concat(bundled.filter((entry) => !names.has(entry.metadata.name)))
  }

  async registerTarget(metadata, contrastScore) {
    await this.env.DB.prepare(`INSERT INTO target_assets (name, metadata, contrast_score) VALUES (?, ?, ?)
      ON CONFLICT(name) DO UPDATE SET metadata = excluded.metadata, contrast_score = excluded.contrast_score`)
      .bind(metadata.name, JSON.stringify(metadata), contrastScore).run()
  }
}
