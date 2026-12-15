import { imageDimensions } from './image-dimensions.js'
import validation from './validation.js'
import { planarCrop } from './qr-layout.mjs'

const PARTS = ['original', 'cropped', 'thumbnail', 'luminance']
const { validateCampaignIdParam } = validation

export async function createTarget(form, service, assets) {
  const campaignId = validateCampaignIdParam(form.get('campaignId'))
  const sourceMime = form.get('sourceMime')
  if (!['image/jpeg', 'image/png'].includes(sourceMime)) {
    throw new Error(`Formato de afiche no soportado (${sourceMime}). Usa PNG o JPG.`)
  }
  const sourceWidth = Number(form.get('sourceWidth'))
  const sourceHeight = Number(form.get('sourceHeight'))
  const sourceSize = Number(form.get('sourceSize'))
  const timestamp = Date.now()
  const basename = service.sanitizeFilename(form.get('sourceName') || 'afiche').replace(/\.[^.]+$/, '').slice(0, 100)
  const name = `target_${timestamp}_${crypto.randomUUID().slice(0, 8)}_${basename}`
  service.validateUploadedAsset({ filename: name, mimeType: sourceMime, sizeBytes: sourceSize, width: sourceWidth, height: sourceHeight })
  const properties = planarCrop(sourceWidth, sourceHeight)
  if (properties.width < 480 || properties.height < 640) throw new Error('El recorte debe medir al menos 480 × 640 px.')
  const resources = Object.fromEntries(PARTS.map((part) => [`${part}Image`, `${name}_${part}.png`]))
  const dimensions = {
    original: [properties.originalWidth, properties.originalHeight],
    cropped: [properties.width, properties.height],
    thumbnail: [Math.round(350 * properties.width / properties.height), 350],
    luminance: [Math.round(640 * properties.width / properties.height), 640],
  }
  for (const part of PARTS) {
    const file = form.get(part)
    if (!(file instanceof File) || form.getAll(part).length !== 1 || file.type !== 'image/png') {
      throw new Error(`Falta la imagen PNG del objetivo (${part}).`)
    }
    const { width, height } = imageDimensions(Buffer.from(await file.slice(0, 33).arrayBuffer()), file.type)
    if (width !== dimensions[part][0] || height !== dimensions[part][1]) {
      throw new Error(`Las dimensiones de la imagen del objetivo son inválidas (${part}).`)
    }
  }
  const contrastScore = Number(form.get('contrastScore'))
  if (!Number.isInteger(contrastScore) || contrastScore < 0 || contrastScore > 100) {
    throw new Error('Contraste del objetivo inválido.')
  }
  const qrAccessUrl = service.publicCampaignUrl(campaignId)
  const metadata = {
    imagePath: `image-targets/${resources.luminanceImage}`,
    metadata: null, name, type: 'PLANAR', properties, resources,
    created: timestamp, updated: timestamp, qrAccessUrl,
  }
  const written = []
  try {
    for (const part of PARTS) {
      const path = `/image-targets/${resources[`${part}Image`]}`
      await assets.put(path, await form.get(part).arrayBuffer(), 'image/png')
      written.push(path)
    }
    const path = `/image-targets/${name}.json`
    await assets.put(path, Buffer.from(JSON.stringify(metadata, null, 2)), 'application/json')
    written.push(path)
    await assets.registerTarget(metadata, contrastScore)
  } catch (error) {
    const cleanup = await Promise.allSettled(written.map((path) => assets.remove(path)))
    for (const result of cleanup) {
      if (result.status === 'rejected') console.error(result.reason)
    }
    throw error
  }
  return {
    name, type: metadata.type, properties, resources, qrAccessUrl, contrastScore, contrast_score: contrastScore,
    imagePath: `/${metadata.imagePath}`,
    originalPath: `/image-targets/${resources.originalImage}`,
    thumbnail: `/image-targets/${resources.thumbnailImage}`,
  }
}
