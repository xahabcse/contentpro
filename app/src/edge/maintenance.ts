// The site-status check for the Pages middleware (functions/_middleware.ts). It
// lives under src so tsc and vitest cover it; the Pages build bundles it.

export interface SiteStatus {
  offline: boolean;
  messageBn: string;
  messageEn: string;
  until: string | null;
}

export type StatusFetch = (path: string) => Promise<Response>;

const MEMO_MS = 15_000;
const DEFAULT_RETRY_SECONDS = 3600;
const MAX_RETRY_SECONDS = 86_400;
const DEFAULT_MESSAGE = 'We are carrying out planned maintenance to improve the site. Everything will be back online soon.';

const memos = new WeakMap<object, { at: number; status: SiteStatus | null }>();

function isSiteStatus(value: unknown): value is SiteStatus {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<SiteStatus>;
  return (
    typeof candidate.offline === 'boolean' &&
    typeof candidate.messageBn === 'string' &&
    typeof candidate.messageEn === 'string' &&
    (candidate.until === null || typeof candidate.until === 'string')
  );
}

/**
 * Remembered 15 seconds per isolate (keyed on its env), failures too. Any
 * failure reads as online: a slow or broken API must never put the maintenance
 * page in front of people.
 */
export async function readSiteStatus(fetchStatus: StatusFetch, isolateKey: object, now = Date.now()): Promise<SiteStatus | null> {
  const memo = memos.get(isolateKey);
  if (memo !== undefined && now - memo.at < MEMO_MS) return memo.status;
  let status: SiteStatus | null = null;
  try {
    const response = await fetchStatus('/api/site-status');
    if (response.ok) {
      const body: unknown = await response.json();
      status = isSiteStatus(body) ? body : null;
    } else {
      await response.body?.cancel();
    }
  } catch {
    status = null;
  }
  memos.set(isolateKey, { at: now, status });
  return status;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function retryAfterSeconds(until: string | null, now: number): number {
  if (until === null) return DEFAULT_RETRY_SECONDS;
  const seconds = Math.ceil((Date.parse(until) - now) / 1000);
  if (Number.isNaN(seconds) || seconds <= 0) return DEFAULT_RETRY_SECONDS;
  return Math.min(seconds, MAX_RETRY_SECONDS);
}

function dhakaTime(until: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' }).format(new Date(until));
}

/** One page for every screen size: it scales from a 320px phone to a desktop on its own. */
export function maintenancePage(status: SiteStatus): string {
  const message = escapeHtml(status.messageEn !== '' ? status.messageEn : DEFAULT_MESSAGE);
  const until =
    status.until === null || Number.isNaN(Date.parse(status.until))
      ? ''
      : `<p class="until">Expected to be back by <strong>${escapeHtml(dhakaTime(status.until))}</strong> (Dhaka time).</p>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="300">
<title>Scheduled maintenance · Cardstock</title>
<style>
:root{--bg:#f4f5f2;--card:#ffffff;--ink:#182725;--muted:#46524f;--soft:#66726e;--line:#e2e6e3;--accent:#f2b705;--accent-ink:#855d00;--tint:#fbf4dc}
@media (prefers-color-scheme:dark){:root{--bg:#0f1716;--card:#172220;--ink:#eef3ef;--muted:#bac7c2;--soft:#93a39e;--line:#26332f;--accent:#f2b705;--accent-ink:#f5c842;--tint:#2b2614}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:24px 16px;background:var(--bg);color:var(--ink);font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
main{width:100%;max-width:560px;background:var(--card);border:1px solid var(--line);border-top:4px solid var(--accent);border-radius:12px;padding:40px 36px;box-shadow:0 1px 2px rgba(24,39,37,.04),0 12px 32px rgba(24,39,37,.08)}
.brand{display:flex;align-items:center;gap:10px;margin:0 0 28px;font-size:15px;font-weight:600;color:var(--ink)}
.brand i{width:10px;height:10px;border-radius:50%;background:var(--accent)}
.eyebrow{margin:0 0 8px;font-size:12px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--accent-ink)}
h1{margin:0 0 14px;font-size:28px;line-height:1.25;letter-spacing:-.01em}
p{margin:0 0 12px;color:var(--muted)}
.until{margin:24px 0 0;padding:14px 16px;border-radius:8px;background:var(--tint);color:var(--ink);font-size:15px}
.foot{margin:28px 0 0;padding-top:18px;border-top:1px solid var(--line);font-size:14px;color:var(--soft)}
@media (max-width:480px){main{padding:28px 20px;border-radius:10px}h1{font-size:23px}.brand{margin-bottom:22px}}
</style>
</head>
<body>
<main>
<div class="brand"><i aria-hidden="true"></i>Cardstock</div>
<p class="eyebrow">Scheduled maintenance</p>
<h1>We&#39;ll be back shortly</h1>
<p>${message}</p>
${until}
<p class="foot">Thank you for your patience.</p>
</main>
</body>
</html>`;
}

/**
 * 503 with Retry-After tells search engines the outage is temporary. _headers
 * does not reach a Function's own response, so the security headers are set
 * here, and neither the browser nor Cloudflare's edge may keep it.
 */
export function maintenanceResponse(status: SiteStatus, method: string, now = Date.now()): Response {
  return new Response(method === 'HEAD' ? null : maintenancePage(status), {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Cloudflare-CDN-Cache-Control': 'no-store',
      'X-Site-Status': 'maintenance',
      'Retry-After': String(retryAfterSeconds(status.until, now)),
      'X-Robots-Tag': 'noindex',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    },
  });
}
