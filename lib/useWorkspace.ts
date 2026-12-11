'use client';

/**
 * blastimage — workspace React hook (BI-003)
 *
 * Binds the pure {@link import('./workspace')} mutations to React state and the
 * BI-002 {@link import('./storage')} persistence layer. On mount it loads the
 * active session (bootstrapping a default one if storage is empty), and every
 * mutator applies a pure transform, persists the result, and surfaces a
 * save failure (quota / unavailable) via {@link UseWorkspace.error} instead of
 * throwing.
 *
 * `activeTaskId` is UI-only selection state — the model has no "active task"
 * field — so it is not persisted and resets to the first task on a session
 * switch.
 *
 * Since BI-047 this hook also owns *which* `imagegen/` folder is live. The root
 * is a property of the project (`Session.imagegenRoot`), so every path that
 * changes the open project — mount, switch, create, import — re-points the link
 * through `imagegen.setLinkedRoot`. Keeping those in step is what guarantees the
 * root-relative `imagegen:` URLs on screen resolve against the folder they were
 * ingested from.
 */

import { useEffect, useRef, useState } from 'react';

import type { ImagegenApi, LinkResult } from './ImagegenContext';
import { clearStoredRoot, loadStoredRoot } from './imagegenClient';
import type { DirectoryListing } from './imagegenServerFs';
import { resolveImageBlob } from './imageBlob';
import {
  mediaKindFromPath,
  roundImageFilenameFromUrl,
  roundImageUrl,
  roundNumberFromImageUrl,
} from './imagegenUrl';
import type { RoundBatch, RoundSummary } from './roundBatch';
import {
  buildApproveSelectionTask,
  buildIterateSelectionTask,
  buildSkipSelectionTask,
} from './roundSelection';
import type {
  ApprovedImage,
  GeneratedImage,
  ID,
  PromptTask,
  RefImage,
  ReviewDecision,
  Session,
  StarRating,
} from './types';
import { SCHEMA_VERSION, UNLINKED_FOLDER_MESSAGE } from './types';
import {
  downloadBlob,
  downloadManifestBundle,
  downloadReviewSheet,
  downloadSession,
  exportManifestToFolder,
  importSession,
  parseTaskImport,
  slugify,
  supportsDirectoryPicker,
  type Result,
  type SessionLoad,
  type SessionMeta,
} from './storage';
import { persistence } from './persistence';
import { createKeyedQueue } from './storedQueue';
import {
  addRefImage as addRefImageTo,
  addTask as addTaskTo,
  appendIteration as appendIterationTo,
  bindImagegenRoot,
  buildApprovedImages,
  buildExportManifest,
  cloneSessionWithNewIds,
  deleteSlugBreak,
  type DeleteSlugBreak,
  deleteTask as deleteTaskFrom,
  importTasks as importTasksInto,
  ingestRoundBatch,
  newGeneratedImage,
  sessionRoundNumbers,
  setCurrentRound as setCurrentRoundOn,
  newSession,
  newTask,
  projectNameFromRoot,
  removeRefImage as removeRefImageFrom,
  renameSession as renameSessionName,
  renameSlugBreak,
  type RenameSlugBreak,
  renameTask as renameTaskName,
  setImageDecision as setImageDecisionOn,
  setImageFeedback as setImageFeedbackOn,
  setImageRating as setImageRatingOn,
  setTaskPrompt as setTaskPromptOn,
  toggleTaskRefImage as toggleTaskRefImageOn,
} from './workspace';
import { generateBatch, isGenerationAvailable } from './generate';
import type { BatchSize } from './types';

const DEFAULT_SESSION_NAME = 'My Website';
const DEFAULT_TASK_NAME = 'Untitled task';
/** Batch size used by `generate()`; also drives TaskDetail's generating skeleton. */
export const DEFAULT_BATCH_SIZE: BatchSize = 4;
/** How often to re-check for the Grok Imagine bridge while it is absent (BI-031.2). */
const PROVIDER_PROBE_MS = 1500;

/**
 * Stand-in when the hook runs outside {@link ImagegenProvider} (unit tests).
 * `async` with no await: the seam returns a Promise and these bodies do not
 * throw. require-await stays on for source that actually awaits.
 */
/* eslint-disable @typescript-eslint/require-await */
const NOOP_IMAGEGEN: ImagegenApi = {
  root: null,
  linked: false,
  setLinkedRoot: async () => ({ ok: false, error: 'Imagegen folder linking is unavailable.' }),
  browse: async () => ({ ok: false, error: 'Imagegen folder linking is unavailable.' }),
  suggestRoots: async () => [],
  listRounds: async () => [],
  readRound: async () => ({ ok: false, error: 'Imagegen folder linking is unavailable.' }),
  writeSelection: async () => ({ ok: false, error: 'Imagegen folder linking is unavailable.' }),
  promoteApproved: async () => ({ ok: false, error: 'Imagegen folder linking is unavailable.' }),
  unpromoteApproved: async () => ({ ok: false, error: 'Imagegen folder linking is unavailable.' }),
  approvedConflict: async () => ({ ok: false, error: 'Imagegen folder linking is unavailable.' }),
  resolveDisplayUrl: async (url) => url,
  // No round is ever loaded here, so there is nothing to cache-bust (BI-042.2).
  blobEpoch: 0,
  // No linked root: `data:`/`https:` still resolve, `imagegen:` rejects (BI-029.2).
  resolveBlob: (url) => resolveImageBlob(url, null),
};
/* eslint-enable @typescript-eslint/require-await */

/**
 * Blocking confirm for a rename that would orphan a task from the round files
 * already on disk (BI-030.3). Deliberately does not consult `imagegen.linked`:
 * the rounds exist on disk whether or not this browser session has re-linked
 * the folder, so the join is broken either way. Proceeds without asking where
 * `window.confirm` is unavailable (SSR), mirroring `storage.downloadBlob`'s
 * no-DOM guard.
 */
function confirmSlugBreak(
  previousName: string,
  nextName: string,
  risk: RenameSlugBreak,
): boolean {
  if (typeof window === 'undefined' || typeof window.confirm !== 'function') return true;
  const rounds = risk.rounds.map((r) => `r${r}`).join(', ');
  return window.confirm(
    `Rename “${previousName}” → “${nextName}”?\n\n` +
      `This task is joined to imagegen ${risk.rounds.length > 1 ? 'rounds' : 'round'} ` +
      `${rounds} by the slug “${risk.currentSlug}”. Renaming changes its slug to ` +
      `“${risk.nextSlug}”, so reloading the current round from disk will mint a duplicate task and ` +
      `Iterate → will write a slug /blast-iterate won't match.\n\n` +
      `Rename imagegen/tasks.json to match, or keep the old name.`,
  );
}

/**
 * Blocking confirm for an approve that would replace a different image already
 * sitting at `approved/<keeperFilename>` (BI-032). `approved/` is flat and
 * filename-keyed, so the same task approved from two rounds collides there.
 * `priorRound` is `null` when the resident file predates this session's model
 * and its round can no longer be named. Proceeds without asking where
 * `window.confirm` is unavailable (SSR), mirroring {@link confirmSlugBreak}.
 */
function confirmApprovedOverwrite(
  projectName: string,
  keeperFilename: string,
  priorRound: number | null,
): boolean {
  if (typeof window === 'undefined' || typeof window.confirm !== 'function') return true;
  const origin = priorRound === null ? 'promoted earlier' : `promoted from round ${priorRound}`;
  // Named because the prompt can open after a switch, over another project (BI-100).
  return window.confirm(
    `Approve “${keeperFilename}” in project “${projectName}”?\n\n` +
      `imagegen/approved/${keeperFilename} already holds a different image ` +
      `(${origin}). approved/ is keyed by filename, so approving this one ` +
      `replaces it — the approved copy is not recoverable from the frontend ` +
      `(its round file stays in imagegen/rounds/).\n\n` +
      `Replace it, or cancel and clear the earlier approval first.`,
  );
}

/**
 * The subset of a doomed task's `approved/` filenames that no *other* task's
 * approval still needs (BI-033). `approved/` is a flat filename namespace, so
 * two tasks sharing a slug share a name in it — this is
 * `handleImagegenUnapprove`'s `filenameStillUsed` guard (BI-030.2) widened from
 * one cleared image to a whole task. `session` must be the pre-delete state.
 */
function orphanedApprovedFilenames(
  session: Session,
  taskId: ID,
  retract: DeleteSlugBreak,
): string[] {
  const stillNeeded = new Set(
    buildApprovedImages(session)
      .filter((a) => a.taskId !== taskId)
      .map((a) => roundImageFilenameFromUrl(a.url))
      .filter((f): f is string => f !== null),
  );
  return retract.approvedFilenames.filter((f) => !stillNeeded.has(f));
}

/**
 * User-facing reason a stored session could not be opened, or `null` when the
 * load is a non-event (`ok`, or `absent` — first run, no pointer, or storage
 * unavailable). Callers append the consequence, since bootstrapping over the
 * session and refusing to switch to it read differently (BI-030.4).
 */
function unreadableSessionReason(load: SessionLoad): string | null {
  const label = (name: string | null): string => `Project “${name ?? 'Untitled'}”`;
  switch (load.status) {
    case 'unsupported-version':
      return (
        `${label(load.name)} was saved with schema version ${load.storedVersion}; ` +
        `this app expects ${SCHEMA_VERSION}.`
      );
    case 'corrupt':
      return `${label(load.name)} could not be read — its saved data is corrupt.`;
    default:
      return null;
  }
}

/**
 * Why an imagegen write for a bound project wrote nothing (BI-093): its folder
 * is not live — still being validated after a project switch, or rejected. The
 * write is refused rather than sent to the folder that *is* live, so it has to
 * say so; `consequence` names what the operator is left with.
 */
function folderNotLiveMessage(project: Session, consequence: string): string {
  return (
    `Project “${project.name}”'s folder (${project.imagegenRoot ?? ''}) is not linked right now, ` +
    `so nothing was written to it — ${consequence}`
  );
}

/**
 * `banner` with `message` taken out (BI-108), or `null` once nothing is left.
 * Banner messages are joined with a space (BI-100's kept failures), so only
 * the spaces at the cut are trimmed; a banner without `message` comes back as is.
 */
function withoutMessage(banner: string | null, message: string | null): string | null {
  if (!banner || !message) return banner;
  const at = banner.indexOf(message);
  if (at < 0) return banner;
  const before = banner.slice(0, at).trimEnd();
  const after = banner.slice(at + message.length).trimStart();
  return [before, after].filter(Boolean).join(' ') || null;
}

/**
 * What linking a folder did (BI-047). `owned` is the one case the operator has
 * to resolve: the folder belongs to another project, so nothing was linked and
 * nothing was ingested — the picker names the owner and offers to switch to it.
 */
export type LinkOutcome =
  | { status: 'linked' }
  | { status: 'error'; message: string }
  | { status: 'owned'; ownerId: ID; ownerName: string; root: string };

export interface UseWorkspace {
  /** False until the mount-time load completes (render a neutral shell while false). */
  ready: boolean;
  session: Session | null;
  sessions: SessionMeta[];
  activeTask: PromptTask | null;
  activeTaskId: ID | null;
  /** Task ids whose batches are currently being generated (transient; not persisted). */
  generatingTaskIds: ID[];
  /** Last save/generation failure, or `null`. */
  error: string | null;
  /** Approved images derived live from the session; used by the gallery panel (BI-008). */
  approvedImages: ApprovedImage[];
  createSession: (name: string) => void;
  switchSession: (id: ID) => void;
  renameSession: (name: string) => void;
  addTask: (name: string) => void;
  /**
   * Imports prompt tasks from a task-import JSON string (BI-019) and appends
   * them to the current session; parse/validation failures surface via
   * {@link UseWorkspace.error}. Selects the first imported task on success.
   */
  importTasks: (json: string) => void;
  /**
   * Imports a full-session backup JSON (BI-022.7) as a fresh copy: parse +
   * validate via `importSession`, re-id the whole tree (`cloneSessionWithNewIds`)
   * so it never collides with an existing session, persist it through the seam,
   * and switch to it. Parse/validation failures surface via
   * {@link UseWorkspace.error}.
   */
  importSessionBackup: (json: string) => void;
  /**
   * Renames a task. When the rename would change `slugify(name)` and thereby
   * orphan the task from the terminal rounds on disk, it first raises a
   * blocking confirm (BI-030.3). Returns whether the rename was applied, so
   * an uncontrolled name field can reset itself when the user declines.
   */
  renameTask: (taskId: ID, name: string) => boolean;
  /**
   * Removes a task from the session. Callers own the confirmation — see
   * `components/DeleteTaskModal.tsx`, which surfaces what the delete severs on
   * disk via {@link deleteSlugBreak}. With `opts.removeApproved` (opt-in, and a
   * no-op while the imagegen folder is unlinked) it also retracts the task's
   * `approved/` copies and `selection.json` entries; the `rounds/r<N>/` source
   * files are never touched (BI-033).
   */
  deleteTask: (taskId: ID, opts?: { removeApproved?: boolean }) => void;
  setTaskPrompt: (taskId: ID, basePrompt: string) => void;
  /**
   * Generates a batch for a task and appends it as a new iteration. `opts.prompt`
   * overrides the task's base prompt (a refined prompt from the review loop);
   * `opts.primaryRefImageId` records a keeper promoted to the round's primary
   * reference. References are optional — generation runs from prompt and/or
   * reference and never requires one.
   */
  generate: (taskId: ID, opts?: { prompt?: string; primaryRefImageId?: ID }) => Promise<void>;
  /**
   * Fires `generate` concurrently for every eligible task (non-empty base
   * prompt or ≥1 active reference) and returns the fired task ids so the UI
   * can open the bulk-review view (BI-015). Each task's run handles its own
   * failure — one failed batch never blocks the others.
   */
  generateAll: () => ID[];
  selectTask: (taskId: ID) => void;
  /** Sets a generated image's review decision (pass `'undecided'` to clear). */
  setImageDecision: (taskId: ID, imageId: ID, decision: ReviewDecision) => void;
  /** Sets a generated image's star rating (`0` = unrated). */
  setImageRating: (taskId: ID, imageId: ID, rating: StarRating) => void;
  /**
   * Saves an image's feedback and, per the modal action, optionally promotes its
   * decision in the same atomic commit (BI-006): `'save'` persists feedback only,
   * `'keep'` also sets the decision to `kept`, `'approve'` to `approved`.
   */
  submitFeedback: (
    taskId: ID,
    imageId: ID,
    feedback: { text: string; useAsReference: boolean },
    action: 'save' | 'keep' | 'approve',
  ) => void;
  /**
   * Adds `ref` to project `sessionId`'s library. Refuses (returns `false`) when
   * that project is no longer open, so a multi-file upload that outlives a
   * project switch never lands in the newly opened project (BI-099).
   */
  addRefImage: (ref: RefImage, sessionId: ID) => boolean;
  removeRefImage: (refId: ID) => void;
  toggleTaskRef: (taskId: ID, refId: ID) => void;
  dismissError: () => void;
  /** Downloads the current session as a full-workspace backup `.json` (BI-022.7). */
  exportSession: () => void;
  /** Downloads the full provenance manifest as a JSON file. */
  exportAll: () => void;
  /**
   * Writes the provenance manifest + every approved image into a user-picked
   * directory via the File System Access API (BI-021.2), falling back to
   * downloading them individually on browsers without the picker. Cancelling
   * the picker is a no-op; write/fetch failures surface via
   * {@link UseWorkspace.error}.
   */
  exportToFolder: () => Promise<void>;
  /**
   * True while the Folder export's download fallback is still saving files
   * (about a second apiece, BI-088), so the Folder button can say so (BI-089).
   */
  folderExporting: boolean;
  /**
   * Downloads a self-contained static `review.html` (BI-021.4) — embedded image
   * thumbnails plus prompt/rating/provenance from the manifest — for the
   * repo-durable house-style/consistency pass. Images that can't be fetched
   * render as placeholders and the shortfall surfaces via
   * {@link UseWorkspace.error}.
   */
  exportReviewSheet: () => Promise<void>;
  /**
   * True when the Grok Imagine bridge is installed, i.e. in-app generation can
   * actually run (BI-031.2). False in a plain browser and in adopter/viewer
   * mode; the UI disables its Generate controls and states the reason instead
   * of letting the user discover the mode by failing.
   */
  generationAvailable: boolean;
  /** True when the active project's `imagegen/` folder is linked. */
  imagegenLinked: boolean;
  /** The active project's bound `imagegen/` root, or `null` when unbound (BI-047). */
  imagegenRoot: string | null;
  /**
   * Binds the `imagegen/` folder the picker returned to the active project and
   * links it (BI-046 · BI-047). Reports the owner instead of linking when the
   * folder already belongs to another project.
   */
  linkImagegenFolder: (path: string) => Promise<LinkOutcome>;
  /** Subdirectories of `path` for the picker's tree; absent `path` starts at home (BI-046). */
  browseImagegen: (path?: string) => Promise<Result<DirectoryListing>>;
  /** Absolute paths worth offering as the picker's shortcuts (BI-046). */
  suggestImagegenRoots: () => Promise<string[]>;
  /**
   * Loads `rounds/r<N>/batch.json` into the session as a review batch.
   * Omit `round` to re-list and ingest every on-disk round the session does
   * not already hold (BI-053.3 — autoload and ↻ refresh). Explicit `n`
   * still replaces that round (BI-043). Resolves to the ingested task ids
   * on success, `[]` when nothing new was ingested, or `null` on failure.
   */
  loadRound: (round?: number) => Promise<ID[] | null>;
  /**
   * The terminal round this project is viewing (BI-053.4). Persisted on
   * {@link Session.currentRound}; `null` when the session has no view yet.
   */
  currentRound: number | null;
  /** Sets the round view-filter; does not re-ingest. */
  setCurrentRound: (round: number) => void;
  /**
   * Writes `rounds/r<N>/selection.json` for an iterate-from-keeper request
   * (replaces the iterate modal's in-browser `generateBatch` call).
   * On success sets {@link UseWorkspace.notice}; failures use {@link UseWorkspace.error}.
   */
  requestNextRound: (taskId: ID, imageId: ID, nextPrompt: string) => Promise<void>;
  /**
   * Dismissible success text (BI-057). Distinct from {@link UseWorkspace.error}:
   * a saved iterate request is not a failure, and the modal has already closed.
   */
  notice: string | null;
  /** Clears {@link UseWorkspace.notice}. */
  dismissNotice: () => void;
  /** Round numbers under `imagegen/rounds/` that contain a `batch.json`. */
  availableRounds: number[];
  /** Per-round counts from `batch.json`, same order as {@link UseWorkspace.availableRounds}. */
  roundSummaries: RoundSummary[];
}

export function useWorkspace(imagegen: ImagegenApi = NOOP_IMAGEGEN): UseWorkspace {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [sessions, setSessions] = useState<SessionMeta[]>([]);
  const [activeTaskId, setActiveTaskId] = useState<ID | null>(null);
  const [generatingTaskIds, setGeneratingTaskIds] = useState<ID[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [roundSummaries, setRoundSummaries] = useState<RoundSummary[]>([]);
  const [generationAvailable, setGenerationAvailable] = useState(false);
  const availableRounds = roundSummaries.map((s) => s.round);

  // Latest-session ref so async callbacks (generate's post-await commit) can
  // see commits that landed after they captured `session` from a render. The
  // synchronous commit mutators build from it too (BI-094): a caller holding one
  // render's callback across several calls (ReferenceLibrary's multi-file ingest)
  // would otherwise rebuild each commit from that render's session.
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;

  // Failures of pinned writes that finished after their project was closed,
  // by project id, until it is reopened (BI-100; see bannerFor).
  const pendingErrorsRef = useRef(new Map<ID, string>());
  // The project `switchSession` is reopening, until its pending failure is
  // shown: the link sync can clear or replace the banner, so a failure landing
  // in that window is kept too, not shown and lost (BI-100).
  const reopeningRef = useRef<ID | null>(null);
  // Projects `switchSession` is closing, by the number of switches away from
  // each still loading: a switch clears the banner once its load lands (BI-105),
  // so a failure landing in that window is kept for its project too.
  const closingRef = useRef(new Map<ID, number>());
  // Counts this hook's `setLinkedRoot` calls, so a link sync resuming after an
  // await can tell that a newer link has started and the link is no longer its
  // to change (BI-104; the provider's own count stays private to it).
  const linkCallsRef = useRef(0);
  // Runs every operation on a project's stored copy one at a time, by project id
  // (BI-102): saves, a closed project's load→save, and a reopen's load-and-open.
  // Unordered, a closed-project write could save over another's, a reopen could
  // open a copy a later write was about to replace and save it back, and a
  // rollback could load before the approve it undoes was saved.
  const storedRef = useRef(createKeyedQueue());
  // Orders project openings (BI-102). Every change of the open project takes the
  // next number, and the last opened one is recorded. A switch whose queued load
  // lands after a later change has opened its project does not open, since the
  // queue lets a switch delayed behind a stored write finish after a newer one.
  const openSeqRef = useRef(0);
  const openedSeqRef = useRef(0);
  function markOpened(): void {
    openSeqRef.current += 1;
    openedSeqRef.current = openSeqRef.current;
  }
  // The load message last put on the banner and the project it was for, so the
  // next load replaces or clears only that (BI-108; see reportLoad).
  const loadMessageRef = useRef<{ project: ID; message: string } | null>(null);

  // True while the Folder export's download fallback is still clicking (BI-088).
  const bundleDownloadingRef = useRef(false);
  // The same fact as render state, so the Folder button can show it (BI-089).
  const [folderExporting, setFolderExporting] = useState(false);

  // Probe for the Grok Imagine bridge (BI-031.2). The agent installs it at an
  // arbitrary moment — BI-013 installs it *before* triggering generate, often
  // after the page has loaded — so a mount-only snapshot would leave the
  // Generate controls disabled for the whole session. Starts `false` (never
  // read during render, so SSR and hydration agree) and stops polling for good
  // once the bridge appears; the bridge is never uninstalled mid-session.
  useEffect(() => {
    if (generationAvailable) return;
    const probe = () => {
      if (isGenerationAvailable()) setGenerationAvailable(true);
    };
    probe();
    const timer = setInterval(probe, PROVIDER_PROBE_MS);
    return () => clearInterval(timer);
  }, [generationAvailable]);

  // Clears stale rounds the instant the link drops, so a switched project never
  // shows the previous repo's rounds (BI-047). Adjusted during render rather
  // than on the discover effect's `!linked` branch (BI-050) — the guard keeps
  // it to the one render where the link actually goes away.
  if (!imagegen.linked && roundSummaries.length > 0) setRoundSummaries([]);

  // Discover loadable rounds when the imagegen folder link becomes available.
  useEffect(() => {
    if (!imagegen.linked) return;
    let cancelled = false;
    void (async () => {
      const rounds = await imagegen.listRounds();
      if (!cancelled) setRoundSummaries(rounds);
    })();
    return () => {
      cancelled = true;
    };
  }, [imagegen, imagegen.linked]);

  // Mount-time load: restore the active session, or bootstrap + persist a default.
  // The persistence seam is async (BI-022.3); `cancelled` guards against a state
  // update after unmount.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const existing = await persistence.loadActiveSession();
      if (cancelled) return;
      if (existing.status === 'ok') {
        // Set before the render, as a switch does: the link sync below reads
        // it to see that this project is still the open one (BI-104).
        sessionRef.current = existing.session;
        setSession(existing.session);
        setSessions(await persistence.listSessions());
        if (cancelled) return;
        setActiveTaskId(existing.session.tasks[0]?.id ?? null);
        setReady(true);
        const adopted = await syncImagegenLink(existing.session);
        if (!cancelled && adopted) commit(adopted);
        return;
      }
      // A rejected session is not an absent one: bootstrapping over it would
      // drop the user's project without a word and leave its index entry
      // stranded in the switcher (BI-030.4). Say which project, and why.
      const unreadable = unreadableSessionReason(existing);
      const fresh = newSession(DEFAULT_SESSION_NAME);
      const res = await storedRef.current(fresh.id, () => persistence.saveSession(fresh));
      if (cancelled) return;
      if (res.ok) {
        await persistence.setActiveSessionId(fresh.id);
        if (cancelled) return;
        setSession(fresh);
        setSessions(await persistence.listSessions());
        const adopted = await syncImagegenLink(fresh);
        if (cancelled) return;
        if (adopted) commit(adopted);
        if (unreadable) {
          setError(`${unreadable} A new project was started; the old data is still in browser storage.`);
        }
      } else {
        // Storage unavailable: keep the session in memory so the UI still works.
        setSession(fresh);
        setError(res.error);
      }
      if (cancelled) return;
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
    // Mount-only: listing syncImagegenLink would re-run the whole bootstrap
    // every time the link moves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Reflects a mutated session in state immediately (optimistic), then persists
   * it through the async seam (BI-022.3) in the background, surfacing a save
   * failure via {@link UseWorkspace.error}. Reflecting synchronously keeps
   * local-mode behaviour identical and keeps `sessionRef` current before any
   * await — concurrent generate() commits (BI-015 fires all tasks at once)
   * chain off the latest session instead of silently dropping all but the last.
   */
  function commit(next: Session, opts?: { keepBanner?: boolean }): void {
    if (!opts?.keepBanner) setError(null);
    sessionRef.current = next;
    setSession(next);
    void (async () => {
      const res = await storedRef.current(next.id, () => persistence.saveSession(next));
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setSessions(await persistence.listSessions());
    })();
  }

  /**
   * Points the live link at `project`'s bound folder (BI-047) — the one call
   * every path that changes the open project makes, so the link can never lag
   * behind the project whose `imagegen:` URLs are on screen.
   *
   * A project with no binding adopts the pre-BI-047 app-wide root if one is
   * still stored, so an operator who linked a folder before this change does not
   * have to link it again; the key is cleared whether the folder is adopted or
   * rejected, since a second adoption would hand the same folder to a second
   * project — only a superseded link leaves it for the next load.
   *
   * A binding stored in another spelling than the canonical path `/link`
   * answers with (a symlinked parent, a repo moved with a link left behind) is
   * rebound to that canonical path (BI-104): the live root is always the
   * canonical one, and `pinImagegenRoot` compares exactly, so the old spelling
   * refused every write. A canonical path another project is already bound to
   * is not taken over. The link is dropped and the banner says so, as
   * `linkImagegenFolder` refuses an owned folder (BI-047).
   *
   * Returns the session to persist after an adoption or a rebind, and `null` otherwise.
   */
  /** Every live-link change this hook makes goes through here (see `linkCallsRef`). */
  function pointLink(path: string | null): Promise<LinkResult> {
    linkCallsRef.current += 1;
    return imagegen.setLinkedRoot(path);
  }

  async function syncImagegenLink(project: Session): Promise<Session | null> {
    const bound = project.imagegenRoot ?? null;
    if (bound) {
      const linked = await pointLink(bound);
      if (!linked.ok) {
        // Overtaken by a later project change: that project owns the link now,
        // and this one's folder was never found wanting (BI-061).
        if (!('superseded' in linked)) {
          setError(
            `Project “${project.name}” is linked to ${bound}, which is no longer readable — ` +
              're-link it with 🔗 in the sidebar.',
          );
        }
        return null;
      }
      const canonical = linked.value;
      if (!canonical || canonical === bound) return null;
      // Not superseded, so this call is still the latest link.
      const call = linkCallsRef.current;
      // Read the index fresh: the mount bootstrap calls this from its first
      // render, whose `sessions` is still empty.
      const owner = (await persistence.listSessions()).find(
        (meta) => meta.id !== project.id && meta.imagegenRoot === canonical,
      );
      // A switch, a new link or a new binding for this project started while
      // the index was read: the link is theirs now.
      const current = sessionRef.current;
      if (
        linkCallsRef.current !== call ||
        current?.id !== project.id ||
        current.imagegenRoot !== bound
      ) {
        return null;
      }
      if (owner) {
        await pointLink(null);
        setError(
          `Project “${project.name}”'s folder ${bound} is ${canonical}, which project ` +
            `“${owner.name}” is linked to — re-link it with 🔗 in the sidebar.`,
        );
        return null;
      }
      return bindImagegenRoot(current, canonical);
    }
    const legacy = loadStoredRoot();
    if (!legacy) {
      await pointLink(null);
      return null;
    }
    const linked = await pointLink(legacy);
    // Overtaken, nobody adopted it: keep the key for the next load (BI-061).
    if ('superseded' in linked) return null;
    clearStoredRoot();
    return linked.ok && linked.value ? bindImagegenRoot(project, linked.value) : null;
  }

  function createSession(name: string): void {
    const fresh = newSession(name.trim() || DEFAULT_SESSION_NAME);
    setError(null);
    markOpened();
    sessionRef.current = fresh;
    setSession(fresh);
    setActiveTaskId(null);
    void (async () => {
      const res = await storedRef.current(fresh.id, () => persistence.saveSession(fresh));
      if (!res.ok) {
        setError(res.error);
        return;
      }
      await persistence.setActiveSessionId(fresh.id);
      setSessions(await persistence.listSessions());
    })();
    // A project nobody has linked a folder for yet shows no folder (BI-047).
    void pointLink(null);
  }

  function switchSession(id: ID): void {
    const seq = (openSeqRef.current += 1);
    /** A later switch, create or import has opened its project. */
    const overtaken = () => openedSeqRef.current > seq;
    const outgoing = sessionRef.current?.id ?? null;
    // Counted, not owned: of overlapping switches away from one project, any
    // can land last, and the window stays open until every one has.
    let closing = outgoing && outgoing !== id ? outgoing : null;
    if (closing) closingRef.current.set(closing, (closingRef.current.get(closing) ?? 0) + 1);
    // Ends this switch's share of the window, once. A project still open when
    // the last share ends (every load failed or threw) shows what was kept.
    const endClosing = () => {
      if (!closing) return;
      const project = closing;
      closing = null;
      const left = (closingRef.current.get(project) ?? 1) - 1;
      if (left > 0) {
        closingRef.current.set(project, left);
        return;
      }
      closingRef.current.delete(project);
      const kept = pendingErrorsRef.current.get(project);
      if (kept && sessionRef.current?.id === project) {
        pendingErrorsRef.current.delete(project);
        setError((shown) => (shown ? `${shown} ${kept}` : kept));
      }
    };
    void (async () => {
      try {
        // Loaded and opened as one queued step (BI-102): a write to this
        // project's stored copy queued earlier has landed in what it loads, and
        // one queued later finds the project open and writes there instead.
        const opened = await storedRef.current(id, async () => {
          const loaded = await persistence.loadSession(id);
          if (loaded.status !== 'ok') {
            // The index entry outlives a session the load guards reject, so this is
            // reachable from the switcher. Explain it instead of letting the
            // <select> snap silently back to the current project (BI-030.4).
            const unreadable = unreadableSessionReason(loaded);
            if (unreadable) setError(`${unreadable} The current project is still open.`);
            return null;
          }
          if (overtaken()) return null;
          await persistence.setActiveSessionId(id);
          if (overtaken()) return null;
          openedSeqRef.current = seq;
          reopeningRef.current = id;
          // The banner is the previous project's; without this, a switch that runs
          // no commit would append this project's kept failure to it (BI-105).
          setError(null);
          sessionRef.current = loaded.session;
          setSession(loaded.session);
          // Closed now: bannerFor keeps its failures by the open-project check.
          endClosing();
          return loaded.session;
        });
        if (!opened) return;
        setActiveTaskId(opened.tasks[0]?.id ?? null);
        const adopted = await syncImagegenLink(opened);
        if (adopted) commit(adopted);
        // After the link sync, which can set its own error and whose commit clears
        // the banner (BI-100). Only if this project is still the open one.
        if (reopeningRef.current !== id) return;
        reopeningRef.current = null;
        const pending = pendingErrorsRef.current.get(id);
        if (pending && sessionRef.current?.id === id) {
          pendingErrorsRef.current.delete(id);
          setError((shown) => (shown ? `${shown} ${pending}` : pending));
        }
      } finally {
        endClosing();
      }
    })();
  }

  function renameSession(name: string): void {
    const session = sessionRef.current;
    if (!session) return;
    commit(renameSessionName(session, name.trim() || session.name));
  }

  function addTask(name: string): void {
    const session = sessionRef.current;
    if (!session) return;
    const task = newTask(name.trim() || DEFAULT_TASK_NAME);
    commit(addTaskTo(session, task));
    setActiveTaskId(task.id);
  }

  function importTasks(json: string): void {
    const session = sessionRef.current;
    if (!session) return;
    const parsed = parseTaskImport(json);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    const next = importTasksInto(session, parsed.value);
    const firstImported = next.tasks[session.tasks.length];
    commit(next);
    if (firstImported) setActiveTaskId(firstImported.id);
  }

  function importSessionBackup(json: string): void {
    const parsed = importSession(json);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    // Land a fresh copy (new ids throughout) so a re-import never collides with
    // an existing session. Mirrors createSession's optimistic-then-persist shape.
    // The copy lands unbound (BI-047): the backup's folder path is the *original*
    // project's, and may not even exist on the machine doing the import.
    const fresh = bindImagegenRoot(cloneSessionWithNewIds(parsed.value), null);
    setError(null);
    markOpened();
    sessionRef.current = fresh;
    setSession(fresh);
    setActiveTaskId(fresh.tasks[0]?.id ?? null);
    void (async () => {
      const res = await storedRef.current(fresh.id, () => persistence.saveSession(fresh));
      if (!res.ok) {
        setError(res.error);
        return;
      }
      await persistence.setActiveSessionId(fresh.id);
      setSessions(await persistence.listSessions());
    })();
    void pointLink(null);
  }

  function renameTask(taskId: ID, name: string): boolean {
    const session = sessionRef.current;
    if (!session) return false;
    const trimmed = name.trim();
    if (!trimmed) return false;
    // A rename changes slugify(name), which is the only thing joining this task
    // to the round files on disk — warn before orphaning it (BI-030.3).
    const previousName = session.tasks.find((t) => t.id === taskId)?.name ?? '';
    const risk = renameSlugBreak(session, taskId, trimmed);
    if (risk && !confirmSlugBreak(previousName, trimmed, risk)) return false;
    commit(renameTaskName(session, taskId, trimmed));
    return true;
  }

  /**
   * The root an imagegen write operation on `project` pins for its whole run
   * (BI-093): the live link, read once before any await, and only when it is
   * the project's own folder. A bound project whose folder is not live — still
   * linking after a switch, rejected, or momentarily another project's — gets
   * `null`, so the operation writes nothing rather than into another repo. An
   * unbound project gets `null` too, whatever is live (BI-112): no folder is its
   * own, and `imagegen.root` is the render-captured value, which a closure from
   * before a switch still reads as the previous project's folder. The comparison
   * is exact, so the binding is kept in `/link`'s canonical spelling
   * (`syncImagegenLink`, BI-104).
   */
  function pinImagegenRoot(project: Session): string | null {
    const live = imagegen.root;
    return project.imagegenRoot && live === project.imagegenRoot ? live : null;
  }

  /**
   * Banner updates for an operation on `project`. A pinned operation can finish
   * after the operator has switched away (BI-093); its outcome belongs to the
   * project it ran for, not the one now on screen (the BI-089 rule).
   *
   * A failure for a project that is no longer open is kept in
   * `pendingErrorsRef` and shown when that project is reopened (BI-100): the
   * write may have stopped halfway, and dropping it left `approved/` or
   * `selection.json` half-written with no word. A later success does not clear
   * it — a stale message is cheaper than a lost one. Memory only: a reload loses it.
   * A project `switchSession` is closing or reopening counts as closed, since the
   * switch clears or replaces the banner (BI-100, BI-105).
   *
   * Only failures are reported. A success has nothing to say, and clearing the
   * banner on one erased whatever another operation had put there, a just-shown
   * kept failure included; the commit that started the operation already
   * cleared the banner.
   */
  function bannerFor(project: Session): (message: string) => void {
    return (message) => {
      if (
        sessionRef.current?.id === project.id &&
        reopeningRef.current !== project.id &&
        !closingRef.current.has(project.id)
      ) {
        setError(message);
        return;
      }
      const kept = pendingErrorsRef.current.get(project.id);
      const line = `While this project was closed, a folder write failed: ${message}`;
      pendingErrorsRef.current.set(project.id, kept ? `${kept} ${line}` : line);
    };
  }

  /**
   * Removes a task, optionally retracting what it promoted into the host repo
   * (BI-033). `removeApproved` is opt-in from the delete modal — the delete
   * itself never writes to disk, since the files belong to the user's repo.
   *
   * The retraction plan is read from the *pre*-delete session: `buildApprovedImages`
   * derives from `session.tasks`, so once the task is gone there is nothing left
   * to retract. (The deliberate mirror of {@link handleImagegenApprove}, which
   * reads the *post*-commit `sessionRef.current` for its rollback — each path
   * needs the state that makes its own work correct.)
   */
  function deleteTask(taskId: ID, opts?: { removeApproved?: boolean }): void {
    const session = sessionRef.current;
    if (!session) return;
    // Pinned here, before any await: the retraction must reach this project's
    // folder even if the operator switches away mid-write (BI-093).
    const root = pinImagegenRoot(session);
    const retract = opts?.removeApproved && root ? deleteSlugBreak(session, taskId) : null;
    const orphaned = retract ? orphanedApprovedFilenames(session, taskId, retract) : [];

    const next = deleteTaskFrom(session, taskId);
    commit(next);
    if (activeTaskId === taskId) setActiveTaskId(next.tasks[0]?.id ?? null);

    if (retract && root) void retractDeletedTask(session, root, retract, orphaned);
    else if (opts?.removeApproved && !root && session.imagegenRoot) {
      // After the commit, which clears the banner.
      setError(
        folderNotLiveMessage(
          session,
          'its approved/ copies and selection.json entries are still on disk.',
        ),
      );
    }
  }

  /**
   * Removes what a deleted task promoted into the host repo: its orphaned
   * `approved/` copies, plus a `skip` entry in every round it appeared in so
   * `selection.json` stops instructing `/blast-iterate` for a task that no
   * longer exists. `skip` (rather than a removal) is the "leave this task
   * untouched" value BI-030.2 introduced, and merging by slug clears a prior
   * `approve` or `iterate` entry's keeper and prompt in one write.
   *
   * The `rounds/r<N>/…` source files are deliberately untouched — the app does
   * not own them, and reloading the current round from disk re-mints the task
   * from `batch.json`, which is the only way back from a mistaken delete.
   *
   * Runs after the session commit, so a failure surfaces in the error banner
   * rather than blocking the delete the user already confirmed. Every write
   * goes to `root`, the folder pinned when the delete was confirmed (BI-093).
   */
  async function retractDeletedTask(
    project: Session,
    root: string,
    retract: DeleteSlugBreak,
    orphanedFilenames: string[],
  ): Promise<void> {
    const report = bannerFor(project);
    for (const filename of orphanedFilenames) {
      const removed = await imagegen.unpromoteApproved(root, filename);
      if (!removed.ok) {
        report(removed.error);
        return;
      }
    }
    const selectedAt = new Date().toISOString();
    for (const round of retract.rounds) {
      const sel = await imagegen.writeSelection(
        root,
        round,
        [buildSkipSelectionTask(retract.slug)],
        selectedAt,
      );
      if (!sel.ok) {
        report(sel.error);
        return;
      }
    }
  }

  function setTaskPrompt(taskId: ID, basePrompt: string): void {
    const session = sessionRef.current;
    if (!session) return;
    commit(setTaskPromptOn(session, taskId, basePrompt));
  }

  async function generate(
    taskId: ID,
    opts?: { prompt?: string; primaryRefImageId?: ID },
  ): Promise<void> {
    if (!session) return;
    if (generatingTaskIds.includes(taskId)) return; // re-entrancy guard: one in-flight batch per task
    const task = session.tasks.find((t) => t.id === taskId);
    if (!task) return;
    const prompt = (opts?.prompt ?? task.basePrompt).trim();
    const primaryRefImageId = opts?.primaryRefImageId ?? null;
    // References are optional, but a round needs a prompt or at least one reference.
    const hasRef = primaryRefImageId !== null || task.activeRefImageIds.length > 0;
    if (!prompt && !hasRef) return;

    setGeneratingTaskIds((prev) => [...prev, taskId]);
    try {
      // Resolve reference images to data URLs for the real seam (BI-013 / GROK-AGENT).
      // Covers both library RefImages (active refs + library primaries) and previous
      // GeneratedImages (when a kept image seeds the next round as primaryRefImageId).
      // In the mock era these were opaque ID strings folded into a hash seed.
      const refDataById = new Map(session.refLibrary.map((r) => [r.id, r.dataUrl] as const));
      const allGeneratedById = new Map(
        session.tasks.flatMap((t) =>
          t.iterations.flatMap((it) => it.images.map((img) => [img.id, img.url] as const)),
        ),
      );
      const resolveRefData = (id: ID): string | undefined =>
        refDataById.get(id) || allGeneratedById.get(id);

      const referenceImages = [
        ...(primaryRefImageId ? [primaryRefImageId] : []),
        ...task.activeRefImageIds,
      ]
        .map((id) => resolveRefData(id))
        .filter((d): d is string => Boolean(d));

      const candidates = await generateBatch({
        prompt,
        batchSize: DEFAULT_BATCH_SIZE,
        referenceImages,
      });
      const images = candidates.map((c) => newGeneratedImage(c.url, c.prompt));
      // Provenance records the inputs actually sent (captured before the await).
      const draft = {
        prompt,
        refImageIds: task.activeRefImageIds,
        primaryRefImageId,
        images,
      };
      const latest = sessionRef.current;
      if (latest && latest.id === session.id) {
        // Append onto the freshest state so commits that landed during the
        // await (rename, decision, feedback) are not silently overwritten.
        commit(appendIterationTo(latest, taskId, draft));
      } else {
        // The user switched sessions mid-generate: persist the batch into the
        // originating stored session without flipping the UI back to it. Queued
        // with that project's other stored operations (BI-102).
        await storedRef.current(session.id, async () => {
          // Reopened while this waited: the open copy is the one to extend.
          const open = sessionRef.current;
          if (open?.id === session.id) {
            commit(appendIterationTo(open, taskId, draft));
            return;
          }
          const origin = await persistence.loadSession(session.id);
          if (origin.status !== 'ok') return;
          const res = await persistence.saveSession(appendIterationTo(origin.session, taskId, draft));
          if (res.ok) setSessions(await persistence.listSessions());
          else setError(res.error);
        });
      }
    } catch (e) {
      // Surface what actually failed (BI-031.2). `generateBatch` throws named
      // errors — a missing bridge, a short batch — and collapsing them all into
      // one sentence hid the single diagnostic that explains the mode.
      setError(e instanceof Error ? e.message : 'Generation failed. Please try again.');
    } finally {
      setGeneratingTaskIds((prev) => prev.filter((id) => id !== taskId));
    }
  }

  function generateAll(): ID[] {
    if (!session) return [];
    // Eligibility mirrors generate()'s own guard: a prompt or ≥1 active reference.
    const eligible = session.tasks.filter(
      (t) =>
        !generatingTaskIds.includes(t.id) &&
        (t.basePrompt.trim() !== '' || t.activeRefImageIds.length > 0),
    );
    // Fire-and-forget: each generate() catches its own failure and clears its
    // own generating flag, so the batches run truly concurrently.
    for (const t of eligible) void generate(t.id);
    return eligible.map((t) => t.id);
  }

  function selectTask(taskId: ID): void {
    setActiveTaskId(taskId);
  }

  function findGeneratedImage(
    sess: Session,
    taskId: ID,
    imageId: ID,
  ): { task: PromptTask; image: GeneratedImage } | null {
    const task = sess.tasks.find((t) => t.id === taskId);
    if (!task) return null;
    for (const it of task.iterations) {
      const image = it.images.find((img) => img.id === imageId);
      if (image) return { task, image };
    }
    return null;
  }

  /**
   * Undoes one approve in `sess`, returning `sess` itself when the image is no
   * longer approved: a decision the user changed after it is theirs to keep.
   */
  function undoApprove(
    sess: Session,
    taskId: ID,
    imageId: ID,
    previous: ReviewDecision | undefined,
  ): Session {
    if (findGeneratedImage(sess, taskId, imageId)?.image.decision !== 'approved') return sess;
    return setImageDecisionOn(sess, taskId, imageId, previous ?? 'undecided');
  }

  /**
   * Promotes an approved image into `approved/` and records the approve entry
   * in `selection.json`.
   *
   * `previous` is the decision held *before* the caller's `commit`, so a
   * declined overwrite confirm (BI-032) or a failed promote (BI-063) can roll
   * the decision back — either way nothing reached `approved/`. The rollback
   * reads `sessionRef.current` — the *post*-commit session — so that
   * `submitFeedback`'s feedback text survives a declined approve and only the
   * decision field moves. (`handleImagegenUnapprove` deliberately uses the
   * *pre*-commit `session` instead, for the same reason in reverse: each
   * handler needs the state that makes its own guard correct.) If the project
   * was closed meanwhile, the rollback goes to its stored copy (BI-101). The caller
   * passes the pre-commit `session` it read from `sessionRef` (BI-094), so a
   * callback captured renders ago still finds the image it just decided.
   *
   * The root is pinned before the first await and handed to all three disk
   * calls (BI-093): a project switch while they are in flight re-points the
   * live link, and reading it per call landed the copy and the entry in the
   * other project's folder.
   */
  async function handleImagegenApprove(
    session: Session,
    taskId: ID,
    imageId: ID,
    previous: ReviewDecision | undefined,
  ): Promise<void> {
    const root = pinImagegenRoot(session);
    const report = bannerFor(session);
    const hit = findGeneratedImage(session, taskId, imageId);
    if (!hit) return;
    const round = roundNumberFromImageUrl(hit.image.url) ?? session.currentRound ?? null;
    const keeper = roundImageFilenameFromUrl(hit.image.url);
    if (round === null || !keeper) return;

    /** Rolls back in the open project; `false` when it is not this one. */
    const rollbackOpen = (): boolean => {
      const current = sessionRef.current;
      if (current?.id !== session.id) return false;
      const next = undoApprove(current, taskId, imageId, previous);
      if (next !== current) commit(next);
      return true;
    };
    /**
     * Undoes the approve wherever the project is now. A closed project is
     * rolled back in its stored copy (BI-101), in a step queued with that
     * project's other stored operations (BI-102): it runs after the approve's
     * own save, and a reopen queued ahead of it leaves the project open, so it
     * rolls back there. `false` when the stored copy could not be read or
     * written: the approve stands there, and the caller has to say so (BI-100).
     */
    const rollbackDecision = async (): Promise<boolean> => {
      if (rollbackOpen()) return true;
      return storedRef.current(session.id, async () => {
        if (rollbackOpen()) return true; // reopened while this waited
        const stored = await persistence.loadSession(session.id);
        if (stored.status !== 'ok') return false;
        const next = undoApprove(stored.session, taskId, imageId, previous);
        if (next === stored.session) return true;
        const saved = await persistence.saveSession(next);
        if (!saved.ok) return false;
        setSessions(await persistence.listSessions());
        return true;
      });
    };
    const stillApproved = `${keeper} is still marked approved in the project`;

    if (!root) {
      // Without a live folder the approve stands in the project only, as it
      // always has. A bound project says so: the hook cannot tell a folder still
      // linking from one that was rejected, and refusing the decision would
      // strand every approve in a project whose folder has moved.
      if (session.imagegenRoot) {
        setError(
          folderNotLiveMessage(session, `the approve is saved in the project only; approved/ lacks ${keeper}.`),
        );
      }
      return;
    }

    // approved/ is flat and filename-keyed: the same task approved from two
    // rounds lands on one name. Ask before replacing a different image there.
    const conflict = await imagegen.approvedConflict(root, round, keeper);
    if (!conflict.ok) {
      report(conflict.error);
      return;
    }
    if (conflict.value) {
      const priorRound =
        buildApprovedImages(session)
          .filter((a) => a.imageId !== imageId && roundImageFilenameFromUrl(a.url) === keeper)
          .map((a) => roundNumberFromImageUrl(a.url))
          .find((r): r is number => r !== null) ?? null;
      if (!confirmApprovedOverwrite(session.name, keeper, priorRound)) {
        if (!(await rollbackDecision())) {
          report(`Replacing approved/${keeper} was cancelled; ${stillApproved}, but approved/ was not changed.`);
        }
        return;
      }
    }

    const slug = slugify(hit.task.name);
    const selectedAt = new Date().toISOString();
    const promote = await imagegen.promoteApproved(root, round, keeper);
    if (!promote.ok) {
      // Roll back before surfacing: commit() clears the error banner.
      report(
        (await rollbackDecision())
          ? promote.error
          : `${promote.error} ${stillApproved}, but approved/ lacks it.`,
      );
      return;
    }
    const sel = await imagegen.writeSelection(
      root,
      round,
      [buildApproveSelectionTask(slug, keeper)],
      selectedAt,
    );
    if (!sel.ok) report(sel.error);
  }

  /**
   * Undoes {@link handleImagegenApprove} when an approve decision is cleared
   * (BI-030.2): deletes the keeper from `approved/` and rewrites the task's
   * `selection.json` entry to `skip`.
   *
   * Nothing enforces one approved image per task, but `selection.json` holds one
   * entry per slug and `approved/` is a flat filename namespace — so both writes
   * are guarded against a sibling approval that still needs them. `session` here
   * is the pre-commit state the caller read from `sessionRef` (BI-094), so excluding `imageId` yields exactly the set that
   * remains approved after the clear. Both writes go to the root pinned on
   * entry, as in {@link handleImagegenApprove} (BI-093).
   */
  async function handleImagegenUnapprove(session: Session, taskId: ID, imageId: ID): Promise<void> {
    const root = pinImagegenRoot(session);
    const report = bannerFor(session);
    const hit = findGeneratedImage(session, taskId, imageId);
    if (!hit) return;
    const round = roundNumberFromImageUrl(hit.image.url) ?? session.currentRound ?? null;
    const keeper = roundImageFilenameFromUrl(hit.image.url);
    if (round === null || !keeper) return;
    if (!root) {
      // The mirror of the approve path: the clear stands, and a bound project
      // says what its disk still holds.
      if (session.imagegenRoot) {
        setError(
          folderNotLiveMessage(session, `the approve is cleared in the project only; approved/ still has ${keeper}.`),
        );
      }
      return;
    }
    const remaining = buildApprovedImages(session).filter((a) => a.imageId !== imageId);

    // Another approved image of this round maps to the same flat approved/ name.
    const filenameStillUsed = remaining.some(
      (a) => roundImageFilenameFromUrl(a.url) === keeper,
    );
    if (!filenameStillUsed) {
      const removed = await imagegen.unpromoteApproved(root, keeper);
      if (!removed.ok) {
        report(removed.error);
        return;
      }
    }

    // Another approved image of this task still owns the slug's approve entry.
    const slugStillApproved = remaining.some(
      (a) => a.taskId === taskId && roundNumberFromImageUrl(a.url) === round,
    );
    if (slugStillApproved) return;
    const slug = slugify(hit.task.name);
    const sel = await imagegen.writeSelection(
      root,
      round,
      [buildSkipSelectionTask(slug)],
      new Date().toISOString(),
    );
    if (!sel.ok) report(sel.error);
  }

  function setImageDecision(taskId: ID, imageId: ID, decision: ReviewDecision): void {
    const session = sessionRef.current;
    if (!session) return;
    const previous = findGeneratedImage(session, taskId, imageId)?.image.decision;
    commit(setImageDecisionOn(session, taskId, imageId, decision));
    if (decision === 'approved') void handleImagegenApprove(session, taskId, imageId, previous);
    else if (previous === 'approved') void handleImagegenUnapprove(session, taskId, imageId);
  }

  function setImageRating(taskId: ID, imageId: ID, rating: StarRating): void {
    const session = sessionRef.current;
    if (!session) return;
    commit(setImageRatingOn(session, taskId, imageId, rating));
  }

  function submitFeedback(
    taskId: ID,
    imageId: ID,
    feedback: { text: string; useAsReference: boolean },
    action: 'save' | 'keep' | 'approve',
  ): void {
    const session = sessionRef.current;
    if (!session) return;
    const previous = findGeneratedImage(session, taskId, imageId)?.image.decision;
    // Compose on the fresh session so feedback + decision land in one commit.
    let next = setImageFeedbackOn(session, taskId, imageId, feedback);
    if (action === 'keep') next = setImageDecisionOn(next, taskId, imageId, 'kept');
    else if (action === 'approve') next = setImageDecisionOn(next, taskId, imageId, 'approved');
    commit(next);
    if (action === 'approve') void handleImagegenApprove(session, taskId, imageId, previous);
    else if (action === 'keep' && previous === 'approved') {
      void handleImagegenUnapprove(session, taskId, imageId);
    }
  }

  async function requestNextRound(taskId: ID, imageId: ID, nextPrompt: string): Promise<void> {
    // The latest session, not the render-captured one: a callback held across a
    // switch would otherwise pin the previous project (BI-094, BI-107).
    const project = sessionRef.current;
    if (!project) return;
    // Before the pin: a request for an image this project does not hold has no
    // business putting a folder error on its banner.
    const hit = findGeneratedImage(project, taskId, imageId);
    if (!hit) return;
    const root = pinImagegenRoot(project); // pinned like the approve path (BI-093)
    // The link-first and load-first prompts are load messages: the load that
    // answers them takes them back (BI-108).
    if (!root) {
      setNotice(null);
      if (project.imagegenRoot) {
        setError(folderNotLiveMessage(project, 'the next-round request was not saved.'));
      } else {
        reportLoad(project.id, UNLINKED_FOLDER_MESSAGE);
      }
      return;
    }
    const round = roundNumberFromImageUrl(hit.image.url) ?? project.currentRound ?? null;
    const keeper = roundImageFilenameFromUrl(hit.image.url);
    if (round === null || !keeper) {
      setNotice(null);
      reportLoad(project.id, 'This image is not from a terminal round — load a round from imagegen first.');
      return;
    }
    const trimmed = nextPrompt.trim();
    if (!trimmed) return;
    const slug = slugify(hit.task.name);
    // A clip's prompt mode is judged against its own motion prompt, which the
    // modal pre-filled; the task's base prompt describes the still (BI-078.4).
    const isClip = mediaKindFromPath(keeper) === 'video';
    const base = isClip ? hit.image.prompt : hit.task.basePrompt;
    const entry = buildIterateSelectionTask(slug, keeper, base, trimmed);
    // Cleared at the start, as a commit clears it for the other writes, so the
    // outcome never erases a failure that lands meanwhile (BI-100).
    setError(null);
    const result = await imagegen.writeSelection(root, round, [entry], new Date().toISOString());
    // The ack belongs to the project that asked (BI-093); a failure is kept
    // for it if it was closed meanwhile (BI-100).
    const open = sessionRef.current?.id === project.id;
    if (!result.ok) {
      if (open) setNotice(null);
      bannerFor(project)(result.error);
    } else if (open) {
      // A clip round re-animates its source still; /blast-iterate refuses it (BI-078.4).
      const skill = isClip ? '/blast-animate' : '/blast-iterate';
      setNotice(`Saved rounds/r${round}/selection.json. Next: run ${skill}, then ↻ Refresh rounds.`);
    }
  }

  function addRefImage(ref: RefImage, sessionId: ID): boolean {
    const session = sessionRef.current;
    if (session?.id !== sessionId) return false;
    commit(addRefImageTo(session, ref));
    return true;
  }

  function removeRefImage(refId: ID): void {
    const session = sessionRef.current;
    if (!session) return;
    commit(removeRefImageFrom(session, refId));
  }

  function toggleTaskRef(taskId: ID, refId: ID): void {
    const session = sessionRef.current;
    if (!session) return;
    commit(toggleTaskRefImageOn(session, taskId, refId));
  }

  function dismissError(): void {
    setError(null);
  }

  function dismissNotice(): void {
    setNotice(null);
  }

  const activeTask = session?.tasks.find((t) => t.id === activeTaskId) ?? null;
  const approvedImages = session ? buildApprovedImages(session) : [];

  function exportSession(): void {
    if (!session) return;
    downloadSession(session);
  }

  function exportAll(): void {
    if (!session) return;
    const manifest = buildExportManifest(session);
    const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
    downloadBlob(blob, `${slugify(session.name) || 'session'}-export.json`);
  }

  async function exportToFolder(): Promise<void> {
    if (!session) return;
    const project = session;
    // The export outlives a project switch (the picker, the fetches and the
    // ~1 s stagger all await), so its outcome only belongs on the project it
    // started from (BI-089).
    const stillOpen = () => sessionRef.current?.id === project.id;
    const manifest = buildExportManifest(project);
    const total = manifest.approved.length;
    if (supportsDirectoryPicker()) {
      const result = await exportManifestToFolder(manifest, imagegen.resolveBlob);
      if (result.status === 'cancelled') return;
      if (result.status === 'error') {
        if (stillOpen()) setError(result.error);
        return;
      }
      if (result.failedImages > 0) {
        if (stillOpen()) {
          setError(
            `Exported the manifest and ${result.images} of ${total} images; ${result.failedImages} could not be fetched.`,
          );
        }
        return;
      }
    } else {
      // The staggered fallback runs ~1 s per file (BI-088); a second click in
      // that window would interleave a duplicate download loop, so ignore it.
      if (bundleDownloadingRef.current) return;
      bundleDownloadingRef.current = true;
      setFolderExporting(true);
      let failed: number;
      try {
        failed = await downloadManifestBundle(manifest, imagegen.resolveBlob);
      } finally {
        bundleDownloadingRef.current = false;
        setFolderExporting(false);
      }
      if (failed > 0) {
        if (stillOpen()) {
          setError(
            `Downloaded the manifest and ${total - failed} of ${total} images; ${failed} could not be fetched.`,
          );
        }
        return;
      }
    }
    if (stillOpen()) setError(null);
  }

  async function exportReviewSheet(): Promise<void> {
    if (!session) return;
    const manifest = buildExportManifest(session);
    const total = manifest.approved.length;
    const failed = await downloadReviewSheet(manifest, imagegen.resolveBlob);
    if (failed > 0) {
      setError(
        `Downloaded the review sheet with ${total - failed} of ${total} images embedded; ${failed} could not be fetched.`,
      );
      return;
    }
    setError(null);
  }

  /**
   * Binds the folder the picker returned to the active project and links it.
   * Every outcome resolves to the modal rather than the global banner (BI-046) —
   * a mistyped path, and now a folder owned by another project, both belong next
   * to the control that produced them, with the picker still open to act on it.
   */
  async function linkImagegenFolder(path: string): Promise<LinkOutcome> {
    const project = sessionRef.current;
    if (!project) return { status: 'error', message: 'No project is open.' };
    const linked = await pointLink(path);
    // The project changed while `/link` was in flight: binding now would commit
    // the old project back over the one on screen (BI-061). Drop it.
    if ('superseded' in linked || sessionRef.current?.id !== project.id) {
      return { status: 'error', message: 'The project changed before the folder linked — link it again.' };
    }
    if (!linked.ok) return { status: 'error', message: linked.error };
    const root = linked.value;
    if (!root) return { status: 'error', message: 'The server named no folder.' };
    // Two projects pointing at one folder is the ambiguity this task exists to
    // remove: whichever loads a round would ingest the other's images. Compared
    // canonically, because both sides come back from `resolveRoot`.
    const owner = sessions.find((meta) => meta.id !== project.id && meta.imagegenRoot === root);
    if (owner) {
      // Nothing bound, nothing ingested — put the live link back where this
      // project left it and let the operator switch to the owner instead.
      // The sync can rebind an aliased binding to its canonical root (BI-104).
      const rebound = await syncImagegenLink(project);
      if (rebound) commit(rebound, { keepBanner: true });
      return { status: 'owned', ownerId: owner.id, ownerName: owner.name, root };
    }
    let next = bindImagegenRoot(project, root);
    // A project still carrying its bootstrap name is named after the repo it
    // just linked; one the operator named is not — the sidebar offers
    // "Use {derived}" instead of silently overriding (BI-053.2).
    if (next.name === DEFAULT_SESSION_NAME) {
      const derived = projectNameFromRoot(root);
      if (derived) next = renameSessionName(next, derived);
    }
    commit(next);
    const rounds = await imagegen.listRounds();
    if (sessionRef.current?.id === project.id) setRoundSummaries(rounds);
    return { status: 'linked' };
  }

  function ingestOne(current: Session, batch: RoundBatch): { session: Session; ids: ID[] } {
    const next = ingestRoundBatch(current, batch, (filename) => roundImageUrl(batch.round, filename));
    const ids = batch.tasks
      .map((entry) => next.tasks.find((t) => slugify(t.name) === entry.slug)?.id)
      .filter((id): id is ID => !!id);
    return { session: next, ids };
  }

  function setCurrentRound(round: number): void {
    const current = sessionRef.current;
    if (!current) return;
    commit(setCurrentRoundOn(current, round));
  }

  /**
   * Reads first, then folds (BI-098). Every await is followed by a check that
   * the project the load started for is still open; a switch drops the load
   * whole — no commit, no round list, no banner — since its reads belong to a
   * project no longer on screen. The fold is synchronous and builds on
   * `sessionRef.current`, not the session captured at the start, so a decision
   * made while the reads were in flight survives the load's commit (the BI-094
   * rule, carried across an await).
   */
  /**
   * Puts a load's outcome for `project` on the banner (BI-108): a failure, or
   * a load prompt (link or load first), or `null` for a success. Either way
   * only the load message last shown for this project is replaced, so a kept
   * failure (BI-100) or another operation's banner stays: a failure is
   * appended to them, and a success takes back only the stale load message.
   */
  function reportLoad(project: ID, message: string | null): void {
    const last = loadMessageRef.current;
    const own = last?.project === project ? last.message : null;
    loadMessageRef.current = message === null ? null : { project, message };
    if (own === null && message === null) return;
    setError((shown) => {
      const rest = withoutMessage(shown, own);
      if (message === null) return rest;
      return rest ? `${rest} ${message}` : message;
    });
  }

  async function loadRound(round?: number): Promise<ID[] | null> {
    const project = sessionRef.current;
    if (!project) return null;
    if (!imagegen.linked) {
      reportLoad(project.id, UNLINKED_FOLDER_MESSAGE);
      return null;
    }
    const stillOpen = () => sessionRef.current?.id === project.id;
    if (round !== undefined) {
      const parsed = await imagegen.readRound(round);
      if (!stillOpen()) return null;
      if (!parsed.ok) {
        reportLoad(project.id, parsed.error);
        return null;
      }
      const result = ingestOne(sessionRef.current!, parsed.value);
      commit(setCurrentRoundOn(result.session, parsed.value.round), { keepBanner: true });
      reportLoad(project.id, null);
      if (result.ids[0]) setActiveTaskId(result.ids[0]);
      return result.ids;
    }

    const summaries = await imagegen.listRounds();
    if (!stillOpen()) return null;
    setRoundSummaries(summaries);
    const rounds = summaries.map((s) => s.round);
    if (!rounds.length) {
      reportLoad(project.id, 'No rounds found under imagegen/rounds/ — run /blast-generate in a terminal session first.');
      return null;
    }

    const already = new Set(sessionRoundNumbers(project));
    const batches: RoundBatch[] = [];
    let failure: string | null = null;
    for (const r of rounds) {
      if (already.has(r)) continue;
      const parsed = await imagegen.readRound(r);
      if (!stillOpen()) return null;
      if (!parsed.ok) {
        failure = parsed.error;
        break;
      }
      batches.push(parsed.value);
    }

    // Re-checked against the latest session: an overlapping load (auto-load
    // and ↻) may have ingested a round meanwhile, and ingesting it again would
    // replace its images and their decisions (BI-053.3).
    const latestSession = sessionRef.current!;
    const held = new Set(sessionRoundNumbers(latestSession));
    let next = latestSession;
    let lastIds: ID[] = [];
    let ingestedAny = false;
    for (const batch of batches) {
      if (held.has(batch.round)) continue;
      const result = ingestOne(next, batch);
      next = result.session;
      lastIds = result.ids;
      ingestedAny = true;
    }
    const latest = rounds[rounds.length - 1]!;
    if (next.currentRound == null) next = setCurrentRoundOn(next, latest);
    // The reopen's auto-load runs right after switchSession shows a kept
    // failure, so its commit keeps the banner and its outcome touches only its
    // own message (BI-106, BI-108).
    if (next !== latestSession) commit(next, { keepBanner: true });
    reportLoad(project.id, failure);
    if (failure !== null) return null;
    if (ingestedAny && lastIds[0]) setActiveTaskId(lastIds[0]);
    return ingestedAny ? lastIds : [];
  }

  return {
    ready,
    session,
    sessions,
    activeTask,
    activeTaskId,
    generatingTaskIds,
    error,
    notice,
    approvedImages,
    createSession,
    switchSession,
    renameSession,
    addTask,
    importTasks,
    importSessionBackup,
    renameTask,
    deleteTask,
    setTaskPrompt,
    generate,
    generateAll,
    selectTask,
    setImageDecision,
    setImageRating,
    submitFeedback,
    addRefImage,
    removeRefImage,
    toggleTaskRef,
    dismissError,
    dismissNotice,
    exportSession,
    exportAll,
    exportToFolder,
    folderExporting,
    exportReviewSheet,
    generationAvailable,
    imagegenLinked: imagegen.linked,
    imagegenRoot: imagegen.root,
    linkImagegenFolder,
    browseImagegen: imagegen.browse,
    suggestImagegenRoots: imagegen.suggestRoots,
    loadRound,
    currentRound: session?.currentRound ?? null,
    setCurrentRound,
    requestNextRound,
    availableRounds,
    roundSummaries,
  };
}
