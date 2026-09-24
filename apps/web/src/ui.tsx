/**
 * Small accessible UI kit. All text is rendered through React (escaped); there is no raw-HTML path.
 */
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';

import { errorMessage, type Level, type Status } from './api.ts';

export function Page({
  title,
  children,
  lead,
  eyebrow,
  actions,
}: {
  readonly title: string;
  readonly lead?: ReactNode;
  readonly eyebrow?: ReactNode;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}) {
  useEffect(() => {
    document.title = `${title} · Agent Registry`;
  }, [title]);
  return (
    <section className="page container" aria-labelledby="page-title">
      <header className="page-header">
        <div className="page-header__text">
          {eyebrow === undefined ? null : <div className="eyebrow">{eyebrow}</div>}
          <h1 id="page-title">{title}</h1>
          {lead === undefined ? null : <p className="lead">{lead}</p>}
        </div>
        {actions === undefined ? null : <div className="page-header__actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

export function Alert({
  kind,
  children,
}: {
  readonly kind: 'error' | 'success' | 'info' | 'warning';
  readonly children: ReactNode;
}) {
  return (
    <div className={`alert alert--${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

export function ErrorAlert({ error }: { readonly error: unknown }) {
  return error === null || error === undefined ? null : (
    <Alert kind="error">{errorMessage(error)}</Alert>
  );
}

const LEVEL_TEXT: Record<Level, string> = {
  L0: 'L0 · Domain',
  L1: 'L1 · Company',
  L2: 'L2 · Hardened',
};

export function LevelBadge({ level }: { readonly level: Level | null }) {
  if (level === null) {
    return <span className="badge badge--muted">Unverified</span>;
  }
  return <span className={`badge badge--${level.toLowerCase()}`}>{LEVEL_TEXT[level]}</span>;
}

export function StatusBadge({ status }: { readonly status: Status }) {
  return <span className={`badge badge--dot badge--${status}`}>{status}</span>;
}

export function Button({
  busy = false,
  children,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { readonly busy?: boolean }) {
  return (
    <button
      type="button"
      className={['button', className].filter(Boolean).join(' ')}
      disabled={busy || rest.disabled}
      aria-busy={busy}
      {...rest}
    >
      {busy ? <span className="spinner" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

/**
 * A small "?" button that opens a help popover explaining what a field means and where to find the
 * information. Closes on Escape, on a click outside, or with its own button.
 */
export function InfoTip({ children }: { readonly children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event: MouseEvent): void => {
      if (
        root.current !== null &&
        event.target instanceof Node &&
        !root.current.contains(event.target)
      )
        setOpen(false);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <span className="infotip" ref={root}>
      <button
        ref={button}
        type="button"
        className="infotip__button"
        aria-label="More information"
        aria-expanded={open}
        aria-controls={id}
        title="More information"
        onClick={() => {
          setOpen((value) => !value);
        }}
      >
        ?
      </button>
      {open ? (
        <span id={id} className="infotip__panel" role="note">
          {children}
        </span>
      ) : null}
    </span>
  );
}

interface FieldShell {
  readonly label: string;
  readonly hint?: ReactNode;
  readonly error?: string | undefined;
  /** Help shown in a click-to-open popover next to the label. */
  readonly info?: ReactNode;
}

function FieldLabel({
  htmlFor,
  label,
  info,
}: {
  readonly htmlFor: string;
  readonly label: string;
  readonly info?: ReactNode;
}) {
  return (
    <div className="field__label-row">
      <label htmlFor={htmlFor}>{label}</label>
      {info === undefined ? null : <InfoTip>{info}</InfoTip>}
    </div>
  );
}

export function TextField({
  label,
  hint,
  error,
  info,
  ...input
}: FieldShell & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="field">
      <FieldLabel htmlFor={id} label={label} info={info} />
      <input
        id={id}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={
          [hint === undefined ? '' : hintId, error === undefined ? '' : errorId]
            .filter(Boolean)
            .join(' ') || undefined
        }
        {...input}
      />
      {hint === undefined ? null : (
        <p id={hintId} className="hint">
          {hint}
        </p>
      )}
      {error === undefined ? null : (
        <p id={errorId} className="field-error">
          {error}
        </p>
      )}
    </div>
  );
}

export function TextArea({
  label,
  hint,
  info,
  ...input
}: FieldShell & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <div className="field">
      <FieldLabel htmlFor={id} label={label} info={info} />
      <textarea
        id={id}
        aria-describedby={hint === undefined ? undefined : `${id}-hint`}
        {...input}
      />
      {hint === undefined ? null : (
        <p id={`${id}-hint`} className="hint">
          {hint}
        </p>
      )}
    </div>
  );
}

export function Select({
  label,
  info,
  hint,
  children,
  ...input
}: FieldShell & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <div className="field">
      <FieldLabel htmlFor={id} label={label} info={info} />
      <select id={id} aria-describedby={hint === undefined ? undefined : `${id}-hint`} {...input}>
        {children}
      </select>
      {hint === undefined ? null : (
        <p id={`${id}-hint`} className="hint">
          {hint}
        </p>
      )}
    </div>
  );
}

export function Checkbox({
  label,
  info,
  ...input
}: FieldShell & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="checkbox">
      <input id={id} type="checkbox" {...input} />
      <label htmlFor={id}>{label}</label>
      {info === undefined ? null : <InfoTip>{info}</InfoTip>}
    </div>
  );
}

/** A value the user needs to copy exactly (DNS record, token). */
export function CopyValue({ label, value }: { readonly label: string; readonly value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copy">
      <span className="copy__label">{label}</span>
      <code className="copy__value">{value}</code>
      <Button
        className="button--small button--secondary"
        onClick={() => {
          void navigator.clipboard.writeText(value).then(() => {
            setCopied(true);
          });
        }}
        aria-label={`Copy ${label}`}
      >
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}

export function Loading({ label = 'Loading…' }: { readonly label?: string }) {
  return (
    <p className="loading" role="status">
      {label}
    </p>
  );
}

/** Load data on mount / when deps change; exposes reload. */
export function useAsync<T>(
  load: () => Promise<T>,
  deps: readonly unknown[],
): { data: T | null; error: unknown; loading: boolean; reload: () => void } {
  const [state, setState] = useState<{ data: T | null; error: unknown; loading: boolean }>({
    data: null,
    error: null,
    loading: true,
  });
  const [version, setVersion] = useState(0);
  // Callers pass explicit dependencies, like React's own hooks.
  const stableLoad = useCallback(load, deps);
  useEffect(() => {
    let cancelled = false;
    setState((previous) => ({ ...previous, loading: true }));
    stableLoad().then(
      (data) => {
        if (!cancelled) setState({ data, error: null, loading: false });
      },
      (error: unknown) => {
        if (!cancelled) setState({ data: null, error, loading: false });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [stableLoad, version]);
  return {
    ...state,
    reload: () => {
      setVersion((v) => v + 1);
    },
  };
}

/** Run an action with busy/error/success state for forms and buttons. */
export function useAction(): {
  busy: boolean;
  error: unknown;
  message: string | null;
  run: (action: () => Promise<unknown>) => Promise<void>;
  clear: () => void;
} {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState<string | null>(null);
  const run = async (action: () => Promise<unknown>): Promise<void> => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await action();
      if (typeof result === 'string') setMessage(result);
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  };
  return {
    busy,
    error,
    message,
    run,
    clear: () => {
      setError(null);
      setMessage(null);
    },
  };
}

export function formatTime(value: string | null): string {
  if (value === null) return '—';
  return (
    new Date(value).toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'UTC',
    }) + ' UTC'
  );
}

export function ActionFeedback({
  error,
  message,
}: {
  readonly error: unknown;
  readonly message: string | null;
}) {
  return (
    <div aria-live="polite">
      <ErrorAlert error={error} />
      {message === null ? null : <Alert kind="success">{message}</Alert>}
    </div>
  );
}
