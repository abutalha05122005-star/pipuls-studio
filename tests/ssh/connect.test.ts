import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tempDir, testApi, until } from '../helpers';
import { DIR, base, connect, free, refused, root, signIn, sudoer } from './setup';

let t: ReturnType<typeof testApi>;
let s: string; // signed in with a password that sudo also needs
let k: string; // signed in with a key, sudo needs no password
beforeAll(async () => ({ t, s, k } = await signIn()));
afterAll(() => t.api.dispose());

describe('connecting', () => {
  it('asks before trusting a new device, and sends no password until then', async () => {
    const fresh = testApi();
    // The server log is shared with other tests, so look for a name that only this test uses.
    const probe = await fresh.call('profiles:save', { ...base, name: '', username: 'never-signs-in', password: 'secret' });
    const first = await fresh.call('sessions:connect', { profileId: probe.id });
    expect(first).toMatchObject({ status: 'unknown-host', keyType: 'ssh-ed25519' });
    expect(readFileSync(`${DIR}/sshd.log`, 'utf8')).not.toContain('never-signs-in');
    const { id } = await fresh.call('profiles:save', { ...base, name: '', username: sudoer, password: 'correct horse' });
    const real = execFileSync('ssh-keygen', ['-lf', `${DIR}/host_key.pub`], { encoding: 'utf8' }).split(' ')[1];
    expect(first.status === 'unknown-host' && first.fingerprint).toBe(real);
    expect(await fresh.call('hosts:list')).toEqual([]);

    expect((await fresh.call('sessions:connect', { profileId: id, acceptFingerprint: 'SHA256:other' })).status).toBe('unknown-host');
    await connect(id, fresh);
    expect((await fresh.call('hosts:list'))[0]?.fingerprint).toBe(real);
    fresh.api.dispose();
  });

  it('stops when a known device shows a different key', async () => {
    const dataDir = tempDir();
    const now = Date.now();
    writeFileSync(path.join(dataDir, 'known-hosts.json'), JSON.stringify([{ id: '1', host: '127.0.0.1', port: 2222, keyType: 'ssh-ed25519', fingerprint: 'SHA256:old', firstSeen: now, lastVerified: now }]));
    const fresh = testApi({ dataDir });
    const { id } = await fresh.call('profiles:save', { ...base, name: 'x', username: sudoer, password: 'correct horse' });
    const r = await fresh.call('sessions:connect', { profileId: id });
    expect(r).toMatchObject({ status: 'changed-host', expected: 'SHA256:old' });
    const accepted = await fresh.call('sessions:connect', { profileId: id, acceptFingerprint: (r as { fingerprint: string }).fingerprint });
    expect(accepted.status).toBe('changed-host');
    expect(await fresh.call('sessions:list')).toEqual([]);
  });

  it('explains common failures in plain words', async () => {
    const attempt = async (change: object) => {
      const { id } = await t.call('profiles:save', { ...base, name: 'bad', username: sudoer, password: 'wrong', ...change });
      return t.call('sessions:connect', { profileId: id }).then(() => 'connected', (e: Error) => e.message);
    };
    expect(await attempt({})).toMatch(/refused the password for "pitest"/);
    expect(await attempt({ port: 2299 })).toMatch(/nothing accepts SSH connections/);
    expect(await attempt({ host: 'no-such-host.invalid' })).toMatch(/could not be found/);
    expect(await attempt({ authType: 'key', privateKeyPath: `${DIR}/client_key`, passphrase: 'nope', username: free })).toMatch(/passphrase/);
    expect(await attempt({ authType: 'key', privateKeyPath: `${DIR}/client_key`, passphrase: 'key phrase' })).toMatch(/refused this key/);
    expect(await attempt({ authType: 'key', privateKeyPath: '/nope' })).toMatch(/can’t be opened/);
  });

  it('reports what the handshake really negotiated', async () => {
    const [session] = await t.call('sessions:list');
    expect(session?.home).toBe('/home/pitest');
    expect(session?.system.hostname).toBe(root('uname -n').trim());
    expect(session?.transport).toMatchObject({ hostKeyType: 'ssh-ed25519' });
    expect(session?.transport.cipher).toMatch(/aes|chacha/);
    expect(session?.transport.kex).toMatch(/curve25519|mlkem|ecdh/);
  });

  it('notices a dropped connection and can reconnect with the same id', async () => {
    const { id } = await t.call('profiles:save', { ...base, name: 'Dropped', username: sudoer, password: 'correct horse' });
    await connect(id, t);
    const pid = (await t.call('exec:run', { sessionId: id, command: 'echo $PPID', sudo: false })).stdout.trim();
    root(`kill -9 ${pid}`);
    const lost = await until(async () => (await t.call('sessions:list')).find((x) => x.id === id && !x.connected));
    expect(lost.disconnectReason).toBeTruthy();
    await expect(t.call('exec:run', { sessionId: id, command: 'true', sudo: false })).rejects.toMatchObject({ code: 'not-connected' });
    expect((await connect(id, t)).connected).toBe(true);
    await t.call('sessions:disconnect', { sessionId: id });
    expect((await t.call('sessions:list')).some((x) => x.id === id)).toBe(false);
  });
});

describe('deleting a device', () => {
  it('also stops a connection that is still being made', async () => {
    const { id } = await t.call('profiles:save', { ...base, name: 'Short-lived', username: sudoer, password: 'correct horse' });
    const connecting = connect(id, t).then(() => 'connected', (e: Error) => e.message);
    await t.call('profiles:delete', { id });
    expect(await connecting).not.toBe('connected');
    expect((await t.call('sessions:list')).some((x) => x.id === id)).toBe(false);
  });
});

describe('commands', () => {
  it('returns output, errors and the exit code', async () => {
    const r = await t.call('exec:run', { sessionId: s, command: 'echo "ünï $((1+1))"; echo oops >&2; exit 3', sudo: false });
    expect(r).toMatchObject({ stdout: 'ünï 2\n', stderr: 'oops\n', exitCode: 3, truncated: false });
    expect((await t.call('history:list'))[0]).toMatchObject({ exitCode: 3, host: 'With password' });
  });

  it('runs as root with the login password, never leaking it to the command', async () => {
    for (const command of ['id -u; cat', 'sudo id -u; cat']) {
      const r = await t.call('exec:run', { sessionId: s, command: command.replace('; cat', ' && cat'), sudo: !command.startsWith('sudo') });
      expect(r.stdout).toBe('0\n');
      expect(r.stdout + r.stderr).not.toContain('correct horse');
    }
    expect((await t.call('exec:run', { sessionId: k, command: 'id -u && cat', sudo: true })).stdout).toBe('0\n');
  });

  it('asks for a sudo password when it does not know one', async () => {
    root('mkdir -p /home/pitest/.ssh && cp /home/pifree/.ssh/authorized_keys /home/pitest/.ssh/ && chown -R pitest:pitest /home/pitest/.ssh && chmod 700 /home/pitest/.ssh');
    const { id } = await t.call('profiles:save', { ...base, name: 'Key and sudo password', username: sudoer, authType: 'key', privateKeyPath: `${DIR}/client_key`, passphrase: 'key phrase' });
    await connect(id, t);
    const run = () => t.call('exec:run', { sessionId: id, command: 'id -u', sudo: true });
    await expect(run()).rejects.toMatchObject({ code: 'sudo-password' });
    await expect(t.call('sessions:sudoPassword', { sessionId: id, password: 'wrong' })).rejects.toMatchObject({ code: 'sudo-password' });
    await t.call('sessions:sudoPassword', { sessionId: id, password: 'correct horse' });
    expect((await run()).stdout).toBe('0\n');
    await t.call('sessions:disconnect', { sessionId: id });
    root('rm -rf /home/pitest/.ssh');
  });

  it('treats a typed sudo like a terminal does', async () => {
    root('rm -f /tmp/pipulse-typed; echo first-line > /home/pitest/in.txt; chown pitest /home/pitest/in.txt');
    const run = (command: string, sessionId = s) => t.call('exec:run', { sessionId, command, sudo: false });
    for (const [id, user] of [[s, 'pitest'], [k, 'pifree']] as const) {
      expect((await run('sudo echo ~ $HOME', id)).stdout).toBe(`/home/${user} /home/${user}\n`);
      expect((await run('sudo id -un && id -un; echo x; sudo id -un', id)).stdout).toBe(`root\n${user}\nx\nroot\n`);
    }
    // The file must reach tee, and the password must not.
    expect((await run('sudo tee /tmp/pipulse-typed < ~/in.txt; echo hi | sudo tee -a /tmp/pipulse-typed; cat')).stdout).toBe('first-line\nhi\n');
    expect(readFileSync('/tmp/pipulse-typed', 'utf8')).toBe('first-line\nhi\n');
    expect((await run('sudo -u pifree id -un; cat')).stdout).toBe('pifree\n');
    expect((await run('sudo sh -c "exit 7"')).exitCode).toBe(7);
    // sudo does not look in /usr/local/bin for this user.
    expect((await run('sudo pinctrl get 17')).stdout).toMatch(/GPIO17/);
    root('rm -f /tmp/pipulse-typed /home/pitest/in.txt');
  });

  it('runs all of a longer command as root when the switch is on', async () => {
    expect((await t.call('exec:run', { sessionId: s, command: 'false || id -un; id -un', sudo: true })).stdout).toBe('root\nroot\n');
    expect((await t.call('history:list'))[0]?.command).toBe("sudo sh -c 'false || id -un; id -un'");
  });

  it('tries a login password that sudo does not accept only once', async () => {
    root(`printf 'Defaults:${refused} rootpw, logfile=/tmp/pipulse-sudo.log\\n${refused} ALL=(ALL) ALL\\n' > /etc/sudoers.d/pipulse-zz && chmod 440 /etc/sudoers.d/pipulse-zz; rm -f /tmp/pipulse-sudo.log`);
    try {
      const { id } = await t.call('profiles:save', { ...base, name: 'Other sudo password', username: refused, password: 'correct horse' });
      await connect(id, t);
      for (let i = 0; i < 2; i++) await t.call('network:get', { sessionId: id });
      expect(readFileSync('/tmp/pipulse-sudo.log', 'utf8').match(/incorrect password/g)).toHaveLength(1);
      await t.call('sessions:disconnect', { sessionId: id });
    } finally {
      root('rm -f /etc/sudoers.d/pipulse-zz /tmp/pipulse-sudo.log');
    }
  });

  it('says so when a user may not use sudo at all', async () => {
    const { id } = await t.call('profiles:save', { ...base, name: 'No sudo', username: refused, password: 'correct horse' });
    await connect(id, t);
    await expect(t.call('exec:run', { sessionId: id, command: 'id', sudo: true })).rejects.toThrow(/not allowed to use sudo/);
    expect((await t.call('network:get', { sessionId: id })).interfaces.length).toBeGreaterThan(0);
    await t.call('sessions:disconnect', { sessionId: id });
  });

  it('stops collecting endless output', async () => {
    const r = await t.call('exec:run', { sessionId: s, command: 'yes', sudo: false });
    expect(r.truncated).toBe(true);
    expect(r.stdout.length).toBe(2 * 1024 * 1024);
  });
});
