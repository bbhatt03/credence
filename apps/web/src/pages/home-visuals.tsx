/**
 * Illustrations for the home page: the agent passport, verification stamps, and the journey map the
 * agent travels across. Pure SVG/HTML so they are crisp, themeable and cheap.
 */
import type { ReactNode } from 'react';

import { SealMark } from '../brand.tsx';

export type StampKind = 'domain' | 'company' | 'listed';

const STAMP_TEXT: Record<StampKind, { top: string; main: string; bottom: string }> = {
  domain: { top: 'Domain', main: 'Verified', bottom: 'L0 · acme.com' },
  company: { top: 'Company', main: 'Verified', bottom: 'L1 · Acme Inc' },
  listed: { top: 'Registry', main: 'Listed', bottom: 'Signed · Ed25519' },
};

export function Stamp({
  kind,
  className = '',
}: {
  readonly kind: StampKind;
  readonly className?: string;
}) {
  const text = STAMP_TEXT[kind];
  return (
    <span className={`stamp stamp--${kind} ${className}`.trim()}>
      <span className="stamp__top">{text.top}</span>
      <span className="stamp__main">{text.main}</span>
      <span className="stamp__bottom">{text.bottom}</span>
    </span>
  );
}

export function AgentGlyph() {
  return (
    <svg className="agent-glyph" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="glyph-glow" cx="50%" cy="40%" r="60%">
          <stop offset="0%" className="agent-glyph__glow-in" />
          <stop offset="100%" className="agent-glyph__glow-out" />
        </radialGradient>
      </defs>
      <rect x="0" y="0" width="64" height="64" rx="12" fill="url(#glyph-glow)" />
      <rect className="agent-glyph__head" x="15" y="21" width="34" height="26" rx="9" />
      <path className="agent-glyph__antenna" d="M32 21v-7" />
      <circle className="agent-glyph__tip" cx="32" cy="12" r="3" />
      <circle className="agent-glyph__eye" cx="25" cy="33" r="3.2" />
      <circle className="agent-glyph__eye" cx="39" cy="33" r="3.2" />
      <path className="agent-glyph__mouth" d="M27 40.5h10" />
    </svg>
  );
}

/** The agent's "passport": who it is, who issued it, and the stamps it has earned. */
export function Passport({
  className = '',
  stamps = ['domain', 'company', 'listed'],
}: {
  readonly className?: string;
  readonly stamps?: readonly StampKind[];
}) {
  return (
    <div className={`passport ${className}`.trim()}>
      <div className="passport__head">
        <SealMark className="passport__seal" />
        <span className="passport__title">Agent passport</span>
        <span className="passport__no">AR-01J8·ATL</span>
      </div>
      <div className="passport__body">
        <div className="passport__photo">
          <AgentGlyph />
        </div>
        <dl className="passport__fields">
          <div>
            <dt>Agent</dt>
            <dd>Atlas</dd>
          </div>
          <div>
            <dt>Issued by</dt>
            <dd>Acme Inc</dd>
          </div>
          <div className="passport__wide">
            <dt>ID address</dt>
            <dd className="mono">ai.acme.com/oauth/client.json</dd>
          </div>
        </dl>
      </div>
      <div className="passport__stamps">
        {stamps.map((kind) => (
          <Stamp key={kind} kind={kind} />
        ))}
      </div>
      <div className="passport__mrz" aria-hidden="true">
        P&lt;AGT&lt;ATLAS&lt;&lt;ACME&lt;INC&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;
        <br />
        AR01J8ATL&lt;4US&lt;&lt;L1&lt;ED25519&lt;&lt;&lt;&lt;&lt;&lt;02
      </div>
    </div>
  );
}

/* ---------- Journey map ---------- */

export interface Station {
  readonly x: number;
  readonly y: number;
  readonly label: string;
  readonly sub: string;
  readonly icon: ReactNode;
  /** Label placement relative to the station. */
  readonly labelAt: 'above' | 'below';
}

const ICON = {
  hq: <path d="M-6 7V-6h8v13M2-2h5v9M-9 7h18M-3-3h2M-3 1h2" />,
  domain: (
    <>
      <circle r="7" />
      <path d="M-7 0h14M0-7c3 3.5 3 10.5 0 14M0-7c-3 3.5-3 10.5 0 14" />
    </>
  ),
  company: (
    <>
      <rect x="-8" y="-6" width="16" height="12" rx="2" />
      <circle cx="-3" cy="-1" r="2" />
      <path d="M-6 3.5c1-2 5-2 6 0M2-2h4M2 1h3" />
    </>
  ),
  registry: (
    <>
      <path d="M0-8 7-5v5c0 4-3 7-7 8-4-1-7-4-7-8v-5z" />
      <path d="m-3 0 2 2 4-4" />
    </>
  ),
  server: (
    <>
      <rect x="-8" y="-7" width="16" height="6" rx="1.5" />
      <rect x="-8" y="1" width="16" height="6" rx="1.5" />
      <path d="M-5-4h0M-5 4h0" />
    </>
  ),
};

export const STATIONS: readonly Station[] = [
  { x: 72, y: 380, label: 'Acme HQ', sub: 'Atlas is built', icon: ICON.hq, labelAt: 'below' },
  {
    x: 214,
    y: 168,
    label: 'Domain check',
    sub: 'acme.com proven',
    icon: ICON.domain,
    labelAt: 'above',
  },
  {
    x: 356,
    y: 326,
    label: 'Company review',
    sub: 'Acme Inc confirmed',
    icon: ICON.company,
    labelAt: 'below',
  },
  {
    x: 474,
    y: 118,
    label: 'Signed registry',
    sub: 'sealed & listed',
    icon: ICON.registry,
    labelAt: 'above',
  },
  { x: 578, y: 300, label: 'MCP server', sub: 'the gate', icon: ICON.server, labelAt: 'below' },
];

/** One cubic segment between consecutive stations (the agent travels these in order). */
export const SEGMENTS: readonly string[] = [
  'M72 380 C 96 262, 150 186, 214 168',
  'M214 168 C 286 148, 294 326, 356 326',
  'M356 326 C 420 326, 410 128, 474 118',
  'M474 118 C 544 108, 566 246, 578 300',
];

export function JourneyMap() {
  return (
    <svg className="journey-map" viewBox="0 0 640 470" aria-hidden="true" focusable="false">
      <defs>
        <pattern id="journey-grid" width="32" height="32" patternUnits="userSpaceOnUse">
          <path className="journey-map__grid" d="M32 0H0v32" />
        </pattern>
        <radialGradient id="journey-orb-glow">
          <stop offset="0%" className="journey-map__glow-in" />
          <stop offset="100%" className="journey-map__glow-out" />
        </radialGradient>
      </defs>
      <rect className="journey-map__bg" width="640" height="470" fill="url(#journey-grid)" />
      {SEGMENTS.map((d) => (
        <path key={`route-${d}`} className="journey-map__route" d={d} />
      ))}
      {SEGMENTS.map((d) => (
        <path key={`trail-${d}`} className="journey-map__trail" d={d} />
      ))}
      {STATIONS.map((station, index) => (
        <g
          key={station.label}
          className={`station station--${String(index)}`}
          transform={`translate(${String(station.x)} ${String(station.y)})`}
        >
          <circle className="station__halo" r="26" />
          <circle className="station__ring" r="20" />
          <circle className="station__core" r="20" />
          <g className="station__icon">{station.icon}</g>
          <text className="station__label" y={station.labelAt === 'above' ? -40 : 44}>
            {station.label}
          </text>
          <text className="station__sub" y={station.labelAt === 'above' ? -24 : 60}>
            {station.sub}
          </text>
        </g>
      ))}
      <g
        className="journey-map__orb"
        transform={`translate(${String(STATIONS[4]?.x ?? 0)} ${String(STATIONS[4]?.y ?? 0)})`}
      >
        <circle className="orb__glow" r="30" fill="url(#journey-orb-glow)" />
        <circle className="orb__core" r="9" />
        <circle className="orb__ring" r="14" />
      </g>
    </svg>
  );
}
