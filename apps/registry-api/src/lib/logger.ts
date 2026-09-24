/**
 * Structured JSON logger. Values under keys that look sensitive are redacted, and emails are masked,
 * so a careless log call cannot leak tokens or personal data.
 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface Logger {
  log(level: LogLevel, event: string, fields?: Readonly<Record<string, unknown>>): void;
}

const SENSITIVE_KEY =
  /token|secret|password|passphrase|authorization|cookie|code_verifier|^code$|^state$|private|jwk_d|session/i;
const EMAIL = /[^\s@"']+@[^\s@"']+\.[^\s@"']+/g;
const MAX_STRING = 500;

function maskEmail(value: string): string {
  return value.replace(EMAIL, (match) => {
    const [local = '', domain = ''] = match.split('@');
    return `${local.slice(0, 1)}***@${domain}`;
  });
}

/** Redact a value recursively (depth-limited). Exported for tests. */
export function redact(value: unknown, key = '', depth = 0): unknown {
  if (SENSITIVE_KEY.test(key)) {
    return '[redacted]';
  }
  if (typeof value === 'string') {
    const masked = maskEmail(value);
    return masked.length > MAX_STRING ? `${masked.slice(0, MAX_STRING)}…` : masked;
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (depth >= 4) {
    return '[depth]';
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redact(item, '', depth + 1));
  }
  if (value instanceof Error) {
    return { name: value.name, message: maskEmail(value.message).slice(0, MAX_STRING) };
  }
  const out: Record<string, unknown> = {};
  for (const [childKey, child] of Object.entries(value)) {
    out[childKey] = redact(child, childKey, depth + 1);
  }
  return out;
}

/** Console-backed logger emitting one JSON object per line. */
export function createConsoleLogger(
  now: () => Date,
  sink: (line: string) => void = (line) => {
    console.log(line);
  },
): Logger {
  return {
    log(level, event, fields = {}) {
      sink(
        JSON.stringify({
          ts: now().toISOString(),
          level,
          event,
          ...(redact(fields) as Record<string, unknown>),
        }),
      );
    },
  };
}
