import { maintenanceResponse, readSiteStatus } from '../src/edge/maintenance';

interface PagesContext {
  request: Request;
  env: { ASSETS: { fetch(input: Request): Promise<Response> } };
}

// Every page of content.xahabcse.me passes here (public/_routes.json leaves
// out /assets and the favicon). While the admin has the site offline, every
// page gets the maintenance page. Otherwise the file comes from env.ASSETS,
// which, unlike a Function's own response, still applies public/_headers (CSP,
// HSTS).
export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  if (request.method === 'GET' || request.method === 'HEAD') {
    const status = await readSiteStatus(
      (path) => fetch(new URL(path, request.url), { signal: AbortSignal.timeout(1500) }),
      env,
    );
    if (status !== null && status.offline) return maintenanceResponse(status, request.method);
  }
  return env.ASSETS.fetch(request);
}
