import { promises as fs } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import type { z } from 'zod';

const RETRYABLE = new Set(['EBUSY', 'EPERM', 'EACCES']);

/** Antivirus and sync tools on Windows hold files open for a moment, so retry before giving up. */
async function withRetry<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work();
    } catch (err) {
      if (attempt >= 5 || !RETRYABLE.has((err as NodeJS.ErrnoException).code ?? '')) throw err;
      await new Promise((r) => setTimeout(r, 30 * 2 ** attempt));
    }
  }
}

/** Replaces a file in one step, so a crash leaves either the old file or the new one. */
export async function writeAtomic(file: string, data: string | Buffer): Promise<void> {
  const temp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    const handle = await fs.open(temp, 'wx', 0o600);
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await withRetry(() => fs.rename(temp, file));
  } catch (err) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw err;
  }
}

/**
 * One JSON file with a mirror copy.
 *
 * - A damaged file is set aside, never overwritten, and the mirror takes its place.
 * - If the file can't be read at all, the error is thrown. Treating that as "empty"
 *   would let the next save wipe everything.
 * - Changes run one at a time, so two saves can't undo each other.
 */
export class JsonFile<S extends z.ZodType> {
  private cache: z.infer<S> | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly file: string,
    private readonly schema: S,
    private readonly empty: () => z.infer<S>,
    private readonly onProblem: (message: string) => void = () => {}
  ) {}

  read(): Promise<z.infer<S>> {
    return this.enqueue(async () => structuredClone(await this.load()));
  }

  update<R>(change: (current: z.infer<S>) => R | Promise<R>): Promise<R> {
    return this.enqueue(async () => {
      const next = structuredClone(await this.load());
      const result = await change(next);
      const text = JSON.stringify(this.schema.parse(next), null, 2);
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      await writeAtomic(this.file, text);
      this.cache = next;
      // The main file is already safe. A failed mirror only means less protection until the next save.
      await writeAtomic(`${this.file}.bak`, text).catch(() => {});
      return result;
    });
  }

  private enqueue<R>(work: () => Promise<R>): Promise<R> {
    const run = this.queue.then(work, work);
    this.queue = run.catch(() => {});
    return run;
  }

  private async load(): Promise<z.infer<S>> {
    if (this.cache !== undefined) return this.cache;
    const main = await this.tryLoad(this.file);
    if (main.state === 'ok') return (this.cache = main.data);

    const mirror = await this.tryLoad(`${this.file}.bak`);
    const name = path.basename(this.file);

    if (main.state === 'damaged') {
      const aside = `${this.file}.damaged-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      await withRetry(() => fs.rename(this.file, aside));
      this.onProblem(
        mirror.state === 'ok'
          ? `${name} was damaged, so PiPulse restored its backup. The damaged file is kept as ${path.basename(aside)}.`
          : `${name} was damaged and no backup was readable, so PiPulse started a new one. The damaged file is kept as ${path.basename(aside)}.`
      );
    } else if (mirror.state === 'ok') {
      this.onProblem(`${name} was missing, so PiPulse restored its backup.`);
    }

    if (mirror.state === 'ok') {
      await writeAtomic(this.file, JSON.stringify(mirror.data, null, 2));
      return (this.cache = mirror.data);
    }
    return (this.cache = this.empty());
  }

  private async tryLoad(file: string): Promise<{ state: 'ok'; data: z.infer<S> } | { state: 'missing' | 'damaged' }> {
    let text: string;
    try {
      text = await withRetry(() => fs.readFile(file, 'utf8'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { state: 'missing' };
      throw err;
    }
    try {
      return { state: 'ok', data: this.schema.parse(JSON.parse(text)) as z.infer<S> };
    } catch {
      return { state: 'damaged' };
    }
  }
}
