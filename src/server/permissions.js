/**
 * Matriz de permisos por rol (XP: una única fuente de verdad para RBAC).
 * Operaciones de lectura/base y capacidades por rol.
 */
const BASE_READ = [
  'viewCampaigns',
  'viewLocales',
  'viewReports',
  'viewImageTargets',
  'testExperience',
]

const ROLE_CAPABILITIES = {
  DIRECCION_MARKETING: new Set([
    ...BASE_READ,
    'viewAllVersions',
    'registerLocal',
    'updateLocal',
    'saveCampaign',
    'updateCampaignContent',
    'storeMedia',
  ]),
  PRODUCCION_DISENO: new Set([
    ...BASE_READ,
    'createImageTarget',
    'storeMedia',
    'configureCampaignAssets',
    'updateCampaignContent',
  ]),
  COMMUNITY_MANAGER: new Set(BASE_READ),
  TECNOLOGIA_OPERACIONES: new Set([
    ...BASE_READ,
    'viewAllVersions',
    'viewHealth',
    'writeNfcTag',
  ]),
  GERENCIA: new Set([
    ...BASE_READ,
    'viewAllVersions',
    'updateCampaignStatus',
    'publishCampaign',
    'deleteCampaign',
    'deleteLocal',
  ]),
}

// Gerencia puede realizar todas las operaciones del sistema, incluidas las
// asignadas normalmente a Marketing, Producción y Diseño, y Tecnología.
ROLE_CAPABILITIES.GERENCIA = new Set(Object.values(ROLE_CAPABILITIES).flatMap((capabilities) => Array.from(capabilities)))
ROLE_CAPABILITIES.DIRECCION_MARKETING = new Set(
  Array.from(ROLE_CAPABILITIES.GERENCIA).filter((operation) => operation !== 'publishCampaign')
)

const ROLE_LABELS = {
  DIRECCION_MARKETING: 'Dirección de Marketing',
  GERENCIA: 'Gerencia',
  PRODUCCION_DISENO: 'Producción y Diseño',
  COMMUNITY_MANAGER: 'Community Manager',
  TECNOLOGIA_OPERACIONES: 'Tecnología y Operaciones',
}

function can(role, operation) {
  return Boolean(ROLE_CAPABILITIES[role] && ROLE_CAPABILITIES[role].has(operation))
}

function assertCan(role, operation) {
  if (can(role, operation)) return true
  const error = new Error(
    `Acceso denegado (403): El rol '${ROLE_LABELS[role] || role || 'desconocido'}' no está autorizado para '${operation}'.`
  )
  error.statusCode = 403
  throw error
}

function capabilitiesFor(role) {
  return Array.from(ROLE_CAPABILITIES[role] || []).sort()
}

module.exports = { ROLE_CAPABILITIES, ROLE_LABELS, can, assertCan, capabilitiesFor }
