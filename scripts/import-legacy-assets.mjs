import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'

const [root, destination] = process.argv.slice(2)
const secret = process.env.IMPORT_SECRET
if (!root || !destination || !secret) throw new Error('Uso: IMPORT_SECRET=… node scripts/import-legacy-assets.mjs <respaldo> <url>')
const origin = new URL(destination).origin

async function contrastFor(file) {
  const metadata = JSON.parse(await readFile(join(root, 'image-targets', file), 'utf8'))
  const luminance = metadata.resources?.luminanceImage
  if (!luminance) return null
  const stats = await sharp(join(root, 'image-targets', luminance)).greyscale().stats()
  return Math.max(0, Math.min(100, Math.round((stats.channels[0]?.stdev || 0) * 1.6)))
}

for (const folder of ['media', 'image-targets']) {
  const files = (await readdir(join(root, folder), { withFileTypes: true })).filter((entry) => entry.isFile())
  const ordered = files.sort((a, b) => Number(a.name.endsWith('.json')) - Number(b.name.endsWith('.json')))
  for (const { name } of ordered) {
    const expected = await readFile(join(root, folder, name))
    const etag = `"${createHash('sha256').update(expected).digest('hex')}"`
    const headers = { Authorization: `Bearer ${secret}` }
    if (name.endsWith('.json')) {
      const score = await contrastFor(name)
      if (score !== null) headers['X-Contrast-Score'] = String(score)
    }
    const filePath = `/${folder}/${encodeURIComponent(name)}`
    const publicUrl = new URL(filePath, origin)
    const current = await fetch(publicUrl, { method: 'HEAD' })
    // Always refresh metadata so the catalog can be repaired after an interrupted import.
    if (current.headers.get('ETag') !== etag || name.endsWith('.json')) {
      const imported = await fetch(new URL(`/api/v1/migration/assets${filePath}`, origin), { method: 'PUT', headers, body: expected })
      if (!imported.ok) throw new Error(`No se pudo importar ${filePath} (HTTP ${imported.status}): ${await imported.text()}`)
    }
    const response = await fetch(publicUrl, { cache: 'no-store' })
    if (!response.ok || !expected.equals(Buffer.from(await response.arrayBuffer()))) {
      throw new Error(`El archivo público ${filePath} difiere de la copia.`)
    }
    console.log(`Verificado: ${filePath}`)
  }
}
