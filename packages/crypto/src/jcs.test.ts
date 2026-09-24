import { describe, expect, it } from 'vitest';

import vectors from '../../spec/test-vectors/jcs-rfc8785.json' with { type: 'json' };
import { fromHex, toHex } from './encoding.ts';
import { isCryptoError } from './errors.ts';
import { canonicalBytes, canonicalize } from './jcs.ts';

function ieee754(hex: string): number {
  return new DataView(fromHex(hex).buffer).getFloat64(0);
}

describe('canonicalize — RFC 8785 known-answer vectors', () => {
  it('produces the exact §3.2.4 UTF-8 bytes for the §3.2.2 sample', () => {
    const value: unknown = JSON.parse(vectors.document.input_json);

    expect(toHex(canonicalBytes(value))).toBe(vectors.document.expected_utf8_hex);
  });

  it('sorts properties by UTF-16 code units (§3.2.3)', () => {
    const value: unknown = JSON.parse(vectors.sorting.input_json);

    const canonical = canonicalize(value);
    // Read values in serialized order; re-parsing into a JS object would reorder integer-like keys.
    const valuesInOrder = [...canonical.matchAll(/:"([^"]*)"/g)].map((match) => match[1]);

    expect(valuesInOrder).toEqual(vectors.sorting.expected_value_order);
  });

  it.each(vectors.numbers)(
    'serializes IEEE 754 $ieee754 as $expected (Appendix B)',
    ({ ieee754: hex, expected }) => {
      const value = ieee754(hex);

      if (expected === null) {
        expect(() => canonicalize(value)).toThrow(/NaN and Infinity/);
      } else {
        expect(canonicalize(value)).toBe(expected);
      }
    },
  );
});

describe('canonicalize — structure', () => {
  it('handles literals, nesting, empty containers and array order', () => {
    expect(canonicalize({ b: [3, 1, 2], a: { d: {}, c: [] }, e: null, f: true, g: false })).toBe(
      '{"a":{"c":[],"d":{}},"b":[3,1,2],"e":null,"f":true,"g":false}',
    );
  });

  it('escapes control characters in lowercase hex and keeps non-ASCII as-is', () => {
    expect(canonicalize('\u0001\u001f\b\t\n\f\r"\\/é😀')).toBe(
      '"\\u0001\\u001f\\b\\t\\n\\f\\r\\"\\\\/é😀"',
    );
  });

  it('accepts objects with a null prototype', () => {
    const value = Object.assign(Object.create(null) as Record<string, unknown>, { z: 1, a: 2 });

    expect(canonicalize(value)).toBe('{"a":2,"z":1}');
  });

  it('is idempotent through a parse round-trip', () => {
    const once = canonicalize(JSON.parse(vectors.document.input_json));

    expect(canonicalize(JSON.parse(once))).toBe(once);
  });
});

function sparseArray(): unknown[] {
  const sparse: unknown[] = [1];
  sparse[2] = 3;
  return sparse;
}

describe('canonicalize — MUST-fail and non-JSON inputs', () => {
  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['lone high surrogate', '\ud800'],
    ['lone low surrogate', 'a\udc00b'],
    ['lone surrogate in key', { '\ud800': 1 }],
    ['undefined', undefined],
    ['undefined member', { a: undefined }],
    ['function', () => 1],
    ['symbol', Symbol('x')],
    ['bigint', 1n],
    ['Date', new Date(0)],
    ['Map', new Map()],
    [
      'class instance',
      new (class Thing {
        readonly x = 1;
      })(),
    ],
    ['sparse array', sparseArray()],
    ['nested NaN', { a: [{ b: Number.NaN }] }],
  ])('rejects %s', (_label, value) => {
    let caught: unknown;
    try {
      canonicalize(value);
    } catch (error) {
      caught = error;
    }

    expect(isCryptoError(caught, 'jcs_invalid_value')).toBe(true);
  });

  it('rejects nesting deeper than 64 levels', () => {
    let deep: unknown = 0;
    for (let i = 0; i < 70; i += 1) {
      deep = [deep];
    }

    expect(() => canonicalize(deep)).toThrow(/nesting deeper/);
  });
});
