import { useState, type SubmitEvent } from 'react';

import {
  api,
  idempotencyKey,
  type Agent,
  type ChallengeInstructions,
  type CompanyVerification,
  type DomainVerification,
  type Organization,
  type Page as PageOf,
} from '../api.ts';
import { Link, navigate, useLocation } from '../router.tsx';
import { useSession } from '../session.tsx';
import {
  ActionFeedback,
  Alert,
  Button,
  CopyValue,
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
} from '../ui.tsx';

const TABS = ['overview', 'domains', 'agents', 'company', 'members'] as const;
type Tab = (typeof TABS)[number];
const TAB_LABELS: Record<Tab, string> = {
  overview: 'Overview',
  domains: 'Domains',
  agents: 'Agents',
  company: 'Company verification',
  members: 'Members',
};

function isSimulated(host: string): boolean {
  return /\.(example|test)\.?$/i.test(host);
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

function useDevMode(): boolean {
  const info = useAsync(() => api<{ environment: string }>('GET', '/v1/registry-info'), []);
  return info.data?.environment === 'development';
}

export function OrgPage({ orgId }: { readonly orgId: string }) {
  const { search } = useLocation();
  const requested = search.get('tab');
  const tab: Tab = TABS.find((candidate) => candidate === requested) ?? 'overview';
  const org = useAsync(() => api<Organization>('GET', `/v1/orgs/${orgId}`), [orgId]);

  return (
    <Page title={org.data?.display_name ?? 'Organization'}>
      <ErrorAlert error={org.error} />
      {org.data === null ? (
        org.loading ? (
          <Loading />
        ) : null
      ) : (
        <>
          <p>
            <span className="muted">{org.data.primary_domain}</span>{' '}
            <LevelBadge level={org.data.verification_level} />{' '}
            <StatusBadge status={org.data.status} />
          </p>
          <nav className="tabs" aria-label="Organization sections">
            {TABS.map((candidate) => (
              <Link
                key={candidate}
                to={`/orgs/${orgId}?tab=${candidate}`}
                aria-current={candidate === tab ? 'page' : undefined}
                className={candidate === tab ? 'tab tab--active' : 'tab'}
              >
                {TAB_LABELS[candidate]}
              </Link>
            ))}
          </nav>
          {tab === 'overview' ? <Overview org={org.data} /> : null}
          {tab === 'domains' ? <Domains org={org.data} onChange={org.reload} /> : null}
          {tab === 'agents' ? <Agents org={org.data} /> : null}
          {tab === 'company' ? <Company org={org.data} onChange={org.reload} /> : null}
          {tab === 'members' ? <Members org={org.data} /> : null}
        </>
      )}
    </Page>
  );
}

function Overview({ org }: { readonly org: Organization }) {
  const next =
    org.verification_level === null
      ? { text: `Prove control of ${org.primary_domain} to reach L0.`, tab: 'domains' }
      : org.verification_level === 'L0'
        ? { text: 'Register agents, then request company verification to reach L1.', tab: 'agents' }
        : { text: 'Your organization is a verified company.', tab: 'agents' };
  return (
    <div>
      <Alert kind="info">
        {next.text} <Link to={`/orgs/${org.id}?tab=${next.tab}`}>Continue →</Link>
      </Alert>
      <dl className="details">
        <dt>Legal name</dt>
        <dd>{org.legal_name ?? '— (set by company verification)'}</dd>
        <dt>Country</dt>
        <dd>{org.country ?? '—'}</dd>
        <dt>Abuse contact</dt>
        <dd>{org.abuse_contact_email ?? '—'}</dd>
        <dt>Your role</dt>
        <dd>{org.role ?? '—'}</dd>
      </dl>
    </div>
  );
}

function Domains({ org, onChange }: { readonly org: Organization; readonly onChange: () => void }) {
  const dev = useDevMode();
  const list = useAsync(
    () => api<{ items: DomainVerification[] }>('GET', `/v1/orgs/${org.id}/domain-verifications`),
    [org.id],
  );
  const [domain, setDomain] = useState(org.primary_domain);
  const [method, setMethod] = useState<'dns_txt' | 'well_known'>('dns_txt');
  const [challenge, setChallenge] = useState<{
    id: string;
    domain: string;
    instructions: ChallengeInstructions;
  } | null>(null);
  const create = useAction();
  const check = useAction();

  const onCreate = (event: SubmitEvent): void => {
    event.preventDefault();
    void create.run(async () => {
      const created = await api<{
        verification: DomainVerification;
        instructions: ChallengeInstructions;
      }>('POST', `/v1/orgs/${org.id}/domain-verifications`, { domain, method });
      setChallenge({
        id: created.verification.id,
        domain: created.verification.domain,
        instructions: created.instructions,
      });
      list.reload();
      return undefined;
    });
  };

  const runCheck = (id: string): void => {
    void check.run(async () => {
      const result = await api<{ result: string }>(
        'POST',
        `/v1/orgs/${org.id}/domain-verifications/${id}/check`,
        undefined,
        { idempotencyKey: idempotencyKey() },
      );
      list.reload();
      onChange();
      return result.result === 'verified'
        ? 'Domain verified.'
        : result.result === 'not_published'
          ? 'The value is not published yet.'
          : 'The lookup failed — try again in a minute.';
    });
  };

  const simulatePublish = (): void => {
    if (challenge === null) return;
    void check.run(async () => {
      const { instructions } = challenge;
      if (instructions.method === 'dns_txt') {
        await api('POST', '/v1/dev/simulated-network/txt', {
          name: instructions.record_name,
          values: [instructions.value],
        });
      } else {
        await api('POST', '/v1/dev/simulated-network/http', {
          url: instructions.url,
          body: `${instructions.value}\n`,
          content_type: 'text/plain',
        });
      }
      return 'Simulated publication stored. Now run the check.';
    });
  };

  return (
    <div>
      <h2>Verified and pending domains</h2>
      <ErrorAlert error={list.error} />
      {list.data === null ? (
        <Loading />
      ) : list.data.items.length === 0 ? (
        <p>No domains yet.</p>
      ) : (
        <table className="table">
          <caption className="visually-hidden">Domain verifications</caption>
          <thead>
            <tr>
              <th scope="col">Domain</th>
              <th scope="col">Method</th>
              <th scope="col">Status</th>
              <th scope="col">Checked</th>
              <th scope="col">Action</th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((item) => (
              <tr key={item.id}>
                <td>{item.domain}</td>
                <td>{item.method === 'dns_txt' ? 'DNS TXT' : 'Well-known file'}</td>
                <td>
                  {item.status}
                  {item.failing_since === null ? null : (
                    <div className="warning-text">
                      failing since {formatTime(item.failing_since)}
                    </div>
                  )}
                </td>
                <td>{formatTime(item.last_checked_at)}</td>
                <td>
                  {item.status === 'pending' ? (
                    <Button
                      className="button--small"
                      busy={check.busy}
                      onClick={() => {
                        runCheck(item.id);
                      }}
                    >
                      Check now
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ActionFeedback error={check.error} message={check.message} />
      {challenge === null ? null : (
        <div className="card">
          <h3>Publish this, then check</h3>
          {challenge.instructions.method === 'dns_txt' ? (
            <>
              <CopyValue label="TXT record name" value={challenge.instructions.record_name ?? ''} />
              <CopyValue label="TXT record value" value={challenge.instructions.value} />
            </>
          ) : (
            <>
              <CopyValue label="File URL" value={challenge.instructions.url ?? ''} />
              <CopyValue label="File content" value={challenge.instructions.value} />
            </>
          )}
          <p className="hint">
            This value is shown only once. Keep it published — the registry re-checks it daily.
          </p>
          <div className="toolbar">
            <Button
              onClick={() => {
                runCheck(challenge.id);
              }}
              busy={check.busy}
            >
              Check now
            </Button>
            {dev && isSimulated(challenge.domain) ? (
              <Button className="button--secondary" onClick={simulatePublish} busy={check.busy}>
                Simulate publishing (dev)
              </Button>
            ) : null}
          </div>
        </div>
      )}
      <form className="form card" onSubmit={onCreate} aria-labelledby="add-domain-title">
        <h2 id="add-domain-title">Verify a domain</h2>
        <TextField
          label="Domain"
          value={domain}
          onChange={(e) => {
            setDomain(e.target.value);
          }}
          required
          maxLength={254}
        />
        <Select
          label="Method"
          value={method}
          onChange={(e) => {
            setMethod(e.target.value === 'well_known' ? 'well_known' : 'dns_txt');
          }}
        >
          <option value="dns_txt">DNS TXT record</option>
          <option value="well_known">File at /.well-known/agent-registry-challenge.txt</option>
        </Select>
        <Button type="submit" busy={create.busy}>
          Get challenge
        </Button>
        <ActionFeedback error={create.error} message={create.message} />
      </form>
    </div>
  );
}

function Agents({ org }: { readonly org: Organization }) {
  const dev = useDevMode();
  const list = useAsync(
    () => api<PageOf<Agent>>('GET', `/v1/orgs/${org.id}/agents?limit=100`),
    [org.id],
  );
  const [name, setName] = useState('');
  const [cimdUrl, setCimdUrl] = useState(`https://ai.${org.primary_domain}/oauth/client.json`);
  const [description, setDescription] = useState('');
  const register = useAction();
  const simulate = useAction();

  const onRegister = (event: SubmitEvent): void => {
    event.preventDefault();
    void register.run(async () => {
      const agent = await api<Agent>(
        'POST',
        `/v1/orgs/${org.id}/agents`,
        { name, cimd_url: cimdUrl, ...(description === '' ? {} : { description }) },
        { idempotencyKey: idempotencyKey() },
      );
      list.reload();
      navigate(`/agents/${agent.id}`);
    });
  };

  const simulateCimd = (): void => {
    void simulate.run(async () => {
      const document = {
        client_id: cimdUrl,
        client_name: name === '' ? 'Demo agent' : name,
        redirect_uris: ['http://127.0.0.1:3000/callback'],
        token_endpoint_auth_method: 'none',
      };
      await api('POST', '/v1/dev/simulated-network/http', {
        url: cimdUrl,
        body: JSON.stringify(document),
        content_type: 'application/json',
      });
      return 'A sample metadata document is now served at that URL (dev only).';
    });
  };

  const host = hostOf(cimdUrl);

  return (
    <div>
      <ErrorAlert error={list.error} />
      {list.data === null ? (
        <Loading />
      ) : list.data.items.length === 0 ? (
        <p>No agents registered yet.</p>
      ) : (
        <table className="table">
          <caption className="visually-hidden">Agents</caption>
          <thead>
            <tr>
              <th scope="col">Agent</th>
              <th scope="col">Level</th>
              <th scope="col">Status</th>
              <th scope="col">Metadata checked</th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((agent) => (
              <tr key={agent.id}>
                <td>
                  <Link to={`/agents/${agent.id}`}>{agent.name}</Link>
                  <div className="muted mono">{agent.cimd_url}</div>
                </td>
                <td>
                  <LevelBadge level={agent.level} />
                </td>
                <td>
                  <StatusBadge status={agent.effective_status} />
                </td>
                <td>{formatTime(agent.cimd_checked_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {org.verification_level === null ? (
        <Alert kind="info">
          Verify <strong>{org.primary_domain}</strong> first — agents can be registered once the
          organization is L0. <Link to={`/orgs/${org.id}?tab=domains`}>Go to domains →</Link>
        </Alert>
      ) : (
        <form className="form card" onSubmit={onRegister} aria-labelledby="register-agent-title">
          <h2 id="register-agent-title">Register an agent</h2>
          <TextField
            label="Name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
            required
            maxLength={120}
          />
          <TextField
            label="Client ID Metadata Document URL"
            hint="Your OAuth client_id: an https URL on one of your verified domains, serving JSON whose client_id equals this URL exactly."
            value={cimdUrl}
            onChange={(e) => {
              setCimdUrl(e.target.value);
            }}
            required
            maxLength={2048}
            className="mono"
          />
          <TextArea
            label="Description (optional)"
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
            }}
            maxLength={1000}
            rows={3}
          />
          <div className="toolbar">
            <Button type="submit" busy={register.busy}>
              Register agent
            </Button>
            {dev && isSimulated(host) ? (
              <Button className="button--secondary" onClick={simulateCimd} busy={simulate.busy}>
                Host a sample document (dev)
              </Button>
            ) : null}
          </div>
          <ActionFeedback
            error={register.error ?? simulate.error}
            message={register.message ?? simulate.message}
          />
        </form>
      )}
    </div>
  );
}

function Company({ org, onChange }: { readonly org: Organization; readonly onChange: () => void }) {
  const { me } = useSession();
  const list = useAsync(
    () => api<{ items: CompanyVerification[] }>('GET', `/v1/orgs/${org.id}/company-verifications`),
    [org.id],
  );
  const [form, setForm] = useState({
    legal_name: '',
    country: '',
    registration_number: '',
    abuse_contact_email: '',
    evidence_url: '',
    notes: '',
  });
  const submit = useAction();
  const isOwner = me?.organizations.find((candidate) => candidate.id === org.id)?.role === 'owner';
  const pending = list.data?.items.some((item) => item.status === 'pending') ?? false;

  const set = (key: keyof typeof form) => (value: string) => {
    setForm((previous) => ({ ...previous, [key]: value }));
  };

  const onSubmit = (event: SubmitEvent): void => {
    event.preventDefault();
    void submit.run(async () => {
      const body = Object.fromEntries(
        Object.entries({ ...form, country: form.country.toUpperCase() }).filter(
          ([, value]) => value !== '',
        ),
      );
      await api('POST', `/v1/orgs/${org.id}/company-verifications`, body, {
        idempotencyKey: idempotencyKey(),
      });
      list.reload();
      onChange();
      return 'Submitted. A registry reviewer will check it.';
    });
  };

  return (
    <div>
      <ErrorAlert error={list.error} />
      {/* Outside the form: the form disappears once a request is pending. */}
      <ActionFeedback error={submit.error} message={submit.message} />
      {list.data === null ? (
        <Loading />
      ) : list.data.items.length === 0 ? null : (
        <ul className="plain-list">
          {list.data.items.map((item) => (
            <li key={item.id} className="card">
              <strong>{item.submitted_data.legal_name}</strong> ({item.submitted_data.country}) —{' '}
              {item.status}
              {item.review_notes === null ? null : (
                <div className="prewrap muted">Reviewer: {item.review_notes}</div>
              )}
              <div className="muted">Submitted {formatTime(item.created_at)}</div>
            </li>
          ))}
        </ul>
      )}
      {org.verification_level === 'L0' && isOwner && !pending ? (
        <form className="form card" onSubmit={onSubmit} aria-labelledby="company-title">
          <h2 id="company-title">Request company verification (L1)</h2>
          <p className="hint">We only ask for what a reviewer needs. This is reviewed manually.</p>
          <TextField
            label="Legal name"
            value={form.legal_name}
            onChange={(e) => {
              set('legal_name')(e.target.value);
            }}
            required
            maxLength={200}
          />
          <TextField
            label="Country (ISO code)"
            value={form.country}
            onChange={(e) => {
              set('country')(e.target.value);
            }}
            required
            pattern="[A-Za-z]{2}"
            maxLength={2}
            hint="Two letters, e.g. US, GB, DE."
          />
          <TextField
            label="Registration number (optional)"
            value={form.registration_number}
            onChange={(e) => {
              set('registration_number')(e.target.value);
            }}
            maxLength={64}
          />
          <TextField
            label="Abuse contact email"
            type="email"
            value={form.abuse_contact_email}
            onChange={(e) => {
              set('abuse_contact_email')(e.target.value);
            }}
            required
            maxLength={254}
          />
          <TextField
            label="Evidence URL (optional)"
            type="url"
            hint="e.g. your company's page in an official business register."
            value={form.evidence_url}
            onChange={(e) => {
              set('evidence_url')(e.target.value);
            }}
            maxLength={2048}
          />
          <TextArea
            label="Notes for the reviewer (optional)"
            value={form.notes}
            onChange={(e) => {
              set('notes')(e.target.value);
            }}
            maxLength={1000}
            rows={3}
          />
          <Button type="submit" busy={submit.busy}>
            Submit for review
          </Button>
        </form>
      ) : org.verification_level === null ? (
        <Alert kind="info">
          Verify the primary domain (L0) before requesting company verification.
        </Alert>
      ) : !isOwner ? (
        <Alert kind="info">Only organization owners can request company verification.</Alert>
      ) : pending ? (
        <Alert kind="info">A request is pending review.</Alert>
      ) : null}
    </div>
  );
}

function Members({ org }: { readonly org: Organization }) {
  const { me } = useSession();
  const list = useAsync(
    () =>
      api<{
        items: {
          user_id: string;
          github_login: string;
          role: 'owner' | 'member';
          created_at: string;
        }[];
      }>('GET', `/v1/orgs/${org.id}/members`),
    [org.id],
  );
  const [login, setLogin] = useState('');
  const [role, setRole] = useState<'owner' | 'member'>('member');
  const action = useAction();
  const isOwner = org.role === 'owner';

  const onAdd = (event: SubmitEvent): void => {
    event.preventDefault();
    void action.run(async () => {
      await api('POST', `/v1/orgs/${org.id}/members`, { github_login: login, role });
      list.reload();
      setLogin('');
      return 'Member saved.';
    });
  };

  const remove = (userId: string): void => {
    void action.run(async () => {
      await api('DELETE', `/v1/orgs/${org.id}/members/${userId}`);
      list.reload();
      return 'Member removed.';
    });
  };

  return (
    <div>
      <ErrorAlert error={list.error} />
      {list.data === null ? (
        <Loading />
      ) : (
        <ul className="plain-list">
          {list.data.items.map((member) => (
            <li key={member.user_id} className="member">
              <span>
                {member.github_login} <span className="muted">· {member.role}</span>
              </span>
              {isOwner && member.user_id !== me?.user.id ? (
                <Button
                  className="button--small button--secondary"
                  onClick={() => {
                    remove(member.user_id);
                  }}
                  aria-label={`Remove ${member.github_login}`}
                >
                  Remove
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <ActionFeedback error={action.error} message={action.message} />
      {isOwner ? (
        <form className="form card" onSubmit={onAdd} aria-labelledby="add-member-title">
          <h2 id="add-member-title">Add a member</h2>
          <TextField
            label="GitHub username"
            hint="They must have signed in once."
            value={login}
            onChange={(e) => {
              setLogin(e.target.value);
            }}
            required
            pattern="[A-Za-z0-9-]{1,39}"
          />
          <Select
            label="Role"
            value={role}
            onChange={(e) => {
              setRole(e.target.value === 'owner' ? 'owner' : 'member');
            }}
          >
            <option value="member">Member</option>
            <option value="owner">Owner</option>
          </Select>
          <Button type="submit" busy={action.busy}>
            Save member
          </Button>
        </form>
      ) : null}
    </div>
  );
}
