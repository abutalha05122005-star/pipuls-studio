import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import type { ProfileInput } from '@shared/contract';
import { AppError } from '@shared/errors';
import { BUILTIN_SNIPPETS } from '@shared/snippets';
import type { HistoryEntry, KnownHost, Profile, Snippet } from '@shared/types';
import { JsonFile } from './jsonFile';

/** Encrypts secrets with a key held by the operating system. On Windows that is DPAPI, tied to the Windows account. */
export interface Vault {
  available(): boolean;
  encrypt(text: string): string;
  decrypt(sealed: string): string;
}

const storedProfile = z.object({
  id: z.string(),
  name: z.string(),
  host: z.string(),
  port: z.number(),
  username: z.string(),
  authType: z.enum(['password', 'key', 'tailscale-ssh']),
  osType: z.enum(['raspberry-pi', 'kali-linux', 'linux']),
  via: z.enum(['lan', 'tailscale']),
  privateKeyPath: z.string(),
  defaultRemotePath: z.string(),
  color: z.string(),
  lastConnected: z.number().nullable(),
  password: z.string().nullable(),
  passphrase: z.string().nullable()
});
type StoredProfile = z.infer<typeof storedProfile>;

const publicProfile = ({ password, passphrase, ...rest }: StoredProfile): Profile => ({
  ...rest,
  hasPassword: password !== null,
  hasPassphrase: passphrase !== null
});

export class ProfileStore {
  private readonly file;
  constructor(
    dir: string,
    private readonly vault: Vault,
    onProblem?: (m: string) => void
  ) {
    this.file = new JsonFile(path.join(dir, 'devices.json'), z.array(storedProfile), () => [], onProblem);
  }

  async list(): Promise<Profile[]> {
    return (await this.file.read()).map(publicProfile);
  }

  async withSecrets(id: string): Promise<Profile & { password: string; passphrase: string }> {
    const found = (await this.file.read()).find((p) => p.id === id);
    if (!found) throw new AppError('invalid', 'That device is no longer saved.');
    return { ...publicProfile(found), password: this.open(found.password), passphrase: this.open(found.passphrase) };
  }

  save(input: ProfileInput): Promise<Profile> {
    return this.file.update((profiles) => {
      const index = input.id ? profiles.findIndex((p) => p.id === input.id) : -1;
      const existing = profiles[index];
      const { password, passphrase, ...fields } = input;
      const next: StoredProfile = {
        ...fields,
        id: existing?.id ?? input.id ?? randomUUID(),
        name: input.name || input.host,
        lastConnected: existing?.lastConnected ?? null,
        password: password === undefined ? (existing?.password ?? null) : this.seal(password),
        passphrase: passphrase === undefined ? (existing?.passphrase ?? null) : this.seal(passphrase)
      };
      if (existing) profiles[index] = next;
      else profiles.push(next);
      return publicProfile(next);
    });
  }

  remove(id: string): Promise<void> {
    return this.file.update((profiles) => {
      const index = profiles.findIndex((p) => p.id === id);
      if (index >= 0) profiles.splice(index, 1);
    });
  }

  markConnected(id: string): Promise<void> {
    return this.file.update((profiles) => {
      const found = profiles.find((p) => p.id === id);
      if (found) found.lastConnected = Date.now();
    });
  }

  private seal(text: string): string | null {
    if (!text) return null;
    if (!this.vault.available()) {
      throw new AppError('error', 'This computer has no secure storage available, so PiPulse will not save the password.');
    }
    return this.vault.encrypt(text);
  }

  private open(sealed: string | null): string {
    if (!sealed) return '';
    try {
      return this.vault.decrypt(sealed);
    } catch {
      throw new AppError(
        'error',
        'The saved password can’t be unlocked on this Windows account. Edit the device and enter the password again.'
      );
    }
  }
}

const knownHost = z.object({
  id: z.string(),
  host: z.string(),
  port: z.number(),
  keyType: z.string(),
  fingerprint: z.string().startsWith('SHA256:'),
  firstSeen: z.number(),
  lastVerified: z.number()
});

export class KnownHostStore {
  private readonly file;
  constructor(dir: string, onProblem?: (m: string) => void) {
    this.file = new JsonFile(path.join(dir, 'known-hosts.json'), z.array(knownHost), () => [], onProblem);
  }

  list(): Promise<KnownHost[]> {
    return this.file.read();
  }

  async check(host: string, port: number, fingerprint: string): Promise<{ state: 'known' | 'unknown' } | { state: 'changed'; expected: string }> {
    const found = (await this.file.read()).find((h) => h.host === host.toLowerCase() && h.port === port);
    if (!found) return { state: 'unknown' };
    return found.fingerprint === fingerprint ? { state: 'known' } : { state: 'changed', expected: found.fingerprint };
  }

  trust(host: string, port: number, keyType: string, fingerprint: string): Promise<void> {
    return this.file.update((hosts) => {
      const name = host.toLowerCase();
      const now = Date.now();
      const found = hosts.find((h) => h.host === name && h.port === port);
      if (found) {
        if (found.fingerprint !== fingerprint) throw new AppError('error', 'A different key is already saved for this host.');
        found.lastVerified = now;
      } else {
        hosts.push({ id: randomUUID(), host: name, port, keyType, fingerprint, firstSeen: now, lastVerified: now });
      }
    });
  }

  remove(id: string): Promise<void> {
    return this.file.update((hosts) => {
      const index = hosts.findIndex((h) => h.id === id);
      if (index >= 0) hosts.splice(index, 1);
    });
  }
}

const customSnippet = z.object({
  id: z.string(),
  title: z.string(),
  command: z.string(),
  category: z.string(),
  description: z.string(),
  sudo: z.boolean()
});

export class SnippetStore {
  private readonly file;
  constructor(dir: string, onProblem?: (m: string) => void) {
    this.file = new JsonFile(path.join(dir, 'commands.json'), z.array(customSnippet), () => [], onProblem);
  }

  async list(): Promise<Snippet[]> {
    return [...(await this.file.read()).map((s) => ({ ...s, custom: true })), ...BUILTIN_SNIPPETS];
  }

  save(input: Omit<Snippet, 'id' | 'custom'> & { id?: string | undefined }): Promise<Snippet> {
    return this.file.update((list) => {
      const next = { ...input, id: input.id ?? randomUUID() };
      const index = list.findIndex((s) => s.id === next.id);
      if (index >= 0) list[index] = next;
      else list.unshift(next);
      return { ...next, custom: true };
    });
  }

  remove(id: string): Promise<void> {
    return this.file.update((list) => {
      const index = list.findIndex((s) => s.id === id);
      if (index >= 0) list.splice(index, 1);
    });
  }
}

const historyEntry = z.object({
  id: z.string(),
  host: z.string(),
  command: z.string(),
  exitCode: z.number(),
  durationMs: z.number(),
  timestamp: z.number(),
  preview: z.string()
});

export class HistoryStore {
  private readonly file;
  constructor(dir: string, onProblem?: (m: string) => void) {
    this.file = new JsonFile(path.join(dir, 'history.json'), z.array(historyEntry), () => [], onProblem);
  }

  list(): Promise<HistoryEntry[]> {
    return this.file.read();
  }

  add(entry: Omit<HistoryEntry, 'id' | 'timestamp'>): Promise<void> {
    return this.file.update((list) => {
      list.unshift({ ...entry, preview: entry.preview.slice(0, 300), id: randomUUID(), timestamp: Date.now() });
      list.length = Math.min(list.length, 200);
    });
  }

  clear(): Promise<void> {
    return this.file.update((list) => void (list.length = 0));
  }
}
