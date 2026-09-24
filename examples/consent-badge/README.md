# Example: consent-screen badge

Show users who is behind the app asking for access — "**Verified company: Acme Inc (L1)**" — on your OAuth
consent screen.

```ts
import { renderConsentBadge, CONSENT_BADGE_CSS } from './src/badge.ts';

const result = await verifier.check({ clientIdUrl: request.client_id });
const html = `<style>${CONSENT_BADGE_CSS}</style>${renderConsentBadge(result, clientMetadata.client_name)}`;
```

| Result              | Badge                                          |
| ------------------- | ---------------------------------------------- |
| verified L1/L2      | green "Verified company: {org} (L1)"           |
| verified L0         | blue "Domain verified: {domain} (L0)"          |
| suspended / revoked | red warning (`role="alert"`)                   |
| not listed          | grey "Not listed in the agent registry"        |
| outage              | grey "Verification is temporarily unavailable" |

All feed values are HTML-escaped (tested against injection); no inline scripts or event handlers, so it works under
a strict CSP (serve `CONSENT_BADGE_CSS` from your stylesheet if your CSP forbids inline styles).
