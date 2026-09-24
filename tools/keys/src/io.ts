/** Side-effect boundary for the key tools, injected so commands are unit-testable. */
export interface Io {
  readText(path: string): string;
  /** Write a new file; must fail if it already exists. `mode` is a POSIX permission mask. */
  writeNew(path: string, content: string, mode: number): void;
  /** Create or replace a file. */
  writeReplace(path: string, content: string, mode: number): void;
  exists(path: string): boolean;
  out(line: string): void;
  now(): Date;
  /** Read a secret without echoing it. */
  readSecret(prompt: string): Promise<string>;
  env(name: string): string | undefined;
  /** HTTP GET for the audit commands (log:fetch, feed:verify). */
  fetch(url: string): Promise<Response>;
}

/** Error with a message safe to print to the operator (never contains key material). */
export class ToolError extends Error {
  override readonly name = 'ToolError';
}
