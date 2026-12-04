import { expect, test } from '@playwright/test';

/**
 * Framing policy (BI-092). `next.config.ts` `headers()` must send both headers
 * on every path: the page, and an API route (the guard's same-origin checks
 * trust whatever page is framing the app, so the app must refuse to be framed).
 * A 4xx still carries them, so the API case needs no linked root.
 */
for (const path of ['/', '/api/imagegen/browse']) {
  test(`${path} refuses to be framed`, async ({ request }) => {
    const res = await request.get(path);
    expect(res.headers()['x-frame-options']).toBe('DENY');
    expect(res.headers()['content-security-policy']).toBe("frame-ancestors 'none'");
  });
}
