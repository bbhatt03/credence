import type { ReactNode } from 'react';

import { Link } from '../router.tsx';
import { Page } from '../ui.tsx';
import { CodeBlock, DocLayout, DocSection, type DocSectionLink } from './doc-layout.tsx';
import { Arrow, Diagram, Flow, Node, TrustChainDiagram } from './guide-diagrams.tsx';

const SECTIONS: readonly DocSectionLink[] = [
  { id: 'architecture', title: 'Architecture', group: 'Orientation' },
  { id: 'glossary', title: 'Glossary' },
  { id: 'cimd', title: 'Client ID Metadata Documents', group: 'Identity' },
  { id: 'domains', title: 'Domain verification' },
  { id: 'levels', title: 'Levels and statuses' },
  { id: 'primer', title: 'Cryptography primer', group: 'Cryptography' },
  { id: 'feed', title: 'The trust feed' },
  { id: 'keys', title: 'Key hierarchy' },
  { id: 'log', title: 'Transparency log' },
  { id: 'verifier', title: 'The verifier', group: 'Integrating' },
  { id: 'middleware', title: 'Middleware and policies' },
  { id: 'api', title: 'Registry API' },
  { id: 'security', title: 'Security and privacy', group: 'Trust and safety' },
];

const FEED_EXAMPLE = `{
  "version": 1,
  "serial": 42,
  "issued_at": "2026-01-01T00:00:00Z",
  "expires_at": "2026-01-02T00:00:00Z",
  "log_checkpoint": { "seq": 1234, "root_hash": "9f2c…" },
  "agents": [
    {
      "agent_id": "agt_01J…",
      "cimd_url": "https://ai.acme.com/oauth/client.json",
      "issuer_url": null,
      "org": { "display_name": "Acme Inc", "domain": "acme.com", "country": "US" },
      "level": "L1",
      "status": "active",
      "updated_at": "2026-01-01T00:00:00Z"
    }
  ]
}`;

const VERIFIER_EXAMPLE = `import { createVerifier } from '@agent-registry/verifier';

const verifier = createVerifier({
  feedUrl: 'https://<registry>/feed/v1/agents.jws',
  // Pin the registry's root public key (copy it from the registry's documentation).
  // Nothing else — not DNS, not the CDN, not our servers — can make you trust a feed.
  rootPublicJwk: { kty: 'OKP', crv: 'Ed25519', x: '<root public key>' },
});

// In your authorization endpoint or MCP request handler:
const result = await verifier.check({ clientIdUrl: clientId });

if (result.verified && result.level === 'L1') {
  // A verified company: show "Verified: Acme Inc", allow sensitive tools, raise limits…
}
if (result.reason === 'revoked' || result.reason === 'suspended') {
  // The registry withdrew this client: deny or degrade.
}`;

const HONO_EXAMPLE = `import { agentVerification } from '@agent-registry/middleware/hono';
import { requireLevel } from '@agent-registry/middleware';

app.use(
  '/mcp/*',
  agentVerification({
    verifier,
    clientId: (c) => c.get('oauthClientId'), // from your validated access token
    policy: requireLevel('L1'),
  }),
);`;

const EXPRESS_EXAMPLE = `import { agentVerification } from '@agent-registry/middleware/express';
import { denyRevokedOrSuspended } from '@agent-registry/middleware';

app.use(
  agentVerification({
    verifier,
    clientId: (req) => req.auth?.clientId,
    policy: denyRevokedOrSuspended,
  }),
);`;

function Table({
  head,
  rows,
}: {
  readonly head: readonly string[];
  readonly rows: readonly (readonly (string | ReactNode)[])[];
}) {
  return (
    <div className="doc-table" tabIndex={0} role="region" aria-label={head.join(', ')}>
      <table className="table">
        <thead>
          <tr>
            {head.map((cell) => (
              <th key={cell} scope="col">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={`${String(rowIndex)}-${head[0] ?? ''}`}>
              {row.map((cell, cellIndex) => (
                <td key={`${String(rowIndex)}-${String(cellIndex)}`}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Callout({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <aside className="callout">
      <p className="callout__title">{title}</p>
      <div>{children}</div>
    </aside>
  );
}

export function DocsPage() {
  return (
    <Page
      eyebrow="Technical documentation"
      title="How every part works."
      lead="The mechanics behind Agent Registry, explained from first principles: what is checked, how it is signed, how a server verifies it, and why each design choice was made."
    >
      <DocLayout sections={SECTIONS} label="Documentation">
        <p className="docs__back">
          New here? Start with the plain-language <Link to="/about">five-minute guide</Link>.
        </p>

        <DocSection id="architecture" kicker="Orientation" title="Architecture">
          <p>
            Agent Registry has three moving parts, and a deliberate gap: the registry is never on
            the path between an agent and the server it calls.
          </p>
          <Diagram caption="Writes flow left to right once; reads (the feed) are served from a CDN and verified in the server's own memory.">
            <Flow>
              <Node icon="builder" title="Registry API">
                Sign-in, domain and document checks, human review, revocation
              </Node>
              <Arrow label="signs" />
              <Node icon="list" title="Trust feed" tone="accent">
                One signed JSON document listing every agent
              </Node>
              <Arrow label="downloaded by" />
              <Node icon="check" title="Verifier">
                Open-source library inside each MCP server
              </Node>
            </Flow>
          </Diagram>
          <Table
            head={['Component', 'Responsibility', 'Trust notes']}
            rows={[
              [
                'Registry API',
                'REST API under /v1, sign-in, domain and CIMD verification, admin review, revocation, feed signing, transparency log, scheduled re-checks',
                'Holds the online feed-signing key. The only component that writes registry state.',
              ],
              [
                'Web app',
                'Builder dashboard, admin console, public directory and log viewer',
                'Static files; no secrets. Talks only to the API on the same origin.',
              ],
              [
                'Trust feed',
                'agents.jws, jwks.json and signed log checkpoints, served from a CDN',
                'Public. Integrity comes from signatures, not from the hosting.',
              ],
              [
                'Verifier',
                'Fetch, verify, cache and look up — inside the relying party',
                'Pins the root public key. Never throws; fails open.',
              ],
              [
                'Offline root key',
                'Certifies online feed keys and signs key revocations',
                'Never stored on any server.',
              ],
            ]}
          />
        </DocSection>

        <DocSection id="glossary" title="Glossary">
          <dl className="glossary">
            <dt>MCP</dt>
            <dd>
              Model Context Protocol — the standard AI agents (MCP clients) use to call tools and
              data exposed by MCP servers. Its authorization layer is OAuth 2.1.
            </dd>
            <dt>client_id</dt>
            <dd>
              The OAuth identifier an agent presents. Under MCP it is an HTTPS URL that serves the
              agent’s metadata document.
            </dd>
            <dt>CIMD</dt>
            <dd>
              Client ID Metadata Document — the JSON file at the <code>client_id</code> URL
              (draft-ietf-oauth-client-id-metadata-document).
            </dd>
            <dt>Relying party</dt>
            <dd>
              Anyone who consumes the feed to make a decision: MCP servers, authorization servers,
              gateways.
            </dd>
            <dt>JWS / JWK</dt>
            <dd>
              JSON Web Signature (RFC 7515) and JSON Web Key (RFC 7517): standard containers for
              signed data and public keys.
            </dd>
            <dt>JCS</dt>
            <dd>
              JSON Canonicalization Scheme (RFC 8785): one exact byte encoding for any JSON value,
              so hashes and signatures are reproducible.
            </dd>
            <dt>Fail open</dt>
            <dd>
              When the verifier cannot get a trustworthy answer it returns “not verified” with a
              reason instead of throwing or blocking.
            </dd>
          </dl>
        </DocSection>

        <DocSection id="cimd" kicker="Identity" title="Client ID Metadata Documents">
          <p>
            Under the MCP authorization specification (2026-07-28), an agent’s{' '}
            <code>client_id</code> is a URL. Fetching that URL returns a small JSON document that
            describes the agent. The minimal valid document:
          </p>
          <CodeBlock label="https://ai.acme.com/oauth/client.json">{`{
  "client_id": "https://ai.acme.com/oauth/client.json",
  "client_name": "Acme Assistant",
  "redirect_uris": ["https://ai.acme.com/oauth/callback"]
}`}</CodeBlock>
          <p>
            A CIMD proves only one thing: whoever serves it controls that host. The registry adds
            what CIMD cannot — who the organization is, whether it has been reviewed, and whether it
            is still in good standing.
          </p>
          <h3>URL rules</h3>
          <ul className="guide__list">
            <li>
              <code>https</code>, with a non-empty path other than <code>/</code>.
            </li>
            <li>
              No userinfo, no fragment, no <code>.</code> or <code>..</code> path segments.
            </li>
            <li>Default port only (stricter than CIMD, to shrink the network attack surface).</li>
            <li>
              A DNS hostname (no IP literals) that equals, or is a subdomain of, a domain the
              organization has verified.
            </li>
          </ul>
          <h3>Fetch rules — why they are strict</h3>
          <p>
            The registry fetches a URL chosen by a stranger, which is a classic server-side request
            forgery (SSRF) risk. So it resolves the host over DNS-over-HTTPS and rejects the fetch
            if <em>any</em> address is private, loopback, link-local or otherwise special-use;
            follows <strong>no redirects</strong>; allows 5 seconds and 5 KiB; requires status 200
            and <code>application/json</code>; and never sends cookies or credentials.
          </p>
          <h3>Document rules</h3>
          <ul className="guide__list">
            <li>
              <code>client_id</code> must <strong>exactly</strong> equal the URL it was fetched
              from.
            </li>
            <li>
              <code>client_name</code> is a non-empty string; <code>redirect_uris</code> is a
              non-empty list of <code>https</code> or loopback <code>http</code> URLs.
            </li>
            <li>No client secrets and no private key material, ever.</li>
          </ul>
          <p>
            The registry stores <code>SHA-256(JCS(document))</code> and re-fetches daily. A changed
            hash is recorded; a failing document starts a 72-hour grace period, after which the
            agent is suspended automatically — and un-suspended automatically once it passes again.
          </p>
        </DocSection>

        <DocSection id="domains" title="Domain verification">
          <p>
            Anyone can type “Acme” into a form. Only Acme can change <code>acme.com</code>’s DNS or
            publish files on it. Domain verification turns that into proof:
          </p>
          <ol className="guide__list">
            <li>
              The registry generates a random 32-byte token, shows it once, and stores only its
              SHA-256 hash. It expires after 7 days.
            </li>
            <li>The builder publishes it using one of two methods:</li>
          </ol>
          <Table
            head={['Method', 'Where', 'Value']}
            rows={[
              [
                'DNS TXT record',
                <code key="dns">_agent-registry-challenge.&lt;domain&gt;</code>,
                <code key="dnsv">agent-registry-verification=&lt;token&gt;</code>,
              ],
              [
                'Well-known file',
                <code key="wk">
                  https://&lt;domain&gt;/.well-known/agent-registry-challenge.txt
                </code>,
                'The same string as the body',
              ],
            ]}
          />
          <p>
            The file method is fetched under the same SSRF rules as CIMD documents. Verified domains
            are re-checked daily; after 7 days of failures the domain becomes unverified and agents
            that depend on it are suspended until it passes again.
          </p>
        </DocSection>

        <DocSection id="levels" title="Levels and statuses">
          <Table
            head={['Level', 'Requirements']}
            rows={[
              [
                'L0 · Domain',
                'The organization proved control of the domain hosting the CIMD, and the CIMD validated.',
              ],
              [
                'L1 · Company',
                'L0 + legal company verified by a registry reviewer + abuse contact on file.',
              ],
              [
                'L2 · Hardened',
                'Reserved for key-management attestation. In the schema; not issued yet.',
              ],
            ]}
          />
          <Table
            head={['Status', 'What verifiers see']}
            rows={[
              ['active', 'verified: true — the assertion holds.'],
              [
                'suspended',
                'verified: false, reason: "suspended" — temporarily not vouched for (investigation or failed re-check).',
              ],
              [
                'revoked',
                'verified: false, reason: "revoked" — permanent. Kept in the feed for a full expiry window so caches learn about it.',
              ],
            ]}
          />
          <p>
            An agent’s <strong>level</strong> is its organization’s level. Its effective{' '}
            <strong>status</strong> is the worse of the agent’s and the organization’s (
            <code>revoked</code> &gt; <code>suspended</code> &gt; <code>active</code>). Revoking an
            organization revokes every agent it owns.
          </p>
        </DocSection>

        <DocSection id="primer" kicker="Cryptography" title="Cryptography primer">
          <p>
            Four ideas are enough to understand every guarantee on this page. None of them are
            invented here — each is a published standard.
          </p>
          <div className="concepts">
            <div className="concept">
              <h3>1. Hash</h3>
              <p>
                SHA-256 turns any data into a 32-byte fingerprint. Change one bit and the
                fingerprint changes completely; you cannot work backwards or find two inputs with
                the same fingerprint.
              </p>
            </div>
            <div className="concept">
              <h3>2. Canonical JSON</h3>
              <p>
                <code>{`{"a":1,"b":2}`}</code> and <code>{`{ "b": 2, "a": 1 }`}</code> mean the same
                thing but hash differently. JCS (RFC 8785) defines one exact encoding, so everyone
                computes the same hash for the same data.
              </p>
            </div>
            <div className="concept">
              <h3>3. Digital signature</h3>
              <p>
                Ed25519 uses a private key to sign bytes and a public key to check the signature.
                Anyone with the public key can verify; only the private key holder can sign.
              </p>
            </div>
            <div className="concept">
              <h3>4. JWS</h3>
              <p>
                A compact JWS is <code>header.payload.signature</code>, each part base64url-encoded.
                The header names the algorithm (<code>EdDSA</code>), the key id (<code>kid</code>)
                and the document type (<code>typ</code>).
              </p>
            </div>
          </div>
        </DocSection>

        <DocSection id="feed" title="The trust feed">
          <p>
            The feed is one compact JWS whose payload is the JCS encoding of the whole registry.
            Header: <code>{`{"alg":"EdDSA","kid":"<feed kid>","typ":"agent-feed+jws"}`}</code> — no
            other algorithm is accepted.
          </p>
          <CodeBlock label="Feed payload">{FEED_EXAMPLE}</CodeBlock>
          <ul className="guide__list">
            <li>
              <strong>serial</strong> strictly increases across every feed ever issued. Verifiers
              reject a lower serial, which defeats replaying an old feed that still listed a revoked
              agent.
            </li>
            <li>
              <strong>expires_at</strong> is 24 hours after issuance. The feed is regenerated on
              every relevant change and by a scheduled safety net.
            </li>
            <li>
              <strong>log_checkpoint</strong> commits the feed to the transparency-log head at the
              moment of signing.
            </li>
            <li>Revoked entries stay listed for 30 days so every cache learns about them.</li>
          </ul>
          <Table
            head={['Path', 'Content', 'Caching']}
            rows={[
              [<code key="a">/feed/v1/agents.jws</code>, 'The signed feed', 'max-age=60, ETag'],
              [
                <code key="b">/feed/v1/agents.json</code>,
                'Same payload, unsigned — for humans',
                'max-age=60',
              ],
              [
                <code key="c">/feed/v1/status.json</code>,
                'serial, issued_at, expires_at — a polling hint only',
                'max-age=30',
              ],
              [
                <code key="d">/.well-known/jwks.json</code>,
                'Feed public keys and their root certifications',
                'max-age=300',
              ],
            ]}
          />
        </DocSection>

        <DocSection id="keys" title="Key hierarchy">
          <p>
            A signature is only as trustworthy as the key behind it, so keys are arranged in two
            tiers:
          </p>
          <TrustChainDiagram />
          <ul className="guide__list">
            <li>
              The <strong>root key</strong> lives offline and is used only to certify feed keys and
              to sign key revocations. Relying parties pin its public half.
            </li>
            <li>
              A <strong>certification</strong> is a JWS (<code>typ: feed-key-cert+jws</code>) signed
              by the root over <code>purpose</code>, the feed key’s <code>kid</code> (its RFC 7638
              thumbprint), the public key, and a validity window — 90 days by default, never more
              than 400.
            </li>
            <li>The JWKS carries an active and a next key so rotation never breaks verifiers.</li>
            <li>
              If a feed key leaks, the root signs a revocation list (
              <code>typ: feed-key-revocation+jws</code>). Verifiers remember revoked key ids for
              their lifetime, even if a later JWKS omits the list.
            </li>
          </ul>
          <Callout title="Why two tiers?">
            The feed key must be online to sign every few minutes, so it is the key most at risk.
            Because it expires and can be revoked by an offline root, a compromise is bounded — and
            an attacker who breaches our servers still cannot mint a key that verifiers accept.
          </Callout>
        </DocSection>

        <DocSection id="log" title="Transparency log">
          <p>
            Every trust-relevant event — registrations, level and status changes, revocations, key
            rotations — is appended to a hash chain:
          </p>
          <CodeBlock>{`entry_hash = SHA-256( prev_hash ‖ JCS(entry) )     // genesis prev_hash = 32 zero bytes`}</CodeBlock>
          <Diagram caption="Each entry's hash covers the previous hash, so editing or deleting any entry changes every hash after it.">
            <Flow>
              <Node title="Entry 1" tone="muted">
                h₁ = SHA-256(0…0 ‖ e₁)
              </Node>
              <Arrow />
              <Node title="Entry 2" tone="muted">
                h₂ = SHA-256(h₁ ‖ e₂)
              </Node>
              <Arrow />
              <Node title="Entry 3" tone="muted">
                h₃ = SHA-256(h₂ ‖ e₃)
              </Node>
              <Arrow label="signed daily" />
              <Node title="Checkpoint" tone="accent">
                {'{ seq, root_hash, issued_at }'}
              </Node>
            </Flow>
          </Diagram>
          <p>
            A daily <strong>checkpoint</strong> (<code>typ: log-checkpoint+jws</code>) signs the
            current head. Anyone who saved yesterday’s checkpoint can prove today’s log extends it
            rather than rewriting it. The <Link to="/log">transparency log page</Link> recomputes
            the whole chain in your browser. The API reserves room for a Merkle tree later without
            changing the checkpoint format.
          </p>
        </DocSection>

        <DocSection id="verifier" kicker="Integrating" title="The verifier">
          <CodeBlock label="Install">npm install @agent-registry/verifier</CodeBlock>
          <CodeBlock label="Quickstart">{VERIFIER_EXAMPLE}</CodeBlock>
          <h3>What happens when a feed is fetched</h3>
          <p>
            Every step must pass, otherwise the result is <code>feed_invalid</code> and the previous
            good feed is kept:
          </p>
          <ol className="guide__list">
            <li>
              Size cap; parse the JWS; header must be <code>alg: EdDSA</code>,{' '}
              <code>typ: agent-feed+jws</code>, with a <code>kid</code>.
            </li>
            <li>
              Load the JWKS; the <code>kid</code> must not be revoked; its certification must verify
              under the pinned root, with matching purpose and thumbprint, a lifetime of at most 400
              days, and a window that covers both the feed’s issue time and now.
            </li>
            <li>The feed signature verifies under the certified key.</li>
            <li>The payload matches the schema (version 1).</li>
            <li>
              Now is before <code>expires_at</code> plus a one-hour grace period.
            </li>
            <li>The serial is not lower than the highest seen (rollback protection).</li>
          </ol>
          <h3>Results</h3>
          <Table
            head={['reason', 'verified', 'Meaning']}
            rows={[
              ['ok', 'true', 'Listed and active. level, org and agentId are set.'],
              ['suspended', 'false', 'Temporarily not vouched for.'],
              ['revoked', 'false', 'Permanently withdrawn.'],
              ['not_found', 'false', 'Not in the registry, or not a valid https client_id.'],
              [
                'feed_unavailable',
                'false',
                'No feed could be loaded, or the last good one is too old.',
              ],
              [
                'feed_invalid',
                'false',
                'The feed failed verification, or the verifier is misconfigured.',
              ],
            ]}
          />
          <h3>Caching and failure</h3>
          <p>
            Lookups are answered from memory. After 60 seconds an answer triggers a background
            conditional GET. If refreshes keep failing, the last good feed is used for up to 24
            hours, then answers become <code>feed_unavailable</code>. <code>check()</code> never
            throws — your policy decides what “not verified” means.
          </p>
        </DocSection>

        <DocSection id="middleware" title="Middleware and policies">
          <CodeBlock label="Hono">{HONO_EXAMPLE}</CodeBlock>
          <CodeBlock label="Express">{EXPRESS_EXAMPLE}</CodeBlock>
          <Table
            head={['Policy', 'Allows']}
            rows={[
              [
                <code key="a">allowAll</code>,
                'Everything — observe mode; the result is still attached (default).',
              ],
              [
                <code key="b">denyRevokedOrSuspended</code>,
                'Everything except clients the registry withdrew.',
              ],
              [<code key="c">requireVerified</code>, 'Listed, active clients (L0 and up).'],
              [<code key="d">requireLevel('L1')</code>, 'Verified companies only.'],
              ['Your own function', '(result, request) => boolean | Promise<boolean>'],
            ]}
          />
          <Callout title="Where the client id comes from matters">
            Use the <code>client_id</code> your authorization server bound to the access token — not
            a raw request header an agent could set to anything.
          </Callout>
        </DocSection>

        <DocSection id="api" title="Registry API">
          <p>
            The full machine-readable contract is served at{' '}
            <a href="/v1/openapi.json">/v1/openapi.json</a> (OpenAPI 3.1).
          </p>
          <Table
            head={['Topic', 'Rule']}
            rows={[
              ['Versioning', 'Everything under /v1. Breaking changes → /v2.'],
              ['Bodies', 'application/json only (415 otherwise), 64 KiB maximum (413).'],
              ['Errors', 'RFC 9457 application/problem+json. Never contains stack traces.'],
              ['Pagination', '?cursor=…&limit=1..100; responses carry next_cursor.'],
              [
                'Idempotency',
                'Idempotency-Key on POSTs with external effects; replays return the stored response.',
              ],
              [
                'Sessions',
                'GitHub OAuth (state + PKCE) → HttpOnly, Secure, SameSite=Lax cookie; 7-day lifetime, 24-hour idle timeout.',
              ],
              [
                'CSRF',
                'Cookie-authenticated writes need a matching Origin and an X-CSRF-Token header.',
              ],
              ['Admins', 'An admin role and, when deployed, a valid Cloudflare Access token.'],
            ]}
          />
          <Table
            head={['Area', 'Endpoints']}
            rows={[
              [
                'Public',
                'GET /v1/health · GET /v1/directory · GET /v1/directory/agents/{id} · POST /v1/abuse-reports · GET /v1/log/entries',
              ],
              [
                'Auth',
                'GET /v1/auth/github/start · GET /v1/auth/github/callback · POST /v1/auth/logout · GET /v1/me',
              ],
              ['Organizations', 'POST /v1/orgs · GET|PATCH /v1/orgs/{orgId} · members'],
              ['Domains', 'POST|GET /v1/orgs/{orgId}/domain-verifications · POST …/{id}/check'],
              [
                'Agents',
                'POST|GET /v1/orgs/{orgId}/agents · GET|PATCH /v1/agents/{id} · POST …/recheck',
              ],
              ['Company (L1)', 'POST|GET /v1/orgs/{orgId}/company-verifications'],
              ['Revocation', 'POST /v1/revocations'],
              [
                'Admin',
                'Review queue, decisions, status changes, organizations, abuse reports, audit events',
              ],
            ]}
          />
        </DocSection>

        <DocSection id="security" kicker="Trust and safety" title="Security and privacy">
          <div className="concepts">
            <div className="concept">
              <h3>What we store</h3>
              <p>
                Organization details builders submit, agent metadata, verification results, the
                audit trail, and GitHub account basics. Never MCP traffic, prompts, tool calls or
                end-user data.
              </p>
            </div>
            <div className="concept">
              <h3>How we store it</h3>
              <p>
                Session ids, challenge tokens and IP addresses are stored only as salted hashes.
                Logs are structured and redact tokens and email addresses.
              </p>
            </div>
            <div className="concept">
              <h3>Abuse handling</h3>
              <p>
                Reports are rate-limited and reviewed by a person; outcomes are suspension or
                revocation, recorded in the audit log and the public transparency log.
              </p>
            </div>
            <div className="concept">
              <h3>Web security</h3>
              <p>
                Strict Content-Security-Policy (no inline scripts or styles, no third parties),
                HSTS, CSRF tokens, per-user and per-IP rate limits, and admin paths behind
                Cloudflare Access.
              </p>
            </div>
          </div>
          <p>
            Found a vulnerability? Please report it privately as described in the project’s{' '}
            <code>SECURITY.md</code>.
          </p>
        </DocSection>
      </DocLayout>
    </Page>
  );
}
