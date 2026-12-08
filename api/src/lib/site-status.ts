import type { MiddlewareHandler } from "hono";
import type { AppEnv, Env } from "../env";

// Lives in RATE_LIMIT_KV, the Worker's only KV namespace, under its own key.
const KEY = "site:status";
const MEMO_MS = 15_000;
const MESSAGE_MAX = 300;
const DEFAULT_RETRY_SECONDS = 3600;
const MAX_RETRY_SECONDS = 86_400;
const OPEN_PATHS = new Set(["/", "/api/site-status"]);

export interface SiteStatus {
  offline: boolean;
  messageBn: string;
  messageEn: string;
  until: string | null;
  changedAt: string | null;
}

export type SiteStatusInput = Omit<SiteStatus, "changedAt">;

const ONLINE: SiteStatus = { offline: false, messageBn: "", messageEn: "", until: null, changedAt: null };

const memos = new WeakMap<KVNamespace, { at: number; status: SiteStatus }>();

function parseStored(raw: string | null): SiteStatus {
  if (raw === null) return ONLINE;
  try {
    const value = JSON.parse(raw) as Partial<SiteStatus>;
    if (typeof value.offline !== "boolean") return ONLINE;
    return {
      offline: value.offline,
      messageBn: typeof value.messageBn === "string" ? value.messageBn : "",
      messageEn: typeof value.messageEn === "string" ? value.messageEn : "",
      until: typeof value.until === "string" ? value.until : null,
      changedAt: typeof value.changedAt === "string" ? value.changedAt : null,
    };
  } catch {
    return ONLINE;
  }
}

/**
 * Never throws, and a KV fault reads as online: a broken flag must not take the
 * site down. Remembered 15 seconds per isolate, so the gate in front of every
 * request costs a KV read only a few times a minute.
 */
export async function readSiteStatus(env: Env, now = Date.now()): Promise<SiteStatus> {
  try {
    const memo = memos.get(env.RATE_LIMIT_KV);
    if (memo !== undefined && now - memo.at < MEMO_MS) return memo.status;
    const status = parseStored(await env.RATE_LIMIT_KV.get(KEY));
    memos.set(env.RATE_LIMIT_KV, { at: now, status });
    return status;
  } catch {
    return ONLINE;
  }
}

function readMessage(value: unknown): string | null {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length <= MESSAGE_MAX ? trimmed : null;
}

export function parseSiteStatusInput(body: unknown, now = Date.now()): SiteStatusInput | null {
  if (typeof body !== "object" || body === null) return null;
  const value = body as Record<string, unknown>;
  if (typeof value.offline !== "boolean") return null;
  const messageBn = readMessage(value.messageBn);
  const messageEn = readMessage(value.messageEn);
  if (messageBn === null || messageEn === null) return null;
  let until: string | null = null;
  if (value.until !== undefined && value.until !== null && value.until !== "") {
    if (typeof value.until !== "string") return null;
    const at = Date.parse(value.until);
    if (Number.isNaN(at) || at <= now) return null;
    until = new Date(at).toISOString();
  }
  return { offline: value.offline, messageBn, messageEn, until };
}

/** No TTL: the flag stays until the admin turns it back. One KV write per switch. */
export async function writeSiteStatus(env: Env, input: SiteStatusInput, now = Date.now()): Promise<SiteStatus> {
  const status: SiteStatus = { ...input, changedAt: new Date(now).toISOString() };
  await env.RATE_LIMIT_KV.put(KEY, JSON.stringify(status));
  memos.set(env.RATE_LIMIT_KV, { at: now, status });
  return status;
}

export function retryAfterSeconds(status: SiteStatus, now = Date.now()): number {
  if (status.until === null) return DEFAULT_RETRY_SECONDS;
  const seconds = Math.ceil((Date.parse(status.until) - now) / 1000);
  if (Number.isNaN(seconds) || seconds <= 0) return DEFAULT_RETRY_SECONDS;
  return Math.min(seconds, MAX_RETRY_SECONDS);
}

/**
 * Public app only: the AdminGateway never passes here, so the admin keeps
 * working while the site is offline.
 */
export const maintenanceGate: MiddlewareHandler<AppEnv> = async (c, next) => {
  const path = c.req.path.length > 1 ? c.req.path.replace(/\/+$/, "") : c.req.path;
  if (c.req.method === "OPTIONS" || OPEN_PATHS.has(path)) {
    await next();
    return;
  }
  const status = await readSiteStatus(c.env);
  if (!status.offline) {
    await next();
    return;
  }
  c.header("Retry-After", String(retryAfterSeconds(status)));
  c.header("Cache-Control", "no-store");
  return c.json({ code: "maintenance", messageBn: status.messageBn, messageEn: status.messageEn, until: status.until }, 503);
};
