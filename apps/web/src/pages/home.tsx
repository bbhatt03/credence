import { Link } from '../router.tsx';
import { Page } from '../ui.tsx';

export function HomePage() {
  return (
    <Page
      title="Know who is behind an AI agent"
      lead="A neutral, signed registry of the companies behind MCP clients — so servers can set access policy by verified identity instead of hand-kept allowlists."
    >
      <div className="cards">
        <article className="card">
          <h2>For agent builders</h2>
          <p>
            Prove your domain, register your agent's Client ID Metadata Document, and get your
            company verified.
          </p>
          <Link className="button" to="/dashboard">
            Register an agent
          </Link>
        </article>
        <article className="card">
          <h2>For MCP servers and APIs</h2>
          <p>
            Check any <code>client_id</code> locally against a signed feed with the open-source
            verifier. Your traffic never leaves your infrastructure, and the check fails open.
          </p>
          <Link className="button button--secondary" to="/spec">
            How verification works
          </Link>
        </article>
        <article className="card">
          <h2>For everyone</h2>
          <p>
            Browse the directory and audit every change in the append-only, hash-chained
            transparency log.
          </p>
          <Link className="button button--secondary" to="/directory">
            Browse the directory
          </Link>
        </article>
      </div>
      <h2>Verification levels</h2>
      <dl className="levels">
        <dt>L0 · Domain</dt>
        <dd>The builder proved control of the domain that hosts the agent's metadata document.</dd>
        <dt>L1 · Company</dt>
        <dd>
          L0, plus the legal company was reviewed by the registry and an abuse contact is on file.
        </dd>
        <dt>L2 · Hardened</dt>
        <dd>Reserved for key-management attestation (not issued yet).</dd>
      </dl>
    </Page>
  );
}
