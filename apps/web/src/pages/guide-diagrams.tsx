/**
 * Diagrams for the "How it works" guide. Built from HTML + CSS (not images) so they follow the
 * colour theme, stay sharp, reflow vertically on phones and are read naturally by screen readers.
 */
import type { ReactNode } from 'react';

import { LevelBadge } from '../ui.tsx';

type IconName = 'builder' | 'registry' | 'server' | 'agent' | 'key' | 'list' | 'check';

const ICON_PATHS: Record<IconName, ReactNode> = {
  builder: (
    <>
      <path d="M4 21V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v16" />
      <path d="M14 10h5a1 1 0 0 1 1 1v10" />
      <path d="M2 21h20M8 8h2M8 12h2M8 16h2M17 14h0M17 17h0" />
    </>
  ),
  registry: (
    <>
      <path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3Z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
  server: (
    <>
      <rect x="3" y="4" width="18" height="7" rx="1.5" />
      <rect x="3" y="13" width="18" height="7" rx="1.5" />
      <path d="M7 7.5h0M7 16.5h0" />
    </>
  ),
  agent: (
    <>
      <rect x="4" y="8" width="16" height="12" rx="3" />
      <path d="M12 4v4M9 13h0M15 13h0M9 17h6" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="15" r="4" />
      <path d="m11 12 9-9M17 6l3 3M14 9l2 2" />
    </>
  ),
  list: (
    <>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </>
  ),
  check: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12 3 3 5-6" />
    </>
  ),
};

function Icon({ name }: { readonly name: IconName }) {
  return (
    <svg
      className="dg-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICON_PATHS[name]}
    </svg>
  );
}

type Tone = 'default' | 'accent' | 'success' | 'warning' | 'danger' | 'muted';

export function Node({
  icon,
  step,
  title,
  tone = 'default',
  children,
}: {
  readonly icon?: IconName;
  readonly step?: number;
  readonly title: ReactNode;
  readonly tone?: Tone;
  readonly children?: ReactNode;
}) {
  return (
    <div className={`dg-node dg-node--${tone}`}>
      {icon === undefined ? null : <Icon name={icon} />}
      {step === undefined ? null : (
        <span className="dg-step" aria-hidden="true">
          {step}
        </span>
      )}
      <div className="dg-node__title">{title}</div>
      {children === undefined ? null : <div className="dg-node__text">{children}</div>}
    </div>
  );
}

/** An arrow with a label. Horizontal on wide screens, vertical on phones. */
export function Arrow({
  label,
  both = false,
}: {
  readonly label?: string;
  readonly both?: boolean;
}) {
  return (
    <div
      className={[
        'dg-arrow',
        both ? 'dg-arrow--both' : '',
        label === undefined ? '' : 'dg-arrow--labeled',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {label === undefined ? null : <span className="dg-arrow__label">{label}</span>}
      <span className="dg-arrow__line" aria-hidden="true" />
    </div>
  );
}

export function Flow({ children }: { readonly children: ReactNode }) {
  return <div className="dg-flow">{children}</div>;
}

export function Diagram({
  caption,
  children,
}: {
  readonly caption: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <figure className="diagram">
      {children}
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

/** "Today" versus "with the registry": what a server sees when an agent connects. */
export function ProblemDiagram() {
  return (
    <Diagram caption="What an MCP server knows about a connecting agent, without and with the registry.">
      <div className="dg-compare">
        <div className="dg-panel">
          <div className="dg-panel__label">Today</div>
          <div className="dg-panel__row">
            <span className="muted">Agent says it is</span>
            <code>https://ai.acme.com/oauth/client.json</code>
          </div>
          <div className="dg-verdict dg-verdict--unknown">
            <span className="dg-verdict__mark" aria-hidden="true">
              ?
            </span>
            <div>
              <strong>Unknown</strong>
              <div className="small">
                Is Acme a real company? Who do I contact if it misbehaves? Is it still trusted?
              </div>
            </div>
          </div>
        </div>
        <div className="dg-panel dg-panel--good">
          <div className="dg-panel__label">With Agent Registry</div>
          <div className="dg-panel__row">
            <span className="muted">Agent says it is</span>
            <code>https://ai.acme.com/oauth/client.json</code>
          </div>
          <div className="dg-verdict dg-verdict--ok">
            <span className="dg-verdict__mark" aria-hidden="true">
              ✓
            </span>
            <div>
              <strong>Acme Inc</strong>
              <div className="small">Verified company (L1) · active · abuse contact on file</div>
            </div>
          </div>
        </div>
      </div>
    </Diagram>
  );
}

/** The three parties and what flows between them. */
export function BigPictureDiagram() {
  return (
    <Diagram caption="Builders prove who they are once. The registry publishes a signed list. Servers check agents against their own copy of that list — the registry never sees the traffic between agents and servers.">
      <Flow>
        <Node icon="builder" title="Agent builder">
          A company that makes an AI agent
        </Node>
        <Arrow label="proves who it is" />
        <Node icon="registry" title="Agent Registry" tone="accent">
          Checks the company, then adds the agent to the list
        </Node>
        <Arrow label="publishes a signed list" />
        <Node icon="server" title="MCP server">
          Any app or API that AI agents connect to
        </Node>
      </Flow>
      <div className="dg-direct">
        <Node icon="agent" title="The builder's AI agent" tone="muted" />
        <Arrow label="connects directly (the registry is not in the middle)" />
        <Node icon="server" title="MCP server" tone="muted" />
      </div>
    </Diagram>
  );
}

/** What happens in the few milliseconds when an agent connects. */
export function CheckDiagram() {
  return (
    <Diagram caption="The check happens inside the server, against a copy of the list it downloaded earlier. It takes microseconds and needs no network call.">
      <Flow>
        <Node step={1} title="Agent connects">
          It identifies itself with its ID address (<code>client_id</code>)
        </Node>
        <Arrow />
        <Node step={2} title="Server looks it up">
          In its own copy of the signed list — nothing is sent anywhere
        </Node>
        <Arrow />
        <Node step={3} title="Gets an answer" tone="success">
          “Acme Inc · verified company · active”
        </Node>
        <Arrow />
        <Node step={4} title="Server decides">
          Allow, limit, or block — its own rules
        </Node>
      </Flow>
    </Diagram>
  );
}

/** The verification levels as a staircase. */
export function LevelsDiagram() {
  return (
    <Diagram caption="Each level includes everything below it. Servers choose which level they require.">
      <div className="dg-stairs">
        <div className="dg-stair">
          <LevelBadge level="L0" />
          <div className="dg-node__title">Domain proven</div>
          <p className="small">
            The builder showed they control the website the agent lives on (for example{' '}
            <code>acme.com</code>).
          </p>
          <p className="dg-stair__need small">Takes a few minutes · automatic</p>
        </div>
        <div className="dg-stair dg-stair--2">
          <LevelBadge level="L1" />
          <div className="dg-node__title">Company verified</div>
          <p className="small">
            A person at the registry checked the legal company behind the domain, and there is an
            email address for reporting abuse.
          </p>
          <p className="dg-stair__need small">Reviewed by a person</p>
        </div>
        <div className="dg-stair dg-stair--3">
          <LevelBadge level="L2" />
          <div className="dg-node__title">Hardened</div>
          <p className="small">
            Reserved for stronger proof of how the agent protects its keys. Not available yet.
          </p>
          <p className="dg-stair__need small">Coming later</p>
        </div>
      </div>
    </Diagram>
  );
}

/** Active / suspended / revoked. */
export function StatusDiagram() {
  return (
    <Diagram caption="Suspension is temporary and can be undone. Revocation is permanent — a revoked agent can never be trusted again under the same ID.">
      <Flow>
        <Node title="Active" tone="success">
          Listed and trusted
        </Node>
        <Arrow label="problem found ⇄ fixed" both />
        <Node title="Suspended" tone="warning">
          Temporarily not trusted
        </Node>
        <Arrow label="permanent" />
        <Node title="Revoked" tone="danger">
          Never trusted again
        </Node>
      </Flow>
    </Diagram>
  );
}

/** The builder's journey on this site. */
export function BuilderStepsDiagram() {
  return (
    <Diagram caption="Steps 1–3 take about ten minutes and give you the L0 badge. Step 4 is optional and gives you L1.">
      <Flow>
        <Node step={1} title="Create an organization">
          Your company name and website
        </Node>
        <Arrow />
        <Node step={2} title="Prove your domain">
          Add one small text record to your website’s settings
        </Node>
        <Arrow />
        <Node step={3} title="Register your agent">
          Give us your agent’s ID address
        </Node>
        <Arrow />
        <Node step={4} title="Verify your company" tone="accent">
          Optional: legal name and abuse contact, reviewed by a person
        </Node>
      </Flow>
    </Diagram>
  );
}

/** Why a fake list cannot be slipped to a server. */
export function TrustChainDiagram() {
  return (
    <Diagram caption="Each link signs the next. A server only needs to know the root key; anything not signed through that chain is rejected.">
      <Flow>
        <Node icon="key" title="Root key">
          Kept offline, never on a server
        </Node>
        <Arrow label="approves" />
        <Node icon="key" title="Signing key">
          On the registry’s server, replaced regularly
        </Node>
        <Arrow label="signs" />
        <Node icon="list" title="The list" tone="accent">
          Every verified agent, refreshed every few minutes
        </Node>
        <Arrow label="checked by" />
        <Node icon="check" title="Verifier">
          On the MCP server, holding a copy of the root key
        </Node>
      </Flow>
    </Diagram>
  );
}
