import { useId } from 'react'

export default function PosterSelector({ targets, selectedIndex, onChange }) {
  const id = useId()
  if (targets.length < 2) return null

  return (
    <div className="w-full space-y-1">
      <label htmlFor={id} className="block text-sm font-semibold text-[#18241e]">
        Seleccionar afiche
      </label>
      <select
        id={id}
        value={selectedIndex}
        onChange={(event) => onChange(Number(event.target.value))}
        className="w-full rounded-xl border border-[#dcdad2] bg-white px-3 py-2 text-sm text-[#233129]"
      >
        {targets.map((target, index) => (
          <option key={target.id || target.target_id || index} value={index}>
            Afiche {index + 1} de {targets.length}{target.nombre_tecnico ? ` · ${target.nombre_tecnico}` : ''}
          </option>
        ))}
      </select>
    </div>
  )
}
