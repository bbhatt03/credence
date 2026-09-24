import { useEffect, type ReactNode } from 'react';

import { AgentPage } from './pages/agent.tsx';
import {
  AdminAbusePage,
  AdminAuditPage,
  AdminOrgPage,
  AdminOrgsPage,
  AdminQueuePage,
} from './pages/admin/admin.tsx';
import { DashboardPage } from './pages/dashboard.tsx';
import { DirectoryAgentPage, DirectoryPage } from './pages/directory.tsx';
import { HomePage } from './pages/home.tsx';
import { LogPage } from './pages/log.tsx';
import { LoginPage } from './pages/login.tsx';
import { OrgPage } from './pages/org.tsx';
import { ReportPage } from './pages/report.tsx';
import { SpecPage } from './pages/spec.tsx';
import { Link, matchPath, navigate, useLocation } from './router.tsx';
import { useSession } from './session.tsx';
import { Button, Loading, Page } from './ui.tsx';

type Guard = 'public' | 'user' | 'admin';

interface Route {
  readonly pattern: string;
  readonly guard: Guard;
  readonly render: (params: Record<string, string>) => ReactNode;
}

const ROUTES: readonly Route[] = [
  { pattern: '/', guard: 'public', render: () => <HomePage /> },
  { pattern: '/directory', guard: 'public', render: () => <DirectoryPage /> },
  {
    pattern: '/directory/:agentId',
    guard: 'public',
    render: (p) => <DirectoryAgentPage agentId={p['agentId'] ?? ''} />,
  },
  { pattern: '/log', guard: 'public', render: () => <LogPage /> },
  { pattern: '/spec', guard: 'public', render: () => <SpecPage /> },
  { pattern: '/about', guard: 'public', render: () => <SpecPage /> },
  { pattern: '/report', guard: 'public', render: () => <ReportPage /> },
  { pattern: '/login', guard: 'public', render: () => <LoginPage /> },
  { pattern: '/dashboard', guard: 'user', render: () => <DashboardPage /> },
  { pattern: '/orgs/:orgId', guard: 'user', render: (p) => <OrgPage orgId={p['orgId'] ?? ''} /> },
  {
    pattern: '/agents/:agentId',
    guard: 'user',
    render: (p) => <AgentPage agentId={p['agentId'] ?? ''} />,
  },
  { pattern: '/admin', guard: 'admin', render: () => <AdminQueuePage /> },
  { pattern: '/admin/orgs', guard: 'admin', render: () => <AdminOrgsPage /> },
  {
    pattern: '/admin/orgs/:orgId',
    guard: 'admin',
    render: (p) => <AdminOrgPage orgId={p['orgId'] ?? ''} />,
  },
  { pattern: '/admin/abuse', guard: 'admin', render: () => <AdminAbusePage /> },
  { pattern: '/admin/audit', guard: 'admin', render: () => <AdminAuditPage /> },
];

function RequireSignIn() {
  const { pathname, search } = useLocation();
  useEffect(() => {
    const returnTo = `${pathname}${search.size === 0 ? '' : `?${search.toString()}`}`;
    navigate(`/login?return_to=${encodeURIComponent(returnTo)}`, { replace: true });
  }, [pathname, search]);
  return <Loading label="Redirecting to sign in…" />;
}

function Content() {
  const { pathname } = useLocation();
  const { me, loading } = useSession();
  for (const route of ROUTES) {
    const params = matchPath(route.pattern, pathname);
    if (params === null) continue;
    if (route.guard !== 'public') {
      if (loading) return <Loading />;
      if (me === null) return <RequireSignIn />;
      if (route.guard === 'admin' && me.user.role !== 'admin') {
        return (
          <Page title="Not allowed">
            <p>This area is for registry administrators.</p>
          </Page>
        );
      }
    }
    return <>{route.render(params)}</>;
  }
  return (
    <Page title="Page not found">
      <p>
        <Link to="/">Go to the home page</Link>
      </p>
    </Page>
  );
}

function Header() {
  const { me, logout } = useSession();
  const { pathname } = useLocation();
  // Secondary links are hidden on phones; the footer carries them.
  const nav: [string, string, boolean?][] = [
    ['/directory', 'Directory'],
    ['/log', 'Transparency log', true],
    ['/about', 'How it works', true],
  ];
  if (me !== null) nav.push(['/dashboard', 'Dashboard']);
  if (me?.user.role === 'admin') nav.push(['/admin', 'Admin']);
  return (
    <header className="site-header">
      <div className="container header-row">
        <Link to="/" className="brand">
          <span className="brand__mark" aria-hidden="true">
            AR
          </span>
          Agent Registry
        </Link>
        <nav aria-label="Main">
          <ul className="nav">
            {nav.map(([to, label, secondary]) => (
              <li key={to} className={secondary === true ? 'nav__secondary' : undefined}>
                <Link
                  to={to}
                  aria-current={
                    pathname === to || pathname.startsWith(`${to}/`) ? 'page' : undefined
                  }
                >
                  {label}
                </Link>
              </li>
            ))}
            <li>
              {me === null ? (
                <Link to="/login" className="nav__cta">
                  Sign in
                </Link>
              ) : (
                <Button
                  className="button--link"
                  onClick={() => {
                    void logout().then(() => {
                      navigate('/');
                    });
                  }}
                >
                  Sign out {me.user.github_login}
                </Button>
              )}
            </li>
          </ul>
        </nav>
      </div>
    </header>
  );
}

export function App() {
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Header />
      <main id="main" className="container" tabIndex={-1}>
        <Content />
      </main>
      <footer className="site-footer">
        <div className="container footer-row">
          <span>Agent Registry — a neutral registry of the companies behind AI agents.</span>
          <nav aria-label="Footer">
            <Link to="/about">How it works</Link>
            <Link to="/log">Transparency log</Link>
            <Link to="/report">Report abuse</Link>
            <a href="/v1/openapi.json">API</a>
          </nav>
        </div>
      </footer>
    </>
  );
}
