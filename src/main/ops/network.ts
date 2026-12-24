import { AppError } from '@shared/errors';
import type { ListeningSocket, NetworkInfo, PingResult, PortScanResult, TailscaleNode, TailscaleStatus } from '@shared/types';
import { expectOk, quote, type SshConnection } from '../ssh/connection';

export function parseSockets(text: string): ListeningSocket[] {
  const seen = new Set<string>();
  return text.split('\n').flatMap((line) => {
    const v = line.trim().split(/\s+/);
    const at = v[4]?.lastIndexOf(':') ?? -1;
    if (!/^(tcp|udp)$/.test(v[0] ?? '') || at < 0) return [];
    const local = v[4] as string;
    const owner = /users:\(\("([^"]*)",pid=(\d+)/.exec(line);
    const socket = { proto: v[0] as string, address: local.slice(0, at), port: Number(local.slice(at + 1)), process: owner?.[1] ?? null, pid: owner ? Number(owner[2]) : null };
    const key = `${socket.proto} ${local}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [socket];
  });
}

export async function getNetwork(ssh: SshConnection): Promise<NetworkInfo> {
  const [addr, sockets] = await Promise.all([ssh.sh('ip -br addr'), ssh.sudoIfReady('ss -H -tulnp')]);
  return {
    interfaces: expectOk(addr, 'The network interfaces could not be read')
      .stdout.split('\n')
      .filter((l) => l.trim())
      .map((l) => {
        const [name = '', state = '', ...addresses] = l.trim().split(/\s+/);
        return { name: name.split('@')[0] as string, state, addresses: addresses.filter((a) => /[.:]/.test(a)) };
      }),
    sockets: parseSockets(expectOk(sockets, 'The open ports could not be read').stdout)
  };
}

interface RawNode {
  HostName?: string;
  DNSName?: string;
  OS?: string;
  TailscaleIPs?: string[] | null;
  Online?: boolean;
  CurAddr?: string;
  Relay?: string;
  Active?: boolean;
}

function node(raw: RawNode): TailscaleNode {
  return {
    hostname: raw.HostName ?? '',
    ip: raw.TailscaleIPs?.[0] ?? '',
    dnsName: (raw.DNSName ?? '').replace(/\.$/, ''),
    os: raw.OS ?? '',
    online: raw.Online === true,
    path: raw.CurAddr ? 'direct' : raw.Active && raw.Relay ? `relay ${raw.Relay}` : ''
  };
}

export function parseTailscale(json: string, runSsh: boolean | null): TailscaleStatus {
  const raw = JSON.parse(json) as { BackendState?: string; Self?: RawNode | null; Peer?: Record<string, RawNode> | null };
  const running = raw.BackendState === 'Running';
  return {
    installed: true,
    running,
    self: running && raw.Self ? node(raw.Self) : null,
    sshEnabled: runSsh,
    peers: Object.values(raw.Peer ?? {})
      .map(node)
      .sort((a, b) => Number(b.online) - Number(a.online) || a.hostname.localeCompare(b.hostname))
  };
}

export async function tailscaleStatus(ssh: SshConnection): Promise<TailscaleStatus> {
  const result = await ssh.sh('command -v tailscale >/dev/null || exit 9; tailscale status --json; code=$?; echo; echo @@prefs; tailscale debug prefs 2>/dev/null | grep RunSSH; exit $code');
  if (result.exitCode === 9) return { installed: false, running: false, self: null, sshEnabled: null, peers: [] };
  const [status = '', prefs = ''] = result.stdout.split('@@prefs');
  try {
    return parseTailscale(status, /"RunSSH":\s*(true|false)/.exec(prefs)?.[1] === undefined ? null : /true/.test(prefs));
  } catch {
    throw new AppError('error', result.stderr.trim() || 'Tailscale did not answer on this device.');
  }
}

export async function enableTailscaleSsh(ssh: SshConnection): Promise<void> {
  expectOk(await ssh.sudo('tailscale set --ssh --accept-risk=lose-ssh || tailscale set --ssh'), 'Tailscale SSH could not be turned on');
}

export function parsePing(text: string): PingResult {
  const viaTailscale = /pong from .*? via (\S+(?:\([^)]*\))?) in (\d+(?:\.\d+)?)ms/.exec(text);
  if (viaTailscale) {
    const route = viaTailscale[1] as string;
    return { reachable: true, latencyMs: Number(viaTailscale[2]), path: route.startsWith('DERP') ? `relay ${/\((.*)\)/.exec(route)?.[1] ?? ''}`.trim() : 'direct', output: text };
  }
  const plain = /time[=<]([\d.]+)\s*ms/.exec(text);
  return { reachable: plain !== null, latencyMs: plain ? Number(plain[1]) : null, path: '', output: text };
}

export async function ping(ssh: SshConnection, target: string): Promise<PingResult> {
  const host = quote(target);
  const result = await ssh.sh(`{ command -v tailscale >/dev/null && tailscale ping --timeout=3s -c 1 ${host} 2>&1; } || ping -c 1 -W 2 -- ${host} 2>&1`, { timeoutMs: 20_000 });
  return parsePing(result.stdout.trim());
}

export function parseNmap(text: string): PortScanResult['ports'] {
  return [...text.matchAll(/^(\d+)\/(tcp|udp)\s+open(?:\|filtered)?\s+(\S+)[ \t]*(.*)$/gm)].map((m) => ({
    port: Number(m[1]),
    protocol: m[2] as string,
    service: m[3] as string,
    version: (m[4] as string).trim()
  }));
}

export async function portScan(ssh: SshConnection, target: string, mode: 'quick' | 'full'): Promise<PortScanResult> {
  const result = await ssh.sh(`command -v nmap >/dev/null || exit 9; nmap -sV -T4 --top-ports ${mode === 'full' ? 1000 : 50} -- ${quote(target)}`, { timeoutMs: 600_000 });
  if (result.exitCode !== 9) {
    expectOk(result, 'The scan failed');
    return { target, source: 'nmap', durationMs: result.durationMs, ports: parseNmap(result.stdout), output: result.stdout };
  }
  if (!/^(127\.0\.0\.1|localhost|::1)$/.test(target)) {
    throw new AppError('error', 'Scanning another machine needs nmap on this device. Install it with: sudo apt install nmap');
  }
  // Without nmap, the device can still list its own open ports.
  const own = expectOk(await ssh.sudoIfReady('ss -H -tulnp'), 'The open ports could not be read');
  return {
    target,
    source: 'ss',
    durationMs: own.durationMs,
    ports: parseSockets(own.stdout).map((s) => ({ port: s.port, protocol: s.proto, service: s.process ?? '', version: s.address })),
    output: own.stdout
  };
}
