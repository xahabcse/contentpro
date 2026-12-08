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
const DEFAULT_BN = 'সাইটে রক্ষণাবেক্ষণের কাজ চলছে। একটু পরে আবার আসুন।';
const DEFAULT_EN = 'We are doing some maintenance. Please check back soon.';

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

function dhakaTime(until: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Dhaka', dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' }).format(new Date(until));
}

export function maintenancePage(status: SiteStatus): string {
  const bn = escapeHtml(status.messageBn !== '' ? status.messageBn : DEFAULT_BN);
  const en = escapeHtml(status.messageEn !== '' ? status.messageEn : DEFAULT_EN);
  const until =
    status.until === null || Number.isNaN(Date.parse(status.until))
      ? ''
      : `<p class="until"><span lang="bn">ফিরব আনুমানিক ${escapeHtml(dhakaTime(status.until, 'bn-BD'))}</span><span lang="en">Expected back ${escapeHtml(dhakaTime(status.until, 'en-GB'))} (Dhaka)</span></p>`;

  return `<!doctype html>
<html lang="bn">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="300">
<title>রক্ষণাবেক্ষণ চলছে · Cardstock</title>
<style>
:root{--bg:#e9eeea;--card:rgba(255,255,255,.82);--ink:#182725;--muted:#566460;--brand:#f2b705;--brand-strong:#855d00;--line:rgba(24,39,37,.13)}
@media (prefers-color-scheme:dark){:root{--bg:#0f1716;--card:rgba(24,36,34,.86);--ink:#eef3ef;--muted:#a7b5b0;--brand-strong:#f2b705;--line:rgba(238,243,239,.14)}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px 16px;background:radial-gradient(circle at 80% 0%,rgba(242,183,5,.18),transparent 55%),var(--bg);color:var(--ink);font-family:"Space Grotesk","Noto Sans Bengali","Segoe UI",system-ui,sans-serif}
main{width:100%;max-width:520px;background:var(--card);border:1px solid var(--line);border-radius:20px;padding:32px 28px;text-align:center;box-shadow:0 20px 48px rgba(30,48,44,.12)}
.mark{width:56px;height:56px;margin:0 auto 18px;border-radius:16px;display:grid;place-items:center;background:var(--brand);color:#1b160e}
.brand{font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:var(--brand-strong);margin:0 0 6px;font-weight:600}
h1{font-size:22px;line-height:1.35;margin:0 0 14px}
h1 span{display:block}
h1 span[lang=en]{font-size:17px;font-weight:500;color:var(--muted);margin-top:4px}
p{margin:0 0 10px;line-height:1.6}
p span{display:block}
p span[lang=en]{color:var(--muted);font-size:15px}
.until{margin-top:18px;padding-top:16px;border-top:1px solid var(--line);font-size:15px}
</style>
</head>
<body>
<main>
<div class="mark" aria-hidden="true"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg></div>
<p class="brand">Cardstock</p>
<h1><span lang="bn">রক্ষণাবেক্ষণ চলছে</span><span lang="en">Down for maintenance</span></h1>
<p><span lang="bn">${bn}</span><span lang="en">${en}</span></p>
${until}
</main>
</body>
</html>`;
}

/**
 * 503 with Retry-After tells search engines the outage is temporary. _headers
 * does not reach a Function's own response, so the security headers are set here.
 */
export function maintenanceResponse(status: SiteStatus, method: string, now = Date.now()): Response {
  return new Response(method === 'HEAD' ? null : maintenancePage(status), {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Retry-After': String(retryAfterSeconds(status.until, now)),
      'X-Robots-Tag': 'noindex',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    },
  });
}
