import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom'
import { GlobalLayout, ProjectLayout, RequireAuth } from './components/Layouts'
import { AccessPage } from './pages/Access'
import { AuditPage } from './pages/Audit'
import { LoginPage, RegisterPage } from './pages/Auth'
import { DashboardPage } from './pages/Dashboard'
import { DevelopmentalPage } from './pages/Developmental'
import { IntegrationsPage } from './pages/Integrations'
import { KnowledgePage } from './pages/Knowledge'
import { MockOAuthPage } from './pages/MockOAuth'
import { SetupPage } from './pages/Setup'
import { SettingsPage } from './pages/Settings'
import { StructuralPage } from './pages/Structural'

const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/register', element: <RegisterPage /> },
  { path: '/setup', element: <SetupPage /> },
  // dev-only consent page opened in the connect popup; replaced by Core's authorize URL
  { path: '/oauth/mock/:provider', element: <MockOAuthPage /> },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <GlobalLayout />,
        children: [
          { path: '/', element: <DashboardPage /> },
          { path: '/audit', element: <AuditPage /> },
        ],
      },
      {
        path: '/p/:pid',
        element: <ProjectLayout />,
        children: [
          { index: true, element: <Navigate to="structural" replace /> },
          { path: 'structural', element: <StructuralPage /> },
          { path: 'developmental', element: <DevelopmentalPage /> },
          { path: 'knowledge', element: <KnowledgePage /> },
          { path: 'integrations', element: <IntegrationsPage /> },
          { path: 'access', element: <AccessPage /> },
          { path: 'settings', element: <SettingsPage /> },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
])

export default function App() {
  return <RouterProvider router={router} />
}
