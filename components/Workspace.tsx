'use client';

/**
 * blastimage — workspace root (BI-003)
 *
 * Client island that owns the {@link useWorkspace} hook and lays out the
 * two-column shell: {@link Sidebar} (project header, rounds, tasks, ⋯ menu) beside
 * {@link TaskDetail} (the active task). Renders a neutral shell until the
 * mount-time load completes, a dismissible banner on a save failure, and a
 * separate status line after an iterate selection is written (BI-057).
 */

import { useEffect, useRef, useState } from 'react';

import type { ID } from '@/lib/types';
import { ImagegenProvider, useImagegen } from '@/lib/ImagegenContext';
import { useWorkspace } from '@/lib/useWorkspace';
import {
  countGeneratedImageBytes,
  deleteSlugBreak,
  GENERATED_QUOTA_WARN_BYTES,
} from '@/lib/workspace';
import Sidebar from '@/components/Sidebar';
import TaskDetail from '@/components/TaskDetail';
import BulkReviewPane from '@/components/BulkReviewPane';
import DeleteTaskModal from '@/components/DeleteTaskModal';
import FeedbackModal from '@/components/FeedbackModal';
import GalleryPanel from '@/components/GalleryPanel';
import IterateModal from '@/components/IterateModal';
import ImagegenLinkModal from '@/components/ImagegenLinkModal';
import ImportBuilder from '@/components/ImportBuilder';

export default function Workspace() {
  return (
    <ImagegenProvider>
      <WorkspaceInner />
    </ImagegenProvider>
  );
}

function WorkspaceInner() {
  const imagegen = useImagegen();
  const ws = useWorkspace(imagegen);
  const [quotaWarningDismissed, setQuotaWarningDismissed] = useState(false);
  // Which image the feedback modal is open for (BI-006), or null when closed.
  const [feedbackFor, setFeedbackFor] = useState<{ taskId: ID; imageId: ID } | null>(null);
  // Which keeper the iterate modal is open for (BI-009), or null when closed.
  const [iterateFor, setIterateFor] = useState<{ taskId: ID; imageId: ID } | null>(null);
  // Which task the delete modal is open for (BI-033), or null when closed.
  const [deleteFor, setDeleteFor] = useState<ID | null>(null);
  // Tasks fired by Generate All — non-null renders the bulk-review pane (BI-015);
  // selecting a task or switching sessions exits back to TaskDetail.
  const [bulkTaskIds, setBulkTaskIds] = useState<ID[] | null>(null);
  // Open state for the in-app task-import builder modal (BI-021.3).
  const [showBuilder, setShowBuilder] = useState(false);
  // Open state for the imagegen folder picker (BI-046).
  const [showLinkPicker, setShowLinkPicker] = useState(false);

  // Auto-ingest every missing round once the imagegen folder link and round
  // list resolve (BI-053.3, replacing BI-026 latest-only). One load per
  // opening of a project, so a switch back re-fires; `currentRound` already
  // being set does not skip (ingest-missing is safe, and remount must still
  // pick up new rounds). Opens bulk review when the ingest returns >1 task.
  //
  // Keyed on an opening token, not the project id (BI-109). The effect re-runs
  // on every render (`loadRound` is not memoized), so a failed load cannot
  // re-arm within its opening without looping; it leaves the opening spent and
  // the next opening fires. A project never has two loads at once: a reopen
  // made while its load is pending waits for that load to settle.
  const { ready, imagegenLinked, availableRounds, loadRound, session } = ws;
  const sessionId = session?.id ?? null;
  // The project on screen now and its opening, read after the load's await.
  // Updated in an effect declared before the auto-load effect, so it is
  // current both there and in any awaited continuation.
  const openSessionId = useRef<string | null>(null);
  const openToken = useRef(0);
  useEffect(() => {
    // Compared, not just bumped: a StrictMode effect replay is not an opening.
    if (openSessionId.current === sessionId) return;
    openSessionId.current = sessionId;
    openToken.current += 1;
  }, [sessionId]);
  const autoLoadedToken = useRef<number | null>(null);
  const autoLoadsInFlight = useRef(new Set<string>());
  // Bumped when a load settles, so a reopen that waited on it gets its turn.
  const [autoLoadSettled, setAutoLoadSettled] = useState(0);
  useEffect(() => {
    if (!ready || !imagegenLinked || sessionId === null) return;
    if (availableRounds.length === 0) return;
    if (autoLoadedToken.current === openToken.current) return;
    if (autoLoadsInFlight.current.has(sessionId)) return;
    autoLoadedToken.current = openToken.current;
    autoLoadsInFlight.current.add(sessionId);
    void (async () => {
      let loaded: ID[] | null = null;
      try {
        loaded = await loadRound();
      } catch {
        // An unexpected throw counts as a failed load; `loadRound` reports its
        // own failures to the banner.
      } finally {
        autoLoadsInFlight.current.delete(sessionId);
      }
      // A `null` (failed, or dropped by a switch, BI-098) satisfies no opening;
      // a result satisfies the project's current one if it is still open.
      if (openSessionId.current === sessionId && loaded !== null) {
        autoLoadedToken.current = openToken.current;
        if (loaded.length > 1) setBulkTaskIds(loaded);
      }
      setAutoLoadSettled((n) => n + 1);
    })();
  }, [ready, imagegenLinked, availableRounds.length, loadRound, sessionId, autoLoadSettled]);

  // Resolve the open image from current session state so it reflects live edits.
  const feedbackImage = feedbackFor
    ? (ws.session?.tasks
        .find((t) => t.id === feedbackFor.taskId)
        ?.iterations.flatMap((it) => it.images)
        .find((img) => img.id === feedbackFor.imageId) ?? null)
    : null;

  // Resolve the doomed task + what its delete would sever on disk (BI-033).
  const deleteTask = deleteFor ? (ws.session?.tasks.find((t) => t.id === deleteFor) ?? null) : null;
  const deleteRisk =
    ws.session && deleteFor ? deleteSlugBreak(ws.session, deleteFor) : null;

  // Resolve the keeper + its task's base prompt for the iterate modal prefill.
  const iterateTask = iterateFor
    ? (ws.session?.tasks.find((t) => t.id === iterateFor.taskId) ?? null)
    : null;
  const iterateImage = iterateTask
    ? (iterateTask.iterations
        .flatMap((it) => it.images)
        .find((img) => img.id === iterateFor!.imageId) ?? null)
    : null;

  if (!ws.ready || !ws.session) {
    return (
      <main className="flex h-screen items-center justify-center">
        <p className="text-sm opacity-50">Loading workspace…</p>
      </main>
    );
  }

  const genBytes = ws.session ? countGeneratedImageBytes(ws.session) : 0;

  // Eligibility mirrors generate()'s guard; disabled while any batch is in
  // flight, and while the Grok Imagine bridge is absent (BI-031.2).
  const canGenerateAll =
    ws.generationAvailable &&
    ws.generatingTaskIds.length === 0 &&
    ws.session.tasks.some((t) => t.basePrompt.trim() !== '' || t.activeRefImageIds.length > 0);

  // Resolve fired tasks from live session state (session order; deleted tasks drop out).
  const bulkTasks = bulkTaskIds
    ? ws.session.tasks.filter((t) => bulkTaskIds.includes(t.id))
    : null;

  return (
    <main className="flex h-screen flex-col">
      {ws.error && (
        <div className="flex items-center justify-between gap-4 bg-red-600 px-4 py-2 text-sm text-white">
          <span>{ws.error}</span>
          <button className="shrink-0 underline" onClick={ws.dismissError}>
            Dismiss
          </button>
        </div>
      )}
      {ws.notice && (
        <div
          role="status"
          className="flex items-center justify-between gap-4 bg-foreground px-4 py-2 text-sm text-background"
        >
          <span>{ws.notice}</span>
          <button className="shrink-0 underline" onClick={ws.dismissNotice}>
            Dismiss
          </button>
        </div>
      )}
      {!quotaWarningDismissed && genBytes >= GENERATED_QUOTA_WARN_BYTES && (
        <div className="flex items-center justify-between gap-4 bg-amber-500 px-4 py-2 text-sm text-white">
          <span>
            Generated images are using ~{(genBytes / 1024 / 1024).toFixed(1)}&nbsp;MB of localStorage
            — consider exporting and clearing old sessions before generating more.
          </span>
          <button className="shrink-0 underline" onClick={() => setQuotaWarningDismissed(true)}>
            Dismiss
          </button>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <Sidebar
          session={ws.session}
          sessions={ws.sessions}
          activeTaskId={ws.activeTaskId}
          canGenerateAll={canGenerateAll}
          generationAvailable={ws.generationAvailable}
          onSwitchSession={(id) => {
            setBulkTaskIds(null);
            ws.switchSession(id);
          }}
          onCreateSession={(name) => {
            setBulkTaskIds(null);
            ws.createSession(name);
          }}
          onRenameSession={ws.renameSession}
          onExportSession={ws.exportSession}
          onImportSession={ws.importSessionBackup}
          onAddTask={ws.addTask}
          onOpenBuilder={() => setShowBuilder(true)}
          onImportTasks={ws.importTasks}
          onSelectTask={(id) => {
            setBulkTaskIds(null);
            ws.selectTask(id);
          }}
          onRenameTask={ws.renameTask}
          onDeleteTask={setDeleteFor}
          onGenerateAll={() => {
            const fired = ws.generateAll();
            if (fired.length > 0) setBulkTaskIds(fired);
          }}
          imagegenRoot={ws.imagegenRoot}
          availableRounds={ws.availableRounds}
          roundSummaries={ws.roundSummaries}
          currentRound={ws.currentRound}
          onLinkImagegen={() => setShowLinkPicker(true)}
          onLoadRound={(round) => {
            void (async () => {
              const loaded = await ws.loadRound(round);
              if (loaded && loaded.length > 1) setBulkTaskIds(loaded);
            })();
          }}
          onSelectRound={ws.setCurrentRound}
        />
        {bulkTasks ? (
          <BulkReviewPane
            tasks={bulkTasks}
            generatingTaskIds={ws.generatingTaskIds}
            currentRound={ws.currentRound}
            onSetImageDecision={ws.setImageDecision}
            onSetImageRating={ws.setImageRating}
            onFeedback={(taskId, imageId) => setFeedbackFor({ taskId, imageId })}
            onIterate={(taskId, imageId) => setIterateFor({ taskId, imageId })}
          />
        ) : (
          <TaskDetail
            task={ws.activeTask}
            library={ws.session.refLibrary}
            sessionId={ws.session.id}
            generating={ws.activeTaskId !== null && ws.generatingTaskIds.includes(ws.activeTaskId)}
            generationAvailable={ws.generationAvailable}
            currentRound={ws.currentRound}
            onRenameTask={ws.renameTask}
            onSetPrompt={ws.setTaskPrompt}
            onAddRefImage={ws.addRefImage}
            onRemoveRefImage={ws.removeRefImage}
            onToggleRef={ws.toggleTaskRef}
            onGenerate={(taskId, opts) => {
              void ws.generate(taskId, opts);
            }}
            onSetImageDecision={ws.setImageDecision}
            onSetImageRating={ws.setImageRating}
            onFeedback={(taskId, imageId) => setFeedbackFor({ taskId, imageId })}
            onIterate={(taskId, imageId) => setIterateFor({ taskId, imageId })}
          />
        )}
        <GalleryPanel
          approved={ws.approvedImages}
          onExportAll={ws.exportAll}
          onExportToFolder={() => {
            void ws.exportToFolder();
          }}
          exportBusy={ws.folderExporting}
          onExportReviewSheet={() => {
            void ws.exportReviewSheet();
          }}
        />
      </div>
      {feedbackFor && feedbackImage && (
        <FeedbackModal
          image={feedbackImage}
          onClose={() => setFeedbackFor(null)}
          onSubmit={(feedback, action) => {
            ws.submitFeedback(feedbackFor.taskId, feedbackFor.imageId, feedback, action);
            setFeedbackFor(null);
          }}
        />
      )}
      {iterateFor && iterateImage && (
        <IterateModal
          image={iterateImage}
          basePrompt={iterateTask?.basePrompt ?? ''}
          onClose={() => setIterateFor(null)}
          onSubmit={(prompt) => {
            void ws.requestNextRound(iterateFor.taskId, iterateFor.imageId, prompt);
            setIterateFor(null);
          }}
        />
      )}
      {deleteFor && deleteTask && (
        <DeleteTaskModal
          taskName={deleteTask.name}
          risk={deleteRisk}
          imagegenLinked={ws.imagegenLinked}
          onClose={() => setDeleteFor(null)}
          onConfirm={({ removeApproved }) => {
            ws.deleteTask(deleteFor, { removeApproved });
            setDeleteFor(null);
          }}
        />
      )}
      {showBuilder && <ImportBuilder onClose={() => setShowBuilder(false)} />}
      {showLinkPicker && (
        <ImagegenLinkModal
          onBrowse={ws.browseImagegen}
          onSuggest={ws.suggestImagegenRoots}
          onLink={ws.linkImagegenFolder}
          onSwitchProject={(id) => {
            setBulkTaskIds(null);
            ws.switchSession(id);
          }}
          onClose={() => setShowLinkPicker(false)}
        />
      )}
    </main>
  );
}
