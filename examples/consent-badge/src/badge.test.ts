import type { CheckResult } from '@agent-registry/verifier';
import { describe, expect, it } from 'vitest';

import { badgeModel, escapeHtml, renderConsentBadge } from './badge.ts';

const org = { displayName: 'Acme Inc', domain: 'acme.example', country: 'US' };

describe('consent badge', () => {
  it.each<[string, CheckResult, string, string]>([
    [
      'L1',
      { verified: true, reason: 'ok', level: 'L1', status: 'active', org },
      'verified',
      'Verified company: Acme Inc (L1)',
    ],
    [
      'L2',
      { verified: true, reason: 'ok', level: 'L2', status: 'active', org },
      'verified',
      'Verified company: Acme Inc (L2)',
    ],
    [
      'L0',
      { verified: true, reason: 'ok', level: 'L0', status: 'active', org },
      'domain',
      'Domain verified: acme.example (L0)',
    ],
    [
      'suspended',
      { verified: false, reason: 'suspended', level: 'L1', org },
      'warning',
      'Warning: this app is suspended in the agent registry',
    ],
    [
      'revoked',
      { verified: false, reason: 'revoked', org },
      'warning',
      'Warning: this app has been revoked in the agent registry',
    ],
    [
      'unknown',
      { verified: false, reason: 'not_found' },
      'neutral',
      'Not listed in the agent registry',
    ],
    [
      'outage',
      { verified: false, reason: 'feed_unavailable' },
      'neutral',
      'Verification is temporarily unavailable',
    ],
    [
      'invalid feed',
      { verified: false, reason: 'feed_invalid' },
      'neutral',
      'Verification is temporarily unavailable',
    ],
    [
      'ok without org',
      { verified: true, reason: 'ok', level: 'L1' },
      'verified',
      'Verified company: unknown (L1)',
    ],
  ])('%s', (_label, result, tone, title) => {
    const model = badgeModel(result, 'Acme Assistant');
    const html = renderConsentBadge(result, 'Acme Assistant');

    expect(model).toMatchObject({ tone, title });
    expect(html).toContain(`ar-badge--${tone}`);
    expect(html).toContain(escapeHtml(title));
  });

  it('escapes hostile feed and client values (no markup injection)', () => {
    const evil = {
      displayName: '<img src=x onerror=alert(1)>',
      domain: '"><script>alert(1)</script>',
      country: null,
    };
    const html = renderConsentBadge(
      { verified: true, reason: 'ok', level: 'L0', org: evil },
      "O'Brien & <Co>",
    );

    // No raw tags can be created; escaped text such as `onerror=` inside &lt;…&gt; is inert.
    expect(html).not.toMatch(/<img|<script/);
    expect(html.match(/</g)).toHaveLength(10); // exactly the badge's own 10 tags
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('&quot;&gt;&lt;script&gt;');
    expect(renderConsentBadge({ verified: false, reason: 'revoked' }, "O'Brien & <Co>")).toContain(
      'O&#39;Brien &amp; &lt;Co&gt;',
    );
  });

  it('uses role=alert only for warnings', () => {
    expect(renderConsentBadge({ verified: false, reason: 'revoked' }, 'x')).toContain(
      'role="alert"',
    );
    expect(renderConsentBadge({ verified: false, reason: 'not_found' }, 'x')).toContain(
      'role="status"',
    );
  });
});
