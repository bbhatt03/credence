/**
 * Admin area. In staging/production the API additionally requires a Cloudflare Access JWT, so these
 * pages only work behind Access; the UI simply mirrors what the API allows.
 */
import { useState, type SubmitEvent } from 'react';

import {
  api,
  type Agent,
  type CompanyVerification,
  type DomainVerification,
  type Organization,
  type Page as PageOf,
} from '../../api.ts';
import { Link, navigate, useLocation } from '../../router.tsx';
import {
  ActionFeedback,
  Button,
  ErrorAlert,
  LevelBadge,
  Loading,
  Page,
  Select,
  StatusBadge,
  TextArea,
  TextField,
  formatTime,
  useAction,
  useAsync,
} from '../../ui.tsx';

type ReviewItem = CompanyVerification & {
  org: {
    id: string;
    display_name: string;
    primary_domain: string;
    verification_level: string | null;
  };
};

export function AdminNav() {
  const { pathname } = useLocation();
  const links = [
    ['/admin', 'Review queue'],
    ['/admin/orgs', 'Organizations'],
    ['/admin/abuse', 'Abuse reports'],
    ['/admin/audit', 'Audit log'],
  ] as const;
  return (
    <nav className="tabs" aria-label="Admin sections">
      {links.map(([to, label]) => (
        <Link
          key={to}
          to={to}
          className={pathname === to ? 'tab tab--active' : 'tab'}
          aria-current={pathname === to ? 'page' : undefined}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

function Decision({
  item,
  onDone,
}: {
  readonly item: ReviewItem;
  readonly onDone: (message: string) => void;
}) {
  const [notes, setNotes] = useState('');
  const action = useAction();
  const decide = (decision: 'approve' | 'reject'): void => {
    void action.run(async () => {
      await api('POST', `/v1/admin/company-verifications/${item.id}/decision`, {
        decision,
        ...(notes === '' ? {} : { notes }),
      });
      const message = decision === 'approve' ? 'Approved — organization is now L1.' : 'Rejected.';
      onDone(message);
      return message;
    });
  };
  return (
    <article className="card" aria-labelledby={`cv-${item.id}`}>
      <h2 id={`cv-${item.id}`}>
        {item.submitted_data.legal_name} <span className="muted">for {item.org.display_name}</span>
      </h2>
      <dl className="details">
        <dt>Primary domain</dt>
        <dd>{item.org.primary_domain}</dd>
        <dt>Country</dt>
        <dd>{item.submitted_data.country}</dd>
        <dt>Registration number</dt>
        <dd>{item.submitted_data.registration_number ?? '—'}</dd>
        <dt>Abuse contact</dt>
        <dd>{item.submitted_data.abuse_contact_email}</dd>
        <dt>Evidence</dt>
        <dd>
          {item.submitted_data.evidence_url === undefined ? (
            '—'
          ) : (
            <a
              href={item.submitted_data.evidence_url}
              rel="noopener noreferrer nofollow"
              target="_blank"
            >
              {item.submitted_data.evidence_url}
            </a>
          )}
        </dd>
        <dt>Builder notes</dt>
        <dd className="prewrap">{item.submitted_data.notes ?? '—'}</dd>
        <dt>Submitted</dt>
        <dd>{formatTime(item.created_at)}</dd>
      </dl>
      <TextArea
        label="Review notes"
        info={
          'Shown to the organization. Required when rejecting: explain what is missing or wrong.'
        }
        hint="Required when rejecting. Visible to the organization."
        value={notes}
        onChange={(e) => {
          setNotes(e.target.value);
        }}
        maxLength={2000}
        rows={2}
      />
      <div className="toolbar">
        <Button
          onClick={() => {
            decide('approve');
          }}
          busy={action.busy}
        >
          Approve (L1)
        </Button>
        <Button
          className="button--danger"
          onClick={() => {
            decide('reject');
          }}
          busy={action.busy}
        >
          Reject
        </Button>
      </div>
      <ActionFeedback error={action.error} message={action.message} />
    </article>
  );
}

export function AdminQueuePage() {
  const [notice, setNotice] = useState<string | null>(null);
  const queue = useAsync(
    () => api<PageOf<ReviewItem>>('GET', '/v1/admin/company-verifications?status=pending'),
    [],
  );
  return (
    <Page title="Company verification queue">
      <AdminNav />
      <ActionFeedback error={null} message={notice} />
      <ErrorAlert error={queue.error} />
      {queue.data === null ? (
        queue.loading ? (
          <Loading />
        ) : null
      ) : queue.data.items.length === 0 ? (
        <p className="empty">Nothing to review.</p>
      ) : (
        queue.data.items.map((item) => (
          <Decision
            key={item.id}
            item={item}
            onDone={(message) => {
              setNotice(message);
              queue.reload();
            }}
          />
        ))
      )}
    </Page>
  );
}

export function AdminOrgsPage() {
  const { search } = useLocation();
  const q = search.get('q') ?? '';
  const [text, setText] = useState(q);
  const orgs = useAsync(
    () =>
      api<PageOf<Organization>>(
        'GET',
        `/v1/admin/orgs${q === '' ? '' : `?q=${encodeURIComponent(q)}`}`,
      ),
    [q],
  );
  const onSearch = (event: SubmitEvent): void => {
    event.preventDefault();
    navigate(`/admin/orgs${text === '' ? '' : `?q=${encodeURIComponent(text)}`}`);
  };
  return (
    <Page title="Organizations">
      <AdminNav />
      <form className="filters" role="search" onSubmit={onSearch}>
        <TextField
          label="Search"
          info={'Organization name, domain, or organization id (starts with org_).'}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
          }}
          placeholder="Name, domain or org_ id"
          maxLength={100}
        />
        <Button type="submit">Search</Button>
      </form>
      <ErrorAlert error={orgs.error} />
      {orgs.data === null ? (
        <Loading />
      ) : (
        <ul className="plain-list">
          {orgs.data.items.map((org) => (
            <li key={org.id}>
              <Link to={`/admin/orgs/${org.id}`}>{org.display_name}</Link>{' '}
              <span className="muted">{org.primary_domain}</span>{' '}
              <LevelBadge level={org.verification_level} /> <StatusBadge status={org.status} />
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}

function StatusControls({
  kind,
  id,
  status,
  onDone,
}: {
  readonly kind: 'agents' | 'orgs';
  readonly id: string;
  readonly status: string;
  readonly onDone: () => void;
}) {
  const [reason, setReason] = useState('abuse');
  const action = useAction();
  if (status === 'revoked') return <span className="muted">revoked (permanent)</span>;
  const setStatus = (next: 'active' | 'suspended'): void => {
    void action.run(async () => {
      await api('POST', `/v1/admin/${kind}/${id}/status`, { status: next, reason_code: reason });
      onDone();
      return `Now ${next}.`;
    });
  };
  const revokeIt = (): void => {
    if (!window.confirm('Revoke permanently? This cannot be undone.')) return;
    void action.run(async () => {
      await api('POST', '/v1/revocations', {
        subject_type: kind === 'agents' ? 'agent' : 'org',
        subject_id: id,
        reason_code: reason,
      });
      onDone();
      return 'Revoked.';
    });
  };
  return (
    <div className="controls">
      <Select
        label="Reason"
        info={
          'Recorded with the change in the audit log and, as a code only, in the public transparency log.'
        }
        value={reason}
        onChange={(e) => {
          setReason(e.target.value);
        }}
      >
        <option value="abuse">Abuse</option>
        <option value="policy_violation">Policy violation</option>
        <option value="key_compromise">Key compromise</option>
        <option value="domain_lost">Domain lost</option>
        <option value="other">Other</option>
      </Select>
      {status === 'active' ? (
        <Button
          className="button--small"
          onClick={() => {
            setStatus('suspended');
          }}
          busy={action.busy}
        >
          Suspend
        </Button>
      ) : (
        <Button
          className="button--small"
          onClick={() => {
            setStatus('active');
          }}
          busy={action.busy}
        >
          Reinstate
        </Button>
      )}
      <Button className="button--small button--danger" onClick={revokeIt} busy={action.busy}>
        Revoke
      </Button>
      <ActionFeedback error={action.error} message={action.message} />
    </div>
  );
}

export function AdminOrgPage({ orgId }: { readonly orgId: string }) {
  const detail = useAsync(
    () =>
      api<{
        organization: Organization;
        members: { user_id: string; github_login: string; role: string }[];
        domains: DomainVerification[];
        agents: Agent[];
      }>('GET', `/v1/admin/orgs/${orgId}`),
    [orgId],
  );
  const data = detail.data;
  return (
    <Page title={data?.organization.display_name ?? 'Organization'}>
      <AdminNav />
      <ErrorAlert error={detail.error} />
      {data === null ? (
        <Loading />
      ) : (
        <>
          <p>
            <LevelBadge level={data.organization.verification_level} />{' '}
            <StatusBadge status={data.organization.status} />{' '}
            <span className="muted mono">{data.organization.id}</span>
          </p>
          <StatusControls
            kind="orgs"
            id={orgId}
            status={data.organization.status}
            onDone={detail.reload}
          />
          <h2>Agents</h2>
          <table className="table">
            <caption className="visually-hidden">Agents of this organization</caption>
            <thead>
              <tr>
                <th scope="col">Agent</th>
                <th scope="col">Status</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.agents.map((agent) => (
                <tr key={agent.id}>
                  <td>
                    {agent.name}
                    <div className="muted mono">{agent.cimd_url}</div>
                  </td>
                  <td>
                    <StatusBadge status={agent.status} />
                  </td>
                  <td>
                    <StatusControls
                      kind="agents"
                      id={agent.id}
                      status={agent.status}
                      onDone={detail.reload}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>Domains</h2>
          <ul className="plain-list">
            {data.domains.map((domain) => (
              <li key={domain.id}>
                {domain.domain} · {domain.method} · {domain.status}
              </li>
            ))}
          </ul>
          <h2>Members</h2>
          <ul className="plain-list">
            {data.members.map((member) => (
              <li key={member.user_id}>
                {member.github_login} · {member.role}
              </li>
            ))}
          </ul>
        </>
      )}
    </Page>
  );
}

interface AbuseReport {
  id: string;
  agent_id: string;
  category: string;
  description: string;
  reporter_contact: string | null;
  status: 'open' | 'triaged' | 'closed';
  created_at: string;
}

export function AdminAbusePage() {
  const { search } = useLocation();
  const status = search.get('status') ?? 'open';
  const reports = useAsync(
    () =>
      api<PageOf<AbuseReport>>(
        'GET',
        `/v1/admin/abuse-reports?status=${encodeURIComponent(status)}`,
      ),
    [status],
  );
  const action = useAction();
  const update = (id: string, next: AbuseReport['status']): void => {
    void action.run(async () => {
      await api('PATCH', `/v1/admin/abuse-reports/${id}`, { status: next });
      reports.reload();
      return `Marked ${next}.`;
    });
  };
  return (
    <Page title="Abuse reports">
      <AdminNav />
      <Select
        label="Show"
        info={'Filter abuse reports by their triage state.'}
        value={status}
        onChange={(e) => {
          navigate(`/admin/abuse?status=${e.target.value}`);
        }}
      >
        <option value="open">Open</option>
        <option value="triaged">Triaged</option>
        <option value="closed">Closed</option>
      </Select>
      <ActionFeedback error={action.error} message={action.message} />
      <ErrorAlert error={reports.error} />
      {reports.data === null ? (
        <Loading />
      ) : reports.data.items.length === 0 ? (
        <p className="empty">No reports.</p>
      ) : (
        reports.data.items.map((report) => (
          <article key={report.id} className="card">
            <h2>
              {report.category} <span className="muted mono">{report.agent_id}</span>
            </h2>
            <p className="prewrap">{report.description}</p>
            <p className="muted">
              {formatTime(report.created_at)} · contact: {report.reporter_contact ?? 'none'}
            </p>
            <div className="toolbar">
              {report.status !== 'triaged' ? (
                <Button
                  className="button--small"
                  onClick={() => {
                    update(report.id, 'triaged');
                  }}
                >
                  Mark triaged
                </Button>
              ) : null}
              {report.status !== 'closed' ? (
                <Button
                  className="button--small button--secondary"
                  onClick={() => {
                    update(report.id, 'closed');
                  }}
                >
                  Close
                </Button>
              ) : null}
            </div>
          </article>
        ))
      )}
    </Page>
  );
}

export function AdminAuditPage() {
  const events = useAsync(
    () =>
      api<
        PageOf<{
          id: string;
          actor_id: string | null;
          action: string;
          target: string;
          metadata: unknown;
          created_at: string;
        }>
      >('GET', '/v1/admin/audit-events?limit=100'),
    [],
  );
  return (
    <Page title="Audit log">
      <AdminNav />
      <ErrorAlert error={events.error} />
      {events.data === null ? (
        <Loading />
      ) : (
        <table className="table">
          <caption className="visually-hidden">Audit events, newest first</caption>
          <thead>
            <tr>
              <th scope="col">Time</th>
              <th scope="col">Action</th>
              <th scope="col">Target</th>
              <th scope="col">Actor</th>
              <th scope="col">Details</th>
            </tr>
          </thead>
          <tbody>
            {events.data.items.map((event) => (
              <tr key={event.id}>
                <td>{formatTime(event.created_at)}</td>
                <td>{event.action}</td>
                <td className="mono small">{event.target}</td>
                <td className="mono small">{event.actor_id ?? 'system'}</td>
                <td className="mono small">{JSON.stringify(event.metadata)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Page>
  );
}
