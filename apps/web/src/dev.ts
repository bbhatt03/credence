/**
 * Local-demo helpers (ADR-0009). Everything here only changes the UI when the API reports
 * ENVIRONMENT=development; in staging/production these helpers are inert.
 */
import { useEffect, useState } from 'react';

import { api } from './api.ts';

let environment: Promise<string | null> | null = null;

/** Ask the API once per page load which environment it is, retrying briefly if it is not up yet. */
function loadEnvironment(): Promise<string | null> {
  environment ??= (async () => {
    for (const delay of [0, 400, 1200, 2500]) {
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      try {
        return (await api<{ environment: string }>('GET', '/v1/registry-info')).environment;
      } catch {
        // Try again: the API may still be starting.
      }
    }
    environment = null; // let a later render try again
    return null;
  })();
  return environment;
}

export function useDevMode(): boolean {
  const [dev, setDev] = useState(false);
  useEffect(() => {
    let live = true;
    void loadEnvironment().then((value) => {
      if (live) setDev(value === 'development');
    });
    return () => {
      live = false;
    };
  }, []);
  return dev;
}

/** "Acme Inc." → "acme-inc.example" — a reserved name the local simulated internet answers for. */
export function demoDomainFor(displayName: string): string {
  const slug = displayName
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
  return slug === '' ? '' : `${slug}.example`;
}

/** True for hostnames the local simulated internet answers for. */
export function isSimulatedHost(host: string): boolean {
  return /\.(example|test)\.?$/i.test(host);
}
