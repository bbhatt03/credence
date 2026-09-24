import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** Local registry (wrangler dev). The browser only ever talks to the app origin (same-origin cookies/CSRF). */
const API = process.env['REGISTRY_API_URL'] ?? 'http://127.0.0.1:8787';
// Anchored regex patterns: a plain '/log' prefix would also capture the app's own '/login' route.
const proxy = Object.fromEntries(
  ['^/v1/', '^/feed/', '^/log/v1/', '^/\\.well-known/'].map((pattern) => [
    pattern,
    { target: API, changeOrigin: false },
  ]),
);

/** Same policy as public/_headers (Pages). Applied to `vite preview`, which the E2E tests run against. */
const PRODUCTION_HEADERS = {
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'cross-origin-opener-policy': 'same-origin',
  'x-frame-options': 'DENY',
};

export default defineConfig({
  plugins: [react()],
  server: { host: 'localhost', port: 5173, strictPort: true, proxy },
  preview: { host: 'localhost', port: 5173, strictPort: true, proxy, headers: PRODUCTION_HEADERS },
  // No data: URIs: the CSP only allows fonts and scripts from 'self', so every asset ships as a file.
  build: { target: 'es2023', sourcemap: false, assetsInlineLimit: 0 },
});
