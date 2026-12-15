import { DEFAULT_SECRET } from './auth.js'

export function securityConfig(env, origin) {
  const local = env.LOCAL_DEVELOPMENT === 'true' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(origin).hostname)
  const secret = env.AUTH_SECRET || (local ? DEFAULT_SECRET : '')
  const baseUrl = new URL(local ? origin : env.PUBLIC_BASE_URL || origin)
  const origins = String(env.CORS_ORIGINS || '').split(',').map((value) => value.trim()).filter(Boolean)
  if (!local) {
    if (env.AUTH_DISABLED === 'true') throw new Error('AUTH_DISABLED no puede estar activo en producción.')
    if (secret.length < 32 || secret === DEFAULT_SECRET) throw new Error('Configura un AUTH_SECRET de al menos 32 caracteres.')
    if (baseUrl.protocol !== 'https:') throw new Error('PUBLIC_BASE_URL debe usar HTTPS.')
    if (!origins.every((value) => URL.canParse(value) && new URL(value).protocol === 'https:')) {
      throw new Error('Todos los orígenes CORS deben usar HTTPS.')
    }
  }
  return { secret, baseUrl: baseUrl.origin, origins, local }
}
