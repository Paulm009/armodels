import { DurableObject } from 'cloudflare:workers'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { AssetStore, MediaFile, assetMime, MAX_ASSET_BYTES, readLimited } from './assets.mjs'
import { extractToken, signToken, verifyToken } from './auth.js'
import { PaseoAranjuezCoreService } from './core-service.js'
import { D1Repository } from './d1.js'
import { capabilitiesFor } from './permissions.js'
import { qrPngForCampaign } from './qr.mjs'
import { securityConfig } from './security.mjs'
import { createTarget } from './target-upload.mjs'
import { validateDateQuery, validateLoginInput } from './validation.js'

export { MediaFile }

const JSON_LIMIT = 1024 * 1024
const UPLOAD_LIMIT = 15 * 1024 * 1024
const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), microphone=()',
}

async function json(request, limit = JSON_LIMIT) {
  const contents = await readLimited(request, limit)
  try {
    return contents.byteLength ? JSON.parse(contents.toString('utf8')) : {}
  } catch {
    throw Object.assign(new Error('El cuerpo JSON no es válido.'), { statusCode: 400 })
  }
}

async function form(request, limit) {
  const payload = await readLimited(request, limit)
  try {
    return await new Response(payload, { headers: { 'Content-Type': request.headers.get('Content-Type') || '' } }).formData()
  } catch {
    throw Object.assign(new Error('El formulario no es válido.'), { statusCode: 400 })
  }
}

const service = (c) => c.get('service')
const data = (c) => json(c.req.raw)
const userRole = (c) => c.get('user').rol
const campaignId = (c) => c.req.param('campaignId')
const error = (c, message, status) => c.json({ error: message }, status)

function dateFilter(c) {
  const from = validateDateQuery(c.req.query('from'), 'La fecha inicial del reporte')
  const to = validateDateQuery(c.req.query('to'), 'La fecha final del reporte')
  if (from && to && from > to) {
    throw Object.assign(new Error('La fecha inicial no puede ser posterior a la fecha final.'), { statusCode: 400 })
  }
  return { from, to }
}

function allVersions(c) {
  const all = c.req.query('versions') === 'all'
  if (all) service(c).authorizeAdminOperation(userRole(c), 'viewAllVersions')
  return all
}

function rateLimit(binding) {
  return async (c, next) => {
    const key = c.req.header('CF-Connecting-IP') || 'local'
    const { success } = await c.env[binding].limit({ key })
    if (!success) {
      c.header('Retry-After', '60')
      return error(c, 'Demasiadas solicitudes. Espera un momento e inténtalo de nuevo.', 429)
    }
    await next()
  }
}

function requireAuth(c, next) {
  const { secret, local } = c.get('security')
  const token = extractToken(c.req.raw.headers)
  const user = local && c.env.AUTH_DISABLED === 'true'
    ? { id: 'dev', usuario: 'dev', nombre: 'Modo demostración', rol: 'GERENCIA' }
    : verifyToken(token, secret)
  if (!user) return error(c, 'Sesión no válida o expirada. Inicia sesión de nuevo.', 401)
  c.set('user', user)
  return next()
}

function permit(operation) {
  return (c, next) => {
    service(c).authorizeAdminOperation(userRole(c), operation)
    return next()
  }
}

function write(operation, action, success = 200) {
  return [permit(operation), async (c) => {
    try {
      return c.json(await action(c), success)
    } catch (err) {
      if (!err.statusCode && !err.message.startsWith('D1_')) err.statusCode = 400
      throw err
    }
  }]
}

const api = new Hono().basePath('/api/v1')
api.use('*', async (c, next) => {
  for (const [header, value] of Object.entries(securityHeaders)) c.header(header, value)
  c.header('Cache-Control', 'no-store')
  const origin = new URL(c.req.url).origin
  const security = securityConfig(c.env, origin)
  const assets = new AssetStore(c.env, origin)
  c.set('security', security)
  c.set('assets', assets)
  c.set('service', new PaseoAranjuezCoreService(new D1Repository(c.env.DB), { assets, baseUrl: security.baseUrl }))
  return cors({ origin: security.origins, credentials: true, allowMethods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] })(c, next)
})
api.onError((err, c) => {
  if (err.statusCode) return error(c, err.message, err.statusCode)
  console.error(err)
  return error(c, 'Error interno del servidor.', 500)
})
api.notFound((c) => error(c, 'Ruta no encontrada.', 404))

api.get('/health', (c) => c.json({ ok: true, service: 'paseo-aranjuez-webar' }))
api.post('/auth/login', rateLimit('LOGIN_LIMIT'), async (c) => {
  const { usuario, password } = validateLoginInput(await data(c))
  const user = await service(c).authenticateAdmin(usuario, password)
  if (!user) return error(c, 'Usuario o contraseña incorrectos.', 401)
  const { id, ...profile } = user
  const { secret, local } = c.get('security')
  const token = signToken({ sub: id, ...profile }, secret)
  c.header('Set-Cookie', `webar_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=28800${local ? '' : '; Secure'}`)
  return c.json({ token, user })
})
api.get('/auth/me', requireAuth, (c) => c.json({ user: c.get('user') }))
api.get('/auth/capabilities', requireAuth, (c) => c.json({ role: userRole(c), capabilities: capabilitiesFor(userRole(c)) }))
api.post('/auth/logout', (c) => {
  c.header('Set-Cookie', 'webar_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0')
  return c.body(null, 204)
})

api.get('/public/campaigns/:campaignId', async (c) => {
  const result = await service(c).getActiveCampaignForVisitor(campaignId(c))
  c.header('Cache-Control', 'no-store')
  return c.json(result, result.found ? 200 : 404)
})
api.get('/public/campaigns/:campaignId/qr', async (c) => {
  const result = await service(c).getActiveCampaignForVisitor(campaignId(c))
  if (!result.found) return error(c, 'Campaña no registrada.', 404)
  const { buffer } = await qrPngForCampaign({
    campaignId: campaignId(c), baseUrl: c.get('security').baseUrl, size: c.req.query('size'),
  })
  return c.body(buffer, 200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600' })
})
api.post('/events', rateLimit('EVENTS_LIMIT'), async (c) => {
  try {
    const result = await service(c).ingestEvent(await data(c))
    return c.json(result, result.deduplicated ? 200 : 201)
  } catch (err) {
    if (!err.statusCode && !err.message.startsWith('D1_')) err.statusCode = 400
    throw err
  }
})

// The one-time asset importer is enabled only while its Worker secret exists.
api.put('/migration/assets/:folder/:name', async (c) => {
  const secret = c.env.IMPORT_SECRET
  const received = c.req.header('Authorization') || ''
  if (!secret) return error(c, 'Ruta no encontrada.', 404)
  const expected = `Bearer ${secret}`
  const [a, b] = await Promise.all([received, expected].map((value) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))))
  if (!crypto.subtle.timingSafeEqual(a, b)) return error(c, 'Acceso no autorizado.', 401)
  const path = `/${c.req.param('folder')}/${c.req.param('name')}`
  const mime = assetMime(path)
  if (!mime) return error(c, 'Ruta no válida.', 400)
  const bytes = await readLimited(c.req.raw, MAX_ASSET_BYTES)
  const assets = c.get('assets')
  const etag = await assets.put(path, bytes, mime)
  if (path.startsWith('/image-targets/') && mime === 'application/json') {
    const metadata = JSON.parse(bytes.toString('utf8'))
    if (!metadata.name) metadata.name = c.req.param('name').slice(0, -5)
    const score = c.req.header('X-Contrast-Score')
    await assets.registerTarget(metadata, score === undefined ? null : Number(score))
  }
  return c.body(null, 204, { ETag: etag })
})

api.use('/admin/*', requireAuth)
api.get('/admin/locales', permit('viewLocales'), async (c) => c.json(await service(c).listLocales()))
api.post('/admin/locales', ...write('registerLocal', async (c) => service(c).registerLocal(await data(c), userRole(c)), 201))
api.put('/admin/locales/:id', ...write('updateLocal', async (c) => service(c).updateLocal(c.req.param('id'), await data(c), userRole(c))))
api.delete('/admin/locales/:id', ...write('deleteLocal', async (c) => service(c).deleteLocal(c.req.param('id'), userRole(c))))
api.get('/admin/campaigns', permit('viewCampaigns'), async (c) =>
  c.json(await service(c).listCampaigns({ latestOnly: !allVersions(c) })))
api.post('/admin/campaigns', ...write('updateCampaignContent', async (c) => service(c).saveCampaign(await data(c), userRole(c)), 201))
api.delete('/admin/campaigns/:campaignId', ...write('deleteCampaign', async (c) => service(c).deleteCampaign(campaignId(c), userRole(c))))
api.patch('/admin/campaigns/:campaignId/status', ...write('updateCampaignStatus', async (c) => {
  const { estado, version = null } = await data(c)
  if (version !== null && (!Number.isInteger(version) || version < 1)) {
    throw Object.assign(new Error('La versión debe ser un número entero positivo.'), { statusCode: 400 })
  }
  return service(c).updateCampaignStatus(campaignId(c), estado, userRole(c), version)
}))
api.get('/admin/campaigns/:campaignId/nfc-link', permit('writeNfcTag'), async (c) => {
  const campaign = await service(c).getCampaignById(campaignId(c))
  if (!campaign) return error(c, 'La campaña no existe.', 404)
  const url = new URL(service(c).publicCampaignUrl(campaign.campaign_id))
  url.searchParams.set('source', 'NFC')
  return c.json({ campaignId: campaign.campaign_id, url: url.toString() })
})
api.put('/admin/campaigns/:campaignId/content', ...write('updateCampaignContent', async (c) =>
  service(c).updateCampaignContent(campaignId(c), await data(c), userRole(c))))
api.get('/admin/campaigns/:campaignId/versions', permit('viewCampaigns'), async (c) =>
  c.json(await service(c).listCampaignVersions(campaignId(c))))

api.get('/admin/image-targets', permit('viewImageTargets'), async (c) => c.json(await service(c).listImageTargets()))
api.post('/admin/image-targets', ...write('createImageTarget', async (c) =>
  createTarget(await form(c.req.raw, 48 * 1024 * 1024), service(c), c.get('assets')), 201))
api.post('/admin/media', ...write('storeMedia', async (c) => {
  const fields = await form(c.req.raw, UPLOAD_LIMIT + 32 * 1024)
  const file = fields.get('file')
  if (!(file instanceof File) || fields.getAll('file').length > 1) throw new Error('No se recibió ningún archivo de contenido.')
  return service(c).storeMedia({
    buffer: Buffer.from(await file.arrayBuffer()), mimeType: file.type, sizeBytes: file.size, originalName: file.name,
  })
}, 201))

api.get('/admin/reports', permit('viewReports'), async (c) =>
  c.json(await service(c).listReports({ latestOnly: !allVersions(c), ...dateFilter(c) })))
api.get('/admin/reports/:campaignId', permit('viewReports'), async (c) => {
  const query = c.req.query('version')
  const version = query ? Number(query) : null
  if (version !== null && (!Number.isInteger(version) || version < 1)) {
    return error(c, 'La versión debe ser un número entero positivo.', 400)
  }
  return c.json(await service(c).computeCampaignMetrics(campaignId(c), version, dateFilter(c)))
})
api.get('/admin/health', permit('viewHealth'), async (c) => c.json(await service(c).getSystemHealth()))

export class ApiRuntime extends DurableObject {
  fetch(request) {
    return api.fetch(request, this.env, this.ctx)
  }
}

export default {
  async fetch(request, env) {
    const { origin, pathname } = new URL(request.url)
    if (pathname.startsWith('/api/')) {
      const key = request.headers.get('CF-Connecting-IP') || 'local'
      return env.API_RUNTIME.getByName(key).fetch(request)
    }
    if (pathname.startsWith('/media/') || pathname.startsWith('/image-targets/')) {
      const response = await new AssetStore(env, origin).serve(request)
      const headers = new Headers(response.headers)
      for (const [key, value] of Object.entries(securityHeaders)) headers.set(key, value)
      return new Response(response.body, { status: response.status, headers, encodeBody: 'manual' })
    }
    return new Response(null, { status: 404 })
  },
}
