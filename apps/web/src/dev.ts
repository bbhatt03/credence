/**
 * Local-demo helpers (ADR-0009). Everything here only changes the UI when the API reports
 * ENVIRONMENT=development; in staging/production these helpers are inert.
 */
import { api } from './api.ts';
import { useAsync } from './ui.tsx';

export function useDevMode(): boolean {
  const info = useAsync(() => api<{ environment: string }>('GET', '/v1/registry-info'), []);
  return info.data?.environment === 'development';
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
