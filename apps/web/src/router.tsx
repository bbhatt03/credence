/**
 * A minimal client-side router (History API). Avoids a routing dependency for a handful of routes.
 */
import {
  useEffect,
  useState,
  type AnchorHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from 'react';

const EVENT = 'app:navigate';

interface NavigationHooks {
  /** Wraps the DOM update (e.g. in a View Transition). */
  readonly transition: (update: () => void) => void;
  readonly scrollToTop: () => void;
}

let hooks: NavigationHooks = {
  transition: (update) => {
    update();
  },
  scrollToTop: () => {
    window.scrollTo(0, 0);
  },
};

/** Let the app plug in page transitions and smooth-scroll aware scrolling. */
export function setNavigationHooks(next: NavigationHooks): void {
  hooks = next;
}

export function navigate(to: string, options: { replace?: boolean } = {}): void {
  const samePage = to === `${window.location.pathname}${window.location.search}`;
  hooks.transition(() => {
    if (options.replace === true) {
      window.history.replaceState(null, '', to);
    } else {
      window.history.pushState(null, '', to);
    }
    window.dispatchEvent(new Event(EVENT));
    if (!samePage) {
      hooks.scrollToTop();
    }
  });
}

export function useLocation(): { pathname: string; search: URLSearchParams } {
  const [, setTick] = useState(0);
  useEffect(() => {
    const update = (): void => {
      setTick((tick) => tick + 1);
    };
    window.addEventListener('popstate', update);
    window.addEventListener(EVENT, update);
    return () => {
      window.removeEventListener('popstate', update);
      window.removeEventListener(EVENT, update);
    };
  }, []);
  return {
    pathname: window.location.pathname,
    search: new URLSearchParams(window.location.search),
  };
}

/** Match `/orgs/:orgId` style patterns. Returns params or null. */
export function matchPath(pattern: string, pathname: string): Record<string, string> | null {
  const patternParts = pattern.split('/').filter(Boolean);
  const pathParts = pathname.split('/').filter(Boolean);
  if (patternParts.length !== pathParts.length) {
    return null;
  }
  const params: Record<string, string> = {};
  for (const [index, part] of patternParts.entries()) {
    const value = pathParts[index] ?? '';
    if (part.startsWith(':')) {
      params[part.slice(1)] = decodeURIComponent(value);
    } else if (part !== value) {
      return null;
    }
  }
  return params;
}

type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
  readonly to: string;
  readonly children: ReactNode;
};

export function Link({ to, children, ...rest }: LinkProps) {
  const onClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    navigate(to);
  };
  return (
    <a href={to} onClick={onClick} {...rest}>
      {children}
    </a>
  );
}
