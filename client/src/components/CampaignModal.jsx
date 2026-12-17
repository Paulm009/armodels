import { useEffect, useRef, useState } from 'react'
import { api, assetUrl } from '../api.js'
import { canChangeCampaignStatus, canPublishCampaign, hasCapability } from '../permissions.js'
import {
  addDaysISO,
  hasErrors,
  readImageSize,
  todayISO,
  validateAssetFile,
  validateCampaignInput,
} from '../validation.js'

function emptyForm() {
  return {
    nombre: '',
    local_id: '',
    estado: 'EN_PREPARACION',
    fecha_inicio: todayISO(),
    fecha_fin: addDaysISO(30),
    titulo_promocion: '',
    condiciones_texto: '',
    cta_label: 'Ver condiciones',
    cta_url: 'https://www.paseoaranjuez.com/',
    target_names: ['cafe_altura'],
    media_url: '/media/promo_cafe_altura.png',
    media_mime_type: 'image/png',
    media_size_bytes: 1024,
  }
}

function inferMediaMime(url) {
  const u = (url || '').toLowerCase()
  if (u.endsWith('.mp4')) return 'video/mp4'
  if (u.endsWith('.jpg') || u.endsWith('.jpeg')) return 'image/jpeg'
  if (u.endsWith('.png')) return 'image/png'
  return ''
}

function belongsToCampaign(target, campaignId) {
  if (!target?.qrAccessUrl || !campaignId) return false
  try {
    const path = new URL(target.qrAccessUrl, window.location.origin).pathname.replace(/\/$/, '')
    return path === `/ar/${encodeURIComponent(campaignId)}`
  } catch {
    return false
  }
}

export default function CampaignModal({ editing, locales, capabilities = [], onClose, onSaved, showToast }) {
  const [form, setForm] = useState(() =>
    editing
      ? {
          nombre: editing.nombre || '',
          local_id: editing.local_id || '',
          estado: 'EN_PREPARACION',
          fecha_inicio: editing.fecha_inicio || todayISO(),
          fecha_fin: editing.fecha_fin || addDaysISO(30),
          titulo_promocion: editing.content?.titulo_promocion || '',
          condiciones_texto: editing.content?.condiciones_texto || '',
          cta_label: editing.content?.cta_primaria_label || 'Ver condiciones',
          cta_url: editing.content?.cta_secundaria_url || 'https://www.paseoaranjuez.com/',
          target_names: editing.targets?.map((target) => target.nombre_tecnico).filter(Boolean) || ['cafe_altura'],
          media_url: editing.content?.media_url || '/media/promo_cafe_altura.png',
          media_mime_type: editing.content?.media_mime_type || 'image/png',
          media_size_bytes: editing.content?.media_size_bytes || 1024,
        }
      : emptyForm()
  )
  const [fieldErrors, setFieldErrors] = useState({})
  const [campaignId] = useState(() => editing?.campaign_id || `camp-${Date.now()}`)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState(null)
  const [targets, setTargets] = useState([])
  const [separateContent, setSeparateContent] = useState(Boolean(editing?.contents?.length > 1))
  const [contentByTarget, setContentByTarget] = useState(() => Object.fromEntries(
    (editing?.targets || []).map((target) => {
      const existing = editing.contents?.find((item) => item.imagen_objetivo_id === target.id) || editing.content || {}
      return [target.nombre_tecnico, {
        titulo_promocion: existing.titulo_promocion || editing.nombre || '',
        condiciones_texto: existing.condiciones_texto || '',
        cta_label: existing.cta_primaria_label || 'Ver condiciones',
        cta_url: existing.cta_secundaria_url || '',
        media_url: existing.media_url || '',
        media_mime_type: existing.media_mime_type || 'image/png',
        media_size_bytes: existing.media_size_bytes || 1024,
      }]
    })
  ))
  const [targetsLoading, setTargetsLoading] = useState(true)
  const [uploadingTarget, setUploadingTarget] = useState(false)
  const [uploadingMedia, setUploadingMedia] = useState(false)
  const targetFileRef = useRef(null)
  const mediaFileRef = useRef(null)
  const targetMediaRefs = useRef({})

  const canUploadTarget = hasCapability(capabilities, 'createImageTarget')
  const canUploadMedia = hasCapability(capabilities, 'storeMedia')
  const canPublish = canPublishCampaign(capabilities)
  const canChangeStatus = canChangeCampaignStatus(capabilities)
  const editingTargetNames = new Set((editing?.targets || []).map((target) => target.nombre_tecnico))
  const isTargetForCampaign = (target) => belongsToCampaign(target, campaignId) || editingTargetNames.has(target?.name)

  useEffect(() => {
    let active = true
    api
      .listImageTargets()
      .then((list) => {
        if (!active) return
        const compatible = list.filter(isTargetForCampaign)
        setTargets(list)
        if (!editing) {
          setForm((current) => {
            const existing = (current.target_names || []).filter((name) => compatible.some((t) => t.name === name))
            return { ...current, target_names: existing }
          })
        } else {
          setForm((current) => ({
            ...current,
            target_names: (current.target_names || []).filter((name) => compatible.some((target) => target.name === name)),
          }))
        }
      })
      .catch((e) => {
        if (active) setErr(e.message)
      })
      .finally(() => {
        if (active) setTargetsLoading(false)
      })
    return () => {
      active = false
    }
  }, [editing])

  const set = (key) => (event) => {
    const value = event.target.value
    setForm((current) => ({ ...current, [key]: value }))
    setFieldErrors((current) => ({ ...current, [key]: undefined }))
  }

  const setMediaUrl = (event) => {
    const url = event.target.value
    setForm((current) => ({
      ...current,
      media_url: url,
      media_mime_type: inferMediaMime(url) || current.media_mime_type,
    }))
    setFieldErrors((current) => ({
      ...current,
      media_url: undefined,
      media_mime_type: undefined,
    }))
  }

  const campaignTargets = targets.filter(isTargetForCampaign)
  const selectedTargets = campaignTargets.filter((t) => (form.target_names || []).includes(t.name))

  async function handleTargetFile(event) {
    const file = event.target.files && event.target.files[0]
    event.target.value = ''
    if (!file) return

    const errors = validateAssetFile(file, 'target')
    if (errors.file) {
      setFieldErrors((current) => ({ ...current, target_file: errors.file }))
      return
    }
    const size = await readImageSize(file)
    if (size && (size.width < 640 || size.height < 480)) {
      setFieldErrors((current) => ({
        ...current,
        target_file: `Resolución insuficiente (${size.width}×${size.height}). Mínimo 640 × 480 px.`,
      }))
      return
    }

    setUploadingTarget(true)
    setErr(null)
    setFieldErrors((current) => ({ ...current, target_file: undefined }))
    try {
      const created = await api.createImageTarget(file, campaignId)
      setTargets((list) => {
        const withoutDup = list.filter((t) => t.name !== created.name)
        return [...withoutDup, created].sort((a, b) => a.name.localeCompare(b.name))
      })
      setForm((current) => ({ ...current, target_names: Array.from(new Set([...(current.target_names || []), created.name])) }))
      showToast && showToast('Afiche con QR de campaña creado correctamente.')
    } catch (e) {
      setErr(e.message)
    } finally {
      setUploadingTarget(false)
    }
  }

  async function handleMediaFile(event, targetName = null) {
    const file = event.target.files && event.target.files[0]
    event.target.value = ''
    if (!file) return

    const errors = validateAssetFile(file, 'media')
    if (errors.file) {
      setFieldErrors((current) => ({ ...current, media_file: errors.file }))
      return
    }

    setUploadingMedia(true)
    setErr(null)
    setFieldErrors((current) => ({ ...current, media_file: undefined }))
    try {
      const media = await api.uploadMedia(file)
      if (targetName) {
        setContentByTarget((current) => ({
          ...current,
          [targetName]: {
            ...current[targetName],
            media_url: media.url,
            media_mime_type: media.mimeType,
            media_size_bytes: media.sizeBytes || file.size,
          },
        }))
      } else {
        setForm((current) => ({
          ...current,
          media_url: media.url,
          media_mime_type: media.mimeType,
          media_size_bytes: media.sizeBytes || file.size,
        }))
      }
      showToast && showToast('Contenido AR subido correctamente.')
    } catch (e) {
      setErr(e.message)
    } finally {
      setUploadingMedia(false)
    }
  }

  async function handleSave() {
    const errors = validateCampaignInput({ ...form, campaign_id: campaignId }, {
      originalStartDate: editing?.fecha_inicio,
    })
    if (form.estado === 'PUBLICADA' && !canPublish) {
      errors.estado = 'Solo Gerencia puede aprobar y publicar una campaña.'
    }
    if (form.estado === 'ARCHIVADA' && !canChangeStatus) {
      errors.estado = 'No tienes permiso para archivar una campaña.'
    }
    setFieldErrors(errors)
    if (hasErrors(errors)) {
      setErr('Corrige los campos marcados antes de guardar la campaña.')
      return
    }

    setSaving(true)
    setErr(null)

    const targets = selectedTargets.map((target) => ({
      target_id: editing?.targets?.find((previousTarget) => previousTarget.nombre_tecnico === target.name)?.target_id
        || `tgt-${target.name}`,
      nombre_tecnico: target.name,
      image_path: target.imagePath || `/image-targets/${target.name}_luminance.png`,
      thumbnail_path: target.thumbnail || `/image-targets/${target.name}_thumbnail.png`,
      original_path: target.originalPath || `/image-targets/${target.name}_original.png`,
      properties: target.properties || {},
      contrast_score: target.contrastScore ?? target.contrast_score ?? 80,
      qr_access_url: target.qrAccessUrl,
    }))

    const makeContent = (source) => {
      const mediaUrl = (source.media_url || '').trim()
      const mime = source.media_mime_type || inferMediaMime(mediaUrl) || 'image/png'
      return {
        tipo_contenido: mime.startsWith('video/') ? 'VIDEO_MP4' : 'PANEL_INFORMATIVO',
        media_url: mediaUrl,
        media_mime_type: mime,
        media_size_bytes: Number(source.media_size_bytes || 1024),
        titulo_promocion: (source.titulo_promocion || form.titulo_promocion).trim() || form.nombre.trim(),
        condiciones_texto: (source.condiciones_texto || form.condiciones_texto).trim() || 'Promoción sujeta a disponibilidad en el local.',
        cta_primaria_label: (source.cta_label || form.cta_label).trim(),
        cta_secundaria_label: 'Consultar al local',
        cta_secundaria_url: (source.cta_url || form.cta_url).trim(),
        overlay_config: { posX: 13, posY: 4, widthPct: 77, filename: mediaUrl.split('/').pop() },
      }
    }
    const content = makeContent(form)
    const contents = separateContent
      ? selectedTargets.map((target) => makeContent(contentByTarget[target.name] || form))
      : undefined

    const payload = {
      campaign_id: campaignId,
      local_id: form.local_id,
      nombre: form.nombre.trim(),
      estado: form.estado,
      fecha_inicio: form.fecha_inicio,
      fecha_fin: form.fecha_fin,
      targets,
      ...(separateContent ? { contents } : { content }),
    }

    try {
      await api.createCampaign(payload)
      onSaved()
    } catch (e) {
      setErr(e.message)
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <div className="px-6 py-5 border-b border-[#e6e4dc] flex items-center justify-between sticky top-0 bg-white">
          <h2 className="font-display font-extrabold text-xl text-[#18241e]">
            {editing ? `Editar campaña (creará v${(editing.version || 0) + 1})` : 'Nueva campaña'}
          </h2>
          <button onClick={onClose} className="w-8 h-8 rounded-lg hover:bg-[#f4f3ee] text-[#657069]">
            ✕
          </button>
        </div>

        <div className="px-6 py-5 space-y-4">
          {err && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">{err}</div>}

          <Field label="Título de la campaña" error={fieldErrors.nombre}>
            <input
              value={form.nombre}
              onChange={set('nombre')}
              className={fieldCls(fieldErrors.nombre)}
              aria-invalid={Boolean(fieldErrors.nombre)}
              placeholder="Ej. Una pausa para compartir"
            />
          </Field>

          <Field label="Local comercial" error={fieldErrors.local_id}>
            <select
              value={form.local_id}
              onChange={set('local_id')}
              className={fieldCls(fieldErrors.local_id)}
              aria-invalid={Boolean(fieldErrors.local_id)}
            >
              <option value="">Selecciona un local…</option>
              {locales.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.nombre}
                </option>
              ))}
            </select>
          </Field>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field
              label="Estado"
              error={fieldErrors.estado}
              hint={!canPublish ? 'La publicación la aprueba Gerencia desde la tarjeta de la campaña.' : null}
            >
              <select
                value={form.estado}
                onChange={set('estado')}
                className={fieldCls(fieldErrors.estado)}
                aria-invalid={Boolean(fieldErrors.estado)}
              >
                <option value="EN_PREPARACION">En preparación</option>
                {canPublish && <option value="PUBLICADA">Publicada</option>}
                {canChangeStatus && <option value="ARCHIVADA">Archivada</option>}
              </select>
            </Field>
            <Field label="Fecha inicio" error={fieldErrors.fecha_inicio}>
              <input
                type="date"
                value={form.fecha_inicio}
                onChange={set('fecha_inicio')}
                className={fieldCls(fieldErrors.fecha_inicio)}
                aria-invalid={Boolean(fieldErrors.fecha_inicio)}
              />
            </Field>
            <Field label="Fecha fin" error={fieldErrors.fecha_fin}>
              <input
                type="date"
                value={form.fecha_fin}
                onChange={set('fecha_fin')}
                className={fieldCls(fieldErrors.fecha_fin)}
                aria-invalid={Boolean(fieldErrors.fecha_fin)}
              />
            </Field>
          </div>

          <Field label="Título de la promoción (overlay)" error={fieldErrors.titulo_promocion}>
            <input
              value={form.titulo_promocion}
              onChange={set('titulo_promocion')}
              className={fieldCls(fieldErrors.titulo_promocion)}
              aria-invalid={Boolean(fieldErrors.titulo_promocion)}
              placeholder="Ej. 2 × 1 en capuchinos"
            />
          </Field>

          <Field label="Condiciones (texto accesible)" error={fieldErrors.condiciones_texto}>
            <textarea
              value={form.condiciones_texto}
              onChange={set('condiciones_texto')}
              rows={3}
              className={fieldCls(fieldErrors.condiciones_texto)}
              aria-invalid={Boolean(fieldErrors.condiciones_texto)}
            />
          </Field>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Etiqueta CTA" error={fieldErrors.cta_label}>
              <input
                value={form.cta_label}
                onChange={set('cta_label')}
                className={fieldCls(fieldErrors.cta_label)}
                aria-invalid={Boolean(fieldErrors.cta_label)}
              />
            </Field>
            <Field label="URL CTA" error={fieldErrors.cta_url}>
              <input
                value={form.cta_url}
                onChange={set('cta_url')}
                className={fieldCls(fieldErrors.cta_url)}
                aria-invalid={Boolean(fieldErrors.cta_url)}
              />
            </Field>
          </div>

          <Field label="Afiches para el seguimiento (selecciona uno o varios)" error={fieldErrors.target_name}>
            <p className="mb-2 text-[11px] text-[#657069]">El contenido y las condiciones de esta campaña se asociarán a cada afiche seleccionado.</p>
            {targetsLoading ? (
              <p className="text-xs text-[#657069]">Cargando afiches disponibles…</p>
            ) : campaignTargets.length === 0 ? (
              <p className="text-xs text-[#657069]">No hay afiches vinculados a esta campaña. Sube el afiche para generar su QR y objetivo de seguimiento.</p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {campaignTargets.map((t) => (
                  <button
                    type="button"
                    key={t.name}
                    onClick={() => {
                      setForm((current) => {
                        const selected = new Set(current.target_names || [])
                        if (selected.has(t.name)) selected.delete(t.name)
                        else selected.add(t.name)
                        return { ...current, target_names: Array.from(selected) }
                      })
                      setFieldErrors((current) => ({ ...current, target_name: undefined }))
                    }}
                    className={`rounded-xl border p-2 text-left transition ${
                      (form.target_names || []).includes(t.name)
                        ? 'border-[#1b4332] ring-2 ring-[#1b4332]/20 bg-[#f4f8f1]'
                        : 'border-[#dcdad2] hover:border-[#1b4332]/40'
                    }`}
                  >
                    <img
                      src={assetUrl(t.thumbnail || t.imagePath)}
                      alt={t.name}
                      className="w-full h-20 object-cover rounded-lg bg-[#f1f3ef]"
                    />
                    <div className="mt-1.5 text-xs font-semibold text-[#18241e] truncate">{t.name}</div>
                    {t.contrastScore != null && (
                      <div className={`text-[10px] ${t.contrastScore < 35 ? 'text-red-700' : 'text-[#657069]'}`}>
                        Contraste {t.contrastScore}/100
                      </div>
                    )}
                    {(form.target_names || []).includes(t.name) && <div className="text-[10px] text-[#1b4332]">✓ Seleccionado</div>}
                  </button>
                ))}
              </div>
            )}
            {canUploadTarget ? (
              <div className="flex flex-wrap items-center gap-2 mt-2">
                <input ref={targetFileRef} type="file" accept="image/png,image/jpeg" className="hidden" onChange={handleTargetFile} />
                <button
                  type="button"
                  onClick={() => targetFileRef.current?.click()}
                  disabled={uploadingTarget}
                  className="px-3 py-2 rounded-xl border border-[#dcdad2] text-xs font-semibold hover:bg-[#f4f3ee] disabled:opacity-50"
                >
                  {uploadingTarget ? 'Generando objetivo…' : 'Subir nuevo afiche'}
                </button>
                <span className="text-[11px] text-[#657069]">
                  PNG o JPG de al menos 640 × 480 px, máx. 15 MB. El QR de acceso AR se incrusta abajo con el ID de esta campaña.
                </span>
              </div>
            ) : (
              <p className="mt-2 text-[11px] text-[#657069]">
                Selecciona un afiche existente. Tu rol no tiene permiso para subir afiches.
              </p>
            )}
            {fieldErrors.target_file && <p className="text-[11px] text-red-700">{fieldErrors.target_file}</p>}
          </Field>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-[#e6e4dc] bg-[#f8f7f3] p-3">
            <div>
              <div className="text-xs font-semibold text-[#4a5750]">Contenido por afiche</div>
              <div className="text-[11px] text-[#657069]">Puedes compartir un contenido o configurar uno distinto para cada afiche.</div>
            </div>
            <button
              type="button"
              onClick={() => setSeparateContent((value) => !value)}
              className="shrink-0 px-3 py-2 rounded-xl border border-[#dcdad2] bg-white text-xs font-semibold"
            >
              {separateContent ? 'Compartir contenido' : 'Separar por afiche'}
            </button>
          </div>

          {separateContent ? (
            <div className="space-y-4">
              {selectedTargets.map((target) => {
                const content = contentByTarget[target.name] || form
                const setTargetContent = (key, value) => setContentByTarget((current) => ({
                  ...current,
                  [target.name]: { ...(current[target.name] || form), [key]: value },
                }))
                return (
                  <div key={target.name} className="rounded-2xl border border-[#e6e4dc] p-4 space-y-3">
                    <h3 className="text-sm font-bold text-[#18241e]">{target.name}</h3>
                    <Field label="Título de la promoción">
                      <input value={content.titulo_promocion || ''} onChange={(e) => setTargetContent('titulo_promocion', e.target.value)} className={fieldCls()} />
                    </Field>
                    <Field label="Condiciones">
                      <textarea value={content.condiciones_texto || ''} onChange={(e) => setTargetContent('condiciones_texto', e.target.value)} rows={3} className={fieldCls()} />
                    </Field>
                    <Field label="URL del CTA">
                      <input value={content.cta_url || ''} onChange={(e) => setTargetContent('cta_url', e.target.value)} className={fieldCls()} />
                    </Field>
                    <Field label="Medio de este afiche">
                      {canUploadMedia && (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            ref={(element) => { targetMediaRefs.current[target.name] = element }}
                            type="file"
                            accept="video/mp4,image/png,image/jpeg"
                            className="hidden"
                            onChange={(event) => handleMediaFile(event, target.name)}
                          />
                          <button type="button" onClick={() => targetMediaRefs.current[target.name]?.click()} disabled={uploadingMedia} className="px-3 py-2 rounded-xl btn-primary text-xs font-bold disabled:opacity-50">
                            Subir medio
                          </button>
                          <span className="text-[11px] text-[#657069]">MP4, PNG o JPG · máx. 15 MB.</span>
                        </div>
                      )}
                      <input
                        value={content.media_url || ''}
                        onChange={(e) => setTargetContent('media_url', e.target.value)}
                        className={`${fieldCls()} mt-2`}
                        placeholder="/media/promocion.png"
                      />
                      {content.media_url && (content.media_mime_type || inferMediaMime(content.media_url)).startsWith('video/') ? (
                        <video src={assetUrl(content.media_url)} controls muted loop playsInline className="mt-2 w-full max-w-xs rounded-lg border border-[#e6e4dc] bg-black" />
                      ) : content.media_url ? (
                        <img src={assetUrl(content.media_url)} alt={`Medio de ${target.name}`} className="mt-2 w-32 rounded-lg border border-[#e6e4dc]" />
                      ) : null}
                    </Field>
                  </div>
                )
              })}
              {selectedTargets.length === 0 && <p className="text-xs text-red-700">Selecciona al menos un afiche para configurar su contenido.</p>}
            </div>
          ) : (
          <Field
            label="Contenido AR (video o imagen sobre el afiche)"
            error={fieldErrors.media_url || fieldErrors.media_mime_type || fieldErrors.media_size_bytes}
          >
            {canUploadMedia ? (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={mediaFileRef}
                  type="file"
                  accept="video/mp4,image/png,image/jpeg"
                  className="hidden"
                  onChange={handleMediaFile}
                />
                <button
                  type="button"
                  onClick={() => mediaFileRef.current?.click()}
                  disabled={uploadingMedia}
                  className="px-3 py-2 rounded-xl btn-primary text-xs font-bold disabled:opacity-50"
                >
                  {uploadingMedia ? 'Subiendo…' : 'Subir video o imagen'}
                </button>
                <span className="text-[11px] text-[#657069]">MP4 (H.264), PNG o JPG · máx. 15 MB.</span>
              </div>
            ) : (
              <p className="text-[11px] text-[#657069]">
                La subida de medios la realiza Producción y Diseño, Dirección de Marketing o Gerencia. Puedes usar una URL ya aprobada.
              </p>
            )}
            {fieldErrors.media_file && <p className="text-[11px] text-red-700">{fieldErrors.media_file}</p>}
            <input
              value={form.media_url}
              onChange={setMediaUrl}
              className={`${fieldCls(fieldErrors.media_url || fieldErrors.media_mime_type)} mt-2`}
              aria-invalid={Boolean(fieldErrors.media_url || fieldErrors.media_mime_type)}
              placeholder="/media/promo_cafe_altura.png"
            />
            {form.media_url ? (
              (form.media_mime_type || inferMediaMime(form.media_url)).startsWith('video/') ? (
                <video
                  src={assetUrl(form.media_url)}
                  controls
                  muted
                  loop
                  playsInline
                  className="mt-2 w-full max-w-xs rounded-lg border border-[#e6e4dc] bg-black"
                />
              ) : (
                <img src={assetUrl(form.media_url)} alt="vista previa" className="mt-2 w-32 rounded-lg border border-[#e6e4dc]" />
              )
            ) : null}
          </Field>
          )}
        </div>

        <div className="px-6 py-4 border-t border-[#e6e4dc] flex justify-end gap-3 sticky bottom-0 bg-white">
          <button onClick={onClose} className="px-4 py-2.5 rounded-xl border border-[#dcdad2] text-sm font-semibold">
            Cancelar
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="btn-primary px-5 py-2.5 rounded-xl text-sm font-bold disabled:opacity-50"
          >
            {saving ? 'Guardando…' : 'Guardar campaña'}
          </button>
        </div>
      </div>
    </div>
  )
}

const inputCls =
  'w-full px-3.5 py-2.5 rounded-xl border bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#1b4332]/20'

function fieldCls(error) {
  return `${inputCls} ${error ? 'border-red-400' : 'border-[#dcdad2]'}`
}

function Field({ label, error, hint, children }) {
  return (
    <div className="space-y-1.5">
      <label className="text-xs font-semibold text-[#4a5750]">{label}</label>
      {children}
      {hint && !error && <p className="text-[11px] text-[#657069]">{hint}</p>}
      {error && <p className="text-[11px] text-red-700">{error}</p>}
    </div>
  )
}
