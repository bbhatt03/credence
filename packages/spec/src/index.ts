/**
 * `@agent-registry/spec` — protocol constants, wire-format types, URL/domain rules and
 * dependency-free validators shared by the registry and the verifier.
 *
 * zod schemas and JSON Schema generation live in the `@agent-registry/spec/zod` subpath so that
 * this entry point stays dependency-free.
 * @packageDocumentation
 */
export * from './constants.ts';
export * from './domain.ts';
export * from './guards.ts';
export * from './ids.ts';
export * from './result.ts';
export * from './time.ts';
export type * from './types.ts';
export * from './url.ts';
