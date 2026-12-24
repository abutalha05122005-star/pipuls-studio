export type AuthType = 'password' | 'key' | 'tailscale-ssh';
export type OsType = 'raspberry-pi' | 'kali-linux' | 'linux';
export type Via = 'lan' | 'tailscale';

/** A saved device as the interface sees it. Secrets never leave the main process in this shape. */
export interface Profile {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authType: AuthType;
  osType: OsType;
  via: Via;
  privateKeyPath: string;
  defaultRemotePath: string;
  color: string;
  lastConnected: number | null;
  hasPassword: boolean;
  hasPassphrase: boolean;
}

export interface SystemInfo {
  hostname: string;
  model: string;
  os: string;
  kernel: string;
  arch: string;
}

/** What the SSH handshake actually negotiated, never assumed values. */
export interface TransportInfo {
  fingerprint: string;
  hostKeyType: string;
  cipher: string;
  kex: string;
}

export interface Session {
  id: string;
  profileId: string | null;
  name: string;
  host: string;
  port: number;
  username: string;
  authType: AuthType;
  osType: OsType;
  via: Via;
  color: string;
  connected: boolean;
  disconnectReason: string | null;
  home: string;
  connectedAt: number;
  system: SystemInfo;
  transport: TransportInfo;
}

export type ConnectResult =
  | { status: 'connected'; session: Session }
  | { status: 'unknown-host'; host: string; port: number; fingerprint: string; keyType: string }
  | { status: 'changed-host'; host: string; port: number; fingerprint: string; expected: string; keyType: string };

export interface KnownHost {
  id: string;
  host: string;
  port: number;
  keyType: string;
  fingerprint: string;
  firstSeen: number;
  lastVerified: number;
}

export interface Snippet {
  id: string;
  title: string;
  command: string;
  category: string;
  description: string;
  sudo: boolean;
  custom: boolean;
}

export interface HistoryEntry {
  id: string;
  host: string;
  command: string;
  exitCode: number;
  durationMs: number;
  timestamp: number;
  preview: string;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  truncated: boolean;
}

export interface FileItem {
  name: string;
  path: string;
  isDirectory: boolean;
  isLink: boolean;
  size: number;
  modifiedMs: number;
  /** Octal permissions such as "0755". Remote files only. */
  mode?: string;
  owner?: string;
}

export interface DirListing {
  path: string;
  parent: string | null;
  items: FileItem[];
}

export interface TextFile {
  path: string;
  content: string;
  modifiedMs: number;
  size: number;
}

export type TransferStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

export interface Transfer {
  id: string;
  sessionId: string;
  direction: 'upload' | 'download';
  name: string;
  source: string;
  target: string;
  status: TransferStatus;
  bytes: number;
  totalBytes: number;
  speedBps: number;
  startedAt: number;
  finishedAt: number | null;
  error: string | null;
}

export interface Telemetry {
  timestamp: number;
  uptimeSeconds: number;
  cpu: {
    /** null until two samples exist, because usage is a difference between samples. */
    usagePercent: number | null;
    cores: (number | null)[];
    freqMhz: number | null;
    governor: string | null;
    loadAvg: [number, number, number];
  };
  thermal: {
    tempC: number | null;
    fanRpm: number | null;
    /** null when the host has no vcgencmd, so it is not a Raspberry Pi. */
    throttle: ThrottleFlags | null;
  };
  memory: { totalMb: number; usedMb: number; cachedMb: number; swapTotalMb: number; swapUsedMb: number; usagePercent: number };
  disks: { mount: string; device: string; fstype: string; totalMb: number; usedMb: number; usagePercent: number }[];
  network: { name: string; ip: string; rxKbps: number | null; txKbps: number | null; signalDbm: number | null }[];
}

export interface ThrottleFlags {
  hex: string;
  underVoltage: boolean;
  freqCapped: boolean;
  throttled: boolean;
  softTempLimit: boolean;
  /** Any of the above happened since boot, even if it is fine now. */
  occurredSinceBoot: boolean;
}

export type GpioPull = 'none' | 'up' | 'down';
export interface GpioPin {
  bcm: number;
  /** "in", "out", an alternate function such as "a0", or "off". */
  mode: string;
  level: 0 | 1 | null;
  pull: GpioPull | null;
  func: string;
}
export interface GpioState {
  tool: 'pinctrl' | 'raspi-gpio' | null;
  pins: GpioPin[];
}

export interface ProcessInfo {
  pid: number;
  user: string;
  cpu: number;
  mem: number;
  rssMb: number;
  state: string;
  time: string;
  name: string;
  command: string;
}

export interface ServiceInfo {
  unit: string;
  description: string;
  active: string;
  sub: string;
  /** Unit file state: enabled, disabled, static, masked and so on. */
  enabled: string;
}

export interface Tunnel {
  id: string;
  sessionId: string;
  label: string;
  localPort: number;
  remoteHost: string;
  remotePort: number;
}

export interface ListeningSocket {
  proto: string;
  address: string;
  port: number;
  process: string | null;
  pid: number | null;
}

export interface NetworkInfo {
  interfaces: { name: string; state: string; addresses: string[] }[];
  sockets: ListeningSocket[];
}

export type PiConfigKey = 'ssh' | 'i2c' | 'spi' | 'serial' | 'onewire' | 'camera' | 'vnc' | 'fan';
/** null means this Raspberry Pi OS version has no such switch. */
export type PiConfig = Record<PiConfigKey, boolean | null>;

export interface TailscaleNode {
  hostname: string;
  ip: string;
  dnsName: string;
  os: string;
  online: boolean;
  /** "direct", a relay name, or "" when idle and no path is known. */
  path: string;
}

export interface TailscaleStatus {
  installed: boolean;
  running: boolean;
  self: TailscaleNode | null;
  sshEnabled: boolean | null;
  peers: TailscaleNode[];
}

export interface PingResult {
  reachable: boolean;
  latencyMs: number | null;
  path: string;
  output: string;
}

export interface PortScanResult {
  target: string;
  source: 'nmap' | 'ss';
  durationMs: number;
  ports: { port: number; protocol: string; service: string; version: string }[];
  output: string;
}

export interface DiscoveredDevice {
  ip: string;
  hostname: string;
  via: Via;
  osType: OsType;
  vendor: string;
  banner: string;
  sshOpen: boolean;
}

export interface AppInfo {
  version: string;
  platform: string;
  canEncrypt: boolean;
  dataDir: string;
  notices: { id: string; text: string }[];
}

export interface ImportSummary {
  cancelled: boolean;
  devices: number;
  skipped: number;
  knownHosts: number;
  snippets: number;
  unreadableSecrets: number;
}

/** Error codes the interface reacts to. Everything else is shown as a plain message. */
export type ErrorCode = 'sudo-password' | 'conflict' | 'not-connected' | 'exists' | 'invalid' | 'error';
