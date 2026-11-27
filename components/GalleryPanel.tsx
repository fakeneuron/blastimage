'use client';

/**
 * blastimage — approved gallery panel (BI-008)
 *
 * Right-side panel that auto-collects approved images across all tasks.
 * Per-item: thumbnail, task name, star rating, and a Download button.
 * Top: Folder / JSON / Sheet export group. Hidden entirely when empty (BI-054)
 * so review keeps the width until something is approved.
 */

import { useState } from 'react';

import Lightbox from '@/components/Lightbox';
import ResolvedImage from '@/components/ResolvedImage';
import { useImagegen } from '@/lib/ImagegenContext';
import type { ImageBlobResolver } from '@/lib/imageBlob';
import { isImagegenUrl, type MediaKind } from '@/lib/imagegenUrl';
import type { ApprovedImage, StarRating } from '@/lib/types';
import { approvedExtension, downloadBlob, slugify } from '@/lib/storage';

interface GalleryPanelProps {
  approved: ApprovedImage[];
  onExportAll: () => void;
  onExportToFolder: () => void;
  /**
   * The Folder export's download fallback is still saving files (BI-089). Shown
   * as a pulse, not a longer label: the rail header has no spare width, so any
   * text wider than "Folder" clips the JSON button.
   */
  exportBusy?: boolean;
  onExportReviewSheet: () => void;
}

function StarDisplay({ rating }: { rating: StarRating }) {
  if (rating === 0) return null;
  return (
    <span className="text-xs opacity-60" aria-label={`${rating} stars`}>
      {'★'.repeat(rating)}{'☆'.repeat(5 - rating)}
    </span>
  );
}

async function downloadImage(
  url: string,
  basename: string,
  mediaKind: MediaKind,
  resolveBlob: ImageBlobResolver,
) {
  try {
    const blob = await resolveBlob(url);
    downloadBlob(blob, `${basename}.${approvedExtension(mediaKind, blob.type)}`);
  } catch {
    // Fallback: open in a new tab if the fetch fails (e.g. strict CORS). An
    // `imagegen:` path has no browser handler, so there is nothing to open.
    if (!isImagegenUrl(url)) window.open(url, '_blank');
  }
}

export default function GalleryPanel({
  approved,
  onExportAll,
  onExportToFolder,
  exportBusy = false,
  onExportReviewSheet,
}: GalleryPanelProps) {
  // Per-image download resolves bytes through the same seam as export (BI-029.2).
  const { resolveBlob } = useImagegen();
  // Index of the approved image shown full-size in the lightbox; null when closed (BI-027).
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const lightboxImages = approved.map((item) => ({
    src: item.url,
    alt: item.finalPrompt,
    ...(item.posterUrl !== undefined ? { poster: item.posterUrl } : {}),
  }));

  if (approved.length === 0) return null;

  return (
    <aside className="flex h-full w-64 shrink-0 flex-col border-l border-black/10 bg-black/[.02] dark:border-white/10 dark:bg-white/[.02]">
      <div className="flex items-center justify-between border-b border-black/10 px-3 py-2.5 dark:border-white/10">
        <span className="text-xs font-medium uppercase tracking-wide opacity-60">
          Gallery
          <span className="ml-1.5 rounded-full bg-foreground px-1.5 py-0.5 text-background">
            {approved.length}
          </span>
        </span>
        <div className="flex items-center gap-1">
          <button
            className="rounded border border-black/15 px-2 py-0.5 text-xs hover:bg-black/5 disabled:cursor-wait disabled:opacity-60 aria-busy:animate-pulse dark:border-white/15 dark:hover:bg-white/10"
            onClick={onExportToFolder}
            disabled={exportBusy}
            aria-busy={exportBusy}
            title="Write approved images + manifest.json into a folder (downloads individually on browsers without folder access)"
          >
            Folder
          </button>
          <button
            className="rounded border border-black/15 px-2 py-0.5 text-xs hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
            onClick={onExportReviewSheet}
            title="Download a self-contained review.html (thumbnails + prompt/rating/provenance) for a house-style/consistency pass"
          >
            Sheet
          </button>
          <button
            className="rounded border border-black/15 px-2 py-0.5 text-xs hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
            onClick={onExportAll}
            title="Download JSON provenance manifest only"
          >
            JSON
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2">
        <ul className="flex flex-col gap-3">
          {approved.map((item, i) => (
            <li key={item.imageId} className="flex flex-col gap-1">
              <button
                type="button"
                onClick={() => setLightboxIndex(i)}
                aria-label="View full size"
                className="block w-full cursor-zoom-in"
              >
                <ResolvedImage
                  src={item.url}
                  alt={item.finalPrompt}
                  poster={item.posterUrl}
                  className="w-full rounded object-cover"
                  style={{ aspectRatio: '3/2' }}
                />
              </button>
              <div className="flex items-start justify-between gap-1 px-0.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium">{item.taskName}</p>
                  <StarDisplay rating={item.rating} />
                </div>
                <button
                  className="shrink-0 rounded border border-black/15 px-1.5 py-0.5 text-xs hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
                  onClick={() => {
                    void downloadImage(
                      item.url,
                      `${slugify(item.taskName) || 'image'}-${item.imageId.slice(0, 8)}`,
                      item.mediaKind,
                      resolveBlob,
                    );
                  }}
                  title="Download image"
                >
                  ↓
                </button>
              </div>
            </li>
          ))}
        </ul>
      </div>

      {lightboxIndex !== null && (
        <Lightbox
          images={lightboxImages}
          index={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onIndexChange={setLightboxIndex}
        />
      )}
    </aside>
  );
}
