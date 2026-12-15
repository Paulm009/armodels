import QRCode from 'qrcode'
import { campaignArUrl, computeQrLayout, planarCrop, QR_DARK, QR_LIGHT, STRIP_BACKGROUND, STRIP_LABEL } from '../../../src/server/qr-layout.mjs'

function createCanvas(width, height) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

function asPng(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('No se pudo generar la imagen del objetivo.'))
    }, 'image/png')
  })
}

function posterWithQr(image, url) {
  const { width, height } = image
  const poster = createCanvas(width, height)
  const ctx = poster.getContext('2d', { alpha: false })
  ctx.fillStyle = QR_LIGHT
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(image, 0, 0)

  const { modules } = QRCode.create(url, { errorCorrectionLevel: 'M' })
  const layout = computeQrLayout({ width, height, moduleCount: modules.size })
  const stripY = height - layout.stripHeight
  ctx.fillStyle = STRIP_BACKGROUND
  ctx.fillRect(0, stripY, width, layout.stripHeight)
  ctx.fillStyle = QR_DARK
  ctx.fillRect(0, stripY, width, 6)
  ctx.font = `700 ${Math.round(layout.labelHeight * 0.72)}px Arial, Helvetica, sans-serif`
  ctx.textAlign = 'center'
  ctx.letterSpacing = '1.5px'
  ctx.fillText(STRIP_LABEL, width / 2, stripY + layout.pad + layout.labelHeight * 0.78)
  ctx.fillStyle = QR_LIGHT
  ctx.fillRect(layout.qrLeft, layout.qrTop, layout.boxSize, layout.boxSize)
  ctx.fillStyle = QR_DARK
  for (let y = 0; y < modules.size; y += 1) {
    for (let x = 0; x < modules.size; x += 1) {
      if (!modules.get(y, x)) continue
      ctx.fillRect(
        layout.qrLeft + layout.quietZone + x * layout.moduleSize,
        layout.qrTop + layout.quietZone + y * layout.moduleSize,
        layout.moduleSize, layout.moduleSize,
      )
    }
  }
  return poster
}

function resize(cropped, height) {
  const width = Math.round(cropped.width * height / cropped.height)
  const canvas = createCanvas(width, height)
  const ctx = canvas.getContext('2d', { alpha: false })
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(cropped, 0, 0, width, height)
  return canvas
}

function grayscale(canvas) {
  const ctx = canvas.getContext('2d')
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const { data } = pixels
  let sum = 0
  let squares = 0
  for (let i = 0; i < data.length; i += 4) {
    const gray = Math.round(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2])
    data[i] = data[i + 1] = data[i + 2] = gray
    sum += gray
    squares += gray * gray
  }
  ctx.putImageData(pixels, 0, 0)
  const n = data.length / 4
  return Math.min(100, Math.round(1.6 * Math.sqrt(Math.max(0, (squares - sum * sum / n) / (n - 1)))))
}

export async function prepareTarget(file, campaignId, baseUrl) {
  if (!/^[A-Za-z0-9_-]{3,64}$/.test(campaignId || '')) throw new Error('El identificador de campaña es obligatorio y debe ser válido.')
  if (!['image/png', 'image/jpeg'].includes(file.type)) throw new Error(`Formato de afiche no soportado (${file.type}). Usa PNG o JPG.`)
  if (!file.size || file.size > 15 * 1024 * 1024) throw new Error('Tamaño de archivo inválido. Límite máximo: 15 MB.')
  const image = await createImageBitmap(file, { imageOrientation: 'none' })
  const { width, height } = image
  const properties = planarCrop(width, height)
  if (properties.width < 480 || properties.height < 640) {
    image.close()
    throw new Error(`Resolución insuficiente (${width}x${height}). El objetivo debe tener al menos 480 px en el lado menor y 640 px en el mayor.`)
  }
  let poster = posterWithQr(image, campaignArUrl(campaignId, baseUrl))
  image.close()
  if (properties.isRotated) {
    const rotated = createCanvas(height, width)
    const ctx = rotated.getContext('2d', { alpha: false })
    ctx.translate(height, 0)
    ctx.rotate(Math.PI / 2)
    ctx.drawImage(poster, 0, 0)
    poster.width = 0
    poster = rotated
  }
  const cropped = createCanvas(properties.width, properties.height)
  cropped.getContext('2d', { alpha: false }).drawImage(poster, -properties.left, -properties.top)
  const thumbnail = resize(cropped, 350)
  const luminance = resize(cropped, 640)
  const contrast = grayscale(luminance)
  const form = new FormData()
  form.set('campaignId', campaignId)
  form.set('sourceName', file.name)
  form.set('sourceMime', file.type)
  form.set('sourceSize', file.size)
  form.set('sourceWidth', width)
  form.set('sourceHeight', height)
  form.set('contrastScore', contrast)
  for (const [part, canvas] of Object.entries({ original: poster, cropped, thumbnail, luminance })) {
    form.set(part, await asPng(canvas), `${part}.png`)
    canvas.width = 0
  }
  return form
}
