import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path, { posix } from 'node:path';
import type { SFTPWrapper } from 'ssh2';
import { AppError } from '@shared/errors';
import type { Transfer } from '@shared/types';
import type { SessionManager } from '../ssh/sessions';
import { describeSftpError, isDir, isLink, resolveRemote, sftpCall, sftpList, sftpReal, sftpStat } from './remote';

interface Job {
  source: string;
  target: string;
  size: number;
}
interface Plan {
  dirs: string[];
  files: Job[];
  skipped: string[];
}
interface Task {
  info: Transfer;
  cancelled: boolean;
  sftp: SFTPWrapper | null;
}

const PARALLEL = 2;
const PART = '.pipulse-part';

/**
 * Linux file names can hold characters Windows does not allow. A backslash would even
 * let a remote name escape the chosen folder, so every name is cleaned before use.
 */
export function safeLocalName(name: string, windows = process.platform === 'win32'): string {
  if (name === '.' || name === '..') return '_';
  if (!windows) return name.replaceAll('/', '_');
  const clean = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, (m) => '_'.repeat(m.length));
  return /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)/i.test(clean) ? `_${clean}` : clean;
}

/** Names that differ only in case are one file on Windows. Later ones get a number. */
export function uniqueName(name: string, taken: Set<string>, fold = (n: string) => n.toLowerCase()): string {
  const { name: stem, ext } = path.parse(name);
  let candidate = name;
  for (let i = 2; taken.has(fold(candidate)); i++) candidate = `${stem} (${i})${ext}`;
  taken.add(fold(candidate));
  return candidate;
}

export class TransferManager {
  private readonly tasks = new Map<string, Task>();
  private notifyTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly sessions: SessionManager,
    private readonly onChange: (list: Transfer[]) => void
  ) {
    sessions.on('closed', (id) => {
      for (const t of this.tasks.values()) if (t.info.sessionId === id) this.finish(t, 'failed', 'The connection was lost.');
    });
  }

  list(): Transfer[] {
    return [...this.tasks.values()].map((t) => ({ ...t.info })).reverse();
  }

  get busy(): boolean {
    return [...this.tasks.values()].some((t) => t.info.status === 'running' || t.info.status === 'queued');
  }

  /** Returns the names that already exist when asked to check first. Nothing starts in that case. */
  async start(o: {
    sessionId: string;
    direction: 'upload' | 'download';
    paths: string[];
    destination: string;
    onConflict: 'ask' | 'overwrite' | 'skip';
  }): Promise<{ conflicts: string[] }> {
    const ssh = this.sessions.connection(o.sessionId);
    const upload = o.direction === 'upload';
    const destination = upload ? await resolveRemote(ssh, o.destination) : path.resolve(o.destination);
    let present: string[];
    if (upload) {
      present = (await sftpList(await ssh.sftp(), destination)).map((e) => e.filename);
    } else {
      present = await fs.readdir(destination).catch(() => {
        throw new AppError('error', `The folder ${destination} can’t be opened.`);
      });
    }
    const fold = (n: string) => (upload ? n : n.toLowerCase());
    const existing = new Set(present.map(fold));
    // Two of the chosen items can end up with the same name here, and must not overwrite each other.
    const taken = new Set<string>();
    const items = o.paths.map((source) => {
      const name = uniqueName(upload ? path.basename(source) : safeLocalName(posix.basename(source)), taken, fold);
      return { source, name, target: upload ? posix.join(destination, name) : path.join(destination, name), clash: existing.has(fold(name)) };
    });
    for (const { info } of this.tasks.values()) {
      if (info.finishedAt !== null || info.direction !== o.direction || (upload && info.sessionId !== o.sessionId)) continue;
      const same = items.find((i) => fold(i.target) === fold(info.target));
      if (same) throw new AppError('invalid', `${same.name} is already being copied to this folder.`);
    }
    const conflicts = items.filter((i) => i.clash).map((i) => i.name);
    if (o.onConflict === 'ask' && conflicts.length) return { conflicts };

    for (const item of items) {
      if (item.clash && o.onConflict === 'skip') continue;
      const info: Transfer = {
        id: randomUUID(),
        sessionId: o.sessionId,
        direction: o.direction,
        name: item.name,
        source: item.source,
        target: item.target,
        status: 'queued',
        bytes: 0,
        totalBytes: 0,
        speedBps: 0,
        startedAt: Date.now(),
        finishedAt: null,
        error: null
      };
      this.tasks.set(info.id, { info, cancelled: false, sftp: null });
    }
    this.pump();
    return { conflicts: [] };
  }

  /** Downloads one item and waits for it. Used to prepare a drag into Explorer. */
  async downloadNow(sessionId: string, source: string, folder: string): Promise<string> {
    const ssh = this.sessions.connection(sessionId);
    const target = path.join(folder, safeLocalName(posix.basename(source)));
    const sftp = await ssh.openSftp();
    try {
      await this.run(sftp, 'download', source, target, () => {}, () => {}, () => false);
      return target;
    } finally {
      sftp.end();
    }
  }

  cancel(id: string): void {
    const task = this.tasks.get(id);
    if (task) this.finish(task, 'cancelled', null);
  }

  clearFinished(): void {
    for (const [id, t] of this.tasks) if (t.info.finishedAt !== null) this.tasks.delete(id);
    this.notify(true);
  }

  private finish(task: Task, status: 'done' | 'failed' | 'cancelled', error: string | null): void {
    if (task.info.finishedAt !== null) return;
    Object.assign(task.info, { status, error, finishedAt: Date.now(), speedBps: 0 });
    task.cancelled = status !== 'done';
    // Closing the private channel stops the copy at once.
    task.sftp?.end();
    this.notify(true);
    this.pump();
  }

  private notify(now = false): void {
    if (now) {
      if (this.notifyTimer) clearTimeout(this.notifyTimer);
      this.notifyTimer = null;
      this.onChange(this.list());
    } else {
      this.notifyTimer ??= setTimeout(() => this.notify(true), 200);
    }
  }

  private pump(): void {
    const all = [...this.tasks.values()];
    let running = all.filter((t) => t.info.status === 'running').length;
    for (const task of all) {
      if (running >= PARALLEL) break;
      if (task.info.status !== 'queued') continue;
      task.info.status = 'running';
      running++;
      void this.execute(task);
    }
    this.notify();
  }

  private async execute(task: Task): Promise<void> {
    const { info } = task;
    try {
      const sftp = await this.sessions.connection(info.sessionId).openSftp();
      if (task.cancelled) return void sftp.end();
      task.sftp = sftp;
      info.startedAt = Date.now();
      let windowStart = Date.now();
      let windowBytes = 0;
      const skipped = await this.run(
        sftp,
        info.direction,
        info.source,
        info.target,
        (total) => (info.totalBytes = total),
        (count) => {
          info.bytes += count;
          windowBytes += count;
          const elapsed = Date.now() - windowStart;
          if (elapsed >= 500) {
            info.speedBps = Math.round((windowBytes / elapsed) * 1000);
            windowStart = Date.now();
            windowBytes = 0;
          }
          this.notify();
        },
        () => task.cancelled,
        // After a cancel the private channel is already closed, so remove leftovers over the shared one.
        async (leftover) => {
          try {
            const shared = await this.sessions.connection(info.sessionId).sftp();
            await sftpCall<void>(leftover, (done) => shared.unlink(leftover, done as never));
          } catch {
            // The next upload of this file replaces the leftover.
          }
        }
      );
      if (skipped.length) {
        this.finish(task, 'failed', `Everything else was copied, but ${skipped.length} item${skipped.length === 1 ? ' was' : 's were'} left out: ${skipped.slice(0, 3).join('; ')}`);
      } else {
        this.finish(task, 'done', null);
      }
    } catch (err) {
      this.finish(task, 'failed', (err as Error).message);
    } finally {
      task.sftp?.end();
      task.sftp = null;
    }
  }

  /** Copies one file or folder and returns what had to be left out. */
  private async run(
    sftp: SFTPWrapper,
    direction: 'upload' | 'download',
    source: string,
    target: string,
    onTotal: (bytes: number) => void,
    onBytes: (count: number) => void,
    stopped: () => boolean,
    cleanUp: (path: string) => Promise<void> = async () => {}
  ): Promise<string[]> {
    const upload = direction === 'upload';
    const plan: Plan = { dirs: [], files: [], skipped: [] };
    await (upload ? this.planUpload(source, target, plan, true) : this.planDownload(sftp, source, target, plan, true));
    onTotal(plan.files.reduce((sum, f) => sum + f.size, 0));

    for (const dir of plan.dirs) {
      if (stopped()) return [];
      if (upload) {
        const there = await sftpStat(sftp, dir).catch(() => null);
        if (there && !isDir(there.mode)) throw new AppError('exists', `"${dir}" already exists and is not a folder.`);
        if (!there) await sftpCall<void>(dir, (done) => sftp.mkdir(dir, done as never));
      } else {
        await fs.mkdir(dir, { recursive: true });
      }
    }
    const single = plan.dirs.length === 0;
    for (const file of plan.files) {
      if (stopped()) return [];
      try {
        await (upload ? this.uploadFile(sftp, file, onBytes, cleanUp) : this.downloadFile(sftp, file, onBytes));
      } catch (err) {
        if (single || stopped()) throw err;
        plan.skipped.push(`${path.basename(file.source)} (${(err as Error).message})`);
      }
    }
    return plan.skipped;
  }

  private async planUpload(source: string, target: string, plan: Plan, top: boolean): Promise<void> {
    const link = await fs.lstat(source);
    const stat = link.isSymbolicLink() ? await fs.stat(source).catch(() => null) : link;
    if (!stat) return void plan.skipped.push(`${path.basename(source)} (broken link)`);
    if (stat.isDirectory()) {
      // Following links to folders could loop forever.
      if (link.isSymbolicLink() && !top) return void plan.skipped.push(`${path.basename(source)} (link to a folder)`);
      plan.dirs.push(target);
      for (const name of await fs.readdir(source)) {
        await this.planUpload(path.join(source, name), posix.join(target, name), plan, false).catch((err: Error) => void plan.skipped.push(`${name} (${err.message})`));
      }
    } else if (stat.isFile()) {
      plan.files.push({ source, target, size: stat.size });
    } else {
      plan.skipped.push(`${path.basename(source)} (not a regular file)`);
    }
  }

  private async planDownload(sftp: SFTPWrapper, source: string, target: string, plan: Plan, top: boolean): Promise<void> {
    const stat = await sftpStat(sftp, source);
    if (stat.isDirectory()) {
      plan.dirs.push(target);
      const taken = new Set<string>();
      for (const entry of await sftpList(sftp, source)) {
        const from = posix.join(source, entry.filename);
        if (isLink(entry.attrs.mode)) {
          const real = await sftpStat(sftp, from).catch(() => null);
          if (!real || real.isDirectory()) {
            plan.skipped.push(`${entry.filename} (${real ? 'link to a folder' : 'broken link'})`);
            continue;
          }
        }
        const name = uniqueName(safeLocalName(entry.filename), taken);
        await this.planDownload(sftp, from, path.join(target, name), plan, false).catch((err: Error) => void plan.skipped.push(`${entry.filename} (${err.message})`));
      }
    } else if (stat.isFile()) {
      plan.files.push({ source, target, size: stat.size });
    } else if (top) {
      throw new AppError('invalid', 'Only files and folders can be copied.');
    } else {
      plan.skipped.push(`${posix.basename(source)} (not a regular file)`);
    }
  }

  private async uploadFile(sftp: SFTPWrapper, file: Job, onBytes: (n: number) => void, cleanUp: (path: string) => Promise<void>): Promise<void> {
    // Replace what a link points to, not the link itself.
    const existing = await sftpStat(sftp, file.target).catch(() => null);
    const target = existing ? await sftpReal(sftp, file.target) : file.target;
    const part = `${target}${PART}`;
    try {
      await sftpCall<void>(target, (done) => sftp.fastPut(file.source, part, { step: (_t, chunk) => onBytes(chunk) }, done as never));
      const written = await sftpStat(sftp, part);
      const now = await fs.stat(file.source);
      if (written.size !== now.size) throw new AppError('error', 'The file changed while it was being copied. Try again.');
      if (existing) await sftpCall<void>(target, (done) => sftp.chmod(part, existing.mode & 0o7777, done as never)).catch(() => {});
      await this.replaceRemote(sftp, part, target, existing !== null);
    } catch (err) {
      await cleanUp(part);
      throw err;
    }
  }

  private async replaceRemote(sftp: SFTPWrapper, from: string, to: string, exists: boolean): Promise<void> {
    const rename = (a: string, b: string) => sftpCall<void>(b, (done) => sftp.rename(a, b, done as never));
    if (!exists) return rename(from, to);
    try {
      // Throws at once, before anything is sent, when the server lacks this OpenSSH extension.
      await new Promise<void>((resolve, reject) => sftp.ext_openssh_rename(from, to, (err) => (err ? reject(describeSftpError(err, to)) : resolve())));
    } catch (err) {
      if (!/does not support/i.test((err as Error).message)) throw err;
      // Plain SFTP can't rename over a file, so move the old one aside and only then delete it.
      const aside = `${to}.pipulse-old`;
      await rename(to, aside);
      await rename(from, to).catch(async (failure: unknown) => {
        await rename(aside, to);
        throw failure;
      });
      await sftpCall<void>(aside, (done) => sftp.unlink(aside, done as never)).catch(() => {});
    }
  }

  private async downloadFile(sftp: SFTPWrapper, file: Job, onBytes: (n: number) => void): Promise<void> {
    const part = `${file.target}${PART}`;
    try {
      await sftpCall<void>(file.source, (done) => sftp.fastGet(file.source, part, { step: (_t, chunk) => onBytes(chunk) }, done as never));
      const [written, now] = await Promise.all([fs.stat(part), sftpStat(sftp, file.source)]);
      if (written.size !== now.size) throw new AppError('error', 'The file changed while it was being copied. Try again.');
      await fs.rename(part, file.target);
    } catch (err) {
      await fs.rm(part, { force: true }).catch(() => {});
      throw err;
    }
  }
}
