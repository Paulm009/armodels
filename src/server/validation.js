/**
 * Validación centralizada de entradas del sistema (XP: una sola definición de
 * reglas, reutilizable por HTTP, servicios y pruebas). Todos los mensajes son
 * explícitos y están en español para mostrarse al usuario final.
 */
const RUBROS = new Set([
  'Gastronomía',
  'Retail / Moda',
  'Entretenimiento / Cine',
  'Servicios / Oficinas',
])

const CAMPAIGN_STATES = new Set(['EN_PREPARACION', 'PUBLICADA', 'ARCHIVADA'])
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const CAMPAIGN_ID = /^[A-Za-z0-9_-]{3,64}$/

function fail(message) {
  const error = new Error(message)
  error.statusCode = 400
  throw error
}

function isBlank(value) {
  return value === undefined || value === null || String(value).trim() === ''
}

function text(value, field, { min = 1, max = 120, required = true } = {}) {
  if (isBlank(value)) {
    if (required) fail(`${field} es obligatorio.`)
    return ''
  }
  const clean = String(value).trim()
  if (clean.length < min) fail(`${field} debe tener al menos ${min} caracter(es).`)
  if (clean.length > max) fail(`${field} no puede superar los ${max} caracteres.`)
  return clean
}

function isoDate(value, field) {
  const raw = String(value || '')
  if (!ISO_DATE.test(raw)) fail(`${field} debe tener el formato AAAA-MM-DD.`)
  const date = new Date(`${raw}T00:00:00.000Z`)
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw) {
    fail(`${field} no es una fecha válida.`)
  }
  return raw
}

function todayISO() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/La_Paz',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${values.year}-${values.month}-${values.day}`
}

function httpUrl(value, field) {
  const clean = text(value, field, { min: 8, max: 500 })
  let parsed
  try {
    parsed = new URL(clean)
  } catch {
    fail(`${field} debe ser una URL válida que empiece por http:// o https://.`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    fail(`${field} debe usar http:// o https://.`)
  }
  return clean
}

function optionalHttpUrl(value, field) {
  return isBlank(value) ? '' : httpUrl(value, field)
}

function whatsapp(value) {
  if (isBlank(value)) return ''
  const clean = String(value).trim()
  if (!/^\+?[0-9\s()-]{7,20}$/.test(clean)) {
    fail('El WhatsApp debe contener entre 7 y 20 dígitos (por ejemplo +591 4 4480000).')
  }
  const digits = clean.replace(/\D/g, '')
  if (digits.length < 7 || digits.length > 15) {
    fail('El WhatsApp debe contener entre 7 y 15 dígitos.')
  }
  return clean
}

function validateLoginInput(input) {
  if (!input || typeof input !== 'object') fail('Credenciales inválidas.')
  return {
    usuario: text(input.usuario, 'El usuario', { min: 2, max: 60 }),
    password: text(input.password, 'La contraseña', { min: 4, max: 128 }),
  }
}

function validateLocalInput(input) {
  if (!input || typeof input !== 'object') fail('Los datos del local son inválidos.')
  const nombre = text(input.nombre, 'El nombre del local', { min: 2, max: 120 })
  const rubro = text(input.rubro, 'El rubro', { min: 2, max: 80 })
  if (!RUBROS.has(rubro)) {
    fail(`El rubro '${rubro}' no es válido. Usa: ${Array.from(RUBROS).join(', ')}.`)
  }
  return {
    nombre,
    rubro,
    ubicacion: isBlank(input.ubicacion) ? 'Planta baja' : text(input.ubicacion, 'La ubicación', { max: 160 }),
    whatsapp: whatsapp(input.contacto_whatsapp ?? input.whatsapp),
    descripcion: isBlank(input.descripcion) ? null : text(input.descripcion, 'La descripción', { max: 500, required: false }),
  }
}

/**
 * Valida la estructura de una campaña. `enforceFutureStart` se desactiva solo
 * cuando una prueba inyecta una fecha de referencia simulada; la API real
 * siempre usa la fecha actual y exige inicio en el presente o el futuro.
 */
function validateCampaignInput(input, { enforceFutureStart = true, referenceDate = null } = {}) {
  if (!input || typeof input !== 'object') fail('Los datos de la campaña son inválidos.')
  const campaign_id = text(input.campaign_id, 'El identificador de campaña', { min: 3, max: 64 })
  if (!CAMPAIGN_ID.test(campaign_id)) {
    fail('El identificador de campaña solo puede contener letras, números, guiones y guiones bajos.')
  }
  const local_id = text(input.local_id, 'El local de la campaña', { min: 1, max: 64 })
  const nombre = text(input.nombre, 'El título de la campaña', { min: 3, max: 120 })
  const estado = text(input.estado || 'EN_PREPARACION', 'El estado', { max: 40 })
  if (!CAMPAIGN_STATES.has(estado)) {
    fail(`El estado '${estado}' no es válido. Usa EN_PREPARACION, PUBLICADA, ARCHIVADA o VENCIDA.`)
  }

  const fecha_inicio = isoDate(input.fecha_inicio, 'La fecha de inicio')
  const fecha_fin = isoDate(input.fecha_fin, 'La fecha de fin')
  if (fecha_fin < fecha_inicio) fail('La fecha de fin no puede ser anterior a la fecha de inicio.')
  if (enforceFutureStart && fecha_inicio < todayISO()) {
    fail('La fecha de inicio no puede ser anterior a hoy. Usa la fecha actual o una fecha futura.')
  }
  if (referenceDate && fecha_fin < new Date(referenceDate).toISOString().slice(0, 10)) {
    fail('No se puede publicar una campaña cuya fecha de vigencia ya ha vencido.')
  }

  const targets = Array.isArray(input.targets) ? input.targets : input.target ? [input.target] : []
  for (const target of targets) {
    if (!isBlank(target.target_id)) text(target.target_id, 'El identificador del objetivo', { max: 64 })
    if (!isBlank(target.nombre_tecnico)) text(target.nombre_tecnico, 'El nombre técnico del objetivo', { max: 120 })
  }

  const contents = Array.isArray(input.contents) ? input.contents : input.content ? [input.content] : []
  if (contents.length > 1 && targets.length > 0 && contents.length !== targets.length) {
    fail('Asocia un contenido a cada afiche o utiliza un único contenido compartido por la campaña.')
  }
  const content = contents[0] || {}
  if (!isBlank(content.titulo_promocion)) text(content.titulo_promocion, 'El título de la promoción', { max: 120 })
  if (!isBlank(content.condiciones_texto)) text(content.condiciones_texto, 'Las condiciones', { max: 1000 })

  const mediaUrl = content.media_url ?? content.mediaUrl
  if (!isBlank(mediaUrl)) text(mediaUrl, 'La URL del contenido', { max: 500 })
  const mime = content.media_mime_type ?? content.mediaMimeType
  if (!isBlank(mime) && !['image/png', 'image/jpeg', 'video/mp4'].includes(String(mime))) {
    fail('El tipo de contenido debe ser image/png, image/jpeg o video/mp4.')
  }
  const size = content.media_size_bytes ?? content.mediaSizeBytes
  if (size !== undefined && size !== null && size !== '') {
    const number = Number(size)
    if (!Number.isInteger(number) || number <= 0 || number > 15 * 1024 * 1024) {
      fail('El tamaño del contenido debe ser un número entero entre 1 y 15 MB.')
    }
  }

  const primaryLabel = content.cta_primaria_label ?? content.ctaPrimariaLabel
  const secondaryLabel = content.cta_secundaria_label ?? content.ctaSecundariaLabel
  if (primaryLabel !== undefined && isBlank(primaryLabel)) fail('La etiqueta del CTA principal es obligatoria.')
  if (secondaryLabel !== undefined && isBlank(secondaryLabel)) fail('La etiqueta del CTA secundario es obligatoria.')
  if (!isBlank(primaryLabel)) text(primaryLabel, 'La etiqueta del CTA principal', { max: 60 })
  if (!isBlank(secondaryLabel)) text(secondaryLabel, 'La etiqueta del CTA secundario', { max: 60 })

  const cta = content.cta_secundaria_url ?? content.ctaSecundariaUrl
  if (cta !== undefined && isBlank(cta)) fail('La URL del CTA secundario es obligatoria.')

  for (const additionalContent of contents.slice(1)) {
    validateCampaignInput({
      ...input,
      target: undefined,
      targets: [],
      content: additionalContent,
      contents: undefined,
    }, { enforceFutureStart: false })
  }

  return {
    campaign_id,
    local_id,
    nombre,
    estado,
    fecha_inicio,
    fecha_fin,
    target: input.target,
    targets: input.targets,
    content: input.content,
    contents: input.contents,
    cta_secundaria_url: optionalHttpUrl(cta, 'La URL del CTA secundario'),
  }
}

function validateContentUpdate(input, current = {}) {
  if (!input || typeof input !== 'object') fail('Los datos del contenido son inválidos.')
  const mediaUrl = input.media_url ?? input.mediaUrl ?? current.mediaUrl
  if (!isBlank(mediaUrl)) text(mediaUrl, 'La URL del contenido', { max: 500 })
  const mime = input.media_mime_type ?? input.mediaMimeType
  if (!isBlank(mime) && !['image/png', 'image/jpeg', 'video/mp4'].includes(String(mime))) {
    fail('El tipo de contenido debe ser image/png, image/jpeg o video/mp4.')
  }
  const size = input.media_size_bytes ?? input.mediaSizeBytes
  if (size !== undefined && size !== null && size !== '') {
    const number = Number(size)
    if (!Number.isInteger(number) || number <= 0 || number > 15 * 1024 * 1024) {
      fail('El tamaño del contenido debe ser un número entero entre 1 y 15 MB.')
    }
  }
  const titulo = input.titulo_promocion ?? input.tituloPromocion
  const condiciones = input.condiciones_texto ?? input.condicionesTexto
  const primaryLabel = input.cta_primaria_label ?? input.ctaPrimariaLabel
  const secondaryLabel = input.cta_secundaria_label ?? input.ctaSecundariaLabel
  if (primaryLabel !== undefined && isBlank(primaryLabel)) fail('La etiqueta del CTA principal es obligatoria.')
  if (secondaryLabel !== undefined && isBlank(secondaryLabel)) fail('La etiqueta del CTA secundario es obligatoria.')
  if (!isBlank(primaryLabel)) text(primaryLabel, 'La etiqueta del CTA principal', { max: 60 })
  if (!isBlank(secondaryLabel)) text(secondaryLabel, 'La etiqueta del CTA secundario', { max: 60 })

  return {
    media_url: isBlank(mediaUrl) ? '' : String(mediaUrl).trim(),
    media_mime_type: isBlank(mime) ? '' : String(mime),
    media_size_bytes: size === undefined || size === null || size === '' ? null : Number(size),
    titulo_promocion: isBlank(titulo) ? '' : text(titulo, 'El título de la promoción', { max: 120 }),
    condiciones_texto: isBlank(condiciones) ? '' : text(condiciones, 'Las condiciones', { max: 1000 }),
    cta_primaria_label: isBlank(primaryLabel) ? '' : String(primaryLabel).trim(),
    cta_secundaria_label: isBlank(secondaryLabel) ? '' : String(secondaryLabel).trim(),
    cta_secundaria_url: optionalHttpUrl(input.cta_secundaria_url ?? input.ctaSecundariaUrl, 'La URL del CTA secundario'),
  }
}

function validateCampaignIdParam(value) {
  const clean = text(value, 'El identificador de campaña', { min: 3, max: 64 })
  if (!CAMPAIGN_ID.test(clean)) fail('El identificador de campaña contiene caracteres no permitidos.')
  return clean
}

function validateDateQuery(value, field) {
  return isBlank(value) ? null : isoDate(value, field)
}

module.exports = {
  RUBROS: Array.from(RUBROS),
  CAMPAIGN_STATES: Array.from(CAMPAIGN_STATES),
  isBlank,
  fail,
  text,
  isoDate,
  todayISO,
  httpUrl,
  whatsapp,
  validateLoginInput,
  validateLocalInput,
  validateCampaignInput,
  validateContentUpdate,
  validateCampaignIdParam,
  validateDateQuery,
}
