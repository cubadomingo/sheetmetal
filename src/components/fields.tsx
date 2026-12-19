import { useState } from 'react'
import type { Profile } from '../lib/types'
import { fmt, parseIn } from '../lib/units'

export function Dim({
  label,
  value,
  onChange,
  min,
  suffix = '"',
}: {
  label: string
  value: number
  onChange: (v: number) => void
  min?: number
  suffix?: string
}) {
  const [text, setText] = useState(fmt(value))
  const [bad, setBad] = useState(false)
  const [shown, setShown] = useState(value)
  if (shown !== value) {
    // value changed from outside (undo, another field): show it
    setShown(value)
    setText(fmt(value))
    setBad(false)
  }
  const commit = () => {
    const v = parseIn(text)
    if (v === null || (min !== undefined && v < min)) {
      setBad(true)
      return
    }
    setBad(false)
    if (v !== value) onChange(v)
    else setText(fmt(value))
  }
  return (
    <label className="field">
      <span>{label}</span>
      <span className="dim">
        <input
          className={bad ? 'bad' : ''}
          value={text}
          inputMode="decimal"
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
            if (e.key === 'Escape') {
              setText(fmt(value))
              ;(e.target as HTMLInputElement).blur()
            }
          }}
        />
        <em>{suffix}</em>
      </span>
    </label>
  )
}

export function Choice<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: [T, string][]
  onChange: (v: T) => void
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <span className="seg">
        {options.map(([v, text]) => (
          <button key={String(v)} type="button" className={v === value ? 'on' : ''} onClick={() => onChange(v)}>
            {text}
          </button>
        ))}
      </span>
    </label>
  )
}

export function ProfileField({ label, value, onChange }: { label: string; value: Profile; onChange: (p: Profile) => void }) {
  return (
    <div className="profile">
      <Choice
        label={label}
        value={value.shape}
        options={[
          ['rect', 'Rect'],
          ['round', 'Round'],
        ]}
        onChange={(s) => {
          if (s === value.shape) return
          if (s === 'round') onChange({ shape: 'round', d: value.shape === 'rect' ? Math.min(value.w, value.h) : 8 })
          else onChange({ shape: 'rect', w: value.shape === 'round' ? value.d : 12, h: value.shape === 'round' ? value.d : 8 })
        }}
      />
      {value.shape === 'rect' ? (
        <div className="row2">
          <Dim label="Width" value={value.w} min={0.25} onChange={(w) => onChange({ ...value, w })} />
          <Dim label="Height" value={value.h} min={0.25} onChange={(h) => onChange({ ...value, h })} />
        </div>
      ) : (
        <Dim label="Diameter" value={value.d} min={0.25} onChange={(d) => onChange({ ...value, d })} />
      )}
    </div>
  )
}

export function Text({ label, value, onChange, area }: { label: string; value: string; onChange: (v: string) => void; area?: boolean }) {
  return (
    <label className="field">
      <span>{label}</span>
      {area ? (
        <textarea value={value} rows={2} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input value={value} onChange={(e) => onChange(e.target.value)} />
      )}
    </label>
  )
}
