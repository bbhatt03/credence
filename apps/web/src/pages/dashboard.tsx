import { useState, type SubmitEvent } from 'react';

import { api, type Organization } from '../api.ts';
import { demoDomainFor, useDevMode } from '../dev.ts';
import { Link, navigate } from '../router.tsx';
import { useSession } from '../session.tsx';
import {
  ActionFeedback,
  Button,
  LevelBadge,
  Page,
  StatusBadge,
  TextField,
  useAction,
} from '../ui.tsx';

export function DashboardPage() {
  const { me, refresh } = useSession();
  const dev = useDevMode();
  const [displayName, setDisplayName] = useState('');
  const [domainInput, setDomainInput] = useState<string | null>(null);
  const action = useAction();
  if (me === null) return null;
  // Locally the domain is suggested from the name (a reserved *.example name the demo can "own").
  const domain = domainInput ?? (dev ? demoDomainFor(displayName) : '');

  const onCreate = (event: SubmitEvent): void => {
    event.preventDefault();
    void action.run(async () => {
      const org = await api<Organization>('POST', '/v1/orgs', {
        display_name: displayName,
        primary_domain: domain,
      });
      await refresh();
      navigate(`/orgs/${org.id}?tab=domains`);
    });
  };

  return (
    <Page title="Your organizations" lead={`Signed in as ${me.user.github_login}.`}>
      {me.organizations.length === 0 ? (
        <p className="empty">
          You are not part of any organization yet. Create one to register your AI agent.
        </p>
      ) : (
        <ul className="org-list">
          {me.organizations.map((org) => (
            <li key={org.id} className="card">
              <h2>
                <Link to={`/orgs/${org.id}`}>{org.display_name}</Link>
              </h2>
              <p>
                <span className="muted">{org.primary_domain}</span>{' '}
                <LevelBadge level={org.verification_level} />{' '}
                {org.status === 'active' ? null : <StatusBadge status={org.status} />}{' '}
                <span className="muted">· you are {org.role}</span>
              </p>
            </li>
          ))}
        </ul>
      )}
      <form className="form card" onSubmit={onCreate} aria-labelledby="create-org-title">
        <h2 id="create-org-title">Create an organization</h2>
        <TextField
          label="Company name"
          info={
            'The name people know your company by, for example “Acme Inc”. It appears next to your agents in the public directory. Your full legal name is only asked for later, if you request company verification.'
          }
          value={displayName}
          onChange={(e) => {
            setDisplayName(e.target.value);
          }}
          required
          maxLength={200}
          placeholder="e.g. Acme Inc"
        />
        <TextField
          label="Company website domain"
          info={
            "Your company's main website address without “https://” or “www.”, for example acme.com. You can copy it from your browser's address bar when you are on your company website. In the next step you prove you control it. In the local demo a pretend address ending in .example is filled in for you."
          }
          hint={
            dev
              ? 'Filled in for you in the local demo (a pretend domain ending in .example). On the real site you would enter your own, e.g. acme.com.'
              : 'The domain you will prove you control, e.g. acme.com.'
          }
          value={domain}
          onChange={(e) => {
            setDomainInput(e.target.value);
          }}
          required
          maxLength={254}
        />
        <Button type="submit" busy={action.busy}>
          Create organization
        </Button>
        <ActionFeedback error={action.error} message={action.message} />
      </form>
    </Page>
  );
}
