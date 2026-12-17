/** Utilidades de UI para la matriz de permisos devuelta por el servidor. */
export const ROLE_LABELS = {
  DIRECCION_MARKETING: 'Dirección de Marketing',
  GERENCIA: 'Gerencia',
  PRODUCCION_DISENO: 'Producción y Diseño',
  COMMUNITY_MANAGER: 'Community Manager',
  TECNOLOGIA_OPERACIONES: 'Tecnología y Operaciones',
}

export function hasCapability(capabilities, operation) {
  return Array.isArray(capabilities) && capabilities.includes(operation)
}

export function canCreateCampaign(capabilities) {
  return hasCapability(capabilities, 'saveCampaign') && hasCapability(capabilities, 'updateCampaignContent')
}

export function canEditCampaign(capabilities) {
  return hasCapability(capabilities, 'updateCampaignContent')
}

export function canChangeCampaignStatus(capabilities) {
  return hasCapability(capabilities, 'updateCampaignStatus')
}

export function canPublishCampaign(capabilities) {
  return hasCapability(capabilities, 'publishCampaign')
}

export function roleLabel(role) {
  return ROLE_LABELS[role] || role || 'Rol desconocido'
}
