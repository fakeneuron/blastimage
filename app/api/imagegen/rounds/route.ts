/**
 * blastimage — list loadable rounds (BI-045)
 *
 * Round summaries (`round`, `generatedAt`, `taskCount`, `imageCount`, and
 * `clipCount` when the round has `.mp4` takes, BI-085) under
 * `rounds/` that carry a `batch.json`, ascending (BI-053.3).
 */

import { refuseUnguarded, resultResponse, rootFrom } from '@/lib/imagegenRoute';
import { listRounds } from '@/lib/imagegenServerFs';

export async function GET(req: Request) {
  const refusal = refuseUnguarded(req);
  if (refusal) return refusal;
  const root = await rootFrom(new URL(req.url).searchParams.get('root'));
  if (!root.ok) return resultResponse(root);
  return resultResponse({ ok: true, value: await listRounds(root.value) });
}
