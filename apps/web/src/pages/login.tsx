import { useState, type SubmitEvent } from 'react';

import { api } from '../api.ts';
import { navigate, useLocation } from '../router.tsx';
import { useSession } from '../session.tsx';
import { ActionFeedback, Alert, Button, Page, TextField, useAction, useAsync } from '../ui.tsx';

const ERRORS: Record<string, string> = {
  state_mismatch: 'The sign-in link was not started from this browser. Please try again.',
  state_expired: 'The sign-in attempt took too long. Please try again.',
  github_failed: 'GitHub did not complete the sign-in. Please try again.',
};

export function LoginPage() {
  const { search } = useLocation();
  const { refresh } = useSession();
  const info = useAsync(() => api<{ environment: string }>('GET', '/v1/registry-info'), []);
  const [login, setLogin] = useState('');
  const [admin, setAdmin] = useState(false);
  const action = useAction();
  const returnTo = search.get('return_to') ?? '/dashboard';
  const error = search.get('error');
  const isDev = info.data?.environment === 'development';

  const onDevLogin = (event: SubmitEvent): void => {
    event.preventDefault();
    void action.run(async () => {
      await api('POST', '/v1/dev/login', { github_login: login, admin });
      await refresh();
      navigate(returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/dashboard');
    });
  };

  return (
    <Page title="Sign in" lead="Agent builders and registry staff sign in with GitHub.">
      {error === null ? null : (
        <Alert kind="error">{ERRORS[error] ?? 'Sign-in failed. Please try again.'}</Alert>
      )}
      <p>
        <a
          className="button"
          href={`/v1/auth/github/start?return_to=${encodeURIComponent(returnTo)}`}
        >
          Continue with GitHub
        </a>
      </p>
      {isDev ? (
        <form className="form card" onSubmit={onDevLogin} aria-labelledby="dev-login-title">
          <h2 id="dev-login-title">Development sign-in</h2>
          <p className="hint">
            Only available when the API runs with ENVIRONMENT=development. Creates a local user
            without GitHub.
          </p>
          <TextField
            label="GitHub username"
            value={login}
            onChange={(e) => {
              setLogin(e.target.value);
            }}
            required
            pattern="[A-Za-z0-9-]{1,39}"
            autoComplete="username"
          />
          <div className="checkbox">
            <input
              id="dev-admin"
              type="checkbox"
              checked={admin}
              onChange={(e) => {
                setAdmin(e.target.checked);
              }}
            />
            <label htmlFor="dev-admin">Make this user a registry admin</label>
          </div>
          <Button type="submit" busy={action.busy}>
            Dev sign-in
          </Button>
          <ActionFeedback error={action.error} message={action.message} />
        </form>
      ) : null}
    </Page>
  );
}
