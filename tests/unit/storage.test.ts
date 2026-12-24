import { createCipheriv, scryptSync } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { JsonFile } from '../../src/main/storage/jsonFile';
import { decryptV2, importV2 } from '../../src/main/storage/importV2';
import { HistoryStore, KnownHostStore, ProfileStore, SnippetStore } from '../../src/main/storage/stores';
import { fakeVault, tempDir } from '../helpers';

const device = {
  name: 'Garage',
  host: '192.168.1.20',
  port: 22,
  username: 'pi',
  authType: 'password' as const,
  osType: 'raspberry-pi' as const,
  via: 'lan' as const,
  privateKeyPath: '',
  defaultRemotePath: '',
  color: '#ff2a6d'
};

let dir: string;
beforeEach(() => {
  dir = tempDir();
});

describe('saved files', () => {
  const open = (problems: string[] = []) => new JsonFile(path.join(dir, 'a.json'), z.array(z.number()), () => [], (m) => problems.push(m));

  it('keeps every change when many arrive at once', async () => {
    const file = open();
    await Promise.all(Array.from({ length: 50 }, (_, i) => file.update((list) => void list.push(i))));
    expect((await open().read()).length).toBe(50);
    expect(readdirSync(dir).sort()).toEqual(['a.json', 'a.json.bak']);
  });

  it('restores the backup and keeps the damaged file', async () => {
    await open().update((l) => void l.push(1, 2));
    writeFileSync(path.join(dir, 'a.json'), '[1, 2');
    const problems: string[] = [];
    expect(await open(problems).read()).toEqual([1, 2]);
    expect(problems[0]).toMatch(/restored its backup/);
    const kept = readdirSync(dir).find((f) => f.includes('.damaged-')) as string;
    expect(readFileSync(path.join(dir, kept), 'utf8')).toBe('[1, 2');
  });

  it('never overwrites damaged data, even when no backup is readable', async () => {
    writeFileSync(path.join(dir, 'a.json'), 'garbage');
    writeFileSync(path.join(dir, 'a.json.bak'), 'garbage too');
    const file = open();
    await file.update((l) => void l.push(9));
    expect(readdirSync(dir).some((f) => f.includes('.damaged-') && readFileSync(path.join(dir, f), 'utf8') === 'garbage')).toBe(true);
  });

  it('reports an unreadable file instead of treating it as empty', async () => {
    mkdirSync(path.join(dir, 'a.json'));
    await expect(open().update((l) => void l.push(1))).rejects.toThrow();
  });

  it('does not save a change that breaks the format', async () => {
    const file = open();
    await file.update((l) => void l.push(1));
    await expect(file.update((l) => void (l as unknown[]).push('x'))).rejects.toThrow();
    expect(await file.read()).toEqual([1]);
    expect(await open().read()).toEqual([1]);
  });
});

describe('devices', () => {
  it('never writes a password in plain text or returns it in the list', async () => {
    const store = new ProfileStore(dir, fakeVault);
    const saved = await store.save({ ...device, password: 'hunter22' });
    expect(JSON.stringify(await store.list())).not.toContain('hunter22');
    for (const f of readdirSync(dir)) expect(readFileSync(path.join(dir, f), 'utf8')).not.toContain('hunter22');
    expect((await store.withSecrets(saved.id)).password).toBe('hunter22');
  });

  it('keeps, replaces and removes a password as asked', async () => {
    const store = new ProfileStore(dir, fakeVault);
    const { id } = await store.save({ ...device, password: 'one' });
    await store.save({ ...device, id, name: 'Renamed' });
    expect((await store.withSecrets(id)).password).toBe('one');
    await store.save({ ...device, id, password: 'two' });
    expect((await store.withSecrets(id)).password).toBe('two');
    expect((await store.save({ ...device, id, password: '' })).hasPassword).toBe(false);
    expect(await store.list()).toHaveLength(1);
  });

  it('refuses to save a password when the computer cannot encrypt it', async () => {
    const store = new ProfileStore(dir, { ...fakeVault, available: () => false });
    await expect(store.save({ ...device, password: 'x' })).rejects.toThrow(/secure storage/);
    expect(await store.list()).toEqual([]);
  });

  it('explains a password that cannot be unlocked', async () => {
    const { id } = await new ProfileStore(dir, fakeVault).save({ ...device, password: 'x' });
    const other = new ProfileStore(dir, { ...fakeVault, decrypt: () => { throw new Error('nope'); } });
    await expect(other.withSecrets(id)).rejects.toThrow(/enter the password again/);
    expect((await other.list())[0]?.hasPassword).toBe(true);
  });
});

describe('trusted hosts', () => {
  it('notices a changed key and refuses to replace it silently', async () => {
    const store = new KnownHostStore(dir);
    expect((await store.check('Pi.local', 22, 'SHA256:a')).state).toBe('unknown');
    await store.trust('Pi.local', 22, 'ssh-ed25519', 'SHA256:a');
    expect((await store.check('pi.LOCAL', 22, 'SHA256:a')).state).toBe('known');
    expect(await store.check('pi.local', 22, 'SHA256:b')).toEqual({ state: 'changed', expected: 'SHA256:a' });
    expect((await store.check('pi.local', 2222, 'SHA256:b')).state).toBe('unknown');
    await expect(store.trust('pi.local', 22, 'ssh-ed25519', 'SHA256:b')).rejects.toThrow();
  });
});

it('keeps the newest 200 commands', async () => {
  const store = new HistoryStore(dir);
  for (let i = 0; i < 205; i++) await store.add({ host: 'h', command: `c${i}`, exitCode: 0, durationMs: 1, preview: '' });
  const list = await store.list();
  expect(list).toHaveLength(200);
  expect(list[0]?.command).toBe('c204');
});

describe('import from PiPulse 2', () => {
  const master = 'a'.repeat(64);
  const seal = (text: string, host: string, user: string) => {
    const iv = Buffer.alloc(12, 7);
    const cipher = createCipheriv('aes-256-gcm', scryptSync(master, `pipulse-vault-v1:${host}:${user}`, 32), iv);
    const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return `enc:gcm:v1:${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${data.toString('hex')}`;
  };

  it('reads the old encryption', () => {
    expect(decryptV2(seal('sécret', 'PC', 'me'), master, 'PC', 'me')).toBe('sécret');
    expect(() => decryptV2(seal('x', 'PC', 'me'), master, 'OTHER', 'me')).toThrow();
  });

  it('copies devices, hosts and commands without touching the old files', async () => {
    const os = await import('node:os');
    const old = path.join(dir, 'old');
    const data = path.join(old, 'data');
    mkdirSync(data, { recursive: true });
    writeFileSync(path.join(data, '.vault.key'), master);
    writeFileSync(
      path.join(data, 'profiles.json'),
      JSON.stringify([
        { id: '1', name: 'Pi 5', host: '10.0.0.5', port: 22, username: 'pi', authType: 'password', osType: 'raspberry-pi', connectionVia: 'lan', password: seal('pw', os.hostname(), os.userInfo().username) },
        { id: '2', name: 'VM', host: '10.0.0.6', port: '2222', username: 'kali', authType: 'password', osType: 'linux-vm', password: seal('pw', 'renamed-pc', 'me') },
        { id: '3', name: 'Broken', host: '', username: 'x' }
      ])
    );
    const fp = `SHA256:${'A'.repeat(43)}`;
    writeFileSync(path.join(data, 'known_hosts.json'), JSON.stringify([{ host: '10.0.0.5', port: 22, fingerprint: `${fp}=` }, { host: 'x', fingerprint: '' }]));
    writeFileSync(path.join(data, 'snippets.json'), JSON.stringify([{ id: 'snip-temp', title: 'Built in', command: 'a', category: 'System' }, { id: 'c1', title: 'Mine', command: 'echo me', category: 'Custom' }]));
    const before = readdirSync(data).map((f) => readFileSync(path.join(data, f), 'utf8'));

    const target = path.join(dir, 'new');
    const stores = { profiles: new ProfileStore(target, fakeVault), hosts: new KnownHostStore(target), snippets: new SnippetStore(target) };
    expect(await importV2(old, stores)).toEqual({ cancelled: false, devices: 2, skipped: 1, knownHosts: 1, snippets: 1, unreadableSecrets: 1 });
    const [pi, vm] = await stores.profiles.list();
    expect((await stores.profiles.withSecrets(pi?.id as string)).password).toBe('pw');
    expect(vm).toMatchObject({ port: 2222, osType: 'linux', hasPassword: false });
    expect((await stores.hosts.check('10.0.0.5', 22, fp)).state).toBe('known');
    expect(readdirSync(data).map((f) => readFileSync(path.join(data, f), 'utf8'))).toEqual(before);

    const again = await importV2(old, stores);
    expect(again).toMatchObject({ devices: 0, skipped: 3, knownHosts: 0, snippets: 0 });
  });

  it('says so when the folder holds no old data', async () => {
    const stores = { profiles: new ProfileStore(dir, fakeVault), hosts: new KnownHostStore(dir), snippets: new SnippetStore(dir) };
    await expect(importV2(dir, stores)).rejects.toThrow(/No PiPulse 2 data/);
  });
});

it.skipIf(process.platform === 'win32')('writes files that only their owner can read', async () => {
  await new HistoryStore(dir).clear();
  expect(statSync(path.join(dir, 'history.json')).mode & 0o777).toBe(0o600);
});
