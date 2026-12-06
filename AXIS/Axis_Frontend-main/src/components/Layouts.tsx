import { ArrowLeft, Check, WifiOff, ChevronDown, FileText, KeyRound, LayoutGrid, Loader2, LogOut, Network, Plug, ScrollText, SlidersHorizontal, User as UserIcon, Workflow } from 'lucide-react'
import { useEffect, useMemo, type ReactNode } from 'react'
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useLogout, useMe, useSessionWatch } from '../features/auth/hooks'
import { useProject, useProjects } from '../features/projects/hooks'
import { queryClient } from '../lib/queryClient'
import { useSyncScheduler } from '../lib/useSyncScheduler'
import { useUi } from '../ui'
import { cn } from '../lib/util'
import { Dot, Eyebrow, Logo, Menu, MenuItem, ToastHost } from './ui'

/* ---------- auth guard ---------- */

export function Spinner() {
  return (
    <div className="grid h-full min-h-40 place-items-center bg-bg">
      <Loader2 className="size-6 animate-spin text-accent" aria-label="Loading" />
    </div>
  )
}

export function RequireAuth() {
  const { data: user, isLoading } = useMe()
  const { pathname } = useLocation()
  // memoized: a fresh object each render would make <Navigate> re-navigate forever
  const from = useMemo(() => ({ from: pathname }), [pathname])
  useSessionWatch()
  useSyncScheduler(!!user)
  if (isLoading) return <Spinner />
  if (!user) return <Navigate to="/login" replace state={from} />
  return <Outlet />
}

/** Shown only while Core cannot be reached. Unsaved canvas edits stay in memory, and requests retry on their own. */
function OfflineBanner() {
  const offline = useUi((s) => s.offline)
  useEffect(() => {
    if (!offline) return
    const retry = () => void queryClient.refetchQueries({ type: 'active' })
    const id = setInterval(retry, 8000)
    return () => clearInterval(id)
  }, [offline])
  if (!offline) return null
  return (
    <div role="alert" className="flex items-center justify-between gap-3 border-b border-warn/30 bg-warn/10 px-5 py-2 text-xs text-warn">
      <span className="flex items-center gap-2">
        <WifiOff className="size-3.5" /> Can&apos;t reach the A.X.I.S. server. Your unsaved changes are kept — retrying.
      </span>
      <button onClick={() => void queryClient.refetchQueries({ type: 'active' })} className="font-medium underline-offset-2 hover:underline">
        Retry now
      </button>
    </div>
  )
}

/* ---------- top bar ---------- */

function UserMenu() {
  const { data: user } = useMe()
  const logout = useLogout()
  const navigate = useNavigate()
  if (!user) return null

  return (
    <Menu
      trigger={({ toggle, open }) => (
        <button
          onClick={toggle}
          aria-label="Open user menu"
          aria-expanded={open}
          className="grid size-9 place-items-center rounded-lg bg-accent text-accent-ink transition hover:bg-accent-strong"
        >
          <UserIcon className="size-[18px]" />
        </button>
      )}
    >
      {(close) => (
        <>
          <div className="border-b border-line px-2.5 pb-2 pt-1.5">
            <p className="text-xs font-medium">{user.name}</p>
            <p className="font-mono text-[10px] text-muted">{user.email}</p>
          </div>
          <div className="pt-1">
            <MenuItem
              icon={<LogOut className="size-3.5" />}
              onClick={() => {
                logout.mutate()
                close()
                navigate('/login')
              }}
            >
              Sign out
            </MenuItem>
          </div>
        </>
      )}
    </Menu>
  )
}

function TopBar({ children }: { children?: ReactNode }) {
  return (
    <header className="flex h-14 shrink-0 items-center justify-between border-b border-line bg-bg px-5">
      <div className="flex items-center gap-4">
        <Link to="/" className="flex items-center gap-2.5" aria-label="A.X.I.S. home">
          <Logo size={24} />
          <span className="text-[15px] font-medium tracking-wide">A.X.I.S.</span>
        </Link>
        {children && (
          <>
            <span className="h-5 w-px bg-line-strong/50" />
            {children}
          </>
        )}
      </div>
      <UserMenu />
    </header>
  )
}

const navClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'flex items-center gap-3 rounded-md px-3 py-2 text-[13px] transition-colors',
    isActive ? 'bg-raised text-accent-strong' : 'text-muted hover:bg-raised/60 hover:text-ink',
  )

/* ---------- global layout (projects, audit) ---------- */

export function GlobalLayout() {
  return (
    <div className="flex h-full flex-col bg-bg">
      <TopBar />
      <OfflineBanner />
      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-64 shrink-0 border-r border-line bg-surface md:block">
          <nav className="space-y-1 p-3" aria-label="Main">
            <NavLink to="/" end className={navClass}>
              <LayoutGrid className="size-4" /> All Projects
            </NavLink>
            <NavLink to="/audit" className={navClass}>
              <ScrollText className="size-4" /> Audit Logs
            </NavLink>
          </nav>
        </aside>
        <main className="glow-bg min-w-0 flex-1 overflow-auto">
          <Outlet />
        </main>
      </div>
      <ToastHost />
    </div>
  )
}

/* ---------- project layout ---------- */

const projectNav = [
  { to: 'structural', label: 'Structural Architecture', icon: Network },
  { to: 'developmental', label: 'Developmental Architecture', icon: Workflow },
  { to: 'knowledge', label: 'Documents & SRS', icon: FileText },
  { to: 'integrations', label: 'Integrations', icon: Plug },
  { to: 'access', label: 'Developer & MCP', icon: KeyRound },
  { to: 'settings', label: 'Project Settings', icon: SlidersHorizontal },
]

function ProjectSwitcher({ currentId }: { currentId: string }) {
  const { data: projects = [] } = useProjects()
  const navigate = useNavigate()
  const current = projects.find((p) => p.id === currentId)
  return (
    <Menu
      align="left"
      trigger={({ toggle, open }) => (
        <button
          onClick={toggle}
          aria-expanded={open}
          className="flex h-9 items-center gap-2 rounded-lg border border-line-strong/70 bg-panel px-3.5 text-[13px] transition-colors hover:border-faint"
        >
          <Dot />
          {current?.name}
          <ChevronDown className="size-3.5 text-muted" />
        </button>
      )}
    >
      {(close) => (
        <>
          <Eyebrow className="px-2.5 pb-1 pt-1.5">Switch project</Eyebrow>
          {projects.map((p) => (
            <MenuItem
              key={p.id}
              onClick={() => {
                close()
                navigate(`/p/${p.id}/structural`)
              }}
            >
              <span className="flex-1">{p.name}</span>
              {p.id === currentId && <Check className="size-3.5 text-accent" />}
            </MenuItem>
          ))}
        </>
      )}
    </Menu>
  )
}

export function ProjectLayout() {
  const { pid = '' } = useParams()
  const { data: project, isLoading } = useProject(pid)
  if (isLoading) return <Spinner />
  if (!project) return <Navigate to="/" replace />

  return (
    <div className="flex h-full flex-col bg-bg">
      <TopBar>
        <ProjectSwitcher currentId={project.id} />
      </TopBar>
      <OfflineBanner />
      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-64 shrink-0 border-r border-line bg-surface md:block">
          <div className="p-3">
            <Link to="/" className="mb-3 flex items-center gap-1.5 px-3 py-1 text-xs text-muted transition-colors hover:text-ink">
              <ArrowLeft className="size-3.5" /> All Projects
            </Link>
            <p className="mb-3 truncate px-3 text-[15px] font-medium tracking-tight">{project.name}</p>
            <nav className="space-y-1" aria-label="Project">
              {projectNav.map(({ to, label, icon: Icon }) => (
                <NavLink key={to} to={to} className={navClass}>
                  <Icon className="size-4" /> {label}
                </NavLink>
              ))}
            </nav>
          </div>
        </aside>
        <main className="min-w-0 flex-1 overflow-auto">
          <Outlet />
        </main>
      </div>
      <ToastHost />
    </div>
  )
}

/* ---------- shared page header ---------- */

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <header className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-[28px] font-medium leading-tight tracking-tight">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-[13px] leading-relaxed text-muted">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </header>
  )
}
