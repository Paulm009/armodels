/**
 * Validación de formularios del cliente. XP: replica las reglas del servidor
 * para mostrar avisos antes de enviar, sin sustituir nunca la validación HTTP.
 */
export const RUBROS = ['Gastronomía', 'Retail / Moda', 'Entretenimiento / Cine', 'Servicios / Oficinas']
export const CAMPAIGN_STATES = ['EN_PREPARACION', 'PUBLICADA', 'ARCHIVADA']
export const ALLOWED_MEDIA_MIME = ['image/png', 'image/jpeg', 'video/mp4']
export const MAX_FILE_BYTES = 15 * 1024 * 1024

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const CAMPAIGN_ID = /^[A-Za-z0-9_-]{3,64}$/

export function todayISO() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/La_Paz',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

export function addDaysISO(days) {
  const date = new Date(`${todayISO()}T12:00:00-04:00`)
  date.setUTCDate(date.getUTCDate() + days)
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/La_Paz',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

export function isBlank(value) {
  return value === undefined || value === null || String(value).trim() === ''
}

export function hasErrors(errors) {
  return Object.keys(errors).length > 0
}

function cleanText(value) {
  return isBlank(value) ? '' : String(value).trim()
}

export function validateCampaignId(value) {
  const clean = cleanText(value)
  if (!clean) return 'Indica el ID de la campaña destino del QR.'
  if (!CAMPAIGN_ID.test(clean)) {
    return 'El identificador solo puede contener letras, números, guiones y guiones bajos (3 a 64 caracteres).'
  }
  return null
}

function textError(value, field, { min = 1, max = 120, required = true } = {}) {
  if (isBlank(value)) return required ? `${field} es obligatorio.` : null
  const clean = String(value).trim()
  if (clean.length < min) return `${field} debe tener al menos ${min} caracter(es).`
  if (clean.length > max) return `${field} no puede superar los ${max} caracteres.`
  return null
}

function validISODate(value) {
  const raw = String(value || '')
  if (!ISO_DATE.test(raw)) return false
  const date = new Date(`${raw}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === raw
}

function validHttpUrl(value) {
  try {
    const parsed = new URL(String(value))
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export function validateLoginInput(input = {}) {
  const errors = {}
  errors.usuario = textError(input.usuario, 'El usuario', { min: 2, max: 60 })
  errors.password = textError(input.password, 'La contraseña', { min: 4, max: 128 })
  return Object.fromEntries(Object.entries(errors).filter(([, message]) => message))
}

export function validateLocalInput(input = {}) {
  const errors = {}
  errors.nombre = textError(input.nombre, 'El nombre del local', { min: 2, max: 120 })
  errors.rubro = textError(input.rubro, 'El rubro', { min: 2, max: 80 })
  if (!errors.rubro && !RUBROS.includes(String(input.rubro))) {
    errors.rubro = `El rubro no es válido. Usa: ${RUBROS.join(', ')}.`
  }
  errors.ubicacion = textError(input.ubicacion, 'La ubicación', { max: 160, required: false })
  errors.descripcion = textError(input.descripcion, 'La descripción', { max: 500, required: false })

  const whatsapp = cleanText(input.whatsapp ?? input.contacto_whatsapp)
  if (whatsapp) {
    if (!/^\+?[0-9\s()-]{7,20}$/.test(whatsapp)) {
      errors.whatsapp = 'El WhatsApp debe contener entre 7 y 20 dígitos (por ejemplo +591 4 4480000).'
    } else {
      const digits = whatsapp.replace(/\D/g, '')
      if (digits.length < 7 || digits.length > 15) {
        errors.whatsapp = 'El WhatsApp debe contener entre 7 y 15 dígitos.'
      }
    }
  }

  return Object.fromEntries(Object.entries(errors).filter(([, message]) => message))
}

export function validateCampaignInput(input = {}, { referenceDate = todayISO(), originalStartDate = null } = {}) {
  const errors = {}

  const campaignId = cleanText(input.campaign_id)
  if (campaignId && !CAMPAIGN_ID.test(campaignId)) {
    errors.campaign_id = 'El identificador solo puede contener letras, números, guiones y guiones bajos.'
  }

  errors.nombre = textError(input.nombre, 'El título de la campaña', { min: 3, max: 120 })
  errors.local_id = isBlank(input.local_id) ? 'Selecciona un local comercial.' : null
  errors.estado = CAMPAIGN_STATES.includes(input.estado) ? null : 'El estado de la campaña no es válido.'

  if (!validISODate(input.fecha_inicio)) {
    errors.fecha_inicio = 'La fecha de inicio debe tener el formato AAAA-MM-DD.'
  } else if (input.fecha_inicio < referenceDate && input.fecha_inicio !== originalStartDate) {
    errors.fecha_inicio = 'Usa una fecha actual o futura, o conserva la fecha original de la campaña.'
  }

  if (!validISODate(input.fecha_fin)) {
    errors.fecha_fin = 'La fecha de fin debe tener el formato AAAA-MM-DD.'
  } else if (!errors.fecha_inicio && String(input.fecha_fin) < String(input.fecha_inicio)) {
    errors.fecha_fin = 'La fecha de fin no puede ser anterior a la fecha de inicio.'
  }

  errors.titulo_promocion = textError(input.titulo_promocion, 'El título de la promoción', {
    max: 120,
    required: false,
  })
  errors.condiciones_texto = textError(input.condiciones_texto, 'Las condiciones', {
    max: 1000,
    required: false,
  })
  errors.cta_label = textError(input.cta_label, 'La etiqueta del CTA', { max: 60 })
  errors.cta_url = isBlank(input.cta_url)
    ? 'La URL del CTA es obligatoria.'
    : validHttpUrl(input.cta_url)
      ? null
      : 'La URL del CTA debe usar http:// o https://.'

  const selectedTargets = Array.isArray(input.target_names) ? input.target_names : (input.target_name ? [input.target_name] : [])
  errors.target_name = selectedTargets.length === 0
    ? 'Selecciona o sube un afiche para el seguimiento de imagen.'
    : null

  if (isBlank(input.media_url)) {
    errors.media_url = 'Selecciona o sube el contenido AR (video o imagen).'
  } else if (cleanText(input.media_url).length > 500) {
    errors.media_url = 'La URL del contenido no puede superar los 500 caracteres.'
  }

  const mime = cleanText(input.media_mime_type)
  errors.media_mime_type = ALLOWED_MEDIA_MIME.includes(mime)
    ? null
    : 'El tipo de contenido debe ser image/png, image/jpeg o video/mp4.'

  const size = Number(input.media_size_bytes)
  errors.media_size_bytes =
    Number.isInteger(size) && size > 0 && size <= MAX_FILE_BYTES
      ? null
      : 'El tamaño del contenido debe ser un número entero entre 1 y 15 MB.'

  return Object.fromEntries(Object.entries(errors).filter(([, message]) => message))
}

export function validateAssetFile(file, kind) {
  const errors = {}
  if (!file) {
    errors.file = 'Selecciona un archivo antes de continuar.'
    return errors
  }
  if (!file.size || file.size > MAX_FILE_BYTES) {
    errors.file = 'El archivo debe pesar entre 1 byte y 15 MB.'
  }
  const allowed = kind === 'target' ? ['image/png', 'image/jpeg'] : ALLOWED_MEDIA_MIME
  if (!allowed.includes(file.type)) {
    errors.file =
      kind === 'target'
        ? 'El afiche debe ser PNG o JPG.'
        : 'El contenido AR debe ser MP4 (H.264), PNG o JPG.'
  }
  return errors
}

export async function readImageSize(file) {
  if (!file || typeof createImageBitmap !== 'function') return null
  try {
    const bitmap = await createImageBitmap(file)
    const size = { width: bitmap.width, height: bitmap.height }
    bitmap.close()
    return size
  } catch {
    return null
  }
}
