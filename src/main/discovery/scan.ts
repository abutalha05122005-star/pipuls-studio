import { execFile } from 'node:child_process';
import dns from 'node:dns/promises';
import net from 'node:net';
import os from 'node:os';
import type { DiscoveredDevice, OsType } from '@shared/types';
import { mapLimit } from '../files/remote';

/** Network card prefixes registered to Raspberry Pi. */
const PI_PREFIXES = ['28:cd:c1', '2c:cf:67', '88:a2:9e', '8c:1f:64', 'b8:27:eb', 'd8:3a:dd', 'dc:a6:32', 'e4:5f:01'];

function run(file: string, args: string[], timeout = 5000): Promise<string> {
  return new Promise((resolve) => execFile(file, args, { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (_err, stdout) => resolve(stdout ?? '')));
}

const toNumber = (ip: string) => ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);
const toIp = (n: number) => [24, 16, 8, 0].map((shift) => Math.floor(n / 2 ** shift) % 256).join('.');

/** Every address on the same network, limited to the nearest 1,022 when the network is larger. */
export function neighbours(address: string, netmask: string): string[] {
  const own = toNumber(address);
  const size = Math.min(1024, 2 ** 32 - toNumber(netmask));
  const base = Math.floor(own / size) * size;
  const list: string[] = [];
  for (let i = 1; i < size - 1; i++) if (base + i !== own) list.push(toIp(base + i));
  return list;
}

const isPrivate = (ip: string) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);

/** Reads the greeting an SSH server sends first. Returns null when nothing answers. */
export function sshBanner(host: string, port = 22, timeout = 1200): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    let text = '';
    const finish = (value: string | null) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(value);
    };
    const timer = setTimeout(() => finish(text ? text.trim() : null), timeout);
    socket.on('data', (chunk) => {
      text += chunk.toString('latin1');
      if (text.includes('\n') || text.length > 512) finish((text.split('\n')[0] as string).trim());
    });
    socket.on('error', () => finish(null));
    socket.on('close', () => finish(text ? text.trim() : null));
  });
}

export function parseArp(text: string): Map<string, string> {
  const table = new Map<string, string>();
  for (const line of text.split('\n')) {
    const ip = /\b(\d{1,3}(?:\.\d{1,3}){3})\b/.exec(line)?.[1];
    const mac = /\b([0-9a-f]{1,2}(?:[:-][0-9a-f]{1,2}){5})\b/i.exec(line)?.[1];
    if (ip && mac) table.set(ip, mac.toLowerCase().split(/[:-]/).map((p) => p.padStart(2, '0')).join(':'));
  }
  return table;
}

/** Only calls something a Raspberry Pi when its network card, name or greeting says so. */
export function classify(d: { mac: string; hostname: string; banner: string }): { osType: OsType; vendor: string } {
  const vendor = PI_PREFIXES.includes(d.mac.slice(0, 8)) ? 'Raspberry Pi' : '';
  if (vendor || /raspberry|raspi/i.test(d.hostname) || /raspbian/i.test(d.banner)) return { osType: 'raspberry-pi', vendor };
  if (/kali/i.test(d.hostname)) return { osType: 'kali-linux', vendor };
  return { osType: 'linux', vendor };
}

async function hostname(ip: string): Promise<string> {
  const lookup = dns.reverse(ip).then((names) => names[0] ?? '', () => '');
  return Promise.race([lookup, new Promise<string>((r) => setTimeout(() => r(''), 1500))]);
}

async function scanLan(): Promise<DiscoveredDevice[]> {
  const targets = new Set<string>();
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal && isPrivate(a.address)) for (const ip of neighbours(a.address, a.netmask)) targets.add(ip);
    }
  }
  const banners = await mapLimit([...targets], 256, async (ip) => ({ ip, banner: await sshBanner(ip) }));
  const found = banners.filter((b): b is { ip: string; banner: string } => b.banner !== null);
  const arp = parseArp(await run('arp', ['-a']));
  // A Raspberry Pi with SSH switched off still shows up by its network card.
  const silent = [...arp].filter(([ip, mac]) => targets.has(ip) && PI_PREFIXES.includes(mac.slice(0, 8)) && !found.some((f) => f.ip === ip));
  return Promise.all(
    [...found, ...silent.map(([ip]) => ({ ip, banner: '' }))].map(async ({ ip, banner }) => {
      const name = await hostname(ip);
      return { ip, hostname: name, banner, via: 'lan' as const, sshOpen: banner !== '', ...classify({ mac: arp.get(ip) ?? '', hostname: name, banner }) };
    })
  );
}

async function scanTailscale(): Promise<DiscoveredDevice[]> {
  const candidates = process.platform === 'win32' ? ['tailscale', 'C:\\Program Files\\Tailscale\\tailscale.exe'] : ['tailscale'];
  let json = '';
  for (const file of candidates) if (!json) json = await run(file, ['status', '--json']);
  let peers: { HostName?: string; DNSName?: string; OS?: string; Online?: boolean; TailscaleIPs?: string[] | null }[];
  try {
    peers = Object.values((JSON.parse(json) as { Peer?: Record<string, object> }).Peer ?? {});
  } catch {
    return [];
  }
  return mapLimit(
    peers.filter((p) => p.Online && p.OS === 'linux' && p.TailscaleIPs?.[0]),
    16,
    async (p) => {
      const ip = p.TailscaleIPs?.[0] as string;
      const banner = (await sshBanner(ip, 22, 3000)) ?? '';
      const name = (p.DNSName ?? '').replace(/\.$/, '') || p.HostName || '';
      return { ip, hostname: name, banner, via: 'tailscale' as const, sshOpen: banner !== '', ...classify({ mac: '', hostname: `${p.HostName} ${name}`, banner }) };
    }
  );
}

export async function scan(): Promise<DiscoveredDevice[]> {
  const [lan, tailscale] = await Promise.all([scanLan(), scanTailscale()]);
  const rank = (d: DiscoveredDevice) => (d.osType === 'raspberry-pi' ? 0 : 1) + (d.sshOpen ? 0 : 2);
  return [...lan, ...tailscale].sort((a, b) => rank(a) - rank(b) || a.ip.localeCompare(b.ip, undefined, { numeric: true }));
}
