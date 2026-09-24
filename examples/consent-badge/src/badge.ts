/**
 * "Verified: Acme Inc (L1)" badge for OAuth consent screens (server-side rendering).
 *
 * Everything that comes from the feed is untrusted text: it is HTML-escaped, and only the fixed
 * class names below ever reach attributes. No inline script, no inline event handlers — works under a
 * strict Content-Security-Policy (put CONSENT_BADGE_CSS in your stylesheet).
 */
import type { CheckResult } from '@agent-registry/verifier';

export type BadgeTone = 'verified' | 'domain' | 'warning' | 'neutral';

export interface BadgeModel {
  readonly tone: BadgeTone;
  readonly title: string;
  readonly detail: string;
}

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '`': '&#96;',
};

/** Escape text for HTML element content and quoted attribute values. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"'`]/g, (char) => ESCAPES[char] ?? char);
}

/** Decide what the badge should say. Pure; easy to reuse with any templating system. */
export function badgeModel(result: CheckResult, clientName: string): BadgeModel {
  const org = result.org;
  switch (result.reason) {
    case 'ok':
      if (result.level === 'L1' || result.level === 'L2') {
        return {
          tone: 'verified',
          title: `Verified company: ${org?.displayName ?? 'unknown'} (${result.level})`,
          detail: `Registered domain ${org?.domain ?? ''}`,
        };
      }
      return {
        tone: 'domain',
        title: `Domain verified: ${org?.domain ?? 'unknown'} (L0)`,
        detail: `Publisher: ${org?.displayName ?? 'unknown'} — company not yet verified`,
      };
    case 'suspended':
      return {
        tone: 'warning',
        title: 'Warning: this app is suspended in the agent registry',
        detail: `Think twice before granting ${clientName} access.`,
      };
    case 'revoked':
      return {
        tone: 'warning',
        title: 'Warning: this app has been revoked in the agent registry',
        detail: `Do not grant ${clientName} access.`,
      };
    case 'not_found':
      return {
        tone: 'neutral',
        title: 'Not listed in the agent registry',
        detail: `${clientName} has not registered its company.`,
      };
    case 'feed_unavailable':
    case 'feed_invalid':
      return {
        tone: 'neutral',
        title: 'Verification is temporarily unavailable',
        detail: 'The app may still be legitimate.',
      };
  }
}

/** Render the badge as an HTML fragment. */
export function renderConsentBadge(result: CheckResult, clientName: string): string {
  const model = badgeModel(result, clientName);
  const icon =
    model.tone === 'verified' || model.tone === 'domain'
      ? '✓'
      : model.tone === 'warning'
        ? '!'
        : 'i';
  return [
    `<div class="ar-badge ar-badge--${model.tone}" role="${model.tone === 'warning' ? 'alert' : 'status'}">`,
    `<span class="ar-badge__icon" aria-hidden="true">${icon}</span>`,
    `<span class="ar-badge__text"><strong>${escapeHtml(model.title)}</strong>`,
    `<span class="ar-badge__detail">${escapeHtml(model.detail)}</span></span>`,
    `</div>`,
  ].join('');
}

/** Styles for the badge (colors meet WCAG AA contrast on white). */
export const CONSENT_BADGE_CSS = `
.ar-badge{display:flex;gap:.6rem;align-items:flex-start;padding:.75rem 1rem;border-radius:.5rem;border:1px solid;font:14px/1.4 system-ui,sans-serif}
.ar-badge__icon{font-weight:700;width:1.25rem;height:1.25rem;border-radius:50%;display:inline-grid;place-items:center;color:#fff}
.ar-badge__text{display:flex;flex-direction:column;gap:.15rem}
.ar-badge__detail{color:#3d4451}
.ar-badge--verified{border-color:#1a7f37;background:#f0fbf3}.ar-badge--verified .ar-badge__icon{background:#1a7f37}
.ar-badge--domain{border-color:#0b5cad;background:#f1f7fe}.ar-badge--domain .ar-badge__icon{background:#0b5cad}
.ar-badge--warning{border-color:#b42318;background:#fff4f2}.ar-badge--warning .ar-badge__icon{background:#b42318}
.ar-badge--neutral{border-color:#6b7280;background:#f7f7f8}.ar-badge--neutral .ar-badge__icon{background:#4b5563}
`;
