import { useState } from 'react'
import { api, assetUrl } from '../api.js'
import { posterUrl } from '../lib.js'
import PosterSelector from './PosterSelector.jsx'

export default function PosterModal({ campaign, onBack, onClose }) {
  const [nfcStatus, setNfcStatus] = useState({ type: '', message: '' })
  const [nfcWriting, setNfcWriting] = useState(false)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const targets = campaign.targets || []
  const target = targets[selectedIndex] || targets[0]
  const posterSrc = target?.original_path ? assetUrl(target.original_path) : posterUrl({ targets: target ? [target] : [] })
  const downloadSrc = target?.original_path ? assetUrl(target.original_path) : posterSrc
  const qrSrc = api.qrUrl(campaign.campaign_id, 512)
  const configuredUrl = target?.qr_access_url || ''
  const publicUrl = /^https?:/i.test(configuredUrl)
    ? configuredUrl
    : `${window.location.origin}${configuredUrl || `/ar/${campaign.campaign_id}`}`

  const canWriteNfc = typeof window !== 'undefined' && 'NDEFReader' in window

  const writeNfc = async () => {
    if (!canWriteNfc || nfcWriting) return
    setNfcWriting(true)
    setNfcStatus({ type: 'info', message: 'Acerca una tarjeta NFC al dispositivo…' })
    try {
      const ndef = new window.NDEFReader()
      await ndef.write({
        records: [{ recordType: 'url', data: publicUrl }],
      })
      setNfcStatus({ type: 'ok', message: 'Tarjeta NFC grabada con el enlace de la campaña.' })
    } catch (err) {
      if (err?.name === 'NotAllowedError') {
        setNfcStatus({ type: 'error', message: 'Permiso NFC denegado. Autoriza el acceso e inténtalo de nuevo.' })
      } else if (err?.name === 'NotSupportedError') {
        setNfcStatus({ type: 'error', message: 'Este dispositivo/navegador no soporta escritura NFC.' })
      } else if (err?.name === 'NotReadableError') {
        setNfcStatus({ type: 'error', message: 'No se pudo leer/escribir la tarjeta. Acércala y vuelve a intentar.' })
      } else {
        setNfcStatus({ type: 'error', message: err?.message || 'No se pudo grabar la tarjeta NFC.' })
      }
    } finally {
      setNfcWriting(false)
    }
  }

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl)
      setNfcStatus({ type: 'ok', message: 'Enlace copiado. Puedes grabarlo en una app NFC externa.' })
    } catch {
      setNfcStatus({ type: 'error', message: 'No se pudo copiar el enlace.' })
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[92vh]">
        <div className="px-5 py-4 border-b border-[#e6e4dc] flex items-center justify-between">
          <div>
            <h2 className="font-display font-extrabold text-[#18241e]">Afiche objetivo</h2>
            <p className="text-xs text-[#657069] mt-0.5">{campaign.nombre}</p>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-lg hover:bg-[#f4f3ee] text-[#657069]">
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 flex flex-col items-center gap-4">
          <PosterSelector targets={targets} selectedIndex={selectedIndex} onChange={setSelectedIndex} />
          <div className="w-full flex justify-center">
            {posterSrc ? (
              <img
                src={posterSrc}
                alt={`Afiche ${selectedIndex + 1} de ${campaign.nombre}`}
                className="max-h-[52vh] rounded-xl border border-[#e6e4dc] object-contain bg-white"
              />
            ) : (
              <div className="w-full h-64 rounded-xl bg-[#f1f3ef] flex items-center justify-center text-[#657069]">
                Afiche no disponible
              </div>
            )}
          </div>

          <p className="text-sm text-[#657069] text-center max-w-sm">
            Muestra este afiche en la pantalla de este dispositivo y, desde otro dispositivo, pulsa
            «Probar con la cámara» para escanearlo.
          </p>

          <div className="w-full rounded-xl border border-[#e6e4dc] bg-[#f8f7f3] p-4 flex flex-col sm:flex-row items-center gap-4">
            <img src={qrSrc} alt={`Código QR de ${campaign.nombre}`} className="w-32 h-32 rounded-lg bg-white p-1" />
            <div className="text-center sm:text-left space-y-1">
              <div className="font-semibold text-[#18241e] text-sm">QR de acceso AR</div>
              <p className="text-xs text-[#657069]">
                El afiche descargable ya incluye este QR en un sello compacto alineado a la esquina inferior derecha, integrado al color del fondo. También puedes descargarlo por separado para pruebas o piezas adicionales; abre <code>/ar/{campaign.campaign_id}</code>.
              </p>
              <a
                href={qrSrc}
                download={`qr_${campaign.campaign_id}.png`}
                className="inline-block text-xs font-semibold text-[#1b4332] underline break-all"
              >
                Descargar QR
              </a>
              <p className="text-[11px] text-[#657069] break-all">{publicUrl}</p>
            </div>
          </div>

          <div className="w-full rounded-xl border border-[#e6e4dc] bg-[#f8f7f3] p-4 space-y-3">
            <div>
              <div className="font-semibold text-[#18241e] text-sm">Tarjeta NFC (alternativa al QR)</div>
              <p className="text-xs text-[#657069] mt-1">
                Graba el enlace de la campaña en una tarjeta NFC. Al acercar el celular, abrirá <code>/ar/{campaign.campaign_id}</code>.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={writeNfc}
                disabled={!canWriteNfc || nfcWriting}
                className="px-3.5 py-2 rounded-xl bg-[#1b4332] text-white text-xs font-semibold hover:bg-[#143527] disabled:opacity-50"
              >
                {nfcWriting ? 'Acerca la tarjeta…' : 'Grabar tarjeta NFC'}
              </button>
              <button
                type="button"
                onClick={copyUrl}
                className="px-3.5 py-2 rounded-xl border border-[#dcdad2] bg-white text-xs font-semibold text-[#233129] hover:bg-[#f4f3ee]"
              >
                Copiar enlace
              </button>
            </div>
            {!canWriteNfc && (
              <p className="text-[11px] text-[#657069]">
                La escritura NFC directa requiere Chrome en Android con soporte NFC. En otros dispositivos, copia el enlace y grábalo con una app NFC (ej. NFC Tools).
              </p>
            )}
            {nfcStatus.message && (
              <p className={`text-xs ${nfcStatus.type === 'error' ? 'text-red-700' : nfcStatus.type === 'ok' ? 'text-[#1b4332]' : 'text-[#657069]'}`}>
                {nfcStatus.message}
              </p>
            )}
          </div>

          <div className="flex gap-3">
            <button onClick={onBack} className="px-4 py-2.5 rounded-xl border border-[#dcdad2] text-sm font-semibold hover:bg-[#f4f3ee]">
              ← Volver
            </button>
            {downloadSrc && (
              <a
                href={downloadSrc}
                download
                className="btn-primary px-4 py-2.5 rounded-xl text-sm font-bold inline-flex items-center gap-2"
              >
                Descargar afiche
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
