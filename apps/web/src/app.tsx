import { lazy, Suspense, useEffect, useRef, type ReactNode } from 'react';

import { SealMark } from './brand.tsx';
import { startReveals } from './motion.ts';

import { DirectoryAgentPage, DirectoryPage } from './pages/directory.tsx';
import { HomePage } from './pages/home.tsx';
import { Link, matchPath, navigate, useLocation } from './router.tsx';
import { useSession } from './session.tsx';
import { Button, Loading, Page } from './ui.tsx';

// Everything except the landing page and directory loads on demand.
const AgentPage = lazy(() => import('./pages/agent.tsx').then((m) => ({ default: m.AgentPage })));
const AdminAbusePage = lazy(() =>
  import('./pages/admin/admin.tsx').then((m) => ({ default: m.AdminAbusePage })),
);
const AdminAuditPage = lazy(() =>
  import('./pages/admin/admin.tsx').then((m) => ({ default: m.AdminAuditPage })),
);
const AdminOrgPage = lazy(() =>
  import('./pages/admin/admin.tsx').then((m) => ({ default: m.AdminOrgPage })),
);
const AdminOrgsPage = lazy(() =>
  import('./pages/admin/admin.tsx').then((m) => ({ default: m.AdminOrgsPage })),
);
const AdminQueuePage = lazy(() =>
  import('./pages/admin/admin.tsx').then((m) => ({ default: m.AdminQueuePage })),
);
const DashboardPage = lazy(() =>
  import('./pages/dashboard.tsx').then((m) => ({ default: m.DashboardPage })),
);
const DocsPage = lazy(() => import('./pages/docs.tsx').then((m) => ({ default: m.DocsPage })));
const LogPage = lazy(() => import('./pages/log.tsx').then((m) => ({ default: m.LogPage })));
const LoginPage = lazy(() => import('./pages/login.tsx').then((m) => ({ default: m.LoginPage })));
const OrgPage = lazy(() => import('./pages/org.tsx').then((m) => ({ default: m.OrgPage })));
const ReportPage = lazy(() =>
  import('./pages/report.tsx').then((m) => ({ default: m.ReportPage })),
);
const SpecPage = lazy(() => import('./pages/spec.tsx').then((m) => ({ default: m.SpecPage })));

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
  { pattern: '/docs', guard: 'public', render: () => <DocsPage /> },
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
  return <PageLoading label="Redirecting to sign in…" />;
}

function PageLoading({ label }: { readonly label?: string }) {
  return (
    <div className="container loading-page">
      {label === undefined ? <Loading /> : <Loading label={label} />}
    </div>
  );
}

function NotFound() {
  return (
    <Page
      eyebrow="Error 404"
      title="This page took a wrong turn."
      lead="The address you followed does not exist, or it moved. Here are the places most people are looking for."
    >
      <div className="toolbar">
        <Link to="/" className="button">
          Go to the home page
        </Link>
        <Link to="/directory" className="button button--secondary">
          Browse the directory
        </Link>
        <Link to="/about" className="button button--secondary">
          How it works
        </Link>
      </div>
    </Page>
  );
}

function Content() {
  const { pathname } = useLocation();
  const { me, loading } = useSession();
  for (const route of ROUTES) {
    const params = matchPath(route.pattern, pathname);
    if (params === null) continue;
    if (route.guard !== 'public') {
      if (loading) return <PageLoading />;
      if (me === null) return <RequireSignIn />;
      if (route.guard === 'admin' && me.user.role !== 'admin') {
        return (
          <Page title="Not allowed" lead="This area is for registry administrators.">
            <Link to="/dashboard" className="button button--secondary">
              Go to your dashboard
            </Link>
          </Page>
        );
      }
    }
    return <>{route.render(params)}</>;
  }
  return <NotFound />;
}

function isCurrent(pathname: string, to: string): boolean {
  return pathname === to || pathname.startsWith(`${to}/`);
}

function Header() {
  const { me, logout } = useSession();
  const { pathname } = useLocation();
  // Secondary links are hidden on phones; the footer carries them.
  const nav: [string, string, boolean?][] = [
    ['/directory', 'Directory'],
    ['/about', 'How it works'],
    ['/docs', 'Docs', true],
    ['/log', 'Transparency log', true],
  ];
  if (me !== null) nav.push(['/dashboard', 'Dashboard']);
  if (me?.user.role === 'admin') nav.push(['/admin', 'Admin', true]);
  return (
    <header className="site-header">
      <div className="container header-row">
        <Link to="/" className="brand" aria-label="Agent Registry — home">
          <SealMark />
          <span className="brand__text">Agent Registry</span>
        </Link>
        <nav aria-label="Main">
          <ul className="nav">
            {nav.map(([to, label, secondary]) => (
              <li key={to} className={secondary === true ? 'nav__secondary' : undefined}>
                <Link to={to} aria-current={isCurrent(pathname, to) ? 'page' : undefined}>
                  {label}
                </Link>
              </li>
            ))}
            <li className="nav__actions">
              {me === null ? (
                <Link to="/login" className="nav__cta">
                  Sign in
                </Link>
              ) : (
                <span className="nav__account">
                  <span className="nav__avatar" aria-hidden="true">
                    {me.user.github_login.slice(0, 1)}
                  </span>
                  <span className="nav__account-name">{me.user.github_login}</span>
                  <Button
                    className="button--link"
                    onClick={() => {
                      void logout().then(() => {
                        navigate('/');
                      });
                    }}
                  >
                    Sign out
                  </Button>
                </span>
              )}
            </li>
          </ul>
        </nav>
      </div>
    </header>
  );
}

function Footer({ flush }: { readonly flush: boolean }) {
  return (
    <footer className={flush ? 'site-footer site-footer--flush' : 'site-footer'}>
      <div className="container">
        <div className="footer-grid">
          <div className="footer-brand">
            <Link to="/" className="brand">
              <SealMark />
              <span>Agent Registry</span>
            </Link>
            <p>
              The neutral registry of the companies behind AI agents. Verified by people, sealed
              with cryptography, auditable by anyone.
            </p>
          </div>
          <nav className="footer-col" aria-labelledby="footer-registry">
            <h2 id="footer-registry">Registry</h2>
            <ul>
              <li>
                <Link to="/directory">Directory</Link>
              </li>
              <li>
                <Link to="/log">Transparency log</Link>
              </li>
              <li>
                <Link to="/report">Report abuse</Link>
              </li>
            </ul>
          </nav>
          <nav className="footer-col" aria-labelledby="footer-builders">
            <h2 id="footer-builders">Agent builders</h2>
            <ul>
              <li>
                <Link to="/dashboard">Register an agent</Link>
              </li>
              <li>
                <Link to="/about">How it works</Link>
              </li>
              <li>
                <Link to="/login">Sign in</Link>
              </li>
            </ul>
          </nav>
          <nav className="footer-col" aria-labelledby="footer-developers">
            <h2 id="footer-developers">Developers</h2>
            <ul>
              <li>
                <Link to="/docs">Technical docs</Link>
              </li>
              <li>
                <a href="/v1/openapi.json">API (OpenAPI)</a>
              </li>
              <li>
                <a href="/feed/v1/agents.json">Live feed</a>
              </li>
            </ul>
          </nav>
        </div>
        <div className="footer-base">
          <span>© {new Date().getUTCFullYear()} Agent Registry · Open standards, open source.</span>
          <span className="footer-base__status">Feed signed with Ed25519 · Log public</span>
        </div>
      </div>
    </footer>
  );
}

export function App() {
  const { pathname } = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const main = mainRef.current;
    return main === null ? undefined : startReveals(main);
  }, []);
  return (
    <>
      <a
        className="skip-link"
        href="#main"
        onClick={() => {
          // Smooth scrolling handles in-page links itself; move keyboard focus explicitly.
          mainRef.current?.focus();
        }}
      >
        Skip to content
      </a>
      <Header />
      <main id="main" ref={mainRef} tabIndex={-1}>
        <Suspense fallback={<PageLoading />}>
          <Content />
        </Suspense>
      </main>
      <Footer flush={pathname === '/'} />
    </>
  );
}
