import { afterAll, beforeAll, expect, it } from 'vitest';
import type { PiConfig, Telemetry } from '@shared/types';
import { testApi, until } from '../helpers';

/**
 * Checks a real Raspberry Pi. It only reads, apart from one folder in /tmp that it deletes again.
 *
 *   PIPULSE_HOST=192.168.1.20 PIPULSE_USER=pi PIPULSE_PASSWORD=... npm run check:device
 *
 * Use PIPULSE_KEY (and PIPULSE_PASSPHRASE) instead of the password to sign in with a key file.
 * Set PIPULSE_GPIO_PIN=17 to also switch that pin. Only do so if nothing is connected to it.
 */
const env = process.env;
const pin = Number(env.PIPULSE_GPIO_PIN);
const t = testApi();
let sessionId: string;

beforeAll(async () => {
  if (!env.PIPULSE_HOST || !env.PIPULSE_USER) throw new Error('Set PIPULSE_HOST and PIPULSE_USER first. The top of tests/device/device.test.ts explains how.');
  const profile = await t.call('profiles:save', {
    name: 'Device check',
    host: env.PIPULSE_HOST,
    port: Number(env.PIPULSE_PORT ?? 22),
    username: env.PIPULSE_USER,
    authType: env.PIPULSE_KEY ? 'key' : 'password',
    osType: 'raspberry-pi',
    via: 'lan',
    privateKeyPath: env.PIPULSE_KEY ?? '',
    defaultRemotePath: '',
    color: '#ff2a6d',
    password: env.PIPULSE_PASSWORD ?? '',
    passphrase: env.PIPULSE_PASSPHRASE ?? ''
  });
  let result = await t.call('sessions:connect', { profileId: profile.id });
  if (result.status === 'unknown-host') {
    console.log(`Host key: ${result.fingerprint}`);
    result = await t.call('sessions:connect', { profileId: profile.id, acceptFingerprint: result.fingerprint });
  }
  if (result.status !== 'connected') throw new Error(`Could not connect: ${result.status}`);
  sessionId = result.session.id;
  console.log(result.session);
});
afterAll(() => t.api.dispose());

it('reads temperature, throttling, memory and disks', async () => {
  const seen: Telemetry[] = [];
  const off = t.on('telemetry:data', (d) => void seen.push(d.telemetry));
  await t.call('telemetry:subscribe', { sessionId });
  await until(() => seen.length >= 2, 20_000);
  await t.call('telemetry:unsubscribe', { sessionId });
  off();
  const last = seen.at(-1) as Telemetry;
  console.log(JSON.stringify(last, null, 1));
  expect(last.thermal.tempC).toBeGreaterThan(0);
  expect(last.thermal.throttle).not.toBeNull();
  expect(last.cpu.usagePercent).not.toBeNull();
  expect(last.cpu.freqMhz).toBeGreaterThan(0);
  expect(last.memory.totalMb).toBeGreaterThan(0);
  expect(last.disks.some((d) => d.mount === '/')).toBe(true);
});

it('reads all 26 GPIO pins', async () => {
  const gpio = await t.call('gpio:get', { sessionId });
  console.log(gpio.tool, gpio.pins.map((p) => `${p.bcm}:${p.mode}:${p.level}:${p.pull}`).join(' '));
  expect(gpio.tool).not.toBeNull();
  expect(gpio.pins).toHaveLength(26);
});

it('reads the raspi-config switches', async () => {
  const config = await t.call('piconfig:get', { sessionId });
  console.log(config);
  // We are signed in over SSH, so that switch must read as on.
  expect(config.ssh).toBe(true);
  for (const key of ['i2c', 'spi', 'serial', 'onewire'] satisfies (keyof PiConfig)[]) expect(config[key]).not.toBeNull();
});

it('lists processes, services, logs, the schedule and the network', async () => {
  expect((await t.call('processes:list', { sessionId })).length).toBeGreaterThan(5);
  const services = await t.call('services:list', { sessionId });
  expect(services.some((s) => /^sshd?(\.service)?$/.test(s.unit))).toBe(true);
  await t.call('services:logs', { sessionId, unit: 'ssh.service' });
  expect(typeof (await t.call('cron:get', { sessionId }))).toBe('string');
  console.log(await t.call('network:get', { sessionId }));
  console.log(await t.call('tailscale:status', { sessionId }));
});

it('writes, reads and deletes a file', async () => {
  const name = `pipulse-check-${Date.now()}`;
  await t.call('remote:mkdir', { sessionId, dir: '/tmp', name });
  const path = `/tmp/${name}/note.txt`;
  await t.call('remote:write', { sessionId, path, content: 'żółć ✓\n', sudo: false, expectedMs: null });
  expect((await t.call('remote:read', { sessionId, path, sudo: false })).content).toBe('żółć ✓\n');
  await t.call('remote:delete', { sessionId, paths: [`/tmp/${name}`] });
  await expect(t.call('remote:list', { sessionId, path: `/tmp/${name}` })).rejects.toThrow();
});

it('opens a terminal', async () => {
  let text = '';
  const off = t.on('term:data', (d) => void (text += d.data));
  await t.call('term:open', { sessionId, termId: 'check', cols: 80, rows: 24 });
  await t.call('term:write', { termId: 'check', data: 'echo works-$((40+2))\n' });
  await until(() => text.includes('works-42'));
  off();
  await t.call('term:close', { termId: 'check' });
});

it.skipIf(!pin)('switches one GPIO pin and puts it back', async () => {
  const find = (s: { pins: { bcm: number }[] }) => s.pins.find((p) => p.bcm === pin);
  expect(find(await t.call('gpio:get', { sessionId })), 'the pin must start as an input').toMatchObject({ mode: 'in' });
  try {
    for (const level of [1, 0] as const) {
      expect(find(await t.call('gpio:set', { sessionId, changes: [{ bcm: pin, mode: 'out', level }] }))).toMatchObject({ mode: 'out', level });
    }
  } finally {
    await t.call('gpio:set', { sessionId, changes: [{ bcm: pin, mode: 'in' }] });
  }
});
