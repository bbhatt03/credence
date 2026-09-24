# 0012 — Visual identity, motion stack, and the no-domain deploy path

- Status: Accepted (decision delegated by founder, 2026-09-24)
- Date: 2026-09-24
- Docs checked 2026-09-24: GSAP 3.15 licence and plugins (ScrollTrigger, MotionPath, SplitText are free since
  April 2025), Lenis 1.3, CSS View Transitions support, Cloudflare Access on `*.pages.dev`, Pages
  `wrangler pages dev --service` bindings.

## Context

The founder asked for a site that feels premium and trustworthy, with seamless animation telling the story of an
agent travelling through verification, and for a deploy that needs as little manual work as possible — without a
domain for now. Constraints: strict CSP (`script-src 'self'; style-src 'self'; font-src 'self'`), WCAG 2.2 AA,
$0 infrastructure, and "ask before adding dependencies" (the founder delegated the choice).

## Decision

**Identity.** Warm "paper" and deep "ink" surfaces, one registry blue, an emerald for "verified", a restrained seal
gold; Instrument Serif for display type with Inter and JetBrains Mono; a perforated-seal mark; passport and stamp
motifs that carry the metaphor (an agent earns stamps at checkpoints).

**Motion stack** (web app only — never in `packages/verifier`):

| Dependency                                         | Why (one line)                                                                                                                                                                                                                  |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gsap` 3.15 (ScrollTrigger, MotionPath, SplitText) | The standard for scroll-scrubbed storytelling; path-following motion for the journey; free for commercial use under GSAP's "Standard no-charge" licence (not OSI; restricts only building competing visual-animation builders). |
| `lenis` 1.3 (MIT)                                  | Smooth, inertial scrolling synced to GSAP's ticker, which makes scrubbed scenes feel continuous.                                                                                                                                |
| `@fontsource*` (OFL)                               | Self-hosted fonts, required by `font-src 'self'`.                                                                                                                                                                               |

Page-to-page transitions use the native View Transitions API (no dependency). Scroll reveals use
IntersectionObserver + CSS. Motion for React was considered and not added: GSAP covers the scenes and CSS covers
micro-interactions.

**CSP compatibility.** GSAP and Lenis set styles through the CSSOM (`element.style`), which `style-src 'self'`
permits. Vite's asset inlining is disabled (`assetsInlineLimit: 0`) because inlined `data:` fonts violate
`font-src 'self'` — found by the QA suite.

**Accessibility.** Every animation is gated on `prefers-reduced-motion: no-preference`; the journey falls back to a
readable static story with a sticky map. The skip link moves focus explicitly (Lenis handles in-page anchors).

**No-domain deploy.** `pnpm deploy:cloudflare` provisions and deploys the ADR-0011 topology on `*.pages.dev`:
Pages (+ Function with a service binding) in front of a Worker with no public route; Access protects `/admin` and
`/v1/admin` on the pages.dev hostname. The feed is served through the Worker until a custom domain exists.

## Consequences

- Main bundle ≈143 kB gzip (React + GSAP); every other page is code-split.
- On `pages.dev`, verifier polling uses Worker requests (≈70 always-on verifiers within the free 100k/day). The
  custom-domain R2 feed of ADR-0011 remains the scale path and changes only the verifier's `feedUrl`.
- E2E runs on the production topology locally (`wrangler pages dev` + service binding), so `_headers`,
  `_routes.json` and the Pages Function are tested on every run.
