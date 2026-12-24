import type { Telemetry } from '@shared/types';
import type { SessionManager } from '../ssh/sessions';
import { parseTelemetry, TELEMETRY_SCRIPT, type Counters } from './telemetry';

const INTERVAL_MS = 2000;

/** Reads a device every two seconds while a screen is watching it. */
export class TelemetryFeed {
  private readonly feeds = new Map<string, { active: boolean; timer: NodeJS.Timeout | null; previous: Counters | null }>();

  constructor(
    private readonly sessions: SessionManager,
    private readonly onData: (sessionId: string, telemetry: Telemetry) => void,
    private readonly onError: (sessionId: string, message: string) => void
  ) {
    sessions.on('closed', (id) => this.unsubscribe(id));
  }

  subscribe(sessionId: string): void {
    this.unsubscribe(sessionId);
    this.sessions.connection(sessionId);
    const feed = { active: true, timer: null as NodeJS.Timeout | null, previous: null as Counters | null };
    this.feeds.set(sessionId, feed);

    const tick = async () => {
      const started = Date.now();
      let first = false;
      try {
        const result = await this.sessions.connection(sessionId).sh(TELEMETRY_SCRIPT, { timeoutMs: 15_000 });
        if (!feed.active) return;
        const { telemetry, counters } = parseTelemetry(result.stdout, feed.previous);
        first = feed.previous === null;
        feed.previous = counters;
        this.onData(sessionId, telemetry);
      } catch (err) {
        if (!feed.active) return;
        this.onError(sessionId, (err as Error).message);
      }
      // The first reading has no rates yet, so take the second one soon after.
      const wait = first ? 500 : Math.max(250, INTERVAL_MS - (Date.now() - started));
      feed.timer = setTimeout(() => void tick(), wait);
    };
    void tick();
  }

  unsubscribe(sessionId: string): void {
    const feed = this.feeds.get(sessionId);
    if (!feed) return;
    feed.active = false;
    if (feed.timer) clearTimeout(feed.timer);
    this.feeds.delete(sessionId);
  }
}
