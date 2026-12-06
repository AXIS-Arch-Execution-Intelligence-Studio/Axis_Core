import { ArrowRight, ArrowUpDown, Check, ExternalLink, MoreHorizontal, Plus, Search, Trash2 } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { PageHeader, Spinner } from '../components/Layouts'
import { Button, ErrorState, Field, Input, Menu, MenuItem, Modal, Textarea } from '../components/ui'
import { useCreateProject, useDeleteProject, useProjects } from '../features/projects/hooks'
import { timeAgo } from '../lib/util'
import { toast } from '../ui'

type Sort = 'recent' | 'name'
const SORT_LABEL: Record<Sort, string> = { recent: 'Recent', name: 'A–Z' }

export function DashboardPage() {
  const { data: projects = [], isLoading, error, refetch } = useProjects()
  const createProject = useCreateProject()
  const deleteProject = useDeleteProject()
  const navigate = useNavigate()

  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>('recent')
  const [creating, setCreating] = useState(false)
  const [toDelete, setToDelete] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [desc, setDesc] = useState('')
  const [nameError, setNameError] = useState<string | null>(null)

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return projects
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q))
      .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : b.updatedAt.localeCompare(a.updatedAt)))
  }, [projects, query, sort])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (name.trim().length < 3) return setNameError('Give the project a name (3+ characters).')
    try {
      const p = await createProject.mutateAsync({ name: name.trim(), description: desc.trim() })
      setCreating(false)
      setName('')
      setDesc('')
      setNameError(null)
      toast(`Project “${p.name}” created.`)
      navigate(`/p/${p.id}/structural`)
    } catch (err) {
      setNameError((err as Error).message)
    }
  }

  const doomed = projects.find((p) => p.id === toDelete)

  return (
    <div className="mx-auto max-w-5xl px-8 py-9">
      <PageHeader title="Projects" />

      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorState error={error} onRetry={() => refetch()} what="your projects" />
      ) : (
        <>
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <div className="relative min-w-60 max-w-md flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search projects" aria-label="Search projects" className="pl-9" />
            </div>
            <Menu
              trigger={({ toggle }) => (
                <Button variant="secondary" onClick={toggle}>
                  <ArrowUpDown className="size-3.5" /> Sort: {SORT_LABEL[sort]}
                </Button>
              )}
            >
              {(close) =>
                (Object.keys(SORT_LABEL) as Sort[]).map((s) => (
                  <MenuItem
                    key={s}
                    onClick={() => {
                      setSort(s)
                      close()
                    }}
                  >
                    <span className="flex-1">{SORT_LABEL[s]}</span>
                    {sort === s && <Check className="size-3.5 text-accent" />}
                  </MenuItem>
                ))
              }
            </Menu>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <button
              onClick={() => setCreating(true)}
              className="group flex min-h-44 flex-col rounded-lg border border-dashed border-line-strong/80 bg-surface/60 p-5 text-left transition-colors hover:border-accent/60 hover:bg-accent/5"
            >
              <span className="grid size-8 place-items-center rounded border border-line-strong bg-panel text-muted transition-colors group-hover:border-accent/50 group-hover:text-accent-strong">
                <Plus className="size-4" />
              </span>
              <p className="mt-4 text-[16px] font-medium">Create New Project</p>
              <p className="mt-1 text-xs leading-relaxed text-muted">Design an architecture and connect your team&apos;s knowledge.</p>
              <span className="mt-auto flex items-center gap-1 pt-3 text-xs font-medium text-accent-strong">
                Get started <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" />
              </span>
            </button>

            {visible.map((p) => (
              <article key={p.id} className="group relative flex min-h-44 flex-col rounded-lg border border-line bg-surface p-5 transition-colors hover:border-accent/40">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-[17px] font-medium tracking-tight">
                    <button
                      onClick={() => navigate(`/p/${p.id}/structural`)}
                      className="text-left after:absolute after:inset-0 after:content-[''] focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      {p.name}
                    </button>
                  </h3>
                  <Menu
                    trigger={({ toggle }) => (
                      <button
                        onClick={toggle}
                        aria-label={`Actions for ${p.name}`}
                        className="relative z-10 -mr-1.5 -mt-1 grid size-7 shrink-0 place-items-center rounded text-muted hover:bg-raised hover:text-ink"
                      >
                        <MoreHorizontal className="size-4" />
                      </button>
                    )}
                  >
                    {(close) => (
                      <>
                        <MenuItem
                          icon={<ExternalLink className="size-3.5" />}
                          onClick={() => {
                            close()
                            navigate(`/p/${p.id}/structural`)
                          }}
                        >
                          Open
                        </MenuItem>
                        <MenuItem
                          danger
                          icon={<Trash2 className="size-3.5" />}
                          onClick={() => {
                            close()
                            setToDelete(p.id)
                          }}
                        >
                          Delete
                        </MenuItem>
                      </>
                    )}
                  </Menu>
                </div>
                <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-muted">{p.description}</p>
                <p className="mt-auto pt-4 text-right font-mono text-[10px] text-faint">Updated {timeAgo(p.updatedAt).toLowerCase()}</p>
              </article>
            ))}
          </div>

          {projects.length > 0 && visible.length === 0 && (
            <p className="mt-10 text-center text-sm text-muted">
              No projects match “{query}”.{' '}
              <button onClick={() => setQuery('')} className="text-accent-strong hover:underline">
                Clear
              </button>
            </p>
          )}
        </>
      )}

      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title="Create New Project"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button type="submit" form="create-project" disabled={createProject.isPending}>
              {createProject.isPending ? 'Creating…' : 'Create project'}
            </Button>
          </>
        }
      >
        <form id="create-project" onSubmit={submit} className="space-y-4" noValidate>
          <Field label="Project name" error={nameError}>
            {(id) => (
              <Input
                id={id}
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  setNameError(null)
                }}
                placeholder="e.g. Orion Gateway"
              />
            )}
          </Field>
          <Field label="Description">{(id) => <Textarea id={id} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="What does this system do?" />}</Field>
        </form>
      </Modal>

      <Modal
        open={!!doomed}
        onClose={() => setToDelete(null)}
        title="Delete project?"
        description={doomed ? `“${doomed.name}” and all its canvases, documents and keys will be removed. This cannot be undone.` : undefined}
        footer={
          <>
            <Button variant="ghost" onClick={() => setToDelete(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={deleteProject.isPending}
              onClick={async () => {
                if (doomed) await deleteProject.mutateAsync(doomed.id)
                setToDelete(null)
                toast('Project deleted.', 'info')
              }}
            >
              Delete
            </Button>
          </>
        }
      />
    </div>
  )
}
