/**
 * Cloudflare Pages Function: forwards API, feed and log paths to the registry Worker through a service
 * binding, so the browser sees one origin (first-party cookies, exact-origin CSRF checks). Which paths
 * reach this function is decided by public/_routes.json; everything else is served as static assets.
 */
interface Env {
  readonly API: { fetch(request: Request): Promise<Response> };
}

export const onRequest = (context: {
  readonly request: Request;
  readonly env: Env;
}): Promise<Response> => context.env.API.fetch(context.request);
