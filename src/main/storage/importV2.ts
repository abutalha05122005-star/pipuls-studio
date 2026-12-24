import { createDecipheriv, scryptSync } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppError } from '@shared/errors';
import { profileInput } from '@shared/contract';
import type { ImportSummary } from '@shared/types';
import type { KnownHostStore, ProfileStore, SnippetStore } from './stores';

const PREFIX = 'enc:gcm:v1:';

/** Decrypts one secret saved by PiPulse 2, which tied its key to the computer name and Windows user. */
export function decryptV2(value: string, masterKey: string, hostname = os.hostname(), username = os.userInfo().username): string {
  if (!value.startsWith(PREFIX)) return value;
  const [iv = '', tag = '', data = ''] = value.slice(PREFIX.length).split(':');
  const key = scryptSync(masterKey, `pipulse-vault-v1:${hostname}:${username}`, 32);
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'hex'));
  decipher.setAuthTag(Buffer.from(tag, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'hex')), decipher.final()]).toString('utf8');
}

type Loose = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

async function readList(file: string): Promise<Loose[]> {
  try {
    const data: unknown = JSON.parse(await fs.readFile(file, 'utf8'));
    return Array.isArray(data) ? data.filter((d): d is Loose => typeof d === 'object' && d !== null) : [];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new AppError('error', `${path.basename(file)} can’t be read: ${(err as Error).message}`);
  }
}

/** Copies devices, trusted hosts and custom commands from a PiPulse 2 "data" folder. The old files are only read. */
export async function importV2(
  chosen: string,
  stores: { profiles: ProfileStore; hosts: KnownHostStore; snippets: SnippetStore }
): Promise<ImportSummary> {
  let dir = chosen;
  const exists = (p: string) => fs.access(p).then(() => true, () => false);
  if (!(await exists(path.join(dir, 'profiles.json')))) dir = path.join(chosen, 'data');
  if (!(await exists(path.join(dir, 'profiles.json')))) {
    throw new AppError('invalid', 'No PiPulse 2 data was found there. Pick the folder that contains PiPulseStudio.exe, or its "data" folder.');
  }

  const masterKey = (await fs.readFile(path.join(dir, '.vault.key'), 'utf8').catch(() => '')).trim();
  const summary: ImportSummary = { cancelled: false, devices: 0, skipped: 0, knownHosts: 0, snippets: 0, unreadableSecrets: 0 };
  const secret = (value: unknown): string | undefined => {
    if (!str(value)) return undefined;
    try {
      return decryptV2(str(value), masterKey);
    } catch {
      summary.unreadableSecrets++;
      return undefined;
    }
  };

  const present = await stores.profiles.list();
  for (const old of await readList(path.join(dir, 'profiles.json'))) {
    const parsed = profileInput.safeParse({
      name: str(old.name).slice(0, 80),
      host: str(old.host),
      port: Number(old.port) || 22,
      username: str(old.username) || 'pi',
      authType: ['password', 'key', 'tailscale-ssh'].includes(str(old.authType)) ? old.authType : 'password',
      osType: old.osType === 'linux-vm' ? 'linux' : ['raspberry-pi', 'kali-linux'].includes(str(old.osType)) ? old.osType : 'linux',
      via: old.connectionVia === 'tailscale' ? 'tailscale' : 'lan',
      privateKeyPath: str(old.privateKeyPath),
      defaultRemotePath: str(old.defaultRemotePath),
      color: /^#[0-9a-f]{6}$/i.test(str(old.color)) ? old.color : '#ff2a6d',
      password: secret(old.password),
      passphrase: secret(old.passphrase)
    });
    const same = (p: { host: string; port: number; username: string }) =>
      parsed.success && p.host === parsed.data.host && p.port === parsed.data.port && p.username === parsed.data.username;
    if (!parsed.success || present.some(same)) {
      summary.skipped++;
      continue;
    }
    present.push(await stores.profiles.save(parsed.data));
    summary.devices++;
  }

  for (const old of await readList(path.join(dir, 'known_hosts.json'))) {
    const fingerprint = str(old.fingerprint).replace(/=+$/, '');
    if (!str(old.host) || !/^SHA256:[A-Za-z0-9+/]{43}$/.test(fingerprint)) continue;
    const port = Number(old.port) || 22;
    if ((await stores.hosts.check(str(old.host), port, fingerprint)).state !== 'unknown') continue;
    await stores.hosts.trust(str(old.host), port, 'imported', fingerprint);
    summary.knownHosts++;
  }

  const commands = new Set((await stores.snippets.list()).map((s) => s.command));
  for (const old of await readList(path.join(dir, 'snippets.json'))) {
    // PiPulse 2 wrote its built-in commands to the same file with fixed "snip-<word>" ids.
    if (old.category !== 'Custom' && !/^(custom-|snip-[0-9a-f]{8}$)/.test(str(old.id))) continue;
    if (!str(old.command) || commands.has(str(old.command))) continue;
    await stores.snippets.save({
      title: str(old.title) || str(old.command).slice(0, 80),
      command: str(old.command),
      category: 'Custom',
      description: str(old.description),
      sudo: old.sudo === true
    });
    summary.snippets++;
  }
  return summary;
}
