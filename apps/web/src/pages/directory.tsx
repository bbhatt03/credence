import { useState, type SubmitEvent } from 'react';

import { api, type DirectoryEntry, type Page as PageOf } from '../api.ts';
import { Link, navigate, useLocation } from '../router.tsx';
import {
  Button,
  ErrorAlert,
  LevelBadge,
  Loading,
  Page,
  Select,
  StatusBadge,
  TextField,
  formatTime,
  useAsync,
} from '../ui.tsx';

function query(params: URLSearchParams): string {
  const out = new URLSearchParams();
  for (const key of ['q', 'level', 'status', 'cursor']) {
    const value = params.get(key);
    if (value !== null && value !== '') out.set(key, value);
  }
  const text = out.toString();
  return text === '' ? '' : `?${text}`;
}

export function DirectoryPage() {
  const { search } = useLocation();
  const qs = query(search);
  const { data, error, loading } = useAsync(
    () => api<PageOf<DirectoryEntry>>('GET', `/v1/directory${qs}`),
    [qs],
  );
  const [q, setQ] = useState(search.get('q') ?? '');
  const [level, setLevel] = useState(search.get('level') ?? '');
  const [status, setStatus] = useState(search.get('status') ?? '');

  const onSubmit = (event: SubmitEvent): void => {
    event.preventDefault();
    const next = new URLSearchParams();
    if (q.trim() !== '') next.set('q', q.trim());
    if (level !== '') next.set('level', level);
    if (status !== '') next.set('status', status);
    navigate(`/directory${query(next)}`);
  };

  return (
    <Page
      title="Directory"
      lead="Every registered agent whose organization has proved at least domain control."
    >
      <form className="filters" onSubmit={onSubmit} role="search">
        <TextField
          label="Search"
          info={'Search by agent name, company name, domain or client_id address.'}
          name="q"
          value={q}
          onChange={(event) => {
            setQ(event.target.value);
          }}
          placeholder="Name, company, domain or client_id"
          maxLength={100}
        />
        <Select
          label="Level"
          info={
            'L0 means the builder proved control of the domain. L1 means the registry also verified the legal company.'
          }
          value={level}
          onChange={(event) => {
            setLevel(event.target.value);
          }}
        >
          <option value="">Any</option>
          <option value="L0">L0 · Domain</option>
          <option value="L1">L1 · Company</option>
        </Select>
        <Select
          label="Status"
          info={
            'Active agents are vouched for. Suspended agents temporarily are not; revoked agents permanently are not.'
          }
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
          }}
        >
          <option value="">Any</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
          <option value="revoked">Revoked</option>
        </Select>
        <Button type="submit">Search</Button>
      </form>
      <ErrorAlert error={error} />
      {loading ? <Loading /> : null}
      {data === null ? null : data.items.length === 0 ? (
        <p className="empty">No agents match.</p>
      ) : (
        <table className="table">
          <caption className="visually-hidden">Registered agents</caption>
          <thead>
            <tr>
              <th scope="col">Agent</th>
              <th scope="col">Organization</th>
              <th scope="col">Level</th>
              <th scope="col">Status</th>
              <th scope="col">Updated</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((entry) => (
              <tr key={entry.agent_id}>
                <td>
                  <Link to={`/directory/${entry.agent_id}`}>{entry.name}</Link>
                  <div className="muted mono">{entry.cimd_url}</div>
                </td>
                <td>
                  {entry.org.display_name}
                  <div className="muted">{entry.org.domain}</div>
                </td>
                <td>
                  <LevelBadge level={entry.level} />
                </td>
                <td>
                  <StatusBadge status={entry.status} />
                </td>
                <td>{formatTime(entry.updated_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {data?.next_cursor === null || data === null ? null : (
        <p>
          <Link
            to={`/directory${query(new URLSearchParams({ ...Object.fromEntries(search), cursor: data.next_cursor }))}`}
          >
            Next page →
          </Link>
        </p>
      )}
    </Page>
  );
}

export function DirectoryAgentPage({ agentId }: { readonly agentId: string }) {
  const { data, error, loading } = useAsync(
    () => api<DirectoryEntry>('GET', `/v1/directory/agents/${encodeURIComponent(agentId)}`),
    [agentId],
  );
  return (
    <Page title={data?.name ?? 'Agent'} eyebrow={<Link to="/directory">← Directory</Link>}>
      <ErrorAlert error={error} />
      {loading ? <Loading /> : null}
      {data === null ? null : (
        <>
          <p className="badges">
            <LevelBadge level={data.level} /> <StatusBadge status={data.status} />
          </p>
          <dl className="details card">
            <dt>Organization</dt>
            <dd>
              {data.org.display_name} ({data.org.domain}
              {data.org.country === null ? '' : `, ${data.org.country}`})
            </dd>
            <dt>Client ID (CIMD URL)</dt>
            <dd className="mono">{data.cimd_url}</dd>
            {data.issuer_url === null ? null : (
              <>
                <dt>Issuer</dt>
                <dd className="mono">{data.issuer_url}</dd>
              </>
            )}
            {data.description === null ? null : (
              <>
                <dt>Description</dt>
                <dd className="prewrap">{data.description}</dd>
              </>
            )}
            {data.homepage_url === null ? null : (
              <>
                <dt>Homepage</dt>
                <dd>
                  <a href={data.homepage_url} rel="noopener noreferrer nofollow" target="_blank">
                    {data.homepage_url}
                  </a>
                </dd>
              </>
            )}
            <dt>Last updated</dt>
            <dd>{formatTime(data.updated_at)}</dd>
          </dl>
          <p>
            <Link to={`/report?agent=${encodeURIComponent(data.agent_id)}`}>
              Report abuse by this agent
            </Link>
          </p>
        </>
      )}
    </Page>
  );
}
