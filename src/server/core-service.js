/**
 * ============================================================================
 * SERVICIO DE APLICACIÓN Y ANALÍTICA DE CAMPAÑAS - PASEO ARANJUEZ
 * Backend funcional respaldado por Cloudflare D1.
 * Implementa OE1, OE2, OE3, OE6 y OE7 (Secciones 2.6 a 2.11 del Marco Teórico).
 * ============================================================================
 */
const { posix: path } = require('node:path')
const { verifyPassword } = require('./auth')
const { imageDimensions } = require('./image-dimensions')
const { assertCan, can } = require('./permissions')
const {
  validateLoginInput,
  validateLocalInput,
  validateCampaignInput,
  validateContentUpdate,
  validateCampaignIdParam,
  validateDateQuery,
} = require('./validation')

const EVENT_TYPES = new Set([
  'SESSION_OPEN',
  'CAMERA_READY',
  'SCANNING_STARTED',
  'TARGET_FOUND',
  'TARGET_RECOVERED',
  'TARGET_LOST',
  'CONTENT_VIEWED',
  'CTA_CLICK',
  'TRACKING_INTERVAL_CLOSED',
  'SESSION_ERROR',
  'SESSION_CLOSE',
])
const ALLOWED_MIME_SIGNATURES = {
  'image/png': { offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47] },
  'image/jpeg': { offset: 0, bytes: [0xff, 0xd8, 0xff] },
  'video/mp4': { offset: 4, bytes: [0x66, 0x74, 0x79, 0x70] }, // 'ftyp'
}

const CAMPAIGN_STATES = ['EN_PREPARACION', 'PUBLICADA', 'ARCHIVADA']
function parseDate(value) {
  if (value instanceof Date) return value
  if (typeof value === 'string' && value) {
    const d = new Date(value)
    if (!Number.isNaN(d.getTime())) return d
  }
  return null
}

function toISODate(date) {
  if (!date) return null
  const d = parseDate(date)
  return d ? d.toISOString().slice(0, 10) : null
}

function localDateInBolivia(value = new Date()) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const date = parseDate(value)
  if (!date) return null
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/La_Paz',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]))
  return `${values.year}-${values.month}-${values.day}`
}

function utcBoundsForBoliviaDates(from, to) {
  const bounds = {}
  if (from) bounds.gte = new Date(`${from}T04:00:00.000Z`)
  if (to) {
    const nextDay = new Date(`${to}T12:00:00.000Z`)
    nextDay.setUTCDate(nextDay.getUTCDate() + 1)
    bounds.lt = new Date(`${nextDay.toISOString().slice(0, 10)}T04:00:00.000Z`)
  }
  return bounds
}

function safeTargetName(value) {
  return path.basename(String(value || '').replace(/\\/g, '/'))
}

function normalizeTargetAsset(value, fallbackFile) {
  if (!value) return fallbackFile ? `/image-targets/${fallbackFile}` : ''
  const raw = String(value).replace(/\\/g, '/')
  if (/^https?:/i.test(raw)) return raw
  const clean = raw.replace(/^\/+/, '')
  if (clean.startsWith('image-targets/')) return `/${clean}`
  if (clean.includes('/')) return `/${clean}`
  return `/image-targets/${clean}`
}

/**
 * Verificación heurística de MP4 para móviles. 8th Wall/WebGL necesita que el
 * navegador pueda decodificar el video; H.264 en un MP4 con índice `moov` es la
 * combinación más compatible con iOS y Android.
 */
function validateMp4ForMobile(buffer) {
  if (!buffer || buffer.length < 12) throw new Error('El archivo MP4 está vacío o incompleto.')
  const hasFtyp = buffer.includes(Buffer.from('ftyp'))
  const hasMoov = buffer.includes(Buffer.from('moov'))
  const hasAvc = buffer.includes(Buffer.from('avc1')) || buffer.includes(Buffer.from('avc3'))
  if (!hasFtyp || !hasMoov) {
    throw new Error('El MP4 no tiene una estructura válida (falta ftyp o moov). Vuelve a exportarlo.')
  }
  if (!hasAvc) {
    throw new Error(
      'El video debe usar H.264 (AVC) para reproducirse en iPhone y Android. Exporta el MP4 con códec H.264, formato yuv420p y faststart.'
    )
  }
}

function assertQrMatchesCampaign(target, campaignId) {
  const qrUrl = target.qr_access_url || target.qrAccessUrl
  if (!qrUrl) return
  let pathname
  try {
    pathname = new URL(String(qrUrl), 'https://local.invalid').pathname.replace(/\/$/, '')
  } catch {
    throw new Error('La URL del código QR del afiche no es válida.')
  }
  const expected = `/ar/${encodeURIComponent(campaignId)}`
  if (pathname !== expected) {
    throw new Error('El código QR del afiche debe abrir la misma campaña que el objetivo de seguimiento.')
  }
}

class PaseoAranjuezCoreService {
  constructor(repository, { assets, baseUrl = '', checkPassword = verifyPassword }) {
    this.repository = repository
    this.assets = assets
    this.baseUrl = baseUrl
    this.checkPassword = checkPassword
  }

  publicCampaignUrl(id) {
    return `${this.baseUrl}/ar/${encodeURIComponent(id)}`
  }

  async assertTargetAssets(target) {
    const name = safeTargetName(target.nombre_tecnico || target.name || '')
    const imagePath = target.image_path || target.imagePath || ''
    const metadata = name && await this.assets.readTarget(name)
    if (metadata) {
      const expected = /^https?:/i.test(imagePath) ? `/image-targets/${name}_luminance.png` : normalizeTargetAsset(imagePath, `${name}_luminance.png`)
      if (!await this.assets.exists(expected)) {
        throw new Error(`La imagen del objetivo '${name}' no existe en el servidor. Vuelve a generarla antes de publicar.`)
      }
    } else if (/image-targets\//i.test(imagePath) && !/^https?:/i.test(imagePath) &&
        !await this.assets.exists(normalizeTargetAsset(imagePath))) {
      throw new Error(`La imagen objetivo '${imagePath}' no existe en el servidor.`)
    }
  }

  async assertMediaAsset(url) {
    if (url?.startsWith('/media/') && !await this.assets.exists(url)) {
      throw new Error(`El contenido '${url}' no existe en el servidor. Súbelo de nuevo antes de publicar.`)
    }
  }

  /**
   * Control de autorización RBAC en cada operación (Sección 2.10.1 OWASP)
   */
  authorizeAdminOperation(userRole, operationName) {
    return assertCan(userRole, operationName)
  }

  /**
   * Autenticación de usuarios administrativos (OE2 / Sección 2.10.1).
   * Devuelve los datos públicos del usuario o null.
   */
  async authenticateAdmin(usuario, password) {
    const credentials = validateLoginInput({ usuario, password })
    const user = await this.repository.findUser(credentials.usuario)
    if (!user || !user.activo || !user.passwordHash) return null
    if (!await this.checkPassword(credentials.password, user.passwordHash)) return null
    return {
      id: user.id,
      usuario: user.usuario,
      nombre: user.nombre,
      cargo: user.cargo,
      rol: user.rol,
    }
  }

  /**
   * Validación de archivos de imagen y video (Sección 2.10.2 OWASP)
   */
  validateUploadedAsset({ filename, mimeType, sizeBytes, magicBytes, width, height, contrastScore }) {
    const maxBytes = 15 * 1024 * 1024 // 15 MB
    if (!sizeBytes || sizeBytes <= 0 || sizeBytes > maxBytes) {
      throw new Error(`Tamaño de archivo inválido (${sizeBytes} bytes). Límite máximo: 15 MB.`)
    }
    if (!ALLOWED_MIME_SIGNATURES[mimeType]) {
      throw new Error(`Tipo MIME no permitido: ${mimeType}.`)
    }
    const spec = ALLOWED_MIME_SIGNATURES[mimeType]
    if (Array.isArray(magicBytes) && magicBytes.length >= spec.offset + spec.bytes.length) {
      const matches = spec.bytes.every((byte, idx) => magicBytes[spec.offset + idx] === byte)
      if (!matches) {
        throw new Error(`La firma binaria del archivo '${filename}' no coincide con el tipo declarado (${mimeType}).`)
      }
    }
    if (mimeType.startsWith('image/')) {
      const minSide = Math.min(Number(width) || 0, Number(height) || 0)
      const maxSide = Math.max(Number(width) || 0, Number(height) || 0)
      if (minSide < 480 || maxSide < 640) {
        throw new Error(
          `Resolución insuficiente (${width}x${height}). El objetivo debe tener al menos 480 px en el lado menor y 640 px en el mayor.`
        )
      }
      if (typeof contrastScore === 'number' && contrastScore < 35) {
        throw new Error(`Contraste visual insuficiente (${contrastScore}/100). Se recomienda detalle variado y alto contraste (Sección 2.3.5).`)
      }
    }
    const safeName = String(filename).replace(/[^a-zA-Z0-9._-]/g, '_').toLowerCase()
    return { valid: true, safeFilename: `${Date.now()}_${safeName}` }
  }

  /* ==================== LOCALES ==================== */

  async registerLocal(localData, userRole = 'DIRECCION_MARKETING') {
    this.authorizeAdminOperation(userRole, 'registerLocal')
    const data = validateLocalInput(localData)
    return this.repository.createStore({ ...data, activo: localData.activo !== false })
  }

  listLocales() {
    return this.repository.listStores()
  }

  async deleteLocal(id, userRole) {
    this.authorizeAdminOperation(userRole, 'deleteLocal')
    return this.repository.deleteStore(id)
  }

  async deleteCampaign(campaignId, userRole) {
    this.authorizeAdminOperation(userRole, 'deleteCampaign')
    return this.repository.deleteCampaign(validateCampaignIdParam(campaignId))
  }

  async updateLocal(id, data, userRole = 'DIRECCION_MARKETING') {
    this.authorizeAdminOperation(userRole, 'updateLocal')
    const clean = validateLocalInput({
      nombre: data.nombre,
      rubro: data.rubro,
      ubicacion: data.ubicacion,
      contacto_whatsapp: data.whatsapp ?? data.contacto_whatsapp,
      descripcion: data.descripcion,
    })
    return this.repository.updateStore(id, clean)
  }

  /* ==================== CAMPAÑAS ==================== */

  /**
   * Crea o publica una campaña verificando integridad transaccional:
   * - No permite publicar una campaña vencida (Sección 2.11.1)
   * - No permite publicar sin imagen objetivo o sin contenido (Sección 2.6.5)
   */
  async saveCampaign(campaignInput, userRole = 'DIRECCION_MARKETING', referenceDateStr = null) {
    const canCreate = can(userRole, 'saveCampaign')
    this.authorizeAdminOperation(userRole, canCreate ? 'saveCampaign' : 'configureCampaignAssets')
    const valid = validateCampaignInput(campaignInput, {
      enforceFutureStart: false,
      referenceDate: referenceDateStr ? parseDate(referenceDateStr) : null,
    })
    const {
      campaign_id,
      local_id,
      nombre,
      estado = 'EN_PREPARACION',
      fecha_inicio,
      fecha_fin,
      target: singleTarget,
      targets: targetList,
      content: singleContent,
      contents: contentList,
    } = valid

    if (estado === 'EN_PREPARACION' && !can(userRole, 'updateCampaignContent')) {
      const err = new Error('Solo Dirección de Marketing puede guardar campañas en preparación.')
      err.statusCode = 403
      throw err
    }
    if (estado === 'PUBLICADA' && !can(userRole, 'publishCampaign')) {
      const err = new Error('Solo Gerencia puede publicar una campaña. Guárdala en preparación para su aprobación.')
      err.statusCode = 403
      throw err
    }
    if (estado === 'ARCHIVADA') this.authorizeAdminOperation(userRole, 'updateCampaignStatus')

    const local = await this.repository.findStore(local_id)
    if (!local) {
      const err = new Error(`El local comercial '${local_id}' no existe.`)
      err.statusCode = 400
      throw err
    }

    const inicio = parseDate(fecha_inicio)
    const fin = parseDate(fecha_fin)
    const targets = Array.isArray(targetList) ? targetList : singleTarget ? [singleTarget] : []
    const contents = Array.isArray(contentList) ? contentList : singleContent ? [singleContent] : []

    const referenceDate = localDateInBolivia(referenceDateStr || new Date())
    if (estado === 'PUBLICADA') {
      if (fecha_fin < referenceDate) {
        throw new Error('No se puede publicar una campaña cuya fecha de vigencia ya ha vencido (Sección 2.11.1).')
      }
      if (!targets.length || targets.some((target) => !target.target_id || !target.image_path && !target.imagePath)) {
        throw new Error('Transacción rechazada (Sección 2.6.5): No se puede publicar una campaña sin su Imagen Objetivo.')
      }
      if (!contents.length || contents.some((content) => !content.media_url && !content.mediaUrl || !content.condiciones_texto && !content.condicionesTexto)) {
        throw new Error('Transacción rechazada (Sección 2.6.5): No se puede publicar una campaña sin su contenido y condiciones accesibles.')
      }
      if (contents.length !== 1 && contents.length !== targets.length) {
        throw new Error('Asocia un contenido a cada afiche o utiliza un único contenido compartido por la campaña.')
      }
    }

    const latest = await this.getCampaignById(campaign_id)
    if (!canCreate && !latest) {
      const error = new Error('Selecciona una campaña existente para configurar sus afiches y contenido AR.')
      error.statusCode = 403
      throw error
    }
    if (!referenceDateStr && fecha_inicio < referenceDate && fecha_inicio !== latest?.fecha_inicio) {
      const error = new Error('La fecha de inicio no puede ser anterior a hoy, salvo si conservas la fecha original de la campaña.')
      error.statusCode = 400
      throw error
    }
    const nextVersion = (latest?.version || 0) + 1

    const normalizedTargets = targets.length ? targets : [{}]
    const normalizedContents = contents.length ? contents : [{}]

    if (estado === 'PUBLICADA') {
      for (const target of normalizedTargets) {
        await this.assertTargetAssets(target)
        assertQrMatchesCampaign(target, campaign_id)
      }
      for (const content of normalizedContents) await this.assertMediaAsset(content.media_url || content.mediaUrl)
    }

    const campaign = {
      campaignId: campaign_id, version: nextVersion, localId: local_id, nombre, estado,
      fechaInicio: inicio, fechaFin: fin,
      creadoPor: campaignInput.creado_por || null,
      aprobadoPor: campaignInput.aprobado_por || null,
    }
    const objectives = normalizedTargets.map((target, index) => {
      const fallback = `${campaign_id}-target-${index + 1}`
      const name = target.nombre_tecnico || target.name || fallback
      return {
        targetId: target.target_id || fallback,
        nombreTecnico: name,
        imagePath: normalizeTargetAsset(target.image_path || target.imagePath, `${name}_luminance.png`),
        thumbnailPath: normalizeTargetAsset(target.thumbnail_path || target.thumbnailPath, `${name}_thumbnail.png`),
        originalPath: normalizeTargetAsset(target.original_path || target.originalPath, `${name}_original.png`),
        propertiesJson: JSON.stringify(target.properties || {}),
        contrastScore: target.contrast_score ?? target.contrastScore ?? 80,
        qrAccessUrl: target.qr_access_url || target.qrAccessUrl || this.publicCampaignUrl(campaign_id),
      }
    })
    const promotions = objectives.map(({ targetId }, index) => {
      const content = normalizedContents.length === 1 ? normalizedContents[0] : normalizedContents[index] || {}
      return {
        targetId,
        tipoContenido: content.tipo_contenido || content.tipoContenido || 'PANEL_INFORMATIVO',
        mediaUrl: content.media_url || content.mediaUrl || '',
        mediaSizeBytes: content.media_size_bytes ?? content.mediaSizeBytes ?? 1024,
        mediaMimeType: content.media_mime_type || content.mediaMimeType || 'image/png',
        tituloPromocion: content.titulo_promocion || content.tituloPromocion || nombre,
        condicionesTexto: content.condiciones_texto || content.condicionesTexto || '',
        ctaPrimariaLabel: content.cta_primaria_label || content.ctaPrimariaLabel || 'Ver condiciones',
        ctaSecundariaLabel: content.cta_secundaria_label || content.ctaSecundariaLabel || 'Consultar al local',
        ctaSecundariaUrl: content.cta_secundaria_url || content.ctaSecundariaUrl || '',
        overlayConfig: content.overlay_config ? JSON.stringify(content.overlay_config) : null,
      }
    })
    await this.repository.createCampaign(campaign, objectives, promotions)

    return this.getCampaignById(campaign_id, nextVersion)
  }

  async getCampaignById(campaignId, version = null) {
    const [campaign] = await this.repository.campaigns({ campaignId, version, latestOnly: version === null })
    return campaign ? serializeCampaign(campaign) : null
  }

  async listCampaigns({ latestOnly = true } = {}) {
    return (await this.repository.campaigns({ latestOnly })).map(serializeCampaign)
  }

  async listCampaignVersions(campaignId) {
    return (await this.repository.campaigns({ campaignId })).map(serializeCampaign)
  }

  async listImageTargets() {
    const targets = await this.assets.listTargets()
    return targets.map(({ metadata, contrastScore }) => {
      const { name, resources = {} } = metadata
      return {
        name,
        type: metadata.type || 'PLANAR',
        properties: metadata.properties || {},
        imagePath: normalizeTargetAsset(metadata.imagePath, resources.luminanceImage || `${name}_luminance.png`),
        thumbnail: normalizeTargetAsset(null, resources.thumbnailImage || `${name}_thumbnail.png`),
        originalPath: normalizeTargetAsset(null, resources.originalImage || `${name}_original.png`),
        resources,
        contrastScore,
        contrast_score: contrastScore,
        qrAccessUrl: metadata.qrAccessUrl || undefined,
      }
    }).sort((a, b) => a.name.localeCompare(b.name))
  }

  /**
   * Almacena un medio AR (imagen o video MP4) en public/media/ y devuelve la
   * URL pública para referenciarlo desde el contenido de la campaña.
   */
  async storeMedia({ buffer, mimeType, sizeBytes, originalName }) {
    const extension = mimeType === 'image/png' ? 'png'
      : mimeType === 'image/jpeg' ? 'jpg'
      : mimeType === 'video/mp4' ? 'mp4'
      : null
    if (!extension) {
      throw new Error(`Formato de contenido no soportado (${mimeType}). Usa PNG, JPG o MP4.`)
    }

    const filename = `${Date.now()}_${crypto.randomUUID().slice(0, 8)}_${this.sanitizeFilename(originalName || `contenido.${extension}`)}`
    const magicBytes = Array.from(buffer.subarray(0, 16))

    if (mimeType === 'video/mp4') validateMp4ForMobile(buffer)

    const extra = mimeType.startsWith('image/') ? imageDimensions(buffer, mimeType) : {}
    this.validateUploadedAsset({
      filename,
      mimeType,
      sizeBytes,
      magicBytes,
      width: extra.width,
      height: extra.height,
    })

    await this.assets.put(`/media/${filename}`, buffer, mimeType)
    return {
      url: `/media/${filename}`,
      filename,
      mimeType,
      sizeBytes,
    }
  }

  sanitizeFilename(value) {
    const safe = String(value || '').replace(/[^a-zA-Z0-9._-]/g, '_').toLowerCase()
    return safe.replace(/^_+|_+$/g, '') || 'archivo'
  }

  async getActiveCampaignForVisitor(campaignId, referenceDateStr = null) {
    const cleanCampaignId = validateCampaignIdParam(campaignId)
    const cleanDate = validateDateQuery(referenceDateStr, 'La fecha de consulta')
    const versions = await this.listCampaignVersions(cleanCampaignId)
    if (!versions.length) {
      return { found: false, status: 'NOT_FOUND', message: 'Campaña no registrada.' }
    }
    const latest = versions.find((version) => version.estado !== 'EN_PREPARACION') || versions[0]
    const activeDate = cleanDate || localDateInBolivia(new Date())
    const unavailable = (status, message) => ({
      found: true,
      status,
      campaign: { campaign_id: cleanCampaignId, estado: status === 'EXPIRED' ? 'VENCIDA' : latest.estado },
      showPromotionalMedia: false,
      message,
    })
    if (latest.estado === 'VENCIDA' || (latest.estado === 'PUBLICADA' && latest.fecha_fin < activeDate)) {
      return unavailable('EXPIRED', 'Esta promoción de Paseo Aranjuez ha finalizado. Consulte las promociones vigentes del local.')
    }
    if (latest.estado !== 'PUBLICADA') {
      return unavailable('NOT_PUBLISHED', 'La campaña no se encuentra publicada.')
    }
    if (latest.fecha_inicio > activeDate) {
      return unavailable('NOT_STARTED', 'La campaña todavía no ha comenzado. Consulta nuevamente en su fecha de inicio.')
    }

    const imageTargetData = await Promise.all(latest.targets.map(async (target) => {
      const metadata = await this.readTargetMetadata(target)
      const content = latest.contents.find((item) => item.imagen_objetivo_id === target.id) || latest.content
      return {
        ...metadata,
        targetId: target.target_id,
        targetDbId: target.id,
        targetVersion: target.target_version,
        content,
      }
    }))
    return {
      found: true,
      status: 'ACTIVE',
      campaign: latest,
      showPromotionalMedia: true,
      publicUrl: this.publicCampaignUrl(campaignId),
      qrUrl: `/api/v1/public/campaigns/${encodeURIComponent(campaignId)}/qr`,
      imageTargetData,
    }
  }

  async readTargetMetadata(target) {
    const name = safeTargetName(target.nombre_tecnico || target.target_id)
    const raw = await this.assets.readTarget(name)
    if (raw) {
      const resources = raw.resources || {}
      return {
        ...raw,
        name: raw.name || name,
        imagePath: normalizeTargetAsset(raw.imagePath, resources.luminanceImage || `${name}_luminance.png`),
        thumbnail: normalizeTargetAsset(null, resources.thumbnailImage || `${name}_thumbnail.png`),
        originalPath: normalizeTargetAsset(null, resources.originalImage || `${name}_original.png`),
        resources,
      }
    }
    // Reconstrucción mínima a partir del registro persistido
    return {
      imagePath: normalizeTargetAsset(target.image_path, `${name}_luminance.png`),
      thumbnail: normalizeTargetAsset(target.thumbnail_path, `${name}_thumbnail.png`),
      originalPath: normalizeTargetAsset(target.original_path, `${name}_original.png`),
      name,
      type: 'PLANAR',
      properties: safeParseJson(target.properties_json, {}),
      resources: {
        originalImage: path.basename(target.original_path || ''),
        thumbnailImage: path.basename(target.thumbnail_path || ''),
        luminanceImage: path.basename(target.image_path || ''),
      },
    }
  }

  /* ==================== EVENTOS / TELEMETRÍA ==================== */

  /**
   * Registra un evento validando el contrato y aplicando deduplicación
   * idempotente por event_id (Sección 2.8.4 y 2.11.3).
   */
  async ingestEvent(eventInput) {
    if (!eventInput || typeof eventInput !== 'object') {
      throw new Error('Contrato de evento inválido: se esperaba un objeto JSON.')
    }
    const requiredFields = ['event_id', 'session_id', 'campaign_id', 'campaign_version', 'event_type', 'client_time']
    for (const field of requiredFields) {
      if (eventInput[field] === undefined || eventInput[field] === null || eventInput[field] === '') {
        throw new Error(`Contrato de evento inválido: falta el campo obligatorio '${field}'.`)
      }
    }
    if (!EVENT_TYPES.has(eventInput.event_type)) {
      throw new Error(`Tipo de evento no permitido: '${eventInput.event_type}'.`)
    }
    if (eventInput.payload && typeof eventInput.payload === 'object') {
      const payloadSize = Buffer.byteLength(JSON.stringify(eventInput.payload), 'utf8')
      if (payloadSize > 16 * 1024) {
        throw new Error('El payload del evento supera el límite de 16 KB.')
      }
    }

    const existing = await this.repository.findEvent(eventInput.event_id)
    if (existing) {
      return { deduplicated: true, event: serializeEvent(existing) }
    }

    const campaignVersion = await this.repository.statement(
      'SELECT id FROM campanas WHERE campaign_id = ? AND version = ?',
      [eventInput.campaign_id, Number(eventInput.campaign_version)]
    ).first()
    if (!campaignVersion) {
      const err = new Error(`La campaña '${eventInput.campaign_id}' en la versión ${eventInput.campaign_version} no está registrada.`)
      err.statusCode = 404
      throw err
    }

    const eventType = eventInput.event_type
    const deviceFamily = eventInput.device_family || (eventInput.payload && eventInput.payload.deviceFamily) || 'unknown'
    const userAgent = eventInput.user_agent || null
    const engineVersion = eventInput.engine_version || null
    const appVersion = eventInput.app_version || null
    const errorCategory =
      eventType === 'SESSION_ERROR' ? (eventInput.payload && eventInput.payload.errorCategory) || 'UNKNOWN' : null

    const sessionUpdate = {}
    if (eventType === 'CAMERA_READY') sessionUpdate.cameraReady = true
    if (eventType === 'SCANNING_STARTED') sessionUpdate.scanningStarted = true
    if (eventType === 'SESSION_CLOSE') sessionUpdate.endedAt = new Date()
    if (userAgent) sessionUpdate.userAgent = userAgent
    if (engineVersion) sessionUpdate.engineVersion = engineVersion
    if (appVersion) sessionUpdate.appVersion = appVersion

    const now = new Date()
    const clientTime = parseDate(eventInput.client_time) || now
    const session = {
      sessionId: eventInput.session_id,
      campaignId: eventInput.campaign_id,
      campaignVersion: Number(eventInput.campaign_version),
      accessMechanism: (eventInput.payload && eventInput.payload.accessMechanism) || 'DIRECT_URL',
      deviceFamily, userAgent, engineVersion, appVersion,
      cameraReady: eventType === 'CAMERA_READY',
      scanningStarted: eventType === 'SCANNING_STARTED',
      startedAt: clientTime,
    }
    const result = await this.repository.recordEvent(session, sessionUpdate, {
      eventId: eventInput.event_id,
      sessionId: session.sessionId,
      campaignId: session.campaignId,
      campaignVersion: session.campaignVersion,
      targetId: eventInput.target_id || null,
      targetVersion: eventInput.target_version ? Number(eventInput.target_version) : null,
      eventType,
      payload: JSON.stringify(eventInput.payload || {}),
      deviceFamily, userAgent, engineVersion, appVersion, errorCategory,
      clientTime,
      receivedAt: now,
      schemaVersion: eventInput.schema_version || '1.1.0',
    })
    return { deduplicated: result.deduplicated, event: serializeEvent(result.event) }
  }

  /**
   * Calcula los 7 indicadores operativos (Tabla 2.7), informando denominador y
   * devolviendo 'No calculable (N/C)' cuando el denominador es 0.
   */
  async computeCampaignMetrics(campaignId, campaignVersion = null, { from = null, to = null, targets = null } = {}) {
    const events = (await this.repository.events({ campaignId, version: campaignVersion, ...utcBoundsForBoliviaDates(from, to) })).map(serializeEvent)
    const result = computeMetricsFromEvents(campaignId, campaignVersion, events)
    if (campaignVersion !== null) {
      const campaignTargets = targets ?? (await this.repository.campaigns({ campaignId, version: campaignVersion }))[0]?.imagenes ?? []
      result.byTarget = computeTargetReports(campaignId, campaignVersion, events, campaignTargets)
    }
    return result
  }

  async listReports({ latestOnly = true, from = null, to = null } = {}) {
    const [selected, events] = await Promise.all([
      this.repository.campaigns({ latestOnly }),
      this.repository.events({ latestOnly, ...utcBoundsForBoliviaDates(from, to) }),
    ])
    const grouped = new Map()
    for (const event of events) {
      const key = JSON.stringify([event.campaignId, event.campaignVersion])
      if (!grouped.has(key)) grouped.set(key, [])
      grouped.get(key).push(serializeEvent(event))
    }
    const reports = []
    for (const c of selected) {
      const data = grouped.get(JSON.stringify([c.campaignId, c.version])) || []
      const metrics = computeMetricsFromEvents(c.campaignId, c.version, data)
      reports.push({
        campaignId: c.campaignId,
        title: c.nombre,
        version: c.version,
        estado: c.estado,
        local: c.local ? { id: c.local.id, nombre: c.local.nombre } : null,
        fechaInicio: toISODate(c.fechaInicio),
        fechaFin: toISODate(c.fechaFin),
        mode: 'CAMERA',
        sessions: metrics.indicators.sesionesConReconocimiento.denominator,
        recognized: metrics.indicators.sesionesConReconocimiento.value,
        trackingSec: metrics.indicators.seguimientoVisibleSegundos.valueSec,
        ctaClicks: metrics.indicators.sesionesConCTA.numerator,
        errors: metrics.indicators.tasaErrorDeSesion.numerator,
        uniqueEventsCount: metrics.uniqueEventsCount,
        metrics: metrics.indicators,
        byTarget: computeTargetReports(c.campaignId, c.version, data, c.imagenes),
      })
    }
    return reports
  }

  async updateCampaignStatus(campaignId, estado, userRole = 'DIRECCION_MARKETING', expectedVersion = null) {
    this.authorizeAdminOperation(userRole, 'updateCampaignStatus')
    if (estado === 'PUBLICADA') this.authorizeAdminOperation(userRole, 'publishCampaign')
    validateCampaignIdParam(campaignId)
    if (!CAMPAIGN_STATES.includes(estado)) {
      const err = new Error(`El estado '${estado}' no es válido. Usa EN_PREPARACION, PUBLICADA o ARCHIVADA.`)
      err.statusCode = 400
      throw err
    }

    const [latest] = await this.repository.campaigns({ campaignId, latestOnly: true })
    if (!latest) {
      const err = new Error(`La campaña '${campaignId}' no existe.`)
      err.statusCode = 404
      throw err
    }
    if (expectedVersion !== null && expectedVersion !== latest.version) {
      const err = new Error('Hay una versión más reciente. Actualiza la lista antes de cambiar el estado.')
      err.statusCode = 409
      throw err
    }

    if (estado === 'PUBLICADA') {
      if (toISODate(latest.fechaFin) < localDateInBolivia(new Date())) {
        throw new Error('No se puede publicar una campaña cuya fecha de vigencia ya ha vencido (Sección 2.11.1).')
      }
      if (!latest.imagenes.length) {
        throw new Error('No se puede publicar una campaña sin su Imagen Objetivo.')
      }
      if (!latest.contenidos.length) {
        throw new Error('No se puede publicar una campaña sin contenido.')
      }
      for (const target of latest.imagenes) {
        await this.assertTargetAssets({ nombre_tecnico: target.nombreTecnico, image_path: target.imagePath })
        assertQrMatchesCampaign({ qr_access_url: target.qrAccessUrl }, campaignId)
        const content = latest.contenidos.find((item) => item.imagenObjetivoId === target.id)
        if (!content?.mediaUrl || !content.condicionesTexto?.trim()) {
          throw new Error(`El afiche '${target.nombreTecnico}' requiere contenido y condiciones para publicarse.`)
        }
      }
      for (const item of latest.contenidos) await this.assertMediaAsset(item.mediaUrl)
    }

    await this.repository.updateCampaignStatus(latest, estado)
    return this.getCampaignById(campaignId, latest.version)
  }

  async updateCampaignContent(campaignId, content = {}, userRole = 'DIRECCION_MARKETING') {
    this.authorizeAdminOperation(userRole, 'updateCampaignContent')
    validateCampaignIdParam(campaignId)
    const cleanContent = validateContentUpdate(content)
    const [latest] = await this.repository.campaigns({ campaignId, latestOnly: true })
    if (!latest) {
      const err = new Error(`La campaña '${campaignId}' no existe.`)
      err.statusCode = 404
      throw err
    }
    if (!latest.contenidos.length) {
      throw new Error('La campaña no tiene un contenido registrado que actualizar.')
    }
    const nextVersion = latest.version + 1
    const { id, createdAt, local, imagenes, contenidos, ...campaign } = latest
    const targetIds = new Map(imagenes.map((target) => [target.id, target.targetId]))
    const objectives = imagenes.map(({ id, version, campanaId, createdAt, ...target }) => target)
    const promotions = []
    for (const { id, campanaId, imagenObjetivoId, createdAt, ...current } of contenidos) {
      const mediaUrl = cleanContent.media_url || current.mediaUrl
      await this.assertMediaAsset(mediaUrl)
      promotions.push({
        ...current,
        targetId: targetIds.get(imagenObjetivoId),
        mediaUrl,
        mediaSizeBytes: cleanContent.media_size_bytes || current.mediaSizeBytes,
        mediaMimeType: cleanContent.media_mime_type || current.mediaMimeType,
        tituloPromocion: cleanContent.titulo_promocion || current.tituloPromocion,
        condicionesTexto: cleanContent.condiciones_texto || current.condicionesTexto,
        ctaPrimariaLabel: cleanContent.cta_primaria_label || current.ctaPrimariaLabel,
        ctaSecundariaLabel: cleanContent.cta_secundaria_label || current.ctaSecundariaLabel,
        ctaSecundariaUrl: cleanContent.cta_secundaria_url || current.ctaSecundariaUrl,
      })
    }
    await this.repository.createCampaign({ ...campaign, version: nextVersion, estado: 'EN_PREPARACION', aprobadoPor: null }, objectives, promotions)
    return this.getCampaignById(campaignId, nextVersion)
  }

  /** Diagnóstico operativo disponible solo para Tecnología y Operaciones. */
  async getSystemHealth() {
    return {
      ok: true,
      ...await this.repository.health(),
    }
  }
}

/* ==================== SERIALIZACIÓN ==================== */

function safeParseJson(str, fallback) {
  if (str === null || str === undefined) return fallback
  if (typeof str !== 'string') return str
  try {
    return JSON.parse(str)
  } catch {
    return fallback
  }
}

function serializeEvent(e) {
  return {
    event_id: e.eventId,
    session_id: e.sessionId,
    campaign_id: e.campaignId,
    campaign_version: e.campaignVersion,
    target_id: e.targetId,
    target_version: e.targetVersion,
    event_type: e.eventType,
    payload: safeParseJson(e.payload, {}),
    device_family: e.deviceFamily || null,
    user_agent: e.userAgent || null,
    engine_version: e.engineVersion || null,
    app_version: e.appVersion || null,
    error_category: e.errorCategory || null,
    client_time: e.clientTime ? e.clientTime.toISOString() : null,
    received_at: e.receivedAt ? e.receivedAt.toISOString() : null,
    schema_version: e.schemaVersion,
  }
}

function serializeCampaign(c) {
  const targets = (c.imagenes || []).map((t) => ({
    id: t.id,
    target_id: t.targetId,
    target_version: t.version,
    nombre_tecnico: t.nombreTecnico,
    image_path: normalizeTargetAsset(t.imagePath, `${t.nombreTecnico}_luminance.png`),
    thumbnail_path: normalizeTargetAsset(t.thumbnailPath, `${t.nombreTecnico}_thumbnail.png`),
    original_path: normalizeTargetAsset(t.originalPath, `${t.nombreTecnico}_original.png`),
    properties: safeParseJson(t.propertiesJson, {}),
    contrast_score: t.contrastScore,
    qr_access_url: t.qrAccessUrl,
  }))
  const contents = (c.contenidos || []).map((ct) => ({
    content_id: ct.id,
    imagen_objetivo_id: ct.imagenObjetivoId,
    tipo_contenido: ct.tipoContenido,
    media_url: ct.mediaUrl,
    media_size_bytes: ct.mediaSizeBytes,
    media_mime_type: ct.mediaMimeType,
    titulo_promocion: ct.tituloPromocion,
    condiciones_texto: ct.condicionesTexto,
    cta_primaria_label: ct.ctaPrimariaLabel,
    cta_secundaria_label: ct.ctaSecundariaLabel,
    cta_secundaria_url: ct.ctaSecundariaUrl,
    overlay_config: safeParseJson(ct.overlayConfig, null),
  }))
  const primaryContent = contents[0] || null
  return {
    id: c.id,
    campaign_id: c.campaignId,
    version: c.version,
    local_id: c.localId,
    local: c.local ? { id: c.local.id, nombre: c.local.nombre, rubro: c.local.rubro, ubicacion: c.local.ubicacion } : null,
    nombre: c.nombre,
    estado: c.estado,
    fecha_inicio: toISODate(c.fechaInicio),
    fecha_fin: toISODate(c.fechaFin),
    targets,
    contents,
    content: primaryContent,
  }
}

/* ==================== MÉTRICAS (Tabla 2.7) ==================== */

function computeTargetReports(campaignId, campaignVersion, events, targets) {
  const groups = new Map(targets.map((target) => [target.targetId, { target, events: [] }]))
  for (const event of events) {
    const group = groups.get(event.target_id || event.payload?.targetId)
    if (group && (event.target_version == null || event.target_version === group.target.version)) {
      group.events.push(event)
    }
  }
  return Array.from(groups.values(), ({ target, events: targetEvents }) => {
    const report = computeMetricsFromEvents(campaignId, campaignVersion, targetEvents, { includeRecovered: true })
    return {
      targetId: target.targetId,
      targetVersion: target.version,
      name: target.nombreTecnico,
      metrics: report.indicators,
      uniqueEventsCount: report.uniqueEventsCount,
    }
  })
}

function computeMetricsFromEvents(campaignId, campaignVersion, events, { includeRecovered = false } = {}) {
  const sessionsMap = new Map()
  for (const ev of events) {
    if (!sessionsMap.has(ev.session_id)) sessionsMap.set(ev.session_id, [])
    sessionsMap.get(ev.session_id).push(ev)
  }

  let totalSessionsInitiated = 0
  let sessionsWithCameraAndScan = 0
  let sessionsWithRecognition = 0
  let sessionsWithContentShown = 0
  let sessionsWithCtaClick = 0
  let sessionsWithError = 0
  let totalVisibleTrackingMs = 0
  let totalLosses = 0
  const recognitionLatenciesMs = []

  for (const [, sessionEvents] of sessionsMap.entries()) {
    totalSessionsInitiated += 1
    const types = new Set(sessionEvents.map((e) => e.event_type))

    if (types.has('CAMERA_READY') || types.has('SCANNING_STARTED')) sessionsWithCameraAndScan += 1

    const foundEvents = sessionEvents.filter((e) =>
      e.event_type === 'TARGET_FOUND' || (includeRecovered && e.event_type === 'TARGET_RECOVERED')
    )
    if (foundEvents.length > 0) {
      sessionsWithRecognition += 1
      const latency = foundEvents[0].payload?.timeToRecognitionMs
      if (Number.isFinite(latency)) recognitionLatenciesMs.push(latency)
    }

    if (types.has('CONTENT_VIEWED')) sessionsWithContentShown += 1
    if (types.has('CTA_CLICK')) sessionsWithCtaClick += 1
    if (types.has('SESSION_ERROR')) sessionsWithError += 1

    for (const ev of sessionEvents) {
      if (ev.event_type === 'TRACKING_INTERVAL_CLOSED' && ev.payload) {
        if (ev.payload.isTracked !== false && ev.payload.isVisible !== false) {
          totalVisibleTrackingMs += Number(ev.payload.intervalMs || 0)
        }
      }
      if (ev.event_type === 'TARGET_LOST') totalLosses += 1
    }
  }

  const formatRate = (num, den) => {
    if (!den || den === 0) {
      return { value: null, formatted: 'No calculable (N/C)', numerator: num, denominator: den }
    }
    const pct = Number(((num / den) * 100).toFixed(2))
    return { value: pct, formatted: `${pct}% (${num}/${den})`, numerator: num, denominator: den }
  }

  const avgLatencyMs = recognitionLatenciesMs.length > 0
    ? Math.round(recognitionLatenciesMs.reduce((a, b) => a + b, 0) / recognitionLatenciesMs.length)
    : null

  const visibleMinutes = totalVisibleTrackingMs / 60000
  const lossesPerMinute = visibleMinutes > 0 ? Number((totalLosses / visibleMinutes).toFixed(2)) : null

  return {
    campaign_id: campaignId,
    campaign_version: campaignVersion,
    uniqueEventsCount: events.length,
    indicators: {
      sesionesConReconocimiento: {
        value: sessionsWithRecognition,
        denominator: totalSessionsInitiated,
        formatted: `${sessionsWithRecognition} sesiones (de ${totalSessionsInitiated} iniciadas)`,
      },
      tasaReconocimientoPorSesion: formatRate(sessionsWithRecognition, sessionsWithCameraAndScan),
      tiempoHastaReconocimientoMs: {
        value: avgLatencyMs,
        formatted: avgLatencyMs !== null ? `${(avgLatencyMs / 1000).toFixed(2)} s (${avgLatencyMs} ms)` : 'No calculable (N/C)',
        samples: recognitionLatenciesMs.length,
      },
      seguimientoVisibleSegundos: {
        valueMs: totalVisibleTrackingMs,
        valueSec: Number((totalVisibleTrackingMs / 1000).toFixed(2)),
        formatted: `${(totalVisibleTrackingMs / 1000).toFixed(2)} s acumulados`,
      },
      sesionesConCTA: formatRate(sessionsWithCtaClick, sessionsWithContentShown),
      frecuenciaDePerdidas: {
        totalLosses,
        lossesPerEpisode: sessionsWithRecognition > 0 ? Number((totalLosses / sessionsWithRecognition).toFixed(2)) : null,
        lossesPerMinute,
        formatted: sessionsWithRecognition > 0
          ? `${totalLosses} pérdidas (${(totalLosses / sessionsWithRecognition).toFixed(2)} / episodio)`
          : 'No calculable (N/C)',
      },
      tasaErrorDeSesion: formatRate(sessionsWithError, totalSessionsInitiated),
    },
  }
}

module.exports = { PaseoAranjuezCoreService, computeMetricsFromEvents, parseDate }
