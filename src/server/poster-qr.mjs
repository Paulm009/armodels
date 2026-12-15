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

import { campaignArUrl, computeQrLayout, QR_DARK, QR_LIGHT, STRIP_BACKGROUND, STRIP_LABEL } from './qr-layout.mjs'
export { campaignArUrl, computeQrLayout } from './qr-layout.mjs'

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
