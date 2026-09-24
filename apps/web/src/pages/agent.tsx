import { useState, type SubmitEvent } from 'react';

import { api, idempotencyKey, type Agent } from '../api.ts';
import { Link } from '../router.tsx';
import {
  ActionFeedback,
  Alert,
  Button,
  ErrorAlert,
  LevelBadge,
  Loading,
  Page,
  Select,
  StatusBadge,
  TextField,
  formatTime,
  useAction,
  useAsync,
} from '../ui.tsx';

export function AgentPage({ agentId }: { readonly agentId: string }) {
  const agent = useAsync(() => api<Agent>('GET', `/v1/agents/${agentId}`), [agentId]);
  const recheck = useAction();
  const edit = useAction();
  const revoke = useAction();
  const [name, setName] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState('builder_request');
  const data = agent.data;

  const onRecheck = (): void => {
    void recheck.run(async () => {
      await api('POST', `/v1/agents/${agentId}/recheck`, undefined, {
        idempotencyKey: idempotencyKey(),
      });
      agent.reload();
      return 'Metadata document re-checked.';
    });
  };

  const onRename = (event: SubmitEvent): void => {
    event.preventDefault();
    void edit.run(async () => {
      await api('PATCH', `/v1/agents/${agentId}`, { name });
      agent.reload();
      setName(null);
      return 'Saved.';
    });
  };

  const onRevoke = (): void => {
    void revoke.run(async () => {
      await api('POST', '/v1/revocations', {
        subject_type: 'agent',
        subject_id: agentId,
        reason_code: reason,
      });
      agent.reload();
      setConfirming(false);
      return 'Agent revoked. The next feed marks it as revoked.';
    });
  };

  return (
    <Page
      title={data?.name ?? 'Agent'}
      eyebrow={
        data === null ? undefined : (
          <Link to={`/orgs/${data.org_id}?tab=agents`}>← Organization</Link>
        )
      }
    >
      <ErrorAlert error={agent.error} />
      {data === null ? (
        agent.loading ? (
          <Loading />
        ) : null
      ) : (
        <>
          <p className="badges">
            <LevelBadge level={data.level} /> <StatusBadge status={data.effective_status} />
          </p>
          {/* Outside the revoke section, which disappears once the agent is revoked. */}
          <ActionFeedback error={revoke.error} message={revoke.message} />
          {data.cimd_failing_since === null ? null : (
            <Alert kind="warning">
              The metadata document has been failing checks since{' '}
              {formatTime(data.cimd_failing_since)}. After 3 days the agent is suspended
              automatically.
            </Alert>
          )}
          <dl className="details card">
            <dt>Client ID (CIMD URL)</dt>
            <dd className="mono">{data.cimd_url}</dd>
            <dt>Document hash (SHA-256 of canonical JSON)</dt>
            <dd className="mono small">{data.cimd_document_sha256}</dd>
            <dt>Last checked</dt>
            <dd>{formatTime(data.cimd_checked_at)}</dd>
            <dt>Document last changed</dt>
            <dd>{formatTime(data.cimd_changed_at)}</dd>
            <dt>Registered</dt>
            <dd>{formatTime(data.created_at)}</dd>
            {data.revoked_at === null ? null : (
              <>
                <dt>Revoked</dt>
                <dd>{formatTime(data.revoked_at)}</dd>
              </>
            )}
          </dl>
          {data.status === 'revoked' ? null : (
            <>
              <div className="toolbar">
                <Button onClick={onRecheck} busy={recheck.busy}>
                  Re-check metadata now
                </Button>
              </div>
              <ActionFeedback error={recheck.error} message={recheck.message} />
              <form className="form card" onSubmit={onRename} aria-labelledby="rename-title">
                <h2 id="rename-title">Rename</h2>
                <TextField
                  label="Name"
                  info={
                    'What your AI agent is called, the way your users know it. Shown in the directory.'
                  }
                  value={name ?? data.name}
                  onChange={(e) => {
                    setName(e.target.value);
                  }}
                  required
                  maxLength={120}
                />
                <Button
                  type="submit"
                  busy={edit.busy}
                  disabled={name === null || name === data.name}
                >
                  Save
                </Button>
                <ActionFeedback error={edit.error} message={edit.message} />
              </form>
              <section className="card card--danger" aria-labelledby="revoke-title">
                <h2 id="revoke-title">Revoke this agent</h2>
                <p>
                  Revocation is permanent. Verifiers will deny this client_id. Use it if the agent's
                  keys or domain are compromised.
                </p>
                {confirming ? (
                  <div className="form">
                    <Select
                      label="Reason"
                      info={
                        'Why you are revoking it. Choose “Key compromise” if its credentials may have leaked, or “No longer in use” if you retired it. Only the reason code is recorded in the public log.'
                      }
                      value={reason}
                      onChange={(e) => {
                        setReason(e.target.value);
                      }}
                    >
                      <option value="builder_request">No longer in use</option>
                      <option value="key_compromise">Key compromise</option>
                      <option value="domain_lost">Domain lost</option>
                      <option value="other">Other</option>
                    </Select>
                    <div className="toolbar">
                      <Button className="button--danger" onClick={onRevoke} busy={revoke.busy}>
                        Yes, revoke permanently
                      </Button>
                      <Button
                        className="button--secondary"
                        onClick={() => {
                          setConfirming(false);
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    className="button--danger"
                    onClick={() => {
                      setConfirming(true);
                    }}
                  >
                    Revoke…
                  </Button>
                )}
              </section>
            </>
          )}
        </>
      )}
    </Page>
  );
}
