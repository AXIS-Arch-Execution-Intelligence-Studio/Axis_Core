import { Sparkles } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { Button, Field, Input, Logo, ToastHost } from '../components/ui'
import { DEMO_USER } from '../data/seed'
import { useLogin, useMe, useSignup } from '../features/auth/hooks'
import { toast } from '../ui'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function AuthShell({ subtitle, width = 'max-w-[448px]', children }: { subtitle: string; width?: string; children: ReactNode }) {
  return (
    <div className="glow-bg relative flex min-h-full flex-col items-center justify-center bg-bg px-4 py-10">
      <div className={`animate-fade-up relative w-full ${width} rounded-lg border border-line bg-surface p-10 shadow-2xl`}>
        <div className="mb-8 flex flex-col items-center text-center">
          <Logo size={26} tile />
          <h1 className="mt-5 text-[26px] font-medium tracking-tight">A.X.I.S.</h1>
          <p className="mt-1 text-[13px] text-muted">{subtitle}</p>
        </div>
        {children}
      </div>
      <ToastHost />
    </div>
  )
}

/** Password field with the "Show" link in the label row, as in the design. */
function PasswordField({
  label,
  value,
  onChange,
  error,
  hint,
  autoComplete,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  error?: string
  hint?: string
  autoComplete?: string
}) {
  const [show, setShow] = useState(false)
  return (
    <Field
      label={label}
      error={error}
      hint={hint}
      action={
        <button type="button" onClick={() => setShow((s) => !s)} className="text-[11px] text-muted hover:text-ink" aria-label={show ? 'Hide password' : 'Show password'}>
          {show ? 'Hide' : 'Show'}
        </button>
      }
    >
      {(id) => (
        <Input
          id={id}
          type={show ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="••••••••"
          autoComplete={autoComplete}
          aria-invalid={!!error}
        />
      )}
    </Field>
  )
}

export function LoginPage() {
  const { data: user } = useMe()
  const login = useLogin()
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<{ email?: string; password?: string; form?: string }>({})

  if (user) return <Navigate to={from} replace />

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const next: typeof errors = {}
    if (!EMAIL_RE.test(email)) next.email = 'Enter a valid email address.'
    if (!password) next.password = 'Password is required.'
    if (next.email || next.password) return setErrors(next)
    try {
      await login.mutateAsync({ email, password })
    } catch (err) {
      setErrors({ form: (err as Error).message })
    }
  }

  return (
    <AuthShell subtitle="Sign in to continue">
      <form onSubmit={submit} className="space-y-5" noValidate>
        <Field label="Email" error={errors.email}>
          {(id) => (
            <Input
              id={id}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@domain.com"
              autoComplete="email"
              aria-invalid={!!errors.email}
            />
          )}
        </Field>
        <PasswordField label="Password" value={password} onChange={setPassword} error={errors.password} autoComplete="current-password" />
        {errors.form && (
          <p role="alert" className="rounded border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
            {errors.form}
          </p>
        )}
        <Button type="submit" size="lg" className="w-full" disabled={login.isPending}>
          {login.isPending ? 'Signing in…' : 'Log In'}
        </Button>
      </form>

      {import.meta.env.DEV && (
        <button
          type="button"
          onClick={() => {
            setEmail(DEMO_USER.email)
            setPassword(DEMO_USER.password)
            setErrors({})
          }}
          className="mt-3 flex w-full items-center justify-center gap-1.5 rounded border border-dashed border-line-strong/70 py-2 text-xs text-muted transition-colors hover:border-accent/50 hover:text-accent-strong"
        >
          <Sparkles className="size-3.5" /> Use demo account
        </button>
      )}

      <p className="mt-6 text-center text-[13px] text-muted">
        Don&apos;t have an account?{' '}
        <Link to="/register" className="font-medium text-accent-strong hover:underline">
          Sign up
        </Link>
      </p>
      <p className="mt-2 text-center text-[11px] text-faint">
        <Link to="/setup" className="hover:text-ink hover:underline">
          Backend setup
        </Link>
      </p>
    </AuthShell>
  )
}

export function RegisterPage() {
  const { data: user } = useMe()
  const signup = useSignup()
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' })
  const [errors, setErrors] = useState<Record<string, string>>({})

  if (user) return <Navigate to="/" replace />

  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const next: Record<string, string> = {}
    if (form.name.trim().length < 2) next.name = 'Enter your full name.'
    if (!EMAIL_RE.test(form.email)) next.email = 'Enter a valid work email.'
    if (form.password.length < 8) next.password = 'Password must be at least 8 characters long.'
    if (form.confirm !== form.password) next.confirm = 'Passwords do not match.'
    if (Object.keys(next).length) return setErrors(next)
    try {
      await signup.mutateAsync({ name: form.name.trim(), email: form.email.trim(), password: form.password })
      toast(`Account created. Welcome to A.X.I.S., ${form.name.trim().split(' ')[0]}!`)
    } catch (err) {
      const e2 = err as Error & { status?: number }
      setErrors(e2.status === 409 ? { email: e2.message } : { form: e2.message })
    }
  }

  return (
    <AuthShell subtitle="Create an account" width="max-w-[420px]">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Full Name" error={errors.name}>
          {(id) => <Input id={id} value={form.name} onChange={(e) => set('name')(e.target.value)} placeholder="Elena Vance" autoComplete="name" />}
        </Field>
        <Field label="Work Email" error={errors.email}>
          {(id) => (
            <Input id={id} type="email" value={form.email} onChange={(e) => set('email')(e.target.value)} placeholder="elena@acme.ai" autoComplete="email" />
          )}
        </Field>
        <PasswordField label="Password" value={form.password} onChange={set('password')} error={errors.password} autoComplete="new-password" />
        <PasswordField label="Confirm Password" value={form.confirm} onChange={set('confirm')} error={errors.confirm} autoComplete="new-password" />
        {errors.form && (
          <p role="alert" className="rounded border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
            {errors.form}
          </p>
        )}
        <Button type="submit" size="lg" className="mt-2 w-full" disabled={signup.isPending}>
          {signup.isPending ? 'Creating account…' : 'Sign Up'}
        </Button>
      </form>
      <p className="mt-6 text-center text-[13px] text-muted">
        Already have an account?{' '}
        <Link to="/login" className="font-medium text-accent-strong hover:underline">
          Log In
        </Link>
      </p>
    </AuthShell>
  )
}
