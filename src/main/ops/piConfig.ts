import { AppError } from '@shared/errors';
import type { PiConfig, PiConfigKey } from '@shared/types';
import { expectOk, type SshConnection } from '../ssh/connection';

/** raspi-config function names, newest first. Older releases call the serial switch "serial". */
const FUNCTIONS: Record<PiConfigKey, string[]> = {
  ssh: ['ssh'],
  i2c: ['i2c'],
  spi: ['spi'],
  serial: ['serial_hw', 'serial'],
  onewire: ['onewire'],
  camera: ['camera'],
  vnc: ['vnc'],
  fan: ['fan']
};
const KEYS = Object.keys(FUNCTIONS) as PiConfigKey[];

const findTool = 'tool=$(command -v raspi-config) || exit 9';
const pick = (key: PiConfigKey) => `for f in ${FUNCTIONS[key].join(' ')} ""; do [ -n "$f" ] && grep -q "^get_$f()" "$tool" && grep -q "^do_$f()" "$tool" && break; done`;

export async function getPiConfig(ssh: SshConnection): Promise<PiConfig> {
  // raspi-config answers 0 for "on" and 1 for "off".
  const script = `${findTool}; ${KEYS.map((k) => `${pick(k)}; if [ -n "$f" ]; then echo "${k}=$("$tool" nonint get_$f 2>/dev/null)"; fi`).join('; ')}; true`;
  const result = await ssh.sudoIfReady(script);
  if (result.exitCode === 9) throw new AppError('error', 'raspi-config is not installed on this device. These switches only work on Raspberry Pi OS.');
  expectOk(result, 'The settings could not be read');
  const value = (key: PiConfigKey) => new RegExp(`^${key}=([01])$`, 'm').exec(result.stdout)?.[1];
  return Object.fromEntries(KEYS.map((k) => [k, value(k) === undefined ? null : value(k) === '0'])) as PiConfig;
}

export async function setPiConfig(ssh: SshConnection, key: PiConfigKey, enabled: boolean): Promise<PiConfig> {
  const script = `${findTool}; ${pick(key)}; [ -n "$f" ] || exit 8; "$tool" nonint do_$f ${enabled ? 0 : 1}`;
  const result = await ssh.sudo(script, { timeoutMs: 180_000 });
  if (result.exitCode === 9) throw new AppError('error', 'raspi-config is not installed on this device.');
  if (result.exitCode === 8) throw new AppError('error', 'This Raspberry Pi OS version does not have that switch.');
  const config = await getPiConfig(ssh);
  // Some raspi-config functions end with a failed test even though they worked, so trust the setting itself.
  if (config[key] !== enabled) {
    expectOk(result, 'raspi-config could not change that setting');
    throw new AppError('error', 'raspi-config ran, but the setting did not change.');
  }
  return config;
}
