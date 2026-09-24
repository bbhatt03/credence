import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

import { gsap, ScrollTrigger, SplitText } from '../motion.ts';
import { Link } from '../router.tsx';
import { AgentGlyph, JourneyMap, Passport, STATIONS, Stamp } from './home-visuals.tsx';

const JOURNEY: readonly { title: string; text: string; stamp?: 'domain' | 'company' | 'listed' }[] =
  [
    {
      title: 'Meet Atlas.',
      text: 'Acme Inc builds an AI agent called Atlas. Like any traveller, Atlas carries an ID — a web address that says who it claims to be. On its own, that proves very little.',
    },
    {
      title: 'Checkpoint one: proof of address.',
      text: 'Acme proves it really controls acme.com by adding one small record to its website settings. Atlas earns its first stamp.',
      stamp: 'domain',
    },
    {
      title: 'Checkpoint two: a background check.',
      text: 'A registry reviewer confirms Acme Inc is a real, accountable company with a working abuse contact. Second stamp.',
      stamp: 'company',
    },
    {
      title: 'Boarding: the signed registry.',
      text: 'Atlas joins a public list sealed with a cryptographic signature. It cannot be forged or quietly edited — every change is on the public record.',
      stamp: 'listed',
    },
    {
      title: 'Arrival: the gate knows Atlas.',
      text: 'When Atlas reaches an app, the app checks its own copy of the list in under a millisecond — no call home, no middleman. Acme Inc, verified. The gate opens.',
    },
  ];

const PILLARS = [
  {
    n: '01',
    title: 'Checked by people',
    text: 'Domain control is proven automatically; company identity is reviewed by a person before the L1 badge is issued.',
  },
  {
    n: '02',
    title: 'Sealed with cryptography',
    text: 'The list is signed with Ed25519 keys that chain to an offline root key. A forged or altered list is rejected on sight.',
  },
  {
    n: '03',
    title: 'Never in your traffic',
    text: 'Servers check agents locally against their own copy. We never see requests, prompts, tool calls or user data.',
  },
  {
    n: '04',
    title: 'Auditable by anyone',
    text: 'Every registration, level change and revocation lands in a hash-chained public log that anyone can verify.',
  },
];

const CODE_LINES = [
  ["import { createVerifier } from '@agent-registry/verifier';", 'kw'],
  ['', ''],
  ['const verifier = createVerifier({ feedUrl, rootPublicJwk });', ''],
  ['', ''],
  ['// When an agent connects:', 'comment'],
  ['const result = await verifier.check({ clientIdUrl });', ''],
  ['', ''],
  ['result.verified   // true', 'ok'],
  ["result.org        // { displayName: 'Acme Inc', … }", 'ok'],
  ["result.level      // 'L1'", 'ok'],
] as const;

function useHomeMotion(root: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const scope = root.current;
    if (scope === null) return undefined;
    const context = gsap.context(() => {
      const mm = gsap.matchMedia();

      // Hero entrance.
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        const title = scope.querySelector<HTMLElement>('.hero__title');
        const split =
          title === null ? null : SplitText.create(title, { type: 'words', mask: 'words' });
        const intro = gsap.timeline({ defaults: { ease: 'expo.out' } });
        if (split !== null) {
          intro.from(split.words, { yPercent: 115, duration: 1.2, stagger: 0.055 }, 0.1);
        }
        intro
          .from('.hero [data-hero-fade]', { autoAlpha: 0, y: 18, duration: 1, stagger: 0.08 }, 0.45)
          .from('.hero__visual .passport', { autoAlpha: 0, y: 60, rotate: -6, duration: 1.4 }, 0.3)
          .from(
            '.hero__visual .stamp',
            {
              autoAlpha: 0,
              scale: 1.9,
              duration: 0.5,
              stagger: 0.35,
              ease: 'back.out(2.2)',
            },
            1.1,
          )
          .from('.hero__ticket', { autoAlpha: 0, y: 16, duration: 0.8 }, 2.1);
        // Gentle idle float.
        gsap.to('.hero__visual .passport', {
          y: -10,
          duration: 3.2,
          ease: 'sine.inOut',
          yoyo: true,
          repeat: -1,
          delay: 1.6,
        });
        return () => split?.revert();
      });

      // Pointer tilt on the passport (fine pointers only).
      mm.add('(prefers-reduced-motion: no-preference) and (pointer: fine)', () => {
        const visual = scope.querySelector<HTMLElement>('.hero__visual');
        const card = scope.querySelector<HTMLElement>('.hero__visual .passport-tilt');
        if (visual === null || card === null) return undefined;
        const rotateX = gsap.quickTo(card, 'rotationX', { duration: 0.8, ease: 'power3.out' });
        const rotateY = gsap.quickTo(card, 'rotationY', { duration: 0.8, ease: 'power3.out' });
        const onMove = (event: PointerEvent): void => {
          const box = visual.getBoundingClientRect();
          rotateY(((event.clientX - box.left) / box.width - 0.5) * 12);
          rotateX(-((event.clientY - box.top) / box.height - 0.5) * 10);
        };
        const onLeave = (): void => {
          rotateX(0);
          rotateY(0);
        };
        visual.addEventListener('pointermove', onMove);
        visual.addEventListener('pointerleave', onLeave);
        return () => {
          visual.removeEventListener('pointermove', onMove);
          visual.removeEventListener('pointerleave', onLeave);
        };
      });

      // The journey: pinned, scrubbed by scroll.
      mm.add('(prefers-reduced-motion: no-preference) and (min-height: 560px)', () => {
        const section = scope.querySelector<HTMLElement>('.journey');
        if (section === null) return undefined;
        section.classList.add('journey--animated');
        const steps = gsap.utils.toArray<HTMLElement>('.journey__step', section);
        const trails = gsap.utils.toArray<SVGPathElement>('.journey-map__trail', section);
        const cores = gsap.utils.toArray<SVGElement>('.station__core', section);
        const halos = gsap.utils.toArray<SVGElement>('.station__halo', section);
        const labels = gsap.utils.toArray<SVGElement>('.station__label, .station__sub', section);
        const stamps = gsap.utils.toArray<HTMLElement>('.journey__slot .stamp', section);
        const dots = gsap.utils.toArray<HTMLElement>('.journey__dot', section);
        const orb = section.querySelector('.journey-map__orb');
        const start = STATIONS[0];
        if (orb === null || start === undefined) return undefined;

        for (const trail of trails) {
          const length = trail.getTotalLength();
          gsap.set(trail, { strokeDasharray: length, strokeDashoffset: length });
        }
        gsap.set(steps, { autoAlpha: 0, y: 28 });
        gsap.set(steps[0] ?? [], { autoAlpha: 1, y: 0 });
        gsap.set(cores.slice(1), { opacity: 0 });
        gsap.set(halos, { opacity: 0, scale: 0.6, transformOrigin: '50% 50%' });
        gsap.set(labels, { opacity: 0.45 });
        gsap.set(stamps, { autoAlpha: 0, scale: 1.9 });
        gsap.set('.journey__granted', { autoAlpha: 0, y: 14 });
        gsap.set(orb, { x: start.x, y: start.y });
        gsap.set(dots.slice(1), { scale: 0.6, opacity: 0.35 });

        const timeline = gsap.timeline({
          defaults: { ease: 'none' },
          scrollTrigger: {
            trigger: section,
            start: 'top top',
            end: () => `+=${String(window.innerHeight * 4.2)}`,
            pin: '.journey__pin',
            scrub: 0.9,
            anticipatePin: 1,
            invalidateOnRefresh: true,
          },
        });

        // Each leg: travel (0.6), arrive (stamp lands), hold until the next leg.
        for (let index = 0; index < trails.length; index += 1) {
          const at = index + 0.3;
          const trail = trails[index];
          if (trail === undefined) continue;
          timeline
            .to(orb, { motionPath: { path: trail }, duration: 0.6, ease: 'power1.inOut' }, at)
            .to(trail, { strokeDashoffset: 0, duration: 0.6, ease: 'power1.inOut' }, at)
            .to(steps[index] ?? [], { autoAlpha: 0, y: -24, duration: 0.22 }, at + 0.08)
            .to(steps[index + 1] ?? [], { autoAlpha: 1, y: 0, duration: 0.28 }, at + 0.26)
            .to(cores[index + 1] ?? [], { opacity: 1, duration: 0.1 }, at + 0.6)
            .fromTo(
              halos[index + 1] ?? [],
              { opacity: 0.9, scale: 0.7 },
              { opacity: 0, scale: 1.8, duration: 0.3, ease: 'power2.out' },
              at + 0.6,
            )
            .to(dots[index + 1] ?? [], { scale: 1, opacity: 1, duration: 0.15 }, at + 0.6);
          const stamp = stamps[index];
          if (stamp === undefined) {
            timeline.to('.journey__granted', { autoAlpha: 1, y: 0, duration: 0.25 }, at + 0.62);
          } else {
            timeline.to(
              stamp,
              { autoAlpha: 1, scale: 1, duration: 0.2, ease: 'back.out(2.4)' },
              at + 0.62,
            );
          }
        }
        timeline.to(labels, { opacity: 1, duration: 0.2 }, 0).to({}, { duration: 0.35 });
        return () => {
          section.classList.remove('journey--animated');
        };
      });

      // The header turns ink while an ink section sits under it.
      for (const section of gsap.utils.toArray<HTMLElement>('[data-header="ink"]', scope)) {
        ScrollTrigger.create({
          trigger: section,
          start: 'top 64px',
          end: 'bottom 64px',
          toggleClass: { targets: '.site-header', className: 'site-header--ink' },
        });
      }

      // Count-up numbers.
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        for (const element of gsap.utils.toArray<HTMLElement>('[data-count]', scope)) {
          const target = Number(element.dataset['count']);
          const counter = { value: 0 };
          gsap.to(counter, {
            value: target,
            duration: 1.6,
            ease: 'power2.out',
            scrollTrigger: { trigger: element, start: 'top 85%', once: true },
            onUpdate: () => {
              element.textContent = String(Math.round(counter.value));
            },
          });
        }
      });
    }, scope);
    return () => {
      context.revert();
    };
  }, [root]);
}

export function HomePage() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    document.title = 'Agent Registry — know who is behind every AI agent';
  }, []);
  useHomeMotion(root);

  return (
    <div className="home" ref={root}>
      <section className="hero" aria-labelledby="page-title">
        <div className="hero__backdrop" aria-hidden="true" />
        <div className="container hero__grid">
          <div className="hero__copy">
            <p className="kicker" data-hero-fade>
              The trust layer for AI agents
            </p>
            <h1 id="page-title" className="hero__title display">
              Know exactly <em>who</em> is behind every AI agent.
            </h1>
            <p className="hero__lead" data-hero-fade>
              Agent Registry is the neutral passport office for AI agents. We verify the company
              behind each agent, so the apps and MCP servers they visit can let the right ones in.
            </p>
            <div className="hero__actions" data-hero-fade>
              <Link to="/dashboard" className="button button--large">
                Register your agent <span className="button__arrow">→</span>
              </Link>
              <a href="#journey" className="button button--large button--secondary">
                Follow an agent’s journey
              </a>
            </div>
            <ul className="hero__proof" data-hero-fade>
              <li>Free for agent builders</li>
              <li>Open-source verifier</li>
              <li>Public, tamper-evident log</li>
            </ul>
          </div>
          <div className="hero__visual" aria-hidden="true">
            <div className="passport-tilt">
              <Passport />
              <div className="hero__ticket">
                <span className="hero__ticket-check">✓</span>
                <span>
                  <strong>Acme Inc</strong> · verified company · checked in 0.2 ms
                </span>
              </div>
            </div>
          </div>
        </div>
        <div className="container">
          <ul className="standards" aria-label="Built on open standards">
            <li>OAuth Client ID Metadata</li>
            <li>Model Context Protocol</li>
            <li>Ed25519 signatures</li>
            <li>JWS · RFC 7515</li>
            <li>Canonical JSON · RFC 8785</li>
          </ul>
        </div>
      </section>

      <section id="journey" className="journey" aria-labelledby="journey-title" data-header="ink">
        <div className="journey__pin">
          <div className="container journey__grid">
            <div className="journey__copy">
              <p className="kicker kicker--ink">An agent’s journey</p>
              <h2 id="journey-title" className="journey__title display">
                From <em>unknown</em> to <em>trusted</em>, one checkpoint at a time.
              </h2>
              <div className="journey__dots" aria-hidden="true">
                {JOURNEY.map((step) => (
                  <span key={step.title} className="journey__dot" />
                ))}
              </div>
              <ol className="journey__steps">
                {JOURNEY.map((step, index) => (
                  <li key={step.title} className="journey__step">
                    <span className="journey__num">
                      {String(index + 1).padStart(2, '0')} /{' '}
                      {String(JOURNEY.length).padStart(2, '0')}
                    </span>
                    <h3>{step.title}</h3>
                    <p>{step.text}</p>
                    {step.stamp === undefined ? null : (
                      <Stamp kind={step.stamp} className="journey__inline-stamp" />
                    )}
                  </li>
                ))}
              </ol>
            </div>
            <div className="journey__stage" aria-hidden="true">
              <div className="journey__map-wrap">
                <JourneyMap />
                <div className="journey__granted">
                  <span className="journey__granted-icon">✓</span>
                  <span>
                    Access granted · <strong>Acme Inc</strong> · L1
                  </span>
                </div>
              </div>
              <div className="journey__strip paper-scope">
                <div className="journey__who">
                  <span className="journey__who-glyph">
                    <AgentGlyph />
                  </span>
                  <span>
                    <strong>Atlas</strong>
                    <span>passport · Acme Inc</span>
                  </span>
                </div>
                <div className="journey__slots">
                  {(['domain', 'company', 'listed'] as const).map((kind) => (
                    <span key={kind} className="journey__slot">
                      <Stamp kind={kind} />
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="pillars" aria-labelledby="pillars-title">
        <div className="container">
          <div className="section-head" data-reveal>
            <p className="kicker">Why it holds up</p>
            <h2 id="pillars-title" className="display section-head__title">
              Built to be <em>relied on</em>.
            </h2>
            <p className="section-head__lead">
              Trust you can check yourself — not trust you have to take on faith.
            </p>
          </div>
          <div className="pillars__grid">
            {PILLARS.map((pillar, index) => (
              <article
                key={pillar.n}
                className="pillar"
                data-reveal
                data-reveal-delay={String(index)}
              >
                <span className="pillar__n">{pillar.n}</span>
                <h3>{pillar.title}</h3>
                <p>{pillar.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="servers" aria-labelledby="servers-title">
        <div className="container servers__grid">
          <div data-reveal>
            <p className="kicker">For MCP server &amp; API owners</p>
            <h2 id="servers-title" className="display section-head__title">
              Know every caller. <em>Three lines.</em>
            </h2>
            <p className="section-head__lead">
              Install the free, open-source verifier. It keeps a signed copy of the registry inside
              your server and answers “who is this agent?” in memory — then you decide: allow, limit
              or block.
            </p>
            <ul className="checklist">
              <li>No network call per request, no added latency</li>
              <li>Keeps working if the registry is unreachable</li>
              <li>Drop-in middleware for Hono and Express</li>
            </ul>
            <div className="toolbar">
              <Link to="/docs#verifier" className="button button--secondary">
                Read the verifier docs
              </Link>
            </div>
          </div>
          <figure className="code-window" data-reveal data-reveal-delay="1">
            <div className="code-window__bar">
              <span />
              <span />
              <span />
              <em>server.ts</em>
            </div>
            <pre tabIndex={0}>
              <code>
                {CODE_LINES.map(([line, kind], index) => (
                  <span
                    key={`${String(index)}-${line}`}
                    className={`code-line code-line--${kind === '' ? 'plain' : kind}`}
                  >
                    {line === '' ? ' ' : line}
                    {'\n'}
                  </span>
                ))}
              </code>
            </pre>
            <figcaption className="visually-hidden">
              Example: create a verifier, check the connecting agent, read the result.
            </figcaption>
          </figure>
        </div>
      </section>

      <section className="numbers" aria-label="At a glance">
        <div className="container numbers__grid">
          <div className="number" data-reveal>
            <strong>
              <span>0</span>
            </strong>
            <span>bytes of your traffic ever sent to us</span>
          </div>
          <div className="number" data-reveal data-reveal-delay="1">
            <strong>&lt;1 ms</strong>
            <span>to check an agent, in memory</span>
          </div>
          <div className="number" data-reveal data-reveal-delay="2">
            <strong>
              <span data-count="24">24</span> h
            </strong>
            <span>keeps verifying if we go offline</span>
          </div>
          <div className="number" data-reveal data-reveal-delay="3">
            <strong>
              <span data-count="100">100</span>%
            </strong>
            <span>open-source verifier, Apache-2.0</span>
          </div>
        </div>
      </section>

      <section className="levels" aria-labelledby="levels-title">
        <div className="container">
          <div className="section-head" data-reveal>
            <p className="kicker">Verification levels</p>
            <h2 id="levels-title" className="display section-head__title">
              Every stamp means something <em>specific</em>.
            </h2>
          </div>
          <div className="levels__grid">
            <article className="level" data-reveal>
              <Stamp kind="domain" />
              <h3>L0 · Domain verified</h3>
              <p>
                The builder proved it controls the website the agent lives on. Automatic, minutes.
              </p>
            </article>
            <article className="level" data-reveal data-reveal-delay="1">
              <Stamp kind="company" />
              <h3>L1 · Company verified</h3>
              <p>A person confirmed the legal company behind it, with an abuse contact on file.</p>
            </article>
            <article className="level level--future" data-reveal data-reveal-delay="2">
              <span className="stamp stamp--future">
                <span className="stamp__top">Hardened</span>
                <span className="stamp__main">L2</span>
                <span className="stamp__bottom">Coming later</span>
              </span>
              <h3>L2 · Hardened</h3>
              <p>Reserved for proof of how the agent protects its keys. Not issued yet.</p>
            </article>
          </div>
        </div>
      </section>

      <section className="closing" aria-labelledby="closing-title" data-header="ink">
        <div className="container closing__inner">
          <div className="closing__glyph" aria-hidden="true">
            <AgentGlyph />
          </div>
          <h2 id="closing-title" className="display" data-reveal>
            Give your agent its <em>papers</em>.
          </h2>
          <p data-reveal data-reveal-delay="1">
            Ten minutes to your first stamp. Free for builders, forever open for servers.
          </p>
          <div className="closing__actions" data-reveal data-reveal-delay="2">
            <Link to="/dashboard" className="button button--large button--light">
              Register your agent <span className="button__arrow">→</span>
            </Link>
            <Link to="/about" className="button button--large button--ghost-light">
              How it works
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
