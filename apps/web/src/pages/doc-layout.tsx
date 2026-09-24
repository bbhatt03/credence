import { useEffect, useState, type ReactNode } from 'react';

export interface DocSectionLink {
  readonly id: string;
  readonly title: string;
  /** Optional group heading shown above this link in the contents. */
  readonly group?: string;
}

/** Highlight the section currently in view. */
function useScrollSpy(ids: readonly string[]): string | undefined {
  const [active, setActive] = useState<string | undefined>(ids[0]);
  useEffect(() => {
    const visible = new Map<string, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            visible.set(entry.target.id, entry.boundingClientRect.top);
          } else {
            visible.delete(entry.target.id);
          }
        }
        const first = ids.find((id) => visible.has(id));
        if (first !== undefined) setActive(first);
      },
      { rootMargin: '-90px 0px -55% 0px' },
    );
    for (const id of ids) {
      const element = document.getElementById(id);
      if (element !== null) observer.observe(element);
    }
    return () => {
      observer.disconnect();
    };
  }, [ids]);
  return active;
}

export function DocLayout({
  sections,
  label = 'On this page',
  children,
}: {
  readonly sections: readonly DocSectionLink[];
  readonly label?: string;
  readonly children: ReactNode;
}) {
  const [ids] = useState(() => sections.map((section) => section.id));
  const active = useScrollSpy(ids);
  return (
    <div className="guide">
      <nav className="guide__toc" aria-label={label}>
        <div className="guide__toc-title">{label}</div>
        <ol>
          {sections.map((section) => (
            <li key={section.id}>
              {section.group === undefined ? null : (
                <span className="guide__toc-group">{section.group}</span>
              )}
              <a
                href={`#${section.id}`}
                className={section.id === active ? 'is-active' : undefined}
                aria-current={section.id === active ? 'location' : undefined}
              >
                {section.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>
      <div className="guide__body">{children}</div>
    </div>
  );
}

export function DocSection({
  id,
  title,
  kicker,
  children,
}: {
  readonly id: string;
  readonly title: ReactNode;
  readonly kicker?: string;
  readonly children: ReactNode;
}) {
  return (
    <section className="guide__section" id={id} aria-labelledby={`${id}-title`}>
      {kicker === undefined ? null : <p className="guide__kicker">{kicker}</p>}
      <h2 id={`${id}-title`}>{title}</h2>
      {children}
    </section>
  );
}

export function CodeBlock({
  children,
  label,
}: {
  readonly children: string;
  readonly label?: string;
}) {
  return (
    <figure className="code-block">
      {label === undefined ? null : <figcaption className="code-block__label">{label}</figcaption>}
      {/* Focusable so keyboard users can scroll long lines. */}
      <pre tabIndex={0}>
        <code>{children}</code>
      </pre>
    </figure>
  );
}
