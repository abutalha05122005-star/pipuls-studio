import { posix } from 'node:path';
import type { FileEntryWithStats, SFTPWrapper, Stats } from 'ssh2';
import { AppError } from '@shared/errors';
import { decodeText, MAX_TEXT_BYTES } from '@shared/text';
import type { DirListing, FileItem, TextFile } from '@shared/types';
import { expectOk, quote, type SshConnection } from '../ssh/connection';
import { sortItems } from './local';

const S_IFMT = 0o170000;
const S_IFDIR = 0o040000;
const S_IFLNK = 0o120000;
export const isDir = (mode: number) => (mode & S_IFMT) === S_IFDIR;
export const isLink = (mode: number) => (mode & S_IFMT) === S_IFLNK;

export function describeSftpError(err: unknown, target: string): AppError {
  if (err instanceof AppError) return err;
  const { code, message } = err as { code?: number | string; message: string };
  if (code === 2) return new AppError('error', `"${target}" no longer exists on the device.`);
  if (code === 3) return new AppError('error', `You do not have permission for "${target}" on the device.`);
  return new AppError('error', `${target}: ${message}`);
}

type Callback<T> = (err: Error | null | undefined, value: T) => void;
export function sftpCall<T>(target: string, work: (done: Callback<T>) => void): Promise<T> {
  return new Promise((resolve, reject) => work((err, value) => (err ? reject(describeSftpError(err, target)) : resolve(value))));
}

export const sftpStat = (s: SFTPWrapper, p: string) => sftpCall<Stats>(p, (done) => s.stat(p, done as Callback<Stats>));
export const sftpList = (s: SFTPWrapper, p: string) => sftpCall<FileEntryWithStats[]>(p, (done) => s.readdir(p, done as Callback<FileEntryWithStats[]>));
export const sftpReal = (s: SFTPWrapper, p: string) => sftpCall<string>(p, (done) => s.realpath(p, done as Callback<string>));

/** SFTP does not know "~". */
export async function resolveRemote(ssh: SshConnection, target: string): Promise<string> {
  if (!target.startsWith('~')) return posix.normalize(target);
  return posix.normalize(posix.join(await sftpReal(await ssh.sftp(), '.'), target.slice(1)));
}

export async function mapLimit<T, R>(list: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(list.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, list.length) }, async () => {
      for (let i = next++; i < list.length; i = next++) results[i] = await work(list[i] as T);
    })
  );
  return results;
}

export async function remoteList(ssh: SshConnection, dir: string): Promise<DirListing> {
  const sftp = await ssh.sftp();
  const resolved = await resolveRemote(ssh, dir);
  const entries = await sftpList(sftp, resolved);
  const items = await mapLimit(entries, 16, async (e): Promise<FileItem> => {
    const full = posix.join(resolved, e.filename);
    const link = isLink(e.attrs.mode);
    // A link shows what it points to. A broken link stays visible as a file.
    const attrs = link ? await sftpStat(sftp, full).catch(() => e.attrs) : e.attrs;
    return {
      name: e.filename,
      path: full,
      isDirectory: isDir(attrs.mode),
      isLink: link,
      size: attrs.size,
      modifiedMs: attrs.mtime * 1000,
      mode: (attrs.mode & 0o7777).toString(8).padStart(4, '0'),
      owner: e.longname.split(/\s+/)[2] ?? ''
    };
  });
  return { path: resolved, parent: resolved === '/' ? null : posix.dirname(resolved), items: sortItems(items) };
}

export async function remoteMkdir(ssh: SshConnection, dir: string, name: string): Promise<void> {
  const sftp = await ssh.sftp();
  const target = posix.join(await resolveRemote(ssh, dir), name);
  if (await sftpStat(sftp, target).then(() => true, () => false)) throw new AppError('exists', `"${name}" already exists.`);
  await sftpCall<void>(target, (done) => sftp.mkdir(target, done as Callback<void>));
}

export async function remoteRename(ssh: SshConnection, target: string, name: string): Promise<void> {
  const sftp = await ssh.sftp();
  const next = posix.join(posix.dirname(target), name);
  if (next === target) return;
  if (await sftpStat(sftp, next).then(() => true, () => false)) throw new AppError('exists', `"${name}" already exists.`);
  await sftpCall<void>(target, (done) => sftp.rename(target, next, done as Callback<void>));
}

export async function remoteChmod(ssh: SshConnection, target: string, mode: string): Promise<void> {
  const sftp = await ssh.sftp();
  await sftpCall<void>(target, (done) => sftp.chmod(target, Number.parseInt(mode, 8), done as Callback<void>));
}

/** Folders the system needs. Deleting one would break the device, so PiPulse refuses. */
export function isProtected(target: string, home: string): boolean {
  const p = posix.normalize(target).replace(/(.)\/+$/, '$1');
  return p === '/' || p === posix.normalize(home) || /^\/[^/]+$/.test(p) || p === '/boot/firmware' || /^\/usr\/(bin|sbin|lib|share|local)$/.test(p) || p.split('/').includes('..');
}

export async function remoteDelete(ssh: SshConnection, targets: string[], home: string): Promise<void> {
  for (const target of targets) {
    if (!target.startsWith('/') || isProtected(target, home)) {
      throw new AppError('invalid', `"${target}" is a system folder. PiPulse will not delete it. Use the terminal if you are certain.`);
    }
  }
  for (let i = 0; i < targets.length; i += 100) {
    const list = targets.slice(i, i + 100).map(quote).join(' ');
    expectOk(await ssh.sh(`rm -rf --one-file-system -- ${list}`, { timeoutMs: 600_000 }), 'Not everything could be deleted');
  }
}

export async function remoteRead(ssh: SshConnection, target: string, sudo: boolean): Promise<TextFile> {
  const file = await resolveRemote(ssh, target);
  const q = quote(file);
  // Base64 keeps the bytes exact, because command output is decoded as text.
  const script = `[ -f ${q} ] || { echo "Not a regular file" >&2; exit 1; }
stat -L -c '%Y %s' -- ${q} || exit 1
[ "$(stat -L -c %s -- ${q})" -gt ${MAX_TEXT_BYTES} ] && exit 7
base64 -- ${q}`;
  const result = await (sudo ? ssh.sudo(script) : ssh.sh(script));
  if (result.exitCode === 7) throw new AppError('invalid', 'This file is larger than 2 MB. Download it and open it in another editor.');
  expectOk(result, `"${target}" could not be opened`);
  const split = result.stdout.indexOf('\n');
  const [mtime = 0, size = 0] = result.stdout.slice(0, split).split(' ').map(Number);
  return { path: file, content: decodeText(Buffer.from(result.stdout.slice(split + 1), 'base64')), modifiedMs: mtime * 1000, size };
}

/**
 * Saves a file without ever leaving a half-written one behind.
 *
 * The new text goes to a temporary file next to the original, its length is checked, and only
 * then does it replace the original. Owner, permissions and extended attributes are kept.
 * When that is not possible, for example because the folder is not writable, the checked text
 * is written into the existing file instead.
 */
export async function remoteWrite(ssh: SshConnection, target: string, content: string, sudo: boolean, expectedMs: number | null): Promise<TextFile> {
  const file = await resolveRemote(ssh, target);
  const data = Buffer.from(content, 'utf8');
  const script = `
t=$(readlink -f -- ${quote(file)}) || { echo "The folder does not exist" >&2; exit 1; }
if [ -e "$t" ]; then
  [ -f "$t" ] || { echo "Not a regular file" >&2; exit 1; }
  [ "$(stat -c %Y -- "$t")" = "${expectedMs === null ? 'none' : Math.floor(expectedMs / 1000)}" ] || exit ${expectedMs === null ? 74 : 75}
fi
d=$(dirname -- "$t")
if [ -w "$d" ] && { [ ! -e "$t" ] || [ -O "$t" ] || [ "$(id -u)" = 0 ]; }; then
  n=$(mktemp "$d/.pipulse.XXXXXX") || exit 1
  inplace=
else
  n=$(mktemp) || exit 1
  inplace=1
fi
trap 'rm -f -- "$n"' EXIT
if [ -z "$inplace" ]; then
  if [ -e "$t" ]; then
    cp --attributes-only --preserve=all -- "$t" "$n" 2>/dev/null
    [ "$(stat -c '%u %g %a' -- "$t")" = "$(stat -c '%u %g %a' -- "$n")" ] || inplace=1
  else
    chmod 644 -- "$n" 2>/dev/null
  fi
fi
cat > "$n" || exit 1
[ "$(wc -c < "$n")" -eq ${data.length} ] || { echo "The connection dropped before the whole file arrived. Nothing was changed." >&2; exit 1; }
if [ -n "$inplace" ]; then cat -- "$n" > "$t" || exit 1; else sync -- "$n" 2>/dev/null; mv -f -- "$n" "$t" || exit 1; fi
stat -c '%Y %s' -- "$t"`;
  const result = await (sudo ? ssh.sudo(script, { stdin: data }) : ssh.sh(script, { stdin: data }));
  if (result.exitCode === 74) throw new AppError('exists', `"${posix.basename(file)}" already exists.`);
  if (result.exitCode === 75) throw new AppError('conflict', 'This file changed on the device since you opened it.');
  expectOk(result, `"${target}" could not be saved`);
  const [mtime = 0, size = 0] = result.stdout.trim().split(' ').map(Number);
  return { path: file, content, modifiedMs: mtime * 1000, size };
}
