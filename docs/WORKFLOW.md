# blastimage — Adopter Workflow

The directed operating loop for producing a coordinated set of website images
with blastimage, end to end. This is the **playbook**: the order you actually
work in and the in-app affordance to reach for at each stage.

It complements the other docs rather than repeating them:

- [`README.md`](../README.md) — the 7-step feature overview (quick scan).
- [`docs/USAGE.md`](USAGE.md) — prompt-writing and reference-image **craft**.
- [`docs/ADOPT.md`](ADOPT.md) — submodule **setup** and the `imagegen/` repo layout.
- [`docs/REVIEW-LOOP.md`](REVIEW-LOOP.md) — terminal-generate / frontend-review loop (adopter SSOT).
- **This doc** — the **sequence** that ties those together.

Assumes blastimage is installed as a submodule and terminal skills are wired —
see [`docs/ADOPT.md`](ADOPT.md) §1–5 and §5.1. Generation runs in a Grok Build
terminal session; the browser is viewer/selector only (see
[`docs/REVIEW-LOOP.md`](REVIEW-LOOP.md)).

---

## The loop

```
stage → import → attach refs → generate → review → iterate → export → land → review
                     ↑__________________________________________|
```

A pass through the loop turns a batch of prompts into approved, provenance-rich
images landed in your repo. The keep/iterate cycle repeats per task until each
image is right; the closing review pass checks the set holds together as a whole.

### 1. Stage prompts

Author one prompt per intended image. The repo home is
`imagegen/prompts/<task-name>.txt`, one file per task (see
[`docs/ADOPT.md`](ADOPT.md) §7). Prompt craft — structure, specificity, what to
exclude — lives in [`docs/USAGE.md`](USAGE.md#prompt-writing).

### 2. Build the import file

In the sidebar **⋯** menu, **🛠 Build** assembles a `tasks.json` without hand-rolling a
script: upload your `prompts/*.txt` files (filename → task name, contents →
prompt) or paste prompts as blank-line-separated blocks, edit the names in the
preview, then download `tasks.json`. Save it to `imagegen/tasks.json`.

### 3. Import into a session

**⇪ Import** (same **⋯** menu) loads a `tasks.json` into the current session — it **appends**, so
create or switch sessions first if you want a clean slate. Each task lands with
its base prompt, ready for references and generation.

### 4. Attach references

References are optional and **1:1 per task, on disk**: stage one image per task
as `imagegen/refs/<slug>.<ext>`, where `<slug>` is the task name lowercased, with
every run of non-alphanumerics turned into `-` and any leading or trailing `-`
dropped (`Pressure relief — hero` → `pressure-relief-hero.jpg`). `/blast-generate` finds it by that name and passes
it as the task's reference; there is no in-app upload step in this flow.

No refs yet? Leave `refs/` empty and `/blast-generate` runs a prompt-only
**round 0**: review it in blastimage, pick one winner per task, and the skill
copies each winner to `refs/<slug>.<ext>` before the real run (see
[`docs/REVIEW-LOOP.md`](REVIEW-LOOP.md) §1). Sizing, framing, and naming
guidance: [`docs/USAGE.md`](USAGE.md#reference-image-preparation).

### 5. Generate

In a **Grok Build terminal session**, run **`/blast-generate`**. The skill reads
`imagegen/tasks.json` and optional 1:1 refs from `imagegen/refs/`, runs
`image_gen` per task, and writes `imagegen/rounds/r<N>/` images plus
`batch.json`. Install and invoke details: [`docs/ADOPT.md`](ADOPT.md) §5.1; full
loop diagram and file contracts: [`docs/REVIEW-LOOP.md`](REVIEW-LOOP.md) §1–§3.

Back in blastimage, **⋯ → 🔗 Link imagegen** (once per host repo — pick the folder in
the picker, or type its absolute path); every `rounds/rN/` auto-ingests, and
**↻ Refresh rounds** re-lists and pulls in new ones. The link is a property of the **project**: one blastimage
project per host repo, its folder named in the sidebar, re-linked automatically
when you switch projects. Images stay on disk as path references —
never embedded in `localStorage` (see [`docs/REVIEW-LOOP.md`](REVIEW-LOOP.md) §5).

### 6. Review

For each candidate: **keep**, **discard**, or **approve**. Add a star rating and
feedback notes. Toggle **Use as reference** on a keeper to seed it into the next
round. Approved images auto-collect in the Gallery panel with full provenance.
The browser **views and selects** — it does not generate (see
[`docs/REVIEW-LOOP.md`](REVIEW-LOOP.md) §2).

### 7. Iterate

**Iterate →** is visible on undecided cards but disabled until Keep (`Keep this
image first`). On a kept image it opens the refine modal seeded by that image
as the primary reference. Discarded and approved cards omit it (approved is
final). Edit the prompt to steer what changes; confirming writes
`imagegen/rounds/r<N>/selection.json` (keepers + `nextPrompt`) instead of
calling in-browser generation. Iteration-prompt craft (append vs. overhaul):
[`docs/USAGE.md`](USAGE.md#iteration-prompts) and
[`docs/REVIEW-LOOP.md`](REVIEW-LOOP.md) §6.

In the terminal, run **`/blast-iterate`** to read `selection.json` and write the
next round under `imagegen/rounds/r<N+1>/`. **↻ Refresh rounds** in blastimage
picks up the new round, then loop back to step 6 until the task has an image worth approving.

**Clips (optional).** Once a task has an approved 16:9 still, run
**`/blast-animate`** to turn it into a clip round of 3 MP4 takes under
`imagegen/rounds/r<N>/`. Its motion prompt comes from
`prompts/<task-name>.motion.txt` when that file exists. Review clips as in
step 6: cards play on hover and the lightbox has controls. Iterate on a clip
writes the refined motion prompt to `selection.json` for
**`/blast-animate --round N`**, which re-animates the same still
(`/blast-iterate` refuses clip rounds). An approved clip lands in `approved/`
beside its still and exports as `.mp4` in step 8. Details:
[`docs/ADOPT.md`](ADOPT.md) §5.1 and [`docs/REVIEW-LOOP.md`](REVIEW-LOOP.md) §3.

### 8. Export

The images are already on disk: each **Approve** copied its keeper into
`imagegen/approved/` under its round filename (`<slug>-NNN.<ext>`). Export adds
the provenance around them. From the Gallery panel:

- **Folder** — writes `manifest.json` (full prompt history and ratings) plus a
  copy of every approved image into a directory you pick, in one gesture. Point
  it at **`imagegen/export/`**, not `approved/`: the export names its copies
  `<task-slug>-<id8>.<ext>`, so aiming it at `approved/` would put a second copy
  of every image there. On browsers without folder access (Safari) it falls
  back to downloading each file individually, about a second apart, with the
  button reading **Saving…** until the last one; allow multiple downloads if the
  browser asks (BI-088, BI-089).
- **JSON** — downloads the provenance manifest on its own.
- **Sheet** — downloads a self-contained `review.html` (embedded thumbnails +
  prompt, rating, and provenance per image) for the consistency pass in step 10.
  Move it into `imagegen/export/` next to the manifest.

### 9. Land in the repo

Commit `imagegen/approved/` together with `export/manifest.json` and
`export/review.html` (the canonical layout: [`docs/ADOPT.md`](ADOPT.md) §7).
Leave out the image copies the Folder export put in `export/` — they duplicate
`approved/` — or use **JSON** instead of **Folder** to get the manifest alone
(it downloads as `<session-slug>-export.json`; rename it to `manifest.json`).
The manifest is the durable provenance record, so commit it with the images to
keep the set reproducible. From `approved/`, copy or process images into your
project's real asset pipeline (`public/`, `src/assets/`, …) as a separate,
project-owned step.

### 10. Review the set for house style

Open the exported `review.html` and scan the approved set together: consistent
lighting, palette, framing, and tone across images destined for the same site.
`review.html` is self-contained and repo-durable — commit it next to the
manifest so the house-style decision travels with the assets.

Anything off-style? Return to that task's **Iterate** loop (step 7), regenerate,
re-approve, and re-export. The provenance manifest makes it easy to see which
prompt produced an image that needs another pass.

---

## Why the closing review matters

The export and review steps exist because skipping them is the easy mistake: a
batch gets generated and pulled image-by-image into a project, the provenance
manifest never gets written, and there's no single surface to judge whether the
set holds together. Running the full loop — **export to a folder, commit the
manifest, review the sheet** — keeps the asset set reproducible and coherent
instead of a pile of one-off downloads.
