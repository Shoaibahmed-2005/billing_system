import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/* ---------------------------------------------------------------- button */

type ButtonVariant = 'primary' | 'ghost' | 'outline' | 'danger' | 'dark'

const variants: Record<ButtonVariant, string> = {
  primary:
    'bg-copper text-bone hover:bg-copper-2 shadow-[0_6px_18px_-6px_rgba(180,113,58,0.7)] hover:shadow-[0_10px_24px_-8px_rgba(180,113,58,0.85)]',
  dark: 'bg-espresso text-bone hover:bg-espresso-2 shadow-[0_6px_18px_-8px_rgba(30,21,16,0.8)]',
  outline: 'bg-card text-ink border border-line-2 hover:border-copper hover:text-copper',
  ghost: 'bg-transparent text-ink-2 hover:bg-bone-2 hover:text-ink',
  danger: 'bg-clay/10 text-clay border border-clay/25 hover:bg-clay hover:text-bone',
}

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  className = '',
  ...rest
}: {
  children: ReactNode
  variant?: ButtonVariant
  size?: 'sm' | 'md' | 'lg'
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const sizes = {
    sm: 'h-9 px-4 text-[13px]',
    md: 'h-11 px-6 text-sm',
    lg: 'h-12 px-8 text-[15px]',
  }
  return (
    <button
      {...rest}
      className={`inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full
        font-semibold tracking-tight
        transition-all duration-200 ease-out active:scale-[0.97]
        disabled:opacity-40 disabled:pointer-events-none
        ${sizes[size]} ${variants[variant]} ${className}`}
    >
      {children}
    </button>
  )
}

/* ----------------------------------------------------------------- input */

export function Field({
  label,
  hint,
  children,
  className = '',
}: {
  label: string
  hint?: string
  children: ReactNode
  className?: string
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.09em] text-muted">
        {label}
      </span>
      {children}
      {hint ? <span className="mt-1 block text-[11px] text-muted">{hint}</span> : null}
    </label>
  )
}

const inputBase =
  'w-full rounded-xl2 border border-line bg-card px-3.5 py-2.5 text-[14px] text-ink outline-none ' +
  'transition-all duration-200 placeholder:text-muted/60 ' +
  'focus:border-copper focus:ring-4 focus:ring-copper/12 hover:border-line-2'

export function Input({ className = '', ...rest }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...rest} className={`${inputBase} ${className}`} />
}

export function TextArea({
  className = '',
  ...rest
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...rest} className={`${inputBase} resize-none leading-relaxed ${className}`} />
}

export function Select({
  className = '',
  children,
  ...rest
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...rest} className={`${inputBase} cursor-pointer appearance-none pr-9 ${className}`}>
      {children}
    </select>
  )
}

export interface SearchSelectOption {
  value: string
  label: string
}

/**
 * A dropdown that keeps the full pick-list behaviour while letting the user
 * type any substring to filter options (instead of native `<select>`'s
 * single-letter jump).
 */
export function SearchSelect({
  value,
  onChange,
  options,
  placeholder = 'Select…',
  searchPlaceholder = 'Search…',
  emptyText = 'No matches',
  allowClear = true,
  className = '',
}: {
  value: string
  onChange: (value: string) => void
  options: SearchSelectOption[]
  placeholder?: string
  searchPlaceholder?: string
  emptyText?: string
  allowClear?: boolean
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const selected = useMemo(() => options.find((o) => o.value === value), [options, value])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter((o) => o.label.toLowerCase().includes(q))
  }, [options, query])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setHighlight(0)
    const id = requestAnimationFrame(() => searchRef.current?.focus())
    const onOutside = (e: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onOutside)
    document.addEventListener('touchstart', onOutside)
    return () => {
      cancelAnimationFrame(id)
      document.removeEventListener('mousedown', onOutside)
      document.removeEventListener('touchstart', onOutside)
    }
  }, [open])

  useEffect(() => {
    setHighlight((h) => (filtered.length === 0 ? 0 : Math.min(h, filtered.length - 1)))
  }, [filtered.length])

  const pick = (next: string) => {
    onChange(next)
    setOpen(false)
  }

  const onSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      setOpen(false)
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHighlight((h) => (filtered.length ? (h + 1) % filtered.length : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHighlight((h) => (filtered.length ? (h - 1 + filtered.length) % filtered.length : 0))
    } else if (e.key === 'Enter' && filtered[highlight]) {
      e.preventDefault()
      pick(filtered[highlight].value)
    }
  }

  return (
    <div ref={rootRef} className={`relative w-full min-w-0 ${className}`}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`${inputBase} flex cursor-pointer items-center justify-between gap-2 text-left`}
      >
        <span className={`truncate ${selected ? 'text-ink' : 'text-muted/60'}`}>
          {selected ? selected.label : placeholder}
        </span>
        <svg
          width="15"
          height="15"
          viewBox="0 0 20 20"
          fill="none"
          className={`shrink-0 text-muted transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        >
          <path
            d="M5 7.5L10 12.5L15 7.5"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {open ? (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-full z-40 mt-1.5 overflow-hidden rounded-xl2 border border-line bg-card shadow-[0_14px_34px_-12px_rgba(30,21,16,0.35)]"
        >
          <div className="flex items-center gap-2 border-b border-line px-3 py-2">
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              className="shrink-0 text-muted"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
              <path d="M20 20l-3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setHighlight(0)
              }}
              onKeyDown={onSearchKeyDown}
              placeholder={searchPlaceholder}
              className="w-full min-w-0 bg-transparent text-[13.5px] text-ink outline-none placeholder:text-muted/60"
            />
            {query ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setQuery('')
                  searchRef.current?.focus()
                }}
                className="shrink-0 rounded px-1 text-[13px] font-bold text-muted hover:text-ink"
              >
                ×
              </button>
            ) : null}
          </div>

          <div className="max-h-60 overflow-y-auto p-1">
            {allowClear && value && !query.trim() ? (
              <button
                type="button"
                onClick={() => pick('')}
                className="w-full rounded-lg px-3 py-2 text-left text-[13px] text-muted transition-colors hover:bg-bone-2 hover:text-ink"
              >
                {placeholder}
              </button>
            ) : null}
            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-center text-[13px] text-muted">{emptyText}</div>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected = opt.value === value
                const isHighlighted = idx === highlight
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setHighlight(idx)}
                    onClick={() => pick(opt.value)}
                    className={`w-full rounded-lg px-3 py-2 text-left text-[13.5px] transition-colors ${
                      isSelected
                        ? 'bg-espresso font-semibold text-bone'
                        : isHighlighted
                          ? 'bg-bone-2 text-ink'
                          : 'text-ink hover:bg-bone-2'
                    }`}
                  >
                    {opt.label}
                  </button>
                )
              })
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}

/* ------------------------------------------------------------------ card */

export function Card({
  children,
  className = '',
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <section
      className={`rounded-[22px] border border-line bg-card shadow-[0_2px_14px_-8px_rgba(42,32,24,0.25)] ${className}`}
    >
      {children}
    </section>
  )
}

export function CardHead({
  title,
  subtitle,
  right,
}: {
  title: string
  subtitle?: string
  right?: ReactNode
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-4 sm:px-6">
      <div>
        <h2 className="font-display text-[19px] font-semibold leading-tight text-ink">{title}</h2>
        {subtitle ? <p className="mt-0.5 text-[12.5px] text-muted">{subtitle}</p> : null}
      </div>
      {right}
    </header>
  )
}

/* ----------------------------------------------------------------- modal */

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  width = 'max-w-2xl',
}: {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  children: ReactNode
  width?: string
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  // Portalled to <body>: the page-entry animation leaves an identity transform
  // on its wrapper, which would otherwise make `position: fixed` resolve
  // against the content column instead of the viewport.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 sm:p-8">
      <div className="anim-fade fixed inset-0 bg-espresso/55 backdrop-blur-[3px]" onClick={onClose} />
      <div
        className={`anim-pop relative z-10 w-full ${width} my-auto rounded-[20px] border border-line bg-card shadow-[0_30px_80px_-20px_rgba(30,21,16,0.55)] sm:rounded-[24px]`}
      >
        <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4 sm:px-6 sm:py-5">
          <div>
            <h3 className="font-display text-[21px] font-semibold leading-tight text-ink">{title}</h3>
            {subtitle ? <p className="mt-0.5 text-[12.5px] text-muted">{subtitle}</p> : null}
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-bone-2 hover:text-ink"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path
                d="M4 4l8 8M12 4l-8 8"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </header>
        <div className="px-5 py-5 sm:px-6">{children}</div>
      </div>
    </div>,
    document.body,
  )
}

/* ---------------------------------------------------------------- pieces */

export function Pill({
  children,
  tone = 'neutral',
}: {
  children: ReactNode
  tone?: 'neutral' | 'copper' | 'sage' | 'clay'
}) {
  const tones = {
    neutral: 'bg-bone-2 text-ink-2',
    copper: 'bg-copper-soft text-copper',
    sage: 'bg-sage/12 text-sage',
    clay: 'bg-clay/12 text-clay',
  }
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.07em] ${tones[tone]}`}
    >
      {children}
    </span>
  )
}

export function Empty({ title, note }: { title: string; note?: string }) {
  return (
    <div className="anim-fade grid place-items-center px-6 py-16 text-center">
      <div className="mb-3 grid h-14 w-14 place-items-center rounded-full bg-bone-2">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" className="text-muted">
          <path
            d="M4 7h16M4 12h16M4 17h10"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      </div>
      <p className="font-display text-[17px] font-semibold text-ink">{title}</p>
      {note ? <p className="mt-1 max-w-sm text-[13px] text-muted">{note}</p> : null}
    </div>
  )
}
