const tables = {
  users: ['usuarios_administrativos', 'id usuario password_hash nombre cargo rol activo'],
  stores: ['locales', 'id nombre rubro ubicacion_mall:ubicacion contacto_whatsapp:whatsapp descripcion activo created_at'],
  campaigns: ['campanas', 'id campaign_id version local_id nombre estado fecha_inicio fecha_fin creado_por aprobado_por created_at'],
  targets: ['imagenes_objetivo', 'id target_id version campana_id nombre_tecnico image_path thumbnail_path original_path properties_json contrast_score qr_access_url created_at'],
  contents: ['contenidos', 'id campana_id imagen_objetivo_id tipo_contenido media_url media_size_bytes media_mime_type titulo_promocion condiciones_texto cta_primaria_label cta_secundaria_label cta_secundaria_url overlay_config created_at'],
  sessions: ['sesiones', 'session_id campaign_id campaign_version access_mechanism device_family user_agent engine_version app_version camera_ready scanning_started started_at ended_at'],
  events: ['eventos', 'event_id session_id campaign_id campaign_version target_id target_version event_type payload device_family user_agent engine_version app_version error_category client_time received_at schema_version'],
}

const columns = Object.fromEntries(Object.entries(tables).map(([key, [, list]]) => [
  key,
  Object.fromEntries(list.split(' ').map((entry) => {
    const [column, property = column.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase())] = entry.split(':')
    return [property, column]
  })),
]))
const booleans = new Set(['activo', 'cameraReady', 'scanningStarted'])
const dates = new Set(['createdAt', 'fechaInicio', 'fechaFin', 'startedAt', 'endedAt', 'clientTime', 'receivedAt'])

function row(kind, data) {
  if (!data) return null
  return Object.fromEntries(Object.entries(columns[kind]).map(([property, column]) => {
    const value = data[column]
    if (value != null && dates.has(property)) return [property, new Date(value)]
    return [property, booleans.has(property) ? Boolean(value) : value]
  }))
}

function jsonObject(kind, alias) {
  return `json_object(${Object.values(columns[kind]).map((column) => `'${column}', ${alias}.${column}`).join(', ')})`
}

function bound(value) {
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'boolean') return Number(value)
  return value ?? null
}

class D1Repository {
  constructor(db) {
    this.db = db
  }

  statement(sql, values = []) {
    return this.db.prepare(sql).bind(...values.map(bound))
  }

  async all(sql, values) {
    return (await this.statement(sql, values).all()).results
  }

  makeInsert(kind, data, references = {}) {
    const values = Object.values(data)
    const fields = Object.keys(data)
    const placeholders = fields.map(() => '?')
    for (const [field, [expression, args]] of Object.entries(references)) {
      fields.push(field)
      placeholders.push(expression)
      values.push(...args)
    }
    const names = fields.map((field) => columns[kind][field]).join(', ')
    return [`INSERT INTO ${tables[kind][0]} (${names}) VALUES (${placeholders.join(', ')})`, values]
  }

  async findUser(usuario) {
    return row('users', await this.statement('SELECT * FROM usuarios_administrativos WHERE usuario = ?', [usuario]).first())
  }

  async findStore(id) {
    return row('stores', await this.statement('SELECT * FROM locales WHERE id = ?', [id]).first())
  }

  async createStore(data) {
    const [sql, values] = this.makeInsert('stores', { ...data, id: crypto.randomUUID(), createdAt: new Date() })
    return row('stores', await this.statement(`${sql} RETURNING *`, values).first())
  }

  async updateStore(id, data) {
    const fields = Object.keys(data).map((property) => `${columns.stores[property]} = ?`)
    const result = await this.statement(`UPDATE locales SET ${fields.join(', ')} WHERE id = ? RETURNING *`, [...Object.values(data), id]).first()
    if (!result) throw Object.assign(new Error('El local comercial no existe.'), { statusCode: 404 })
    return row('stores', result)
  }

  async listStores() {
    const stores = await this.all(`
      SELECT l.*, (SELECT COUNT(*) FROM campanas c WHERE c.local_id = l.id) AS campaign_count
      FROM locales l ORDER BY l.nombre
    `)
    return stores.map((store) => ({ ...row('stores', store), campanasCount: store.campaign_count }))
  }

  async deleteStore(id) {
    const deleted = await this.statement(`DELETE FROM locales WHERE id = ?
      AND NOT EXISTS (SELECT 1 FROM campanas WHERE local_id = ?) RETURNING id`, [id, id]).first()
    if (deleted) return { deleted: true, id }
    if (await this.findStore(id)) {
      throw Object.assign(new Error('El local tiene campañas asociadas. Elimina primero sus campañas para poder eliminarlo.'), { statusCode: 409 })
    }
    throw Object.assign(new Error('El local comercial no existe.'), { statusCode: 404 })
  }

  async deleteCampaign(campaignId) {
    const results = await this.db.batch([
      this.statement('DELETE FROM eventos WHERE campaign_id = ?', [campaignId]),
      this.statement('DELETE FROM sesiones WHERE campaign_id = ?', [campaignId]),
      this.statement('DELETE FROM campanas WHERE campaign_id = ?', [campaignId]),
    ])
    if (!results.at(-1).meta.changes) {
      throw Object.assign(new Error('La campaña no existe.'), { statusCode: 404 })
    }
    return { deleted: true, campaign_id: campaignId }
  }

  async campaigns({ campaignId = null, version = null, latestOnly = false } = {}) {
    const conditions = []
    const values = []
    if (campaignId !== null) {
      conditions.push('c.campaign_id = ?')
      values.push(campaignId)
    }
    if (version !== null) {
      conditions.push('c.version = ?')
      values.push(version)
    }
    if (latestOnly) {
      conditions.push('c.version = (SELECT MAX(x.version) FROM campanas x WHERE x.campaign_id = c.campaign_id)')
    }
    const data = await this.all(`
      SELECT c.*, ${jsonObject('stores', 'l')} AS store,
        (SELECT json_group_array(${jsonObject('targets', 't')})
          FROM (SELECT * FROM imagenes_objetivo WHERE campana_id = c.id ORDER BY id) t) AS targets,
        (SELECT json_group_array(${jsonObject('contents', 'm')})
          FROM (SELECT * FROM contenidos WHERE campana_id = c.id ORDER BY id) m) AS contents
      FROM campanas c JOIN locales l ON l.id = c.local_id
      ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
      ORDER BY c.campaign_id ASC, c.version DESC
    `, values)
    return data.map((item) => ({
      ...row('campaigns', item),
      local: row('stores', JSON.parse(item.store)),
      imagenes: JSON.parse(item.targets).map((target) => row('targets', target)),
      contenidos: JSON.parse(item.contents).map((content) => row('contents', content)),
    }))
  }

  async createCampaign(campaign, targets, contents) {
    const createdAt = new Date()
    const key = [campaign.campaignId, campaign.version]
    const campaignRef = ['(SELECT id FROM campanas WHERE campaign_id = ? AND version = ?)', key]
    const queries = [this.makeInsert('campaigns', { ...campaign, createdAt })]
    for (const target of targets) {
      queries.push(this.makeInsert('targets', { ...target, version: campaign.version, createdAt }, { campanaId: campaignRef }))
    }
    for (const { targetId, ...content } of contents) {
      queries.push(this.makeInsert('contents', { ...content, createdAt }, {
        campanaId: campaignRef,
        imagenObjetivoId: ['(SELECT id FROM imagenes_objetivo WHERE target_id = ? AND version = ?)', [targetId, campaign.version]],
      }))
    }
    try {
      await this.db.batch(queries.map(([sql, values]) => this.statement(sql, values)))
    } catch (error) {
      if (error.message.includes('campanas.campaign_id, campanas.version')) {
        throw Object.assign(new Error('La campaña cambió durante la operación. Vuelve a cargarla e inténtalo de nuevo.'), { statusCode: 409 })
      }
      throw error
    }
  }

  async updateCampaignStatus(campaign, estado) {
    const update = this.statement(`
      UPDATE campanas SET estado = ? WHERE id = ? AND estado = ?
        AND version = (SELECT MAX(version) FROM campanas WHERE campaign_id = ?)
    `, [estado, campaign.id, campaign.estado, campaign.campaignId])
    const queries = []
    if (estado === 'EN_PREPARACION' && campaign.estado !== 'EN_PREPARACION') {
      queries.push(this.statement(`
        UPDATE campanas SET estado = 'ARCHIVADA'
          WHERE campaign_id = ? AND version < ? AND estado IN ('PUBLICADA', 'VENCIDA')
            AND EXISTS (SELECT 1 FROM campanas current WHERE current.id = ? AND current.estado = ?
              AND current.version = (SELECT MAX(version) FROM campanas WHERE campaign_id = ?))
      `, [campaign.campaignId, campaign.version, campaign.id, campaign.estado, campaign.campaignId]))
    }
    const changes = await this.db.batch([...queries, update])
    const change = changes.at(-1)
    if (!change.meta.changes) throw Object.assign(new Error('La campaña cambió. Vuelve a cargarla.'), { statusCode: 409 })
  }

  async findEvent(id) {
    return row('events', await this.statement('SELECT * FROM eventos WHERE event_id = ?', [id]).first())
  }

  async recordEvent(session, updates, event) {
    const [sessionSql, sessionArgs] = this.makeInsert('sessions', session)
    const [eventSql, eventArgs] = this.makeInsert('events', event)
    const changes = Object.keys(updates).map((key) => `${columns.sessions[key]} = ?`)
    const conflict = changes.length ? `DO UPDATE SET ${changes.join(', ')}` : 'DO NOTHING'
    try {
      const [, inserted] = await this.db.batch([
        this.statement(`${sessionSql} ON CONFLICT(session_id) ${conflict}`, [...sessionArgs, ...Object.values(updates)]),
        this.statement(`${eventSql} RETURNING *`, eventArgs),
      ])
      return { deduplicated: false, event: row('events', inserted.results[0]) }
    } catch (error) {
      if (!error.message.includes('eventos.event_id')) throw error
      const existing = await this.findEvent(event.eventId)
      if (!existing) throw error
      return { deduplicated: true, event: existing }
    }
  }

  async events({ campaignId = null, version = null, gte = null, lt = null, latestOnly = false } = {}) {
    const conditions = []
    const values = []
    for (const [value, condition] of [
      [campaignId, 'e.campaign_id = ?'],
      [version, 'e.campaign_version = ?'],
      [gte, 'e.client_time >= ?'],
      [lt, 'e.client_time < ?'],
    ]) {
      if (value === null) continue
      conditions.push(condition)
      values.push(value)
    }
    if (latestOnly) {
      conditions.push('e.campaign_version = (SELECT MAX(c.version) FROM campanas c WHERE c.campaign_id = e.campaign_id)')
    }
    const data = await this.all(`SELECT e.* FROM eventos e ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''} ORDER BY e.client_time, e.rowid`, values)
    return data.map((item) => row('events', item))
  }

  health() {
    return this.statement(`SELECT (SELECT COUNT(*) FROM locales) AS locales,
      (SELECT COUNT(*) FROM campanas) AS campanas, (SELECT COUNT(*) FROM sesiones) AS sesiones,
      (SELECT COUNT(*) FROM eventos) AS eventos`).first()
  }
}

module.exports = { D1Repository }
