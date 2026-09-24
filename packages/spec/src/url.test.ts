import { describe, expect, it } from 'vitest';

import cimdVectors from '../test-vectors/cimd-urls.json' with { type: 'json' };
import issuerVectors from '../test-vectors/issuer-urls.json' with { type: 'json' };
import lookupVectors from '../test-vectors/lookup-normalization.json' with { type: 'json' };
import { normalizeLookupUrl, validateCimdUrl, validateIssuerUrl } from './url.ts';

describe('validateCimdUrl', () => {
  it.each(cimdVectors.valid)('accepts $input', ({ input, host }) => {
    const result = validateCimdUrl(input);

    expect(result).toEqual({ ok: true, value: { url: input, host } });
  });

  it.each(cimdVectors.invalid)('rejects $input with $error', ({ input, error }) => {
    const result = validateCimdUrl(input);

    expect(result).toEqual({ ok: false, error });
  });
});

describe('validateIssuerUrl', () => {
  it.each(issuerVectors.valid)('accepts $input', ({ input, host }) => {
    expect(validateIssuerUrl(input)).toEqual({ ok: true, value: { url: input, host } });
  });

  it.each(issuerVectors.invalid)('rejects $input with $error', ({ input, error }) => {
    expect(validateIssuerUrl(input)).toEqual({ ok: false, error });
  });
});

describe('normalizeLookupUrl', () => {
  it.each(lookupVectors.cases)('normalizes $input', (vector) => {
    const result = normalizeLookupUrl(vector.input);

    if ('expected' in vector) {
      expect(result).toEqual({ ok: true, value: vector.expected });
    } else {
      expect(result).toEqual({ ok: false, error: vector.error });
    }
  });

  it('is idempotent on every valid registered URL', () => {
    for (const { input } of cimdVectors.valid) {
      const once = normalizeLookupUrl(input);
      expect(once.ok).toBe(true);
      if (once.ok) {
        expect(once.value).toBe(input);
        expect(normalizeLookupUrl(once.value)).toEqual(once);
      }
    }
  });

  it('rejects over-long input without parsing', () => {
    expect(normalizeLookupUrl(`https://acme.com/${'a'.repeat(2100)}`)).toEqual({
      ok: false,
      error: 'invalid_url',
    });
  });
});
