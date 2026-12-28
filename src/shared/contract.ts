import { z } from 'zod';
import type * as T from './types';

/**
 * Every call the interface may make to the main process, in one place.
 * The main process validates each input with the schema here before it runs anything.
 */

const id = z.string().min(1).max(100);
const localPath = z.string().min(1).max(4096).refine((p) => !p.includes('\0'), 'Path contains a null byte');
const remotePath = z
  .string()
  .min(1)
  .max(4096)
  .refine((p) => !p.includes('\0'), 'Path contains a null byte')
  .refine((p) => p.startsWith('/') || p === '~' || p.startsWith('~/'), 'Remote path must be absolute');
const PORT = 'A port is a number from 1 to 65535.';
const port = z.number(PORT).int(PORT).min(1, PORT).max(65535, PORT);
const host = z
  .string()
  .trim()
  .min(1, 'Enter a host name or IP address')
  .max(253)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9.:_-]*$/, 'That is not a valid host name or IP address');
const session = z.object({ sessionId: id });
const fileName = z
  .string()
  .min(1)
  .max(255)
  .refine((n) => !/[/\\\0]/.test(n) && n !== '.' && n !== '..', 'That is not a valid file name');

export const profileInput = z.object({
  id: id.optional(),
  name: z.string().trim().max(80),
  host,
  port,
  username: z.string().trim().min(1, 'Enter a user name').max(64).regex(/^[^\s:@/\\]+$/, 'That is not a valid user name'),
  authType: z.enum(['password', 'key', 'tailscale-ssh']),
  osType: z.enum(['raspberry-pi', 'kali-linux', 'linux']),
  via: z.enum(['lan', 'tailscale']),
  privateKeyPath: z.string().max(4096),
  defaultRemotePath: z.string().max(4096),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  /** undefined keeps the saved secret, an empty string removes it. */
  password: z.string().max(4096).optional(),
  passphrase: z.string().max(4096).optional()
});
export type ProfileInput = z.infer<typeof profileInput>;

const secretRef = z.object({ id, field: z.enum(['password', 'passphrase']) });
const nothing = z.undefined().optional();

function call<Output>() {
  return <Input extends z.ZodType>(input: Input) => ({ input }) as { input: Input; output?: Output };
}

export const contract = {
  'app:info': call<T.AppInfo>()(nothing),
  'app:dismissNotice': call<void>()(z.object({ id })),
  /** What the user typed and has not saved, so that quitting can ask first. */
  'app:unsaved': call<void>()(z.object({ names: z.array(z.string().max(300)).max(50) })),
  'app:openExternal': call<void>()(z.object({ url: z.url({ protocol: /^https?$/ }) })),
  'app:clipboardWrite': call<void>()(z.object({ text: z.string().max(5_000_000) })),
  'app:clipboardRead': call<string>()(nothing),
  'app:pickFiles': call<string[]>()(nothing),
  'app:saveText': call<boolean>()(z.object({ suggestedName: fileName, text: z.string().max(20_000_000) })),

  'profiles:list': call<T.Profile[]>()(nothing),
  'profiles:save': call<T.Profile>()(profileInput),
  'profiles:delete': call<void>()(z.object({ id })),
  'profiles:importV2': call<T.ImportSummary>()(nothing),
  'keys:list': call<{ name: string; path: string }[]>()(nothing),
  'keys:browse': call<string | null>()(nothing),

  'vault:reveal': call<string>()(secretRef),
  'vault:copy': call<void>()(secretRef),
  'hosts:list': call<T.KnownHost[]>()(nothing),
  'hosts:remove': call<void>()(z.object({ id })),

  'snippets:list': call<T.Snippet[]>()(nothing),
  'snippets:save': call<T.Snippet>()(
    z.object({
      id: id.optional(),
      title: z.string().trim().min(1, 'Give the command a name').max(80),
      command: z.string().trim().min(1, 'Enter a command').max(4000),
      category: z.string().max(40),
      description: z.string().trim().max(300),
      sudo: z.boolean()
    })
  ),
  'snippets:delete': call<void>()(z.object({ id })),
  'history:list': call<T.HistoryEntry[]>()(nothing),
  'history:clear': call<void>()(nothing),

  'discovery:scan': call<T.DiscoveredDevice[]>()(nothing),

  'sessions:list': call<T.Session[]>()(nothing),
  'sessions:connect': call<T.ConnectResult>()(z.object({ profileId: id, acceptFingerprint: z.string().max(200).optional() })),
  'sessions:disconnect': call<void>()(session),
  'sessions:sudoPassword': call<void>()(session.extend({ password: z.string().min(1).max(4096) })),

  'exec:run': call<T.ExecResult>()(session.extend({ command: z.string().trim().min(1).max(20_000), sudo: z.boolean() })),

  'term:open': call<void>()(session.extend({ termId: id, cols: z.number().int().min(2).max(1000), rows: z.number().int().min(1).max(500) })),
  'term:write': call<void>()(z.object({ termId: id, data: z.string().max(5_000_000) })),
  'term:resize': call<void>()(z.object({ termId: id, cols: z.number().int().min(2).max(1000), rows: z.number().int().min(1).max(500) })),
  /** Tells the main process how much output the screen has drawn, so a flood of output can be slowed down. */
  'term:ack': call<void>()(z.object({ termId: id, chars: z.number().int().min(0) })),
  'term:close': call<void>()(z.object({ termId: id })),

  'telemetry:subscribe': call<void>()(session),
  'telemetry:unsubscribe': call<void>()(session),
  'gpio:get': call<T.GpioState>()(session),
  'gpio:set': call<T.GpioState>()(
    session.extend({
      changes: z
        .array(
          z.object({
            bcm: z.number().int().min(2).max(27),
            mode: z.enum(['in', 'out', 'off']).optional(),
            level: z.union([z.literal(0), z.literal(1)]).optional(),
            pull: z.enum(['none', 'up', 'down']).optional()
          })
        )
        .min(1)
        .max(26)
    })
  ),

  'processes:list': call<T.ProcessInfo[]>()(session),
  'processes:kill': call<void>()(session.extend({ pid: z.number().int().min(2), signal: z.enum(['TERM', 'KILL']) })),
  'services:list': call<T.ServiceInfo[]>()(session),
  'services:action': call<void>()(
    session.extend({
      unit: z.string().max(256).regex(/^[a-zA-Z0-9][a-zA-Z0-9_.@:\\-]*\.service$/, 'That is not a valid service name'),
      action: z.enum(['start', 'stop', 'restart', 'enable', 'disable'])
    })
  ),
  'services:logs': call<string>()(
    session.extend({ unit: z.string().max(256).regex(/^[a-zA-Z0-9][a-zA-Z0-9_.@:\\-]*\.service$/, 'That is not a valid service name') })
  ),
  'cron:get': call<string>()(session),
  'cron:set': call<string>()(session.extend({ text: z.string().max(200_000), expected: z.string().max(200_000) })),
  'piconfig:get': call<T.PiConfig>()(session),
  'piconfig:set': call<T.PiConfig>()(
    session.extend({ key: z.enum(['ssh', 'i2c', 'spi', 'serial', 'onewire', 'camera', 'vnc', 'fan']), enabled: z.boolean() })
  ),
  'power:action': call<void>()(session.extend({ action: z.enum(['reboot', 'poweroff']) })),
  'network:get': call<T.NetworkInfo>()(session),
  'tunnels:list': call<T.Tunnel[]>()(session),
  'tunnels:create': call<T.Tunnel>()(
    session.extend({ label: z.string().trim().max(60), localPort: z.number(PORT).int(PORT).min(0, PORT).max(65535, PORT), remoteHost: host, remotePort: port })
  ),
  'tunnels:remove': call<void>()(session.extend({ id })),
  'tailscale:status': call<T.TailscaleStatus>()(session),
  'tailscale:ping': call<T.PingResult>()(session.extend({ target: host })),
  'tailscale:enableSsh': call<void>()(session),
  'portscan:run': call<T.PortScanResult>()(session.extend({ target: host, mode: z.enum(['quick', 'full']) })),

  'local:places': call<{ name: string; path: string }[]>()(nothing),
  'local:list': call<T.DirListing>()(z.object({ path: localPath.optional() })),
  'local:mkdir': call<void>()(z.object({ dir: localPath, name: fileName })),
  'local:rename': call<void>()(z.object({ path: localPath, name: fileName })),
  'local:trash': call<void>()(z.object({ paths: z.array(localPath).min(1).max(1000) })),
  'local:read': call<T.TextFile>()(z.object({ path: localPath })),
  'local:write': call<T.TextFile>()(z.object({ path: localPath, content: z.string().max(4_000_000), expectedMs: z.number().nullable() })),
  'local:reveal': call<void>()(z.object({ path: localPath })),
  'local:copyIn': call<void>()(z.object({ paths: z.array(localPath).min(1).max(1000), dir: localPath })),

  'remote:list': call<T.DirListing>()(session.extend({ path: remotePath })),
  'remote:mkdir': call<void>()(session.extend({ dir: remotePath, name: fileName })),
  'remote:rename': call<void>()(session.extend({ path: remotePath, name: fileName })),
  'remote:delete': call<void>()(session.extend({ paths: z.array(remotePath).min(1).max(1000) })),
  'remote:chmod': call<void>()(session.extend({ path: remotePath, mode: z.string().regex(/^[0-7]{3,4}$/, 'Use three or four octal digits') })),
  'remote:read': call<T.TextFile>()(session.extend({ path: remotePath, sudo: z.boolean() })),
  'remote:write': call<T.TextFile>()(
    session.extend({ path: remotePath, content: z.string().max(4_000_000), sudo: z.boolean(), expectedMs: z.number().nullable() })
  ),
  'remote:stage': call<string>()(session.extend({ path: remotePath })),

  'transfers:list': call<T.Transfer[]>()(nothing),
  'transfers:start': call<{ conflicts: string[] }>()(
    session.extend({
      direction: z.enum(['upload', 'download']),
      paths: z.array(z.string().min(1).max(4096)).min(1).max(1000),
      destination: z.string().min(1).max(4096),
      onConflict: z.enum(['ask', 'overwrite', 'skip'])
    })
  ),
  'transfers:cancel': call<void>()(z.object({ id })),
  'transfers:clear': call<void>()(nothing)
} as const;

export type Contract = typeof contract;
export type Channel = keyof Contract;
export type Input<C extends Channel> = z.infer<Contract[C]['input']>;
export type Output<C extends Channel> = NonNullable<Contract[C]['output']> extends never ? void : Exclude<Contract[C]['output'], undefined>;

export interface Events {
  'sessions:changed': T.Session[];
  'term:data': { termId: string; data: string };
  'term:exit': { termId: string };
  'telemetry:data': { sessionId: string; telemetry: T.Telemetry };
  'telemetry:error': { sessionId: string; message: string };
  'transfers:changed': T.Transfer[];
  'app:notice': { id: string; text: string };
}
export type EventName = keyof Events;
export const eventNames: EventName[] = [
  'sessions:changed',
  'term:data',
  'term:exit',
  'telemetry:data',
  'telemetry:error',
  'transfers:changed',
  'app:notice'
];

export type Reply<O> = { ok: true; data: O } | { ok: false; code: T.ErrorCode; message: string };
