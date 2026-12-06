import { CheckCircle2, KeyRound } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Badge, Button, Card, Field, Input, Logo, ToastHost } from '../components/ui'
import { setupApi, type SetupStatus } from '../lib/setupApi'
import { toast } from '../ui'

export function SetupPage() {
  const [status, setStatus] = useState<SetupStatus | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = () =>
    setupApi
      .status()
      .then((s) => {
        setStatus(s)
        setError(null)
      })
      .catch((e: Error) => setError(e.message))
  useEffect(() => {
    void load()
  }, [])

  const run = async (fn: () => Promise<SetupStatus>, ok: string) => {
    setBusy(true)
    try {
      const s = await fn()
      setStatus(s)
      setValues({})
      toast(s.restartRequired ? `${ok} Restart the backend for the origin change to apply.` : ok)
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const changed = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()))
    if (!Object.keys(changed).length) return toast('Nothing to save yet.', 'error')
    void run(async () => {
      const s = await setupApi.save(changed)
      if (changed.DATABASE_URL) await setupApi.checkDatabase().then(() => toast('Database connection works.'), (e: Error) => toast(e.message, 'error'))
      return s
    }, 'Saved to the backend .env.')
  }

  const groups = status ? [...new Set(status.fields.map((f) => f.group))] : []

  return (
    <div className="glow-bg relative min-h-full bg-bg px-4 py-10">
      <div className="mx-auto w-full max-w-2xl">
        <div className="mb-6 flex items-center gap-3">
          <Logo size={26} tile />
          <div>
            <h1 className="text-[22px] font-medium tracking-tight">Backend setup</h1>
            <p className="text-[13px] text-muted">Fills in the backend&apos;s .env from here. Secrets are written to disk and never shown again.</p>
          </div>
        </div>

        {error && (
          <p role="alert" className="mb-4 rounded border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}

        {status && (
          <form onSubmit={submit} className="space-y-5">
            {status.ready && (
              <p className="flex items-center gap-2 rounded border border-line bg-surface px-3 py-2 text-xs text-muted">
                <CheckCircle2 className="size-4 text-accent-strong" /> All required settings are filled in.{' '}
                <Link to="/login" className="font-medium text-accent-strong hover:underline">
                  Go to login
                </Link>
              </p>
            )}
            {groups.map((g) => (
              <Card key={g}>
                <h2 className="px-6 pt-5 text-[15px] font-medium tracking-tight">{g}</h2>
                <div className="space-y-5 px-6 py-5">
                  {status.fields
                    .filter((f) => f.group === g)
                    .map((f) => (
                      <Field
                        key={f.key}
                        label={f.label}
                        hint={f.hint || undefined}
                        action={
                          <span className="flex items-center gap-2">
                            {f.required && !f.isSet && <Badge tone="warn">required</Badge>}
                            {f.isSet && <Badge tone="accent">set</Badge>}
                            {f.key === 'TOKEN_VAULT_KEY' && !f.isSet && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void run(setupApi.generateVaultKey, 'Generated a token encryption key.')}
                                className="flex items-center gap-1 text-[11px] text-accent-strong hover:underline"
                              >
                                <KeyRound className="size-3" /> Generate
                              </button>
                            )}
                          </span>
                        }
                      >
                        {(id) => (
                          <Input
                            id={id}
                            type={f.secret ? 'password' : 'text'}
                            autoComplete="off"
                            value={values[f.key] ?? ''}
                            onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                            placeholder={f.secret ? (f.isSet ? '•••••••• (leave blank to keep)' : '') : (f.value ?? '')}
                          />
                        )}
                      </Field>
                    ))}
                </div>
              </Card>
            ))}
            <div className="flex justify-end">
              <Button type="submit" size="lg" disabled={busy}>
                {busy ? 'Saving…' : 'Save to backend'}
              </Button>
            </div>
          </form>
        )}
      </div>
      <ToastHost />
    </div>
  )
}
