import { useEffect, useMemo, useState } from 'react'
import { api } from '../api.js'

export default function NfcProgrammer({ campaigns = [] }) {
  const [campaignId, setCampaignId] = useState('')
  const [url, setUrl] = useState('')
  const [loadingLink, setLoadingLink] = useState(false)
  const [writing, setWriting] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const selectedCampaign = useMemo(
    () => campaigns.find((campaign) => campaign.campaign_id === campaignId),
    [campaigns, campaignId]
  )
  const nfcSupported = typeof window !== 'undefined' && 'NDEFReader' in window
  const secureContext = typeof window !== 'undefined' && window.isSecureContext
  const linkIsHttps = useMemo(() => {
    try {
      return new URL(url).protocol === 'https:'
    } catch {
      return false
    }
  }, [url])

  useEffect(() => {
    if (!campaignId && campaigns.length) setCampaignId(campaigns[0].campaign_id)
  }, [campaignId, campaigns])

  useEffect(() => {
    let active = true
    setUrl('')
    setSuccess('')
    setError('')
    if (!campaignId) return undefined

    setLoadingLink(true)
    api.getNfcCampaignUrl(campaignId)
      .then((result) => {
        if (active) setUrl(result.url)
      })
      .catch((err) => {
        if (active) setError(err.message)
      })
      .finally(() => {
        if (active) setLoadingLink(false)
      })

    return () => {
      active = false
    }
  }, [campaignId])

  async function writeTag() {
    setError('')
    setSuccess('')
    if (!nfcSupported) {
      setError('Este navegador no permite escribir NFC. Usa Chrome en un teléfono Android con NFC.')
      return
    }
    if (!secureContext || !linkIsHttps) {
      setError('La programación NFC requiere abrir el panel y el enlace de la campaña mediante HTTPS público.')
      return
    }
    if (!url) {
      setError('Selecciona una campaña y espera a que se genere su enlace.')
      return
    }

    setWriting(true)
    try {
      // Inicia la solicitud NFC directamente desde el toque del usuario,
      // como exige Web NFC para solicitar permiso y acceder al lector.
      const writeOperation = new window.NDEFReader().write({
        records: [{ recordType: 'url', data: url }],
      })
      await writeOperation
      setSuccess(`Tarjeta programada con ${url}. Retírala y acércala de nuevo para probarla.`)
    } catch (err) {
      if (err?.name === 'NotAllowedError') {
        setError('Se denegó el permiso NFC o la tarjeta está bloqueada para escritura. Verifica el permiso y usa una tarjeta regrabable.')
      } else if (err?.name === 'NotSupportedError' || err?.name === 'NotReadableError') {
        setError('No se detecta NFC disponible. Activa NFC en el teléfono y acerca una etiqueta NDEF compatible.')
      } else if (err?.name === 'NetworkError') {
        setError('Se interrumpió la escritura. Mantén la tarjeta quieta junto al teléfono e inténtalo otra vez.')
      } else {
        setError(err?.message || 'No se pudo escribir la tarjeta NFC.')
      }
    } finally {
      setWriting(false)
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="font-display font-extrabold text-xl">Programar tarjeta NFC</h1>
        <p className="text-sm text-[#657069] mt-1">
          Graba en una tarjeta el enlace directo de una campaña para abrir la experiencia AR al acercar un teléfono.
        </p>
      </div>

      {!nfcSupported && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-sm">
          Web NFC no está disponible en este navegador. Para escribir la tarjeta, abre este panel desde Chrome en un teléfono Android con NFC.
        </div>
      )}
      {!secureContext && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-sm">
          El navegador solo permite acceder al NFC desde HTTPS. Abre el panel con el dominio HTTPS del proyecto.
        </div>
      )}

      <section className="card p-5 sm:p-6 space-y-4">
        <div>
          <label htmlFor="nfc-campaign" className="block text-sm font-semibold text-[#18241e] mb-2">
            Campaña destino
          </label>
          <select
            id="nfc-campaign"
            value={campaignId}
            onChange={(event) => setCampaignId(event.target.value)}
            className="w-full px-3 py-2.5 rounded-xl border border-[#dcdad2] bg-white text-sm"
          >
            {campaigns.length === 0 && <option value="">No hay campañas registradas</option>}
            {campaigns.map((campaign) => (
              <option key={campaign.campaign_id} value={campaign.campaign_id}>
                {campaign.nombre} · {campaign.estado}
              </option>
            ))}
          </select>
        </div>

        <div className="rounded-xl bg-[#f4f8f1] border border-[#d8e9b4] p-3 space-y-1">
          <div className="text-xs font-semibold text-[#4a5750]">Enlace que se grabará</div>
          {loadingLink ? (
            <p className="text-sm text-[#657069]">Preparando enlace…</p>
          ) : url ? (
            <a href={url} target="_blank" rel="noreferrer" className="text-sm text-[#1b4332] underline break-all">{url}</a>
          ) : (
            <p className="text-sm text-[#657069]">Selecciona una campaña para generar el enlace.</p>
          )}
        </div>

        {selectedCampaign?.estado !== 'PUBLICADA' && selectedCampaign && (
          <p className="text-xs text-amber-800">
            La campaña aún no está publicada. Puedes programar la tarjeta ahora; la experiencia se abrirá cuando la campaña esté publicada y vigente.
          </p>
        )}

        {error && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm" role="alert">{error}</div>}
        {success && <div className="p-3 rounded-xl bg-green-50 border border-green-200 text-green-800 text-sm" role="status">{success}</div>}

        <div className="space-y-2 text-xs text-[#657069]">
          <p>1. Abre este panel en Chrome desde un teléfono Android con NFC activado.</p>
          <p>2. Elige la campaña que corresponde al afiche y pulsa el botón de programación.</p>
          <p>3. Acerca una tarjeta NFC NDEF regrabable y mantenla junto al teléfono hasta confirmar.</p>
        </div>

        <button
          type="button"
          onClick={writeTag}
          disabled={writing || loadingLink || !url || !nfcSupported || !secureContext || !linkIsHttps}
          className="btn-primary px-4 py-2.5 rounded-xl text-sm font-bold disabled:opacity-50"
        >
          {writing ? 'Acerca la tarjeta al teléfono…' : 'Grabar enlace en tarjeta NFC'}
        </button>
      </section>
    </div>
  )
}
