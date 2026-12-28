import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Telemetry } from '@shared/types';
import { testApi, until } from '../helpers';
import { root, signIn } from './setup';

let t: ReturnType<typeof testApi>;
let s: string; // signed in with a password that sudo also needs
let k: string; // signed in with a key, sudo needs no password
beforeAll(async () => ({ t, s, k } = await signIn()));
afterAll(() => t.api.dispose());

describe('Pi controls', () => {
  it('streams telemetry with rates from the second reading', async () => {
    const seen: Telemetry[] = [];
    const off = t.on('telemetry:data', (d) => void (d.sessionId === s && seen.push(d.telemetry)));
    await t.call('telemetry:subscribe', { sessionId: s });
    await until(() => seen.length >= 2);
    await t.call('telemetry:unsubscribe', { sessionId: s });
    off();
    const [first, second] = seen as [Telemetry, Telemetry];
    expect(first.cpu.usagePercent).toBeNull();
    expect(second.cpu.usagePercent).toBeGreaterThanOrEqual(0);
    expect(second.cpu.cores.length).toBe(Number(root('nproc')));
    expect(second.memory.totalMb).toBeGreaterThan(100);
    expect(second.thermal.throttle).toMatchObject({ underVoltage: true, throttled: true });
  });

  it('changes pins only the way it was asked to', async () => {
    root('rm -f /tmp/pipulse-pins');
    const before = await t.call('gpio:get', { sessionId: s });
    expect(before).toMatchObject({ tool: 'pinctrl' });
    expect(before.pins).toHaveLength(26);
    await expect(t.call('gpio:set', { sessionId: s, changes: [{ bcm: 17, level: 0 }, { bcm: 2, level: 0 }] })).rejects.toThrow(/GPIO 2 is not an output/);
    expect((await t.call('gpio:get', { sessionId: s })).pins).toEqual(before.pins);
    const after = await t.call('gpio:set', { sessionId: s, changes: [{ bcm: 22, mode: 'out', level: 1 }, { bcm: 23, pull: 'up' }] });
    expect(after.pins.find((p) => p.bcm === 22)).toMatchObject({ mode: 'out', level: 1 });
    expect(after.pins.find((p) => p.bcm === 23)).toMatchObject({ mode: 'in', pull: 'up' });
    expect(after.pins.filter((p) => p.bcm !== 22 && p.bcm !== 23)).toEqual(before.pins.filter((p) => p.bcm !== 22 && p.bcm !== 23));
  });

  it('switches a pin off, and says when the device can not do that', async () => {
    root('rm -f /tmp/pipulse-pins');
    const set = () => t.call('gpio:set', { sessionId: s, changes: [{ bcm: 17, mode: 'off' as const }] });
    expect((await set()).pins.find((p) => p.bcm === 17)).toMatchObject({ mode: 'off', level: null });
    // Older models fall back to input.
    root("cp /usr/local/bin/pinctrl /tmp/pinctrl.keep; sed -i 's/ip|op|no) mode=$a/no) mode=ip ;; ip|op) mode=$a/' /usr/local/bin/pinctrl");
    try {
      await expect(set()).rejects.toThrow(/did not switch off/);
    } finally {
      root('install -m 755 /tmp/pinctrl.keep /usr/local/bin/pinctrl; rm -f /tmp/pipulse-pins /tmp/pinctrl.keep');
    }
  });

  it('lists and stops processes, using root only when needed', async () => {
    // Without the redirect, the test would wait for these to end.
    root('(sleep 987 & sleep 986 &) >/dev/null 2>&1');
    const list = await t.call('processes:list', { sessionId: s });
    const mine = list.filter((p) => /^sleep 98[67]$/.test(p.command));
    expect(mine).toHaveLength(2);
    await t.call('processes:kill', { sessionId: s, pid: mine[0]?.pid as number, signal: 'TERM' });
    await until(async () => (await t.call('processes:list', { sessionId: s })).filter((p) => /^sleep 98[67]$/.test(p.command) && !p.state.startsWith('Z')).length === 1);
    await expect(t.call('processes:kill', { sessionId: s, pid: 4_000_000, signal: 'TERM' })).rejects.toThrow(/already ended/);
    root('pkill -f "sleep 98[67]"');
  });

  it('keeps blank lines and comments in the schedule and refuses to overwrite a newer one', async () => {
    root('crontab -r -u pitest || true');
    expect(await t.call('cron:get', { sessionId: s })).toBe('');
    const text = '# mine\n\n0 4 * * * echo "a  b" # keep\n\n';
    expect(await t.call('cron:set', { sessionId: s, text, expected: '' })).toBe(text);
    await expect(t.call('cron:set', { sessionId: s, text: '', expected: 'other' })).rejects.toMatchObject({ code: 'conflict' });
    await expect(t.call('cron:set', { sessionId: s, text: 'not a schedule', expected: text })).rejects.toThrow(/cron did not accept/);
    expect(await t.call('cron:get', { sessionId: s })).toBe(text);
    expect(await t.call('cron:set', { sessionId: s, text: '@daily true', expected: text })).toBe('@daily true\n');
  });

  it.skipIf(!existsSync('/usr/local/bin/raspi-config'))('reads and changes switches through the real raspi-config', async () => {
    const before = await t.call('piconfig:get', { sessionId: s });
    expect(before).toMatchObject({ spi: true, i2c: false, onewire: false, camera: true, fan: false });
    const after = await t.call('piconfig:set', { sessionId: s, key: 'onewire', enabled: true });
    expect(after).toEqual({ ...before, onewire: true });
    expect(readFileSync('/boot/firmware/config.txt', 'utf8')).toMatch(/^dtoverlay=w1-gpio$/m);
    await t.call('piconfig:set', { sessionId: k, key: 'camera', enabled: false });
    expect(await t.call('piconfig:set', { sessionId: s, key: 'onewire', enabled: false })).toEqual({ ...before, camera: false });
    await t.call('piconfig:set', { sessionId: s, key: 'camera', enabled: true });
  });

  it('shows interfaces, open ports and their programs', async () => {
    const n = await t.call('network:get', { sessionId: s });
    expect(n.interfaces.some((i) => i.name === 'lo' && i.addresses.includes('127.0.0.1/8'))).toBe(true);
    expect(n.sockets).toContainEqual(expect.objectContaining({ proto: 'tcp', address: '127.0.0.1', port: 2222, process: 'sshd' }));
  });

  it('opens and closes a tunnel', async () => {
    const server = http.createServer((_q, r) => r.end('through the tunnel')).listen(0, '127.0.0.1');
    await until(() => server.listening);
    const remotePort = (server.address() as net.AddressInfo).port;
    const tunnel = await t.call('tunnels:create', { sessionId: s, label: '', localPort: 0, remoteHost: '127.0.0.1', remotePort });
    expect(await (await fetch(`http://127.0.0.1:${tunnel.localPort}`)).text()).toBe('through the tunnel');
    await expect(t.call('tunnels:create', { sessionId: s, label: '', localPort: tunnel.localPort, remoteHost: '127.0.0.1', remotePort })).rejects.toThrow(/already in use/);
    await t.call('tunnels:remove', { sessionId: s, id: tunnel.id });
    await expect(fetch(`http://127.0.0.1:${tunnel.localPort}`)).rejects.toThrow();
    server.close();
  });

  it('scans ports, pings and copes without Tailscale', async () => {
    const [scan, ping, tailscale] = await Promise.all([
      t.call('portscan:run', { sessionId: s, target: '127.0.0.1', mode: 'quick' }),
      t.call('tailscale:ping', { sessionId: s, target: '127.0.0.1' }),
      t.call('tailscale:status', { sessionId: s })
    ]);
    expect(scan).toMatchObject({ source: 'nmap', target: '127.0.0.1' });
    expect(scan.output).toMatch(/Nmap done/);
    expect(typeof ping.reachable).toBe('boolean');
    expect(tailscale.installed).toBe(false);
  });
});
