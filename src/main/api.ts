import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { contract, type Channel, type EventName, type Events, type Input, type Output, type Reply } from '@shared/contract';
import { AppError } from '@shared/errors';
import type { AppInfo } from '@shared/types';
import { scan } from './discovery/scan';
import * as local from './files/local';
import * as remote from './files/remote';
import { TransferManager } from './files/transfers';
import { getGpio, setGpio } from './ops/gpio';
import * as network from './ops/network';
import { getPiConfig, setPiConfig } from './ops/piConfig';
import * as system from './ops/system';
import { TelemetryFeed } from './ops/telemetryFeed';
import { SessionManager } from './ssh/sessions';
import { TerminalManager } from './ssh/terminals';
import { TunnelManager } from './ssh/tunnels';
import { importV2 } from './storage/importV2';
import { HistoryStore, KnownHostStore, ProfileStore, SnippetStore, type Vault } from './storage/stores';

/** The parts that need Electron. Tests pass their own. */
export interface Host {
  version: string;
  dataDir: string;
  tempDir: string;
  vault: Vault;
  openExternal(url: string): Promise<void>;
  pickFiles(): Promise<string[]>;
  pickKey(): Promise<string | null>;
  pickFolder(title: string): Promise<string | null>;
  saveText(name: string, text: string): Promise<boolean>;
  /** Where Desktop, Documents and so on really are. */
  folders(): { name: string; path: string }[];
  trash(path: string): Promise<void>;
  reveal(path: string): Promise<void>;
  copy(text: string): void | Promise<void>;
  paste(): string | Promise<string>;
  copySecret(text: string): void | Promise<void>;
  emit<E extends EventName>(event: E, payload: Events[E]): void;
}

type Handlers = { [C in Channel]: (input: Input<C>) => Output<C> | Promise<Output<C>> };

export function createApi(host: Host) {
  const notices: AppInfo['notices'] = [];
  const notice = (text: string) => {
    const entry = { id: randomUUID(), text };
    notices.push(entry);
    host.emit('app:notice', entry);
  };

  const profiles = new ProfileStore(host.dataDir, host.vault, notice);
  const hosts = new KnownHostStore(host.dataDir, notice);
  const snippets = new SnippetStore(host.dataDir, notice);
  const history = new HistoryStore(host.dataDir, notice);

  const sessions = new SessionManager(profiles, hosts);
  sessions.on('changed', (list) => host.emit('sessions:changed', list));
  sessions.on('banner', (text) => {
    const link = /https:\/\/login\.tailscale\.com\/\S+/.exec(text)?.[0];
    if (link) notice(`Tailscale wants you to approve this sign-in. Open ${link}`);
  });
  const terminals = new TerminalManager(
    sessions,
    (termId, data) => host.emit('term:data', { termId, data }),
    (termId) => host.emit('term:exit', { termId })
  );
  const tunnels = new TunnelManager(sessions);
  const transfers = new TransferManager(sessions, (list) => host.emit('transfers:changed', list));
  const telemetry = new TelemetryFeed(
    sessions,
    (sessionId, data) => host.emit('telemetry:data', { sessionId, telemetry: data }),
    (sessionId, message) => host.emit('telemetry:error', { sessionId, message })
  );
  const ssh = (i: { sessionId: string }) => sessions.connection(i.sessionId);

  const handlers: Handlers = {
    'app:info': () => ({ version: host.version, platform: process.platform, canEncrypt: host.vault.available(), dataDir: host.dataDir, notices: [...notices] }),
    'app:dismissNotice': ({ id }) => {
      const index = notices.findIndex((n) => n.id === id);
      if (index >= 0) notices.splice(index, 1);
    },
    'app:openExternal': ({ url }) => host.openExternal(url),
    'app:clipboardWrite': ({ text }) => host.copy(text),
    'app:clipboardRead': () => host.paste(),
    'app:pickFiles': () => host.pickFiles(),
    'app:saveText': ({ suggestedName, text }) => host.saveText(suggestedName, text),

    'profiles:list': () => profiles.list(),
    'profiles:save': (input) => profiles.save(input),
    'profiles:delete': async ({ id }) => {
      sessions.disconnect(id);
      await profiles.remove(id);
    },
    'profiles:importV2': async () => {
      const folder = await host.pickFolder('Choose your old PiPulse folder');
      if (!folder) return { cancelled: true, devices: 0, skipped: 0, knownHosts: 0, snippets: 0, unreadableSecrets: 0 };
      return importV2(folder, { profiles, hosts, snippets });
    },
    'keys:list': async () => {
      const dir = path.join(os.homedir(), '.ssh');
      const names = await fs.readdir(dir).catch(() => [] as string[]);
      const keys = await Promise.all(
        names
          .filter((n) => !/\.pub$|^known_hosts|^config$|^authorized_keys$/.test(n))
          .map(async (name) => {
            const file = path.join(dir, name);
            const stat = await fs.stat(file).catch(() => null);
            if (!stat?.isFile() || stat.size > 64 * 1024) return null;
            const head = await fs.readFile(file, 'latin1').catch(() => '');
            return /PRIVATE KEY|PuTTY-User-Key-File/.test(head) ? { name, path: file } : null;
          })
      );
      return keys.filter((k) => k !== null);
    },
    'keys:browse': () => host.pickKey(),

    'vault:reveal': async ({ id, field }) => (await profiles.withSecrets(id))[field],
    'vault:copy': async ({ id, field }) => host.copySecret((await profiles.withSecrets(id))[field]),
    'hosts:list': () => hosts.list(),
    'hosts:remove': ({ id }) => hosts.remove(id),

    'snippets:list': () => snippets.list(),
    'snippets:save': (input) => snippets.save(input),
    'snippets:delete': ({ id }) => snippets.remove(id),
    'history:list': () => history.list(),
    'history:clear': () => history.clear(),

    'discovery:scan': () => scan(),

    'sessions:list': () => sessions.list(),
    'sessions:connect': ({ profileId, acceptFingerprint }) => sessions.connect(profileId, acceptFingerprint),
    'sessions:disconnect': ({ sessionId }) => sessions.disconnect(sessionId),
    'sessions:sudoPassword': (i) => ssh(i).setSudoPassword(i.password),

    'exec:run': async (i) => {
      // There is no terminal here for sudo to ask in, so run a leading sudo through the same path as the switch.
      const typed = /^\s*sudo\s+(?=[^-\s])/.exec(i.command);
      const command = typed ? i.command.slice(typed[0].length) : i.command;
      const options = { timeoutMs: 300_000, maxBytes: 2 * 1024 * 1024 };
      const result = await (i.sudo || typed ? ssh(i).sudo(command, options) : ssh(i).exec(command, options));
      await history
        .add({ host: sessions.get(i.sessionId).name, command: i.sudo && !typed ? `sudo ${i.command}` : i.command, exitCode: result.exitCode, durationMs: result.durationMs, preview: (result.stdout || result.stderr).trim() })
        .catch(() => {});
      return result;
    },

    'term:open': (i) => terminals.open(i.sessionId, i.termId, i.cols, i.rows),
    'term:write': (i) => terminals.write(i.termId, i.data),
    'term:resize': (i) => terminals.resize(i.termId, i.cols, i.rows),
    'term:ack': (i) => terminals.ack(i.termId, i.chars),
    'term:close': (i) => terminals.close(i.termId),

    'telemetry:subscribe': (i) => telemetry.subscribe(i.sessionId),
    'telemetry:unsubscribe': (i) => telemetry.unsubscribe(i.sessionId),
    'gpio:get': (i) => getGpio(ssh(i)),
    'gpio:set': (i) => setGpio(ssh(i), i.changes),

    'processes:list': (i) => system.listProcesses(ssh(i)),
    'processes:kill': (i) => system.killProcess(ssh(i), i.pid, i.signal),
    'services:list': (i) => system.listServices(ssh(i)),
    'services:action': (i) => system.serviceAction(ssh(i), i.unit, i.action),
    'services:logs': (i) => system.serviceLogs(ssh(i), i.unit),
    'cron:get': (i) => system.getCrontab(ssh(i)),
    'cron:set': (i) => system.setCrontab(ssh(i), i.text, i.expected),
    'piconfig:get': (i) => getPiConfig(ssh(i)),
    'piconfig:set': (i) => setPiConfig(ssh(i), i.key, i.enabled),
    'power:action': (i) => system.powerAction(ssh(i), i.action),
    'network:get': (i) => network.getNetwork(ssh(i)),
    'tunnels:list': (i) => tunnels.list(i.sessionId),
    'tunnels:create': (i) => tunnels.create(i),
    'tunnels:remove': (i) => tunnels.remove(i.id),
    'tailscale:status': (i) => network.tailscaleStatus(ssh(i)),
    'tailscale:ping': (i) => network.ping(ssh(i), i.target),
    'tailscale:enableSsh': (i) => network.enableTailscaleSsh(ssh(i)),
    'portscan:run': (i) => network.portScan(ssh(i), i.target, i.mode),

    'local:places': () => local.localPlaces(host.folders()),
    'local:list': (i) => local.localList(i.path),
    'local:mkdir': (i) => local.localMkdir(i.dir, i.name),
    'local:rename': (i) => local.localRename(i.path, i.name),
    'local:trash': async (i) => {
      for (const p of i.paths) await host.trash(p);
    },
    'local:read': (i) => local.localRead(i.path),
    'local:write': (i) => local.localWrite(i.path, i.content, i.expectedMs),
    'local:reveal': (i) => host.reveal(i.path),
    'local:copyIn': (i) => local.localCopyIn(i.paths, i.dir),

    'remote:list': (i) => remote.remoteList(ssh(i), i.path),
    'remote:mkdir': (i) => remote.remoteMkdir(ssh(i), i.dir, i.name),
    'remote:rename': (i) => remote.remoteRename(ssh(i), i.path, i.name),
    'remote:delete': (i) => remote.remoteDelete(ssh(i), i.paths, sessions.get(i.sessionId).home),
    'remote:chmod': (i) => remote.remoteChmod(ssh(i), i.path, i.mode),
    'remote:read': (i) => remote.remoteRead(ssh(i), i.path, i.sudo),
    'remote:write': (i) => remote.remoteWrite(ssh(i), i.path, i.content, i.sudo, i.expectedMs),
    'remote:stage': async (i) => {
      const folder = await fs.mkdtemp(path.join(host.tempDir, 'drag-'));
      return transfers.downloadNow(i.sessionId, i.path, folder);
    },

    'transfers:list': () => transfers.list(),
    'transfers:start': (i) => transfers.start(i),
    'transfers:cancel': (i) => transfers.cancel(i.id),
    'transfers:clear': () => transfers.clearFinished()
  };

  /** Checks the input against the contract, runs the call and never throws. */
  async function call(channel: unknown, input: unknown): Promise<Reply<unknown>> {
    if (typeof channel !== 'string' || !Object.hasOwn(contract, channel)) return { ok: false, code: 'invalid', message: 'Unknown request.' };
    const parsed = contract[channel as Channel].input.safeParse(input);
    if (!parsed.success) return { ok: false, code: 'invalid', message: parsed.error.issues[0]?.message ?? 'Invalid input.' };
    try {
      const data = await (handlers[channel as Channel] as (i: unknown) => unknown)(parsed.data);
      return { ok: true, data };
    } catch (err) {
      if (err instanceof AppError) return { ok: false, code: err.code, message: err.message };
      return { ok: false, code: 'error', message: err instanceof Error ? err.message : String(err) };
    }
  }

  return {
    call,
    sessions,
    isBusy: () => transfers.busy || tunnels.list().length > 0,
    dispose: () => sessions.closeAll()
  };
}
