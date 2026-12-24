import type { Telemetry, ThrottleFlags } from '@shared/types';

export const TELEMETRY_SCRIPT = `
echo @@stat; grep '^cpu' /proc/stat
echo @@uptime; cat /proc/uptime
echo @@load; cat /proc/loadavg
echo @@mem; cat /proc/meminfo
echo @@temp; for z in /sys/class/thermal/thermal_zone*; do [ -r "$z/temp" ] && echo "$(cat "$z/type") $(cat "$z/temp" 2>/dev/null)"; done
echo @@throttled; command -v vcgencmd >/dev/null && vcgencmd get_throttled 2>/dev/null
echo @@fan; cat /sys/class/hwmon/hwmon*/fan1_input 2>/dev/null | head -n 1
echo @@freq; cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq 2>/dev/null
echo @@governor; cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor 2>/dev/null
echo @@disks; df -lkPT -x tmpfs -x devtmpfs -x squashfs -x overlay -x efivarfs 2>/dev/null
echo @@netdev; cat /proc/net/dev
echo @@addr; ip -o addr show 2>/dev/null
echo @@wifi; cat /proc/net/wireless 2>/dev/null
true`;

/** Raw counters. Rates come from comparing two of these. */
export interface Counters {
  at: number;
  cpu: { busy: number; total: number }[];
  net: Map<string, { rx: number; tx: number }>;
}

function sections(text: string): (name: string) => string[] {
  const map = new Map<string, string[]>();
  let current: string[] = [];
  for (const line of text.split('\n')) {
    if (line.startsWith('@@')) map.set(line.slice(2).trim(), (current = []));
    else if (line.trim()) current.push(line);
  }
  return (name) => map.get(name) ?? [];
}

const round = (n: number, digits = 1) => Number(n.toFixed(digits));
const numberOrNull = (text: string | undefined) => (text !== undefined && /^\s*-?\d+(\.\d+)?\s*$/.test(text) ? Number(text) : null);

export function parseThrottled(text: string): ThrottleFlags | null {
  const hex = /throttled=(0x[0-9a-fA-F]+)/.exec(text)?.[1];
  if (!hex) return null;
  const bits = Number.parseInt(hex, 16);
  const has = (bit: number) => (bits & (1 << bit)) !== 0;
  return {
    hex,
    underVoltage: has(0),
    freqCapped: has(1),
    throttled: has(2),
    softTempLimit: has(3),
    occurredSinceBoot: (bits & 0xf0000) !== 0
  };
}

const CPU_ZONES = /^(cpu|x86_pkg|soc|bcm2)/i;

export function parseTelemetry(text: string, previous: Counters | null, now = Date.now()): { telemetry: Telemetry; counters: Counters } {
  const get = sections(text);
  const first = (name: string) => get(name)[0];

  const cpu = get('stat').map((line) => {
    // user nice system idle iowait irq softirq steal. Guest time is already part of user time.
    const v = line.trim().split(/\s+/).slice(1, 9).map(Number);
    const total = v.reduce((a, b) => a + b, 0);
    return { total, busy: total - (v[3] ?? 0) - (v[4] ?? 0) };
  });
  const usage = cpu.map((c, i) => {
    const before = previous?.cpu[i];
    const elapsed = before ? c.total - before.total : 0;
    if (!before || elapsed <= 0) return null;
    return round(Math.min(100, Math.max(0, ((c.busy - before.busy) / elapsed) * 100)));
  });

  const net = new Map<string, { rx: number; tx: number }>();
  for (const line of get('netdev')) {
    const match = /^\s*([^:\s]+):\s*(.*)$/.exec(line);
    if (!match) continue;
    const v = (match[2] as string).trim().split(/\s+/).map(Number);
    net.set(match[1] as string, { rx: v[0] ?? 0, tx: v[8] ?? 0 });
  }
  const seconds = previous ? (now - previous.at) / 1000 : 0;
  const rate = (name: string, key: 'rx' | 'tx') => {
    const before = previous?.net.get(name);
    const after = net.get(name);
    // Counters restart at zero when an interface comes back up.
    if (!before || !after || seconds <= 0 || after[key] < before[key]) return null;
    return round((after[key] - before[key]) / 1024 / seconds);
  };

  const addresses = new Map<string, string>();
  for (const line of get('addr')) {
    const m = /^\d+:\s+(\S+)\s+inet6?\s+([^/\s]+)/.exec(line);
    // The IPv4 address comes first, so keep the first one seen.
    if (m && !addresses.has(m[1] as string)) addresses.set(m[1] as string, m[2] as string);
  }
  const wifi = new Map<string, number>();
  for (const line of get('wifi')) {
    const m = /^\s*(\S+):\s+\S+\s+\S+\s+(-?\d+)/.exec(line);
    if (m && Number(m[2]) < 0) wifi.set(m[1] as string, Number(m[2]));
  }

  const mem = new Map(get('mem').map((l) => [l.split(':')[0] as string, Number(/(\d+)/.exec(l.split(':')[1] ?? '')?.[1] ?? 0) / 1024]));
  const m = (key: string) => mem.get(key) ?? 0;
  const total = m('MemTotal');
  const used = Math.max(0, total - (mem.get('MemAvailable') ?? m('MemFree')));

  const zones = get('temp').flatMap((l) => {
    const match = /^(.*?)\s(-?\d+)$/.exec(l.trim());
    return match ? [{ type: match[1] as string, temp: Number(match[2]) / 1000 }] : [];
  });
  const zone = zones.find((z) => CPU_ZONES.test(z.type)) ?? zones[0];
  const load = (first('load') ?? '').split(' ').map(Number);
  const freq = numberOrNull(first('freq'));

  return {
    counters: { at: now, cpu, net },
    telemetry: {
      timestamp: now,
      uptimeSeconds: Math.floor(Number((first('uptime') ?? '0').split(' ')[0])),
      cpu: {
        usagePercent: usage[0] ?? null,
        cores: usage.slice(1),
        freqMhz: freq === null ? null : Math.round(freq / 1000),
        governor: first('governor')?.trim() || null,
        loadAvg: [load[0] || 0, load[1] || 0, load[2] || 0]
      },
      thermal: {
        tempC: zone ? round(zone.temp) : null,
        fanRpm: numberOrNull(first('fan')),
        throttle: parseThrottled(first('throttled') ?? '')
      },
      memory: {
        totalMb: Math.round(total),
        usedMb: Math.round(used),
        cachedMb: Math.round(m('Cached') + m('Buffers') + m('SReclaimable')),
        swapTotalMb: Math.round(m('SwapTotal')),
        swapUsedMb: Math.round(m('SwapTotal') - m('SwapFree')),
        usagePercent: total ? round((used / total) * 100) : 0
      },
      disks: get('disks').flatMap((line) => {
        const d = /^(\S+)\s+(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)%\s+(.+)$/.exec(line.trim());
        if (!d) return [];
        const mb = (kb: string | undefined) => Math.round(Number(kb) / 1024);
        return [{ device: d[1] as string, fstype: d[2] as string, totalMb: mb(d[3]), usedMb: mb(d[4]), usagePercent: Number(d[6]), mount: d[7] as string }];
      }),
      network: [...net.keys()]
        .filter((name) => name !== 'lo')
        .map((name) => ({
          name,
          ip: addresses.get(name) ?? '',
          rxKbps: rate(name, 'rx'),
          txKbps: rate(name, 'tx'),
          signalDbm: wifi.get(name) ?? null
        }))
    }
  };
}
