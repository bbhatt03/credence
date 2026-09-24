import {
  decodeProtocolHeader,
  parsePublicJwk,
  verifyChain,
  verifyCheckpoint,
  verifyFeedKeyCertification,
  type ChainRecord,
} from '@agent-registry/crypto';
import { parseFeedJwks } from '@agent-registry/spec';
import { useState } from 'react';

import { api } from '../api.ts';
import {
  ActionFeedback,
  Button,
  ErrorAlert,
  Loading,
  Page,
  formatTime,
  useAction,
  useAsync,
} from '../ui.tsx';

interface LogItem {
  seq: number;
  type: string;
  subject_id: string;
  data: Record<string, unknown>;
  created_at: string;
  prev_hash: string;
  entry_hash: string;
}

interface Checkpoint {
  seq: number;
  root_hash: string;
  signed_checkpoint: string;
  created_at: string;
}

async function fetchAllEntries(): Promise<LogItem[]> {
  const items: LogItem[] = [];
  let after = 0;
  for (let page = 0; page < 50; page += 1) {
    const body = await api<{ items: LogItem[]; next_after_seq: number | null }>(
      'GET',
      `/v1/log/entries?after_seq=${String(after)}&limit=500`,
    );
    items.push(...body.items);
    if (body.next_after_seq === null) break;
    after = body.next_after_seq;
  }
  return items;
}

/** Verify, in this browser, that the log chain ends at a checkpoint signed by a root-certified key. */
async function verifyInBrowser(entries: readonly LogItem[]): Promise<string> {
  const info = await api<{ root_public_jwk: unknown }>('GET', '/v1/registry-info');
  const rootPublicJwk = parsePublicJwk(info.root_public_jwk);
  const checkpointJws = (await (await fetch('/log/v1/checkpoints/latest.jws')).text()).trim();
  const jwks = parseFeedJwks(await (await fetch('/.well-known/jwks.json')).json());
  if (!jwks.ok) throw new Error('JWKS is invalid');
  const kid = decodeProtocolHeader(checkpointJws).kid;
  const certification = jwks.value.certifications[kid];
  if (certification === undefined) throw new Error('checkpoint key is not in the JWKS');
  const cert = await verifyFeedKeyCertification(certification, { rootPublicJwk });
  const checkpoint = await verifyCheckpoint(checkpointJws, cert.jwk);
  const records: ChainRecord[] = entries
    .filter((entry) => entry.seq <= checkpoint.seq)
    .map(({ prev_hash: prevHash, entry_hash: entryHash, ...entry }) => ({
      entry,
      prev_hash: prevHash,
      entry_hash: entryHash,
    }));
  await verifyChain(records, {
    expectedHead: { seq: checkpoint.seq, root_hash: checkpoint.root_hash },
  });
  return `Verified: ${String(records.length)} entries chain to checkpoint #${String(checkpoint.seq)}, signed by feed key ${kid.slice(0, 12)}… which the root key certifies.`;
}

export function LogPage() {
  const entries = useAsync(fetchAllEntries, []);
  const checkpoints = useAsync(
    () => api<{ items: Checkpoint[] }>('GET', '/v1/log/checkpoints?limit=10'),
    [],
  );
  const verify = useAction();
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? (entries.data ?? []) : (entries.data ?? []).slice(-50);

  return (
    <Page
      title="Transparency log"
      lead="Every trust-relevant change — registrations, level and status changes, revocations, key rotations — is appended to a public hash chain. Daily checkpoints are signed."
    >
      <div className="toolbar">
        <Button
          busy={verify.busy}
          onClick={() => void verify.run(() => verifyInBrowser(entries.data ?? []))}
          disabled={entries.data === null}
        >
          Verify in this browser
        </Button>
      </div>
      <ActionFeedback error={verify.error} message={verify.message} />
      <p className="hint">
        Uses the root key published by this server. For real assurance, compare it with the key in
        the registry's documentation, or use <code>keys log:fetch</code> +{' '}
        <code>keys log:verify</code>.
      </p>
      <h2>Signed checkpoints</h2>
      <ErrorAlert error={checkpoints.error} />
      {checkpoints.data === null ? (
        <Loading />
      ) : checkpoints.data.items.length === 0 ? (
        <p className="empty">No checkpoint yet (they are signed daily).</p>
      ) : (
        <ul className="plain-list">
          {checkpoints.data.items.map((checkpoint) => (
            <li key={checkpoint.seq}>
              #{checkpoint.seq} · <span className="mono">{checkpoint.root_hash.slice(0, 16)}…</span>{' '}
              · {formatTime(checkpoint.created_at)}
            </li>
          ))}
        </ul>
      )}
      <h2>Entries</h2>
      <ErrorAlert error={entries.error} />
      {entries.loading ? <Loading /> : null}
      {entries.data === null ? null : (
        <>
          <table className="table">
            <caption className="visually-hidden">Log entries</caption>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Type</th>
                <th scope="col">Subject</th>
                <th scope="col">Data</th>
                <th scope="col">Time</th>
                <th scope="col">Hash</th>
              </tr>
            </thead>
            <tbody>
              {[...visible].reverse().map((entry) => (
                <tr key={entry.seq}>
                  <td>{entry.seq}</td>
                  <td>{entry.type}</td>
                  <td className="mono">{entry.subject_id}</td>
                  <td className="mono small">{JSON.stringify(entry.data)}</td>
                  <td>{formatTime(entry.created_at)}</td>
                  <td className="mono small" title={entry.entry_hash}>
                    {entry.entry_hash.slice(0, 12)}…
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!showAll && entries.data.length > 50 ? (
            <Button
              className="button--secondary"
              onClick={() => {
                setShowAll(true);
              }}
            >
              Show all {entries.data.length} entries
            </Button>
          ) : null}
        </>
      )}
    </Page>
  );
}
