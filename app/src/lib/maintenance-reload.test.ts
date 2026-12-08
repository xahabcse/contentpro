// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installMaintenanceReload } from './maintenance-reload';

afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});

function fakeWindow(answer: Response) {
  const reload = vi.fn();
  const target = { fetch: async () => answer.clone(), location: { reload } } as unknown as Window;
  installMaintenanceReload(target);
  return { target, reload };
}

describe('maintenance reload', () => {
  it('reloads once on a 503 maintenance answer, and not again within a minute', async () => {
    const { target, reload } = fakeWindow(Response.json({ code: 'maintenance' }, { status: 503 }));

    const first = await target.fetch('/api/profile');
    await target.fetch('/api/profile');

    expect(first.status).toBe(503);
    expect(await first.json()).toEqual({ code: 'maintenance' });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('leaves every other answer alone', async () => {
    for (const answer of [Response.json({ error: 'INTERNAL_ERROR' }, { status: 503 }), new Response('down', { status: 503 }), Response.json({ ok: true })]) {
      const { target, reload } = fakeWindow(answer);
      await target.fetch('/api/profile');
      expect(reload).not.toHaveBeenCalled();
    }
  });
});
