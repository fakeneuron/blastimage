/**
 * useWorkspace race-fix tests (CORE-001.2; async-seam update BI-022.3).
 *
 * generate() awaits the provider and then commits the batch; these tests pin
 * the post-await reconciliation: commits that land *during* the await must
 * survive (same session), and a mid-generate session switch must persist the
 * batch into the originating stored session without flipping the UI back.
 *
 * The provider seam is the real one — a deferred globalThis.__grokImagineProvider
 * — so the await window is held open deterministically.
 *
 * Since BI-022.3 the persistence seam is async: the mount-time load resolves a
 * tick after render (tests wait for `ready`), and mutators commit optimistically
 * then persist in the background (so `act` is async to flush those microtasks).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

import { useWorkspace } from './useWorkspace';
import type { ImagegenApi } from './ImagegenContext';
import { ROUND_BATCH_SCHEMA_VERSION, type RoundBatch } from './roundBatch';
import type { RoundSelectionTask } from './roundSelection';
import { persistence } from './persistence';
import { loadSession } from './storage';
import { newRefImage } from './workspace';
import { SCHEMA_VERSION, UNLINKED_FOLDER_MESSAGE, type Session } from './types';
import type { LinkOutcome } from './useWorkspace';

/** Installs a provider gated on a promise; `release()` lets the batch resolve. */
function installDeferredProvider(): { release: () => void } {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  globalThis.__grokImagineProvider = async (req) => {
    await gate;
    return Array.from({ length: req.batchSize }, (_, i) => ({
      url: `data:image/png;base64,candidate-${i}`,
      prompt: req.prompt,
    }));
  };
  return { release };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  globalThis.__grokImagineProvider = undefined;
  cleanup();
});

describe('generate() post-await reconciliation', () => {
  it('does not drop a commit that lands during the await (same session)', async () => {
    const { result } = renderHook(() => useWorkspace());
    await waitFor(() => expect(result.current.ready).toBe(true));

    await act(async () => result.current.addTask('Hero'));
    const taskId = result.current.activeTaskId!;
    await act(async () => result.current.setTaskPrompt(taskId, 'a hero image'));

    const { release } = installDeferredProvider();
    let generation!: Promise<void>;
    act(() => {
      generation = result.current.generate(taskId);
    });

    // A concurrent edit commits while the batch is still generating.
    await act(async () => result.current.renameTask(taskId, 'Hero renamed'));

    release();
    await act(async () => {
      await generation;
    });

    const task = result.current.session!.tasks.find((t) => t.id === taskId)!;
    expect(task.name).toBe('Hero renamed'); // pre-fix: reverted to 'Hero'
    expect(task.iterations).toHaveLength(1);
    expect(task.iterations[0]!.images).toHaveLength(4);
  });

  it('persists the batch to the originating stored session on a mid-generate switch', async () => {
    const { result } = renderHook(() => useWorkspace());
    await waitFor(() => expect(result.current.ready).toBe(true));

    const originId = result.current.session!.id;
    await act(async () => result.current.addTask('Hero'));
    const taskId = result.current.activeTaskId!;
    await act(async () => result.current.setTaskPrompt(taskId, 'a hero image'));

    const { release } = installDeferredProvider();
    let generation!: Promise<void>;
    act(() => {
      generation = result.current.generate(taskId);
    });

    // The user switches to a fresh session while the batch is generating.
    await act(async () => result.current.createSession('Other Site'));

    release();
    await act(async () => {
      await generation;
    });

    // UI stays on the new session — no flip back, no foreign iteration.
    expect(result.current.session!.name).toBe('Other Site');
    expect(result.current.session!.tasks).toHaveLength(0);

    // The batch landed in the originating session in storage.
    await waitFor(() => {
      const loaded = loadSession(originId);
      expect(loaded.status).toBe('ok');
      const origin = (loaded as { status: 'ok'; session: Session }).session;
      const task = origin.tasks.find((t) => t.id === taskId)!;
      expect(task.iterations).toHaveLength(1);
      expect(task.iterations[0]!.images).toHaveLength(4);
    });
  });
});

describe('generateAll() (BI-015)', () => {
  it('fires only eligible tasks and lands every concurrent batch', async () => {
    const { result } = renderHook(() => useWorkspace());
    await waitFor(() => expect(result.current.ready).toBe(true));

    await act(async () => result.current.addTask('Hero'));
    const heroId = result.current.activeTaskId!;
    await act(async () => result.current.setTaskPrompt(heroId, 'a hero image'));
    await act(async () => result.current.addTask('About'));
    const aboutId = result.current.activeTaskId!;
    await act(async () => result.current.setTaskPrompt(aboutId, 'an about photo'));
    await act(async () => result.current.addTask('Empty')); // ineligible — no prompt, no refs
    const emptyId = result.current.activeTaskId!;

    const { release } = installDeferredProvider();
    let fired!: string[];
    act(() => {
      fired = result.current.generateAll();
    });
    expect(fired).toEqual([heroId, aboutId]);
    expect(result.current.generatingTaskIds).toEqual([heroId, aboutId]);

    release();
    await waitFor(() => expect(result.current.generatingTaskIds).toHaveLength(0));

    // Both batches resolved in the same release tick; neither commit dropped
    // the other (commit() keeps sessionRef current synchronously).
    const tasks = result.current.session!.tasks;
    for (const id of [heroId, aboutId]) {
      const task = tasks.find((t) => t.id === id)!;
      expect(task.iterations).toHaveLength(1);
      expect(task.iterations[0]!.images).toHaveLength(4);
    }
    expect(tasks.find((t) => t.id === emptyId)!.iterations).toHaveLength(0);
  });

  it('a failing task does not block the others', async () => {
    const { result } = renderHook(() => useWorkspace());
    await waitFor(() => expect(result.current.ready).toBe(true));

    await act(async () => result.current.addTask('Good'));
    const goodId = result.current.activeTaskId!;
    await act(async () => result.current.setTaskPrompt(goodId, 'a good image'));
    await act(async () => result.current.addTask('Bad'));
    const badId = result.current.activeTaskId!;
    await act(async () => result.current.setTaskPrompt(badId, 'bad'));

    globalThis.__grokImagineProvider = async (req) => {
      if (req.prompt === 'bad') throw new Error('boom');
      return Array.from({ length: req.batchSize }, (_, i) => ({
        url: `data:image/png;base64,candidate-${i}`,
        prompt: req.prompt,
      }));
    };

    act(() => {
      result.current.generateAll();
    });
    await waitFor(() => expect(result.current.generatingTaskIds).toHaveLength(0));

    const tasks = result.current.session!.tasks;
    expect(tasks.find((t) => t.id === goodId)!.iterations).toHaveLength(1);
    expect(tasks.find((t) => t.id === badId)!.iterations).toHaveLength(0);
    // The thrown message is surfaced verbatim, not collapsed into a fixed
    // sentence (BI-031.2).
    expect(result.current.error).toBe('boom');
  });
});

describe('exportToFolder() download fallback (BI-088)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('ignores a second click while the staggered downloads are still running', async () => {
    const { result } = renderHook(() => useWorkspace());
    await waitFor(() => expect(result.current.ready).toBe(true));
    const clicked: string[] = [];
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(this.download);
    });

    await act(async () => {
      await Promise.all([result.current.exportToFolder(), result.current.exportToFolder()]);
    });

    expect(clicked).toEqual(['manifest.json']);
  });
});

describe('exportToFolder() busy state and project switch (BI-089)', () => {
  const STAMP = '2026-06-16T00:00:00.000Z';
  // One approved image whose bytes can't be fetched, so a finished export has an error to report.
  const backup = {
    id: 'export-sess',
    name: 'Export Site',
    schemaVersion: SCHEMA_VERSION,
    createdAt: STAMP,
    updatedAt: STAMP,
    refLibrary: [],
    tasks: [
      {
        id: 'export-task',
        name: 'Hero',
        basePrompt: 'a hero',
        activeRefImageIds: [],
        createdAt: STAMP,
        updatedAt: STAMP,
        iterations: [
          {
            id: 'export-iter',
            index: 0,
            prompt: 'a hero',
            refImageIds: [],
            primaryRefImageId: null,
            createdAt: STAMP,
            images: [
              {
                id: 'export-img',
                url: 'data:image/png;base64,gone',
                prompt: 'a hero',
                status: 'ready',
                decision: 'approved',
                rating: 0,
                feedback: null,
                createdAt: STAMP,
              },
            ],
          },
        ],
      },
    ],
  };

  /**
   * Opens the backup and starts a Folder export held at its first await: the
   * picker when `picker` is set, else the one image fetch behind the download
   * fallback. `settle` releases it as a failure or, for the fallback, a success.
   */
  async function startHeldExport({ picker = false } = {}) {
    const hook = renderHook(() => useWorkspace());
    await waitFor(() => expect(hook.result.current.ready).toBe(true));
    await act(async () => hook.result.current.importSessionBackup(JSON.stringify(backup)));
    let settle!: (outcome: 'fail' | 'ok') => void;
    const gate = new Promise<Response>((resolve, reject) => {
      settle = (outcome) =>
        outcome === 'fail'
          ? reject(new Error('gone'))
          : resolve({ blob: async () => new Blob(['bytes']) } as Response);
    });
    if (picker) vi.stubGlobal('showDirectoryPicker', vi.fn(() => gate));
    else vi.stubGlobal('fetch', vi.fn(() => gate));
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    let done!: Promise<void>;
    await act(async () => {
      done = hook.result.current.exportToFolder();
    });
    return { ...hook, settle, done };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reports folderExporting while the fallback runs, and clears it after', async () => {
    const { result, settle, done } = await startHeldExport();
    expect(result.current.folderExporting).toBe(true);

    await act(async () => {
      settle('fail');
      await done;
    });

    expect(result.current.folderExporting).toBe(false);
    // Same project still open: its shortfall message lands.
    expect(result.current.error).toMatch(/0 of 1 images; 1 could not be fetched/);
  });

  it.each([
    { name: 'a fallback shortfall', picker: false, outcome: 'fail' as const },
    { name: 'a clean fallback finish', picker: false, outcome: 'ok' as const },
    { name: 'a picker error', picker: true, outcome: 'fail' as const },
  ])('leaves the open project\'s error alone after $name mid-export', async ({ picker, outcome }) => {
    const { result, settle, done } = await startHeldExport({ picker });

    await act(async () => result.current.createSession('Other'));
    expect(result.current.session!.name).toBe('Other');
    // Give the project the user switched to an error of its own.
    await act(async () => result.current.importSessionBackup('not json'));
    const own = result.current.error;
    expect(own).toBeTruthy();

    await act(async () => {
      settle(outcome);
      await done;
    });

    expect(result.current.folderExporting).toBe(false);
    expect(result.current.error).toBe(own);
  });
});

describe('generationAvailable (BI-031.2)', () => {
  it('is false while no Grok Imagine bridge is installed', async () => {
    const { result } = renderHook(() => useWorkspace());
    await waitFor(() => expect(result.current.ready).toBe(true));

    expect(result.current.generationAvailable).toBe(false);
  });

  it('flips true when the bridge is installed after mount', async () => {
    const { result } = renderHook(() => useWorkspace());
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.generationAvailable).toBe(false);

    // The agent installs the bridge mid-session (BI-013 installs it before
    // triggering generate); the hook re-probes on a 1.5s interval, so allow
    // more than one probe period here.
    installDeferredProvider();
    await waitFor(() => expect(result.current.generationAvailable).toBe(true), { timeout: 4000 });
  });
});

describe('importSessionBackup() (BI-022.7)', () => {
  it('lands a backup as a fresh active session (new ids) with its tasks', async () => {
    const { result } = renderHook(() => useWorkspace());
    await waitFor(() => expect(result.current.ready).toBe(true));

    const backup = {
      id: 'backup-sess-1',
      name: 'Imported Site',
      schemaVersion: SCHEMA_VERSION,
      createdAt: '2026-06-16T00:00:00.000Z',
      updatedAt: '2026-06-16T00:00:00.000Z',
      refLibrary: [],
      tasks: [
        {
          id: 'backup-task-1',
          name: 'Hero',
          basePrompt: 'a hero',
          activeRefImageIds: [],
          iterations: [],
          createdAt: '2026-06-16T00:00:00.000Z',
          updatedAt: '2026-06-16T00:00:00.000Z',
        },
      ],
    };

    await act(async () => result.current.importSessionBackup(JSON.stringify(backup)));

    // Switched to the imported session — as a fresh copy (new ids), not the backup's.
    expect(result.current.session!.name).toBe('Imported Site');
    expect(result.current.session!.id).not.toBe('backup-sess-1');
    expect(result.current.session!.tasks).toHaveLength(1);
    expect(result.current.session!.tasks[0]!.name).toBe('Hero');
    expect(result.current.session!.tasks[0]!.id).not.toBe('backup-task-1');
    expect(result.current.activeTaskId).toBe(result.current.session!.tasks[0]!.id);

    // Persisted to storage and listed.
    await waitFor(() =>
      expect(result.current.sessions.some((m) => m.id === result.current.session!.id)).toBe(true),
    );
    const stored = loadSession(result.current.session!.id);
    expect(stored).toMatchObject({ status: 'ok', session: { name: 'Imported Site' } });
  });

  it('surfaces a validation error for an invalid backup and does not switch', async () => {
    const { result } = renderHook(() => useWorkspace());
    await waitFor(() => expect(result.current.ready).toBe(true));
    const before = result.current.session!.id;

    await act(async () => result.current.importSessionBackup('not valid json'));

    expect(result.current.error).toBeTruthy();
    expect(result.current.session!.id).toBe(before);
  });
});

/**
 * Unreadable stored sessions (BI-030.4).
 *
 * A session the load guards reject is not an absent one: bootstrapping over it
 * used to be silent, and its index row kept it in the switcher as a dead entry
 * that no-oped on selection. These pin both moments through the real storage
 * layer — the fixtures are written straight into localStorage, since only a
 * *different* app version could produce them legitimately.
 */
function seedStoredSession(id: string, name: string, raw: string): void {
  localStorage.setItem(`blastimage:session:${id}`, raw);
  localStorage.setItem(
    'blastimage:index',
    JSON.stringify([{ id, name, updatedAt: '2026-08-08T00:00:00.000Z' }]),
  );
}

/** Serialized session carrying a schemaVersion this app does not support. */
function futureSessionJson(id: string, name: string): string {
  const now = '2026-08-08T00:00:00.000Z';
  return JSON.stringify({
    id,
    name,
    tasks: [],
    refLibrary: [],
    createdAt: now,
    updatedAt: now,
    schemaVersion: SCHEMA_VERSION + 1,
  });
}

describe('unreadable stored sessions (BI-030.4)', () => {
  it('names the project in a banner when the active session fails the version guard', async () => {
    seedStoredSession('dead-1', 'Acme Site', futureSessionJson('dead-1', 'Acme Site'));
    localStorage.setItem('blastimage:active', 'dead-1');

    const { result } = renderHook(() => useWorkspace());
    await waitFor(() => expect(result.current.ready).toBe(true));

    // Still usable: a fresh default project is active…
    expect(result.current.session!.name).toBe('My Website');
    expect(result.current.session!.id).not.toBe('dead-1');
    // …but the swallowed project is named, with both versions.
    expect(result.current.error).toContain('Acme Site');
    expect(result.current.error).toContain(`schema version ${SCHEMA_VERSION + 1}`);
    expect(result.current.error).toContain(`expects ${SCHEMA_VERSION}`);
    // Nothing was deleted — the data (and its switcher entry) survive.
    expect(localStorage.getItem('blastimage:session:dead-1')).not.toBeNull();
    await waitFor(() => expect(result.current.sessions.some((m) => m.id === 'dead-1')).toBe(true));
  });

  it('names the project when the active session is corrupt', async () => {
    seedStoredSession('dead-2', 'Half Written', '{ not valid json');
    localStorage.setItem('blastimage:active', 'dead-2');

    const { result } = renderHook(() => useWorkspace());
    await waitFor(() => expect(result.current.ready).toBe(true));

    expect(result.current.session!.name).toBe('My Website');
    expect(result.current.error).toContain('Half Written');
    expect(result.current.error).toContain('corrupt');
  });

  it('explains a dead switcher entry instead of snapping silently back', async () => {
    const { result } = renderHook(() => useWorkspace());
    await waitFor(() => expect(result.current.ready).toBe(true));
    const before = result.current.session!.id;

    // The entry is selectable because its index row outlives the guard rejection.
    seedStoredSession('dead-3', 'Acme Site', futureSessionJson('dead-3', 'Acme Site'));
    await act(async () => result.current.switchSession('dead-3'));

    expect(result.current.session!.id).toBe(before);
    expect(result.current.error).toContain('Acme Site');
  });

  it('stays silent on the ordinary absent paths (first run, unknown id)', async () => {
    const { result } = renderHook(() => useWorkspace());
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.error).toBeNull();

    await act(async () => result.current.switchSession('never-stored'));
    expect(result.current.error).toBeNull();
  });
});

/**
 * Reversible approve (BI-030.2).
 *
 * Clearing an `approved` decision must undo both halves of the approve write:
 * the copy into `imagegen/approved/` and the task's `selection.json` entry. The
 * imagegen seam is injected (the hook's own `ImagegenApi` parameter), so these
 * pin the orchestration + sibling-approval guards, not the FSA layer.
 */
/**
 * The folder {@link recordingImagegen} serves. A test that expects writes links
 * it first (`link(result, RECORDING_ROOT)`): an unbound project pins no root,
 * whatever is live (BI-112).
 */
const RECORDING_ROOT = '/imagegen';

function recordingImagegen(batches: Record<number, RoundBatch>): {
  api: ImagegenApi;
  promoted: string[];
  unpromoted: string[];
  selections: Array<{ round: number; tasks: RoundSelectionTask[] }>;
  /** Filenames `approvedConflict` should report as already-taken (BI-032). */
  conflicts: string[];
} {
  const promoted: string[] = [];
  const unpromoted: string[] = [];
  const selections: Array<{ round: number; tasks: RoundSelectionTask[] }> = [];
  const conflicts: string[] = [];
  const api: ImagegenApi = {
    root: RECORDING_ROOT,
    linked: true,
    setLinkedRoot: async (path) => ({ ok: true, value: path }),
    browse: async () => ({ ok: true, value: { path: '/home', parent: null, entries: [] } }),
    suggestRoots: async () => [],
    listRounds: async () =>
      Object.keys(batches)
        .map(Number)
        .sort((a, b) => a - b)
        .map((round) => {
          const batch = batches[round]!;
          return {
            round,
            generatedAt: batch.generatedAt,
            taskCount: batch.tasks.length,
            imageCount: batch.tasks.reduce((n, t) => n + t.images.length, 0),
          };
        }),
    readRound: async (round) =>
      batches[round]
        ? { ok: true, value: batches[round] }
        : { ok: false, error: `no round ${round}` },
    writeSelection: async (_root, round, tasks) => {
      selections.push({ round, tasks });
      return { ok: true, value: undefined };
    },
    promoteApproved: async (_root, _round, keeperFilename) => {
      promoted.push(keeperFilename);
      return { ok: true, value: undefined };
    },
    unpromoteApproved: async (_root, keeperFilename) => {
      unpromoted.push(keeperFilename);
      return { ok: true, value: undefined };
    },
    approvedConflict: async (_root, _round, keeperFilename) => ({
      ok: true,
      value: conflicts.includes(keeperFilename),
    }),
    resolveDisplayUrl: async (url) => url,
    // Display cache-busting (BI-042.2) is a render-path concern; this stub drives
    // the hook's approve/iterate orchestration, which never resolves for display.
    blobEpoch: 0,
    resolveBlob: async () => new Blob(['x']),
  };
  return { api, promoted, unpromoted, selections, conflicts };
}

function roundBatch(round: number, images: string[]): RoundBatch {
  return {
    schemaVersion: ROUND_BATCH_SCHEMA_VERSION,
    round,
    generatedAt: '2026-08-08T00:00:00Z',
    tasks: [{ slug: 'hero', name: 'Hero', prompt: 'a hero image', images }],
  };
}

/**
 * Stubs window.confirm with a fixed answer; returns the prompts it received.
 * `confirm` is stubbed as a real global rather than mocked away, per the
 * project's seam preference. Shared by the two blocking-confirm guards
 * (BI-030.3 rename, BI-032 approve collision).
 */
function stubConfirm(answer: boolean): string[] {
  const asked: string[] = [];
  vi.stubGlobal('confirm', (message?: string) => {
    asked.push(message ?? '');
    return answer;
  });
  return asked;
}

/** Loads `round` and returns the hero task id plus its image ids for that round. */
async function loadHero(
  result: { current: ReturnType<typeof useWorkspace> },
  round: number,
): Promise<{ taskId: string; imageIds: string[] }> {
  await act(async () => {
    await result.current.loadRound(round);
  });
  const task = result.current.session!.tasks.find((t) => t.name === 'Hero')!;
  const iteration = task.iterations[task.iterations.length - 1]!;
  return { taskId: task.id, imageIds: iteration.images.map((img) => img.id) };
}

describe('reversible approve (BI-030.2)', () => {
  it('clearing an approve removes the file and rewrites the entry to skip', async () => {
    const { api, unpromoted, selections } = recordingImagegen({
      1: roundBatch(1, ['hero-001.jpg', 'hero-002.jpg']),
    });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, RECORDING_ROOT);
    const { taskId, imageIds } = await loadHero(result, 1);

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await waitFor(() => expect(selections).toHaveLength(1));

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'undecided'));

    await waitFor(() => expect(unpromoted).toEqual(['hero-001.jpg']));
    await waitFor(() => expect(selections).toHaveLength(2));
    expect(selections[1]).toEqual({ round: 1, tasks: [{ slug: 'hero', decision: 'skip' }] });
  });

  it('switching approve → kept also clears, via submitFeedback', async () => {
    const { api, unpromoted, selections } = recordingImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, RECORDING_ROOT);
    const { taskId, imageIds } = await loadHero(result, 1);

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await waitFor(() => expect(selections).toHaveLength(1));

    await act(async () =>
      result.current.submitFeedback(
        taskId,
        imageIds[0]!,
        { text: 'not quite', useAsReference: false },
        'keep',
      ),
    );

    await waitFor(() => expect(unpromoted).toEqual(['hero-001.jpg']));
    await waitFor(() => expect(selections).toHaveLength(2));
    expect(selections[1]!.tasks).toEqual([{ slug: 'hero', decision: 'skip' }]);
  });

  it('does not rewrite the entry while a sibling image of the task stays approved', async () => {
    const { api, unpromoted, selections } = recordingImagegen({
      1: roundBatch(1, ['hero-001.jpg', 'hero-002.jpg']),
    });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, RECORDING_ROOT);
    const { taskId, imageIds } = await loadHero(result, 1);

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await act(async () => result.current.setImageDecision(taskId, imageIds[1]!, 'approved'));
    await waitFor(() => expect(selections).toHaveLength(2));

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'undecided'));

    // Its own file goes, but hero-002 still owns the slug's approve entry.
    await waitFor(() => expect(unpromoted).toEqual(['hero-001.jpg']));
    expect(selections).toHaveLength(2);
    expect(selections.some((s) => s.tasks[0]!.decision === 'skip')).toBe(false);
  });

  it('is a silent no-op when the imagegen folder is not linked', async () => {
    const { api, promoted, unpromoted, selections } = recordingImagegen({
      1: roundBatch(1, ['hero-001.jpg']),
    });
    const state = { api };
    const { result, rerender } = renderHook(() => useWorkspace(state.api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    // An unbound project holding a round's images, as an imported backup does.
    const { taskId, imageIds } = await loadHero(result, 1);
    state.api = { ...api, root: null, linked: false };
    rerender();

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'undecided'));

    expect(promoted).toEqual([]);
    expect(unpromoted).toEqual([]);
    expect(selections).toEqual([]);
    expect(result.current.error).toBeNull();
  });

  it('keeps the approved/ file when another round approved the same filename', async () => {
    const { api, unpromoted, selections } = recordingImagegen({
      1: roundBatch(1, ['hero-001.jpg']),
      2: roundBatch(2, ['hero-001.jpg']),
    });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, RECORDING_ROOT);

    const r1 = await loadHero(result, 1);
    await act(async () => result.current.setImageDecision(r1.taskId, r1.imageIds[0]!, 'approved'));
    const r2 = await loadHero(result, 2);
    await act(async () => result.current.setImageDecision(r2.taskId, r2.imageIds[0]!, 'approved'));
    await waitFor(() => expect(selections).toHaveLength(2));

    await act(async () => result.current.setImageDecision(r2.taskId, r2.imageIds[0]!, 'undecided'));

    // approved/hero-001.jpg is still the round-1 approval's file — leave it.
    await waitFor(() => expect(selections).toHaveLength(3));
    expect(unpromoted).toEqual([]);
    expect(selections[2]).toEqual({ round: 2, tasks: [{ slug: 'hero', decision: 'skip' }] });
  });
});

/**
 * Approve collision guard (BI-032).
 *
 * `approved/` is flat and filename-keyed, so approving `hero-001.jpg` from r2
 * would silently replace r1's file of the same name. These pin the confirm and
 * — the part most likely to be silently wrong — the decision rollback that
 * keeps session state in step with disk when the user declines.
 */
describe('approve collision guard (BI-032)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function twoRounds() {
    return recordingImagegen({
      1: roundBatch(1, ['hero-001.jpg']),
      2: roundBatch(2, ['hero-001.jpg']),
    });
  }

  it('does not ask when no file of that name is already approved', async () => {
    const asked = stubConfirm(true);
    const { api, promoted } = recordingImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, RECORDING_ROOT);
    const { taskId, imageIds } = await loadHero(result, 1);

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));

    await waitFor(() => expect(promoted).toEqual(['hero-001.jpg']));
    expect(asked).toEqual([]);
  });

  it('asks before replacing a different image already at that name, and promotes on accept', async () => {
    const asked = stubConfirm(true);
    const { api, promoted, selections, conflicts } = twoRounds();
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, RECORDING_ROOT);

    const r1 = await loadHero(result, 1);
    await act(async () => result.current.setImageDecision(r1.taskId, r1.imageIds[0]!, 'approved'));
    await waitFor(() => expect(promoted).toHaveLength(1));

    conflicts.push('hero-001.jpg');
    const r2 = await loadHero(result, 2);
    await act(async () => result.current.setImageDecision(r2.taskId, r2.imageIds[0]!, 'approved'));

    await waitFor(() => expect(promoted).toEqual(['hero-001.jpg', 'hero-001.jpg']));
    expect(asked).toHaveLength(1);
    // Names the round the resident file came from, recovered from session state.
    expect(asked[0]).toContain('round 1');
    // And the project, since the prompt can open after a switch (BI-100).
    expect(asked[0]).toContain(`in project “${result.current.session!.name}”`);
    expect(selections).toHaveLength(2);
  });

  it('declining writes nothing and reverts the decision', async () => {
    stubConfirm(false);
    const { api, promoted, selections, conflicts } = twoRounds();
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, RECORDING_ROOT);

    const r1 = await loadHero(result, 1);
    await act(async () => result.current.setImageDecision(r1.taskId, r1.imageIds[0]!, 'approved'));
    await waitFor(() => expect(promoted).toHaveLength(1));

    conflicts.push('hero-001.jpg');
    const r2 = await loadHero(result, 2);
    await act(async () => result.current.setImageDecision(r2.taskId, r2.imageIds[0]!, 'kept'));
    await act(async () => result.current.setImageDecision(r2.taskId, r2.imageIds[0]!, 'approved'));

    // Nothing new on disk, and the decision rolled back to what it was.
    expect(promoted).toEqual(['hero-001.jpg']);
    expect(selections).toHaveLength(1);
    await waitFor(() => {
      const task = result.current.session!.tasks.find((t) => t.id === r2.taskId)!;
      const image = task.iterations
        .flatMap((it) => it.images)
        .find((img) => img.id === r2.imageIds[0]!)!;
      expect(image.decision).toBe('kept');
    });
  });

  it('a declined approve via submitFeedback keeps the feedback it committed', async () => {
    stubConfirm(false);
    const { api, promoted, conflicts } = twoRounds();
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, RECORDING_ROOT);

    const r1 = await loadHero(result, 1);
    await act(async () => result.current.setImageDecision(r1.taskId, r1.imageIds[0]!, 'approved'));
    await waitFor(() => expect(promoted).toHaveLength(1));

    conflicts.push('hero-001.jpg');
    const r2 = await loadHero(result, 2);
    await act(async () =>
      result.current.submitFeedback(
        r2.taskId,
        r2.imageIds[0]!,
        { text: 'warmer tones', useAsReference: true },
        'approve',
      ),
    );

    expect(promoted).toEqual(['hero-001.jpg']);
    await waitFor(() => {
      const task = result.current.session!.tasks.find((t) => t.id === r2.taskId)!;
      const image = task.iterations
        .flatMap((it) => it.images)
        .find((img) => img.id === r2.imageIds[0]!)!;
      expect(image.decision).toBe('undecided');
      expect(image.feedback?.text).toBe('warmer tones');
    });
  });

  it('a failed promote writes no entry, reverts the decision, and keeps the error (BI-063)', async () => {
    const recording = recordingImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { selections } = recording;
    const api: ImagegenApi = {
      ...recording.api,
      promoteApproved: async () => ({ ok: false, error: 'approved/ is read-only' }),
    };
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, RECORDING_ROOT);
    const { taskId, imageIds } = await loadHero(result, 1);

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'kept'));
    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));

    await waitFor(() => expect(result.current.error).toBe('approved/ is read-only'));
    expect(selections).toHaveLength(0);
    const task = result.current.session!.tasks.find((t) => t.id === taskId)!;
    const image = task.iterations
      .flatMap((it) => it.images)
      .find((img) => img.id === imageIds[0]!)!;
    expect(image.decision).toBe('kept');
  });

  it('a failed promote does not undo a decision changed while it was in flight (BI-063)', async () => {
    const recording = recordingImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    let failPromote: () => void = () => {};
    const api: ImagegenApi = {
      ...recording.api,
      promoteApproved: () =>
        new Promise((resolve) => {
          failPromote = () => resolve({ ok: false, error: 'approved/ is read-only' });
        }),
    };
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, RECORDING_ROOT);
    const { taskId, imageIds } = await loadHero(result, 1);

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'kept'));
    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'discarded'));
    await act(async () => failPromote());

    await waitFor(() => expect(result.current.error).toBe('approved/ is read-only'));
    const task = result.current.session!.tasks.find((t) => t.id === taskId)!;
    const image = task.iterations
      .flatMap((it) => it.images)
      .find((img) => img.id === imageIds[0]!)!;
    expect(image.decision).toBe('discarded');
  });
});

/**
 * Rename slug guard (BI-030.3).
 *
 * `slugify(task.name)` is the only thing joining a task to the round files on
 * disk, and the disk side of that join comes from the host repo's tasks.json —
 * so a rename orphans the task. These pin the hook's confirm orchestration; the
 * pure decision is covered in `workspace.test.ts`. `confirm` is stubbed as a
 * real global rather than mocked away, per the project's seam preference.
 */
describe('rename slug guard (BI-030.3)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('warns before a rename that would orphan the task, and reverts on decline', async () => {
    const { api } = recordingImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    const { taskId } = await loadHero(result, 1);
    const asked = stubConfirm(false);

    let applied!: boolean;
    await act(async () => {
      applied = result.current.renameTask(taskId, 'Hero image');
    });

    expect(applied).toBe(false);
    expect(result.current.session!.tasks.find((t) => t.id === taskId)!.name).toBe('Hero');
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('“hero”');
    expect(asked[0]).toContain('“hero-image”');
    expect(asked[0]).toContain('round r1');
  });

  it('applies the rename when the warning is accepted', async () => {
    const { api } = recordingImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    const { taskId } = await loadHero(result, 1);
    const asked = stubConfirm(true);

    let applied!: boolean;
    await act(async () => {
      applied = result.current.renameTask(taskId, 'Hero image');
    });

    expect(applied).toBe(true);
    expect(result.current.session!.tasks.find((t) => t.id === taskId)!.name).toBe('Hero image');
    expect(asked).toHaveLength(1);
  });

  it('does not warn for a slug-preserving rename', async () => {
    const { api } = recordingImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    const { taskId } = await loadHero(result, 1);
    const asked = stubConfirm(false);

    await act(async () => result.current.renameTask(taskId, 'HERO!'));

    expect(asked).toEqual([]);
    expect(result.current.session!.tasks.find((t) => t.id === taskId)!.name).toBe('HERO!');
  });

  it('does not warn for a task with no on-disk round images', async () => {
    const { result } = renderHook(() => useWorkspace());
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => result.current.addTask('Hero'));
    const taskId = result.current.activeTaskId!;
    const asked = stubConfirm(false);

    await act(async () => result.current.renameTask(taskId, 'Hero image'));

    expect(asked).toEqual([]);
    expect(result.current.session!.tasks.find((t) => t.id === taskId)!.name).toBe('Hero image');
  });
});

/**
 * Delete-task retraction (BI-033).
 *
 * Deleting a task severs the slug join `renameSlugBreak` guards from the other
 * side. The delete itself never writes to disk; the cleanup is opt-in from the
 * modal, so these pin that the opt-in is honoured in both directions and that
 * the flat-`approved/` guard survives the widening from one image to a whole
 * task. The imagegen seam is injected, as in the BI-030.2 / BI-032 blocks above.
 */
describe('delete-task retraction (BI-033)', () => {
  it('removes the approved copies and clears the selection entry when opted in', async () => {
    const { api, unpromoted, selections } = recordingImagegen({
      1: roundBatch(1, ['hero-001.jpg', 'hero-002.jpg']),
    });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, RECORDING_ROOT);
    const { taskId, imageIds } = await loadHero(result, 1);

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await waitFor(() => expect(selections).toHaveLength(1));

    await act(async () => result.current.deleteTask(taskId, { removeApproved: true }));

    expect(result.current.session!.tasks.find((t) => t.id === taskId)).toBeUndefined();
    await waitFor(() => expect(unpromoted).toEqual(['hero-001.jpg']));
    await waitFor(() => expect(selections).toHaveLength(2));
    expect(selections[1]).toEqual({ round: 1, tasks: [{ slug: 'hero', decision: 'skip' }] });
  });

  it('writes nothing to disk when the cleanup is not opted into', async () => {
    const { api, unpromoted, selections } = recordingImagegen({
      1: roundBatch(1, ['hero-001.jpg']),
    });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, RECORDING_ROOT);
    const { taskId, imageIds } = await loadHero(result, 1);

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await waitFor(() => expect(selections).toHaveLength(1));

    await act(async () => result.current.deleteTask(taskId));

    expect(result.current.session!.tasks.find((t) => t.id === taskId)).toBeUndefined();
    expect(unpromoted).toEqual([]);
    expect(selections).toHaveLength(1); // still just the approve write
  });

  it('clears the selection entry for every round the task appeared in', async () => {
    const { api, unpromoted, selections } = recordingImagegen({
      1: roundBatch(1, ['hero-001.jpg']),
      2: roundBatch(2, ['hero-001.jpg']),
    });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, RECORDING_ROOT);
    await loadHero(result, 1);
    const { taskId } = await loadHero(result, 2);

    // Nothing approved: the entries to retract are iterate/approve leftovers,
    // which a `skip` per round clears by slug merge.
    await act(async () => result.current.deleteTask(taskId, { removeApproved: true }));

    await waitFor(() => expect(selections).toHaveLength(2));
    expect(selections.map((s) => s.round)).toEqual([1, 2]);
    expect(selections.every((s) => s.tasks[0]!.decision === 'skip')).toBe(true);
    expect(unpromoted).toEqual([]); // no approved copies to remove
  });

  it('keeps an approved/ file another task’s approval still needs', async () => {
    // Two tasks whose round images land on the same flat approved/ name — the
    // BI-030.2 collision, widened from one cleared image to a whole task.
    const batch: RoundBatch = {
      schemaVersion: ROUND_BATCH_SCHEMA_VERSION,
      round: 1,
      generatedAt: '2026-08-08T00:00:00Z',
      tasks: [
        { slug: 'hero', name: 'Hero', prompt: 'a hero image', images: ['shared-001.jpg'] },
        { slug: 'other', name: 'Other', prompt: 'another image', images: ['shared-001.jpg'] },
      ],
    };
    const { api, unpromoted } = recordingImagegen({ 1: batch });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => {
      await result.current.loadRound(1);
    });

    const tasks = result.current.session!.tasks;
    const hero = tasks.find((t) => t.name === 'Hero')!;
    const other = tasks.find((t) => t.name === 'Other')!;
    const approveFirst = (t: typeof hero) =>
      result.current.setImageDecision(t.id, t.iterations[0]!.images[0]!.id, 'approved');
    await act(async () => approveFirst(hero));
    await act(async () => approveFirst(other));

    await act(async () => result.current.deleteTask(hero.id, { removeApproved: true }));

    // Other still holds an approval on shared-001.jpg, so the file stays.
    expect(unpromoted).toEqual([]);
  });

  it('is a session-only delete while the imagegen folder is unlinked', async () => {
    const { api, unpromoted, selections } = recordingImagegen({
      1: roundBatch(1, ['hero-001.jpg']),
    });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, RECORDING_ROOT);
    const { taskId, imageIds } = await loadHero(result, 1);
    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await waitFor(() => expect(selections).toHaveLength(1));

    // The folder goes away, as in a browser session that never re-linked.
    // Mutating the injected seam mirrors the `conflicts` list above — the hook
    // reads `imagegen.root` at call time, off this same object.
    api.root = null;
    api.linked = false;

    await act(async () => result.current.deleteTask(taskId, { removeApproved: true }));

    expect(result.current.session!.tasks.find((t) => t.id === taskId)).toBeUndefined();
    expect(unpromoted).toEqual([]);
    expect(selections).toHaveLength(1);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Project ↔ imagegen folder binding (BI-047)
// ─────────────────────────────────────────────────────────────────────────

/**
 * An `ImagegenApi` whose live root is its own state — which is what the real
 * provider holds — so "the link follows the open project" is observable without
 * going through React. `rejects` makes named paths fail the way a folder that
 * has been moved or deleted does.
 */
function bindingImagegen(rejects: string[] = []): {
  api: ImagegenApi;
  live: () => string | null;
  pointedAt: Array<string | null>;
} {
  const pointedAt: Array<string | null> = [];
  let live: string | null = null;
  const api: ImagegenApi = {
    get root() {
      return live;
    },
    get linked() {
      return live !== null;
    },
    setLinkedRoot: async (path) => {
      pointedAt.push(path);
      if (path !== null && rejects.includes(path)) {
        live = null;
        return { ok: false, error: `No such folder: ${path}` };
      }
      live = path;
      return { ok: true, value: path };
    },
    browse: async () => ({ ok: true, value: { path: '/home', parent: null, entries: [] } }),
    suggestRoots: async () => [],
    listRounds: async () => [],
    readRound: async () => ({ ok: false, error: 'no rounds' }),
    writeSelection: async () => ({ ok: true, value: undefined }),
    promoteApproved: async () => ({ ok: true, value: undefined }),
    unpromoteApproved: async () => ({ ok: true, value: undefined }),
    approvedConflict: async () => ({ ok: true, value: false }),
    resolveDisplayUrl: async (url) => url,
    blobEpoch: 0,
    resolveBlob: async () => new Blob(),
  };
  return { api, live: () => live, pointedAt };
}

/** A stored session at the current schema, optionally already bound to a folder. */
function storedSessionJson(id: string, name: string, imagegenRoot?: string): string {
  const now = '2026-08-08T00:00:00.000Z';
  return JSON.stringify({
    id,
    name,
    tasks: [],
    refLibrary: [],
    createdAt: now,
    updatedAt: now,
    schemaVersion: SCHEMA_VERSION,
    ...(imagegenRoot ? { imagegenRoot } : {}),
  });
}

/** Links `path` for the active project and hands back what the picker would see. */
async function link(
  result: { current: ReturnType<typeof useWorkspace> },
  path: string,
): Promise<LinkOutcome> {
  let outcome!: LinkOutcome;
  await act(async () => {
    outcome = await result.current.linkImagegenFolder(path);
  });
  return outcome;
}

describe('binding a folder to a project (BI-047)', () => {
  it('binds the folder and names a still-default project after the repo', async () => {
    const { api, live } = bindingImagegen();
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));

    expect(await link(result, '/Code/spinalcord/imagegen')).toEqual({ status: 'linked' });

    expect(result.current.session!.imagegenRoot).toBe('/Code/spinalcord/imagegen');
    expect(result.current.session!.name).toBe('spinalcord');
    expect(live()).toBe('/Code/spinalcord/imagegen');
    // Persisted, not just held: the binding has to survive a refresh.
    const stored = loadSession(result.current.session!.id);
    expect(stored.status === 'ok' && stored.session.imagegenRoot).toBe('/Code/spinalcord/imagegen');
  });

  it('leaves a project the operator named alone', async () => {
    const { api } = bindingImagegen();
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => result.current.renameSession('Acme Site'));

    await link(result, '/Code/spinalcord/imagegen');

    expect(result.current.session!.name).toBe('Acme Site');
    expect(result.current.session!.imagegenRoot).toBe('/Code/spinalcord/imagegen');
  });

  it('still names a default-named project that already has tasks (BI-053.2)', async () => {
    const { api } = bindingImagegen();
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => result.current.addTask('Hero'));

    await link(result, '/Code/spinalcord/imagegen');

    expect(result.current.session!.name).toBe('spinalcord');
  });
});

/**
 * The bug the binding closes. Round images are stored as root-relative
 * `imagegen:` URLs, so whichever folder is live is the one they resolve
 * against — and the one selections and approvals are written into. If the link
 * did not follow the project, a switch would silently re-point the project on
 * screen at another repo's folder.
 */
describe('the live link follows the open project (BI-047)', () => {
  it('re-points at each project\'s own folder across a switch, and unlinks for an unbound one', async () => {
    const { api, live } = bindingImagegen();
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));

    await link(result, '/Code/alpha/imagegen');
    const alphaId = result.current.session!.id;

    await act(async () => result.current.createSession('Beta'));
    // A project nobody has linked a folder for shows none.
    expect(live()).toBe(null);
    await link(result, '/Code/beta/imagegen');
    const betaId = result.current.session!.id;
    expect(live()).toBe('/Code/beta/imagegen');

    await act(async () => result.current.switchSession(alphaId));
    await waitFor(() => expect(result.current.session!.id).toBe(alphaId));
    expect(live()).toBe('/Code/alpha/imagegen');

    await act(async () => result.current.switchSession(betaId));
    await waitFor(() => expect(result.current.session!.id).toBe(betaId));
    expect(live()).toBe('/Code/beta/imagegen');
  });

  it('does not leak currentRound into a new project, and restores it on switch-back', async () => {
    const { api } = recordingImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await loadHero(result, 1);
    expect(result.current.currentRound).toBe(1);
    const alphaId = result.current.session!.id;

    await act(async () => result.current.createSession('Beta'));
    expect(result.current.currentRound).toBe(null);

    await act(async () => result.current.switchSession(alphaId));
    await waitFor(() => expect(result.current.session!.id).toBe(alphaId));
    expect(result.current.currentRound).toBe(1);
  });

  it('reports a bound folder that no longer resolves, and links nothing instead', async () => {
    seedStoredSession('gone-1', 'Acme Site', storedSessionJson('gone-1', 'Acme Site', '/gone/imagegen'));
    localStorage.setItem('blastimage:active', 'gone-1');
    const { api, live } = bindingImagegen(['/gone/imagegen']);

    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.error).toBeTruthy());

    expect(result.current.error).toContain('Acme Site');
    expect(result.current.error).toContain('/gone/imagegen');
    expect(live()).toBe(null);
    // The binding survives — the folder may come back; the link does not guess.
    expect(result.current.session!.imagegenRoot).toBe('/gone/imagegen');
  });
});

describe('a folder another project already owns (BI-047)', () => {
  it('names the owner, links nothing, and leaves the active project unbound', async () => {
    const { api, live } = bindingImagegen();
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));

    await link(result, '/Code/shared/imagegen');
    const ownerId = result.current.session!.id;
    const ownerName = result.current.session!.name;
    await act(async () => result.current.createSession('Beta'));

    const outcome = await link(result, '/Code/shared/imagegen');

    expect(outcome).toEqual({
      status: 'owned',
      ownerId,
      ownerName,
      root: '/Code/shared/imagegen',
    });
    expect(result.current.session!.imagegenRoot ?? null).toBe(null);
    // Reverted: the picker left the live link where the active project had it.
    expect(live()).toBe(null);
  });

  it('lets a project re-link the folder it already owns', async () => {
    const { api } = bindingImagegen();
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));

    await link(result, '/Code/alpha/imagegen');
    expect(await link(result, '/Code/alpha/imagegen')).toEqual({ status: 'linked' });
  });
});

/**
 * {@link bindingImagegen} with a network round trip: each path in `slow` holds
 * its `/link` answer until `release(path)`. `latestWins` models the real
 * provider's call token (BI-061) — an overtaken call applies nothing and comes
 * back `superseded`; turn it off to exercise the hook's own stale-project check.
 */
function racingImagegen(
  slow: string[],
  latestWins = true,
): { api: ImagegenApi; live: () => string | null; release: (path: string) => void } {
  const base = bindingImagegen();
  let live: string | null = null;
  let latest = 0;
  const gates = new Map<string, () => void>();
  const api: ImagegenApi = {
    ...base.api,
    get root() {
      return live;
    },
    get linked() {
      return live !== null;
    },
    setLinkedRoot: async (path) => {
      const call = ++latest;
      if (path !== null && slow.includes(path)) {
        await new Promise<void>((r) => gates.set(path, r));
      }
      if (latestWins && call !== latest) {
        return { ok: false, error: 'superseded', superseded: true };
      }
      live = path;
      return { ok: true, value: path };
    },
  };
  return {
    api,
    live: () => live,
    release: (path) => {
      const open = gates.get(path);
      if (!open) throw new Error(`No /link in flight for ${path}`);
      open();
    },
  };
}

/**
 * A slow `/link` answer for the project the operator has since left must not
 * land on the one they opened (BI-061): not as the live link, not as a binding,
 * and not as a commit that flips the UI back to the old project.
 */
describe('a slow link answer loses to a project change (BI-061)', () => {
  it('drops a folder link that resolves after a project create', async () => {
    const { api, live, release } = racingImagegen(['/Code/alpha/imagegen']);
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    const alphaId = result.current.session!.id;

    let pending!: Promise<LinkOutcome>;
    act(() => {
      pending = result.current.linkImagegenFolder('/Code/alpha/imagegen');
    });
    await act(async () => result.current.createSession('Beta'));
    release('/Code/alpha/imagegen');
    const outcome = await act(async () => pending);

    expect(outcome.status).toBe('error');
    expect(result.current.session!.name).toBe('Beta');
    expect(result.current.session!.imagegenRoot ?? null).toBe(null);
    expect(live()).toBe(null);
    const alpha = loadSession(alphaId);
    expect(alpha.status === 'ok' && (alpha.session.imagegenRoot ?? null)).toBe(null);
  });

  it.each([
    ['the provider supersedes it', true],
    ['only the hook sees the project changed', false],
  ])('drops a folder link that resolves after a project switch (%s)', async (_label, latestWins) => {
    const { api, live, release } = racingImagegen(['/Code/beta/imagegen'], latestWins);
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, '/Code/alpha/imagegen');
    const alphaId = result.current.session!.id;
    await act(async () => result.current.createSession('Beta'));
    const betaId = result.current.session!.id;

    let pending!: Promise<LinkOutcome>;
    act(() => {
      pending = result.current.linkImagegenFolder('/Code/beta/imagegen');
    });
    await act(async () => result.current.switchSession(alphaId));
    await waitFor(() => expect(result.current.session!.id).toBe(alphaId));
    release('/Code/beta/imagegen');
    const outcome = await act(async () => pending);

    expect(outcome.status).toBe('error');
    expect(result.current.session!.id).toBe(alphaId);
    expect(result.current.session!.imagegenRoot).toBe('/Code/alpha/imagegen');
    const beta = loadSession(betaId);
    expect(beta.status === 'ok' && (beta.session.imagegenRoot ?? null)).toBe(null);
    if (latestWins) expect(live()).toBe('/Code/alpha/imagegen');
  });

  it('raises no unreadable-folder banner when a bound project\'s link is overtaken', async () => {
    seedStoredSession('slow-1', 'Acme Site', storedSessionJson('slow-1', 'Acme Site', '/slow/imagegen'));
    localStorage.setItem('blastimage:active', 'slow-1');
    const { api, live, release } = racingImagegen(['/slow/imagegen']);
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));

    await act(async () => result.current.createSession('Beta'));
    await act(async () => {
      release('/slow/imagegen');
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(result.current.error).toBe(null);
    expect(result.current.session!.name).toBe('Beta');
    expect(live()).toBe(null);
  });

  it('does not commit a legacy-root adoption over a project created meanwhile', async () => {
    localStorage.setItem('blastimage:imagegen-root', '/Code/legacy/imagegen');
    const { api, live, release } = racingImagegen(['/Code/legacy/imagegen']);
    const { result } = renderHook(() => useWorkspace(api));
    // The bootstrap path holds `ready` until the adoption settles.
    await waitFor(() => expect(result.current.session).not.toBe(null));

    await act(async () => result.current.createSession('Beta'));
    await act(async () => {
      release('/Code/legacy/imagegen');
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(result.current.session!.name).toBe('Beta');
    expect(result.current.session!.imagegenRoot ?? null).toBe(null);
    expect(live()).toBe(null);
    // Nobody adopted it, so the next load still can.
    expect(localStorage.getItem('blastimage:imagegen-root')).toBe('/Code/legacy/imagegen');
  });
});

/**
 * Before BI-047 the root lived in one app-wide key. Adopting it means an
 * operator who had linked a folder does not have to link it again; clearing it
 * means a second project never inherits the same folder silently.
 */
/**
 * {@link recordingImagegen} with a live root that follows `setLinkedRoot`, as
 * the real provider's does, and every write recorded with the root it named.
 * `hold(op)` keeps the next call of `op` open until its release, which is the
 * window a project switch has to land in.
 */
type WriteOp = 'approvedConflict' | 'promoteApproved' | 'unpromoteApproved' | 'writeSelection';
function pinningImagegen(batches: Record<number, RoundBatch>): {
  api: ImagegenApi;
  live: () => string | null;
  writes: Array<{ op: WriteOp; root: string }>;
  hold: (op: WriteOp) => () => void;
  /** Filenames `approvedConflict` reports as already taken (BI-032). */
  conflicts: string[];
  /** Makes the next call of `op` fail, after its hold if any. */
  fail: (op: WriteOp) => void;
  /**
   * Re-points the live root without a project change: `null` is the
   * synchronous clear while a new folder's `/link` is in flight, a path is a
   * link lagging behind the open project.
   */
  point: (path: string | null) => void;
  /** Holds every `readRound` call until the release — a load's read window (BI-098). */
  holdReads: () => () => void;
  /**
   * Holds the next `setLinkedRoot` until the release — a reopen's link-sync
   * window (BI-100). With `unreadable`, it then rejects the folder.
   */
  holdLink: (unreadable?: boolean) => () => void;
} {
  const base = recordingImagegen(batches);
  const writes: Array<{ op: WriteOp; root: string }> = [];
  const gates = new Map<WriteOp, Promise<void>>();
  const failing = new Set<WriteOp>();
  let live: string | null = null;
  let readGate: Promise<void> | null = null;
  let linkGate: { gate: Promise<void>; unreadable: boolean } | null = null;
  /** Records the write; `false` when `fail(op)` asked this call to fail. */
  const record = async (op: WriteOp, root: string): Promise<boolean> => {
    const gate = gates.get(op);
    gates.delete(op);
    if (gate) await gate;
    writes.push({ op, root });
    return !failing.delete(op);
  };
  const outcome = <T,>(ok: boolean, value: T, op: WriteOp) =>
    ok ? { ok: true as const, value } : { ok: false as const, error: `${op} failed` };
  const api: ImagegenApi = {
    ...base.api,
    get root() {
      return live;
    },
    get linked() {
      return live !== null;
    },
    setLinkedRoot: async (path) => {
      const held = linkGate;
      linkGate = null;
      if (held) {
        await held.gate;
        if (held.unreadable) return { ok: false, error: 'unreadable' };
      }
      live = path;
      return { ok: true, value: path };
    },
    readRound: async (round) => {
      if (readGate) await readGate;
      return base.api.readRound(round);
    },
    approvedConflict: async (root, _round, keeper) =>
      outcome(
        await record('approvedConflict', root),
        base.conflicts.includes(keeper),
        'approvedConflict',
      ),
    promoteApproved: async (root) =>
      outcome(await record('promoteApproved', root), undefined, 'promoteApproved'),
    unpromoteApproved: async (root) =>
      outcome(await record('unpromoteApproved', root), undefined, 'unpromoteApproved'),
    writeSelection: async (root) =>
      outcome(await record('writeSelection', root), undefined, 'writeSelection'),
  };
  return {
    api,
    live: () => live,
    writes,
    conflicts: base.conflicts,
    hold: (op) => {
      let release!: () => void;
      gates.set(op, new Promise<void>((r) => (release = r)));
      return () => release();
    },
    fail: (op) => {
      failing.add(op);
    },
    point: (path) => {
      live = path;
    },
    holdReads: () => {
      let release!: () => void;
      readGate = new Promise<void>((r) => (release = r));
      return () => {
        readGate = null;
        release();
      };
    },
    holdLink: (unreadable = false) => {
      let release!: () => void;
      linkGate = { gate: new Promise<void>((r) => (release = r)), unreadable };
      return () => release();
    },
  };
}

/**
 * An approve, an undo, or a delete's retraction spans several awaited disk
 * calls. A project switch between them re-points the live link, so each must
 * pin the root it started under — otherwise the later writes land in the other
 * project's `approved/` and `selection.json` (BI-093, the BI-047 invariant).
 */
describe('disk writes stay in the project that started them (BI-093)', () => {
  const ALPHA = '/Code/alpha/imagegen';
  const BETA = '/Code/beta/imagegen';

  /** Alpha linked with Hero loaded, Beta linked to its own folder, Alpha open. */
  async function twoProjects(fake: ReturnType<typeof pinningImagegen>) {
    const { result } = renderHook(() => useWorkspace(fake.api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, BETA);
    const betaId = result.current.session!.id;
    await act(async () => result.current.createSession('Alpha'));
    await link(result, ALPHA);
    const hero = await loadHero(result, 1);
    return { result, betaId, ...hero };
  }

  async function switchTo(
    result: { current: ReturnType<typeof useWorkspace> },
    live: () => string | null,
    id: string,
  ) {
    await act(async () => result.current.switchSession(id));
    await waitFor(() => expect(result.current.session!.id).toBe(id));
    await waitFor(() => expect(live()).toBe(BETA));
  }

  it('lands an approve in its own folder when the project switches mid-flight', async () => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, betaId, taskId, imageIds } = await twoProjects(fake);
    const release = fake.hold('approvedConflict');

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await switchTo(result, fake.live, betaId);
    await act(async () => release());

    await waitFor(() => expect(fake.writes.map((w) => w.op)).toEqual([
      'approvedConflict',
      'promoteApproved',
      'writeSelection',
    ]));
    expect(fake.writes.map((w) => w.root)).toEqual([ALPHA, ALPHA, ALPHA]);
  });

  it('lands an approve undo in its own folder when the project switches mid-flight', async () => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, betaId, taskId, imageIds } = await twoProjects(fake);
    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await waitFor(() => expect(fake.writes).toHaveLength(3));
    const release = fake.hold('unpromoteApproved');

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'undecided'));
    await switchTo(result, fake.live, betaId);
    await act(async () => release());

    await waitFor(() => expect(fake.writes).toHaveLength(5));
    expect(fake.writes.slice(3)).toEqual([
      { op: 'unpromoteApproved', root: ALPHA },
      { op: 'writeSelection', root: ALPHA },
    ]);
  });

  it('lands a delete’s retraction in its own folder when the project switches mid-flight', async () => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, betaId, taskId, imageIds } = await twoProjects(fake);
    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await waitFor(() => expect(fake.writes).toHaveLength(3));
    const release = fake.hold('unpromoteApproved');

    await act(async () => result.current.deleteTask(taskId, { removeApproved: true }));
    await switchTo(result, fake.live, betaId);
    await act(async () => release());

    await waitFor(() => expect(fake.writes).toHaveLength(5));
    expect(fake.writes.slice(3)).toEqual([
      { op: 'unpromoteApproved', root: ALPHA },
      { op: 'writeSelection', root: ALPHA },
    ]);
  });

  it('keeps a finished operation’s outcome off the project switched to', async () => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, betaId, taskId, imageIds } = await twoProjects(fake);
    const release = fake.hold('approvedConflict');
    fake.fail('promoteApproved');

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await switchTo(result, fake.live, betaId);
    await act(async () => release());

    await waitFor(() => expect(fake.writes.map((w) => w.op)).toContain('promoteApproved'));
    expect(result.current.session!.id).toBe(betaId);
    expect(result.current.error).toBe(null);
  });
});

/**
 * `/link` answers with the folder's `realpath`, and the live root is that answer.
 * A binding stored in another spelling never matched it, so `pinImagegenRoot`
 * refused every write. The link sync rebinds it to the canonical path, unless
 * another project already holds that path (BI-104).
 */
describe('a binding in a non-canonical spelling is rebound on open (BI-104)', () => {
  const ALIAS = '/Code/link/imagegen';
  const REAL = '/Code/real/imagegen';

  /**
   * Makes `api` resolve ALIAS to REAL, as `/link`'s `realpath` does; the
   * returned switch turns that off and on (a symlink appearing later).
   */
  function canonicalize(api: ImagegenApi): (on: boolean) => void {
    const inner = api.setLinkedRoot;
    let on = true;
    api.setLinkedRoot = (path) => inner(on && path === ALIAS ? REAL : path);
    return (next) => {
      on = next;
    };
  }

  /** Stores `projects` with an index carrying their bindings, the first one active. */
  function seedProjects(projects: Array<{ id: string; name: string; root: string }>): void {
    for (const p of projects) {
      localStorage.setItem(`blastimage:session:${p.id}`, storedSessionJson(p.id, p.name, p.root));
    }
    localStorage.setItem(
      'blastimage:index',
      JSON.stringify(
        projects.map((p) => ({
          id: p.id,
          name: p.name,
          updatedAt: '2026-08-08T00:00:00.000Z',
          imagegenRoot: p.root,
        })),
      ),
    );
    localStorage.setItem('blastimage:active', projects[0]!.id);
  }

  it('rebinds the project open at first load and persists the canonical root', async () => {
    seedProjects([{ id: 'alias-1', name: 'Acme Site', root: ALIAS }]);
    const { api, live } = bindingImagegen();
    canonicalize(api);

    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.session?.imagegenRoot).toBe(REAL));

    expect(live()).toBe(REAL);
    const stored = loadSession('alias-1');
    expect(stored.status === 'ok' && stored.session.imagegenRoot).toBe(REAL);
    expect(result.current.error).toBe(null);
  });

  it('rebinds a project opened by a switch', async () => {
    seedProjects([
      { id: 'other-1', name: 'Other', root: '/Code/other/imagegen' },
      { id: 'alias-1', name: 'Acme Site', root: ALIAS },
    ]);
    const { api, live } = bindingImagegen();
    canonicalize(api);
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(live()).toBe('/Code/other/imagegen'));

    await act(async () => result.current.switchSession('alias-1'));

    await waitFor(() => expect(result.current.session?.imagegenRoot).toBe(REAL));
    expect(result.current.session!.id).toBe('alias-1');
    expect(live()).toBe(REAL);
  });

  it('lets an approve write to the canonical root after the rebind', async () => {
    seedProjects([{ id: 'alias-1', name: 'Acme Site', root: ALIAS }]);
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    canonicalize(fake.api);
    const { result } = renderHook(() => useWorkspace(fake.api));
    await waitFor(() => expect(result.current.session?.imagegenRoot).toBe(REAL));
    const { taskId, imageIds } = await loadHero(result, 1);

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));

    await waitFor(() => expect(fake.writes).toHaveLength(3));
    expect(fake.writes.map((w) => w.root)).toEqual([REAL, REAL, REAL]);
    expect(result.current.error).toBe(null);
  });

  it('does not take over a canonical root another project is bound to', async () => {
    seedProjects([
      { id: 'alias-1', name: 'Acme Site', root: ALIAS },
      { id: 'owner-1', name: 'Real Repo', root: REAL },
    ]);
    const { api, live } = bindingImagegen();
    canonicalize(api);

    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.error).toBeTruthy());

    expect(result.current.error).toContain('Real Repo');
    expect(result.current.error).toContain(REAL);
    expect(live()).toBe(null);
    expect(result.current.session!.imagegenRoot).toBe(ALIAS);
    const stored = loadSession('alias-1');
    expect(stored.status === 'ok' && stored.session.imagegenRoot).toBe(ALIAS);
  });

  it('keeps the rebind when the picker restores the link after an owned pick', async () => {
    const BETA = '/Code/beta/imagegen';
    seedProjects([
      { id: 'alias-1', name: 'Acme Site', root: ALIAS },
      { id: 'beta-1', name: 'Beta Repo', root: BETA },
    ]);
    const { api, live } = bindingImagegen();
    const aliasing = canonicalize(api);
    aliasing(false);
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(live()).toBe(ALIAS));
    aliasing(true);

    const outcome = await link(result, BETA);

    expect(outcome).toMatchObject({ status: 'owned', ownerId: 'beta-1' });
    expect(live()).toBe(REAL);
    expect(result.current.session!.imagegenRoot).toBe(REAL);
  });

  it('leaves a newer link alone when the owner check resumes after it started', async () => {
    const NEW = '/Code/new/imagegen';
    seedProjects([
      { id: 'alias-1', name: 'Acme Site', root: ALIAS },
      { id: 'owner-1', name: 'Real Repo', root: REAL },
    ]);
    const fake = pinningImagegen({});
    canonicalize(fake.api);
    // Hold the sync's index read, the one made once ALIAS has gone live as REAL.
    const list = persistence.listSessions.bind(persistence);
    let releaseList!: () => void;
    let held = false;
    vi.spyOn(persistence, 'listSessions').mockImplementation(async () => {
      if (!held && fake.live() === REAL) {
        held = true;
        await new Promise<void>((r) => (releaseList = r));
      }
      return list();
    });
    try {
      const { result } = renderHook(() => useWorkspace(fake.api));
      await waitFor(() => expect(held).toBe(true));
      const releaseLink = fake.holdLink();
      let picking!: Promise<LinkOutcome>;
      act(() => {
        picking = result.current.linkImagegenFolder(NEW);
      });

      await act(async () => releaseList());

      // The stale owner check neither unlinked nor blamed the folder being replaced.
      expect(result.current.error).toBe(null);
      expect(fake.live()).toBe(REAL);
      await act(async () => {
        releaseLink();
        expect(await picking).toEqual({ status: 'linked' });
      });
      expect(result.current.session!.imagegenRoot).toBe(NEW);
    } finally {
      vi.restoreAllMocks();
    }
  });
});

/**
 * The other half of BI-093's banner rule: a failure that lands after its
 * project was closed is not dropped. The write may have stopped halfway, so it
 * is kept for that project and shown when it is reopened (BI-100).
 */
describe('a switched-away write failure waits for its project (BI-100)', () => {
  const ALPHA = '/Code/alpha/imagegen';
  const BETA = '/Code/beta/imagegen';
  type Hook = { current: ReturnType<typeof useWorkspace> };

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Beta linked, then Alpha linked with Hero loaded and open. */
  async function twoProjects(fake: ReturnType<typeof pinningImagegen>) {
    const { result } = renderHook(() => useWorkspace(fake.api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, BETA);
    const betaId = result.current.session!.id;
    await act(async () => result.current.createSession('Alpha'));
    await link(result, ALPHA);
    const alphaId = result.current.session!.id;
    const hero = await loadHero(result, 1);
    return { result, betaId, alphaId, ...hero };
  }

  async function switchTo(result: Hook, live: () => string | null, id: string, root: string) {
    await act(async () => result.current.switchSession(id));
    await waitFor(() => expect(result.current.session!.id).toBe(id));
    await waitFor(() => expect(live()).toBe(root));
  }

  function decisionIn(session: Session, taskId: string, imageId: string) {
    return session.tasks
      .find((t) => t.id === taskId)
      ?.iterations[0]!.images.find((img) => img.id === imageId)?.decision;
  }

  function decision(result: Hook, taskId: string, imageId: string) {
    return decisionIn(result.current.session!, taskId, imageId);
  }

  /** The decision in the project's stored copy, read straight from localStorage. */
  function storedDecision(projectId: string, taskId: string, imageId: string) {
    const stored = loadSession(projectId);
    return stored.status === 'ok' ? decisionIn(stored.session, taskId, imageId) : undefined;
  }

  it('shows an approve’s failed promote on reopen, with the approve rolled back (BI-101)', async () => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, betaId, alphaId, taskId, imageIds } = await twoProjects(fake);
    const release = fake.hold('approvedConflict');
    fake.fail('promoteApproved');

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await switchTo(result, fake.live, betaId, BETA);
    await act(async () => release());
    await waitFor(() => expect(storedDecision(alphaId, taskId, imageIds[0]!)).toBe('undecided'));
    expect(result.current.error).toBe(null);

    await switchTo(result, fake.live, alphaId, ALPHA);

    await waitFor(() => expect(result.current.error).toMatch(/promoteApproved failed/));
    expect(result.current.error).toMatch(/while this project was closed/i);
    expect(result.current.error).not.toMatch(/still marked approved/);
    expect(decision(result, taskId, imageIds[0]!)).toBe('undecided');

    // Shown once: once dismissed, the next reopen is clean.
    await act(async () => result.current.dismissError());
    await switchTo(result, fake.live, betaId, BETA);
    await switchTo(result, fake.live, alphaId, ALPHA);
    expect(result.current.error).toBe(null);
  });

  it('keeps a delete’s half-done retraction for its project', async () => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, betaId, alphaId, taskId, imageIds } = await twoProjects(fake);
    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await waitFor(() => expect(fake.writes).toHaveLength(3));
    const release = fake.hold('unpromoteApproved');
    fake.fail('writeSelection');

    await act(async () => result.current.deleteTask(taskId, { removeApproved: true }));
    await switchTo(result, fake.live, betaId, BETA);
    await act(async () => release());
    await waitFor(() => expect(fake.writes).toHaveLength(5));
    expect(result.current.error).toBe(null);

    await switchTo(result, fake.live, alphaId, ALPHA);

    await waitFor(() => expect(result.current.error).toMatch(/writeSelection failed/));
  });

  it('keeps a next-round request’s failure for its project, and its ack off the other', async () => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, betaId, alphaId, taskId, imageIds } = await twoProjects(fake);
    const release = fake.hold('writeSelection');
    fake.fail('writeSelection');

    let request!: Promise<void>;
    await act(async () => {
      request = result.current.requestNextRound(taskId, imageIds[0]!, 'tighter');
    });
    await switchTo(result, fake.live, betaId, BETA);
    await act(async () => {
      release();
      await request;
    });
    expect(result.current.error).toBe(null);
    expect(result.current.notice).toBe(null);

    await switchTo(result, fake.live, alphaId, ALPHA);

    await waitFor(() => expect(result.current.error).toMatch(/writeSelection failed/));
  });

  it('shows a reopened project’s kept failure without the previous project’s banner (BI-105)', async () => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, betaId, alphaId, taskId, imageIds } = await twoProjects(fake);
    const release = fake.hold('writeSelection');
    fake.fail('writeSelection');

    let request!: Promise<void>;
    await act(async () => {
      request = result.current.requestNextRound(taskId, imageIds[0]!, 'tighter');
    });
    await switchTo(result, fake.live, betaId, BETA);
    await act(async () => {
      release();
      await request;
    });
    // Beta shows a banner of its own that no commit clears.
    await act(async () => result.current.importTasks('not json'));
    const betaBanner = result.current.error;
    expect(betaBanner).not.toBe(null);

    await switchTo(result, fake.live, alphaId, ALPHA);

    await waitFor(() => expect(result.current.error).toMatch(/writeSelection failed/));
    expect(result.current.error).not.toContain(betaBanner);
  });

  it.each([
    ['ingests nothing', false],
    ['ingests a new round', true],
  ] as const)(
    'keeps a reopened project’s kept failure when the auto-load %s (BI-106)',
    async (_label, newRound) => {
      const batches: Record<number, RoundBatch> = { 1: roundBatch(1, ['hero-001.jpg']) };
      const fake = pinningImagegen(batches);
      const { result, betaId, alphaId, taskId, imageIds } = await twoProjects(fake);
      const release = fake.hold('writeSelection');
      fake.fail('writeSelection');

      let request!: Promise<void>;
      await act(async () => {
        request = result.current.requestNextRound(taskId, imageIds[0]!, 'tighter');
      });
      await switchTo(result, fake.live, betaId, BETA);
      await act(async () => {
        release();
        await request;
      });
      await switchTo(result, fake.live, alphaId, ALPHA);
      await waitFor(() => expect(result.current.error).toMatch(/writeSelection failed/));

      // What Workspace's auto-load effect runs once the reopen's link lands.
      if (newRound) batches[2] = roundBatch(2, ['hero-002.jpg']);
      await act(async () => {
        await result.current.loadRound();
      });

      expect(result.current.error).toMatch(/writeSelection failed/);
    },
  );

  /** Alpha reopened with its kept `writeSelection` failure on the banner. */
  async function reopenedWithKeptFailure(batches: Record<number, RoundBatch>) {
    const fake = pinningImagegen(batches);
    const { result, betaId, alphaId, taskId, imageIds } = await twoProjects(fake);
    const release = fake.hold('writeSelection');
    fake.fail('writeSelection');
    let request!: Promise<void>;
    await act(async () => {
      request = result.current.requestNextRound(taskId, imageIds[0]!, 'tighter');
    });
    await switchTo(result, fake.live, betaId, BETA);
    await act(async () => {
      release();
      await request;
    });
    await switchTo(result, fake.live, alphaId, ALPHA);
    await waitFor(() => expect(result.current.error).toMatch(/writeSelection failed/));
    return result;
  }

  it('keeps a reopened project’s kept failure through a named-round load (BI-108)', async () => {
    const batches: Record<number, RoundBatch> = { 1: roundBatch(1, ['hero-001.jpg']) };
    const result = await reopenedWithKeptFailure(batches);
    batches[2] = roundBatch(2, ['hero-002.jpg']);

    await act(async () => {
      await result.current.loadRound(2);
    });

    expect(result.current.currentRound).toBe(2);
    expect(result.current.error).toMatch(/writeSelection failed/);
  });

  it('keeps a reopened project’s kept failure when the auto-load fails (BI-108)', async () => {
    const batches: Record<number, RoundBatch> = { 1: roundBatch(1, ['hero-001.jpg']) };
    const result = await reopenedWithKeptFailure(batches);
    delete batches[1];

    await act(async () => {
      await result.current.loadRound();
    });

    expect(result.current.error).toMatch(/writeSelection failed/);
    expect(result.current.error).toMatch(/No rounds found/);
  });

  it('keeps a failure that lands while the switch away is still loading (BI-105)', async () => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, betaId, alphaId, taskId, imageIds } = await twoProjects(fake);
    const release = fake.hold('writeSelection');
    fake.fail('writeSelection');
    let request!: Promise<void>;
    await act(async () => {
      request = result.current.requestNextRound(taskId, imageIds[0]!, 'tighter');
    });

    // Alpha's write fails while Beta's load is still pending.
    const load = persistence.loadSession.bind(persistence);
    let releaseLoad!: () => void;
    const loadHeld = new Promise<void>((resolve) => (releaseLoad = resolve));
    vi.spyOn(persistence, 'loadSession').mockImplementationOnce(async (id) => {
      await loadHeld;
      return load(id);
    });
    await act(async () => result.current.switchSession(betaId));
    await act(async () => {
      release();
      await request;
    });
    await act(async () => releaseLoad());
    await waitFor(() => expect(result.current.session!.id).toBe(betaId));
    await waitFor(() => expect(fake.live()).toBe(BETA));
    expect(result.current.error).toBe(null);

    await switchTo(result, fake.live, alphaId, ALPHA);

    await waitFor(() => expect(result.current.error).toMatch(/writeSelection failed/));
  });

  it('shows a failure kept during a switch whose load fails, since its project stays open (BI-105)', async () => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, alphaId, taskId, imageIds } = await twoProjects(fake);
    const release = fake.hold('writeSelection');
    fake.fail('writeSelection');
    let request!: Promise<void>;
    await act(async () => {
      request = result.current.requestNextRound(taskId, imageIds[0]!, 'tighter');
    });

    let releaseLoad!: () => void;
    const loadHeld = new Promise<void>((resolve) => (releaseLoad = resolve));
    vi.spyOn(persistence, 'loadSession').mockImplementationOnce(async () => {
      await loadHeld;
      return { status: 'absent' };
    });
    await act(async () => result.current.switchSession('never-stored'));
    await act(async () => {
      release();
      await request;
    });
    await act(async () => releaseLoad());

    await waitFor(() => expect(result.current.error).toMatch(/writeSelection failed/));
    expect(result.current.session!.id).toBe(alphaId);
  });

  it('keeps the window open until every overlapping switch has landed (BI-105)', async () => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, betaId, alphaId, taskId, imageIds } = await twoProjects(fake);
    const release = fake.hold('writeSelection');
    fake.fail('writeSelection');
    let request!: Promise<void>;
    await act(async () => {
      request = result.current.requestNextRound(taskId, imageIds[0]!, 'tighter');
    });

    // A switch to Beta is still loading when a later, failing switch lands.
    const load = persistence.loadSession.bind(persistence);
    let releaseLoad!: () => void;
    const loadHeld = new Promise<void>((resolve) => (releaseLoad = resolve));
    vi.spyOn(persistence, 'loadSession').mockImplementation(async (id) => {
      if (id === betaId) await loadHeld;
      return load(id);
    });
    await act(async () => result.current.switchSession(betaId));
    await act(async () => result.current.switchSession('never-stored'));
    await act(async () => {
      release();
      await request;
    });
    await act(async () => releaseLoad());
    await waitFor(() => expect(result.current.session!.id).toBe(betaId));
    await waitFor(() => expect(fake.live()).toBe(BETA));

    await switchTo(result, fake.live, alphaId, ALPHA);

    await waitFor(() => expect(result.current.error).toMatch(/writeSelection failed/));
  });

  it('ends the window when a switch rejects, so the open project’s failures show (BI-105)', async () => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, betaId, alphaId, taskId, imageIds } = await twoProjects(fake);
    vi.spyOn(persistence, 'setActiveSessionId').mockRejectedValueOnce(new Error('storage down'));
    const swallow = (e: unknown) => {
      if (e instanceof Error && e.message === 'storage down') return;
      throw e;
    };
    process.on('unhandledRejection', swallow);
    try {
      await act(async () => result.current.switchSession(betaId));
      await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    } finally {
      process.off('unhandledRejection', swallow);
    }
    expect(result.current.session!.id).toBe(alphaId);

    fake.fail('writeSelection');
    await act(async () => result.current.requestNextRound(taskId, imageIds[0]!, 'tighter'));

    expect(result.current.error).toMatch(/writeSelection failed/);
  });

  it('keeps a failure that lands while its project is being reopened', async () => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, betaId, alphaId, taskId, imageIds } = await twoProjects(fake);
    const release = fake.hold('approvedConflict');
    fake.fail('promoteApproved');
    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await switchTo(result, fake.live, betaId, BETA);

    // Reopen Alpha with its folder found unreadable; the promote fails while
    // the link sync is still in flight.
    const releaseLink = fake.holdLink(true);
    await act(async () => result.current.switchSession(alphaId));
    await waitFor(() => expect(result.current.session!.id).toBe(alphaId));
    await act(async () => release());
    await waitFor(() => expect(fake.writes.map((w) => w.op)).toContain('promoteApproved'));
    await act(async () => releaseLink());

    await waitFor(() => expect(result.current.error).toMatch(/no longer readable/));
    expect(result.current.error).toMatch(/promoteApproved failed/);
  });

  it('does not let a later success wipe a kept failure just shown', async () => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg', 'hero-002.jpg']) });
    const { result, betaId, alphaId, taskId, imageIds } = await twoProjects(fake);
    // The second image's approve waits at its selection write...
    const releaseSelection = fake.hold('writeSelection');
    await act(async () => result.current.setImageDecision(taskId, imageIds[1]!, 'approved'));
    await waitFor(() => expect(fake.writes).toHaveLength(2));
    // ...while the first image's approve fails after the switch.
    const releaseConflict = fake.hold('approvedConflict');
    fake.fail('promoteApproved');
    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await switchTo(result, fake.live, betaId, BETA);
    await act(async () => releaseConflict());
    await waitFor(() => expect(fake.writes).toHaveLength(4));

    await switchTo(result, fake.live, alphaId, ALPHA);
    await waitFor(() => expect(result.current.error).toMatch(/promoteApproved failed/));
    await act(async () => releaseSelection());
    await waitFor(() => expect(fake.writes).toHaveLength(5));

    expect(result.current.error).toMatch(/promoteApproved failed/);
  });

  it('rolls back a cancelled overwrite in its closed project, silently (BI-101)', async () => {
    const asked = stubConfirm(false);
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, betaId, alphaId, taskId, imageIds } = await twoProjects(fake);
    fake.conflicts.push('hero-001.jpg');
    const release = fake.hold('approvedConflict');

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await switchTo(result, fake.live, betaId, BETA);
    await act(async () => release());
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(asked[0]).toContain('in project “Alpha”');
    await waitFor(() => expect(storedDecision(alphaId, taskId, imageIds[0]!)).toBe('undecided'));
    expect(result.current.error).toBe(null);

    await switchTo(result, fake.live, alphaId, ALPHA);

    expect(decision(result, taskId, imageIds[0]!)).toBe('undecided');
    expect(result.current.error).toBe(null);
    expect(fake.writes.map((w) => w.op)).toEqual(['approvedConflict']);
  });

  it('keeps both of two closed-project rollbacks whose loads overlap', async () => {
    stubConfirm(false);
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg', 'hero-002.jpg']) });
    const { result, betaId, alphaId, taskId, imageIds } = await twoProjects(fake);
    fake.conflicts.push('hero-001.jpg', 'hero-002.jpg');
    const releaseFirst = fake.hold('approvedConflict');
    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    const releaseSecond = fake.hold('approvedConflict');
    await act(async () => result.current.setImageDecision(taskId, imageIds[1]!, 'approved'));
    await switchTo(result, fake.live, betaId, BETA);

    // Both cancels load Alpha's stored copy before either saves it.
    await act(async () => {
      releaseFirst();
      releaseSecond();
    });

    await waitFor(() => expect(storedDecision(alphaId, taskId, imageIds[0]!)).toBe('undecided'));
    expect(storedDecision(alphaId, taskId, imageIds[1]!)).toBe('undecided');
  });

  it('leaves a closed project’s stored decision alone once it is no longer approved', async () => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, betaId, alphaId, taskId, imageIds } = await twoProjects(fake);
    const release = fake.hold('approvedConflict');
    fake.fail('promoteApproved');

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await switchTo(result, fake.live, betaId, BETA);
    // Something else moved the stored decision on while the approve was in flight.
    const stored = loadSession(alphaId);
    if (stored.status !== 'ok') throw new Error('Alpha not stored');
    const task = stored.session.tasks.find((t) => t.id === taskId)!;
    task.iterations[0]!.images[0]!.decision = 'kept';
    await persistence.saveSession(stored.session);
    await act(async () => release());
    await waitFor(() => expect(fake.writes.map((w) => w.op)).toContain('promoteApproved'));

    await switchTo(result, fake.live, alphaId, ALPHA);

    await waitFor(() => expect(result.current.error).toMatch(/promoteApproved failed/));
    expect(decision(result, taskId, imageIds[0]!)).toBe('kept');
  });

  it('rolls back in the reopened project when the reopen had already read the stored copy (BI-102)', async () => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, betaId, alphaId, taskId, imageIds } = await twoProjects(fake);
    const release = fake.hold('approvedConflict');
    fake.fail('promoteApproved');
    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await switchTo(result, fake.live, betaId, BETA);

    // The reopen reads Alpha (still approved), then waits before opening it...
    const setActive = persistence.setActiveSessionId.bind(persistence);
    let releaseActive!: () => void;
    const held = new Promise<void>((r) => (releaseActive = r));
    vi.spyOn(persistence, 'setActiveSessionId').mockImplementationOnce(async (id) => {
      await held;
      return setActive(id);
    });
    await act(async () => result.current.switchSession(alphaId));
    // ...so the failed promote's rollback waits behind it, saving nothing yet.
    await act(async () => release());
    await waitFor(() => expect(fake.writes.map((w) => w.op)).toContain('promoteApproved'));
    expect(storedDecision(alphaId, taskId, imageIds[0]!)).toBe('approved');
    expect(result.current.session!.id).toBe(betaId);
    await act(async () => releaseActive());

    await waitFor(() => expect(result.current.session!.id).toBe(alphaId));
    await waitFor(() => expect(decision(result, taskId, imageIds[0]!)).toBe('undecided'));
    await waitFor(() => expect(result.current.error).toMatch(/promoteApproved failed/));
    // The rollback reached storage through the open project's commit.
    await waitFor(() => expect(storedDecision(alphaId, taskId, imageIds[0]!)).toBe('undecided'));
  });

  it('keeps both a closed-project rollback and a switched-away batch whose loads overlap (BI-102)', async () => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, betaId, alphaId, taskId, imageIds } = await twoProjects(fake);
    const provider = installDeferredProvider();
    let generation!: Promise<void>;
    act(() => {
      generation = result.current.generate(taskId, { prompt: 'a hero image' });
    });
    const releaseConflict = fake.hold('approvedConflict');
    fake.fail('promoteApproved');
    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await switchTo(result, fake.live, betaId, BETA);

    // Every load of Alpha's stored copy waits until both writers have started.
    const load = persistence.loadSession.bind(persistence);
    let releaseLoads!: () => void;
    const loadsHeld = new Promise<void>((r) => (releaseLoads = r));
    vi.spyOn(persistence, 'loadSession').mockImplementation(async (id) => {
      if (id === alphaId) await loadsHeld;
      return load(id);
    });
    await act(async () => releaseConflict());
    await waitFor(() => expect(fake.writes.map((w) => w.op)).toContain('promoteApproved'));
    provider.release();
    await act(async () => releaseLoads());
    await act(async () => {
      await generation;
    });

    await waitFor(() => expect(storedDecision(alphaId, taskId, imageIds[0]!)).toBe('undecided'));
    const stored = loadSession(alphaId);
    if (stored.status !== 'ok') throw new Error('Alpha not stored');
    expect(stored.session.tasks.find((t) => t.id === taskId)!.iterations).toHaveLength(2);
  });

  it('shows a switched-away batch in a reopen that loaded first, and keeps it (BI-102)', async () => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, betaId, alphaId, taskId } = await twoProjects(fake);
    const provider = installDeferredProvider();
    let generation!: Promise<void>;
    act(() => {
      generation = result.current.generate(taskId, { prompt: 'a hero image' });
    });
    await switchTo(result, fake.live, betaId, BETA);

    // The reopen loads Alpha, then waits before opening it...
    const setActive = persistence.setActiveSessionId.bind(persistence);
    let releaseActive!: () => void;
    const held = new Promise<void>((r) => (releaseActive = r));
    vi.spyOn(persistence, 'setActiveSessionId').mockImplementationOnce(async (id) => {
      await held;
      return setActive(id);
    });
    await act(async () => result.current.switchSession(alphaId));
    // ...while the batch lands, so it waits behind the reopen.
    provider.release();
    await act(async () => releaseActive());
    await act(async () => {
      await generation;
    });

    await waitFor(() => expect(result.current.session!.id).toBe(alphaId));
    const iterations = () => result.current.session!.tasks.find((t) => t.id === taskId)!.iterations;
    expect(iterations()).toHaveLength(2);
    // The reopened project's next commit does not erase it.
    await act(async () => result.current.renameSession('Alpha renamed'));
    await waitFor(() => {
      const stored = loadSession(alphaId);
      if (stored.status !== 'ok') throw new Error('Alpha not stored');
      expect(stored.session.name).toBe('Alpha renamed');
      expect(stored.session.tasks.find((t) => t.id === taskId)!.iterations).toHaveLength(2);
    });
  });

  it.each([
    ['a later switch', 'switch'],
    ['a new project', 'create'],
  ] as const)('does not open a delayed switch over %s that opened first (BI-102)', async (_label, later) => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, betaId, alphaId } = await twoProjects(fake);

    // Beta's load is held, as a queued write to its stored copy would hold it.
    const load = persistence.loadSession.bind(persistence);
    let releaseLoad!: () => void;
    const loadHeld = new Promise<void>((r) => (releaseLoad = r));
    vi.spyOn(persistence, 'loadSession').mockImplementation(async (id) => {
      if (id === betaId) await loadHeld;
      return load(id);
    });
    await act(async () => result.current.switchSession(betaId));
    if (later === 'switch') await act(async () => result.current.switchSession(alphaId));
    else await act(async () => result.current.createSession('Gamma'));
    const opened = result.current.session!.id;
    expect(opened).not.toBe(betaId);

    await act(async () => releaseLoad());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

    expect(result.current.session!.id).toBe(opened);
    if (later === 'switch') expect(opened).toBe(alphaId);
    else expect(result.current.session!.name).toBe('Gamma');
  });

  it('undoes an approve whose own save lands after the closed-project rollback starts (BI-102)', async () => {
    stubConfirm(false);
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, betaId, alphaId, taskId, imageIds } = await twoProjects(fake);
    fake.conflicts.push('hero-001.jpg');
    const releaseConflict = fake.hold('approvedConflict');

    // The approve's own save is slow.
    const save = persistence.saveSession.bind(persistence);
    let releaseSave!: () => void;
    const saveHeld = new Promise<void>((r) => (releaseSave = r));
    vi.spyOn(persistence, 'saveSession').mockImplementationOnce(async (s) => {
      await saveHeld;
      return save(s);
    });
    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await switchTo(result, fake.live, betaId, BETA);

    // The overwrite is cancelled while that save is still in flight.
    await act(async () => releaseConflict());
    await act(async () => releaseSave());

    await waitFor(() => expect(storedDecision(alphaId, taskId, imageIds[0]!)).toBe('undecided'));
    expect(result.current.error).toBe(null);
  });

  it('says the approve still stands when the stored rollback cannot be saved', async () => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, betaId, alphaId, taskId, imageIds } = await twoProjects(fake);
    const release = fake.hold('approvedConflict');
    fake.fail('promoteApproved');

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await switchTo(result, fake.live, betaId, BETA);
    vi.spyOn(persistence, 'saveSession').mockResolvedValueOnce({ ok: false, error: 'quota' });
    await act(async () => release());
    await waitFor(() => expect(fake.writes.map((w) => w.op)).toContain('promoteApproved'));

    await switchTo(result, fake.live, alphaId, ALPHA);

    await waitFor(() =>
      expect(result.current.error).toMatch(/hero-001\.jpg is still marked approved.*approved\/ lacks it/),
    );
    expect(decision(result, taskId, imageIds[0]!)).toBe('approved');
  });
});

/**
 * The other side of pinning: while a bound project's own folder is not live
 * (its `/link` still in flight after a switch, rejected, or the link lagging on
 * another project's folder) a write has no root to pin. It writes nothing and
 * *says so*. The decision itself stands, as it does in an unbound project: the
 * hook cannot tell a folder still linking from a rejected one, and refusing
 * the decision would strand every approve in a project whose folder moved.
 */
describe('a bound project whose folder is not live writes nothing, out loud (BI-093)', () => {
  async function boundAlpha() {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result } = renderHook(() => useWorkspace(fake.api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, '/Code/alpha/imagegen');
    const hero = await loadHero(result, 1);
    const decision = () =>
      result.current.session!.tasks.find((t) => t.id === hero.taskId)?.iterations[0]!.images[0]!
        .decision;
    return { fake, result, decision, ...hero };
  }

  it('keeps an approve in the project and says approved/ lacks it', async () => {
    const { fake, result, decision, taskId, imageIds } = await boundAlpha();
    fake.point(null);

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));

    expect(decision()).toBe('approved');
    expect(result.current.error).toMatch(/not linked right now.*approved\/ lacks hero-001\.jpg/);
    expect(fake.writes).toEqual([]);
  });

  it('lets an approve be cleared and says approved/ still has it', async () => {
    const { fake, result, decision, taskId, imageIds } = await boundAlpha();
    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await waitFor(() => expect(fake.writes).toHaveLength(3));
    fake.point(null);

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'discarded'));

    expect(decision()).toBe('discarded');
    expect(result.current.error).toMatch(/not linked right now.*approved\/ still has hero-001\.jpg/);
    expect(fake.writes).toHaveLength(3);
  });

  it('never pins a live root that is another project’s folder', async () => {
    const { fake, result, taskId, imageIds } = await boundAlpha();
    fake.point('/Code/omega/imagegen');

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await act(async () => result.current.requestNextRound(taskId, imageIds[0]!, 'tighter'));

    expect(fake.writes).toEqual([]);
    expect(result.current.error).toMatch(/not linked right now.*next-round request was not saved/);
  });

  it('deletes the task but says its approved/ copies were left on disk', async () => {
    const { fake, result, taskId, imageIds } = await boundAlpha();
    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await waitFor(() => expect(fake.writes).toHaveLength(3));
    fake.point(null);

    await act(async () => result.current.deleteTask(taskId, { removeApproved: true }));

    expect(result.current.session!.tasks.find((t) => t.id === taskId)).toBeUndefined();
    expect(result.current.error).toMatch(/not linked right now.*still on disk/);
    expect(fake.writes).toHaveLength(3);
  });
});

/**
 * `loadRound` awaits a round list and round reads before it commits. A project
 * switch in that window used to ingest the batch into the session the load
 * captured and commit it back over the project now open; an edit made to the
 * same project in that window was overwritten by the capture (BI-098).
 */
describe('a round load belongs to the project it started for (BI-098)', () => {
  type Hook = { current: ReturnType<typeof useWorkspace> };

  /** Beta linked to its own folder, then Alpha linked and open. */
  async function alphaAndBeta(fake: ReturnType<typeof pinningImagegen>) {
    const { result } = renderHook(() => useWorkspace(fake.api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, '/Code/beta/imagegen');
    const betaId = result.current.session!.id;
    await act(async () => result.current.createSession('Alpha'));
    await link(result, '/Code/alpha/imagegen');
    return { result, alphaId: result.current.session!.id, betaId };
  }

  async function open(result: Hook, id: string) {
    await act(async () => result.current.switchSession(id));
    await waitFor(() => expect(result.current.session!.id).toBe(id));
  }

  it.each([
    ['an ingest-missing load', undefined],
    ['a named-round load', 1],
  ] as const)('drops %s when the project switches mid-read', async (_label, round) => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result, alphaId, betaId } = await alphaAndBeta(fake);
    const release = fake.holdReads();

    let load!: Promise<string[] | null>;
    await act(async () => {
      load = result.current.loadRound(round);
    });
    await open(result, betaId);
    let loaded: string[] | null | undefined;
    await act(async () => {
      release();
      loaded = await load;
    });

    expect(loaded).toBe(null);
    expect(result.current.session!.id).toBe(betaId);
    expect(result.current.session!.tasks).toEqual([]);
    expect(result.current.error).toBe(null);
    await open(result, alphaId);
    expect(result.current.session!.tasks).toEqual([]);
  });

  it('keeps a decision made on the same project while the read was in flight', async () => {
    const batches: Record<number, RoundBatch> = { 1: roundBatch(1, ['hero-001.jpg']) };
    const fake = pinningImagegen(batches);
    const { result } = await alphaAndBeta(fake);
    const { taskId, imageIds } = await loadHero(result, 1);
    batches[2] = roundBatch(2, ['hero-002.jpg']);
    const release = fake.holdReads();

    let load!: Promise<string[] | null>;
    await act(async () => {
      load = result.current.loadRound();
    });
    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'kept'));
    await act(async () => {
      release();
      await load;
    });

    const task = result.current.session!.tasks.find((t) => t.id === taskId)!;
    expect(task.iterations).toHaveLength(2);
    expect(task.iterations[0]!.images[0]!.decision).toBe('kept');
  });

  it('ingests a round once when two loads overlap', async () => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result } = await alphaAndBeta(fake);
    const release = fake.holdReads();

    let first!: Promise<string[] | null>;
    let second!: Promise<string[] | null>;
    await act(async () => {
      first = result.current.loadRound();
      second = result.current.loadRound();
    });
    let outcomes: Array<string[] | null> = [];
    await act(async () => {
      release();
      outcomes = await Promise.all([first, second]);
    });

    const heroes = result.current.session!.tasks.filter((t) => t.name === 'Hero');
    expect(heroes).toHaveLength(1);
    // The second fold found r1 already held and left the first one's task alone.
    expect(outcomes).toEqual([[heroes[0]!.id], []]);
  });
});

describe('adopting the pre-BI-047 app-wide root', () => {
  it('binds it to the project open at first load, then forgets the key', async () => {
    localStorage.setItem('blastimage:imagegen-root', '/Code/legacy/imagegen');
    const { api, live } = bindingImagegen();

    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.session?.imagegenRoot).toBe('/Code/legacy/imagegen'));

    expect(live()).toBe('/Code/legacy/imagegen');
    expect(localStorage.getItem('blastimage:imagegen-root')).toBe(null);
  });

  it('does not hand the same folder to a project created afterwards', async () => {
    localStorage.setItem('blastimage:imagegen-root', '/Code/legacy/imagegen');
    const { api, live } = bindingImagegen();
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.session?.imagegenRoot).toBe('/Code/legacy/imagegen'));

    await act(async () => result.current.createSession('Beta'));

    expect(result.current.session!.imagegenRoot ?? null).toBe(null);
    expect(live()).toBe(null);
  });
});

/**
 * The round list belongs to the folder that produced it. BI-047 made the
 * folder a property of the project, so an unlink (or a switch to a project
 * with no folder) has to empty the list *immediately* — a switched project
 * showing the previous repo's rounds is the failure this pins.
 *
 * Characterization coverage added by BI-050 before rewriting where the clear
 * happens: it passes against the discover effect's `!linked` branch and
 * against the render-time adjustment that replaced it.
 */
describe('availableRounds tracks the linked folder (BI-047)', () => {
  it('discovers rounds while linked and empties the list the moment the link drops', async () => {
    const { api } = recordingImagegen({ 1: roundBatch(1, ['hero-001.jpg']), 2: roundBatch(2, []) });

    const { result, rerender } = renderHook(({ a }: { a: ImagegenApi }) => useWorkspace(a), {
      initialProps: { a: api },
    });
    await waitFor(() => expect(result.current.ready).toBe(true));
    await waitFor(() => expect(result.current.availableRounds).toEqual([1, 2]));

    // A project switch to one with no folder: same shape the provider serves
    // when `root` goes back to null.
    const unlinked: ImagegenApi = { ...api, root: null, linked: false, listRounds: async () => [] };
    await act(async () => {
      rerender({ a: unlinked });
    });

    expect(result.current.availableRounds).toEqual([]);
  });

  it('re-discovers when a folder is linked again', async () => {
    const { api } = recordingImagegen({ 3: roundBatch(3, ['hero-003.jpg']) });
    const unlinked: ImagegenApi = { ...api, root: null, linked: false, listRounds: async () => [] };

    const { result, rerender } = renderHook(({ a }: { a: ImagegenApi }) => useWorkspace(a), {
      initialProps: { a: unlinked },
    });
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.availableRounds).toEqual([]);

    await act(async () => {
      rerender({ a: api });
    });

    await waitFor(() => expect(result.current.availableRounds).toEqual([3]));
  });
});

describe('loadRound no-arg ingests missing rounds only (BI-053.3)', () => {
  it('ingests every on-disk round the session does not already hold', async () => {
    const { api } = recordingImagegen({
      1: roundBatch(1, ['hero-001.jpg']),
      2: roundBatch(2, ['hero-002.jpg']),
    });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await waitFor(() => expect(result.current.availableRounds).toEqual([1, 2]));

    await act(async () => {
      await result.current.loadRound();
    });

    expect(result.current.currentRound).toBe(2);
    const task = result.current.session!.tasks.find((t) => t.name === 'Hero')!;
    expect(task.iterations).toHaveLength(2);
  });

  it('keeps review decisions when the same rounds are refreshed', async () => {
    const { api } = recordingImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));

    const { taskId, imageIds } = await loadHero(result, 1);
    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    const keptId = imageIds[0]!;

    await act(async () => {
      await result.current.loadRound();
    });

    const task = result.current.session!.tasks.find((t) => t.id === taskId)!;
    const image = task.iterations[0]!.images[0]!;
    expect(image.id).toBe(keptId);
    expect(image.decision).toBe('approved');
  });

  it('ingests a newly appeared round without rewriting an earlier one', async () => {
    const batches: Record<number, RoundBatch> = {
      1: roundBatch(1, ['hero-001.jpg']),
    };
    const { api } = recordingImagegen(batches);
    // recordingImagegen closes over `batches`, so growing it is how ↻ sees r2.
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));

    const { taskId, imageIds } = await loadHero(result, 1);
    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'kept'));

    batches[2] = roundBatch(2, ['hero-002.jpg']);
    await act(async () => {
      await result.current.loadRound();
    });

    const task = result.current.session!.tasks.find((t) => t.id === taskId)!;
    expect(task.iterations).toHaveLength(2);
    expect(task.iterations[0]!.images[0]!.decision).toBe('kept');
    expect(task.iterations[0]!.images[0]!.id).toBe(imageIds[0]);
    expect(result.current.currentRound).toBe(1);
    expect(result.current.availableRounds).toEqual([1, 2]);
  });

  it('setCurrentRound persists the view without re-ingesting', async () => {
    const { api } = recordingImagegen({
      1: roundBatch(1, ['hero-001.jpg']),
      2: roundBatch(2, ['hero-002.jpg']),
    });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => {
      await result.current.loadRound();
    });
    expect(result.current.currentRound).toBe(2);
    const imageId = result.current.session!.tasks[0]!.iterations[0]!.images[0]!.id;

    await act(async () => result.current.setCurrentRound(1));
    expect(result.current.currentRound).toBe(1);
    expect(result.current.session!.tasks[0]!.iterations[0]!.images[0]!.id).toBe(imageId);
  });
});

/**
 * A load reports its failures and takes them back when it succeeds, without
 * touching what anything else put on the banner (BI-108).
 */
describe('loadRound clears only its own banner message (BI-108)', () => {
  const NO_ROUNDS = /No rounds found/;

  async function mounted(batches: Record<number, RoundBatch>) {
    const fake = recordingImagegen(batches);
    const { result } = renderHook(() => useWorkspace(fake.api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    return { result, api: fake.api };
  }

  it.each([
    ['an ingest-missing load', undefined],
    ['a named-round load', 1],
  ] as const)('clears a stale “no rounds” banner on %s that succeeds', async (_label, round) => {
    const batches: Record<number, RoundBatch> = {};
    const { result } = await mounted(batches);
    await act(async () => {
      await result.current.loadRound();
    });
    expect(result.current.error).toMatch(NO_ROUNDS);

    batches[1] = roundBatch(1, ['hero-001.jpg']);
    await act(async () => {
      await result.current.loadRound(round);
    });

    expect(result.current.error).toBe(null);
  });

  it('clears a failed round read once the read succeeds', async () => {
    const { result, api } = await mounted({ 1: roundBatch(1, ['hero-001.jpg']) });
    const read = api.readRound;
    api.readRound = async () => ({ ok: false, error: 'round.json is unreadable' });
    await act(async () => {
      await result.current.loadRound();
    });
    expect(result.current.error).toBe('round.json is unreadable');

    api.readRound = read;
    await act(async () => {
      await result.current.loadRound();
    });

    expect(result.current.error).toBe(null);
  });

  it('clears the unlinked-folder banner once a linked load succeeds', async () => {
    const { api } = recordingImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const unlinked: ImagegenApi = { ...api, root: null, linked: false };
    const { result, rerender } = renderHook(({ a }: { a: ImagegenApi }) => useWorkspace(a), {
      initialProps: { a: unlinked },
    });
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => {
      await result.current.loadRound();
    });
    expect(result.current.error).toBe(UNLINKED_FOLDER_MESSAGE);

    await act(async () => {
      rerender({ a: api });
    });
    await act(async () => {
      await result.current.loadRound();
    });

    expect(result.current.error).toBe(null);
  });

  it('takes back a next-round request’s link-first prompt once a load succeeds', async () => {
    const { api } = recordingImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const unlinked: ImagegenApi = { ...api, root: null, linked: false };
    const { result, rerender } = renderHook(({ a }: { a: ImagegenApi }) => useWorkspace(a), {
      initialProps: { a: api },
    });
    await waitFor(() => expect(result.current.ready).toBe(true));
    const { taskId, imageIds } = await loadHero(result, 1);
    await act(async () => {
      rerender({ a: unlinked });
    });
    await act(async () => result.current.requestNextRound(taskId, imageIds[0]!, 'tighter'));
    expect(result.current.error).toBe(UNLINKED_FOLDER_MESSAGE);

    await act(async () => {
      rerender({ a: api });
    });
    await loadHero(result, 1);

    expect(result.current.error).toBe(null);
  });

  it('leaves another operation’s banner when it fails and when it succeeds', async () => {
    const batches: Record<number, RoundBatch> = {};
    const { result } = await mounted(batches);
    await act(async () => result.current.importTasks('not json'));
    const other = result.current.error!;
    expect(other).not.toBe(null);

    await act(async () => {
      await result.current.loadRound();
    });
    expect(result.current.error).toContain(other);
    expect(result.current.error).toMatch(NO_ROUNDS);

    // A repeat failure replaces its own message instead of stacking it.
    await act(async () => {
      await result.current.loadRound();
    });
    expect(result.current.error!.match(/No rounds found/g)).toHaveLength(1);

    batches[1] = roundBatch(1, ['hero-001.jpg']);
    await act(async () => {
      await result.current.loadRound();
    });
    expect(result.current.error).toBe(other);
  });
});

describe('iterate save ack (BI-057)', () => {
  it('names the written selection.json and the terminal next step', async () => {
    const { api, selections } = recordingImagegen({
      1: roundBatch(1, ['hero-001.jpg']),
    });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, RECORDING_ROOT);
    const { taskId, imageIds } = await loadHero(result, 1);

    await act(async () => {
      await result.current.requestNextRound(taskId, imageIds[0]!, 'a tighter crop');
    });

    expect(selections).toEqual([
      {
        round: 1,
        tasks: [
          expect.objectContaining({
            decision: 'iterate',
            keeper: 'hero-001.jpg',
            nextPrompt: 'a tighter crop',
          }),
        ],
      },
    ]);
    expect(result.current.error).toBeNull();
    expect(result.current.notice).toBe(
      'Saved rounds/r1/selection.json. Next: run /blast-iterate, then ↻ Refresh rounds.',
    );

    act(() => result.current.dismissNotice());
    expect(result.current.notice).toBeNull();
  });

  it('judges a clip’s prompt mode against its own motion prompt, not the still’s base (BI-078.4)', async () => {
    const { api, selections } = recordingImagegen({
      1: roundBatch(1, ['hero-001.mp4']),
    });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, RECORDING_ROOT);
    const { taskId, imageIds } = await loadHero(result, 1);
    await act(async () => result.current.setTaskPrompt(taskId, 'the still prompt'));

    await act(async () => {
      await result.current.requestNextRound(taskId, imageIds[0]!, 'a hero image\n\nRefine: slower');
    });

    expect(selections[0]!.tasks[0]).toMatchObject({ promptMode: 'append' });
  });

  it('writes the same iterate entry for a clip take and names /blast-animate (BI-078.4)', async () => {
    const { api, selections } = recordingImagegen({
      1: roundBatch(1, ['hero-001.mp4']),
    });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, RECORDING_ROOT);
    const { taskId, imageIds } = await loadHero(result, 1);

    await act(async () => {
      await result.current.requestNextRound(taskId, imageIds[0]!, 'slower push-in');
    });

    expect(selections).toEqual([
      {
        round: 1,
        tasks: [
          expect.objectContaining({ decision: 'iterate', keeper: 'hero-001.mp4', nextPrompt: 'slower push-in' }),
        ],
      },
    ]);
    expect(result.current.notice).toBe(
      'Saved rounds/r1/selection.json. Next: run /blast-animate, then ↻ Refresh rounds.',
    );
  });

  it('does not claim a save when the write fails', async () => {
    const { api } = recordingImagegen({
      1: roundBatch(1, ['hero-001.jpg']),
    });
    api.writeSelection = async () => ({ ok: false, error: 'disk full' });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, RECORDING_ROOT);
    const { taskId, imageIds } = await loadHero(result, 1);

    await act(async () => {
      await result.current.requestNextRound(taskId, imageIds[0]!, 'a tighter crop');
    });

    expect(result.current.notice).toBeNull();
    expect(result.current.error).toBe('disk full');
  });

  it('clears a previous save notice when the next write fails', async () => {
    const { api } = recordingImagegen({
      1: roundBatch(1, ['hero-001.jpg']),
    });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, RECORDING_ROOT);
    const { taskId, imageIds } = await loadHero(result, 1);

    await act(async () => {
      await result.current.requestNextRound(taskId, imageIds[0]!, 'first');
    });
    expect(result.current.notice).toContain('selection.json');

    api.writeSelection = async () => ({ ok: false, error: 'disk full' });
    await act(async () => {
      await result.current.requestNextRound(taskId, imageIds[0]!, 'second');
    });

    expect(result.current.notice).toBeNull();
    expect(result.current.error).toBe('disk full');
  });
});

describe('captured mutators build on the latest session (BI-094)', () => {
  it('keeps every ref when several are added through one captured addRefImage', async () => {
    const { result } = renderHook(() => useWorkspace());
    await waitFor(() => expect(result.current.ready).toBe(true));

    // ReferenceLibrary's ingest loop holds the callback from the render the
    // drop happened in, and calls it once per file.
    const addRefImage = result.current.addRefImage;
    const sessionId = result.current.session!.id;
    await act(async () => {
      addRefImage(newRefImage('a.png', 'data:image/png;base64,a', 'image/png', 1, 1), sessionId);
      addRefImage(newRefImage('b.png', 'data:image/png;base64,b', 'image/png', 1, 1), sessionId);
    });

    // pre-fix: ['b.png'] — the second add rebuilt from the pre-first-add session
    expect(result.current.session!.refLibrary.map((r) => r.name)).toEqual(['a.png', 'b.png']);
  });

  it('refuses a ref for a project that is no longer open (BI-099)', async () => {
    const { result } = renderHook(() => useWorkspace());
    await waitFor(() => expect(result.current.ready).toBe(true));
    const alphaId = result.current.session!.id;

    // The upload started in Alpha; its first file lands there.
    const addRefImage = result.current.addRefImage;
    let added: boolean | undefined;
    await act(async () => {
      added = addRefImage(newRefImage('a.png', 'data:image/png;base64,a', 'image/png', 1, 1), alphaId);
    });
    expect(added).toBe(true);

    // The user opens Beta before the second file has decoded.
    await act(async () => result.current.createSession('Beta'));
    const betaId = result.current.session!.id;
    expect(betaId).not.toBe(alphaId);
    await act(async () => {
      added = addRefImage(newRefImage('b.png', 'data:image/png;base64,b', 'image/png', 1, 1), alphaId);
    });

    // pre-fix: Beta's library read ['b.png']
    expect(added).toBe(false);
    expect(result.current.session!.refLibrary).toEqual([]);

    // Alpha keeps only the file that finished before the switch.
    await act(async () => result.current.switchSession(alphaId));
    await waitFor(() => expect(result.current.session!.id).toBe(alphaId));
    expect(result.current.session!.refLibrary.map((r) => r.name)).toEqual(['a.png']);
  });

  it('keeps every task when several are added through one captured addTask', async () => {
    const { result } = renderHook(() => useWorkspace());
    await waitFor(() => expect(result.current.ready).toBe(true));

    const addTask = result.current.addTask;
    await act(async () => {
      addTask('One');
      addTask('Two');
    });

    expect(result.current.session!.tasks.map((t) => t.name)).toEqual(['One', 'Two']);
  });

  it('promotes an approve made through a callback captured before the round loaded', async () => {
    const { api, promoted, selections } = recordingImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, RECORDING_ROOT);

    // Captured from a render whose session has no Hero task yet.
    const setImageDecision = result.current.setImageDecision;
    const { taskId, imageIds } = await loadHero(result, 1);

    await act(async () => setImageDecision(taskId, imageIds[0]!, 'approved'));

    // pre-fix: the approve handler searched the captured session, found no
    // image, and skipped the promote while the decision still read 'approved'.
    await waitFor(() => expect(promoted).toEqual(['hero-001.jpg']));
    await waitFor(() => expect(selections).toHaveLength(1));
  });

  it('writes a next-round request made through a callback captured before the round loaded (BI-107)', async () => {
    const { api, selections } = recordingImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await link(result, RECORDING_ROOT);

    // Captured from a render whose session has no Hero task yet.
    const requestNextRound = result.current.requestNextRound;
    const { taskId, imageIds } = await loadHero(result, 1);

    await act(async () => requestNextRound(taskId, imageIds[0]!, 'tighter'));

    // pre-fix: the request searched the captured session, found no image, and wrote nothing.
    expect(selections).toHaveLength(1);
  });

  it.each([
    ['its folder is live', true],
    ['its folder is not live', false],
  ] as const)('leaves the open project untouched by a request held from another project when %s (BI-107)', async (_label, betaLive) => {
    const fake = pinningImagegen({ 1: roundBatch(1, ['hero-001.jpg']) });
    const { result } = renderHook(() => useWorkspace(fake.api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    // Alpha is unbound: the live link only lets its round load, since an unbound
    // project pins no root (BI-112).
    fake.point('/Code/alpha/imagegen');
    const { taskId, imageIds } = await loadHero(result, 1);
    const requestNextRound = result.current.requestNextRound;

    // The feedback modal's submit is held while the operator opens Beta, bound to its own folder.
    await act(async () => result.current.createSession('Beta'));
    await link(result, '/Code/beta/imagegen');
    // Beta's folder lagging behind it: the pin would refuse, if it were reached.
    if (!betaLive) fake.point(null);
    await act(async () => requestNextRound(taskId, imageIds[0]!, 'tighter'));

    // pre-fix: Alpha's iterate entry landed in Beta's selection.json (folder live),
    // or Beta's banner carried a folder error for a request it never made (not live).
    expect(fake.writes).toEqual([]);
    expect(result.current.error).toBe(null);
    expect(result.current.notice).toBe(null);
  });
});

describe('an unbound project pins no root (BI-112)', () => {
  it('writes nothing into a live folder it is not bound to', async () => {
    // The live link is another folder's, as a closure captured before a switch reads it.
    const { api, promoted, unpromoted, selections } = recordingImagegen({
      1: roundBatch(1, ['hero-001.jpg']),
    });
    const { result } = renderHook(() => useWorkspace(api));
    await waitFor(() => expect(result.current.ready).toBe(true));
    const { taskId, imageIds } = await loadHero(result, 1);
    expect(result.current.session!.imagegenRoot ?? null).toBe(null);

    await act(async () => result.current.setImageDecision(taskId, imageIds[0]!, 'approved'));
    await act(async () => result.current.requestNextRound(taskId, imageIds[0]!, 'tighter'));
    // The next-round request asks for a folder, as it does for any unbound project.
    expect(result.current.error).toBe(UNLINKED_FOLDER_MESSAGE);
    await act(async () => result.current.deleteTask(taskId, { removeApproved: true }));

    // pre-fix: the approve promoted hero-001.jpg into /imagegen and wrote two entries there.
    expect(promoted).toEqual([]);
    expect(unpromoted).toEqual([]);
    expect(selections).toEqual([]);
  });
});
