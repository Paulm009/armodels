/**
 * ============================================================================
 * SUITE DE VERIFICACIÓN Y VALIDACIÓN DEL SISTEMA (OE7 - Sección 2.11 ISTQB)
 * Pruebas unitarias, de integración y de reglas de reportes sobre el backend
 * real (D1 local con las migraciones de producción).
 * ============================================================================
 */
const assert = require('assert')
const { Miniflare } = require('miniflare')
const fs = require('fs')
const os = require('os')
const path = require('path')
const vm = require('vm')
const sharp = require('sharp')
const { PaseoAranjuezCoreService } = require('../src/server/core-service')
const { D1Repository } = require('../src/server/d1')
const { capabilitiesFor } = require('../src/server/permissions')
const { hashPassword, verifyPassword } = require('../src/server/auth')
const { build8thWallTargetMetadata } = require('../scripts/prepare-image-targets')

const QR_TEST_WIDTH = 600
const QR_TEST_HEIGHT = 800
const QR_TEST_POSTER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="${QR_TEST_WIDTH}" height="${QR_TEST_HEIGHT}">
  <rect width="${QR_TEST_WIDTH}" height="${QR_TEST_HEIGHT}" fill="#ffffff" />
  <rect x="0" y="0" width="120" height="120" fill="#000000" />
  <rect x="180" y="80" width="400" height="220" fill="#1b4332" />
</svg>`

function samplePixel(raw, channels, width, x, y) {
  const offset = (y * width + x) * channels
  return [raw[offset], raw[offset + 1], raw[offset + 2]]
}

function brightness(pixel) {
  return pixel.reduce((sum, channel) => sum + channel, 0) / 3
}

function boliviaDateOffset(days = 0) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/La_Paz', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  const date = new Date(`${values.year}-${values.month}-${values.day}T12:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

const root = path.resolve(__dirname, '..')

function fileAssets(targetsDir = path.join(root, 'image-targets')) {
  const filePath = (url) => url.startsWith('/image-targets/')
    ? path.join(targetsDir, path.basename(url))
    : path.join(root, 'public', url)
  return {
    exists: async (url) => fs.existsSync(filePath(url)),
    readTarget: async (name) => {
      try { return JSON.parse(fs.readFileSync(path.join(targetsDir, `${name}.json`), 'utf8')) }
      catch { return null }
    },
    put: async (url, bytes) => fs.writeFileSync(filePath(url), Buffer.from(bytes)),
    remove: async (url) => fs.rmSync(filePath(url), { force: true }),
    registerTarget: async () => {},
  }
}

async function testPosterForm(poster, campaignId, baseUrl) {
  const { composePosterWithQr } = await import('../src/server/poster-qr.mjs')
  const { planarCrop } = await import('../src/server/qr-layout.mjs')
  const form = new FormData()
  if (campaignId) form.set('campaignId', campaignId)
  form.set('sourceMime', 'image/png')
  form.set('sourceName', 'afiche.png')
  form.set('sourceSize', poster.length)
  form.set('sourceWidth', QR_TEST_WIDTH)
  form.set('sourceHeight', QR_TEST_HEIGHT)
  form.set('contrastScore', 85)
  if (!campaignId) return form
  const { buffer } = await composePosterWithQr({ buffer: poster, campaignId, baseUrl })
  const { left, top, width, height } = planarCrop(QR_TEST_WIDTH, QR_TEST_HEIGHT)
  const cropped = sharp(buffer).extract({ left, top, width, height })
  for (const [part, bytes] of Object.entries({
    original: buffer,
    cropped: await cropped.clone().png().toBuffer(),
    thumbnail: await cropped.clone().resize({ height: 350 }).png().toBuffer(),
    luminance: await cropped.clone().resize({ height: 640 }).greyscale().png().toBuffer(),
  })) {
    form.set(part, new Blob([bytes], { type: 'image/png' }), `${part}.png`)
  }
  return form
}

async function runValidationSuite(runtime) {
  const database = await runtime.getD1Database('DB')
  const migrations = path.join(root, 'migrations')
  for (const name of fs.readdirSync(migrations).filter((file) => file.endsWith('.sql')).sort()) {
    const sql = fs.readFileSync(path.join(migrations, name), 'utf8').replace(/^--.*$/gm, '')
    const statements = sql.split(';').map((statement) => statement.trim()).filter(Boolean)
    await database.batch(statements.map((statement) => database.prepare(statement)))
  }
  const repository = new D1Repository(database)
  const service = new PaseoAranjuezCoreService(repository, { assets: fileAssets() })

  const results = []
  const recordTest = (id, name, fn) => {
    return Promise.resolve()
      .then(fn)
      .then(() => {
        results.push({ id, name, status: 'PASSED' })
        console.log(`[PASS] ${id} - ${name}`)
      })
      .catch((err) => {
        results.push({ id, name, status: 'FAILED', error: err.message })
        console.error(`[FAIL] ${id} - ${name}: ${err.message}`)
        process.exitCode = 1
      })
  }

  // Preparación de local comercial de prueba en Paseo Aranjuez
  const local = await service.registerLocal(
    {
      nombre: 'Terraza Aranjuez Bistro & Café',
      rubro: 'Gastronomía',
      ubicacion: 'Nivel 3 - Mercado Gastronómico',
      contacto_whatsapp: '+591 4 4480000',
    },
    'DIRECCION_MARKETING'
  )
  const localId = local.id

  // PRUEBA 1 (Sección 2.11.1): Rechazo de publicación de campaña vencida
  await recordTest('TC-01', 'Impedir publicación de campaña con fecha de vigencia vencida (Sección 2.11.1)', async () => {
    await assert.rejects(
      () =>
        service.saveCampaign(
          {
            campaign_id: 'CMP-VENCIDA',
            local_id: localId,
            nombre: 'Promo Invierno Pasado',
            estado: 'PUBLICADA',
            fecha_inicio: '2026-06-01',
            fecha_fin: '2026-06-30',
            target: { target_id: 'TGT-01', nombre_tecnico: 'afiche-invierno', image_path: 'img.png', properties: {} },
            content: { media_url: 'video.mp4', condiciones_texto: '2x1 en cafés' },
          },
          'GERENCIA',
          '2026-11-10'
        ),
      /vencido/i
    )
  })

  // PRUEBA 2 (Sección 2.6.5): Consistencia transaccional al publicar sin objetivo o sin contenido
  await recordTest('TC-02', 'Rechazar publicación de campaña incompleta sin Imagen Objetivo o Contenido (Sección 2.6.5)', async () => {
    await assert.rejects(
      () =>
        service.saveCampaign(
          {
            campaign_id: 'CMP-INCOMPLETA',
            local_id: localId,
            nombre: 'Promo sin Objetivo',
            estado: 'PUBLICADA',
            fecha_inicio: '2026-11-01',
            fecha_fin: '2026-12-15',
            target: null,
            content: { media_url: 'video.mp4', condiciones_texto: 'Condiciones' },
          },
          'GERENCIA',
          '2026-11-10'
        ),
      /Imagen Objetivo/i
    )
  })

  // PRUEBA 3 (Sección 2.10.1 OWASP): Control de acceso RBAC por rol
  await recordTest('TC-03', 'Denegar modificación administrativa a roles no autorizados (OWASP Sección 2.10.1)', async () => {
    await assert.rejects(
      () =>
        service.saveCampaign(
          {
            campaign_id: 'CMP-NO-AUTH',
            local_id: localId,
            nombre: 'Intento Visitante',
            estado: 'EN_PREPARACION',
            fecha_inicio: '2026-11-01',
            fecha_fin: '2026-12-01',
          },
          'VISITANTE_PUBLICO',
          '2026-11-10'
        ),
      /Acceso denegado \(403\)/
    )
  })

  // PRUEBA 4 (Sección 2.10.2 OWASP): Validación de firma binaria y metadatos Image Target
  await recordTest('TC-04', 'Validar firma binaria de imagen y estructura de metadata 8th Wall (Sección 2.5.4 y 2.10.2)', () => {
    assert.throws(() => {
      service.validateUploadedAsset({
        filename: 'falso_poster.png',
        mimeType: 'image/png',
        sizeBytes: 120000,
        magicBytes: [0xff, 0xd8, 0xff, 0xe0], // Cabecera JPEG en archivo declarado como PNG
        width: 960,
        height: 1280,
        contrastScore: 78,
      })
    }, /firma binaria/i)

    const metadata = build8thWallTargetMetadata({
      targetId: 'TGT-ARANJUEZ-01',
      targetName: 'afiche_gastronomico_v1',
    })
    assert.ok(metadata.imagePath.endsWith('afiche_gastronomico_v1_luminance.png'))
    assert.strictEqual(metadata.type, 'PLANAR')
    assert.strictEqual(metadata.name, 'afiche_gastronomico_v1')
  })

  // PRUEBA 5 (Sección 2.11.3): Deduplicación idempotente de eventos
  await recordTest('TC-05', 'Deduplicación idempotente de 5 identificadores de evento enviados dos veces (Sección 2.11.3)', async () => {
    await service.saveCampaign(
      {
        campaign_id: 'CMP-ACTIVA-01',
        local_id: localId,
        nombre: 'Festival Gastronómico Aranjuez 2x1',
        estado: 'PUBLICADA',
        fecha_inicio: '2026-11-01',
        fecha_fin: '2026-12-31',
        target: { target_id: 'TGT-01', nombre_tecnico: 'afiche-gastro-01', image_path: 'l.png', properties: { width: 480, height: 640 } },
        content: { media_url: 'spot.mp4', condiciones_texto: 'Válido de lunes a jueves de 18:00 a 21:00.' },
      },
      'GERENCIA',
      '2026-11-10'
    )

    const fiveEvents = [
      { event_id: 'EVT-101', session_id: 'SES-01', campaign_id: 'CMP-ACTIVA-01', campaign_version: 1, event_type: 'SESSION_OPEN', client_time: '2026-11-10T19:00:00Z' },
      { event_id: 'EVT-102', session_id: 'SES-01', campaign_id: 'CMP-ACTIVA-01', campaign_version: 1, event_type: 'CAMERA_READY', client_time: '2026-11-10T19:00:01Z' },
      { event_id: 'EVT-103', session_id: 'SES-01', campaign_id: 'CMP-ACTIVA-01', campaign_version: 1, event_type: 'TARGET_FOUND', payload: { timeToRecognitionMs: 1420 }, client_time: '2026-11-10T19:00:02Z' },
      { event_id: 'EVT-104', session_id: 'SES-01', campaign_id: 'CMP-ACTIVA-01', campaign_version: 1, event_type: 'CONTENT_VIEWED', client_time: '2026-11-10T19:00:03Z' },
      { event_id: 'EVT-105', session_id: 'SES-01', campaign_id: 'CMP-ACTIVA-01', campaign_version: 1, event_type: 'CTA_CLICK', payload: { ctaType: 'VER_CONDICIONES' }, client_time: '2026-11-10T19:00:10Z' },
    ]

    for (const ev of fiveEvents) await service.ingestEvent(ev)
    for (const ev of fiveEvents) await service.ingestEvent(ev) // reintento

    const report = await service.computeCampaignMetrics('CMP-ACTIVA-01', 1)
    assert.strictEqual(report.uniqueEventsCount, 5, 'El total debe conservar exactamente 5 eventos únicos')
    assert.strictEqual(report.indicators.sesionesConReconocimiento.value, 1)
    assert.strictEqual(report.indicators.tasaReconocimientoPorSesion.value, 100)
    assert.strictEqual(report.indicators.sesionesConCTA.value, 100)
  })

  // PRUEBA 6 (Sección 2.8.3 y 2.11.3): Exclusión de intervalos sin imagen seguida o pestaña oculta
  await recordTest('TC-06', 'Excluir tramos con imagen perdida o pestaña oculta del tiempo de seguimiento visible (Sección 2.8.3)', async () => {
    await service.ingestEvent({ event_id: 'EVT-106', session_id: 'SES-01', campaign_id: 'CMP-ACTIVA-01', campaign_version: 1, event_type: 'TRACKING_INTERVAL_CLOSED', payload: { intervalMs: 10000, isTracked: true, isVisible: true, reason: 'IMAGE_LOST' }, client_time: '2026-11-10T19:00:12Z' })
    await service.ingestEvent({ event_id: 'EVT-107', session_id: 'SES-01', campaign_id: 'CMP-ACTIVA-01', campaign_version: 1, event_type: 'TRACKING_INTERVAL_CLOSED', payload: { intervalMs: 15000, isTracked: false, isVisible: true, reason: 'UNTRACKED_GAP' }, client_time: '2026-11-10T19:00:27Z' })
    await service.ingestEvent({ event_id: 'EVT-108', session_id: 'SES-01', campaign_id: 'CMP-ACTIVA-01', campaign_version: 1, event_type: 'TRACKING_INTERVAL_CLOSED', payload: { intervalMs: 8000, isTracked: true, isVisible: true, reason: 'SESSION_STOP' }, client_time: '2026-11-10T19:00:35Z' })

    const report = await service.computeCampaignMetrics('CMP-ACTIVA-01', 1)
    assert.strictEqual(report.indicators.seguimientoVisibleSegundos.valueMs, 18000, '10s + 8s = 18s exactos de seguimiento visible')
    assert.strictEqual(report.indicators.seguimientoVisibleSegundos.valueSec, 18)
  })

  // PRUEBA 7 (Sección 2.6.4 y 2.8.5): Preservación de versión histórica y 'No calculable (N/C)'
  await recordTest('TC-07', 'Conservar versión histórica en reportes y mostrar No calculable (N/C) con denominador cero (Sección 2.6.4 y 2.8.5)', async () => {
    const v2 = await service.saveCampaign(
      {
        campaign_id: 'CMP-ACTIVA-01',
        local_id: localId,
        nombre: 'Festival Gastronómico Aranjuez 2x1 - Edición Actualizada',
        estado: 'PUBLICADA',
        fecha_inicio: '2026-11-01',
        fecha_fin: '2026-12-31',
        target: { target_id: 'TGT-01', nombre_tecnico: 'afiche-gastro-01', image_path: 'l.png', properties: { width: 480, height: 640 } },
        content: { media_url: 'spot_v2.mp4', condiciones_texto: 'Nuevas condiciones extendidas hasta las 22:00.' },
      },
      'GERENCIA',
      '2026-11-10'
    )

    assert.strictEqual(v2.version, 2)
    const reportV1 = await service.computeCampaignMetrics('CMP-ACTIVA-01', 1)
    const reportV2 = await service.computeCampaignMetrics('CMP-ACTIVA-01', 2)

    assert.strictEqual(reportV1.indicators.sesionesConReconocimiento.value, 1, 'La versión 1 conserva intactas sus métricas históricas')
    assert.strictEqual(reportV2.indicators.tasaReconocimientoPorSesion.formatted, 'No calculable (N/C)', 'Sin sesiones elegibles en v2 debe reportar No calculable (N/C) y no 0%')
  })

  // PRUEBA 8 (Sección 2.6.6 y 2.11.2): Campaña vencida consultada por visitante
  await recordTest('TC-08', 'Mostrar aviso de finalización sin reproducir oferta caducada cuando la campaña ha vencido (Sección 2.6.6)', async () => {
    const visitorLookup = await service.getActiveCampaignForVisitor('CMP-ACTIVA-01', '2027-02-01')
    assert.strictEqual(visitorLookup.status, 'EXPIRED')
    assert.strictEqual(visitorLookup.showPromotionalMedia, false)
    assert.deepStrictEqual(visitorLookup.campaign, { campaign_id: 'CMP-ACTIVA-01', estado: 'VENCIDA' })
    assert.strictEqual(visitorLookup.imageTargetData, undefined)
  })

  // PRUEBA 9 (Sección 2.10.1): hash y verificación de contraseñas administrativas
  await recordTest('TC-09', 'Verificar hash scrypt y rechazar contraseña incorrecta (Sección 2.10.1)', () => {
    const stored = hashPassword('clave-segura')
    assert.strictEqual(verifyPassword('clave-segura', stored), true)
    assert.strictEqual(verifyPassword('clave-incorrecta', stored), false)
    assert.strictEqual(verifyPassword('clave-segura', null), false)
  })

  // PRUEBA 10 (Sección 2.8.1): catálogo de eventos validado por el servidor
  await recordTest('TC-10', 'Rechazar tipos de evento fuera del catálogo permitido (Sección 2.8.1)', async () => {
    await assert.rejects(
      () =>
        service.ingestEvent({
          event_id: 'EVT-INVALIDO',
          session_id: 'SES-INVALIDO',
          campaign_id: 'CMP-ACTIVA-01',
          campaign_version: 1,
          event_type: 'EVENTO_INVENTADO',
          client_time: '2026-11-10T19:00:00Z',
        }),
      /no permitido/i
    )
  })

  // PRUEBA 11 (Sección 2.5.4): rutas de image target normalizadas y target_id asociado
  await recordTest('TC-11', 'Normalizar imagePath y asociar target_id en la consulta pública (Sección 2.5.4)', async () => {
    const active = await service.getActiveCampaignForVisitor('CMP-ACTIVA-01', '2026-11-15')
    assert.strictEqual(active.status, 'ACTIVE')
    assert.ok(active.imageTargetData.length > 0)
    assert.ok(active.imageTargetData[0].imagePath.startsWith('/image-targets/'))
    assert.strictEqual(active.imageTargetData[0].targetId, 'TGT-01')
  })

  const tomorrowISO = boliviaDateOffset(1)
  const laterISO = boliviaDateOffset(10)
  const yesterdayISO = boliviaDateOffset(-1)
  const baseCampaign = (overrides = {}) => ({
    campaign_id: 'CMP-VALIDACION',
    local_id: localId,
    nombre: 'Campaña de validación',
    estado: 'EN_PREPARACION',
    fecha_inicio: tomorrowISO,
    fecha_fin: laterISO,
    target: { target_id: 'TGT-VAL', nombre_tecnico: 'afiche-val', image_path: 'l.png', properties: {} },
    content: { media_url: '/media/promo.png', condiciones_texto: 'Condiciones de prueba' },
    ...overrides,
  })

  // PRUEBA 12: fecha de inicio en el pasado
  await recordTest('TC-12', 'Rechazar campaña cuya fecha de inicio es anterior a hoy', async () => {
    await assert.rejects(
      () => service.saveCampaign(baseCampaign({ campaign_id: 'CMP-PASADO', fecha_inicio: yesterdayISO }), 'DIRECCION_MARKETING'),
      /anterior a hoy/i
    )
  })

  // PRUEBA 13: fecha de fin anterior al inicio
  await recordTest('TC-13', 'Rechazar fecha de fin anterior a la fecha de inicio', async () => {
    await assert.rejects(
      () => service.saveCampaign(baseCampaign({ campaign_id: 'CMP-FIN', fecha_fin: yesterdayISO }), 'DIRECCION_MARKETING'),
      /anterior a la fecha de inicio/i
    )
  })

  // PRUEBA 14: campos obligatorios de texto
  await recordTest('TC-14', 'Rechazar título de campaña vacío con mensaje explicito', async () => {
    await assert.rejects(
      () => service.saveCampaign(baseCampaign({ campaign_id: 'CMP-SIN-NOMBRE', nombre: '   ' }), 'DIRECCION_MARKETING'),
      /obligatorio/i
    )
  })

  // PRUEBA 15: URL del CTA
  await recordTest('TC-15', 'Rechazar URL del CTA que no usa http/https', async () => {
    await assert.rejects(
      () =>
        service.saveCampaign(
          baseCampaign({
            campaign_id: 'CMP-CTA',
            content: {
              media_url: '/media/promo.png',
              condiciones_texto: 'Condiciones de prueba',
              cta_secundaria_url: 'ftp://no-valido',
            },
          }),
          'DIRECCION_MARKETING'
        ),
      /CTA secundario/i
    )
  })

  // PRUEBA 16: WhatsApp del local
  await recordTest('TC-16', 'Rechazar WhatsApp de contacto con formato invalido', async () => {
    await assert.rejects(
      () =>
        service.registerLocal(
          {
            nombre: 'Local con WhatsApp invalido',
            rubro: 'Gastronomía',
            ubicacion: 'Planta baja',
            contacto_whatsapp: 'abc',
          },
          'DIRECCION_MARKETING'
        ),
      /WhatsApp/i
    )
  })

  // PRUEBA 17: RBAC - Community no crea campañas
  await recordTest('TC-17', 'Denegar creación de campaña al rol Community Manager', async () => {
    await assert.rejects(
      () => service.saveCampaign(baseCampaign({ campaign_id: 'CMP-COM' }), 'COMMUNITY_MANAGER'),
      /Acceso denegado \(403\)/
    )
  })

  // PRUEBA 18: RBAC - solo Gerencia publica
  await recordTest('TC-18', 'Reservar la publicación de campañas para Gerencia', async () => {
    await assert.rejects(
      () =>
        service.saveCampaign(
          baseCampaign({ campaign_id: 'CMP-MKT-PUB', estado: 'PUBLICADA' }),
          'DIRECCION_MARKETING'
        ),
      /Solo Gerencia/i
    )
    assert.doesNotThrow(() => service.authorizeAdminOperation('GERENCIA', 'updateCampaignStatus'))
    assert.doesNotThrow(() => service.authorizeAdminOperation('GERENCIA', 'publishCampaign'))
    assert.deepStrictEqual(capabilitiesFor('DIRECCION_MARKETING'),
      capabilitiesFor('GERENCIA').filter((operation) => operation !== 'publishCampaign'))
    assert.throws(() => service.authorizeAdminOperation('DIRECCION_MARKETING', 'publishCampaign'), { statusCode: 403 })
  })

  // PRUEBA 19: RBAC - Producción gestiona assets, Community no
  await recordTest('TC-19', 'Permitir afiches a Producción y Diseño y medios a Producción y Marketing', async () => {
    assert.strictEqual(service.authorizeAdminOperation('PRODUCCION_DISENO', 'createImageTarget'), true)
    assert.strictEqual(service.authorizeAdminOperation('PRODUCCION_DISENO', 'storeMedia'), true)
    assert.strictEqual(service.authorizeAdminOperation('DIRECCION_MARKETING', 'storeMedia'), true)
    assert.throws(
      () => service.authorizeAdminOperation('COMMUNITY_MANAGER', 'storeMedia'),
      /Acceso denegado \(403\)/
    )
  })

  // PRUEBA 20: RBAC - Tecnología y Operaciones ve telemetría del sistema
  await recordTest('TC-20', 'Reservar el diagnóstico del sistema para Tecnología y Operaciones', async () => {
    assert.strictEqual(service.authorizeAdminOperation('TECNOLOGIA_OPERACIONES', 'viewHealth'), true)
    assert.strictEqual(service.authorizeAdminOperation('TECNOLOGIA_OPERACIONES', 'writeNfcTag'), true)
    assert.throws(() => service.authorizeAdminOperation('COMMUNITY_MANAGER', 'viewHealth'), /Acceso denegado \(403\)/)
    const health = await service.getSystemHealth()
    assert.strictEqual(health.ok, true)
    assert.ok(health.eventos >= 1)
  })

  // PRUEBA 21: Gerencia puede crear y editar campañas además de aprobarlas
  await recordTest('TC-21', 'Permitir a Gerencia crear campañas en preparación', async () => {
    const saved = await service.saveCampaign(baseCampaign({ campaign_id: 'CMP-GER-BORRADOR' }), 'GERENCIA')
    assert.strictEqual(saved.estado, 'EN_PREPARACION')
    assert.doesNotThrow(() => service.authorizeAdminOperation('GERENCIA', 'updateCampaignContent'))
    assert.doesNotThrow(() => service.authorizeAdminOperation('GERENCIA', 'updateCampaignStatus'))
    assert.doesNotThrow(() => service.authorizeAdminOperation('GERENCIA', 'registerLocal'))
    assert.doesNotThrow(() => service.authorizeAdminOperation('GERENCIA', 'createImageTarget'))
    assert.doesNotThrow(() => service.authorizeAdminOperation('GERENCIA', 'storeMedia'))
    assert.doesNotThrow(() => service.authorizeAdminOperation('GERENCIA', 'viewHealth'))
    assert.doesNotThrow(() => service.authorizeAdminOperation('GERENCIA', 'writeNfcTag'))
  })

  // PRUEBA 22: URL pública del QR apunta directamente a la experiencia AR
  await recordTest('TC-22', 'Construir la URL AR del QR con la base pública y el ID codificado', async () => {
    const { campaignArUrl } = await import('../src/server/poster-qr.mjs')
    assert.strictEqual(
      campaignArUrl('CMP-QR-01', 'https://webar.ejemplo.test/'),
      'https://webar.ejemplo.test/ar/CMP-QR-01'
    )
    assert.strictEqual(campaignArUrl('camp/qr 1', ''), '/ar/camp%2Fqr%201')
  })

  // PRUEBA 23: QR camuflado en la franja inferior, legible y sin tapar el tracking superior
  await recordTest('TC-23', 'Incrustar un QR legible en la franja inferior del afiche', async () => {
    const { composePosterWithQr } = await import('../src/server/poster-qr.mjs')
    const poster = await sharp(Buffer.from(QR_TEST_POSTER_SVG)).png().toBuffer()
    const composed = await composePosterWithQr({
      buffer: poster,
      campaignId: 'CMP-COMPOSE-QR',
      baseUrl: 'https://webar.ejemplo.test',
    })

    assert.strictEqual(composed.url, 'https://webar.ejemplo.test/ar/CMP-COMPOSE-QR')
    const meta = await sharp(composed.buffer).metadata()
    assert.strictEqual(meta.width, QR_TEST_WIDTH)
    assert.strictEqual(meta.height, QR_TEST_HEIGHT)
    assert.ok(composed.layout.stripHeight <= QR_TEST_HEIGHT * 0.3, 'La franja no debe superar el 30 % del afiche')
    assert.ok(
      composed.layout.boxSize + composed.layout.labelHeight + 2 * composed.layout.pad <= composed.layout.stripHeight,
      'El QR y su etiqueta deben caber en la franja inferior'
    )

    const { data: raw, info } = await sharp(composed.buffer).raw().toBuffer({ resolveWithObject: true })
    const qrLeft = composed.layout.qrLeft + composed.layout.quietZone
    const qrTop = composed.layout.qrTop + composed.layout.quietZone
    let darkModule = null
    let lightModule = null
    for (let y = 0; y < composed.modules.size && (!darkModule || !lightModule); y++) {
      for (let x = 0; x < composed.modules.size; x++) {
        const value = composed.modules.data[y * composed.modules.size + x]
        if (value === 1 && !darkModule) darkModule = [x, y]
        if (value === 0 && !lightModule) lightModule = [x, y]
        if (darkModule && lightModule) break
      }
    }
    assert.ok(darkModule && lightModule, 'La matriz QR debe tener módulos claros y oscuros')
    const centerOf = ([x, y]) => [
      Math.floor(qrLeft + (x + 0.5) * composed.layout.moduleSize),
      Math.floor(qrTop + (y + 0.5) * composed.layout.moduleSize),
    ]
    const darkPixel = samplePixel(raw, info.channels, QR_TEST_WIDTH, ...centerOf(darkModule))
    const lightPixel = samplePixel(raw, info.channels, QR_TEST_WIDTH, ...centerOf(lightModule))
    assert.ok(brightness(darkPixel) < 120, 'Un módulo oscuro debe conservar contraste oscuro')
    assert.ok(brightness(lightPixel) > 200, 'Un módulo claro debe conservar contraste claro')

    const originalRaw = await sharp(poster).raw().toBuffer({ resolveWithObject: true })
    assert.deepStrictEqual(
      samplePixel(originalRaw.data, originalRaw.info.channels, QR_TEST_WIDTH, 20, 20),
      samplePixel(raw, info.channels, QR_TEST_WIDTH, 20, 20),
      'El área superior usada para tracking no debe modificarse'
    )
  })

  // PRUEBA 24: el target se regenera desde el afiche final y guarda la URL del QR
  await recordTest('TC-24', 'Regenerar el image target desde el afiche con QR y persistir su URL', async () => {
    const { composePosterWithQr } = await import('../src/server/poster-qr.mjs')
    const targetsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webar-qr-'))
    try {
      const { createTarget } = await import('../src/server/target-upload.mjs')
      const assets = fileAssets(targetsDir)
      const serviceQr = new PaseoAranjuezCoreService(repository, { assets, baseUrl: 'https://webar.ejemplo.test' })
      const poster = await sharp(Buffer.from(QR_TEST_POSTER_SVG)).png().toBuffer()
      const form = await testPosterForm(poster, 'CMP-SERVICIO-QR', serviceQr.baseUrl)
      const created = await createTarget(form, serviceQr, assets)

      assert.strictEqual(created.qrAccessUrl, 'https://webar.ejemplo.test/ar/CMP-SERVICIO-QR')
      const originalFile = path.join(targetsDir, path.basename(created.originalPath))
      assert.ok(fs.existsSync(originalFile), 'El target debe conservar el afiche final con QR')
      const metadataFile = fs.readdirSync(targetsDir).find((file) => file.endsWith('.json'))
      const metadata = JSON.parse(fs.readFileSync(path.join(targetsDir, metadataFile), 'utf-8'))
      assert.strictEqual(metadata.qrAccessUrl, created.qrAccessUrl)
      const expected = await composePosterWithQr({
        buffer: poster,
        campaignId: 'CMP-SERVICIO-QR',
        baseUrl: 'https://webar.ejemplo.test',
      })
      const saved = await sharp(originalFile).metadata()
      assert.strictEqual(saved.width, QR_TEST_WIDTH)
      assert.strictEqual(saved.height, QR_TEST_HEIGHT)

      const savedRaw = await sharp(originalFile).raw().toBuffer({ resolveWithObject: true })
      const qrLeft = expected.layout.qrLeft + expected.layout.quietZone + expected.layout.moduleSize / 2
      const qrTop = expected.layout.qrTop + expected.layout.quietZone + expected.layout.moduleSize / 2
      const darkPixel = samplePixel(
        savedRaw.data,
        savedRaw.info.channels,
        QR_TEST_WIDTH,
        Math.floor(qrLeft),
        Math.floor(qrTop)
      )
      assert.ok(brightness(darkPixel) < 200, 'El afiche guardado debe contener los módulos del QR')

      await service.saveCampaign(
        baseCampaign({
          campaign_id: 'CMP-SERVICIO-QR',
          target: {
            target_id: 'TGT-QR',
            nombre_tecnico: 'afiche-con-qr',
            image_path: created.imagePath,
            qr_access_url: created.qrAccessUrl,
            properties: {},
          },
        }),
        'DIRECCION_MARKETING'
      )
      const campaigns = await service.listCampaigns()
      const found = campaigns.find((c) => c.campaign_id === 'CMP-SERVICIO-QR')
      assert.strictEqual(found.targets[0].qr_access_url, created.qrAccessUrl)
    } finally {
      fs.rmSync(targetsDir, { recursive: true, force: true })
    }
  })

  // PRUEBA 25: un afiche sin campaña destino no puede generar un QR directo
  await recordTest('TC-25', 'Rechazar afiches sin identificador de campaña para evitar QR genéricos', async () => {
    const targetsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webar-qr-'))
    try {
      const { createTarget } = await import('../src/server/target-upload.mjs')
      const assets = fileAssets(targetsDir)
      const serviceQr = new PaseoAranjuezCoreService(repository, { assets, baseUrl: 'https://webar.ejemplo.test' })
      const poster = await sharp(Buffer.from(QR_TEST_POSTER_SVG)).png().toBuffer()
      const form = await testPosterForm(poster)
      await assert.rejects(() => createTarget(form, serviceQr, assets), /identificador de campaña/i)
    } finally {
      fs.rmSync(targetsDir, { recursive: true, force: true })
    }
  })

  await recordTest('TC-26', 'Mantener activa una campaña durante todo su último día local', async () => {
    const campaign = baseCampaign({
      campaign_id: 'CMP-FIN-INCLUSIVO',
      estado: 'PUBLICADA',
      fecha_inicio: '2026-11-01',
      fecha_fin: '2026-11-15',
      target: {
        target_id: 'TGT-FIN', nombre_tecnico: 'cafe_altura',
        image_path: '/image-targets/cafe_altura_luminance.png', properties: {},
      },
      content: {
        media_url: '/media/promo_cafe_altura.png', condiciones_texto: 'Válida el último día.',
      },
    })
    await service.saveCampaign(campaign, 'GERENCIA', '2026-11-15')
    const result = await service.getActiveCampaignForVisitor('CMP-FIN-INCLUSIVO', '2026-11-15')
    assert.strictEqual(result.status, 'ACTIVE')
  })

  await recordTest('TC-27', 'Asociar varios afiches con su contenido en la misma versión', async () => {
    const campaign = baseCampaign({
      campaign_id: 'CMP-MULTI-AFICHE',
      estado: 'PUBLICADA',
      fecha_inicio: '2026-11-01',
      fecha_fin: '2026-12-31',
      targets: [
        { target_id: 'TGT-MULTI-1', nombre_tecnico: 'cafe_altura', image_path: '/image-targets/cafe_altura_luminance.png', properties: {} },
        { target_id: 'TGT-MULTI-2', nombre_tecnico: 'iconic_models', image_path: '/image-targets/iconic_models_luminance.png', properties: {} },
      ],
      target: undefined,
      content: undefined,
      contents: [
        { media_url: '/media/promo_cafe_altura.png', titulo_promocion: 'Café Altura', condiciones_texto: 'Solo en Café Altura.' },
        { media_url: '/media/promo_iconic_models.png', titulo_promocion: 'Iconic Models', condiciones_texto: 'Solo en Iconic Models.' },
      ],
    })
    await service.saveCampaign(campaign, 'GERENCIA', '2026-11-10')
    const publicResult = await service.getActiveCampaignForVisitor('CMP-MULTI-AFICHE', '2026-11-15')
    assert.strictEqual(publicResult.imageTargetData.length, 2)
    assert.deepStrictEqual(
      publicResult.imageTargetData.map((target) => target.content?.condiciones_texto),
      ['Solo en Café Altura.', 'Solo en Iconic Models.']
    )
  })

  await recordTest('TC-28', 'Crear una nueva versión al editar contenido y conservar la versión publicada anterior', async () => {
    const oldVersion = await service.getCampaignById('CMP-MULTI-AFICHE', 1)
    const updated = await service.updateCampaignContent('CMP-MULTI-AFICHE', {
      titulo_promocion: 'Promoción actualizada',
      condiciones_texto: 'Condiciones nuevas.',
    }, 'DIRECCION_MARKETING')
    const oldAfter = await service.getCampaignById('CMP-MULTI-AFICHE', 1)
    assert.strictEqual(updated.version, 2)
    assert.strictEqual(oldAfter.content.titulo_promocion, oldVersion.content.titulo_promocion)
    assert.strictEqual(oldAfter.content.condiciones_texto, 'Solo en Café Altura.')
    assert.strictEqual(updated.targets.length, 2)
    assert.ok(updated.contents.every((item) => item.titulo_promocion === 'Promoción actualizada'))
  })

  await recordTest('TC-29', 'Filtrar indicadores por período local inclusivo', async () => {
    const inside = await service.computeCampaignMetrics('CMP-ACTIVA-01', 1, {
      from: '2026-11-10', to: '2026-11-10',
    })
    const outside = await service.computeCampaignMetrics('CMP-ACTIVA-01', 1, {
      from: '2026-11-11', to: '2026-11-11',
    })
    assert.strictEqual(inside.uniqueEventsCount, 8)
    assert.strictEqual(outside.uniqueEventsCount, 0)
  })

  await recordTest('TC-30', 'Limitar los estados administrables a preparación, publicada y archivada', async () => {
    await assert.rejects(
      () => service.saveCampaign(baseCampaign({ campaign_id: 'CMP-ESTADO-VENCIDA', estado: 'VENCIDA' }), 'DIRECCION_MARKETING'),
      /estado .* no es válido/i
    )
  })

  await recordTest('TC-31', 'Rechazar afiches cuyo QR apunta a otra campaña', async () => {
    await assert.rejects(
      () => service.saveCampaign(baseCampaign({
        campaign_id: 'CMP-QR-INCORRECTO',
        estado: 'PUBLICADA',
        fecha_inicio: '2026-11-01',
        fecha_fin: '2026-12-31',
        target: {
          target_id: 'TGT-QR-INCORRECTO', nombre_tecnico: 'cafe_altura',
          image_path: '/image-targets/cafe_altura_luminance.png',
          qr_access_url: 'https://webar.example/ar/OTRA-CAMPANA',
        },
        content: { media_url: '/media/promo_cafe_altura.png', condiciones_texto: 'Condiciones' },
      }), 'GERENCIA', '2026-11-10'),
      /misma campaña/i
    )
  })

  await recordTest('TC-32', 'Impedir el arranque de producción sin seguridad y URL HTTPS configuradas', async () => {
    const { securityConfig } = await import('../src/server/security.mjs')
    const valid = { AUTH_SECRET: 'x'.repeat(40), PUBLIC_BASE_URL: 'https://webar.example' }
    const origin = valid.PUBLIC_BASE_URL
    assert.throws(() => securityConfig({ ...valid, AUTH_DISABLED: 'true' }, origin), /AUTH_DISABLED/i)
    assert.throws(() => securityConfig({ ...valid, AUTH_SECRET: '' }, origin), /AUTH_SECRET/i)
    assert.throws(() => securityConfig({ ...valid, PUBLIC_BASE_URL: 'http://webar.example' }, origin), /HTTPS/i)
    assert.throws(() => securityConfig({ ...valid, CORS_ORIGINS: 'http://portal.example' }, origin), /CORS.*HTTPS/i)
  })

  await recordTest('TC-33', 'Bloquear Android anterior a la versión 10 según el alcance del proyecto', () => {
    const sourcePath = path.join(__dirname, '..', 'client', 'src', 'webar', 'capabilities.js')
    const source = fs.readFileSync(sourcePath, 'utf8')
      .replaceAll('export function ', 'function ')
      .replace('export { IOS_SAFARI_MIN, IOS_WEBVIEW_MIN }', '')
      + '\nglobalThis.detectCapabilitiesForTest = detectCapabilities;'
    const context = { Uint8Array, WebAssembly }
    vm.runInNewContext(source, context, { filename: sourcePath })
    const makeInputs = (version) => ({
      navigator: {
        userAgent: `Mozilla/5.0 (Linux; Android ${version}; Pixel) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36`,
        mediaDevices: { getUserMedia() {} },
      },
      window: {
        isSecureContext: true,
        document: { createElement: () => ({ getContext: () => ({}) }) },
        WebAssembly: { validate: () => true },
      },
    })
    const old = context.detectCapabilitiesForTest(...Object.values(makeInputs('9')))
    const supported = context.detectCapabilitiesForTest(...Object.values(makeInputs('10')))
    assert.ok(old.blockers.some((blocker) => blocker.code === 'ANDROID_TOO_OLD'))
    assert.strictEqual(supported.androidVersion.major, 10)
    assert.ok(!supported.blockers.some((blocker) => blocker.code === 'ANDROID_TOO_OLD'))
  })

  const editableCampaign = baseCampaign({
    campaign_id: 'CMP-VERSION-PUBLICA',
    estado: 'PUBLICADA',
    fecha_inicio: yesterdayISO,
    target: { target_id: 'TGT-VERSION-PUBLICA', nombre_tecnico: 'cafe_altura', image_path: '/image-targets/cafe_altura_luminance.png' },
    content: { media_url: '/media/promo_cafe_altura.png', titulo_promocion: 'Promoción original', condiciones_texto: 'Condiciones originales.' },
  })

  await recordTest('TC-34', 'Mantener la publicación al editar un borrador hasta que Gerencia lo publique', async () => {
    const id = editableCampaign.campaign_id
    await service.saveCampaign(editableCampaign, 'GERENCIA', yesterdayISO)
    await service.saveCampaign({ ...editableCampaign, estado: 'EN_PREPARACION' }, 'DIRECCION_MARKETING')
    assert.strictEqual((await service.getActiveCampaignForVisitor(id)).campaign.version, 1)
    const draft = await service.updateCampaignContent(id, { titulo_promocion: 'Promoción revisada' }, 'DIRECCION_MARKETING')
    assert.strictEqual(draft.estado, 'EN_PREPARACION')
    const original = await service.getActiveCampaignForVisitor(id)
    assert.strictEqual(original.status, 'ACTIVE')
    assert.strictEqual(original.campaign.version, 1)
    assert.strictEqual(original.campaign.content.titulo_promocion, 'Promoción original')
    await assert.rejects(() => service.updateCampaignStatus(id, 'PUBLICADA', 'DIRECCION_MARKETING'), { statusCode: 403 })
    await assert.rejects(() => service.updateCampaignStatus(id, 'PUBLICADA', 'GERENCIA', 2), { statusCode: 409 })
    await service.updateCampaignStatus(id, 'PUBLICADA', 'GERENCIA', 3)
    const published = await service.getActiveCampaignForVisitor(id)
    assert.strictEqual(published.campaign.version, 3)
    assert.strictEqual(published.campaign.content.titulo_promocion, 'Promoción revisada')
    await service.updateCampaignStatus(id, 'EN_PREPARACION', 'GERENCIA', 3)
    assert.strictEqual((await service.getCampaignById(id, 1)).estado, 'ARCHIVADA')
    assert.strictEqual((await service.getActiveCampaignForVisitor(id)).status, 'NOT_PUBLISHED')
    await service.updateCampaignStatus(id, 'PUBLICADA', 'GERENCIA', 3)
    await service.updateCampaignStatus(id, 'ARCHIVADA', 'GERENCIA')
    assert.strictEqual((await service.getActiveCampaignForVisitor(id)).status, 'NOT_PUBLISHED')
  })

  await recordTest('TC-35', 'Editar una campaña iniciada conservando su fecha original', async () => {
    const edited = await service.saveCampaign({
      ...editableCampaign, estado: 'EN_PREPARACION', nombre: 'Cambios de campaña vigente',
    }, 'DIRECCION_MARKETING')
    assert.strictEqual(edited.fecha_inicio, yesterdayISO)
    assert.strictEqual(edited.version, 4)
    await assert.rejects(() => service.saveCampaign({
      ...editableCampaign, estado: 'EN_PREPARACION', fecha_inicio: boliviaDateOffset(-2),
    }, 'DIRECCION_MARKETING'), /anterior a hoy/i)
    const archived = await service.saveCampaign({
      ...editableCampaign, estado: 'ARCHIVADA',
    }, 'DIRECCION_MARKETING')
    assert.strictEqual(archived.estado, 'ARCHIVADA')
    await service.updateCampaignStatus(editableCampaign.campaign_id, 'EN_PREPARACION', 'DIRECCION_MARKETING')
    await service.updateCampaignStatus(editableCampaign.campaign_id, 'ARCHIVADA', 'DIRECCION_MARKETING')
    assert.strictEqual((await service.getActiveCampaignForVisitor(editableCampaign.campaign_id)).status, 'NOT_PUBLISHED')
  })

  await recordTest('TC-36', 'Entregar solo aviso y estado cuando una campaña no está disponible', async () => {
    const unpublishedId = 'CMP-PRIVADA'
    await service.saveCampaign({
      ...editableCampaign, campaign_id: unpublishedId, estado: 'EN_PREPARACION', fecha_inicio: tomorrowISO,
      target: { ...editableCampaign.target, target_id: 'TGT-PRIVADA' },
    }, 'DIRECCION_MARKETING')
    const draft = await service.getActiveCampaignForVisitor(unpublishedId)
    assert.strictEqual(draft.status, 'NOT_PUBLISHED')
    assert.deepStrictEqual(draft.campaign, { campaign_id: unpublishedId, estado: 'EN_PREPARACION' })
    await service.updateCampaignStatus(unpublishedId, 'PUBLICADA', 'GERENCIA')
    const future = await service.getActiveCampaignForVisitor(unpublishedId)
    assert.strictEqual(future.status, 'NOT_STARTED')
    assert.deepStrictEqual(future.campaign, { campaign_id: unpublishedId, estado: 'PUBLICADA' })
    assert.strictEqual(future.publicUrl, undefined)
  })

  await recordTest('TC-37', 'Comparar afiches de la misma campaña por versión y período', async () => {
    const campaignId = 'CMP-MULTI-AFICHE'
    const events = [
      ['A', 'TARGET_FOUND', 'TGT-MULTI-1', 1, { timeToRecognitionMs: 1200 }],
      ['B', 'TARGET_RECOVERED', 'TGT-MULTI-2', 1, {}],
      ['C', 'TRACKING_INTERVAL_CLOSED', 'TGT-MULTI-1', 1, { intervalMs: 7200 }],
      ['D', 'CTA_CLICK', 'TGT-MULTI-2', null, {}],
      ['E', 'SESSION_ERROR', null, null, {}],
      ['F', 'CTA_CLICK', 'TGT-MULTI-1', 2, {}],
    ]
    for (const [id, event_type, target_id, target_version, payload] of events) {
      await service.ingestEvent({
        event_id: `EO7-${id}`, session_id: 'EO7-S', campaign_id: campaignId, campaign_version: 1,
        event_type, target_id, target_version, payload, client_time: '2026-11-15T15:00:00Z',
      })
    }
    const period = { from: '2026-11-15', to: '2026-11-15' }
    const report = await service.computeCampaignMetrics(campaignId, 1, period)
    const first = report.byTarget.find((row) => row.targetId === 'TGT-MULTI-1')
    const second = report.byTarget.find((row) => row.targetId === 'TGT-MULTI-2')
    assert.strictEqual(first.metrics.seguimientoVisibleSegundos.valueSec, 7.2)
    assert.strictEqual(first.metrics.sesionesConCTA.numerator, 0)
    assert.strictEqual(second.metrics.sesionesConReconocimiento.value, 1)
    assert.strictEqual(second.metrics.sesionesConCTA.numerator, 1)
    assert.strictEqual(first.uniqueEventsCount + second.uniqueEventsCount, 4)
    assert.strictEqual(report.uniqueEventsCount, 6)
    const emptyPeriod = await service.computeCampaignMetrics(campaignId, 1, { from: '2026-11-16' })
    assert.strictEqual(emptyPeriod.byTarget.length, 2)
    assert.ok(emptyPeriod.byTarget.every((row) => row.uniqueEventsCount === 0))
    const rows = await service.listReports({ latestOnly: false, ...period })
    assert.deepStrictEqual(rows.find((row) => row.campaignId === campaignId && row.version === 1).byTarget, report.byTarget)
    assert.ok(rows.find((row) => row.campaignId === campaignId && row.version === 2).byTarget.every((row) => row.uniqueEventsCount === 0))
  })

  await recordTest('TC-38', 'Atribuir reconocimiento y seguimiento al afiche correcto al cambiar de objetivo', () => {
    const filename = path.join(__dirname, '..', 'client', 'src', 'webar', 'WebARController.js')
    const source = fs.readFileSync(filename, 'utf8')
      .replace(/^import .*$/gm, '')
      .replaceAll('export ', '')
      .replace(/^const APP_VERSION = .*$/m, "const APP_VERSION = '1.0.0'")
      + '\nglobalThis.Controller = WebARController;'
    let now = 1000
    const context = { document: { visibilityState: 'visible' }, performance: { now: () => now } }
    vm.runInNewContext(source, context, { filename })
    const controller = Object.create(context.Controller.prototype)
    const events = []
    Object.assign(controller, {
      targetMap: new Map([
        ['A', { name: 'A', targetId: 'TGT-A', targetVersion: 1 }],
        ['B', { name: 'B', targetId: 'TGT-B', targetVersion: 1 }],
      ]),
      campaign: { estado: 'PUBLICADA' },
      activeIntervalStartMs: null,
      visibleTrackingTotalMs: 0,
      scanningStartMs: 500,
      recognizedTargets: new Set(),
      applyPose() {},
      setState() {},
      async setActiveContent() {},
      recordEvent(type, payload) {
        events.push({ type, target: this.activeTargetMeta?.targetId, intervalMs: payload.intervalMs })
      },
    })
    controller.handleImageFound({ name: 'desconocida' })
    assert.deepStrictEqual(events, [])
    controller.handleImageFound({ name: 'A' })
    now = 1900
    controller.handleImageFound({ name: 'B' })
    controller.handleImageLost({ name: 'A' })
    assert.equal(controller.isTargetCurrentlyTracked, true)
    assert.deepStrictEqual(events.filter((event) => event.type === 'TARGET_FOUND').map((event) => event.target), ['TGT-A', 'TGT-B'])
    assert.deepStrictEqual(events.find((event) => event.type === 'TRACKING_INTERVAL_CLOSED'), {
      type: 'TRACKING_INTERVAL_CLOSED', target: 'TGT-A', intervalMs: 900,
    })
    assert.deepStrictEqual(events.filter((event) => event.type === 'CONTENT_VIEWED').map((event) => event.target), ['TGT-A', 'TGT-B'])
  })

  await recordTest('TC-39', 'Producción configura afiches y contenido de campañas existentes y conserva la publicación de Gerencia', async () => {
    const role = 'PRODUCCION_DISENO'
    assert.strictEqual(service.authorizeAdminOperation(role, 'configureCampaignAssets'), true)
    const existing = await service.getCampaignById('CMP-MULTI-AFICHE')
    const input = {
      ...existing,
      estado: 'EN_PREPARACION',
      contents: existing.contents.map((content) => ({ ...content, cta_secundaria_url: 'https://www.paseoaranjuez.com/' })),
    }
    const draft = await service.saveCampaign(input, role, '2026-11-10')
    assert.strictEqual(draft.version, existing.version + 1)
    assert.strictEqual(draft.estado, 'EN_PREPARACION')
    assert.strictEqual(draft.targets.length, 2)
    assert.strictEqual(draft.contents.length, 2)
    for (const target of draft.targets) {
      const content = draft.contents.find((item) => item.imagen_objetivo_id === target.id)
      assert.ok(content?.media_url)
    }
    const publicCampaign = await service.getActiveCampaignForVisitor(existing.campaign_id, '2026-11-15')
    assert.strictEqual(publicCampaign.campaign.version, 1)
    await assert.rejects(() => service.saveCampaign(baseCampaign({ campaign_id: 'CMP-PRODUCCION-NUEVA' }), role), { statusCode: 403 })
    await assert.rejects(() => service.saveCampaign({ ...input, estado: 'PUBLICADA' }, role, '2026-11-10'), { statusCode: 403 })
    await assert.rejects(() => service.updateCampaignStatus(existing.campaign_id, 'PUBLICADA', role), { statusCode: 403 })
  })

  await recordTest('TC-40', 'Eliminar una campaña completa y sus registros asociados con permisos de Marketing', async () => {
    const id = 'CMP-MULTI-AFICHE'
    const versions = await repository.campaigns({ campaignId: id })
    const unrelated = await service.getCampaignById('CMP-ACTIVA-01')
    await assert.rejects(() => service.deleteCampaign(id, 'PRODUCCION_DISENO'), { statusCode: 403 })
    const result = await service.deleteCampaign(id, 'DIRECCION_MARKETING')
    assert.strictEqual(result.deleted, true)
    assert.deepStrictEqual(await service.listCampaignVersions(id), [])
    assert.strictEqual((await service.getActiveCampaignForVisitor(id)).found, false)
    assert.deepStrictEqual(await repository.events({ campaignId: id }), [])
    assert.strictEqual((await repository.statement('SELECT COUNT(*) AS total FROM sesiones WHERE campaign_id = ?', [id]).first()).total, 0)
    for (const campaign of versions) {
      assert.strictEqual((await repository.statement('SELECT COUNT(*) AS total FROM imagenes_objetivo WHERE campana_id = ?', [campaign.id]).first()).total, 0)
      assert.strictEqual((await repository.statement('SELECT COUNT(*) AS total FROM contenidos WHERE campana_id = ?', [campaign.id]).first()).total, 0)
    }
    assert.strictEqual((await service.getCampaignById('CMP-ACTIVA-01')).id, unrelated.id)
    await assert.rejects(() => service.deleteCampaign(id, 'GERENCIA'), { statusCode: 404 })
  })

  await recordTest('TC-41', 'Eliminar locales sin campañas y proteger los locales que aún tienen campañas', async () => {
    await assert.rejects(() => service.deleteLocal(localId, 'GERENCIA'), { statusCode: 409 })
    assert.ok(await repository.findStore(localId))
    const unused = await service.registerLocal({
      nombre: 'Local temporal para eliminación', rubro: 'Servicios / Oficinas', ubicacion: 'Nivel 1', contacto_whatsapp: '+591 70000000',
    }, 'DIRECCION_MARKETING')
    await assert.rejects(() => service.deleteLocal(unused.id, 'COMMUNITY_MANAGER'), { statusCode: 403 })
    assert.strictEqual((await service.deleteLocal(unused.id, 'GERENCIA')).deleted, true)
    assert.strictEqual(await repository.findStore(unused.id), null)
    await assert.rejects(() => service.deleteLocal(unused.id, 'DIRECCION_MARKETING'), { statusCode: 404 })
  })

  console.log(`\nResumen ISTQB: ${results.filter((r) => r.status === 'PASSED').length}/${results.length} pruebas superadas.`)
}

const runtime = new Miniflare({
  workers: [{
    config: {
      name: 'armodels-tests',
      compatibilityDate: '2026-12-14',
      env: { DB: { type: 'd1', id: 'istqb-tests' } },
      manifest: {
        mainModule: 'worker.mjs',
        modules: {
          'worker.mjs': { type: 'esm', contents: 'export default { fetch() { return new Response(null, { status: 204 }) } }' },
        },
      },
    },
  }],
})

runValidationSuite(runtime).catch((error) => {
  console.error(error)
  process.exitCode = 1
}).finally(() => runtime.dispose())
