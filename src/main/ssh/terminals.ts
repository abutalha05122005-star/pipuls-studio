import { StringDecoder } from 'node:string_decoder';
import type { ClientChannel } from 'ssh2';
import { AppError } from '@shared/errors';
import type { SessionManager } from './sessions';

interface Terminal {
  sessionId: string;
  channel: ClientChannel;
  decoder: StringDecoder;
  buffer: string;
  timer: NodeJS.Timeout | null;
  /** Characters sent to the screen and not yet drawn. */
  unacked: number;
}

const FLUSH_MS = 8;
const HIGH_WATER = 400_000;
const LOW_WATER = 100_000;

/** Terminal tabs. Output is grouped into small batches and paused while the screen catches up. */
export class TerminalManager {
  private readonly terminals = new Map<string, Terminal>();
  private readonly opening = new Set<string>();

  constructor(
    private readonly sessions: SessionManager,
    private readonly onData: (termId: string, data: string) => void,
    private readonly onExit: (termId: string) => void
  ) {}

  async open(sessionId: string, termId: string, cols: number, rows: number): Promise<void> {
    if (this.terminals.has(termId) || this.opening.has(termId)) throw new AppError('invalid', 'That terminal is already open.');
    const connection = this.sessions.connection(sessionId);
    this.opening.add(termId);
    const channel = await connection.shell(cols, rows).catch((err: unknown) => {
      this.opening.delete(termId);
      throw err;
    });
    // The tab was closed while its shell was still starting.
    if (!this.opening.delete(termId)) {
      channel.resume();
      return void channel.close();
    }
    const t: Terminal = { sessionId, channel, decoder: new StringDecoder('utf8'), buffer: '', timer: null, unacked: 0 };
    this.terminals.set(termId, t);

    const flush = () => {
      t.timer = null;
      if (!t.buffer) return;
      const data = t.buffer;
      t.buffer = '';
      t.unacked += data.length;
      this.onData(termId, data);
      if (t.unacked > HIGH_WATER) channel.pause();
    };
    const receive = (chunk: Buffer) => {
      t.buffer += t.decoder.write(chunk);
      t.timer ??= setTimeout(flush, FLUSH_MS);
    };
    channel.on('data', receive);
    channel.stderr.on('data', receive);
    channel.on('error', () => {});
    channel.on('close', () => {
      if (t.timer) clearTimeout(t.timer);
      flush();
      if (this.terminals.get(termId) === t) this.terminals.delete(termId);
      this.onExit(termId);
    });
  }

  write(termId: string, data: string): void {
    this.terminals.get(termId)?.channel.write(data);
  }

  resize(termId: string, cols: number, rows: number): void {
    this.terminals.get(termId)?.channel.setWindow(rows, cols, 0, 0);
  }

  ack(termId: string, chars: number): void {
    const t = this.terminals.get(termId);
    if (!t) return;
    t.unacked = Math.max(0, t.unacked - chars);
    if (t.unacked < LOW_WATER && t.channel.isPaused()) t.channel.resume();
  }

  close(termId: string): void {
    if (this.opening.delete(termId)) return;
    const t = this.terminals.get(termId);
    if (!t) return;
    // A paused channel never reports that it closed.
    t.channel.resume();
    t.channel.close();
  }
}
