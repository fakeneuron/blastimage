import { afterEach, describe, expect, it, vi } from 'vitest';

import { resolveImageBlob } from './imageBlob';

const ROOT = '/repo/imagegen';

/**
 * Stubs `fetch` with a fake `imagegen/` served by the file route, keyed by the
 * `path` parameter — the shape `/api/imagegen/file` actually answers with.
 */
function stubImagegenServer(files: Record<string, Blob>) {
  const requested: string[] = [];
  const fetchMock = vi.fn(async (input: string) => {
    requested.push(input);
    const params = new URL(input, 'http://localhost:3003').searchParams;
    const blob = files[params.get('path') ?? ''];
    return blob
      ? { ok: true, blob: async () => blob }
      : { ok: false, status: 400, blob: async () => new Blob() };
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, requested };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('resolveImageBlob', () => {
  it('fetches non-imagegen URLs', async () => {
    const blob = new Blob(['remote'], { type: 'image/png' });
    const fetchMock = vi.fn(async () => ({ ok: true, blob: async () => blob }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await resolveImageBlob('https://example.test/0', null)).toBe(blob);
    expect(fetchMock).toHaveBeenCalledWith('https://example.test/0');
  });

  it('rejects a non-imagegen URL whose response is not OK', async () => {
    const errorPage = new Blob(['<html>404</html>'], { type: 'text/html' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 404, blob: async () => errorPage })),
    );

    await expect(resolveImageBlob('https://example.test/expired', null)).rejects.toThrow(
      'Could not fetch remote image (HTTP 404).',
    );
  });

  it('rejects a remote 200 response whose body is not an image or video', async () => {
    const expiredPage = new Blob(['<html>link expired</html>'], { type: 'text/html' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, blob: async () => expiredPage })),
    );

    await expect(resolveImageBlob('https://example.test/expired', null)).rejects.toThrow(
      'Remote URL did not return an image or video (text/html).',
    );
  });

  it('rejects a remote response with an empty content type', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, blob: async () => new Blob(['x']) })),
    );

    await expect(resolveImageBlob('https://example.test/untyped', null)).rejects.toThrow(
      'Remote URL did not return an image or video (untyped).',
    );
  });

  it('does not type-check an inline data: URL', async () => {
    const untyped = new Blob(['x'], { type: 'text/plain' });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, blob: async () => untyped })));

    expect(await resolveImageBlob('data:;base64,eA==', null)).toBe(untyped);
  });

  it('does not type-check a typeless same-origin blob: URL', async () => {
    const typeless = new Blob(['x']);
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, blob: async () => typeless })));

    expect(await resolveImageBlob('blob:http://127.0.0.1:3003/1a2b', null)).toBe(typeless);
  });

  it('accepts a remote video response', async () => {
    const clip = new Blob(['mp4'], { type: 'video/mp4' });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, blob: async () => clip })));

    expect(await resolveImageBlob('https://example.test/clip', null)).toBe(clip);
  });

  it('reads imagegen: URLs through the file route under the linked root', async () => {
    const onDisk = new Blob(['bytes'], { type: 'image/png' });
    const { requested } = stubImagegenServer({ 'rounds/r3/hero-01.png': onDisk });

    const resolved = await resolveImageBlob('imagegen:rounds/r3/hero-01.png', ROOT);

    expect(resolved).toBe(onDisk);
    const url = new URL(requested[0]!, 'http://localhost:3003');
    expect(url.pathname).toBe('/api/imagegen/file');
    expect(url.searchParams.get('root')).toBe(ROOT);
    expect(url.searchParams.get('path')).toBe('rounds/r3/hero-01.png');
  });

  it('rejects an imagegen: URL when no folder is linked', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(resolveImageBlob('imagegen:rounds/r3/hero-01.png', null)).rejects.toThrow(
      /Link your imagegen folder/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects when the linked root has no such file', async () => {
    stubImagegenServer({});

    await expect(resolveImageBlob('imagegen:rounds/r9/missing.png', ROOT)).rejects.toThrow(
      /Could not read rounds\/r9\/missing\.png/,
    );
  });
});
