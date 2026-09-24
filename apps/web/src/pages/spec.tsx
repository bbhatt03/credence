import type { ReactNode } from 'react';

import { Link } from '../router.tsx';
import { Page } from '../ui.tsx';
import {
  BigPictureDiagram,
  BuilderStepsDiagram,
  CheckDiagram,
  LevelsDiagram,
  ProblemDiagram,
  StatusDiagram,
  TrustChainDiagram,
} from './guide-diagrams.tsx';

const SECTIONS: [id: string, title: string][] = [
  ['problem', 'The problem'],
  ['words', 'Words you will see'],
  ['big-picture', 'The big picture'],
  ['a-check', 'When an agent connects'],
  ['levels', 'Levels and statuses'],
  ['builders', 'If you build AI agents'],
  ['servers', 'If you run an MCP server'],
  ['tour', 'Tour of this website'],
  ['trust', 'Why you can trust it'],
  ['faq', 'Questions'],
  ['technical', 'Technical details'],
];

function Section({
  id,
  children,
}: {
  readonly id: (typeof SECTIONS)[number][0];
  readonly children: ReactNode;
}) {
  const title = SECTIONS.find(([candidate]) => candidate === id)?.[1] ?? id;
  return (
    <section className="guide__section" id={id} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{title}</h2>
      {children}
    </section>
  );
}

function Term({ word, children }: { readonly word: string; readonly children: ReactNode }) {
  return (
    <>
      <dt>{word}</dt>
      <dd>{children}</dd>
    </>
  );
}

interface TourItem {
  readonly name: string;
  readonly to?: string;
  readonly what: ReactNode;
  readonly why: ReactNode;
}

const TOUR: { readonly group: string; readonly who: string; readonly items: TourItem[] }[] = [
  {
    group: 'Public pages',
    who: 'Anyone can see these, no sign-in needed.',
    items: [
      {
        name: 'Home',
        to: '/',
        what: 'A one-screen summary of what the registry does, with the two most common next steps.',
        why: 'So a first-time visitor knows within seconds whether this is for them.',
      },
      {
        name: 'Directory',
        to: '/directory',
        what: 'A searchable list of every registered agent, the company behind it, its level and its status.',
        why: 'Anyone — a server owner, a journalist, a curious user — can look up who is behind an agent without installing anything.',
      },
      {
        name: 'Agent page (in the directory)',
        what: 'The public record for one agent: its company, ID address, level, status and when it last changed.',
        why: 'A single link you can share or check when you see an unfamiliar agent. It also has a shortcut to report that agent.',
      },
      {
        name: 'Transparency log',
        to: '/log',
        what: 'A permanent, append-only record of every important change: registrations, level changes, suspensions, revocations, key changes. The “Verify in this browser” button checks that nothing was edited or removed.',
        why: 'So nobody has to take the registry’s word for it. If the registry quietly changed its history, the check would fail — in public.',
      },
      {
        name: 'Report abuse',
        to: '/report',
        what: 'A short form to tell the registry an agent is misbehaving (spam, scraping, fraud, impersonation…). Your contact details are optional.',
        why: 'Verification is only useful if bad behaviour has consequences. Reports are reviewed and can lead to suspension or revocation.',
      },
      {
        name: 'How it works',
        to: '/about',
        what: 'This page.',
        why: 'So anyone can understand the system without reading code.',
      },
      {
        name: 'API',
        what: 'A machine-readable description of every endpoint (OpenAPI), linked in the footer.',
        why: 'So developers can build their own tools on top of the registry.',
      },
    ],
  },
  {
    group: 'For agent builders',
    who: 'After you sign in.',
    items: [
      {
        name: 'Sign in',
        to: '/login',
        what: 'Sign-in with a GitHub account (on this local demo, one-click demo buttons instead).',
        why: 'The registry needs to know which person made each change, without storing passwords. GitHub is where most developers already have an account.',
      },
      {
        name: 'Dashboard',
        to: '/dashboard',
        what: 'Your organizations, and a form to create a new one.',
        why: 'An organization is the “company” box that holds your domains, agents and team members.',
      },
      {
        name: 'Organization → Overview',
        what: 'A getting-started checklist that ticks itself off and tells you the next step.',
        why: 'So you never have to guess what to do next.',
      },
      {
        name: 'Organization → Domains',
        what: 'Prove you control your website’s domain by adding a small text record (DNS) or uploading a small file. The page shows exactly what to paste.',
        why: 'Anyone can claim to be Acme. Only Acme can change acme.com’s settings. This is what the L0 badge means.',
      },
      {
        name: 'Organization → Agents',
        what: 'Register an agent by giving its ID address — the web address of its small description file.',
        why: 'This is what puts the agent on the signed list that servers check.',
      },
      {
        name: 'Organization → Company verification',
        what: 'Submit your legal company name, country, an abuse contact email and optional evidence for a person to review.',
        why: 'Owning a domain does not prove you are a real, accountable company. This is what the L1 badge means.',
      },
      {
        name: 'Organization → Members',
        what: 'Add or remove teammates by their GitHub username, as owner or member.',
        why: 'So a company does not depend on one person’s account.',
      },
      {
        name: 'Agent page (yours)',
        what: 'Rename the agent, re-check its description file now, or revoke it.',
        why: 'Re-check picks up changes right away. Revoke is the emergency button if the agent’s keys or domain are ever compromised — servers stop trusting it within minutes.',
      },
    ],
  },
  {
    group: 'For registry reviewers',
    who: 'Only registry staff (admins) can open these.',
    items: [
      {
        name: 'Review queue',
        what: 'Pending company-verification requests, with Approve (L1) and Reject.',
        why: 'L1 is a human judgement; this is where it happens.',
      },
      {
        name: 'Organizations',
        what: 'Every organization, with its agents, domains and members; suspend, reactivate or revoke.',
        why: 'To act quickly when something is wrong.',
      },
      {
        name: 'Abuse reports',
        what: 'Reports sent through the public form, to triage and close.',
        why: 'So reports lead to action, not an inbox nobody reads.',
      },
      {
        name: 'Audit log',
        what: 'Who did what and when, for every admin action.',
        why: 'Reviewers are accountable too. Nothing an admin does is invisible.',
      },
    ],
  },
];

const VERIFIER_EXAMPLE = `import { createVerifier } from '@agent-registry/verifier';

const verifier = createVerifier({
  feedUrl: 'https://<registry>/feed/v1/agents.jws',
  rootPublicJwk: { kty: 'OKP', crv: 'Ed25519', x: '<root key from our docs>' },
});

// When an agent connects:
const result = await verifier.check({ clientIdUrl: clientId });

if (result.verified) {
  console.log(\`\${result.org?.displayName} (\${result.level})\`); // "Acme Inc (L1)"
}`;

const CIMD_EXAMPLE = `{
  "client_id": "https://ai.acme.com/oauth/client.json",
  "client_name": "Acme Assistant",
  "redirect_uris": ["https://ai.acme.com/oauth/callback"]
}`;

export function SpecPage() {
  return (
    <Page
      eyebrow="Guide"
      title="How it works"
      lead="Everything about Agent Registry in plain words — what it is, who it is for, and what every part of this site does. About a five-minute read."
    >
      <div className="guide">
        <nav className="guide__toc" aria-label="On this page">
          <div className="guide__toc-title">On this page</div>
          <ol>
            {SECTIONS.map(([id, title]) => (
              <li key={id}>
                <a href={`#${id}`}>{title}</a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="guide__body">
          <div className="card card--highlight guide__summary">
            <h3>In one sentence</h3>
            <p>
              Agent Registry is <strong>caller ID for AI agents</strong>: when an AI agent connects
              to an app, the app can see which real, checked company is behind it — and decide what
              to allow.
            </p>
          </div>

          <Section id="problem">
            <p>
              AI agents (assistants like ChatGPT, Claude or a company’s own bot) increasingly
              connect to other apps on their own — to read a calendar, file a ticket or look
              something up. The standard way they do this is called <strong>MCP</strong> (Model
              Context Protocol).
            </p>
            <p>
              When an agent connects, it introduces itself with a web address, like{' '}
              <code>https://ai.acme.com/oauth/client.json</code>. That proves only that whoever runs
              it controls <code>acme.com</code>. It does not say whether Acme is a real company, who
              to contact if the agent misbehaves, or whether it is still trustworthy today. So app
              owners either trust every agent, block every agent, or keep a hand-written list —
              which is slow and goes stale.
            </p>
            <ProblemDiagram />
          </Section>

          <Section id="words">
            <p>You only need these seven words to follow the rest of the page.</p>
            <dl className="glossary">
              <Term word="AI agent (MCP client)">
                A program powered by AI that acts on someone’s behalf and connects to other apps.
              </Term>
              <Term word="MCP server">
                The app or API an agent connects to — for example a calendar, a CRM or a database
                tool. Its owner decides what agents may do.
              </Term>
              <Term word="Agent builder">The company or developer that makes an agent.</Term>
              <Term word="ID address (client_id)">
                The agent’s name tag: a web address pointing to a small file that describes the
                agent. The agent sends it every time it connects.
              </Term>
              <Term word="Domain">
                The main part of a website address, like <code>acme.com</code>. Whoever controls it
                can change its settings — that is what we check.
              </Term>
              <Term word="The list (trust feed)">
                The registry’s list of every verified agent, digitally signed so it cannot be faked
                or altered.
              </Term>
              <Term word="Verifier">
                A small free program an MCP server installs. It downloads the list and answers “who
                is this agent?” instantly.
              </Term>
            </dl>
          </Section>

          <Section id="big-picture">
            <p>There are three parties, and each does one simple job:</p>
            <ol className="guide__list">
              <li>
                <strong>Agent builders</strong> sign up here and prove who they are — first their
                website, optionally their legal company.
              </li>
              <li>
                <strong>The registry</strong> (this site) checks them and publishes a signed list of
                every verified agent.
              </li>
              <li>
                <strong>MCP servers</strong> keep a copy of that list and check each agent that
                connects.
              </li>
            </ol>
            <BigPictureDiagram />
            <p>
              The important part: <strong>the registry is not in the middle</strong>. Agents talk to
              servers directly, just like today. The registry never sees those conversations, the
              prompts, or any user data.
            </p>
          </Section>

          <Section id="a-check">
            <p>
              Here is what happens in the moment an agent connects to a server that uses Agent
              Registry:
            </p>
            <CheckDiagram />
            <p>
              The server’s copy of the list refreshes in the background every minute or so. If the
              registry is ever unreachable, the server keeps working: the check simply answers “not
              verified” and the server’s own rules decide what that means. Agent Registry can never
              take someone else’s service down.
            </p>
          </Section>

          <Section id="levels">
            <h3>Levels: how much has been checked</h3>
            <LevelsDiagram />
            <p>
              A level says who is behind an agent. It does <strong>not</strong> promise the agent is
              good or safe — the same way caller ID tells you who is calling, not whether you want
              to talk to them. That decision stays with each server.
            </p>
            <h3>Statuses: is it trusted right now?</h3>
            <StatusDiagram />
            <p>
              An agent can be suspended by the registry (for example after abuse reports) or
              automatically, if its description file stops working for 3 days or its domain proof
              disappears for 7 days. Automatic suspensions lift themselves once things work again.
              Builders can revoke their own agent at any time.
            </p>
          </Section>

          <Section id="builders">
            <p>
              Getting your agent verified is free and takes about ten minutes. You need: a GitHub
              account to sign in, access to your domain’s settings (whoever manages your website can
              do this part), and your agent’s description file.
            </p>
            <BuilderStepsDiagram />
            <h3>Your agent’s description file</h3>
            <p>
              If your agent follows the MCP standard, you already have one — it is the file at your
              agent’s ID address. If not, it is a tiny JSON file you put on your website. At
              minimum:
            </p>
            <pre className="code-block">
              <code>{CIMD_EXAMPLE}</code>
            </pre>
            <p>
              The <code>client_id</code> must be exactly the address the file lives at, and that
              address must be on the domain you proved in step 2.
            </p>
            <p>
              <Link to="/dashboard" className="button">
                Start registering your agent
              </Link>
            </p>
          </Section>

          <Section id="servers">
            <p>
              If you run an MCP server or API, you can see who is behind every agent with a few
              lines of code. The verifier is free and open source. It runs inside your server, so it
              adds no delay and sends nothing to us.
            </p>
            <pre className="code-block">
              <code>{VERIFIER_EXAMPLE}</code>
            </pre>
            <p>Then pick a rule, from most relaxed to strictest:</p>
            <table className="table rules">
              <thead>
                <tr>
                  <th scope="col">Rule</th>
                  <th scope="col">Lets in</th>
                  <th scope="col">Good for</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <code>allowAll</code>
                  </td>
                  <td>Everyone — just shows who they are</td>
                  <td>Trying it out; showing “Verified: Acme Inc” on your consent screen</td>
                </tr>
                <tr>
                  <td>
                    <code>denyRevokedOrSuspended</code>
                  </td>
                  <td>Everyone except agents the registry has withdrawn</td>
                  <td>A safe default for most servers</td>
                </tr>
                <tr>
                  <td>
                    <code>requireVerified</code>
                  </td>
                  <td>Only listed, active agents (L0 and up)</td>
                  <td>Servers that want to know every caller</td>
                </tr>
                <tr>
                  <td>
                    <code>requireLevel(&apos;L1&apos;)</code>
                  </td>
                  <td>Only agents from verified companies</td>
                  <td>Sensitive data, payments, admin tools</td>
                </tr>
              </tbody>
            </table>
            <p>
              Ready-made plug-ins exist for the Hono and Express frameworks. Full instructions are
              in the verifier’s README.
            </p>
          </Section>

          <Section id="tour">
            <p>Every page on this site, what it is, and why it exists.</p>
            {TOUR.map((group) => (
              <div key={group.group} className="tour">
                <h3>{group.group}</h3>
                <p className="muted small">{group.who}</p>
                <div className="tour__grid">
                  {group.items.map((item) => (
                    <div key={item.name} className="tour__item">
                      <div className="tour__name">
                        {item.to === undefined ? item.name : <Link to={item.to}>{item.name}</Link>}
                      </div>
                      <p>
                        <span className="tour__label">What it is</span>
                        {item.what}
                      </p>
                      <p>
                        <span className="tour__label">Why it is there</span>
                        {item.why}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </Section>

          <Section id="trust">
            <p>
              A list of “trusted” agents is only useful if nobody can fake it — not an attacker, and
              not even the registry itself without being caught. Three things make sure of that:
            </p>
            <ol className="guide__list">
              <li>
                <strong>The list is digitally signed.</strong> Like a wax seal: servers check the
                seal before using the list, so a tampered or fake list is thrown away.
              </li>
              <li>
                <strong>The master key is kept offline.</strong> It only approves the day-to-day
                signing key. Even if the registry’s servers were hacked, the attacker could not
                create a new signing key that servers accept.
              </li>
              <li>
                <strong>Everything is recorded publicly.</strong> The{' '}
                <Link to="/log">transparency log</Link> is chained so that editing or deleting any
                past entry breaks every entry after it. Anyone can check it.
              </li>
            </ol>
            <TrustChainDiagram />
            <p>
              <strong>Privacy:</strong> the registry stores only what builders tell it about their
              company and agents, verification results, and the audit trail. It never sees the
              traffic between agents and servers, prompts, tool calls or end-user data.
            </p>
          </Section>

          <Section id="faq">
            <div className="faq">
              <details>
                <summary>Does it cost anything?</summary>
                <p>
                  No. Registering agents is free, and the verifier for servers is free and open
                  source.
                </p>
              </details>
              <details>
                <summary>Does “verified” mean an agent is safe?</summary>
                <p>
                  No. It means we know which company is behind it and how to reach them. Whether to
                  trust that company is each server owner’s decision. If an agent misbehaves,{' '}
                  <Link to="/report">report it</Link>.
                </p>
              </details>
              <details>
                <summary>Will it slow my server down?</summary>
                <p>
                  No. The check runs in memory inside your server and takes microseconds. The list
                  downloads in the background.
                </p>
              </details>
              <details>
                <summary>What happens if the registry goes down?</summary>
                <p>
                  Your server keeps working. The verifier keeps using its last good copy of the list
                  for up to 24 hours, then answers “not verified”. It never blocks traffic on its
                  own — your rule decides.
                </p>
              </details>
              <details>
                <summary>Can the registry see what my agent does?</summary>
                <p>
                  No. Agents connect to servers directly. The registry is never in that path and
                  never receives requests, prompts or user data.
                </p>
              </details>
              <details>
                <summary>Why do I sign in with GitHub?</summary>
                <p>
                  So we do not have to store passwords, and so every change is tied to a real,
                  long-lived account. We only read your basic profile (username and email address) —
                  never your repositories or code.
                </p>
              </details>
              <details>
                <summary>My agent does not use MCP. Can I still use this?</summary>
                <p>
                  Yes, if it identifies itself with an ID address (an OAuth Client ID Metadata
                  Document). That standard is not specific to MCP.
                </p>
              </details>
              <details>
                <summary>What if my domain or keys are compromised?</summary>
                <p>
                  Open your agent’s page and press <strong>Revoke</strong>. Servers stop trusting it
                  within minutes. Revocation is permanent, so register a new agent address once you
                  are secure again.
                </p>
              </details>
            </div>
          </Section>

          <Section id="technical">
            <details className="technical">
              <summary>Show the technical specification (for developers)</summary>
              <h3>Agents identify with a Client ID Metadata Document</h3>
              <p>
                Under the MCP 2026-07-28 authorization spec, a client’s <code>client_id</code> is an
                HTTPS URL serving JSON metadata (CIMD). The registry fetches it safely (no
                redirects, 5 KiB, JSON only, public IPs only) and requires <code>client_id</code> to
                equal the URL exactly, on a domain the builder proved to control (DNS TXT at{' '}
                <code>_agent-registry-challenge.&lt;domain&gt;</code> or a file at{' '}
                <code>/.well-known/agent-registry-challenge.txt</code>).
              </p>
              <h3>The registry signs a trust feed</h3>
              <p>
                <code>/feed/v1/agents.jws</code> is a compact JWS (EdDSA / Ed25519,{' '}
                <code>typ: agent-feed+jws</code>) over the RFC 8785 canonical JSON list of agents
                with their organization, level and status. It carries a strictly increasing{' '}
                <code>serial</code> and expires after 24 hours. Revoked entries stay listed for 30
                days so caches learn about them.
              </p>
              <h3>Keys chain to an offline root</h3>
              <p>
                Feed signing keys are published in <code>/.well-known/jwks.json</code>, each with a
                certification signed by an offline root key. Relying parties pin the root key; the
                root can also publish a signed list of revoked feed keys.
              </p>
              <h3>Relying parties verify locally</h3>
              <p>
                <code>@agent-registry/verifier</code> downloads the feed, verifies the chain and
                answers lookups in memory. It fails open: if the feed is unreachable the answer is{' '}
                <em>unverified</em>, not an error.
              </p>
              <h3>Everything is auditable</h3>
              <p>
                Every change is appended to a SHA-256 hash chain (
                <code>entry_hash = SHA-256(prev_hash ‖ JCS(entry))</code>) with daily signed
                checkpoints.
              </p>
              <h3>Machine-readable</h3>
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
            </details>
          </Section>
        </div>
      </div>
    </Page>
  );
}
