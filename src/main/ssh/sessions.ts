import { EventEmitter } from 'node:events';
import { promises as fs } from 'node:fs';
import { AppError } from '@shared/errors';
import type { ConnectResult, Session, SystemInfo } from '@shared/types';
import type { KnownHostStore, ProfileStore } from '../storage/stores';
import { HostRejected, SshConnection } from './connection';

interface Entry {
  session: Session;
  connection: SshConnection;
}

const INFO_SCRIPT = `
echo "hostname=$(uname -n)"
echo "kernel=$(uname -r)"
echo "arch=$(uname -m)"
if [ -r /proc/device-tree/model ]; then echo "model=$(tr -d '\\0' < /proc/device-tree/model)"
elif [ -r /sys/class/dmi/id/product_name ]; then echo "model=$(cat /sys/class/dmi/id/product_name)"; fi
if [ -r /etc/os-release ]; then echo "os=$(. /etc/os-release; echo "$PRETTY_NAME")"; fi
echo "home=$HOME"`;

export function parseSystemInfo(text: string): SystemInfo & { home: string } {
  const get = (key: string) => new RegExp(`^${key}=(.*)$`, 'm').exec(text)?.[1]?.trim() ?? '';
  return { hostname: get('hostname'), kernel: get('kernel'), arch: get('arch'), model: get('model'), os: get('os'), home: get('home') };
}

/** Keeps one connection per saved device. A session keeps its id across reconnects. */
export class SessionManager extends EventEmitter<{
  changed: [Session[]];
  opened: [id: string];
  closed: [id: string];
  banner: [text: string];
}> {
  private readonly entries = new Map<string, Entry>();
  private readonly pending = new Map<string, { cancelled: boolean }>();

  constructor(
    private readonly profiles: ProfileStore,
    private readonly hosts: KnownHostStore
  ) {
    super();
  }

  list(): Session[] {
    return [...this.entries.values()].map((e) => structuredClone(e.session));
  }

  get(id: string): Session {
    const entry = this.entries.get(id);
    if (!entry) throw new AppError('not-connected', 'This device is not connected.');
    return entry.session;
  }

  connection(id: string): SshConnection {
    const entry = this.entries.get(id);
    if (!entry?.connection.isOpen) throw new AppError('not-connected', 'This device is not connected.');
    return entry.connection;
  }

  async connect(profileId: string, acceptFingerprint?: string): Promise<ConnectResult> {
    const current = this.entries.get(profileId);
    if (current?.connection.isOpen) return { status: 'connected', session: structuredClone(current.session) };
    if (this.pending.has(profileId)) throw new AppError('error', 'Already connecting to this device.');
    const attempt = { cancelled: false };
    this.pending.set(profileId, attempt);
    try {
      return await this.open(profileId, attempt, acceptFingerprint);
    } finally {
      this.pending.delete(profileId);
    }
  }

  private async open(profileId: string, attempt: { cancelled: boolean }, acceptFingerprint?: string): Promise<ConnectResult> {
    const profile = await this.profiles.withSecrets(profileId);
    let privateKey: Buffer | null = null;
    if (profile.authType === 'key' && profile.privateKeyPath) {
      privateKey = await fs.readFile(profile.privateKeyPath).catch(() => {
        throw new AppError('invalid', `The key file ${profile.privateKeyPath} can’t be opened. Choose it again in the device settings.`);
      });
    }

    const { host, port } = profile;
    let refusal: ConnectResult | null = null;
    let connection: SshConnection;
    try {
      connection = await SshConnection.open({
        host,
        port,
        username: profile.username,
        authType: profile.authType,
        password: profile.password,
        privateKey,
        passphrase: profile.passphrase,
        onBanner: (text) => this.emit('banner', text),
        verifyHost: async ({ fingerprint, keyType }) => {
          const check = await this.hosts.check(host, port, fingerprint);
          if (check.state === 'known') return true;
          if (check.state === 'changed') {
            refusal = { status: 'changed-host', host, port, fingerprint, keyType, expected: check.expected };
            return false;
          }
          if (acceptFingerprint === fingerprint) return true;
          refusal = { status: 'unknown-host', host, port, fingerprint, keyType };
          return false;
        }
      });
    } catch (err) {
      if (err instanceof HostRejected && refusal) return refusal;
      throw err;
    }

    try {
      await this.hosts.trust(host, port, connection.transport.hostKeyType, connection.transport.fingerprint);
      const { home, ...system } = parseSystemInfo((await connection.sh(INFO_SCRIPT)).stdout);
      const session: Session = {
        id: profileId,
        profileId,
        name: profile.name,
        host,
        port,
        username: profile.username,
        authType: profile.authType,
        osType: profile.osType,
        via: profile.via,
        color: profile.color,
        connected: true,
        disconnectReason: null,
        home: home || '/',
        connectedAt: Date.now(),
        system,
        transport: { ...connection.transport }
      };
      connection.on('close', (reason) => {
        session.connected = false;
        session.disconnectReason = reason;
        this.emit('closed', profileId);
        this.emit('changed', this.list());
      });
      if (!connection.isOpen) throw new AppError('not-connected', 'The device closed the connection.');
      if (attempt.cancelled) throw new AppError('not-connected', `Stopped connecting to ${profile.name}.`);
      this.entries.set(profileId, { session, connection });
      await this.profiles.markConnected(profileId).catch(() => {});
      this.emit('opened', profileId);
      this.emit('changed', this.list());
      return { status: 'connected', session: structuredClone(session) };
    } catch (err) {
      connection.close();
      throw err;
    }
  }

  /** Closes the connection and forgets the session. */
  disconnect(id: string): void {
    const attempt = this.pending.get(id);
    if (attempt) attempt.cancelled = true;
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.connection.close();
    this.entries.delete(id);
    this.emit('changed', this.list());
  }

  closeAll(): void {
    for (const id of [...this.entries.keys()]) this.disconnect(id);
  }
}
