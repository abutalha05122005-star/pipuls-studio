import { execFileSync } from 'node:child_process';
import type { Session } from '@shared/types';
import { testApi } from '../helpers';

/**
 * These tests run against a real OpenSSH server.
 * Start it with tests/ssh/server.sh, in a disposable container.
 */
export const DIR = process.env.PIPULSE_SSHD_DIR ?? '/tmp/pipulse-sshd';

export const base = {
  host: '127.0.0.1',
  port: 2222,
  authType: 'password' as const,
  osType: 'raspberry-pi' as const,
  via: 'lan' as const,
  privateKeyPath: '',
  defaultRemotePath: '',
  color: '#ff2a6d'
};
/** sudo asks this user for a password. */
export const sudoer = 'pitest';
/** sudo asks this user for nothing. */
export const free = 'pifree';
/** This user may not use sudo. */
export const refused = 'pinosudo';

export const root = (script: string) => execFileSync('sh', ['-c', script], { encoding: 'utf8' });

export async function connect(id: string, api: ReturnType<typeof testApi>): Promise<Session> {
  let r = await api.call('sessions:connect', { profileId: id });
  if (r.status === 'unknown-host') r = await api.call('sessions:connect', { profileId: id, acceptFingerprint: r.fingerprint });
  if (r.status !== 'connected') throw new Error(r.status);
  return r.session;
}

/** Signs in twice: once with a password, once with a locked key. */
export async function signIn() {
  const t = testApi();
  const a = await t.call('profiles:save', { ...base, name: 'With password', username: sudoer, password: 'correct horse' });
  const b = await t.call('profiles:save', { ...base, name: 'With key', username: free, authType: 'key', privateKeyPath: `${DIR}/client_key`, passphrase: 'key phrase' });
  return { t, s: (await connect(a.id, t)).id, k: (await connect(b.id, t)).id };
}
