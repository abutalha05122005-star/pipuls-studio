import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Channel, EventName, Events, Input, Output } from '@shared/contract';
import { createApi, type Host } from '../src/main/api';
import type { Vault } from '../src/main/storage/stores';

export const tempDir = () => mkdtempSync(path.join(os.tmpdir(), 'pipulse-test-'));

/** Reversible stand-in for the operating system's encryption. */
export const fakeVault: Vault = {
  available: () => true,
  encrypt: (t) => `sealed:${Buffer.from(t).toString('base64')}`,
  decrypt: (s) => {
    if (!s.startsWith('sealed:')) throw new Error('wrong key');
    return Buffer.from(s.slice(7), 'base64').toString();
  }
};

export function testApi(overrides: Partial<Host> = {}) {
  const listeners = new Set<(event: EventName, payload: unknown) => void>();
  const copied: string[] = [];
  const api = createApi({
    version: 'test',
    dataDir: tempDir(),
    tempDir: tempDir(),
    vault: fakeVault,
    setUnsaved: () => {},
    openExternal: async () => {},
    pickFiles: async () => [],
    pickKey: async () => null,
    pickFolder: async () => null,
    saveText: async () => true,
    folders: () => [],
    trash: async () => {},
    reveal: async () => {},
    copy: (t) => void copied.push(t),
    paste: () => copied.at(-1) ?? '',
    copySecret: (t) => void copied.push(t),
    emit: (event, payload) => listeners.forEach((l) => l(event, payload)),
    ...overrides
  });
  async function call<C extends Channel>(channel: C, input?: Input<C>): Promise<Output<C>> {
    const reply = await api.call(channel, input);
    if (!reply.ok) throw Object.assign(new Error(reply.message), { code: reply.code });
    return reply.data as Output<C>;
  }
  function on<E extends EventName>(event: E, listener: (payload: Events[E]) => void): () => void {
    const wrapped = (e: EventName, p: unknown) => void (e === event && listener(p as Events[E]));
    listeners.add(wrapped);
    return () => listeners.delete(wrapped);
  }
  return { api, call, on, copied };
}

export async function until<T>(check: () => T | Promise<T>, timeout = 10_000): Promise<NonNullable<T>> {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${check.toString()}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}
