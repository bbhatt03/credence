import type { Io } from './io.ts';

/** In-memory Io for tests. */
export class FakeIo implements Io {
  readonly files = new Map<string, { content: string; mode: number }>();
  readonly lines: string[] = [];
  readonly secrets: string[];
  readonly envVars: Record<string, string>;
  clock: Date;

  constructor(options: { secrets?: string[]; env?: Record<string, string>; now?: Date } = {}) {
    this.secrets = [...(options.secrets ?? [])];
    this.envVars = { ...(options.env ?? {}) };
    this.clock = options.now ?? new Date('2026-06-01T00:00:00Z');
  }

  readText(path: string): string {
    const file = this.files.get(path);
    if (file === undefined) {
      throw new Error(`ENOENT ${path}`);
    }
    return file.content;
  }

  writeNew(path: string, content: string, mode: number): void {
    if (this.files.has(path)) {
      throw new Error(`EEXIST ${path}`);
    }
    this.files.set(path, { content, mode });
  }

  writeReplace(path: string, content: string, mode: number): void {
    this.files.set(path, { content, mode });
  }

  exists(path: string): boolean {
    return this.files.has(path);
  }

  out(line: string): void {
    this.lines.push(line);
  }

  now(): Date {
    return this.clock;
  }

  readSecret(): Promise<string> {
    const next = this.secrets.shift();
    return next === undefined
      ? Promise.reject(new Error('no secret queued'))
      : Promise.resolve(next);
  }

  env(name: string): string | undefined {
    return this.envVars[name];
  }

  readonly responses = new Map<string, () => Response>();

  fetch(url: string): Promise<Response> {
    const make = this.responses.get(url);
    return Promise.resolve(
      make === undefined ? new Response('not found', { status: 404 }) : make(),
    );
  }

  put(path: string, content: string): void {
    this.files.set(path, { content, mode: 0o644 });
  }
}
