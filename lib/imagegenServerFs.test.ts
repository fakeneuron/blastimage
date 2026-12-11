/**
 * imagegenServerFs tests (BI-045)
 *
 * Driven against a real temp directory rather than a mocked `fs`: the module's
 * whole job is what the filesystem actually does — realpath through symlinks,
 * `ENOENT` on a missing round, byte equality between two files — and a mock
 * would only re-assert the assumptions under test. The confinement suite in
 * particular is meaningless without real symlinks.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readdir, realpath, rm, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  approvedConflict,
  listDirectories,
  listRounds,
  looksLikeImagegenRoot,
  promoteApproved,
  readBatchText,
  readImagegenBytes,
  readRoundSelection,
  removeApproved,
  resolveRoot,
  resolveUnderRoot,
  suggestRoots,
  writeRoundSelection,
} from './imagegenServerFs';
import { ROUND_SELECTION_SCHEMA_VERSION } from './roundSelection';

let workspace: string;
let root: string;

/** Writes a file under `root`, creating parents. */
async function put(relativePath: string, content: string): Promise<void> {
  const target = join(root, relativePath);
  await mkdir(resolve(target, '..'), { recursive: true });
  await writeFile(target, content, 'utf8');
}

function batchJson(round: number): string {
  return JSON.stringify({ schemaVersion: 1, round, generatedAt: '2026-08-29T00:00:00.000Z', tasks: [] });
}

beforeEach(async () => {
  // Canonical from the start: `/var` is a symlink to `/private/var` on macOS,
  // and every entry point here is specified to take `resolveRoot`'s output.
  workspace = await realpath(await mkdtemp(join(tmpdir(), 'blastimage-')));
  root = join(workspace, 'repo', 'imagegen');
  await mkdir(root, { recursive: true });
});

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

describe('resolveRoot', () => {
  it('canonicalizes an existing directory', async () => {
    expect(await resolveRoot(root)).toEqual({ ok: true, value: root });
  });

  it('rejects a relative path', async () => {
    const result = await resolveRoot('imagegen');
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.error).toMatch(/must be absolute/);
  });

  it('rejects a path that does not exist', async () => {
    const result = await resolveRoot(join(workspace, 'nope'));
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.error).toMatch(/No such folder/);
  });

  it('rejects a file', async () => {
    await put('tasks.json', '{}');
    const result = await resolveRoot(join(root, 'tasks.json'));
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.error).toMatch(/Not a folder/);
  });

  it('resolves a symlinked root to its target, so later confinement compares like with like', async () => {
    const link = join(workspace, 'shortcut');
    await symlink(root, link, 'dir');

    expect(await resolveRoot(link)).toEqual({ ok: true, value: root });
  });
});

describe('looksLikeImagegenRoot', () => {
  it('is false for an unrelated empty directory', async () => {
    expect(await looksLikeImagegenRoot(root)).toBe(false);
  });

  it('is true once any marker exists', async () => {
    await put('rounds/r1/batch.json', batchJson(1));
    expect(await looksLikeImagegenRoot(root)).toBe(true);
  });
});

describe('resolveUnderRoot confinement', () => {
  it('resolves a nested path under the root', async () => {
    const result = await resolveUnderRoot(root, 'rounds/r1/hero.png');
    expect(result).toEqual({ ok: true, value: join(root, 'rounds/r1/hero.png') });
  });

  it('rejects an empty path', async () => {
    expect(await resolveUnderRoot(root, '')).toMatchObject({ ok: false });
  });

  it('rejects a ../ escape', async () => {
    const result = await resolveUnderRoot(root, '../../secrets.txt');
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.error).toMatch(/escapes the linked imagegen folder/);
  });

  it('rejects a symlink pointing outside the root, whose lexical path looks innocent', async () => {
    await writeFile(join(workspace, 'secrets.txt'), 'private', 'utf8');
    await symlink(join(workspace, 'secrets.txt'), join(root, 'escape.txt'));

    const result = await resolveUnderRoot(root, 'escape.txt');
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.error).toMatch(/escapes the linked imagegen folder/);
  });

  it('rejects a write aimed through a symlinked directory at a file that does not exist yet', async () => {
    await mkdir(join(workspace, 'elsewhere'), { recursive: true });
    await symlink(join(workspace, 'elsewhere'), join(root, 'approved'), 'dir');

    expect(await resolveUnderRoot(root, 'approved/new.png')).toMatchObject({ ok: false });
  });

  it('rejects a dangling symlink, whose target a write would create outside the root (BI-072)', async () => {
    await mkdir(join(root, 'approved'), { recursive: true });
    await symlink(join(workspace, 'planted.png'), join(root, 'approved', 'hero.png'));

    const result = await resolveUnderRoot(root, 'approved/hero.png');
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.error).toMatch(/escapes the linked imagegen folder/);
  });

  it('rejects a path beneath a dangling symlinked directory (BI-072)', async () => {
    await symlink(join(workspace, 'not-yet'), join(root, 'approved'), 'dir');

    expect(await resolveUnderRoot(root, 'approved/hero.png')).toMatchObject({ ok: false });
  });

  it('reads and refuses through the public entry points too', async () => {
    await writeFile(join(workspace, 'secrets.txt'), 'private', 'utf8');

    expect(await readImagegenBytes(root, '../secrets.txt')).toMatchObject({ ok: false });
  });
});

describe('listRounds', () => {
  it('returns an empty list when there is no rounds/ directory', async () => {
    expect(await listRounds(root)).toEqual([]);
  });

  it('lists only round folders holding a batch.json, ascending', async () => {
    await put('rounds/r2/batch.json', batchJson(2));
    await put('rounds/r10/batch.json', batchJson(10));
    await put('rounds/r1/batch.json', batchJson(1));
    await mkdir(join(root, 'rounds', 'r3'), { recursive: true }); // no batch.json
    await put('rounds/notaround/batch.json', batchJson(4));

    expect(await listRounds(root)).toEqual([
      { round: 1, generatedAt: '2026-08-29T00:00:00.000Z', taskCount: 0, imageCount: 0 },
      { round: 2, generatedAt: '2026-08-29T00:00:00.000Z', taskCount: 0, imageCount: 0 },
      { round: 10, generatedAt: '2026-08-29T00:00:00.000Z', taskCount: 0, imageCount: 0 },
    ]);
  });

  it('reads generatedAt and counts from each batch.json (BI-053.3)', async () => {
    await put(
      'rounds/r1/batch.json',
      JSON.stringify({
        schemaVersion: 1,
        round: 1,
        generatedAt: '2026-09-20T12:00:00.000Z',
        tasks: [
          { slug: 'hero', name: 'Hero', prompt: 'p', images: ['a.jpg', 'b.jpg'] },
          { slug: 'icon', name: 'Icon', prompt: 'p', images: ['c.jpg'] },
        ],
      }),
    );

    expect(await listRounds(root)).toEqual([
      { round: 1, generatedAt: '2026-09-20T12:00:00.000Z', taskCount: 2, imageCount: 3 },
    ]);
  });

  it('skips a batch.json symlinked from outside the root (BI-072)', async () => {
    await put('rounds/r1/batch.json', batchJson(1));
    await writeFile(join(workspace, 'outside.json'), batchJson(2), 'utf8');
    await mkdir(join(root, 'rounds', 'r2'), { recursive: true });
    await symlink(join(workspace, 'outside.json'), join(root, 'rounds', 'r2', 'batch.json'));

    expect((await listRounds(root)).map((r) => r.round)).toEqual([1]);
  });

  it('still lists a batch.json symlinked from inside the root (BI-072)', async () => {
    await put('shared/batch.json', batchJson(1));
    await mkdir(join(root, 'rounds', 'r1'), { recursive: true });
    await symlink(join(root, 'shared', 'batch.json'), join(root, 'rounds', 'r1', 'batch.json'));

    expect((await listRounds(root)).map((r) => r.round)).toEqual([1]);
  });
});

describe('readBatchText', () => {
  it('returns the file as text for the client parser', async () => {
    await put('rounds/r1/batch.json', batchJson(1));

    expect(await readBatchText(root, 1)).toEqual({ ok: true, value: batchJson(1) });
  });

  it('fails with the path in the message when the round is absent', async () => {
    const result = await readBatchText(root, 7);
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.error).toMatch(/rounds\/r7\/batch\.json/);
  });
});

describe('round selection', () => {
  it('reads an empty shell when selection.json does not exist', async () => {
    const result = await readRoundSelection(root, 3);
    expect(result).toMatchObject({
      ok: true,
      value: { schemaVersion: ROUND_SELECTION_SCHEMA_VERSION, round: 3, tasks: [] },
    });
  });

  it('rejects a selection.json whose round disagrees with its folder', async () => {
    await put(
      'rounds/r2/selection.json',
      JSON.stringify({ schemaVersion: 1, round: 5, selectedAt: 'x', tasks: [] }),
    );

    const result = await readRoundSelection(root, 2);
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.error).toMatch(/says round 5 but folder is r2/);
  });

  it('creates the round directory when the terminal loop has not made one', async () => {
    const written = await writeRoundSelection(
      root,
      1,
      [{ slug: 'hero', decision: 'approve', keeper: 'hero-01.png' }],
      '2026-08-29T12:00:00.000Z',
    );

    expect(written).toEqual({ ok: true, value: undefined });
    const onDisk = JSON.parse(await readFile(join(root, 'rounds/r1/selection.json'), 'utf8')) as unknown;
    expect(onDisk).toMatchObject({ round: 1, tasks: [{ slug: 'hero', decision: 'approve' }] });
  });

  it('merges into an existing file by slug rather than overwriting it', async () => {
    await writeRoundSelection(root, 1, [{ slug: 'hero', decision: 'skip' }], 'a');
    await writeRoundSelection(root, 1, [{ slug: 'about', decision: 'skip' }], 'b');
    await writeRoundSelection(
      root,
      1,
      [{ slug: 'hero', decision: 'approve', keeper: 'hero-01.png' }],
      'c',
    );

    const result = await readRoundSelection(root, 1);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.selectedAt).toBe('c');
    expect(result.value.tasks).toEqual([
      { slug: 'hero', decision: 'approve', keeper: 'hero-01.png' },
      { slug: 'about', decision: 'skip' },
    ]);
  });

  // Each write is read → merge → write. Unserialized, overlapping posts all
  // read the same base and the last write drops everyone else's slug (BI-062).
  it('keeps every slug when writes to one round overlap', async () => {
    const slugs = ['a', 'b', 'c', 'd', 'e', 'f'];
    const results = await Promise.all(
      slugs.map((slug) => writeRoundSelection(root, 1, [{ slug, decision: 'skip' }], slug)),
    );

    expect(results.every((r) => r.ok)).toBe(true);
    const result = await readRoundSelection(root, 1);
    expect(result.ok && result.value.tasks.map((t) => t.slug).sort()).toEqual(slugs);
  });

  it('leaves no temp file beside selection.json', async () => {
    await writeRoundSelection(root, 1, [{ slug: 'hero', decision: 'skip' }], 'a');
    await writeRoundSelection(root, 1, [{ slug: 'about', decision: 'skip' }], 'b');

    expect(await readdir(join(root, 'rounds/r1'))).toEqual(['selection.json']);
  });
});

describe('approved/ promotion', () => {
  beforeEach(async () => {
    await put('rounds/r1/hero-01.png', 'png-bytes');
  });

  it('copies a keeper into approved/, creating the directory', async () => {
    expect(await promoteApproved(root, 1, 'hero-01.png')).toEqual({ ok: true, value: undefined });

    expect(await readFile(join(root, 'approved/hero-01.png'), 'utf8')).toBe('png-bytes');
    expect(await readdir(join(root, 'approved'))).toEqual(['hero-01.png']); // no temp file left
  });

  it('fails when the round file is missing', async () => {
    expect(await promoteApproved(root, 1, 'gone.png')).toMatchObject({ ok: false });
  });

  it('reports no conflict when approved/ holds nothing under that name', async () => {
    expect(await approvedConflict(root, 1, 'hero-01.png')).toEqual({ ok: true, value: false });
  });

  it('reports no conflict when the resident file is byte-identical (BI-032)', async () => {
    await promoteApproved(root, 1, 'hero-01.png');

    expect(await approvedConflict(root, 1, 'hero-01.png')).toEqual({ ok: true, value: false });
  });

  it('reports a conflict when a different image already holds the name (BI-032)', async () => {
    await put('approved/hero-01.png', 'a-different-image');

    expect(await approvedConflict(root, 1, 'hero-01.png')).toEqual({ ok: true, value: true });
  });

  it('refuses a dangling approved/ symlink rather than writing through it (BI-072)', async () => {
    await mkdir(join(root, 'approved'), { recursive: true });
    await symlink(join(workspace, 'planted.png'), join(root, 'approved', 'hero-01.png'));

    expect(await approvedConflict(root, 1, 'hero-01.png')).toMatchObject({ ok: false });
    expect(await promoteApproved(root, 1, 'hero-01.png')).toMatchObject({ ok: false });
    expect(await readdir(workspace)).not.toContain('planted.png');
  });

  it('does not read an unreadable resident as no conflict (BI-096)', async () => {
    await mkdir(join(root, 'approved', 'hero-01.png'), { recursive: true }); // a folder: EISDIR, not ENOENT

    expect(await approvedConflict(root, 1, 'hero-01.png')).toMatchObject({ ok: false });
  });

  it('removes a promoted keeper, and stays silent when there is nothing to remove (BI-030.2)', async () => {
    await promoteApproved(root, 1, 'hero-01.png');

    expect(await removeApproved(root, 'hero-01.png')).toEqual({ ok: true, value: undefined });
    expect(await removeApproved(root, 'hero-01.png')).toEqual({ ok: true, value: undefined });
    expect(await removeApproved(root, 'never-existed.png')).toEqual({ ok: true, value: undefined });
  });
});

describe('suggestRoots', () => {
  it('offers an existing imagegen/ beside the app and inside it, and nothing else', async () => {
    const app = join(workspace, 'repo', 'blastimage');
    await mkdir(app, { recursive: true });

    expect(await suggestRoots(app)).toEqual([join(workspace, 'repo', 'imagegen')]);
    expect(await suggestRoots(join(workspace, 'unrelated'))).toEqual([]);
  });
});

/**
 * The folder picker's listing (BI-046). Deliberately unconfined — the guard,
 * not this function, is the trust boundary — so the assertions here are about
 * what the tree *shows*, not what it refuses.
 */
describe('listDirectories', () => {
  it('lists only sub-directories, sorted, with the parent to navigate up to', async () => {
    await mkdir(join(workspace, 'repo', 'zeta'));
    await mkdir(join(workspace, 'repo', 'alpha'));
    await writeFile(join(workspace, 'repo', 'notes.txt'), 'x', 'utf8');

    const listed = await listDirectories(join(workspace, 'repo'));

    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value.path).toBe(join(workspace, 'repo'));
    expect(listed.value.parent).toBe(workspace);
    expect(listed.value.entries.map((e) => e.name)).toEqual(['alpha', 'imagegen', 'zeta']);
    expect(listed.value.entries.map((e) => e.path)).toContain(root);
  });

  it('marks entries that look like an imagegen root', async () => {
    await put('tasks.json', '{}');
    await mkdir(join(workspace, 'repo', 'other'));

    const listed = await listDirectories(join(workspace, 'repo'));

    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    const marked = Object.fromEntries(listed.value.entries.map((e) => [e.name, e.recognized]));
    expect(marked).toEqual({ imagegen: true, other: false });
  });

  it('skips dot-directories — an imagegen/ folder is never hidden', async () => {
    await mkdir(join(workspace, 'repo', '.git'));

    const listed = await listDirectories(join(workspace, 'repo'));

    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value.entries.map((e) => e.name)).not.toContain('.git');
  });

  it('follows a symlinked directory rather than dropping it from the tree', async () => {
    await symlink(root, join(workspace, 'repo', 'linked'));

    const listed = await listDirectories(join(workspace, 'repo'));

    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value.entries.map((e) => e.name)).toContain('linked');
  });

  it('reports a missing folder and a file, and has no parent at the filesystem root', async () => {
    expect(await listDirectories(join(workspace, 'nope'))).toEqual({
      ok: false,
      error: `No such folder: ${join(workspace, 'nope')}`,
    });
    await put('tasks.json', '{}');
    const asFile = await listDirectories(join(root, 'tasks.json'));
    expect(asFile.ok).toBe(false);

    const top = await listDirectories('/');
    expect(top.ok).toBe(true);
    if (top.ok) expect(top.value.parent).toBeNull();
  });
});
