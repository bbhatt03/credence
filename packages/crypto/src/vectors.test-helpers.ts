/** Test-only helpers to read committed vectors from packages/spec/test-vectors. */
import { readFileSync } from 'node:fs';

const base = new URL('../../spec/test-vectors/', import.meta.url);

export function readVectorText(path: string): string {
  return readFileSync(new URL(path, base), 'utf8');
}

export function readVectorJson(path: string): unknown {
  return JSON.parse(readVectorText(path));
}

/** Read a `.jws` vector without its trailing newline. */
export function readJws(name: string): string {
  return readVectorText(`signed/${name}`).trim();
}
