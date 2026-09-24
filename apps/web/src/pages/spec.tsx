import { Link } from '../router.tsx';
import { Page } from '../ui.tsx';
import { CodeBlock, DocLayout, DocSection, type DocSectionLink } from './doc-layout.tsx';
import {
  BigPictureDiagram,
  BuilderStepsDiagram,
  CheckDiagram,
  LevelsDiagram,
  ProblemDiagram,
  StatusDiagram,
} from './guide-diagrams.tsx';

const SECTIONS: readonly DocSectionLink[] = [
  { id: 'problem', title: 'The problem' },
  { id: 'how', title: 'How it works' },
  { id: 'levels', title: 'Levels and statuses' },
  { id: 'start', title: 'Get started' },
  { id: 'tour', title: 'Tour of the site' },
  { id: 'faq', title: 'Questions' },
  { id: 'deeper', title: 'Go deeper' },
];

const TOUR: readonly {
  group: string;
  items: readonly [name: string, to: string | null, what: string][];
}[] = [
  {
    group: 'For everyone',
    items: [
      ['Directory', '/directory', 'Look up any registered agent and the company behind it.'],
      [
        'Transparency log',
        '/log',
        'The permanent public record of every change — verify it in one click.',
      ],
      [
        'Report abuse',
        '/report',
        'Tell us about an agent that misbehaves. Reports are reviewed by a person.',
      ],
    ],
  },
  {
    group: 'For agent builders',
    items: [
      ['Dashboard', '/dashboard', 'Your organizations. Create one for your company to start.'],
      [
        'Organization',
        null,
        'A checklist that walks you through it: prove your domain, register your agent, verify your company, add teammates.',
      ],
      ['Agent page', null, 'Rename, re-check or — in an emergency — revoke an agent.'],
    ],
  },
  {
    group: 'For registry reviewers',
    items: [
      [
        'Admin',
        '/admin',
        'Review company requests, triage abuse reports, suspend or revoke, and read the audit trail.',
      ],
    ],
  },
];

const FAQ: readonly [question: string, answer: string][] = [
  [
    'Does it cost anything?',
    'No. Registering agents is free and the verifier for servers is free and open source.',
  ],
  [
    'Does “verified” mean an agent is safe?',
    'No — it means we know which company is behind it and how to reach them. Like caller ID: it tells you who is calling, not whether to pick up. Each server decides.',
  ],
  [
    'Can you see what my agent does?',
    'No. Agents talk to servers directly. We are never in that path and never receive requests, prompts or user data.',
  ],
  [
    'What if the registry goes down?',
    'Servers keep working with their last good copy of the list for up to 24 hours, then treat agents as unverified. The registry can never take anyone’s service down.',
  ],
  [
    'Why sign in with GitHub?',
    'So we never store passwords and every change is tied to a real, long-lived account. We read only your basic profile, never your code.',
  ],
  [
    'What if my agent’s keys or domain are compromised?',
    'Open the agent’s page and press Revoke. Servers stop trusting it within minutes.',
  ],
];

export function SpecPage() {
  return (
    <Page
      eyebrow="How it works"
      title="Agent Registry in five minutes."
      lead="No background needed. What it is, why it exists, and exactly what to do next — whether you build AI agents or run the apps they connect to."
    >
      <DocLayout sections={SECTIONS}>
        <div className="guide__summary" data-reveal>
          <p className="guide__summary-label">In one sentence</p>
          <p>
            Agent Registry is <strong>caller ID for AI agents</strong>: when an AI agent connects to
            an app, the app can see which real, checked company is behind it — and decide what to
            allow.
          </p>
        </div>

        <DocSection id="problem" kicker="01" title="The problem">
          <p>
            AI agents — assistants that act on someone’s behalf — increasingly connect to other apps
            on their own through a standard called <strong>MCP</strong>. When one connects, it
            introduces itself with a web address. That proves only that someone controls a website.
            It says nothing about whether a real company stands behind it, or who to call when
            something goes wrong.
          </p>
          <ProblemDiagram />
        </DocSection>

        <DocSection id="how" kicker="02" title="How it works">
          <ol className="guide__list">
            <li>
              <strong>Builders prove who they are</strong> — first their website, then, optionally,
              their legal company.
            </li>
            <li>
              <strong>The registry publishes a signed list</strong> of every verified agent. The
              signature makes it impossible to fake.
            </li>
            <li>
              <strong>Apps check each agent</strong> against their own copy of the list — instantly,
              without contacting us.
            </li>
          </ol>
          <BigPictureDiagram />
          <CheckDiagram />
        </DocSection>

        <DocSection id="levels" kicker="03" title="Levels and statuses">
          <p>
            A <strong>level</strong> says how much has been checked. A <strong>status</strong> says
            whether the agent is trusted right now.
          </p>
          <LevelsDiagram />
          <StatusDiagram />
        </DocSection>

        <DocSection id="start" kicker="04" title="Get started">
          <div className="paths">
            <div className="path" data-reveal>
              <p className="path__who">I build AI agents</p>
              <h3>Get your first stamp in about ten minutes.</h3>
              <p>
                You need a GitHub account, access to your domain’s settings, and your agent’s ID
                address (the web address of its small description file).
              </p>
              <Link to="/dashboard" className="button">
                Register your agent <span className="button__arrow">→</span>
              </Link>
            </div>
            <div className="path" data-reveal data-reveal-delay="1">
              <p className="path__who">I run an MCP server or API</p>
              <h3>Know who is calling with a few lines of code.</h3>
              <CodeBlock>{`npm install @agent-registry/verifier

const result = await verifier.check({ clientIdUrl });
// → { verified: true, level: 'L1',
//     org: { displayName: 'Acme Inc', … } }`}</CodeBlock>
              <Link to="/docs#verifier" className="button button--secondary">
                Verifier guide <span className="button__arrow">→</span>
              </Link>
            </div>
          </div>
          <BuilderStepsDiagram />
        </DocSection>

        <DocSection id="tour" kicker="05" title="Tour of the site">
          <div className="tour">
            {TOUR.map((group) => (
              <div key={group.group} className="tour__group">
                <h3>{group.group}</h3>
                <ul>
                  {group.items.map(([name, to, what]) => (
                    <li key={name}>
                      <span className="tour__name">
                        {to === null ? name : <Link to={to}>{name}</Link>}
                      </span>
                      <span className="tour__what">{what}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </DocSection>

        <DocSection id="faq" kicker="06" title="Questions">
          <div className="faq">
            {FAQ.map(([question, answer]) => (
              <details key={question}>
                <summary>{question}</summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </DocSection>

        <section className="guide__section" id="deeper" aria-labelledby="deeper-title">
          <Link to="/docs" className="deeper" data-reveal>
            <span className="deeper__kicker">Technical documentation</span>
            <span id="deeper-title" className="deeper__title">
              Go deeper: how every part works, and why. <span className="button__arrow">→</span>
            </span>
            <span className="deeper__text">
              Identity documents, domain proofs, digital signatures, the key hierarchy, the
              transparency log, the verifier algorithm and the full API — explained from first
              principles.
            </span>
          </Link>
        </section>
      </DocLayout>
    </Page>
  );
}
