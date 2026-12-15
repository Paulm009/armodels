export const QR_DARK = '#1b4332'
export const QR_LIGHT = '#ffffff'
export const STRIP_BACKGROUND = '#f8f7f3'
export const STRIP_LABEL = 'ESCANEA Y ABRE LA EXPERIENCIA AR'

export function planarCrop(sourceWidth, sourceHeight) {
  const isRotated = sourceWidth >= sourceHeight
  const [originalWidth, originalHeight] = isRotated ? [sourceHeight, sourceWidth] : [sourceWidth, sourceHeight]
  const wider = originalWidth / 3 > originalHeight / 4
  const width = wider ? Math.round(originalHeight * 3 / 4) : originalWidth
  const height = wider ? originalHeight : Math.round(originalWidth * 4 / 3)
  return {
    left: Math.round((originalWidth - width) / 2),
    top: Math.round((originalHeight - height) / 2),
    width, height, isRotated, originalWidth, originalHeight,
  }
}

/** URL pública que abre directamente la campaña en la experiencia WebAR. */
export function campaignArUrl(campaignId, baseUrl = '') {
  const base = String(baseUrl).replace(/\/+$/, '')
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
