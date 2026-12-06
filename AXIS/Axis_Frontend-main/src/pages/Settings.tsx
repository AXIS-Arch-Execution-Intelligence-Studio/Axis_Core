import { History, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { PageHeader, Spinner } from '../components/Layouts'
import { Button, Card, ErrorState, Field, Input, Modal, Textarea } from '../components/ui'
import { useDeleteProject, useProject, useUpdateProject } from '../features/projects/hooks'
import { timeAgo } from '../lib/util'
import { toast } from '../ui'

export function SettingsPage() {
  const { pid = '' } = useParams()
  const { data: project, isLoading, error, refetch } = useProject(pid)
  if (isLoading) return <Spinner />
  if (error || !project) return <div className="mx-auto max-w-3xl px-8 py-9"><ErrorState error={error} onRetry={() => refetch()} what="project settings" /></div>
  // keyed so the form starts fresh when switching projects
  return <SettingsForm key={pid} pid={pid} initial={{ name: project.name, description: project.description, updatedAt: project.updatedAt }} />
}

function SettingsForm({ pid, initial }: { pid: string; initial: { name: string; description: string; updatedAt: string } }) {
  const update = useUpdateProject()
  const remove = useDeleteProject()
  const navigate = useNavigate()

  const [name, setName] = useState(initial.name)
  const [desc, setDesc] = useState(initial.description)
  const [error, setError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [typed, setTyped] = useState('')

  const dirty = name !== initial.name || desc !== initial.description

  const save = async () => {
    if (name.trim().length < 3) return setError('Project name must be at least 3 characters.')
    try {
      await update.mutateAsync({ id: pid, name: name.trim(), description: desc.trim() })
      setError(null)
      toast('Settings saved.')
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const discard = () => {
    setName(initial.name)
    setDesc(initial.description)
    setError(null)
  }

  return (
    <div className="mx-auto max-w-3xl space-y-8 px-8 py-9">
      <PageHeader title="Project Settings" />

      <Card>
        <h2 className="px-6 pt-5 text-[17px] font-medium tracking-tight">General</h2>
        <div className="space-y-6 px-6 py-6">
          <div className="grid gap-2 md:grid-cols-[170px_1fr] md:gap-6">
            <label htmlFor="pname" className="pt-2.5 text-[13px] font-medium">
              Project Name
            </label>
            <div>
              <Input
                id="pname"
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  setError(null)
                }}
                aria-invalid={!!error}
              />
              {error && (
                <p role="alert" className="mt-1.5 text-xs text-danger">
                  {error}
                </p>
              )}
            </div>
          </div>
          <div className="grid gap-2 md:grid-cols-[170px_1fr] md:gap-6">
            <label htmlFor="pdesc" className="pt-2.5 text-[13px] font-medium">
              Project Description
            </label>
            <Textarea id="pdesc" value={desc} onChange={(e) => setDesc(e.target.value)} />
          </div>
        </div>
        <div className="flex items-center justify-between border-t border-line px-6 py-3">
          <span className="flex items-center gap-1.5 font-mono text-[10px] text-faint">
            <History className="size-3" /> Last saved {timeAgo(initial.updatedAt).toLowerCase()}
          </span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={discard} disabled={!dirty}>
              Discard
            </Button>
            <Button onClick={save} disabled={!dirty || update.isPending}>
              {update.isPending ? 'Saving…' : 'Save Changes'}
            </Button>
          </div>
        </div>
      </Card>

      <Card className="border-danger/25">
        <h2 className="flex items-center gap-2 px-6 pt-5 text-[17px] font-medium tracking-tight">
          <span className="size-2 rounded-full bg-danger" /> Danger Zone
        </h2>
        <div className="m-6 flex flex-wrap items-center justify-between gap-4 rounded border border-line bg-bg p-4">
          <div className="max-w-md">
            <p className="text-[13px] font-medium">Delete Project</p>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              Permanently delete this project, its canvases and documents, and revoke all its API keys. This action is irreversible.
            </p>
          </div>
          <Button variant="danger" onClick={() => setDeleting(true)}>
            <Trash2 className="size-3.5" /> Delete Project
          </Button>
        </div>
      </Card>

      <Modal
        open={deleting}
        onClose={() => {
          setDeleting(false)
          setTyped('')
        }}
        title="Delete this project?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={typed !== initial.name || remove.isPending}
              onClick={async () => {
                await remove.mutateAsync(pid)
                toast(`Project “${initial.name}” deleted.`, 'info')
                navigate('/')
              }}
            >
              Delete permanently
            </Button>
          </>
        }
      >
        <Field label={`Type “${initial.name}” to confirm`}>
          {(id) => <Input id={id} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={initial.name} />}
        </Field>
      </Modal>
    </div>
  )
}
