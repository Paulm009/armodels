import { useState } from 'react'
import { api } from '../api.js'
import { hasCapability } from '../permissions.js'

function reportKey(row) {
  return JSON.stringify([row.campaignId, row.version, row.targetId ?? null])
}

function displayMetrics(row) {
  const metrics = row.metrics
  return [
    metrics.sesionesConReconocimiento.denominator,
    metrics.sesionesConReconocimiento.value,
    metrics.tiempoHastaReconocimientoMs.formatted,
    metrics.seguimientoVisibleSegundos.valueSec,
    row.targetId ? metrics.sesionesConCTA.numerator : metrics.sesionesConCTA.formatted,
    metrics.frecuenciaDePerdidas.lossesPerMinute ?? 'N/C',
    row.targetId ? metrics.tasaErrorDeSesion.numerator : metrics.tasaErrorDeSesion.formatted,
  ]
}

function csvCell(value) {
  if (typeof value === 'number') return String(value)
  const text = String(value ?? '')
  const safeText = /^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text
  return '"' + safeText.replaceAll('"', '""') + '"'
}

export default function Reports({ reports, capabilities = [] }) {
  const mayViewAllVersions = hasCapability(capabilities, 'viewAllVersions')
  const [loadedRows, setRows] = useState(null)
  const [includeAll, setIncludeAll] = useState(false)
  const [campaignFilter, setCampaignFilter] = useState('ALL')
  const [view, setView] = useState('campaign')
  const [targetFilter, setTargetFilter] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [appliedPeriod, setAppliedPeriod] = useState({ from: '', to: '' })
  const [selectedKey, setSelectedKey] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  const rows = loadedRows ?? reports ?? []
  const campaignIds = [...new Set(rows.map((row) => row.campaignId))]
  const campaignRows = rows.filter((row) => campaignFilter === 'ALL' || row.campaignId === campaignFilter)
  const byTarget = view === 'target'
  const targetRows = campaignRows.flatMap((row) => (row.byTarget ?? []).map((target) => ({
    ...row,
    ...target,
    targetName: target.name,
  })))
  const keyForTarget = (row) => JSON.stringify([row.campaignId, row.targetId])
  const targetOptions = new Map(targetRows.map((row) => [keyForTarget(row), row]))
  const filtered = byTarget
    ? targetRows.filter((row) => !targetFilter || keyForTarget(row) === targetFilter)
    : campaignRows
  const selected = filtered.find((row) => reportKey(row) === selectedKey)

  const loadReport = async (period, versions = includeAll) => {
    if (period.from && period.to && period.from > period.to) {
      setError('La fecha inicial no puede ser posterior a la fecha final.')
      return
    }
    setLoading(true)
    setError(null)
    try {
      setRows(await api.listReports(versions, period))
      setAppliedPeriod(period)
      setIncludeAll(versions)
      setSelectedKey(null)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const exportCsv = () => {
    const headers = [
      'Campaña',
      'Versión',
      'Estado',
      ...(byTarget ? ['Afiche', 'ID del afiche'] : []),
      'Sesiones',
      'Con reconocimiento',
      'Tiempo hasta reconocimiento',
      'Seguimiento (s)',
      'Sesiones con CTA',
      'Pérdidas / minuto',
      byTarget ? 'Sesiones con error' : 'Tasa de error',
    ]
    const rowsCsv = filtered.map((row) => [
      row.title, row.version, row.estado,
      ...(byTarget ? [row.targetName, row.targetId] : []),
      ...displayMetrics(row),
    ])
    const csv = [headers, ...rowsCsv].map((row) => row.map(csvCell).join(',')).join('\r\n')
    const blob = new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8;' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = byTarget ? 'reportes_aranjuez_por_afiche.csv' : 'reportes_aranjuez_webar.csv'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display font-extrabold text-xl">Reportes</h1>
          <p className="text-sm text-[#657069]">Indicadores operativos por campaña, versión y afiche</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <button disabled={loading} onClick={() => loadReport(appliedPeriod)} className="px-4 py-2.5 rounded-xl bg-white border border-[#dcdad2] text-sm font-semibold hover:bg-[#f4f3ee]">
            Actualizar
          </button>
          {mayViewAllVersions && (
            <button disabled={loading} onClick={() => loadReport(appliedPeriod, !includeAll)} className="px-4 py-2.5 rounded-xl bg-white border border-[#dcdad2] text-sm font-semibold hover:bg-[#f4f3ee]">
              {includeAll ? 'Solo última versión' : 'Ver todas las versiones'}
            </button>
          )}
          <button disabled={loading || filtered.length === 0} onClick={exportCsv} className="btn-primary px-4 py-2.5 rounded-xl text-sm font-bold">
            Exportar CSV
          </button>
        </div>
      </div>

      {error && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">{error}</div>}

      <div className="flex flex-wrap gap-3">
        <label className="flex items-center gap-2 text-xs text-[#657069]">
          Desde
          <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="px-3 py-2 rounded-xl border border-[#dcdad2] bg-white text-sm text-[#18241e]" />
        </label>
        <label className="flex items-center gap-2 text-xs text-[#657069]">
          Hasta
          <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="px-3 py-2 rounded-xl border border-[#dcdad2] bg-white text-sm text-[#18241e]" />
        </label>
        <button disabled={loading} onClick={() => loadReport({ from: fromDate, to: toDate })} className="px-4 py-2.5 rounded-xl bg-white border border-[#dcdad2] text-sm font-semibold hover:bg-[#f4f3ee]">
          Aplicar período
        </button>
        <button disabled={loading} onClick={() => { setFromDate(''); setToDate(''); loadReport({ from: '', to: '' }) }} className="px-4 py-2.5 rounded-xl bg-white border border-[#dcdad2] text-sm font-semibold hover:bg-[#f4f3ee]">
          Quitar período
        </button>
        <select
          value={campaignFilter}
          onChange={(e) => { setCampaignFilter(e.target.value); setTargetFilter(''); setSelectedKey(null) }}
          className="px-4 py-2.5 rounded-xl border border-[#dcdad2] bg-white text-sm"
          aria-label="Filtrar por campaña"
        >
          <option value="ALL">Todas las campañas</option>
          {campaignIds.map((id) => (
            <option key={id} value={id}>
              {id}
            </option>
          ))}
        </select>
        <select
          value={view}
          onChange={(e) => { setView(e.target.value); setTargetFilter(''); setSelectedKey(null) }}
          className="px-4 py-2.5 rounded-xl border border-[#dcdad2] bg-white text-sm"
          aria-label="Agrupar indicadores por"
        >
          <option value="campaign">Por campaña y versión</option>
          <option value="target">Por afiche</option>
        </select>
        {byTarget && (
          <select
            value={targetFilter}
            onChange={(e) => { setTargetFilter(e.target.value); setSelectedKey(null) }}
            className="max-w-full px-4 py-2.5 rounded-xl border border-[#dcdad2] bg-white text-sm"
            aria-label="Filtrar por afiche"
          >
            <option value="">Todos los afiches</option>
            {[...targetOptions].map(([key, row]) => (
              <option key={key} value={key}>{row.title} · {row.targetName}</option>
            ))}
          </select>
        )}
        <div className="px-4 py-2.5 rounded-xl bg-[#f4f3ee] text-xs text-[#657069]">
          {loading ? 'Cargando…' : `${filtered.length} fila(s)${appliedPeriod.from || appliedPeriod.to ? ` · ${appliedPeriod.from || 'inicio'} – ${appliedPeriod.to || 'hoy'}` : ''}`}
        </div>
      </div>

      {byTarget && (
        <p className="text-xs text-[#657069]">
          Cada fila cuenta sesiones con eventos asociados a ese afiche. Una sesión puede aparecer en varios afiches.
          Los eventos sin afiche se conservan en el total de la campaña.
        </p>
      )}
      <div className="card overflow-x-auto">
        <table className="w-full text-sm min-w-[760px]">
          <thead>
            <tr className="bg-[#f4f3ee] text-left text-[#657069] text-xs">
              <th className="px-4 py-3 font-semibold">Campaña</th>
              <th className="px-4 py-3 font-semibold">Versión</th>
              {byTarget && <th className="px-4 py-3 font-semibold">Afiche</th>}
              <th className="px-4 py-3 font-semibold">Sesiones</th>
              <th className="px-4 py-3 font-semibold">Reconocidas</th>
              <th className="px-4 py-3 font-semibold">T. reconocimiento</th>
              <th className="px-4 py-3 font-semibold">Seguimiento (s)</th>
              <th className="px-4 py-3 font-semibold">{byTarget ? 'Sesiones con CTA' : 'CTA'}</th>
              <th className="px-4 py-3 font-semibold">Pérdidas/min</th>
              <th className="px-4 py-3 font-semibold">{byTarget ? 'Sesiones con error' : 'Error'}</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => {
              const key = reportKey(r)
              return (
                <tr
                  key={key}
                  onClick={() => setSelectedKey(key)}
                  className={`border-t border-[#f0efe9] cursor-pointer transition ${
                    selectedKey === key ? 'bg-[#f4f8f1]' : 'hover:bg-[#faf9f5]'
                  }`}
                >
                  <td className="px-4 py-3 font-medium text-[#18241e]">
                    {r.title}
                    {r.local?.nombre ? <div className="text-xs text-[#657069]">{r.local.nombre}</div> : null}
                  </td>
                  <td className="px-4 py-3">v{r.version}</td>
                  {byTarget && <td className="px-4 py-3 break-all">{r.targetName}</td>}
                  {displayMetrics(r).map((metric, index) => <td key={index} className="px-4 py-3">{metric}</td>)}
                </tr>
              )
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={byTarget ? 10 : 9} className="px-4 py-8 text-center text-[#657069]">
                  No hay datos para mostrar.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {selected && (
        <div className="card p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="font-display font-bold text-lg text-[#18241e]">
                {selected.title}{byTarget ? ` · ${selected.targetName}` : ''}
              </h2>
              <p className="text-xs text-[#657069]">
                v{selected.version} · {selected.estado} · {selected.fechaInicio || '—'} → {selected.fechaFin || '—'}
              </p>
            </div>
            <button onClick={() => setSelectedKey(null)} className="text-xs font-semibold text-[#657069] hover:underline">
              Cerrar detalle
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <Metric
              label="Sesiones con reconocimiento"
              value={byTarget ? selected.metrics.sesionesConReconocimiento.value : selected.metrics.sesionesConReconocimiento.formatted}
            />
            {!byTarget && (
              <Metric label="Tasa de reconocimiento" value={selected.metrics.tasaReconocimientoPorSesion.formatted} />
            )}
            <Metric
              label="Tiempo hasta reconocimiento"
              value={selected.metrics?.tiempoHastaReconocimientoMs?.formatted || 'N/C'}
            />
            <Metric
              label="Seguimiento visible"
              value={selected.metrics?.seguimientoVisibleSegundos?.formatted || 'N/C'}
            />
            <Metric label="Sesiones con CTA" value={byTarget ? selected.metrics.sesionesConCTA.numerator : selected.metrics.sesionesConCTA.formatted} />
            <Metric label="Frecuencia de pérdidas" value={selected.metrics?.frecuenciaDePerdidas?.formatted || 'N/C'} />
            <Metric
              label={byTarget ? 'Sesiones con error' : 'Tasa de error de sesión'}
              value={byTarget ? selected.metrics.tasaErrorDeSesion.numerator : selected.metrics.tasaErrorDeSesion.formatted}
            />
            <Metric label="Eventos únicos" value={selected.uniqueEventsCount != null ? String(selected.uniqueEventsCount) : 'N/C'} />
          </div>
          <p className="text-xs text-[#657069]">
            Los indicadores describen actividad registrada; no miden atención, visitas al local ni ventas (Sección 2.8.6).
          </p>
        </div>
      )}
    </div>
  )
}

function Metric({ label, value }) {
  return (
    <div className="rounded-xl border border-[#e6e4dc] bg-[#f8f7f3] p-3">
      <div className="text-[11px] text-[#657069]">{label}</div>
      <div className="font-semibold text-sm text-[#18241e] mt-1">{value}</div>
    </div>
  )
}
