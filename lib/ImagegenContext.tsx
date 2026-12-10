'use client';

/**
 * blastimage — linked imagegen folder context (BI-024.1 · server adapter BI-045 · picker BI-046 · binding BI-047)
 *
 * Serves whichever `imagegen/` root is currently live: turns `imagegen:` path
 * URLs into servable `/api/imagegen/file` URLs, and exposes the read/write API
 * the workspace hook uses to load round batches and record decisions.
 *
 * It no longer *decides* which root that is. BI-047 made the folder a property
 * of the project, so `lib/useWorkspace.ts` points the link at the active
 * project's bound root through {@link ImagegenApi.setLinkedRoot} — on mount, on
 * every project switch, and when the operator links a folder. Holding the
 * choice here is what let one project's stored `imagegen:` URLs resolve against
 * another repo's folder.
 *
 * BI-045 moved the filesystem work from the browser to the app's own localhost
 * routes. The File System Access API this originally used is Chromium-only, so
 * Safari and Brave could not link a folder at all. The public {@link ImagegenApi}
 * is unchanged across that swap — `useWorkspace` and `ResolvedImage` never knew
 * which side of the wire the bytes came from.
 *
 * Two members are now vestigial by design rather than removed:
 * `retainDisplayUrl` has nothing to pin (a route URL is not an object URL the
 * provider must keep alive), and `blobEpoch` survives as the cache-buster
 * appended to a reloaded round's image URLs — the same staleness signal
 * BI-042.2 introduced, spent on HTTP caching instead of `URL.revokeObjectURL`.
 */

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import {
  approvedConflict as approvedConflictRequest,
  browseDirectory,
  imagegenFileUrl,
  linkImagegenRoot,
  listRounds as listRoundsRequest,
  promoteApproved as promoteApprovedRequest,
  readRoundBatch,
  removeApproved as removeApprovedRequest,
  suggestedRoots,
  writeRoundSelection as writeRoundSelectionRequest,
} from './imagegenClient';
import { resolveImageBlob, type ImageBlobResolver } from './imageBlob';
import type { DirectoryListing } from './imagegenServerFs';
import { imagegenPathFromUrl, isImagegenUrl } from './imagegenUrl';
import type { RoundBatch, RoundSummary } from './roundBatch';
import type { RoundSelectionTask } from './roundSelection';
import type { Result } from './storage';
import { UNLINKED_FOLDER_MESSAGE as UNLINKED } from './types';

/**
 * What {@link ImagegenApi.setLinkedRoot} yields (BI-061). The `superseded`
 * failure is a call a later one overtook: it applied nothing, and the later
 * call owns the link — so it is neither the folder's answer nor a rejection.
 */
export type LinkResult =
  | Result<string | null>
  | { ok: false; error: string; superseded: true };

/** Imagegen surface consumed by {@link useWorkspace} for round ingest + selection writes. */
export interface ImagegenApi {
  /** Absolute path of the folder currently being served, or `null`. */
  root: string | null;
  /** Convenience for `root !== null`, which is what most consumers actually ask. */
  linked: boolean;
  /**
   * Points the live link at `path`, or unlinks with `null` (BI-047); yields the
   * canonical root. A path the server rejects leaves the link **cleared**, never
   * pointing at whatever was live before — a project whose folder has moved must
   * not silently inherit the previous project's. The latest call wins (BI-061):
   * one overtaken while its `/link` request was in flight comes back
   * `superseded` and leaves the link alone. Handed a different folder, it
   * clears the live root *before* that request (BI-093), so nothing reads the
   * previous project's folder while the next one is still being validated.
   */
  setLinkedRoot: (path: string | null) => Promise<LinkResult>;
  /** Subdirectories of `path` for the picker's tree; absent `path` starts at home (BI-046). */
  browse: (path?: string) => Promise<Result<DirectoryListing>>;
  /** Absolute paths worth offering as the picker's shortcuts (BI-046). */
  suggestRoots: () => Promise<string[]>;
  listRounds: () => Promise<RoundSummary[]>;
  readRound: (round: number) => Promise<Result<RoundBatch>>;
  /*
   * The writes below take their root explicitly instead of reading the live
   * link (BI-093). An approve, an undo, or a delete's retraction spans several
   * awaited calls, and a project switch between them re-points the link — so
   * each operation pins the root it started under and hands it to every write,
   * keeping `approved/` and `selection.json` in the repo the project came from.
   */
  writeSelection: (
    root: string,
    round: number,
    tasks: RoundSelectionTask[],
    selectedAt: string,
  ) => Promise<Result<void>>;
  promoteApproved: (root: string, round: number, keeperFilename: string) => Promise<Result<void>>;
  /** Inverse of {@link ImagegenApi.promoteApproved} — clears a mis-clicked approve (BI-030.2). */
  unpromoteApproved: (root: string, keeperFilename: string) => Promise<Result<void>>;
  /** True when {@link ImagegenApi.promoteApproved} would replace a different image (BI-032). */
  approvedConflict: (
    root: string,
    round: number,
    keeperFilename: string,
  ) => Promise<Result<boolean>>;
  resolveDisplayUrl: (url: string) => Promise<string>;
  /**
   * Bumped whenever a round is (re)loaded, so images already on screen re-resolve
   * onto the bytes now on disk instead of a cached copy (BI-042.2). Consumers
   * list it in their resolve effect's deps; since BI-045 it also rides along as
   * the `v=` parameter that defeats the browser's own HTTP cache.
   */
  blobEpoch: number;
  /**
   * Marks `blobUrl` as on screen. Retained for the consumer contract BI-042.2
   * established; with images served over HTTP there is no object URL whose
   * lifetime the provider owns, so this is a no-op returning a no-op release.
   */
  retainDisplayUrl: (blobUrl: string) => () => void;
  /** The sole URL→bytes path (BI-029.2) — see {@link import('./imageBlob').resolveImageBlob}. */
  resolveBlob: ImageBlobResolver;
}

const ImagegenContext = createContext<ImagegenApi | null>(null);

const NO_RELEASE = (): void => {};

export function ImagegenProvider({ children }: { children: ReactNode }) {
  // `rootRef` is what the callbacks read, so linking a folder does not re-mint
  // every one of them; `root` is the same value as state, for rendering.
  const rootRef = useRef<string | null>(null);
  const [root, setRoot] = useState<string | null>(null);
  const [blobEpoch, setBlobEpoch] = useState(0);
  // Numbers each setLinkedRoot call, so a `/link` answer for a project the
  // operator has since left cannot land on the one they opened (BI-061).
  const linkCallRef = useRef(0);

  const setLinkedRoot = useCallback(
    async (path: string | null): Promise<LinkResult> => {
      const call = ++linkCallRef.current;
      const apply = (next: string | null): void => {
        rootRef.current = next;
        setRoot(next);
      };
      if (path === null) {
        apply(null);
        return { ok: true, value: null };
      }
      // A different folder stops serving the old one now, not when `/link`
      // answers: until then the previous project's root would still be live
      // under the project the operator just opened (BI-093).
      if (path !== rootRef.current) apply(null);
      const result = await linkImagegenRoot(path);
      if (call !== linkCallRef.current) {
        return { ok: false, error: `Linking ${path} was overtaken by a later link.`, superseded: true };
      }
      // Clear on failure rather than leaving the previous project's folder live
      // under a project that does not own it (BI-047).
      apply(result.ok ? result.value : null);
      return result;
    },
    [],
  );

  const browse = useCallback(
    async (path?: string): Promise<Result<DirectoryListing>> => browseDirectory(path),
    [],
  );

  const suggestRoots = useCallback(async (): Promise<string[]> => suggestedRoots(), []);

  const listRounds = useCallback(async (): Promise<RoundSummary[]> => {
    const root = rootRef.current;
    if (!root) return [];
    return listRoundsRequest(root);
  }, []);

  const readRound = useCallback(async (round: number): Promise<Result<RoundBatch>> => {
    const root = rootRef.current;
    if (!root) return { ok: false, error: UNLINKED };
    // Wake displaying consumers onto the bytes now on disk — a round rerun in
    // the terminal rewrites `rounds/r<N>/` under the URLs they are showing.
    setBlobEpoch((e) => e + 1);
    return readRoundBatch(root, round);
  }, []);

  // Writes go to the root the caller pinned, never `rootRef` (BI-093).
  const writeSelection = useCallback(
    (
      root: string,
      round: number,
      tasks: RoundSelectionTask[],
      selectedAt: string,
    ): Promise<Result<void>> => writeRoundSelectionRequest(root, round, tasks, selectedAt),
    [],
  );

  const promoteApproved = useCallback(
    (root: string, round: number, keeperFilename: string): Promise<Result<void>> =>
      promoteApprovedRequest(root, round, keeperFilename),
    [],
  );

  const unpromoteApproved = useCallback(
    (root: string, keeperFilename: string): Promise<Result<void>> =>
      removeApprovedRequest(root, keeperFilename),
    [],
  );

  const approvedConflict = useCallback(
    (root: string, round: number, keeperFilename: string): Promise<Result<boolean>> =>
      approvedConflictRequest(root, round, keeperFilename),
    [],
  );

  const resolveDisplayUrl = useCallback(
    (url: string): Promise<string> => {
      if (!isImagegenUrl(url)) return Promise.resolve(url);
      const root = rootRef.current;
      if (!root) return Promise.resolve(url);
      return Promise.resolve(imagegenFileUrl(root, imagegenPathFromUrl(url), blobEpoch));
    },
    [blobEpoch],
  );

  const retainDisplayUrl = useCallback((): (() => void) => NO_RELEASE, []);

  const resolveBlob = useCallback(
    async (url: string): Promise<Blob> => resolveImageBlob(url, rootRef.current),
    [],
  );

  // Stable identity except when linked/blobEpoch (or a callback) change —
  // without this, every provider re-render mints a new object and re-fires
  // useWorkspace's [imagegen, imagegen.linked] listRounds() effect (BI-042.4).
  const value = useMemo<ImagegenApi>(
    () => ({
      root,
      linked: root !== null,
      setLinkedRoot,
      browse,
      suggestRoots,
      listRounds,
      readRound,
      writeSelection,
      promoteApproved,
      unpromoteApproved,
      approvedConflict,
      resolveDisplayUrl,
      blobEpoch,
      retainDisplayUrl,
      resolveBlob,
    }),
    [
      root,
      setLinkedRoot,
      browse,
      suggestRoots,
      listRounds,
      readRound,
      writeSelection,
      promoteApproved,
      unpromoteApproved,
      approvedConflict,
      resolveDisplayUrl,
      blobEpoch,
      retainDisplayUrl,
      resolveBlob,
    ],
  );

  return <ImagegenContext.Provider value={value}>{children}</ImagegenContext.Provider>;
}

/** Returns the imagegen API; must run under {@link ImagegenProvider}. */
export function useImagegen(): ImagegenApi {
  const ctx = useContext(ImagegenContext);
  if (!ctx) {
    throw new Error('useImagegen must be used within ImagegenProvider');
  }
  return ctx;
}
