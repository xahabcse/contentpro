import { maintenanceResponse, readSiteStatus, type StatusFetch } from '../src/edge/maintenance';

interface PagesContext {
  request: Request;
  env: {
    ASSETS: { fetch(input: Request): Promise<Response> };
    API?: { fetch(input: Request): Promise<Response> };
  };
}

// The status comes through the `API` service binding (Pages project -> contentpro-api). A plain fetch of
// content.xahabcse.me/api/... from here never reaches the Worker: a subrequest to its own zone is answered by
// Pages itself with the SPA's HTML, so the status could not be read and the site stayed online. The URL is only
// the fallback for local runs without the binding.
function statusFetcher(env: PagesContext['env'], request: Request): StatusFetch {
  const api = env.API;
  if (api !== undefined) {
    return (path) => api.fetch(new Request(`https://contentpro-api${path}`, { signal: AbortSignal.timeout(1500) }));
  }
  return (path) => fetch(new URL(path, request.url), { signal: AbortSignal.timeout(1500) });
}

// Every page of content.xahabcse.me passes here (public/_routes.json leaves
// out /assets and the favicon). While the admin has the site offline, every
// page gets the maintenance page. Otherwise the file comes from env.ASSETS,
// which, unlike a Function's own response, still applies public/_headers (CSP,
// HSTS).
export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  if (request.method === 'GET' || request.method === 'HEAD') {
    const status = await readSiteStatus(statusFetcher(env, request), env);
    if (status !== null && status.offline) return maintenanceResponse(status, request.method);
  }
  return env.ASSETS.fetch(request);
}
