import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequest } from '../../functions/_middleware';
import { maintenancePage, readSiteStatus, type SiteStatus } from './maintenance';

const OFFLINE: SiteStatus = { offline: true, messageBn: '', messageEn: 'Moving to a new server.', until: null };

afterEach(() => vi.unstubAllGlobals());

function assets() {
  const seen: string[] = [];
  return {
    seen,
    fetch: async (request: Request) => {
      seen.push(new URL(request.url).pathname);
      return new Response('<!doctype html><div id="root"></div>', { headers: { 'content-type': 'text/html', 'content-security-policy': "default-src 'self'" } });
    },
  };
}

function stubStatus(answer: SiteStatus | 'down') {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    expect(new URL(url).pathname).toBe('/api/site-status');
    return answer === 'down' ? new Response('down', { status: 503 }) : Response.json(answer);
  });
}

function visit(path: string, ASSETS = assets(), method = 'GET') {
  return onRequest({ request: new Request(`https://content.xahabcse.me${path}`, { method }), env: { ASSETS } });
}

describe('maintenance middleware', () => {
  it('answers every page with the 503 maintenance page while the site is offline', async () => {
    stubStatus(OFFLINE);
    const ASSETS = assets();

    for (const path of ['/', '/editor/abc', '/login', '/admin']) {
      const response = await visit(path, ASSETS);
      expect(response.status, path).toBe(503);
      expect(response.headers.get('retry-after'), path).toBe('3600');
      expect(response.headers.get('cache-control'), path).toBe('no-store');
      expect(response.headers.get('x-frame-options'), path).toBe('DENY');
      expect(response.headers.get('cloudflare-cdn-cache-control'), path).toBe('no-store');
      expect(response.headers.get('x-site-status'), path).toBe('maintenance');
      const html = await response.text();
      expect(html, path).toContain('Scheduled maintenance');
      expect(html, path).toContain('Moving to a new server.');
    }
    expect(ASSETS.seen).toEqual([]);
  });

  it('serves the app from ASSETS, which keeps _headers, when online or when the status cannot be read', async () => {
    for (const answer of [{ ...OFFLINE, offline: false }, 'down'] as const) {
      stubStatus(answer);
      const ASSETS = assets();
      const response = await visit('/editor/abc', ASSETS);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-security-policy')).toBe("default-src 'self'");
      expect(ASSETS.seen).toEqual(['/editor/abc']);
    }
  });

  it('asks the API through the service binding when the Pages project has one, never by a same-zone URL', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('a same-zone fetch never reaches the Worker');
    });
    const asked: string[] = [];
    const API = {
      fetch: async (request: Request) => {
        asked.push(new URL(request.url).pathname);
        return Response.json(OFFLINE);
      },
    };

    const response = await onRequest({ request: new Request('https://content.xahabcse.me/editor/abc'), env: { ASSETS: assets(), API } });

    expect(response.status).toBe(503);
    expect(asked).toEqual(['/api/site-status']);
  });

  it('lets other methods through without asking for the status', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('should not be called');
    });
    const ASSETS = assets();

    expect((await visit('/', ASSETS, 'POST')).status).toBe(200);
  });

  it('asks at most once in fifteen seconds per isolate', async () => {
    const calls: string[] = [];
    const fetchStatus = async (path: string) => {
      calls.push(path);
      return Response.json(OFFLINE);
    };
    const key = {};

    await readSiteStatus(fetchStatus, key, 1_000);
    await readSiteStatus(fetchStatus, key, 10_000);
    await readSiteStatus(fetchStatus, key, 17_000);

    expect(calls).toHaveLength(2);
  });

  it('shows only English: the admin message escaped, or the default, and the return time in Dhaka time', () => {
    const html = maintenancePage({ offline: true, messageBn: 'বাংলা', messageEn: '<i>a & b</i>', until: '2026-12-08T12:00:00.000Z' });
    const plain = maintenancePage({ offline: true, messageBn: '', messageEn: '', until: null });

    expect(html).toContain('&lt;i&gt;a &amp; b&lt;/i&gt;');
    expect(html).not.toContain('বাংলা');
    expect(html).toContain('18:00</strong> (Dhaka time)');
    expect(plain).toContain('We are carrying out planned maintenance');
    expect(plain).not.toContain('Expected to be back');
  });
});
