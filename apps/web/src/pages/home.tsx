import { Link } from '../router.tsx';
import { useEffect } from 'react';

function VerificationPreview() {
  return (
    <div className="preview" aria-hidden="true">
      <div className="preview__bar">
        <span className="preview__dot" />
        <span className="preview__dot" />
        <span className="preview__dot" />
        <span className="preview__title">verifier.check(client_id)</span>
      </div>
      <div className="preview__body">
        <div className="preview__row">
          <span>client_id</span>
          <span className="mono">https://ai.acme.com/oauth/client.json</span>
        </div>
        <div className="preview__verdict">
          <span className="preview__check">✓</span>
          <span>
            <strong>Acme Inc</strong>
            Verified company · L1 · active
          </span>
        </div>
        <div className="preview__row">
          <span>Domain</span>
          <span>acme.com (proven)</span>
        </div>
        <div className="preview__row">
          <span>Checked</span>
          <span>locally, against a signed feed</span>
        </div>
      </div>
    </div>
  );
}

export function HomePage() {
  useEffect(() => {
    document.title = 'Agent Registry — verified companies behind AI agents';
  }, []);
  return (
    <section className="page page--home" aria-labelledby="page-title">
      <div className="hero">
        <div>
          <div className="eyebrow">Trust layer for AI agents</div>
          <h1 id="page-title">Know which company is behind every AI agent.</h1>
          <p className="lead">
            A neutral registry that verifies the organizations behind MCP clients. Servers check any
            agent locally against a signed feed — no allowlists to maintain, and no traffic ever
            leaves your infrastructure.
          </p>
          <div className="hero__actions">
            <Link className="button button--large" to="/dashboard">
              Register your agent
            </Link>
            <Link className="button button--large button--secondary" to="/directory">
              Browse the directory
            </Link>
          </div>
          <p className="hero__note">
            Free for agent builders. Open-source verifier for servers.{' '}
            <Link to="/about">New here? Read the 5-minute guide →</Link>
          </p>
        </div>
        <VerificationPreview />
      </div>

      <h2 className="section-title">How it works</h2>
      <div className="features">
        <div className="feature">
          <span className="step-number">01</span>
          <h3>Builders prove who they are</h3>
          <p>
            Companies prove they control their domain, register their agent, and can have their
            legal entity reviewed.
          </p>
        </div>
        <div className="feature">
          <span className="step-number">02</span>
          <h3>The registry signs a feed</h3>
          <p>
            Every verified agent is published in a cryptographically signed list, backed by an
            offline root key.
          </p>
        </div>
        <div className="feature">
          <span className="step-number">03</span>
          <h3>Servers decide locally</h3>
          <p>
            MCP servers and APIs check the calling agent in microseconds and set their own policy by
            verification level.
          </p>
        </div>
      </div>

      <h2 className="section-title">Verification levels</h2>
      <div className="levels-table">
        <div className="level-card">
          <span className="badge badge--l0">L0 · Domain</span>
          <p>The builder proved control of the domain that hosts the agent.</p>
        </div>
        <div className="level-card">
          <span className="badge badge--l1">L1 · Company</span>
          <p>
            Domain proven, and the legal company reviewed by the registry, with an abuse contact on
            file.
          </p>
        </div>
        <div className="level-card">
          <span className="badge badge--l2">L2 · Hardened</span>
          <p>Reserved for key-management attestation. Not issued yet.</p>
        </div>
      </div>
    </section>
  );
}
