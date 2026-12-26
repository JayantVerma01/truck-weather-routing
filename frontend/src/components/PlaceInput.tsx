import { useEffect, useId, useState, type KeyboardEvent } from 'react'
import { MIN_QUERY_LENGTH, searchPlaces, type Place } from '../lib/places'

type Props = {
  label: string
  placeholder: string
  value: Place | null
  error?: string
  onChange: (place: Place | null) => void
}

export function PlaceInput({ label, placeholder, value, error, onChange }: Props) {
  const id = useId()
  const [text, setText] = useState(value?.label ?? '')
  const [shown, setShown] = useState(value)
  const [options, setOptions] = useState<Place[]>([])
  const [active, setActive] = useState(0)
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<string | null>(null)

  // Follow changes made from outside, such as swapping origin and destination.
  if (value !== shown) {
    setShown(value)
    if (value) setText(value.label)
  }

  useEffect(() => {
    const query = text.trim()
    if (!open || query.length < MIN_QUERY_LENGTH) return
    const request = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const places = await searchPlaces(query, request.signal)
        setOptions(places)
        setActive(0)
        setStatus(places.length ? null : 'No US places match that.')
      } catch (cause) {
        if (request.signal.aborted) return
        setOptions([])
        setStatus(cause instanceof Error ? cause.message : 'Search is not available.')
      }
    }, 220)
    return () => {
      clearTimeout(timer)
      request.abort()
    }
  }, [text, open])

  function type(next: string) {
    setText(next)
    setOpen(true)
    if (value) onChange(null)
    if (next.trim().length < MIN_QUERY_LENGTH) {
      setOptions([])
      setStatus(null)
    }
  }

  function choose(place: Place) {
    setText(place.label)
    setOpen(false)
    setOptions([])
    onChange(place)
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') setOpen(false)
    if (!open || !options.length) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((active + step + options.length) % options.length)
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      choose(options[active])
    }
  }

  const listed = open && options.length > 0
  return (
    <div className="field place">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        role="combobox"
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        value={text}
        aria-expanded={listed}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={listed ? `${id}-${active}` : undefined}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => type(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
      />
      {listed && (
        <ul className="options" id={`${id}-list`} role="listbox" aria-label={label}>
          {options.map((place, index) => (
            <li
              key={place.label}
              id={`${id}-${index}`}
              role="option"
              aria-selected={index === active}
              // Not onPointerEnter, which also fires when the list opens under a resting mouse.
              onPointerMove={() => setActive(index)}
              onPointerDown={(event) => {
                event.preventDefault()
                choose(place)
              }}
            >
              {place.label}
            </li>
          ))}
        </ul>
      )}
      {open && !listed && status && <p className="options note">{status}</p>}
      {error && (
        <p className="field-error" id={`${id}-error`}>
          {error}
        </p>
      )}
    </div>
  )
}
