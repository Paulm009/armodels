import { useState } from 'react'
import { assetUrl } from '../api.js'
import { hasCapability } from '../permissions.js'
import { statusLabel } from '../lib.js'

export default function Assets({ campaigns = [], capabilities = [], onConfigure }) {
  const [campaignId, setCampaignId] = useState('')
  const campaign = campaigns.find((item) => item.campaign_id === campaignId)
  const targets = campaign?.targets || []
  const canConfigure = hasCapability(capabilities, 'configureCampaignAssets')
  const canUpload = hasCapability(capabilities, 'createImageTarget') || hasCapability(capabilities, 'storeMedia')

  if (!canUpload) {
    return <div className="card p-10 text-center text-[#657069]">Tu rol no tiene permisos para gestionar la producción AR.</div>
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display font-extrabold text-xl">Producción AR</h1>
        <p className="text-sm text-[#657069]">Selecciona una campaña para configurar sus afiches, videos e imágenes de realidad aumentada.</p>
      </div>

      <section className="card p-5 space-y-4">
        <div className="space-y-1">
          <label htmlFor="qr-campaign-id" className="block text-sm font-semibold text-[#4a5750]">Campaña destino del QR</label>
          <select
            id="qr-campaign-id"
            value={campaignId}
            onChange={(event) => setCampaignId(event.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-[#dcdad2] bg-white text-sm"
          >
            <option value="">Selecciona una campaña</option>
            {campaigns.map((item) => (
              <option key={item.campaign_id} value={item.campaign_id}>
                {item.nombre} · {item.local?.nombre || item.campaign_id} · {statusLabel(item.estado)}
              </option>
            ))}
          </select>
          {campaigns.length === 0 && <p className="text-sm text-[#657069]">Marketing o Gerencia debe registrar una campaña para que puedas preparar sus afiches y contenido AR.</p>}
        </div>

        {campaign && (
          <div className="space-y-3">
            <p className="text-sm text-[#4a5750]">El QR de los afiches abrirá <code>/ar/{campaign.campaign_id}</code>.</p>
            <p className="text-sm text-[#657069]">El contenido AR es el video o la imagen que aparece al reconocer cada afiche. Puedes asignar uno diferente a cada pieza, junto con sus condiciones y enlace.</p>
            {canConfigure && (
              <button onClick={() => onConfigure(campaign)} className="btn-primary px-4 py-2.5 rounded-xl text-sm font-bold">
                Configurar afiches y contenido AR
              </button>
            )}
            <p className="text-xs text-[#657069]">Guarda la configuración en preparación para que Gerencia pueda revisarla y publicarla.</p>
          </div>
        )}
      </section>

      {campaign && (
        <section className="card p-5 space-y-4">
          <h2 className="font-display font-bold text-[#18241e]">Afiches y contenido guardados</h2>
          {targets.length === 0 ? (
            <p className="text-sm text-[#657069]">Esta campaña todavía no tiene afiches. Abre la configuración para cargarlos y asociar su contenido AR.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {targets.map((target) => {
                const content = campaign.contents?.find((item) => item.imagen_objetivo_id === target.id) || campaign.content
                const src = target.thumbnail_path || target.original_path || target.image_path
                return (
                  <article key={target.id || target.target_id} className="rounded-xl border border-[#e6e4dc] p-3 space-y-3">
                    {src && <img src={assetUrl(src)} alt={target.nombre_tecnico} className="w-full h-48 object-contain rounded-lg bg-[#f1f3ef]" />}
                    <h3 className="text-sm font-semibold text-[#18241e]">{target.nombre_tecnico}</h3>
                    <p className="text-sm text-[#4a5750]">{content?.titulo_promocion || 'Contenido AR sin configurar'}</p>
                    {content?.media_url && (content.media_mime_type === 'video/mp4' ? (
                      <video src={assetUrl(content.media_url)} controls muted playsInline preload="metadata" className="w-full max-h-48 rounded-lg bg-black" />
                    ) : (
                      <img src={assetUrl(content.media_url)} alt={`Contenido AR de ${target.nombre_tecnico}`} className="w-full h-36 object-contain rounded-lg" />
                    ))}
                    {content?.condiciones_texto && <p className="text-xs text-[#657069]">{content.condiciones_texto}</p>}
                  </article>
                )
              })}
            </div>
          )}
        </section>
      )}
    </div>
  )
}
