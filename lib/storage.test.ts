import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveImageBlob, type ImageBlobResolver } from './imageBlob';
import { roundImageUrl } from './imagegenUrl';
import { SCHEMA_VERSION, type ApprovedImage, type ExportManifest, type Session, type StarRating } from './types';
import {
  buildReviewSheetHtml,
  deleteSession,
  downloadManifestBundle,
  downloadReviewSheet,
  escapeHtml,
  exportManifestToFolder,
  getActiveSessionId,
  approvedExtension,
  imageExtension,
  importSession,
  listSessions,
  loadActiveSession,
  loadSession,
  parsePastedPrompts,
  parseTaskImport,
  saveSession,
  serializeSession,
  serializeTaskImport,
  setActiveSessionId,
  slugify,
  supportsDirectoryPicker,
  TASK_IMPORT_VERSION,
} from './storage';

function makeSession(overrides: Partial<Session> = {}): Session {
  const now = '2026-06-06T00:00:00.000Z';
  return {
    id: 's1',
    name: 'Demo Site',
    tasks: [],
    refLibrary: [],
    createdAt: now,
    updatedAt: now,
    schemaVersion: SCHEMA_VERSION,
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
});

describe('save / load round-trip', () => {
  it('restores a saved session unchanged', () => {
    const session = makeSession();
    const res = saveSession(session);
    expect(res.ok).toBe(true);
    expect(loadSession(session.id)).toEqual({ status: 'ok', session });
  });

  it('indexes multiple named sessions via listSessions', () => {
    saveSession(makeSession({ id: 'a', name: 'A' }));
    saveSession(makeSession({ id: 'b', name: 'B' }));
    const ids = listSessions()
      .map((m) => m.id)
      .sort();
    expect(ids).toEqual(['a', 'b']);
  });

  it('upserts (does not duplicate) the index entry on re-save', () => {
    saveSession(makeSession({ id: 'a', name: 'First' }));
    saveSession(makeSession({ id: 'a', name: 'Renamed' }));
    const metas = listSessions();
    expect(metas).toHaveLength(1);
    expect(metas[0]!.name).toBe('Renamed');
  });

  /**
   * The index carries the bound folder (BI-047) so finding which project owns
   * one never deserializes every workspace — the reason the index exists.
   */
  it('carries the bound imagegen root on the index entry', () => {
    saveSession(makeSession({ id: 'a', name: 'A', imagegenRoot: '/Code/a/imagegen' }));
    saveSession(makeSession({ id: 'b', name: 'B' }));

    const byId = new Map(listSessions().map((m) => [m.id, m.imagegenRoot]));
    expect(byId.get('a')).toBe('/Code/a/imagegen');
    expect(byId.get('b')).toBe(null);
  });

  /**
   * `isSession` is structural, so a project written before BI-047 added the
   * field loads unchanged — which is why `SCHEMA_VERSION` did not have to move.
   */
  it('loads a session stored without the imagegen binding', () => {
    const session = makeSession({ id: 'legacy' });
    saveSession(session);
    const raw = JSON.parse(localStorage.getItem('blastimage:session:legacy')!) as Record<
      string,
      unknown
    >;
    delete raw.imagegenRoot;
    localStorage.setItem('blastimage:session:legacy', JSON.stringify(raw));

    const load = loadSession('legacy');
    expect(load.status).toBe('ok');
    expect(load.status === 'ok' && load.session.imagegenRoot).toBeUndefined();
  });
});

// Each guard reports *why* it rejected the session (BI-030.4) — collapsing them
// into one `null` is what let callers bootstrap over a stored project silently.
describe('load guards', () => {
  it('reports the stored version and the project name on schemaVersion mismatch', () => {
    const session = makeSession({ name: 'Acme Site', schemaVersion: SCHEMA_VERSION + 1 });
    saveSession(session);
    expect(loadSession(session.id)).toEqual({
      status: 'unsupported-version',
      name: 'Acme Site',
      storedVersion: SCHEMA_VERSION + 1,
    });
  });

  it('reports corrupt on unparseable stored JSON', () => {
    localStorage.setItem('blastimage:session:bad', '{ not valid json');
    expect(loadSession('bad')).toEqual({ status: 'corrupt', name: null });
  });

  it('reports corrupt (naming the project) on JSON that is not a session', () => {
    const session = makeSession({ id: 'shape', name: 'Half Written' });
    saveSession(session);
    localStorage.setItem('blastimage:session:shape', JSON.stringify({ id: 'shape' }));
    expect(loadSession('shape')).toEqual({ status: 'corrupt', name: 'Half Written' });
  });

  it('reports absent for an unknown id', () => {
    expect(loadSession('nope')).toEqual({ status: 'absent' });
  });

  it('leaves a rejected session in storage rather than clearing it', () => {
    const session = makeSession({ schemaVersion: SCHEMA_VERSION + 1 });
    saveSession(session);
    loadSession(session.id);
    expect(localStorage.getItem(`blastimage:session:${session.id}`)).not.toBeNull();
    expect(listSessions().map((m) => m.id)).toEqual([session.id]);
  });
});

describe('active-session pointer', () => {
  it('sets, gets, and loads the active session', () => {
    const session = makeSession({ id: 'active1' });
    saveSession(session);
    setActiveSessionId(session.id);
    expect(getActiveSessionId()).toBe('active1');
    expect(loadActiveSession()).toEqual({ status: 'ok', session });
  });

  it('reports absent when no active pointer is set', () => {
    expect(loadActiveSession()).toEqual({ status: 'absent' });
  });

  it('clears the active pointer when the active session is deleted', () => {
    const session = makeSession({ id: 'x' });
    saveSession(session);
    setActiveSessionId('x');
    deleteSession('x');
    expect(getActiveSessionId()).toBeNull();
    expect(listSessions()).toEqual([]);
  });
});

describe('export / import', () => {
  it('round-trips through serialize + import', () => {
    const session = makeSession();
    expect(importSession(serializeSession(session))).toEqual({ ok: true, value: session });
  });

  it('rejects non-JSON input', () => {
    expect(importSession('not json').ok).toBe(false);
  });

  it('rejects JSON that is not a session', () => {
    expect(importSession(JSON.stringify({ foo: 'bar' })).ok).toBe(false);
  });

  it('rejects a backup with an unsupported schema version', () => {
    expect(importSession(serializeSession(makeSession({ schemaVersion: 999 }))).ok).toBe(false);
  });
});

describe('parseTaskImport', () => {
  const valid = {
    version: TASK_IMPORT_VERSION,
    tasks: [
      { name: 'pressure-injuries — hero', basePrompt: 'A flat-vector body map…' },
      { name: 'pressure-relief — hero', basePrompt: '' },
    ],
  };

  it('parses a valid file into drafts', () => {
    expect(parseTaskImport(JSON.stringify(valid))).toEqual({ ok: true, value: valid.tasks });
  });

  it('trims task names', () => {
    const res = parseTaskImport(
      JSON.stringify({ version: 1, tasks: [{ name: '  Hero  ', basePrompt: 'p' }] }),
    );
    expect(res).toEqual({ ok: true, value: [{ name: 'Hero', basePrompt: 'p' }] });
  });

  it('rejects non-JSON input', () => {
    expect(parseTaskImport('not json').ok).toBe(false);
  });

  it('rejects JSON without a tasks array', () => {
    expect(parseTaskImport(JSON.stringify({ version: 1 })).ok).toBe(false);
  });

  it('rejects an unsupported version', () => {
    expect(parseTaskImport(JSON.stringify({ ...valid, version: 999 })).ok).toBe(false);
  });

  it('rejects an empty tasks array', () => {
    expect(parseTaskImport(JSON.stringify({ version: 1, tasks: [] })).ok).toBe(false);
  });

  it('rejects entries with a blank name or non-string basePrompt', () => {
    expect(
      parseTaskImport(JSON.stringify({ version: 1, tasks: [{ name: '  ', basePrompt: 'p' }] })).ok,
    ).toBe(false);
    expect(
      parseTaskImport(JSON.stringify({ version: 1, tasks: [{ name: 'Hero', basePrompt: 7 }] })).ok,
    ).toBe(false);
  });
});

describe('parsePastedPrompts', () => {
  it('splits blank-line-separated blocks into auto-named drafts', () => {
    expect(parsePastedPrompts('First prompt.\n\nSecond prompt.')).toEqual([
      { name: 'Task 1', basePrompt: 'First prompt.' },
      { name: 'Task 2', basePrompt: 'Second prompt.' },
    ]);
  });

  it('preserves inner line breaks within a block', () => {
    expect(parsePastedPrompts('A serene forest,\nsoft golden light.')).toEqual([
      { name: 'Task 1', basePrompt: 'A serene forest,\nsoft golden light.' },
    ]);
  });

  it('collapses multiple blank lines and drops empty/whitespace blocks', () => {
    expect(parsePastedPrompts('\n\n  \n\nOnly one.\n\n   \n\n')).toEqual([
      { name: 'Task 1', basePrompt: 'Only one.' },
    ]);
  });

  it('returns an empty array for blank input', () => {
    expect(parsePastedPrompts('   \n\n  ')).toEqual([]);
  });
});

describe('serializeTaskImport', () => {
  it('emits a version-1 file that round-trips through parseTaskImport', () => {
    const drafts = [
      { name: 'forest-hero', basePrompt: 'A serene forest at dawn.' },
      { name: 'bodymap-hero', basePrompt: '' },
    ];
    expect(parseTaskImport(serializeTaskImport(drafts))).toEqual({ ok: true, value: drafts });
  });
});

describe('slugify', () => {
  it('lowercases and joins alphanumeric runs with hyphens', () => {
    expect(slugify('My Website')).toBe('my-website');
    expect(slugify('  Hero / Banner #2  ')).toBe('hero-banner-2');
  });

  it('returns an empty string when nothing survives', () => {
    expect(slugify('!!!')).toBe('');
  });
});

describe('imageExtension', () => {
  it('maps known image mime types to their extensions', () => {
    expect(imageExtension('image/png')).toBe('png');
    expect(imageExtension('image/jpeg')).toBe('jpg');
    expect(imageExtension('image/webp')).toBe('webp');
  });

  it('maps the clip mime type to mp4 (BI-078.5)', () => {
    expect(imageExtension('video/mp4')).toBe('mp4');
  });

  it('names a clip mp4 whatever mime its bytes carry (BI-078.5)', () => {
    expect(approvedExtension('video', 'application/octet-stream')).toBe('mp4');
    expect(approvedExtension('image', 'image/png')).toBe('png');
  });

  it('falls back to jpg for unknown or empty mime types', () => {
    expect(imageExtension('image/tiff')).toBe('jpg');
    expect(imageExtension('')).toBe('jpg');
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Folder export — File System Access API (BI-021.2)
// ─────────────────────────────────────────────────────────────────────────

function makeManifest(approved: Array<Partial<ApprovedImage>> = []): ExportManifest {
  return {
    schemaVersion: SCHEMA_VERSION,
    sessionId: 's1',
    sessionName: 'Demo Site',
    exportedAt: '2026-06-14T00:00:00.000Z',
    approved: approved.map((a, i) => ({
      imageId: a.imageId ?? `image${i}abcdef`,
      taskId: 't1',
      taskName: a.taskName ?? 'Hero Banner',
      url: a.url ?? `https://example.test/${i}`,
      finalPrompt: 'p',
      promptHistory: [],
      refImageIds: [],
      rating: 0,
      feedback: null,
      approvedAt: '2026-06-14T00:00:00.000Z',
      mediaKind: a.mediaKind ?? 'image',
      ...(a.posterUrl !== undefined ? { posterUrl: a.posterUrl } : {}),
      ...(a.durationSeconds !== undefined ? { durationSeconds: a.durationSeconds } : {}),
    })),
    references: [],
  };
}

/** A fake directory handle that records every file closed onto it. */
function makeFakeDir() {
  const written: string[] = [];
  const dir = {
    getFileHandle: vi.fn(async (name: string) => ({
      createWritable: async () => ({
        write: async () => {},
        close: async () => {
          written.push(name);
        },
      }),
    })),
  };
  return { dir: dir as unknown as FileSystemDirectoryHandle, written };
}

/**
 * Stand-in for the linked-folder resolver these exports now take (BI-029.2).
 * Fetch-only, so the `fetch` stubs below still drive the suites; resolution of
 * `imagegen:` URLs is covered in `lib/imageBlob.test.ts`.
 */
const fetchResolver: ImageBlobResolver = async (url) => (await fetch(url)).blob();

/** A fetch stub returning an image blob of the given mime per call. */
function stubFetchOk(mime = 'image/png') {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ blob: async () => new Blob(['bytes'], { type: mime }) })),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete (window as unknown as Record<string, unknown>).showDirectoryPicker;
});

describe('supportsDirectoryPicker', () => {
  it('is true only when window.showDirectoryPicker exists', () => {
    delete (window as unknown as Record<string, unknown>).showDirectoryPicker;
    expect(supportsDirectoryPicker()).toBe(false);
    (window as unknown as Record<string, unknown>).showDirectoryPicker = () => {};
    expect(supportsDirectoryPicker()).toBe(true);
  });
});

describe('exportManifestToFolder', () => {
  it('writes manifest.json plus every approved image into the picked dir', async () => {
    const { dir, written } = makeFakeDir();
    (window as unknown as Record<string, unknown>).showDirectoryPicker = vi.fn(async () => dir);
    stubFetchOk('image/png');

    const res = await exportManifestToFolder(
      makeManifest([{ taskName: 'Hero Banner', imageId: 'aaaaaaaa1111' }, { taskName: 'About' }]),
      fetchResolver,
    );

    expect(res).toEqual({ status: 'written', images: 2, failedImages: 0 });
    expect(written).toEqual(['manifest.json', 'hero-banner-aaaaaaaa.png', 'about-image1ab.png']);
  });

  it('returns cancelled when the user dismisses the picker', async () => {
    (window as unknown as Record<string, unknown>).showDirectoryPicker = vi.fn(async () => {
      throw new DOMException('aborted', 'AbortError');
    });
    expect(await exportManifestToFolder(makeManifest([{}]), fetchResolver)).toEqual({
      status: 'cancelled',
    });
  });

  it('lands a partial bundle and reports images whose fetch failed', async () => {
    const { dir, written } = makeFakeDir();
    (window as unknown as Record<string, unknown>).showDirectoryPicker = vi.fn(async () => dir);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ blob: async () => new Blob(['x'], { type: 'image/png' }) })
      .mockRejectedValueOnce(new Error('CORS'));
    vi.stubGlobal('fetch', fetchMock);

    const res = await exportManifestToFolder(
      makeManifest([{ taskName: 'Ok' }, { taskName: 'Bad' }]),
      fetchResolver,
    );

    expect(res).toEqual({ status: 'written', images: 1, failedImages: 1 });
    expect(written).toEqual(['manifest.json', 'ok-image0ab.png']);
  });

  it('errors (does not throw) when the picker is unsupported', async () => {
    delete (window as unknown as Record<string, unknown>).showDirectoryPicker;
    const res = await exportManifestToFolder(makeManifest([{}]), fetchResolver);
    expect(res.status).toBe('error');
  });
});

describe('escapeHtml', () => {
  it('escapes the five HTML-significant characters', () => {
    expect(escapeHtml(`<a href="x" data-q='y'>5 & 6</a>`)).toBe(
      '&lt;a href=&quot;x&quot; data-q=&#39;y&#39;&gt;5 &amp; 6&lt;/a&gt;',
    );
  });

  it('leaves plain text untouched', () => {
    expect(escapeHtml('a calm forest at dawn')).toBe('a calm forest at dawn');
  });
});

describe('buildReviewSheetHtml', () => {
  it('embeds the passed data URL and renders name, stars, prompt, and approved date', () => {
    const manifest = makeManifest([{ imageId: 'img1', taskName: 'Hero Banner' }]);
    manifest.approved[0]!.finalPrompt = 'a sunlit ridge';
    manifest.approved[0]!.rating = 3;
    const html = buildReviewSheetHtml(manifest, new Map([['img1', 'data:image/png;base64,AAA']]));

    expect(html).toContain('<!doctype html>');
    expect(html).toContain('src="data:image/png;base64,AAA"');
    expect(html).toContain('Hero Banner');
    expect(html).toContain('a sunlit ridge');
    expect(html).toContain('★★★☆☆');
  });

  it('escapes free-text prompts and names so markup cannot inject', () => {
    const manifest = makeManifest([{ imageId: 'img1', taskName: '<b>x</b>' }]);
    manifest.approved[0]!.finalPrompt = '<script>alert(1)</script>';
    const html = buildReviewSheetHtml(manifest, new Map([['img1', 'data:,x']]));

    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
  });

  it('escapes src so an embedded value cannot break out of the attribute (BI-035.4)', () => {
    const manifest = makeManifest([{ imageId: 'img1' }]);
    const malicious = 'data:,x" onerror="alert(1)';
    const html = buildReviewSheetHtml(manifest, new Map([['img1', malicious]]));

    // Quotes in the value are entity-encoded so they cannot close the attribute.
    expect(html).not.toContain(`src="${malicious}"`);
    expect(html).toContain('src="data:,x&quot; onerror=&quot;alert(1)"');
  });

  it('clamps a hostile string rating so it cannot break out of the title attribute (BI-091)', () => {
    const manifest = makeManifest([{ imageId: 'img1' }]);
    const hostile = '3" onmouseover="alert(1)"><script>alert(2)</script>';
    manifest.approved[0]!.rating = hostile as unknown as StarRating;
    const html = buildReviewSheetHtml(manifest, new Map([['img1', 'data:,x']]));

    expect(html).not.toContain('onmouseover');
    expect(html).not.toContain('<script>alert(2)</script>');
    expect(html).toContain('title="0/5">☆☆☆☆☆</span>');
  });

  it.each([
    [9, 5],
    [-2, 0],
    [2.7, 2],
    [Number.NaN, 0],
    ['4', 4],
  ])('clamps rating %j to %i stars', (raw, expected) => {
    const manifest = makeManifest([{ imageId: 'img1' }]);
    manifest.approved[0]!.rating = raw as unknown as StarRating;
    const html = buildReviewSheetHtml(manifest, new Map([['img1', 'data:,x']]));

    expect(html).toContain(`title="${expected}/5">${'★'.repeat(expected)}${'☆'.repeat(5 - expected)}</span>`);
  });

  it('renders a placeholder for an image absent from the embedded map, keeping the card', () => {
    const manifest = makeManifest([{ imageId: 'img1', taskName: 'No Image' }]);
    const html = buildReviewSheetHtml(manifest, new Map());

    expect(html).toContain('image unavailable');
    expect(html).not.toContain('<img class="thumb"');
    expect(html).toContain('No Image');
  });

  it('resolves reference names from the manifest and renders prompt history', () => {
    const manifest = makeManifest([{ imageId: 'img1' }]);
    manifest.approved[0]!.refImageIds = ['r1'];
    manifest.approved[0]!.promptHistory = ['first pass', 'refined'];
    manifest.references = [
      { id: 'r1', name: 'brand-blue', dataUrl: 'data:,r', mimeType: 'image/png', addedAt: 'x' },
    ];
    const html = buildReviewSheetHtml(manifest, new Map([['img1', 'data:,x']]));

    expect(html).toContain('brand-blue');
    expect(html).toContain('prompt history (2)');
    expect(html).toContain('first pass');
    expect(html).toContain('refined');
  });

  it('labels a clip card with its length; a still gets no clip line (BI-078.5)', () => {
    const manifest = makeManifest([
      { imageId: 'clip1', mediaKind: 'video', posterUrl: 'imagegen:approved/a-002.jpg', durationSeconds: 6 },
      { imageId: 'img1' },
    ]);
    const html = buildReviewSheetHtml(manifest, new Map([['clip1', 'data:,p'], ['img1', 'data:,x']]));

    expect(html).toContain('<span class="label">clip</span>6 s</div>');
    expect(html.match(/class="label">clip</g)).toHaveLength(1);
  });

  it('omits the refs line and history block when there are none', () => {
    const html = buildReviewSheetHtml(makeManifest([{ imageId: 'img1' }]), new Map([['img1', 'data:,x']]));
    expect(html).not.toContain('class="label">refs');
    expect(html).not.toContain('prompt history');
  });
});

describe('downloadReviewSheet', () => {
  it('downloads review.html and reports images whose fetch failed', async () => {
    const created: string[] = [];
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:x'),
      revokeObjectURL: vi.fn(),
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      created.push(this.download);
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ blob: async () => new Blob(['x'], { type: 'image/png' }) })
      .mockRejectedValueOnce(new Error('CORS'));
    vi.stubGlobal('fetch', fetchMock);

    const failed = await downloadReviewSheet(
      makeManifest([{ taskName: 'Ok' }, { taskName: 'Bad' }]),
      fetchResolver,
    );

    expect(failed).toBe(1);
    expect(created).toEqual(['review.html']);
  });
});

describe('downloadManifestBundle', () => {
  it('downloads manifest.json + each approved image and reports fetch failures', async () => {
    const created: string[] = [];
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:x'),
      revokeObjectURL: vi.fn(),
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      created.push(this.download);
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ blob: async () => new Blob(['x'], { type: 'image/png' }) })
      .mockRejectedValueOnce(new Error('CORS'));
    vi.stubGlobal('fetch', fetchMock);

    const failed = await downloadManifestBundle(
      makeManifest([{ taskName: 'Ok' }, { taskName: 'Bad' }]),
      fetchResolver,
      0,
    );

    expect(failed).toBe(1);
    expect(created).toEqual(['manifest.json', 'ok-image0ab.png']);
  });

  it('spaces the clicks and revokes each object URL only later (BI-088)', async () => {
    vi.useFakeTimers();
    try {
      const { names, revoke } = captureDownloads();
      const done = downloadManifestBundle(makeImagegenManifest(), linkedResolver(), 1000);

      await vi.advanceTimersByTimeAsync(0);
      expect(names).toEqual(['manifest.json']);
      await vi.advanceTimersByTimeAsync(999);
      expect(names).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(names).toEqual(['manifest.json', 'hero-banner-aaaaaaaa.png']);
      await vi.advanceTimersByTimeAsync(1000);
      expect(await done).toBe(0);
      expect(names).toHaveLength(3);

      // The last click landed at 2000 ms; its revoke is due at 42 000 ms.
      await vi.advanceTimersByTimeAsync(39_999);
      expect(revoke).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(revoke).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────
// imagegen: URL exports (BI-029.3)
//
// The suites above drive every export through `fetchResolver`, so no test ever
// pushed an `imagegen:` URL — the custom scheme minted by the terminal review
// loop (BI-024.1) — through an export path. That blind spot is why the epic's
// bug (bare `fetch()` on an unfetchable scheme, zero images exported) shipped
// invisibly. These tests drive the *real* `resolveImageBlob` against a fake
// linked root, so a stub cannot paper over a regression in the seam.
// ─────────────────────────────────────────────────────────────────────────

/** The linked root these fixtures resolve `imagegen:` URLs against (BI-045). */
const FAKE_IMAGEGEN_ROOT = '/repo/imagegen';

/**
 * Stubs `fetch` with a fake `imagegen/` served by the file route, keyed by the
 * `path` parameter — so the export paths exercise the real `resolveImageBlob`
 * against the same URL shape `/api/imagegen/file` answers (BI-045).
 */
function serveFakeImagegen(files: Record<string, Blob>): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      // Parsed with `URLSearchParams`, not `new URL`: `captureDownloads` stubs
      // the global `URL` down to its object-URL pair, so the constructor is gone.
      const query = new URLSearchParams(input.slice(input.indexOf('?') + 1));
      const blob = files[query.get('path') ?? ''];
      return blob
        ? { ok: true, blob: async () => blob }
        : { ok: false, status: 400, blob: async () => new Blob() };
    }),
  );
}

/** The two-image adopter-mode manifest under test: one PNG, one JPEG, both on disk. */
function makeImagegenManifest(): ExportManifest {
  return makeManifest([
    { taskName: 'Hero Banner', imageId: 'aaaaaaaa1111', url: roundImageUrl(1, 'hero-01.png') },
    { taskName: 'About', url: roundImageUrl(1, 'about-02.jpg') },
  ]);
}

const IMAGEGEN_FILES = {
  'rounds/r1/hero-01.png': new Blob(['png-bytes'], { type: 'image/png' }),
  'rounds/r1/about-02.jpg': new Blob(['jpg-bytes'], { type: 'image/jpeg' }),
};

/** The production resolver, bound to a linked root — exactly what `ImagegenProvider` injects. */
function linkedResolver(files = IMAGEGEN_FILES): ImageBlobResolver {
  serveFakeImagegen(files);
  return (url) => resolveImageBlob(url, FAKE_IMAGEGEN_ROOT);
}

/** Stubs the download path and returns the filenames + blobs handed to `downloadBlob`. */
function captureDownloads() {
  const names: string[] = [];
  const blobs: Blob[] = [];
  const revoke = vi.fn();
  vi.stubGlobal('URL', {
    createObjectURL: vi.fn((blob: Blob) => {
      blobs.push(blob);
      return 'blob:x';
    }),
    revokeObjectURL: revoke,
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    names.push(this.download);
  });
  return { names, blobs, revoke };
}

describe('exports with imagegen: URLs', () => {
  it('writes every on-disk image to the picked folder without fetching', async () => {
    const { dir, written } = makeFakeDir();
    (window as unknown as Record<string, unknown>).showDirectoryPicker = vi.fn(async () => dir);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const res = await exportManifestToFolder(makeImagegenManifest(), linkedResolver());

    expect(res).toEqual({ status: 'written', images: 2, failedImages: 0 });
    // Extensions come from each blob's mime, so these names prove the bytes
    // travelled from the fake root rather than from a placeholder.
    expect(written).toEqual(['manifest.json', 'hero-banner-aaaaaaaa.png', 'about-image1ab.jpg']);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('downloads the full bundle without fetching', async () => {
    const { names } = captureDownloads();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const failed = await downloadManifestBundle(makeImagegenManifest(), linkedResolver(), 0);

    expect(failed).toBe(0);
    expect(names).toEqual(['manifest.json', 'hero-banner-aaaaaaaa.png', 'about-image1ab.jpg']);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('embeds the on-disk bytes into the review sheet', async () => {
    const { names, blobs } = captureDownloads();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const failed = await downloadReviewSheet(makeImagegenManifest(), linkedResolver());

    expect(failed).toBe(0);
    expect(names).toEqual(['review.html']);
    const html = await blobs[0]!.text();
    expect(html).toContain('src="data:image/png;base64,');
    expect(html).toContain('src="data:image/jpeg;base64,');
    expect(html).not.toContain('image unavailable');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('exports an approved clip as .mp4 and embeds its poster in the sheet (BI-078.5)', async () => {
    const files = {
      ...IMAGEGEN_FILES,
      'rounds/r2/hero-001.mp4': new Blob(['mp4-bytes'], { type: 'video/mp4' }),
    };
    const manifest = makeManifest([
      {
        taskName: 'Hero Banner',
        imageId: 'cccccccc3333',
        url: roundImageUrl(2, 'hero-001.mp4'),
        mediaKind: 'video',
        posterUrl: roundImageUrl(1, 'hero-01.png'),
        durationSeconds: 6,
      },
      { taskName: 'No Poster', imageId: 'dddddddd4444', url: roundImageUrl(2, 'hero-001.mp4'), mediaKind: 'video' },
    ]);

    const { names, blobs } = captureDownloads();
    expect(await downloadManifestBundle(manifest, linkedResolver(files), 0)).toBe(0);
    expect(names).toEqual(['manifest.json', 'hero-banner-cccccccc.mp4', 'no-poster-dddddddd.mp4']);
    expect(await blobs[1]!.text()).toBe('mp4-bytes');

    // The poster-less clip has nothing an <img> can show: counted, placeholder.
    expect(await downloadReviewSheet(manifest, linkedResolver(files))).toBe(1);
    expect(names[3]).toBe('review.html');
    const html = await blobs[3]!.text();
    expect(html).toContain('src="data:image/png;base64,');
    expect(html).not.toContain('data:video/mp4');
    expect(html).toContain('image unavailable');
  });

  it('counts every image as failed when the resolver cannot read the scheme', async () => {
    // Pins the pre-BI-029.2 behaviour: a resolver that only knows `fetch` fails
    // every image of this manifest, which is what made the bug invisible.
    const { dir, written } = makeFakeDir();
    (window as unknown as Record<string, unknown>).showDirectoryPicker = vi.fn(async () => dir);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );

    const res = await exportManifestToFolder(makeImagegenManifest(), fetchResolver);

    expect(res).toEqual({ status: 'written', images: 0, failedImages: 2 });
    expect(written).toEqual(['manifest.json']);
  });

  it('degrades to counted failures when no folder is linked', async () => {
    const { dir, written } = makeFakeDir();
    (window as unknown as Record<string, unknown>).showDirectoryPicker = vi.fn(async () => dir);
    const unlinkedResolver: ImageBlobResolver = (url) => resolveImageBlob(url, null);

    const res = await exportManifestToFolder(makeImagegenManifest(), unlinkedResolver);

    expect(res).toEqual({ status: 'written', images: 0, failedImages: 2 });
    expect(written).toEqual(['manifest.json']);
  });

  it('still lands the review sheet when no folder is linked', async () => {
    const { names, blobs } = captureDownloads();
    const unlinkedResolver: ImageBlobResolver = (url) => resolveImageBlob(url, null);

    const failed = await downloadReviewSheet(makeImagegenManifest(), unlinkedResolver);

    expect(failed).toBe(2);
    expect(names).toEqual(['review.html']);
    expect(await blobs[0]!.text()).toContain('image unavailable');
  });
});
