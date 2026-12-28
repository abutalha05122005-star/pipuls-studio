import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import ssh2, { type ClientChannel, type ConnectConfig, type SFTPWrapper } from 'ssh2';
import { AppError } from '@shared/errors';
import type { AuthType, ExecResult, TransportInfo } from '@shared/types';
import { inSh, quote, skipTo, usesSudo, widenSudo, withoutSudo } from './shell';

// ssh2 is a CommonJS package. Named imports of it fail in the built app.
const { Client, utils } = ssh2;

export interface ConnectOptions {
  host: string;
  port: number;
  username: string;
  authType: AuthType;
  password: string;
  privateKey: Buffer | null;
  passphrase: string;
  /** Decides whether the server's key is trusted. Nothing secret is sent before this returns true. */
  verifyHost: (key: { fingerprint: string; keyType: string }) => Promise<boolean>;
  /** Text the server shows during sign-in. Tailscale uses it for its approval link. */
  onBanner?: (text: string) => void;
}

export interface ExecOptions {
  stdin?: string | Buffer;
  timeoutMs?: number;
  maxBytes?: number;
}

export class HostRejected extends Error {}

const NOT_ALLOWED = 'This needs administrator rights, and this user is not allowed to use sudo on this device.';

interface SudoState {
  root: boolean;
  installed: boolean;
  asks: boolean;
  /** How the user's login shell names the exit code of the last command. */
  status: string;
  /** The password was right, but the rules on the device do not let this user become root. */
  refused: boolean;
}

const DEFAULT_TIMEOUT = 30_000;
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;

export function fingerprintOf(key: Buffer): string {
  return `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`;
}

/** The key type is the first length-prefixed string in the public key blob. */
export function keyTypeOf(key: Buffer): string {
  const length = key.length >= 4 ? key.readUInt32BE(0) : 0;
  return length > 0 && length <= 64 && key.length >= 4 + length ? key.toString('latin1', 4, 4 + length) : 'unknown';
}

export function describeConnectError(err: Error & { level?: string; code?: string }, o: Pick<ConnectOptions, 'host' | 'port' | 'username' | 'authType'>): string {
  const where = `${o.host}:${o.port}`;
  if (err.level === 'client-authentication') {
    if (o.authType === 'password') return `${where} refused the password for "${o.username}". Check the user name and password.`;
    if (o.authType === 'key') return `${where} refused this key for "${o.username}". Check that its public half is in ~/.ssh/authorized_keys.`;
    return `Tailscale SSH did not accept "${o.username}" on ${where}. Check that Tailscale SSH is on there and that your tailnet rules allow it.`;
  }
  switch (err.code) {
    case 'ECONNREFUSED':
      return `${where} is reachable, but nothing accepts SSH connections there. Check that SSH is turned on.`;
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return `The name "${o.host}" could not be found. Try the IP address instead.`;
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
    case 'ETIMEDOUT':
      return `${where} did not answer. Check that it is switched on and on the same network.`;
    case 'ECONNRESET':
      return `${where} closed the connection during sign-in.`;
  }
  if (err.level === 'client-timeout') return `${where} did not answer in time. Check that it is switched on and on the same network.`;
  return `Could not connect to ${where}: ${err.message}`;
}

/** One signed-in SSH connection. Emits "close" with a reason exactly once. */
export class SshConnection extends EventEmitter<{ close: [reason: string] }> {
  readonly transport: TransportInfo = { fingerprint: '', hostKeyType: '', cipher: '', kex: '' };
  private readonly client = new Client();
  private sharedSftp: Promise<SFTPWrapper> | null = null;
  private sudoSecret: string | null = null;
  private sudoState: SudoState | null = null;
  private loginTry: Promise<boolean> | null = null;
  private closed = false;

  /** The login password is usually the sudo password too. It is empty once sudo has refused it. */
  private constructor(private loginPassword: string) {
    super();
  }

  static async open(o: ConnectOptions): Promise<SshConnection> {
    const self = new SshConnection(o.authType === 'password' ? o.password : '');
    const { client, transport } = self;

    const config: ConnectConfig = {
      host: o.host,
      port: o.port,
      username: o.username,
      // Tailscale can hold sign-in open while the user approves it in a browser.
      readyTimeout: o.authType === 'tailscale-ssh' ? 120_000 : 20_000,
      keepaliveInterval: 10_000,
      keepaliveCountMax: 3,
      hostVerifier: (key: Buffer, verify: (ok: boolean) => void) => {
        transport.fingerprint = fingerprintOf(key);
        transport.hostKeyType = keyTypeOf(key);
        o.verifyHost({ fingerprint: transport.fingerprint, keyType: transport.hostKeyType }).then(
          (ok) => {
            rejected = !ok;
            verify(ok);
          },
          (err: Error) => {
            verifyError = err;
            verify(false);
          }
        );
      }
    };
    let rejected = false;
    let verifyError: Error | null = null;

    if (o.authType === 'password') {
      config.password = o.password;
      config.tryKeyboard = true;
      // Many servers ask for the password as a prompt. Only answer a single hidden prompt, never a one-time code.
      client.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) => {
        finish(prompts.map((p) => (prompts.length === 1 && !p.echo ? o.password : '')));
      });
    } else if (o.authType === 'key') {
      if (!o.privateKey) throw new AppError('invalid', 'Choose a private key file for this device.');
      const parsed = utils.parseKey(o.privateKey, o.passphrase || undefined);
      if (parsed instanceof Error) {
        const locked = /passphrase|decrypt|integrity|bad/i.test(parsed.message);
        throw new AppError(
          'invalid',
          locked
            ? 'The key file is locked. Check its passphrase in the device settings.'
            : `The key file could not be read: ${parsed.message}`
        );
      }
      config.privateKey = o.privateKey;
      if (o.passphrase) config.passphrase = o.passphrase;
    }

    await new Promise<void>((resolve, reject) => {
      client.on('handshake', (n) => {
        transport.cipher = n.cs.cipher;
        transport.kex = n.kex;
      });
      client.on('banner', (text) => o.onBanner?.(text));
      let lastError = '';
      // This listener stays for the life of the connection: an unhandled "error" event would crash the app.
      client.on('error', (err) => {
        lastError = err.message;
        if (verifyError) reject(verifyError);
        else if (rejected) reject(new HostRejected());
        else reject(new AppError('error', describeConnectError(err, o)));
      });
      client.on('ready', () => resolve());
      client.on('close', () => {
        reject(rejected ? new HostRejected() : (verifyError ?? new AppError('error', `${o.host} closed the connection.`)));
        self.finish(lastError ? 'The connection was lost.' : 'The device closed the connection.');
      });
      try {
        client.connect(config);
      } catch (err) {
        reject(new AppError('error', describeConnectError(err as Error, o)));
      }
    }).catch((err: unknown) => {
      client.destroy();
      throw err;
    });
    return self;
  }

  get isOpen(): boolean {
    return !this.closed;
  }

  close(): void {
    this.finish('Disconnected.');
    this.client.end();
    // end() waits for the other side, which never answers if the network is gone.
    setTimeout(() => this.client.destroy(), 2000).unref();
  }

  private finish(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.sudoSecret = null;
    this.emit('close', reason);
  }

  private assertOpen(): void {
    if (this.closed) throw new AppError('not-connected', 'This device is not connected.');
  }

  /** Runs a command exactly as given, in the user's login shell. */
  exec(command: string, { stdin, timeoutMs = DEFAULT_TIMEOUT, maxBytes = DEFAULT_MAX_BYTES }: ExecOptions = {}): Promise<ExecResult> {
    this.assertOpen();
    return new Promise((resolve, reject) => {
      const started = Date.now();
      this.client.exec(command, (err, channel) => {
        if (err) return reject(channelError(err, 'The command could not be started'));
        const out: Buffer[] = [];
        const errOut: Buffer[] = [];
        let size = 0;
        let truncated = false;
        let exitCode: number | null = null;
        let signal: string | null = null;

        const collect = (into: Buffer[]) => (chunk: Buffer) => {
          if (truncated) return;
          const room = maxBytes - size;
          if (chunk.length > room) {
            into.push(chunk.subarray(0, room));
            size = maxBytes;
            truncated = true;
            stop();
            return;
          }
          size += chunk.length;
          into.push(chunk);
        };
        const stop = () => {
          try {
            channel.signal('KILL');
          } catch {
            // Not every server supports signals. Closing the channel below is enough.
          }
          channel.close();
        };
        const timer = setTimeout(() => {
          reject(new AppError('error', `The command did not finish within ${Math.round(timeoutMs / 1000)} seconds, so PiPulse stopped waiting.`));
          stop();
        }, timeoutMs);

        channel.on('data', collect(out));
        channel.stderr.on('data', collect(errOut));
        channel.on('exit', (code: number | null, name?: string) => {
          exitCode = code;
          signal = name ?? null;
        });
        channel.on('error', () => {});
        channel.on('close', () => {
          clearTimeout(timer);
          if (exitCode === null && signal === null && !truncated && this.closed) {
            return reject(new AppError('not-connected', 'The connection was lost while the command was running.'));
          }
          resolve({
            stdout: Buffer.concat(out).toString('utf8'),
            stderr: Buffer.concat(errOut).toString('utf8'),
            exitCode: exitCode ?? (truncated ? 0 : 255),
            durationMs: Date.now() - started,
            truncated
          });
        });
        // A command may exit without reading its input. That is not an error worth reporting.
        channel.stdin.on('error', () => {});
        channel.end(stdin);
      });
    });
  }

  /** Runs one of PiPulse's own scripts with sh. */
  sh(script: string, options?: ExecOptions): Promise<ExecResult> {
    return this.exec(inSh(script), options);
  }

  /**
   * Runs a script as root. Throws "sudo-password" when a password is needed and none is known,
   * so the interface can ask for it and try again.
   */
  async sudo(script: string, options: ExecOptions = {}): Promise<ExecResult> {
    const sudo = await this.checkSudo();
    if (sudo.root) return this.sh(script, options);
    if (!sudo.asks) return this.sh(`sudo -n ${inSh(script)}`, options);
    return this.sudoWithPassword(await this.knownSecret(), script, options);
  }

  /**
   * Runs a command line that the user typed. Where it says sudo, it means the same as in a terminal:
   * only that part runs as root, and ~ is still the user's own folder.
   */
  async execTyped(line: string, options: ExecOptions = {}): Promise<ExecResult> {
    if (!usesSudo(line)) return this.exec(line, options);
    const sudo = await this.checkSudo();
    if (sudo.root) return this.exec(sudo.installed ? line : withoutSudo(line), options);
    if (!sudo.asks) return this.exec(widenSudo(line), options);
    // There is no terminal here for sudo to ask in. Once "sudo -v" has the password, sudo accepts later commands from
    // the same shell. The exit on a line of its own matters: without it, a shell can hand its process over to the last
    // command, and sudo would no longer see that shell as the parent.
    const marker = randomBytes(12).toString('hex');
    const input = `${await this.knownSecret()}\n${marker}\n`;
    return this.exec(`sudo -S -p '' -v\nsh -c ${quote(skipTo(marker))}\n${widenSudo(line)}\nexit ${sudo.status}`, { ...options, stdin: input });
  }

  private async checkSudo(): Promise<SudoState> {
    if (!this.sudoState) {
      // -k ignores an answer that sudo still remembers from a terminal, because that runs out after some minutes.
      const probe = await this.sh('id -u; command -v sudo >/dev/null; echo $?; sudo -k -n sh -c : 2>/dev/null; echo $?; echo "$SHELL"');
      const [user, found, silent, shell = ''] = probe.stdout.split('\n');
      this.sudoState = { root: user === '0', installed: found === '0', asks: silent !== '0', status: /(fish|csh)$/.test(shell) ? '$status' : '$?', refused: false };
    }
    if (!this.sudoState.root && !this.sudoState.installed) {
      throw new AppError('error', 'This needs administrator rights, and sudo is not installed on this device.');
    }
    if (this.sudoState.refused) throw new AppError('error', NOT_ALLOWED);
    return this.sudoState;
  }

  /** Tries the login password once, even when several commands need it at the same time. */
  private async knownSecret(): Promise<string> {
    if (this.sudoSecret === null && this.loginPassword) {
      const password = this.loginPassword;
      this.loginTry ??= this.trySudoPassword(password).finally(() => (this.loginTry = null));
      if (!(await this.loginTry)) this.loginPassword = '';
    }
    if (this.sudoSecret === null) throw new AppError('sudo-password', 'Enter your sudo password for this device.');
    return this.sudoSecret;
  }

  /** Runs as root when that needs no question to the user, otherwise as the signed-in user. */
  async sudoIfReady(script: string, options?: ExecOptions): Promise<ExecResult> {
    try {
      return await this.sudo(script, options);
    } catch (err) {
      if (err instanceof AppError && err.code !== 'not-connected') return this.sh(script, options);
      throw err;
    }
  }

  async setSudoPassword(password: string): Promise<void> {
    if (!(await this.trySudoPassword(password))) throw new AppError('sudo-password', 'That password was not accepted. Try again.');
  }

  private async trySudoPassword(password: string): Promise<boolean> {
    const result = await this.sudoWithPassword(password, 'echo pipulse-ok', {});
    if (/not in the sudoers file|may not run sudo|not allowed to (run|execute)/i.test(result.stderr)) {
      if (this.sudoState) this.sudoState.refused = true;
      throw new AppError('error', NOT_ALLOWED);
    }
    if (result.stdout.trim() !== 'pipulse-ok') return false;
    this.sudoSecret = password;
    return true;
  }

  private sudoWithPassword(password: string, script: string, options: ExecOptions): Promise<ExecResult> {
    // sudo reads the password from the first input line. If it ever decides not to ask, that line would
    // reach the script, so the script first discards everything up to a random marker.
    const marker = randomBytes(12).toString('hex');
    const guarded = `${skipTo(marker)} ${script}`;
    const input = Buffer.concat([Buffer.from(`${password}\n${marker}\n`), Buffer.from(options.stdin ?? '')]);
    return this.sh(`sudo -k -S -p '' ${inSh(guarded)}`, { ...options, stdin: input });
  }

  shell(cols: number, rows: number): Promise<ClientChannel> {
    this.assertOpen();
    return new Promise((resolve, reject) => {
      this.client.shell({ term: 'xterm-256color', cols, rows }, (err, channel) => (err ? reject(channelError(err, 'The terminal could not be opened')) : resolve(channel)));
    });
  }

  /** The channel used for browsing. It is opened once and shared. */
  sftp(): Promise<SFTPWrapper> {
    this.sharedSftp ??= this.openSftp().then(
      (sftp) => {
        sftp.on('close', () => (this.sharedSftp = null));
        return sftp;
      },
      (err: unknown) => {
        this.sharedSftp = null;
        throw err;
      }
    );
    return this.sharedSftp;
  }

  /** A private channel, so one transfer can be cancelled without touching anything else. */
  openSftp(): Promise<SFTPWrapper> {
    this.assertOpen();
    return new Promise((resolve, reject) => {
      this.client.sftp((err, sftp) => {
        if (err) return reject(channelError(err, 'This device does not offer file access over SFTP'));
        sftp.on('error', () => {});
        resolve(sftp);
      });
    });
  }

  forward(remoteHost: string, remotePort: number): Promise<ClientChannel> {
    this.assertOpen();
    return new Promise((resolve, reject) => {
      this.client.forwardOut('127.0.0.1', 0, remoteHost, remotePort, (err, channel) => (err ? reject(err) : resolve(channel)));
    });
  }
}

/** Most devices allow ten things at once on one connection, and each terminal tab is one of them. */
const channelError = (err: Error, what: string): AppError =>
  new AppError('error', /channel open failure/i.test(err.message) ? 'This device allows no more terminals and commands at the same time. Close a terminal tab and try again.' : `${what}: ${err.message}`);

/** Throws a readable error unless the command succeeded. */
export function expectOk(result: ExecResult, what: string): ExecResult {
  if (result.exitCode === 0) return result;
  const detail = (result.stderr.trim() || result.stdout.trim()).split('\n').slice(-4).join('\n').slice(0, 600);
  throw new AppError('error', detail ? `${what}: ${detail}` : `${what} (exit code ${result.exitCode}).`);
}

export { quote };
