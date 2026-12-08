const STAMP_KEY = 'cs-maintenance-reload';
const MIN_GAP_MS = 60_000;

function reloadAtMostOncePerMinute(reload: () => void): void {
  try {
    const last = Number(sessionStorage.getItem(STAMP_KEY) ?? '0');
    if (Date.now() - last < MIN_GAP_MS) return;
    sessionStorage.setItem(STAMP_KEY, String(Date.now()));
  } catch {
    return;
  }
  reload();
}

async function isMaintenance(response: Response): Promise<boolean> {
  if (response.status !== 503) return false;
  try {
    const body = (await response.clone().json()) as { code?: unknown };
    return body.code === 'maintenance';
  } catch {
    return false;
  }
}

/**
 * When the admin takes the site offline, an open tab gets 503 "maintenance"
 * from the API and reloads into the maintenance page. At most once a minute:
 * right after the switch the API can answer 503 while the Pages middleware
 * still remembers the site as online, and that must not become a reload loop.
 * The editor's autosave flushes on unload, so a reload loses no edits.
 */
export function installMaintenanceReload(target: Window = window): void {
  const originalFetch = target.fetch.bind(target);
  target.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await originalFetch(input, init);
    if (await isMaintenance(response)) {
      reloadAtMostOncePerMinute(() => target.location.reload());
    }
    return response;
  };
}
