import { Page } from '../ui.tsx';

export function SpecPage() {
  return (
    <Page
      title="How verification works"
      lead="The public contract between the registry, agent builders and relying parties."
    >
      <h2>1. Agents identify with a Client ID Metadata Document</h2>
      <p>
        Under the MCP 2026-07-28 authorization spec, a client's <code>client_id</code> is an HTTPS
        URL serving JSON metadata (CIMD). The registry fetches it safely (no redirects, 5 KiB, JSON
        only, public IPs only) and requires <code>client_id</code> to equal the URL exactly, on a
        domain the builder proved to control (DNS TXT at{' '}
        <code>_agent-registry-challenge.&lt;domain&gt;</code> or a file at{' '}
        <code>/.well-known/agent-registry-challenge.txt</code>).
      </p>
      <h2>2. The registry signs a trust feed</h2>
      <p>
        <code>/feed/v1/agents.jws</code> is a compact JWS (EdDSA / Ed25519,{' '}
        <code>typ: agent-feed+jws</code>) over the RFC 8785 canonical JSON list of agents with their
        organization, level and status. It carries a strictly increasing <code>serial</code> and
        expires after 24 hours. Revoked entries stay listed for 30 days so caches learn about them.
      </p>
      <h2>3. Keys chain to an offline root</h2>
      <p>
        Feed signing keys are published in <code>/.well-known/jwks.json</code>, each with a
        certification signed by an offline root key. Relying parties pin the root key; the root can
        also publish a signed list of revoked feed keys.
      </p>
      <h2>4. Relying parties verify locally</h2>
      <p>
        The open-source <code>@agent-registry/verifier</code> downloads the feed, verifies the
        chain, and answers lookups in memory. It never sends MCP traffic anywhere and fails open: if
        the feed is unreachable the answer is <em>unverified</em>, not an error.
      </p>
      <h2>5. Everything is auditable</h2>
      <p>
        Every change is appended to a SHA-256 hash chain with daily signed checkpoints — see the{' '}
        <a href="/log">transparency log</a>.
      </p>
      <h2>Machine-readable</h2>
      <ul>
        <li>
          <a href="/v1/openapi.json">OpenAPI 3.1 description of the API</a>
        </li>
        <li>
          <a href="/feed/v1/agents.json">Current feed (unsigned mirror for humans)</a>
        </li>
        <li>
          <a href="/.well-known/jwks.json">Feed keys and certifications (JWKS)</a>
        </li>
      </ul>
    </Page>
  );
}
