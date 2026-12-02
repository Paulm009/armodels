/**
 * ============================================================================
 * QR DE ACCESO AR INCRUSTADO EN EL AFICHE
 * Generación local (sin APIs externas) con `qrcode` + composición con `sharp`.
 * El QR se integra en una franja inferior discreta, pero conserva suficiente
 * contraste y zona tranquila para que pueda escanearse desde otro teléfono.
 * ============================================================================
 */
import QRCode from 'qrcode'
import sharp from 'sharp'

const QR_DARK = '#1b4332'
const QR_LIGHT = '#ffffff'
const STRIP_BACKGROUND = '#f8f7f3'
const STRIP_LABEL = 'ESCANEA Y ABRE LA EXPERIENCIA AR'

/** URL pública que abre directamente la campaña en la experiencia WebAR. */
export function campaignArUrl(campaignId, baseUrl = '') {
  const base = String(
    baseUrl || process.env.PUBLIC_BASE_URL || process.env.VITE_PUBLIC_URL || ''
  ).replace(/\/+$/, '')
  return `${base}/ar/${encodeURIComponent(String(campaignId || ''))}`
}

/**
 * Calcula una franja inferior proporcionada al afiche y un QR nítido: el
 * módulo se dimensiona en píxeles enteros para evitar antihialiasing entre
 * módulos y se reservan 2 módulos de zona tranquila alrededor.
 */
export function computeQrLayout({ width, height, moduleCount }) {
  const pad = Math.max(12, Math.round(width * 0.018))
  const labelHeight = Math.max(20, Math.round(width * 0.028))
  const stripHeight = Math.max(120, Math.min(Math.round(height * 0.3), Math.round(width * 0.22)))
  const available = Math.min(width - 2 * pad, stripHeight - labelHeight - 2 * pad)
  const moduleSize = Math.max(1, Math.floor(available / (moduleCount + 4)))
  const qrSize = moduleCount * moduleSize
  const quietZone = 2 * moduleSize
  const boxSize = qrSize + 2 * quietZone

  return {
    stripHeight,
    pad,
    labelHeight,
    moduleSize,
    quietZone,
    qrSize,
    boxSize,
    qrLeft: Math.round((width - boxSize) / 2),
    qrTop: height - stripHeight + pad + labelHeight,
  }
}

/**
 * Devuelve el afiche final con el QR en la franja inferior. Se usa para
 * regenerar el image target desde la imagen definitiva y así evitar que el
 * reconocimiento 8th Wall quede desincronizado del afiche entregado.
 */
export async function composePosterWithQr({ buffer, campaignId, baseUrl = '' }) {
  const url = campaignArUrl(campaignId, baseUrl)
  const qr = QRCode.create(url, { errorCorrectionLevel: 'M' })
  const source = sharp(buffer).flatten({ background: QR_LIGHT })
  const { width, height } = await source.metadata()
  if (!width || !height) throw new Error('No se pudieron leer las dimensiones del afiche.')

  const layout = computeQrLayout({ width, height, moduleCount: qr.modules.size })
  const matrixPng = await QRCode.toBuffer(url, {
    type: 'png',
    errorCorrectionLevel: 'M',
    margin: 0,
    scale: 1,
    color: { dark: QR_DARK, light: QR_LIGHT },
  })
  const qrPng = await sharp(matrixPng)
    .resize(layout.qrSize, layout.qrSize, { kernel: 'nearest' })
    .png()
    .toBuffer()
  const quietQrPng = await sharp(qrPng)
    .extend({
      top: layout.quietZone,
      right: layout.quietZone,
      bottom: layout.quietZone,
      left: layout.quietZone,
      background: QR_LIGHT,
    })
    .png()
    .toBuffer()

  const stripSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${layout.stripHeight}" viewBox="0 0 ${width} ${layout.stripHeight}">
  <rect width="${width}" height="${layout.stripHeight}" fill="${STRIP_BACKGROUND}" />
  <rect x="0" y="0" width="${width}" height="6" fill="${QR_DARK}" />
  <text x="${width / 2}" y="${layout.pad + layout.labelHeight * 0.78}" font-family="Arial, Helvetica, sans-serif" font-size="${Math.round(layout.labelHeight * 0.72)}" font-weight="700" letter-spacing="1.5" text-anchor="middle" fill="${QR_DARK}">${STRIP_LABEL}</text>
</svg>`

  const composed = await source
    .composite([
      { input: Buffer.from(stripSvg), top: height - layout.stripHeight, left: 0 },
      { input: quietQrPng, top: layout.qrTop, left: layout.qrLeft },
    ])
    .png()
    .toBuffer()

  return {
    buffer: composed,
    url,
    layout,
    modules: { size: qr.modules.size, data: qr.modules.data },
  }
}

/** QR independiente, con el mismo destino y estilo que el QR del afiche. */
export async function qrPngForCampaign({ campaignId, baseUrl = '', size = 512 }) {
  const url = campaignArUrl(campaignId, baseUrl)
  const buffer = await QRCode.toBuffer(url, {
    type: 'png',
    width: Math.min(1024, Math.max(128, Number(size) || 512)),
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: QR_DARK, light: QR_LIGHT },
  })
  return { buffer, url }
}
