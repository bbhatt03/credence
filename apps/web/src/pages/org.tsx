import { useEffect, useState, type SubmitEvent } from 'react';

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
import { isSimulatedHost, useDevMode } from '../dev.ts';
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

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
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
          <p className="badges">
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
  const agents = useAsync(
    () => api<PageOf<Agent>>('GET', `/v1/orgs/${org.id}/agents?limit=1`),
    [org.id],
  );
  const hasAgent = (agents.data?.items.length ?? 0) > 0;
  const steps = [
    {
      done: org.verification_level !== null,
      title: `Prove you own ${org.primary_domain}`,
      text: 'Shows servers the agent really comes from your website. Gives you the L0 · Domain badge.',
      tab: 'domains',
      action: 'Verify domain',
    },
    {
      done: hasAgent,
      title: 'Register your AI agent',
      text: 'Lists your agent in the signed feed that MCP servers check.',
      tab: 'agents',
      action: 'Register agent',
    },
    {
      done: org.verification_level === 'L1' || org.verification_level === 'L2',
      title: 'Get your company verified (optional)',
      text: 'A registry reviewer confirms your legal company. Gives you the L1 · Company badge.',
      tab: 'company',
      action: 'Request verification',
    },
  ];
  const next = steps.find((step) => !step.done);
  return (
    <div>
      <h2>Getting started</h2>
      <ol className="steps">
        {steps.map((step, index) => (
          <li key={step.tab}>
            <span
              className={step.done ? 'steps__marker steps__marker--done' : 'steps__marker'}
              aria-hidden="true"
            >
              {step.done ? '✓' : String(index + 1)}
            </span>
            <div className="steps__body">
              <strong>{step.title}</strong>
              <span className="visually-hidden">{step.done ? ' (done)' : ' (to do)'}</span>
              <p>{step.text}</p>
            </div>
            {!step.done && step === next ? (
              <Link className="button button--small" to={`/orgs/${org.id}?tab=${step.tab}`}>
                {step.action}
              </Link>
            ) : null}
          </li>
        ))}
      </ol>
      <h2>Organization details</h2>
      <dl className="details card">
        <dt>Legal name</dt>
        <dd>{org.legal_name ?? '— (added by company verification)'}</dd>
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

  /** Local demo: create a DNS challenge, "publish" it on the simulated internet, and check it. */
  const demoVerify = (): void => {
    void check.run(async () => {
      const created = await api<{
        verification: DomainVerification;
        instructions: ChallengeInstructions;
      }>('POST', `/v1/orgs/${org.id}/domain-verifications`, {
        domain: org.primary_domain,
        method: 'dns_txt',
      });
      await api('POST', '/v1/dev/simulated-network/txt', {
        name: created.instructions.record_name,
        values: [created.instructions.value],
      });
      const result = await api<{ result: string }>(
        'POST',
        `/v1/orgs/${org.id}/domain-verifications/${created.verification.id}/check`,
        undefined,
        { idempotencyKey: idempotencyKey() },
      );
      list.reload();
      onChange();
      return result.result === 'verified'
        ? 'Domain verified.'
        : 'Verification did not complete — please try again.';
    });
  };

  const primaryVerified =
    list.data?.items.some(
      (item) => item.domain === org.primary_domain && item.status === 'verified',
    ) ?? false;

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
      {primaryVerified ? (
        <Alert kind="success">
          <strong>{org.primary_domain}</strong> is verified. Next step:{' '}
          <Link to={`/orgs/${org.id}?tab=agents`}>register your AI agent →</Link>
        </Alert>
      ) : dev && isSimulatedHost(org.primary_domain) && list.data !== null ? (
        <section className="card card--highlight" aria-labelledby="demo-verify-title">
          <h2 id="demo-verify-title">Step 1: prove you own {org.primary_domain}</h2>
          <p>
            On the real site you would add a small text record to your domain's settings (we show
            you exactly what to paste). In this local demo we do that for you.
          </p>
          <Button onClick={demoVerify} busy={check.busy}>
            Verify my domain
          </Button>
        </section>
      ) : null}
      <ActionFeedback error={check.error} message={check.message} />
      <h2>Verified and pending domains</h2>
      <ErrorAlert error={list.error} />
      {list.data === null ? (
        <Loading />
      ) : list.data.items.length === 0 ? (
        <p className="empty">No domains yet.</p>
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
            {dev && isSimulatedHost(challenge.domain) ? (
              <Button className="button--secondary" onClick={simulatePublish} busy={check.busy}>
                Simulate publishing (dev)
              </Button>
            ) : null}
          </div>
        </div>
      )}
      <form className="form card" onSubmit={onCreate} aria-labelledby="add-domain-title">
        <h2 id="add-domain-title">
          {primaryVerified ? 'Verify another domain' : 'Verify a domain manually'}
        </h2>
        <TextField
          label="Domain"
          info={
            "A domain your company controls, such as acme.com. Your agent's address must be on this domain or one of its subdomains (for example ai.acme.com)."
          }
          value={domain}
          onChange={(e) => {
            setDomain(e.target.value);
          }}
          required
          maxLength={254}
        />
        <Select
          label="Method"
          info={
            "DNS TXT record: add a small text record in your domain provider's settings (GoDaddy, Namecheap, Cloudflare, Google Domains… look for “DNS” or “DNS records”); your IT person or web host can do it in a minute. Well-known file: upload a small text file to your website at the address we show. Choose whichever is easier for you."
          }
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
  const host = hostOf(cimdUrl);
  const demoHosted = dev && isSimulatedHost(host);

  const onRegister = (event: SubmitEvent): void => {
    event.preventDefault();
    void register.run(async () => {
      if (demoHosted) {
        // Local demo: publish a sample Client ID Metadata Document at the URL first.
        const document = {
          client_id: cimdUrl,
          client_name: name,
          redirect_uris: ['http://127.0.0.1:3000/callback'],
          token_endpoint_auth_method: 'none',
        };
        await api('POST', '/v1/dev/simulated-network/http', {
          url: cimdUrl,
          body: JSON.stringify(document),
          content_type: 'application/json',
        });
      }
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

  return (
    <div>
      <ErrorAlert error={list.error} />
      {list.data === null ? (
        <Loading />
      ) : list.data.items.length === 0 ? (
        <p className="empty">No agents registered yet.</p>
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
      {org.verification_level === 'L0' && (list.data?.items.length ?? 0) > 0 ? (
        <Alert kind="info">
          Your agent is listed as <strong>L0 · Domain</strong>. Next step (optional):{' '}
          <Link to={`/orgs/${org.id}?tab=company`}>get your company verified (L1) →</Link>
        </Alert>
      ) : null}
      {org.verification_level === null ? (
        <Alert kind="info">
          Verify <strong>{org.primary_domain}</strong> first — agents can be registered once the
          organization is L0. <Link to={`/orgs/${org.id}?tab=domains`}>Go to domains →</Link>
        </Alert>
      ) : (
        <form className="form card" onSubmit={onRegister} aria-labelledby="register-agent-title">
          <h2 id="register-agent-title">Step 2: register your AI agent</h2>
          <TextField
            label="Agent name"
            info={
              'What your AI agent is called, the way your users know it, for example “Acme Assistant”. It is shown in the directory and on login consent screens.'
            }
            placeholder="e.g. Acme Assistant"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
            required
            maxLength={120}
          />
          <TextField
            label="Agent ID address (client_id)"
            info={
              'The web address that identifies your agent when it connects to MCP servers (its OAuth “client_id”). Your developers publish a small JSON file there called a Client ID Metadata Document. Ask them for the client_id your agent uses: it starts with https:// and is on your verified domain.'
            }
            hint={
              demoHosted
                ? 'Filled in for you. In the local demo, the small description file your agent publishes at this address is created automatically.'
                : "Your agent's OAuth client_id: an https address on one of your verified domains, serving a JSON file whose client_id equals this address exactly."
            }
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
            info={
              'One or two sentences about what the agent does. Optional; shown in the directory.'
            }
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
          </div>
          <ActionFeedback error={register.error} message={register.message} />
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
  const dev = useDevMode();
  // Sensible starting values; everything stays editable.
  const [form, setForm] = useState({
    legal_name: org.display_name,
    country: '',
    registration_number: '',
    abuse_contact_email: `abuse@${org.primary_domain}`,
    evidence_url: '',
    notes: '',
  });
  useEffect(() => {
    if (dev) {
      setForm((previous) => (previous.country === '' ? { ...previous, country: 'US' } : previous));
    }
  }, [dev]);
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
          <h2 id="company-title">Step 3 (optional): get your company verified (L1)</h2>
          <p className="hint">We only ask for what a reviewer needs. This is reviewed manually.</p>
          <TextField
            label="Legal name"
            info={
              "Your company's official registered name, exactly as on your incorporation documents or business-register entry, for example “Acme Incorporated”. It usually ends in Inc., LLC, Ltd, GmbH or similar."
            }
            value={form.legal_name}
            onChange={(e) => {
              set('legal_name')(e.target.value);
            }}
            required
            maxLength={200}
          />
          <TextField
            label="Country (ISO code)"
            info={
              'The two-letter code of the country where the company is registered: US, GB, DE, FR, CA, IN, AU and so on.'
            }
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
            info={
              "The number your government's business register gave your company: for example the EIN or state file number (US), the company number from Companies House (UK), or the Handelsregister number (Germany). It is on your certificate of incorporation, or search your company name in the official register. Optional, but it speeds up the review."
            }
            value={form.registration_number}
            onChange={(e) => {
              set('registration_number')(e.target.value);
            }}
            maxLength={64}
          />
          <TextField
            label="Abuse contact email"
            info={
              'An inbox people can write to if your agent misbehaves, for example abuse@yourcompany.com or security@yourcompany.com. Someone must read it. It is not shown publicly.'
            }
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
            info={
              "A link that helps the reviewer confirm your company, such as your entry in an official business register (Companies House, OpenCorporates, your state's business search) or your website's legal/imprint page. Optional."
            }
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
            info={
              'Anything else the reviewer should know, for example a former company name. Optional.'
            }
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
            info={
              "Your colleague's GitHub username: the name at the end of their profile address, github.com/their-name. They must have signed in here once before you can add them."
            }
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
            info={
              'Owners can add or remove members, request company verification and revoke agents. Members can register and manage agents.'
            }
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
