import {
  Check,
  Copy,
  Info,
  TriangleAlert,
  X,
  CircleCheck,
} from 'lucide-react'
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react'
import { createPortal } from 'react-dom'
import { cn, copyText } from '../lib/util'
import { toast, useUi } from '../ui'

/* ---------- logo ---------- */

/** The A.X.I.S. mark, traced from the Figma logo: an open "A" with a node at its apex and a crossbar. */
export function Logo({ size = 28, tile = false }: { size?: number; tile?: boolean }) {
  const mark = (
    <svg width={size} height={size} viewBox="0 0 500 500" fill="none" aria-hidden>
      <g stroke="#10B981" strokeWidth="18" strokeLinecap="round" strokeLinejoin="round">
        <path d="M92 385H168L248 232L330 385H408L248 82Z" />
        <path d="M188 306H308" />
      </g>
      <circle cx="248" cy="228" r="20" fill="#10B981" />
    </svg>
  )
  if (!tile) return mark
  return (
    <div className="grid place-items-center rounded-lg bg-black/40" style={{ width: size * 2.1, height: size * 2.1 }}>
      {mark}
    </div>
  )
}

/* ---------- buttons ---------- */

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'

const variants: Record<Variant, string> = {
  primary:
    'bg-accent text-accent-ink hover:bg-accent-strong shadow-[0_0_0_1px_rgba(16,185,129,0.4),0_6px_20px_-8px_rgba(16,185,129,0.55)]',
  secondary: 'border border-line-strong bg-panel text-ink hover:bg-raised hover:border-faint',
  ghost: 'text-muted hover:text-ink hover:bg-raised',
  danger: 'border border-danger/40 bg-danger/10 text-danger hover:bg-danger/20',
}

export function Button({
  variant = 'primary',
  size = 'md',
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <button
      {...props}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-45',
        size === 'sm' && 'h-7 px-2.5 text-xs',
        size === 'md' && 'h-9 px-4 text-[13px]',
        size === 'lg' && 'h-11 px-5 text-sm',
        variants[variant],
        className,
      )}
    />
  )
}

export function IconButton({
  label,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      {...props}
      aria-label={label}
      title={label}
      className={cn(
        'grid size-8 place-items-center rounded text-muted transition-colors hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent',
        className,
      )}
    />
  )
}

/* ---------- form fields ---------- */

const inputBase =
  'w-full rounded border border-line bg-bg px-3 text-[13px] text-ink placeholder:text-faint transition-colors focus:border-accent/70 focus:outline-none focus:ring-2 focus:ring-accent/20 disabled:cursor-not-allowed disabled:text-faint'

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn(inputBase, 'h-10', className)} />
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cn(inputBase, 'min-h-24 resize-y py-2.5 leading-relaxed', className)} />
}

export function Field({
  label,
  hint,
  error,
  action,
  children,
}: {
  label: string
  hint?: string
  error?: string | null
  action?: ReactNode
  children: (id: string) => ReactNode
}) {
  const id = useId()
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <label htmlFor={id} className="text-xs font-medium text-ink/90">
          {label}
        </label>
        {action}
      </div>
      {children(id)}
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[11px] text-faint">{hint}</p>
      ) : null}
    </div>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative h-5 w-9 shrink-0 rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
        checked ? 'border-accent bg-accent/80' : 'border-line-strong bg-raised',
      )}
    >
      <span
        className={cn(
          'absolute top-0.5 size-3.5 rounded-full bg-ink transition-all',
          checked ? 'left-[18px]' : 'left-0.5',
        )}
      />
    </button>
  )
}

/* ---------- small display bits ---------- */

type Tone = 'accent' | 'warn' | 'danger' | 'info' | 'muted'

const toneClass: Record<Tone, string> = {
  accent: 'border-accent/30 bg-accent/10 text-accent-strong',
  warn: 'border-warn/30 bg-warn/10 text-warn',
  danger: 'border-danger/30 bg-danger/10 text-danger',
  info: 'border-info/30 bg-info/10 text-info',
  muted: 'border-line-strong/70 bg-raised text-muted',
}

export function Badge({ tone = 'muted', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider',
        toneClass[tone],
        className,
      )}
    >
      {children}
    </span>
  )
}

export function Dot({ tone = 'accent', pulse = false }: { tone?: Tone; pulse?: boolean }) {
  const color = { accent: 'bg-accent', warn: 'bg-warn', danger: 'bg-danger', info: 'bg-info', muted: 'bg-faint' }[tone]
  return <span className={cn('inline-block size-1.5 rounded-full', color, pulse && 'animate-pulse-dot')} />
}

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn('font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-faint', className)}>{children}</p>
  )
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cn('rounded-lg border border-line bg-surface', className)}>{children}</section>
}

export function EmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon: ReactNode
  title: string
  body: string
  action?: ReactNode
}) {
  return (
    <div className="grid place-items-center rounded-lg border border-dashed border-line-strong/70 px-6 py-14 text-center">
      <div className="mb-3 grid size-10 place-items-center rounded-lg border border-line bg-panel text-muted">{icon}</div>
      <p className="text-sm font-medium text-ink">{title}</p>
      <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted">{body}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function ErrorState({ error, onRetry, what = 'this page' }: { error: unknown; onRetry?: () => void; what?: string }) {
  const message = error instanceof Error ? error.message : 'Something went wrong.'
  return (
    <div role="alert" className="grid place-items-center rounded-lg border border-danger/30 bg-danger/5 px-6 py-10 text-center">
      <TriangleAlert className="mb-3 size-6 text-danger" />
      <p className="text-sm font-medium text-ink">Could not load {what}</p>
      <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted">{message}</p>
      {onRetry && (
        <Button variant="secondary" size="sm" className="mt-4" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  )
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      onClick={async () => {
        const ok = await copyText(text)
        if (ok) {
          setDone(true)
          setTimeout(() => setDone(false), 1500)
        } else toast('Clipboard unavailable — select the text and copy manually.', 'error')
      }}
      className="inline-flex items-center gap-1 rounded px-1.5 py-1 font-mono text-[10px] text-muted transition-colors hover:bg-raised hover:text-ink"
    >
      {done ? <Check className="size-3 text-accent" /> : <Copy className="size-3" />}
      {done ? 'Copied' : label}
    </button>
  )
}

/* ---------- modal ---------- */

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = 'max-w-md',
}: {
  open: boolean
  onClose: () => void
  title: string
  description?: string
  children?: ReactNode
  footer?: ReactNode
  width?: string
}) {
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    const prev = document.activeElement as HTMLElement | null
    panel.current?.querySelector<HTMLElement>('input,textarea,select,button[data-autofocus]')?.focus()
    return () => {
      window.removeEventListener('keydown', onKey)
      prev?.focus?.()
    }
  }, [open, onClose])

  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} aria-hidden />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn('animate-fade-up relative w-full rounded-lg border border-line-strong/70 bg-surface shadow-2xl', width)}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div>
            <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
            {description && <p className="mt-1 text-xs leading-relaxed text-muted">{description}</p>}
          </div>
          <IconButton label="Close" onClick={onClose} className="-mr-2 -mt-1">
            <X className="size-4" />
          </IconButton>
        </div>
        {children && <div className="px-5 py-4">{children}</div>}
        {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

/* ---------- dropdown menu ---------- */

export function Menu({
  trigger,
  children,
  align = 'right',
}: {
  trigger: (props: { open: boolean; toggle: () => void }) => ReactNode
  children: (close: () => void) => ReactNode
  align?: 'left' | 'right'
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={ref} className="relative">
      {trigger({ open, toggle: () => setOpen((o) => !o) })}
      {open && (
        <div
          role="menu"
          className={cn(
            'animate-fade-up absolute top-full z-40 mt-1.5 min-w-48 rounded-md border border-line-strong/70 bg-panel p-1 shadow-xl',
            align === 'right' ? 'right-0' : 'left-0',
          )}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}

export function MenuItem({
  icon,
  danger,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: ReactNode; danger?: boolean }) {
  return (
    <button
      role="menuitem"
      {...props}
      className={cn(
        'flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs transition-colors',
        danger ? 'text-danger hover:bg-danger/10' : 'text-ink/90 hover:bg-raised',
        className,
      )}
    >
      {icon && <span className="text-muted">{icon}</span>}
      {props.children}
    </button>
  )
}

/* ---------- toasts ---------- */

export function ToastHost() {
  const toasts = useUi((s) => s.toasts)
  const dismiss = useUi((s) => s.dismissToast)
  return createPortal(
    <div className="pointer-events-none fixed bottom-5 right-5 z-[60] flex w-80 flex-col gap-2" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.tone === 'error' ? 'alert' : 'status'}
          className={cn(
            'animate-fade-up pointer-events-auto flex items-start gap-2.5 rounded-md border bg-panel px-3 py-2.5 text-xs shadow-xl',
            t.tone === 'error' ? 'border-danger/40' : t.tone === 'info' ? 'border-info/40' : 'border-accent/40',
          )}
        >
          {t.tone === 'error' ? (
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger" />
          ) : t.tone === 'info' ? (
            <Info className="mt-0.5 size-4 shrink-0 text-info" />
          ) : (
            <CircleCheck className="mt-0.5 size-4 shrink-0 text-accent" />
          )}
          <p className="flex-1 leading-relaxed text-ink">{t.message}</p>
          <button onClick={() => dismiss(t.id)} aria-label="Dismiss" className="text-faint hover:text-ink">
            <X className="size-3.5" />
          </button>
        </div>
      ))}
    </div>,
    document.body,
  )
}
