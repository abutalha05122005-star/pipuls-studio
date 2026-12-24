import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppError } from '@shared/errors';
import { decodeText, MAX_TEXT_BYTES } from '@shared/text';
import type { DirListing, FileItem, TextFile } from '@shared/types';
import { writeAtomic } from '../storage/jsonFile';

export function describeFsError(err: unknown, target: string): AppError {
  if (err instanceof AppError) return err;
  const code = (err as NodeJS.ErrnoException).code;
  const name = path.basename(target) || target;
  const text: Record<string, string> = {
    ENOENT: `"${name}" no longer exists.`,
    EACCES: `Windows does not allow access to "${name}".`,
    EPERM: `Windows does not allow access to "${name}".`,
    EBUSY: `"${name}" is open in another program.`,
    EEXIST: `"${name}" already exists.`,
    ENOSPC: 'The disk is full.',
    ENOTDIR: `"${name}" is not a folder.`
  };
  return new AppError(code === 'EEXIST' ? 'exists' : 'error', text[code ?? ''] ?? (err as Error).message);
}

const attempt = async <T>(target: string, work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (err) {
    throw describeFsError(err, target);
  }
};

const exists = (p: string) => fs.lstat(p).then(() => true, () => false);

/** [folders] are the real locations of Desktop, Documents and so on, which OneDrive moves. */
export async function localPlaces(folders: { name: string; path: string }[]): Promise<{ name: string; path: string }[]> {
  const places = [
    { name: 'Home', path: os.homedir() },
    ...folders,
    ...(process.platform === 'win32'
      ? [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((d) => ({ name: `${d}:`, path: `${d}:\\` }))
      : [{ name: 'Root', path: '/' }])
  ];
  const found = await Promise.all(places.map((p) => Promise.race([exists(p.path), new Promise<false>((r) => setTimeout(() => r(false), 1500))])));
  return places.filter((_, i) => found[i]);
}

export function sortItems(items: FileItem[]): FileItem[] {
  return items.sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

export function localList(dir: string = os.homedir()): Promise<DirListing> {
  const resolved = path.resolve(dir);
  return attempt(resolved, async () => {
    const entries = await fs.readdir(resolved, { withFileTypes: true });
    const items = await Promise.all(
      entries.map(async (e): Promise<FileItem | null> => {
        const full = path.join(resolved, e.name);
        // Locked system files such as pagefile.sys can't be inspected. Show them without details.
        const stat = await fs.stat(full).catch(() => null);
        if (!stat && e.isSymbolicLink()) return null;
        return {
          name: e.name,
          path: full,
          isDirectory: stat?.isDirectory() ?? e.isDirectory(),
          isLink: e.isSymbolicLink(),
          size: stat?.size ?? 0,
          modifiedMs: stat?.mtimeMs ?? 0
        };
      })
    );
    const parent = path.dirname(resolved);
    return { path: resolved, parent: parent === resolved ? null : parent, items: sortItems(items.filter((i) => i !== null)) };
  });
}

export const localMkdir = (dir: string, name: string) => attempt(name, () => fs.mkdir(path.join(dir, name)));

export function localRename(target: string, name: string): Promise<void> {
  return attempt(target, async () => {
    const next = path.join(path.dirname(target), name);
    // Changing only upper and lower case is the same file on Windows, so it is not a clash.
    if (next.toLowerCase() !== target.toLowerCase() && (await exists(next))) throw new AppError('exists', `"${name}" already exists.`);
    await fs.rename(target, next);
  });
}

export function localRead(file: string): Promise<TextFile> {
  return attempt(file, async () => {
    const stat = await fs.stat(file);
    if (stat.size > MAX_TEXT_BYTES) throw new AppError('invalid', 'This file is larger than 2 MB. Open it in another editor.');
    return { path: file, content: decodeText(await fs.readFile(file)), modifiedMs: Math.floor(stat.mtimeMs), size: stat.size };
  });
}

export function localWrite(file: string, content: string, expectedMs: number | null): Promise<TextFile> {
  return attempt(file, async () => {
    const stat = await fs.stat(file).catch(() => null);
    if (expectedMs === null && stat) throw new AppError('exists', `"${path.basename(file)}" already exists.`);
    if (expectedMs !== null && stat && Math.floor(stat.mtimeMs) !== expectedMs) {
      throw new AppError('conflict', 'Another program changed this file since you opened it.');
    }
    await writeAtomic(await fs.realpath(file).catch(() => file), content);
    const after = await fs.stat(file);
    return { path: file, content, modifiedMs: Math.floor(after.mtimeMs), size: after.size };
  });
}

/** Copies files dropped from Explorer into a folder. Never overwrites. */
export async function localCopyIn(paths: string[], dir: string): Promise<void> {
  for (const source of paths) {
    const target = path.join(dir, path.basename(source));
    if (await exists(target)) throw new AppError('exists', `"${path.basename(source)}" already exists in this folder.`);
    await attempt(source, () => fs.cp(source, target, { recursive: true, errorOnExist: true, force: false }));
  }
}
