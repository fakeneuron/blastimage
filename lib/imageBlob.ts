/**
 * blastimage — the single URL→bytes path (BI-029.2)
 *
 * Stored image URLs come in three flavours: inline `data:` URLs, remote
 * `https:` URLs, and `imagegen:` path references into the linked folder
 * (BI-024.1). Only the first two are fetchable as written, so every consumer
 * that needs *bytes* — folder export, review sheet, per-image download — must
 * go through {@link resolveImageBlob} rather than calling `fetch` itself.
 *
 * The linked-folder root arrives as an argument rather than an import so
 * `lib/storage.ts` can consume the resolver without depending on React context.
 * Since BI-045 the root is the absolute path the operator linked, and an
 * `imagegen:` URL resolves by fetching the app's own `/api/imagegen/file`
 * route — which is why this now works in Safari and Brave, where the File
 * System Access handle this parameter used to carry never existed.
 * {@link import('./ImagegenContext').ImagegenProvider} hands callers the
 * one-argument {@link ImageBlobResolver}, which reads whichever root is live at
 * the moment it is called rather than one captured when it was made.
 */

import { imagegenFileUrl } from './imagegenClient';
import { imagegenPathFromUrl, isImagegenUrl } from './imagegenUrl';
import { UNLINKED_FOLDER_MESSAGE } from './types';

/** A root-bound {@link resolveImageBlob}, as injected into byte-consuming call sites. */
export type ImageBlobResolver = (url: string) => Promise<Blob>;

/**
 * Resolves any stored image URL to its bytes: `imagegen:` paths read through
 * the linked folder `root`, everything else fetches as before. Throws when an
 * `imagegen:` URL is seen with no linked root, and on any non-OK response
 * (an expired or 404 remote URL must not export its error page as an image,
 * BI-095). A remote response that is OK but not media (an HTML "link expired"
 * page served with a 200, BI-110) rejects too: the blob type must be `image/*`
 * or `video/*` (`data:`, same-origin `blob:` and `imagegen:` URLs are not checked, BI-113). Callers already treat a
 * rejection as "this image is unavailable" and count it.
 */
export async function resolveImageBlob(url: string, root: string | null): Promise<Blob> {
  if (isImagegenUrl(url)) {
    if (!root) throw new Error(UNLINKED_FOLDER_MESSAGE);
    const res = await fetch(imagegenFileUrl(root, imagegenPathFromUrl(url), 0));
    if (!res.ok) throw new Error(`Could not read ${imagegenPathFromUrl(url)}.`);
    return res.blob();
  }
  const res = await fetch(url);
  // The URL stays out of the message: a signed remote URL carries its token in the query.
  if (!res.ok) throw new Error(`Could not fetch remote image (HTTP ${res.status}).`);
  const blob = await res.blob();
  // Inline `data:` and same-origin `blob:` URLs never answer with a server error page, and a
  // `blob:` built with `new Blob([bytes])` carries no type (BI-113).
  if (!url.startsWith('data:') && !url.startsWith('blob:') && !/^(image|video)\//.test(blob.type)) {
    throw new Error(`Remote URL did not return an image or video (${blob.type || 'untyped'}).`);
  }
  return blob;
}
