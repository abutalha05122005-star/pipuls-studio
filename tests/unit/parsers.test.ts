import { describe, expect, it } from 'vitest';
import { classify, neighbours, parseArp } from '../../src/main/discovery/scan';
import { isProtected } from '../../src/main/files/remote';
import { safeLocalName, uniqueName } from '../../src/main/files/transfers';
import { gpioArguments, parseGpio } from '../../src/main/ops/gpio';
import { parseNmap, parsePing, parseSockets, parseTailscale } from '../../src/main/ops/network';
import { parseProcesses, parseServices } from '../../src/main/ops/system';
import { parseTelemetry, parseThrottled } from '../../src/main/ops/telemetry';
import { quote, usesSudo } from '../../src/main/ssh/shell';
import { contract } from '@shared/contract';
import { asRoot } from '@shared/shell';
import { HEADER } from '@shared/pinout';
import { decodeText } from '@shared/text';

const sample = (idle: number, rx: number) => `@@stat
cpu  100 0 100 ${idle} 0 0 0 0 0 0
cpu0 100 0 100 ${idle} 0 0 0 0 0 0
@@uptime
93784.12 300000.00
@@load
0.52 0.40 0.31 1/200 1234
@@mem
MemTotal:        8000000 kB
MemFree:         1000000 kB
MemAvailable:    6000000 kB
Buffers:          100000 kB
Cached:          3000000 kB
SwapTotal:        204800 kB
SwapFree:         102400 kB
@@temp
rp1_adc 51234
cpu-thermal 48300
@@throttled
throttled=0x50005
@@fan
2150
@@freq
2400000
@@governor
ondemand
@@disks
Filesystem     Type 1024-blocks     Used Available Capacity Mounted on
/dev/mmcblk0p2 ext4    61234567 15308641  43000000      27% /
/dev/sda1      ext4    10485760  5242880   5242880      50% /mnt/my disk
@@netdev
Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo:  999 1 0 0 0 0 0 0 999 1 0 0 0 0 0 0
 wlan0: ${rx} 10 0 0 0 0 0 0 2048 10 0 0 0 0 0 0
@@addr
1: lo    inet 127.0.0.1/8 scope host lo
3: wlan0    inet 192.168.1.20/24 brd 192.168.1.255 scope global wlan0
3: wlan0    inet6 fe80::1/64 scope link
@@wifi
Inter-| sta-|   Quality        |   Discarded packets
 face | tus | link level noise |  nwid
 wlan0: 0000   58.  -52.  -256        0      0      0
`;

describe('telemetry', () => {
  it('shows no rate until there are two readings', () => {
    const { telemetry: t, counters } = parseTelemetry(sample(800, 1024), null, 1000);
    expect(t.cpu.usagePercent).toBeNull();
    expect(t.network).toEqual([{ name: 'wlan0', ip: '192.168.1.20', rxKbps: null, txKbps: null, signalDbm: -52 }]);
    expect(t).toMatchObject({
      uptimeSeconds: 93784,
      cpu: { freqMhz: 2400, governor: 'ondemand', loadAvg: [0.52, 0.4, 0.31] },
      thermal: { tempC: 48.3, fanRpm: 2150 },
      memory: { totalMb: 7813, usedMb: 1953, usagePercent: 25, swapTotalMb: 200, swapUsedMb: 100 }
    });
    expect(t.disks.map((d) => d.mount)).toEqual(['/', '/mnt/my disk']);
    // Small disks keep their exact size.
    expect(t.disks[1]).toMatchObject({ totalMb: 10240, usedMb: 5120 });

    const second = sample(860, 1024 + 20480).replaceAll('100 0 100', '120 0 120');
    const next = parseTelemetry(second, counters, 3000).telemetry;
    expect(next.cpu.usagePercent).toBe(40);
    expect(next.cpu.cores).toEqual([40]);
    expect(next.network[0]).toMatchObject({ rxKbps: 10, txKbps: 0 });
  });

  it('copes with a machine that has none of the sensors', () => {
    const t = parseTelemetry('@@stat\n@@temp\n@@throttled\n@@fan\n', null).telemetry;
    expect(t.thermal).toEqual({ tempC: null, fanRpm: null, throttle: null });
    expect(t.cpu.freqMhz).toBeNull();
  });

  it('separates current throttling from earlier throttling', () => {
    expect(parseThrottled('throttled=0x0')).toMatchObject({ underVoltage: false, occurredSinceBoot: false });
    expect(parseThrottled('throttled=0x50000')).toMatchObject({ underVoltage: false, throttled: false, occurredSinceBoot: true });
    expect(parseThrottled('throttled=0x50005')).toMatchObject({ underVoltage: true, freqCapped: false, throttled: true });
    expect(parseThrottled('VCHI initialization failed')).toBeNull();
  });
});

describe('GPIO', () => {
  it('reads pinctrl output', () => {
    const { tool, pins } = parseGpio('pinctrl\n 2: a0    pu | hi // GPIO2 = SDA1\n 4: no    pd | -- // GPIO4 = none\n17: op dh pn | hi // GPIO17 = output\n27: ip    pd | lo // GPIO27 = input\n');
    expect(tool).toBe('pinctrl');
    expect(pins).toEqual([
      { bcm: 2, mode: 'a0', level: 1, pull: 'up', func: 'SDA1' },
      { bcm: 4, mode: 'off', level: null, pull: 'down', func: 'none' },
      { bcm: 17, mode: 'out', level: 1, pull: 'none', func: 'output' },
      { bcm: 27, mode: 'in', level: 0, pull: 'down', func: 'input' }
    ]);
  });
  it('reads raspi-gpio output, with and without a pull', () => {
    const { pins } = parseGpio('raspi-gpio\nGPIO 2: level=1 fsel=4 alt=0 func=SDA1 pull=UP\nGPIO 17: level=0 fsel=1 func=OUTPUT\n');
    expect(pins).toEqual([
      { bcm: 2, mode: 'a0', level: 1, pull: 'up', func: 'sda1' },
      { bcm: 17, mode: 'out', level: 0, pull: null, func: 'output' }
    ]);
  });
  it('reports a machine without pins', () => expect(parseGpio('none\n')).toEqual({ tool: null, pins: [] }));
  it('can switch a pin off', () => expect(gpioArguments({ bcm: 4, mode: 'off' })).toBe('no'));
  it('sets the direction before the level', () => expect(gpioArguments({ bcm: 4, level: 1, mode: 'out', pull: 'none' })).toBe('op pn dh'));
  it('has 40 pins with 28 distinct GPIO numbers', () => {
    expect(HEADER.map((p) => p.pin)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
    expect(new Set(HEADER.filter((p) => p.bcm !== null).map((p) => p.bcm)).size).toBe(28);
  });
});

describe('system lists', () => {
  it('reads processes, including kernel threads and arguments', () => {
    const list = parseProcesses('    1 root      0.1  0.2 12288 Ss   00:00:03 /sbin/init splash\n   45 root      0.0  0.0     0 I<   00:00:00 [kworker/0:1-events]\n  900 www-data  1.5  2.0 40960 S    00:01:00 nginx: worker process\n');
    expect(list.map((p) => [p.pid, p.name, p.rssMb])).toEqual([[1, 'init', 12], [45, '[kworker/0:1-events]', 0], [900, 'nginx', 40]]);
  });
  it('joins running units with their start-up setting', () => {
    const list = parseServices(
      '  ssh.service loaded active running OpenBSD Secure Shell server\n● bad.service loaded failed failed Broken thing\ngone.service not-found inactive dead gone.service\ngetty@tty1.service loaded active running Getty on tty1',
      'ssh.service enabled enabled\nbad.service disabled enabled\noff.service disabled enabled\ngetty@.service enabled enabled\ndbus-org.x.service alias -'
    );
    expect(list.map((s) => `${s.unit} ${s.active} ${s.enabled}`)).toEqual(['bad.service failed disabled', 'getty@tty1.service active unknown', 'off.service inactive disabled', 'ssh.service active enabled']);
  });
});

describe('network', () => {
  it('reads open ports', () => {
    expect(
      parseSockets('tcp   LISTEN 0      128          0.0.0.0:22        0.0.0.0:*    users:(("sshd",pid=700,fd=3))\ntcp LISTEN 0 128 [::]:22 [::]:*\nudp   UNCONN 0      0      127.0.0.1%lo:53   0.0.0.0:*')
    ).toEqual([
      { proto: 'tcp', address: '0.0.0.0', port: 22, process: 'sshd', pid: 700 },
      { proto: 'tcp', address: '[::]', port: 22, process: null, pid: null },
      { proto: 'udp', address: '127.0.0.1%lo', port: 53, process: null, pid: null }
    ]);
  });
  it('reads Tailscale status', () => {
    const json = JSON.stringify({
      BackendState: 'Running',
      Self: { HostName: 'pi', DNSName: 'pi.tail1.ts.net.', TailscaleIPs: ['100.64.0.1'], Online: true, OS: 'linux' },
      Peer: { a: { HostName: 'nas', Online: false }, b: { HostName: 'laptop', Online: true, TailscaleIPs: ['100.64.0.2'], Relay: 'sin', Active: true, CurAddr: '' } }
    });
    const s = parseTailscale(json, true);
    expect(s.self?.dnsName).toBe('pi.tail1.ts.net');
    expect(s.peers.map((p) => [p.hostname, p.path])).toEqual([['laptop', 'relay sin'], ['nas', '']]);
    expect(parseTailscale('{"BackendState":"Stopped"}', null)).toMatchObject({ running: false, self: null, peers: [] });
  });
  it('reads both kinds of ping', () => {
    expect(parsePing('pong from nas (100.64.0.2) via DERP(sin) in 84ms')).toMatchObject({ reachable: true, latencyMs: 84, path: 'relay sin' });
    expect(parsePing('pong from nas (100.64.0.2) via 192.168.1.4:41641 in 3ms')).toMatchObject({ latencyMs: 3, path: 'direct' });
    expect(parsePing('64 bytes from 1.1.1.1: icmp_seq=1 ttl=57 time=12.4 ms')).toMatchObject({ reachable: true, latencyMs: 12.4 });
    expect(parsePing('1 packets transmitted, 0 received')).toMatchObject({ reachable: false, latencyMs: null });
  });
  it('reads nmap results', () => {
    expect(parseNmap('PORT     STATE SERVICE VERSION\n22/tcp   open  ssh     OpenSSH 9.2p1 Debian\n80/tcp   open  http\n443/tcp closed https')).toEqual([
      { port: 22, protocol: 'tcp', service: 'ssh', version: 'OpenSSH 9.2p1 Debian' },
      { port: 80, protocol: 'tcp', service: 'http', version: '' }
    ]);
  });
});

describe('finding devices', () => {
  it('lists the addresses on the same network', () => {
    const list = neighbours('192.168.1.20', '255.255.255.0');
    expect(list).toHaveLength(253);
    expect(list).toContain('192.168.1.254');
    expect(list).not.toContain('192.168.1.20');
    // Some home routers use a network of 1,022 addresses.
    const large = neighbours('192.168.4.55', '255.255.252.0');
    expect([large[0], large.at(-1), large.length]).toEqual(['192.168.4.1', '192.168.7.254', 1021]);
    expect(neighbours('10.4.7.9', '255.0.0.0')[0]).toBe('10.4.4.1');
    expect(neighbours('192.168.1.130', '255.255.255.192')).toHaveLength(61);
  });
  it('reads Windows and Linux ARP tables', () => {
    expect(parseArp('  192.168.1.20          d8-3a-dd-01-02-03     dynamic').get('192.168.1.20')).toBe('d8:3a:dd:01:02:03');
    expect(parseArp('? (192.168.1.9) at dc:a6:32:1:2:3 [ether] on eth0').get('192.168.1.9')).toBe('dc:a6:32:01:02:03');
  });
  it('does not call every Debian machine a Raspberry Pi', () => {
    expect(classify({ mac: '', hostname: 'server', banner: 'SSH-2.0-OpenSSH_9.2p1 Debian-2' }).osType).toBe('linux');
    expect(classify({ mac: '2c:cf:67:00:00:01', hostname: '', banner: '' })).toEqual({ osType: 'raspberry-pi', vendor: 'Raspberry Pi' });
    expect(classify({ mac: '', hostname: 'kali-box', banner: '' }).osType).toBe('kali-linux');
  });
});

describe('file names', () => {
  it('stops a remote name from leaving the chosen Windows folder', () => {
    expect(safeLocalName('..\\..\\evil.exe', true)).toBe('.._.._evil.exe');
    expect(safeLocalName('..', true)).toBe('_');
    expect(safeLocalName('a:b?.txt', true)).toBe('a_b_.txt');
    expect(safeLocalName('con.txt', true)).toBe('_con.txt');
    expect(safeLocalName('name. ', true)).toBe('name__');
    expect(safeLocalName('normal file.tar.gz', true)).toBe('normal file.tar.gz');
  });
  it('keeps files whose names differ only in case', () => {
    const taken = new Set<string>();
    expect(['Read.md', 'read.md', 'READ.md'].map((n) => uniqueName(n, taken))).toEqual(['Read.md', 'read (2).md', 'READ (3).md']);
  });
  it('protects system folders', () => {
    for (const p of ['/', '/etc', '/etc/', '/home', '/home/pi', '/home/pi/', '/home/pi/x/..', '//usr', '/boot/firmware', '/usr/lib']) expect(isProtected(p, '/home/pi'), p).toBe(true);
    for (const p of ['/home/pi/x', '/etc/foo.conf', '/mnt/disk/a', '/home/pi/..x']) expect(isProtected(p, '/home/pi'), p).toBe(false);
  });
  it('refuses to edit files that would not survive a save', () => {
    expect(decodeText(Buffer.from('\ufeffhé\r\n'))).toBe('\ufeffhé\r\n');
    expect(() => decodeText(Buffer.from([0x68, 0, 0x69]))).toThrow(/not a text file/);
    expect(() => decodeText(Buffer.from([0xe9, 0x20]))).toThrow(/not UTF-8/);
  });
});

describe('sudo in front of a command', () => {
  it.each([
    ['id -un', 'sudo id -un'],
    ['  reboot', 'sudo reboot'],
    ['sudo -u pi id', 'sudo -u pi id'],
    ['grep "a|b" f', 'sudo grep "a|b" f'],
    ["find / -name '*.sh' -exec ls {} \\;", "sudo find / -name '*.sh' -exec ls {} \\;"],
    ['a || b', "sudo sh -c 'a || b'"],
    ['echo "$(id)"', `sudo sh -c 'echo "$(id)"'`],
    ["echo 'x' > /etc/y", `sudo sh -c 'echo '\\''x'\\'' > /etc/y'`],
    ['a\nb', "sudo sh -c 'a\nb'"]
  ])('%j', (command, expected) => expect(asRoot(command)).toBe(expected));

  it.each(['sudo x', 'a; sudo x', 'a | sudo tee b', 'if a; then sudo b; fi', '(sudo a)', 'a\nsudo b'])('sees it in %j', (line) => expect(usesSudo(line)).toBe(true));
  it.each(['grep sudo /etc/group', 'man sudo', 'echo pseudo x', 'ls /etc/sudoers'])('does not see it in %j', (line) => expect(usesSudo(line)).toBe(false));
});

describe('requests', () => {
  const bad = (channel: keyof typeof contract, input: unknown) => expect(contract[channel].input.safeParse(input).success).toBe(false);
  it('rejects input that could become a command or a path trick', () => {
    bad('services:action', { sessionId: 's', unit: 'x.service; reboot', action: 'start' });
    bad('services:action', { sessionId: 's', unit: '--root=/x.service', action: 'start' });
    bad('tailscale:ping', { sessionId: 's', target: '-oProxyCommand=x' });
    bad('portscan:run', { sessionId: 's', target: '$(reboot)', mode: 'quick' });
    bad('gpio:set', { sessionId: 's', changes: [{ bcm: 0, level: 1 }] });
    bad('processes:kill', { sessionId: 's', pid: 1, signal: 'KILL' });
    bad('local:rename', { path: 'C:\\a', name: '..\\b' });
    bad('remote:mkdir', { sessionId: 's', dir: '/tmp', name: '../x' });
    bad('app:openExternal', { url: 'file:///C:/Windows/System32/calc.exe' });
    bad('app:openExternal', { url: 'javascript:alert(1)' });
  });
  it('quotes shell arguments', () => expect(quote("it's $(x)")).toBe("'it'\\''s $(x)'"));
});
