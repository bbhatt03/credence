import { useState, type SubmitEvent } from 'react';

import { api, type Organization } from '../api.ts';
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
  const [displayName, setDisplayName] = useState('');
  const [domain, setDomain] = useState('');
  const action = useAction();
  if (me === null) return null;

  const onCreate = (event: SubmitEvent): void => {
    event.preventDefault();
    void action.run(async () => {
      const org = await api<Organization>('POST', '/v1/orgs', {
        display_name: displayName,
        primary_domain: domain,
      });
      await refresh();
      navigate(`/orgs/${org.id}`);
    });
  };

  return (
    <Page title="Your organizations" lead={`Signed in as ${me.user.github_login}.`}>
      {me.organizations.length === 0 ? (
        <p>You are not a member of any organization yet. Create one to register agents.</p>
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
          label="Display name"
          value={displayName}
          onChange={(e) => {
            setDisplayName(e.target.value);
          }}
          required
          maxLength={200}
        />
        <TextField
          label="Primary domain"
          hint="The domain you will prove control of, e.g. acme.com. Locally, use a name ending in .example or .test."
          value={domain}
          onChange={(e) => {
            setDomain(e.target.value);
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
