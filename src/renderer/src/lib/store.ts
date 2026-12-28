import type { ReactNode } from 'react';
import { create } from 'zustand';
import type { AppInfo, Profile, Session, Telemetry, Transfer } from '@shared/types';
import { api, ApiError, messageOf } from './api';

export type View = 'devices' | 'workspace' | 'terminal' | 'files' | 'health' | 'system' | 'security';
export interface Toast {
  id: number;
  kind: 'ok' | 'error' | 'info';
  text: string;
}
export interface Trend {
  cpu: number[];
  temp: number[];
  mem: number[];
  rx: number[];
  tx: number[];
}
export interface Vitals {
  latest: Telemetry | null;
  trend: Trend;
  error: string | null;
}
export interface Dialog {
  id: number;
  render: (close: () => void) => ReactNode;
}

interface State {
  ready: boolean;
  info: AppInfo | null;
  profiles: Profile[];
  sessions: Session[];
  activeId: string | null;
  connecting: string | null;
  view: View;
  vitals: Record<string, Vitals>;
  paused: boolean;
  transfers: Transfer[];
  transfersOpen: boolean;
  paletteOpen: boolean;
  toasts: Toast[];
  dialogs: Dialog[];
}

export const useStore = create<State>(() => ({
  ready: false,
  info: null,
  profiles: [],
  sessions: [],
  activeId: null,
  connecting: null,
  view: 'devices',
  vitals: {},
  paused: false,
  transfers: [],
  transfersOpen: false,
  paletteOpen: false,
  toasts: [],
  dialogs: []
}));

const set = useStore.setState;
const get = useStore.getState;

export const useActive = (): Session | null => useStore((s) => s.sessions.find((x) => x.id === s.activeId) ?? null);
export const go = (view: View): void => set({ view, paletteOpen: false });

let counter = 0;
export function toast(kind: Toast['kind'], text: string): void {
  const id = ++counter;
  set((s) => ({ toasts: [...s.toasts.slice(-3), { id, kind, text }] }));
  setTimeout(() => dismissToast(id), kind === 'error' ? 9000 : 4000);
}
export const dismissToast = (id: number): void => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));

/** Opens a dialog and waits until it answers. */
export function ask<T>(render: (answer: (value: T | null) => void) => ReactNode): Promise<T | null> {
  return new Promise((resolve) => {
    const id = ++counter;
    const answer = (value: T | null) => {
      set((s) => ({ dialogs: s.dialogs.filter((d) => d.id !== id) }));
      resolve(value);
    };
    set((s) => ({ dialogs: [...s.dialogs, { id, render: () => render(answer) }] }));
  });
}

/** Runs something and shows a message if it fails. Returns undefined on failure. */
export async function attempt<T>(work: () => Promise<T>, done?: string): Promise<T | undefined> {
  try {
    const result = await work();
    if (done) toast('ok', done);
    return result;
  } catch (err) {
    toast('error', messageOf(err));
    return undefined;
  }
}

export const isCode = (err: unknown, code: ApiError['code']): boolean => err instanceof ApiError && err.code === code;

export async function refreshProfiles(): Promise<void> {
  set({ profiles: await api('profiles:list') });
}

const TREND_LENGTH = 60;
const emptyVitals = (): Vitals => ({ latest: null, trend: { cpu: [], temp: [], mem: [], rx: [], tx: [] }, error: null });
const push = (list: number[], value: number | null) => (value === null ? list : [...list.slice(1 - TREND_LENGTH), value]);

export async function boot(): Promise<void> {
  const on = window.pipulse.on;
  on('sessions:changed', (sessions) =>
    set((s) => {
      const active = sessions.find((x) => x.id === s.activeId) ? s.activeId : (sessions[0]?.id ?? null);
      const lostLast = active === null && s.view !== 'security';
      // Readings belong to one connection. After a reconnect, old ones and old errors would only mislead.
      const same = (id: string) => sessions.find((x) => x.id === id)?.connectedAt === s.sessions.find((x) => x.id === id)?.connectedAt;
      const vitals = Object.fromEntries(Object.entries(s.vitals).filter(([id]) => sessions.some((x) => x.id === id) && same(id)));
      return { sessions, activeId: active, view: lostLast ? 'devices' : s.view, vitals };
    })
  );
  on('transfers:changed', (transfers) => {
    for (const t of transfers) {
      const before = get().transfers.find((x) => x.id === t.id);
      if (before && before.finishedAt === null && t.finishedAt !== null) {
        if (t.status === 'done') toast('ok', `${t.name} was ${t.direction === 'upload' ? 'uploaded' : 'downloaded'}.`);
        if (t.status === 'failed') toast('error', `${t.name}: ${t.error}`);
      }
    }
    set({ transfers });
  });
  on('telemetry:data', ({ sessionId, telemetry: t }) =>
    set((s) => {
      const { trend } = s.vitals[sessionId] ?? emptyVitals();
      const sum = (key: 'rxKbps' | 'txKbps') => (t.network.some((n) => n[key] !== null) ? t.network.reduce((total, n) => total + (n[key] ?? 0), 0) : null);
      return {
        vitals: {
          ...s.vitals,
          [sessionId]: {
            latest: t,
            error: null,
            trend: {
              cpu: push(trend.cpu, t.cpu.usagePercent),
              temp: push(trend.temp, t.thermal.tempC),
              mem: push(trend.mem, t.memory.usagePercent),
              rx: push(trend.rx, sum('rxKbps')),
              tx: push(trend.tx, sum('txKbps'))
            }
          }
        }
      };
    })
  );
  on('telemetry:error', ({ sessionId, message }) => set((s) => ({ vitals: { ...s.vitals, [sessionId]: { ...(s.vitals[sessionId] ?? emptyVitals()), error: message } } })));
  on('app:notice', (notice) => set((s) => (s.info ? { info: { ...s.info, notices: [...s.info.notices.filter((n) => n.id !== notice.id), notice] } } : {})));

  // Reading the devices first lets problems with saved files show up in the notices.
  const profiles = await attempt(() => api('profiles:list'));
  const [info, sessions, transfers] = await Promise.all([api('app:info'), api('sessions:list'), api('transfers:list')]);
  set({ info, profiles: profiles ?? [], sessions, transfers, activeId: sessions[0]?.id ?? null, ready: true });
}
