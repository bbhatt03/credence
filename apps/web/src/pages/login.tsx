import { useState, type SubmitEvent } from 'react';

import { api } from '../api.ts';
import { useDevMode } from '../dev.ts';
import { navigate, useLocation } from '../router.tsx';
import { useSession } from '../session.tsx';
import { ActionFeedback, Alert, Button, Checkbox, Page, TextField, useAction } from '../ui.tsx';

const ERRORS: Record<string, string> = {
  state_mismatch: 'The sign-in link was not started from this browser. Please try again.',
  state_expired: 'The sign-in attempt took too long. Please try again.',
  github_failed: 'GitHub did not complete the sign-in. Please try again.',
};

export function LoginPage() {
  const { search } = useLocation();
  const { refresh } = useSession();
  const dev = useDevMode();
  const [login, setLogin] = useState('');
  const [admin, setAdmin] = useState(false);
  const action = useAction();
  const returnTo = search.get('return_to') ?? '/dashboard';
  const error = search.get('error');

  const signInAs = (githubLogin: string, asAdmin: boolean): void => {
    void action.run(async () => {
      await api('POST', '/v1/dev/login', { github_login: githubLogin, admin: asAdmin });
      await refresh();
      const target = asAdmin ? '/admin' : returnTo;
      navigate(target.startsWith('/') && !target.startsWith('//') ? target : '/dashboard');
    });
  };

  const onCustom = (event: SubmitEvent): void => {
    event.preventDefault();
    signInAs(login, admin);
  };

  return (
    <Page
      title="Sign in"
      lead="Companies that build AI agents, and registry reviewers, sign in here."
    >
      {error === null ? null : (
        <Alert kind="error">{ERRORS[error] ?? 'Sign-in failed. Please try again.'}</Alert>
      )}
      {dev ? (
        <section className="card" aria-labelledby="demo-title">
          <h2 id="demo-title">Local demo — no account needed</h2>
          <p>Pick who you want to be. You can switch at any time with “Sign out”.</p>
          <div className="toolbar">
            <Button
              busy={action.busy}
              onClick={() => {
                signInAs('demo-builder', false);
              }}
            >
              Try it as a company that builds an AI agent
            </Button>
            <Button
              className="button--secondary"
              busy={action.busy}
              onClick={() => {
                signInAs('demo-reviewer', true);
              }}
            >
              Try it as the registry reviewer (admin)
            </Button>
          </div>
          <ActionFeedback error={action.error} message={action.message} />
          <details>
            <summary>Use a different demo name</summary>
            <form className="form" onSubmit={onCustom}>
              <TextField
                label="Demo username"
                info={
                  'Any short name using letters, numbers and dashes, for example jane-doe. It only exists in this local demo.'
                }
                value={login}
                onChange={(e) => {
                  setLogin(e.target.value);
                }}
                required
                pattern="[A-Za-z0-9-]{1,39}"
                autoComplete="username"
              />
              <Checkbox
                label="Make this user a registry reviewer (admin)"
                checked={admin}
                onChange={(e) => {
                  setAdmin(e.target.checked);
                }}
                info={
                  'Reviewers (admins) approve company-verification requests and can suspend or revoke agents. On the real site only registry staff have this role.'
                }
              />
              <Button type="submit" busy={action.busy}>
                Sign in with this name
              </Button>
            </form>
          </details>
        </section>
      ) : null}
      <p>
        <a
          className={dev ? 'button button--secondary' : 'button'}
          href={`/v1/auth/github/start?return_to=${encodeURIComponent(returnTo)}`}
        >
          Continue with GitHub
        </a>
      </p>
      {dev ? (
        <p className="hint">
          GitHub sign-in is used on the real website. It is not set up in this local demo — use the
          buttons above.
        </p>
      ) : null}
    </Page>
  );
}
