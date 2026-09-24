import { describe, expect, it } from 'vitest';

import { COVERED_COMPONENTS, SIGNATURE_DIRECTORY_PATH, WEB_BOT_AUTH_TAG } from './index.ts';

describe('signer design constants', () => {
  it('match the Web Bot Auth drafts', () => {
    expect(WEB_BOT_AUTH_TAG).toBe('web-bot-auth');
    expect(SIGNATURE_DIRECTORY_PATH).toBe('/.well-known/http-message-signatures-directory');
    expect(COVERED_COMPONENTS).toEqual(['@authority', 'signature-agent']);
  });
});
