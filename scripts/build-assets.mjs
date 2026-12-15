import { cp, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'

const output = 'client/dist'
await Promise.all([
  cp('image-targets', join(output, 'image-targets'), { recursive: true }),
  cp('public/media', join(output, 'media'), { recursive: true }),
  cp('client/headers.txt', join(output, '_headers')),
])

const entries = []
for (const name of await readdir('image-targets')) {
  if (!name.endsWith('.json')) continue
  const metadata = JSON.parse(await readFile(join('image-targets', name), 'utf8'))
  metadata.name ||= name.slice(0, -5)
  let contrastScore = null
  try {
    const file = metadata.resources?.luminanceImage || `${metadata.name}_luminance.png`
    const { channels } = await sharp(join('image-targets', file)).greyscale().stats()
    contrastScore = Math.max(0, Math.min(100, Math.round((channels[0]?.stdev || 0) * 1.6)))
  } catch (error) {
    if (error.code !== 'ENOENT' && !error.message.startsWith('Input file is missing')) throw error
  }
  entries.push({ metadata, contrastScore })
}
await writeFile(join(output, 'bundled-targets.json'), JSON.stringify(entries))
