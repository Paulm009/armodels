/**
 * Autenticación y autorización con criptografía nativa de Node.
 *
 * - Contraseñas: scrypt con sal aleatoria.
 * - Sesión: token firmado con HMAC-SHA256 (formato propio, sin dependencias).
 * - Roles: se verifican en cada solicitud administrativa.
 */
const crypto = require('crypto')

const DEFAULT_SECRET = 'cambia-este-secreto-en-produccion'
const TOKEN_TTL_MS = 8 * 60 * 60 * 1000

function base64url(value) {
  return Buffer.from(value).toString('base64url')
}

function fromBase64url(value) {
  return Buffer.from(value, 'base64url').toString('utf8')
}

function hmac(data, secret) {
  return crypto.createHmac('sha256', secret).update(data).digest('base64url')
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a))
  const bufB = Buffer.from(String(b))
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

function signToken(payload, secret) {
  const body = {
    ...payload,
    exp: Date.now() + TOKEN_TTL_MS,
  }
  const data = base64url(JSON.stringify(body))
  return `${data}.${hmac(data, secret)}`
}

function verifyToken(token, secret) {
  if (!token || typeof token !== 'string') return null
  const [data, signature] = token.split('.')
  if (!data || !signature) return null
  if (!safeEqual(signature, hmac(data, secret))) return null
  try {
    const payload = JSON.parse(fromBase64url(data))
    if (!payload || typeof payload.exp !== 'number' || payload.exp < Date.now()) return null
    return payload
  } catch {
    return null
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex')
  return `scrypt$${salt}$${hash}`
}

function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false
  const [scheme, salt, hash] = stored.split('$')
  if (scheme !== 'scrypt' || !salt || !hash) return false
  const candidate = crypto.scryptSync(String(password), salt, 64).toString('hex')
  return safeEqual(candidate, hash)
}

function extractToken(headers) {
  const header = headers.get('Authorization') || ''
  if (header.toLowerCase().startsWith('bearer ')) return header.slice(7).trim()
  const cookie = headers.get('Cookie') || ''
  const match = cookie.match(/(?:^|;\s*)webar_session=([^;]+)/)
  try { return match ? decodeURIComponent(match[1]) : null } catch { return null }
}

module.exports = { signToken, verifyToken, hashPassword, verifyPassword, extractToken, DEFAULT_SECRET }
