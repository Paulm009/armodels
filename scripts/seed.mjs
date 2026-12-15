/**
 * ============================================================================
 * SEED - Datos iniciales del Sistema WebAR Paseo Aranjuez
 * Usuarios RBAC, locales, campañas versionadas, imágenes objetivo y contenidos.
 * Carga ejemplos en una base D1 local vacía.
 * ============================================================================
 */
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { getPlatformProxy } from 'wrangler'
import { hashPassword } from '../src/server/auth.js'
import { D1Repository } from '../src/server/d1.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PUBLIC_BASE_URL = String(process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '')

function readTargetMetadata(name) {
  const p = path.join(__dirname, '..', 'image-targets', `${name}.json`)
  try {
    return JSON.parse(fs.readFileSync(p, 'utf-8'))
  } catch {
    return null
  }
}

function mediaSize(name) {
  const p = path.join(__dirname, '..', 'public', 'media', name)
  try {
    return fs.statSync(p).size
  } catch {
    return 1024
  }
}

async function main(database) {
  const repository = new D1Repository(database)
  const { locales } = await repository.health()
  const userCount = await database.prepare('SELECT COUNT(*) AS n FROM usuarios_administrativos').first('n')
  if (locales || userCount) {
    console.log('La base local ya contiene datos. Se omitió la carga de ejemplos.')
    return
  }

  async function createUser(data) {
    const id = crypto.randomUUID()
    const [sql, values] = repository.makeInsert('users', { ...data, id })
    await repository.statement(sql, values).run()
    return { id }
  }

  console.log('Insertando usuarios administrativos (RBAC)...')
  const marketing = await createUser({
    usuario: 'marketing',
    passwordHash: hashPassword('marketing123'),
    nombre: 'María Gutiérrez',
    cargo: 'Dirección de Marketing',
    rol: 'DIRECCION_MARKETING',
  })
  const gerencia = await createUser({
    usuario: 'gerencia',
    passwordHash: hashPassword('gerencia123'),
    nombre: 'Carlos Rojas',
    cargo: 'Gerencia General',
    rol: 'GERENCIA',
  })
  await createUser({
    usuario: 'community',
    passwordHash: hashPassword('community123'),
    nombre: 'Ana Beltrán',
    cargo: 'Community Manager',
    rol: 'COMMUNITY_MANAGER',
  })
  await createUser({
    usuario: 'produccion',
    passwordHash: hashPassword('produccion123'),
    nombre: 'Pedro Mamani',
    cargo: 'Producción y Diseño',
    rol: 'PRODUCCION_DISENO',
  })
  await createUser({
    usuario: 'tecnologia',
    passwordHash: hashPassword('tecnologia123'),
    nombre: 'Lucía Rojas',
    cargo: 'Tecnología y Operaciones',
    rol: 'TECNOLOGIA_OPERACIONES',
  })

  console.log('Insertando locales comerciales...')
  const cafeAltura = await repository.createStore({
    nombre: 'Café Altura',
    rubro: 'Gastronomía',
    ubicacion: 'Planta baja · Local de prueba',
    whatsapp: '+591 4 4480000',
    descripcion: 'Local ficticio para pruebas académicas.',
  })
  const iconic = await repository.createStore({
    nombre: 'iconicmodels',
    rubro: 'Gastronomía',
    ubicacion: 'piso 12',
    whatsapp: '+591 4 4480001',
    descripcion: 'Sin descripción adicional.',
  })

  console.log('Insertando campañas versionadas...')

  async function createCampaign({ campaignId, version, localId, nombre, estado, fechaInicio, fechaFin, creadoPor, aprobadoPor, targetName, targetId, content }) {
    const targetMeta = readTargetMetadata(targetName) || {}
    const propertiesJson = JSON.stringify(
      targetMeta.properties || { left: 0, top: 0, width: 480, height: 640, isRotated: false, originalWidth: 480, originalHeight: 640 }
    )
    const imagePath = targetMeta.imagePath || `image-targets/${targetName}_luminance.png`
    const thumbnailPath = `image-targets/${targetName}_thumbnail.png`
    const originalPath = `image-targets/${targetName}_original.png`

    await repository.createCampaign({
      campaignId, version, localId, nombre, estado,
      fechaInicio: new Date(fechaInicio), fechaFin: new Date(fechaFin),
      creadoPor, aprobadoPor,
    }, [{
      targetId, nombreTecnico: targetName, imagePath, thumbnailPath, originalPath,
      propertiesJson, contrastScore: 86,
      qrAccessUrl: `${PUBLIC_BASE_URL}/ar/${encodeURIComponent(campaignId)}`,
    }], [{
      ...content,
      targetId,
      ctaPrimariaLabel: content.ctaPrimariaLabel || 'Ver condiciones',
      ctaSecundariaLabel: content.ctaSecundariaLabel || 'Consultar al local',
      ctaSecundariaUrl: content.ctaSecundariaUrl || 'https://www.paseoaranjuez.com/',
      overlayConfig: JSON.stringify(content.overlayConfig || null),
    }])
  }

  // Café Altura - v1 (Publicada)
  await createCampaign({
    campaignId: 'camp-cafe-altura',
    version: 1,
    localId: cafeAltura.id,
    nombre: 'Una pausa para compartir',
    estado: 'PUBLICADA',
    fechaInicio: '2026-11-01',
    fechaFin: '2026-12-31',
    creadoPor: marketing.id,
    aprobadoPor: gerencia.id,
    targetName: 'cafe_altura',
    targetId: 'tgt-cafe-altura',
    content: {
      tipoContenido: 'PANEL_INFORMATIVO',
      mediaUrl: '/media/promo_cafe_altura.png',
      mediaSizeBytes: mediaSize('promo_cafe_altura.png'),
      mediaMimeType: 'image/png',
      tituloPromocion: '2 × 1 en capuchinos',
      condicionesTexto: '2 × 1 en capuchinos medianos de lunes a viernes. Campaña ficticia únicamente para pruebas de seguimiento de imágenes con 8th Wall.',
      overlayConfig: { posX: 12, posY: 10, widthPct: 76, filename: 'promo_cafe_altura.png' },
    },
  })

  // iconic models - v1, v2 (historial) y v3 (Publicada)
  await createCampaign({
    campaignId: 'camp-iconic',
    version: 1,
    localId: iconic.id,
    nombre: 'iconic models',
    estado: 'ARCHIVADA',
    fechaInicio: '2026-09-01',
    fechaFin: '2026-09-30',
    creadoPor: marketing.id,
    aprobadoPor: gerencia.id,
    targetName: 'iconic_models',
    targetId: 'tgt-iconic-models',
    content: {
      tipoContenido: 'PANEL_INFORMATIVO',
      mediaUrl: '/media/promo_iconic_models.png',
      mediaSizeBytes: mediaSize('promo_iconic_models.png'),
      mediaMimeType: 'image/png',
      tituloPromocion: 'Colección verano',
      condicionesTexto: 'Promoción sujeta a disponibilidad en el local iconicmodels de Paseo Aranjuez.',
      overlayConfig: { posX: 13, posY: 4, widthPct: 77, filename: 'promo_iconic_models.png' },
    },
  })
  await createCampaign({
    campaignId: 'camp-iconic',
    version: 2,
    localId: iconic.id,
    nombre: 'iconic models',
    estado: 'ARCHIVADA',
    fechaInicio: '2026-10-01',
    fechaFin: '2026-10-31',
    creadoPor: marketing.id,
    aprobadoPor: gerencia.id,
    targetName: 'iconic_models',
    targetId: 'tgt-iconic-models',
    content: {
      tipoContenido: 'PANEL_INFORMATIVO',
      mediaUrl: '/media/promo_iconic_models.png',
      mediaSizeBytes: mediaSize('promo_iconic_models.png'),
      mediaMimeType: 'image/png',
      tituloPromocion: 'Colección otoño',
      condicionesTexto: 'Promoción sujeta a disponibilidad en el local iconicmodels de Paseo Aranjuez.',
      overlayConfig: { posX: 13, posY: 4, widthPct: 77, filename: 'promo_iconic_models.png' },
    },
  })
  await createCampaign({
    campaignId: 'camp-iconic',
    version: 3,
    localId: iconic.id,
    nombre: 'iconic models',
    estado: 'PUBLICADA',
    fechaInicio: '2026-11-01',
    fechaFin: '2026-12-31',
    creadoPor: marketing.id,
    aprobadoPor: gerencia.id,
    targetName: 'iconic_models',
    targetId: 'tgt-iconic-models',
    content: {
      tipoContenido: 'PANEL_INFORMATIVO',
      mediaUrl: '/media/promo_iconic_models.png',
      mediaSizeBytes: mediaSize('promo_iconic_models.png'),
      mediaMimeType: 'image/png',
      tituloPromocion: 'Nueva colección',
      condicionesTexto: 'Promoción sujeta a disponibilidad en el local iconicmodels de Paseo Aranjuez.',
      overlayConfig: { posX: 13, posY: 4, widthPct: 77, filename: 'promo_iconic_models.png' },
    },
  })

  console.log('Seed completado correctamente.')
}

const runtime = await getPlatformProxy({ persist: { path: '.wrangler/state/v3' } })
try {
  await main(runtime.env.DB)
} finally {
  await runtime.dispose()
}
