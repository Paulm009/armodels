import QRCode from 'qrcode/lib/server.js'
import { campaignArUrl, QR_DARK, QR_LIGHT } from './qr-layout.mjs'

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
