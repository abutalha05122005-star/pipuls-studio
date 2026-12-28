import { AppError } from '@shared/errors';
import type { GpioPin, GpioPull, GpioState } from '@shared/types';
import { expectOk, type SshConnection } from '../ssh/connection';

export interface GpioChange {
  bcm: number;
  /** "off" disconnects the pin from everything, which only pinctrl on a Raspberry Pi 5 can do. */
  mode?: 'in' | 'out' | 'off' | undefined;
  level?: 0 | 1 | undefined;
  pull?: GpioPull | undefined;
}

const PULLS: Record<string, GpioPull> = { pu: 'up', pd: 'down', pn: 'none', UP: 'up', DOWN: 'down', NONE: 'none' };
const MODES: Record<string, string> = { ip: 'in', op: 'out', no: 'off', INPUT: 'in', OUTPUT: 'out' };

/** Example: "17: op dh pd | hi // GPIO17 = output" */
function parsePinctrl(line: string): GpioPin | null {
  const m = /^\s*(\d+):\s+(\S+)\s+(?:(d[hl]|--)\s+)?(pu|pd|pn|--)\s+\|\s+(hi|lo|--)\s+\/\/\s*(.*)$/.exec(line);
  if (!m) return null;
  return {
    bcm: Number(m[1]),
    mode: MODES[m[2] as string] ?? (m[2] as string),
    level: m[5] === 'hi' ? 1 : m[5] === 'lo' ? 0 : null,
    pull: PULLS[m[4] as string] ?? null,
    func: (m[6] as string).split(' = ').pop()?.trim() ?? ''
  };
}

/** Example: "GPIO 17: level=0 fsel=1 func=OUTPUT pull=DOWN" */
function parseRaspiGpio(line: string): GpioPin | null {
  const m = /^GPIO (\d+): level=(\d)(?: fsel=\d)?(?: alt=(\d))? func=(\S+)(?: pull=(\S+))?/.exec(line);
  if (!m) return null;
  const func = m[4] as string;
  return {
    bcm: Number(m[1]),
    mode: m[3] !== undefined ? `a${m[3]}` : (MODES[func] ?? func.toLowerCase()),
    level: m[2] === '1' ? 1 : 0,
    pull: PULLS[m[5] ?? ''] ?? null,
    func: func.toLowerCase()
  };
}

export function parseGpio(text: string): GpioState {
  const [head = '', ...lines] = text.split('\n');
  const tool = head.trim() === 'pinctrl' ? 'pinctrl' : head.trim() === 'raspi-gpio' ? 'raspi-gpio' : null;
  const parse = tool === 'pinctrl' ? parsePinctrl : parseRaspiGpio;
  return { tool, pins: tool ? lines.map(parse).filter((p): p is GpioPin => p !== null && p.bcm >= 2 && p.bcm <= 27) : [] };
}

const READ = `
for t in pinctrl raspi-gpio; do
  if command -v $t >/dev/null; then echo $t; $t get 2-27; exit $?; fi
done
echo none`;

export async function getGpio(ssh: SshConnection): Promise<GpioState> {
  let result = await ssh.sh(READ);
  if (result.exitCode !== 0 || (result.stdout.split('\n')[0] !== 'none' && parseGpio(result.stdout).pins.length === 0)) {
    // Outside the gpio group, reading the pins needs root.
    result = expectOk(await ssh.sudo(READ), 'The pins could not be read');
  }
  return parseGpio(result.stdout);
}

export function gpioArguments(change: GpioChange): string {
  const args: string[] = [];
  if (change.mode) args.push({ in: 'ip', out: 'op', off: 'no' }[change.mode]);
  if (change.pull) args.push({ up: 'pu', down: 'pd', none: 'pn' }[change.pull]);
  if (change.level !== undefined) args.push(change.level ? 'dh' : 'dl');
  return args.join(' ');
}

export async function setGpio(ssh: SshConnection, changes: GpioChange[]): Promise<GpioState> {
  const before = await getGpio(ssh);
  if (!before.tool) throw new AppError('error', 'This device has no GPIO tool. PiPulse needs pinctrl or raspi-gpio, which come with Raspberry Pi OS.');
  const commands: string[] = [];
  for (const change of changes) {
    const args = gpioArguments(change);
    if (!args) continue;
    const pin = before.pins.find((p) => p.bcm === change.bcm);
    // Only outputs can be driven. Checking the real state here protects pins that something else is using.
    if (change.level !== undefined && (change.mode ?? pin?.mode) !== 'out') {
      throw new AppError('invalid', `GPIO ${change.bcm} is not an output, so its level can’t be set. Switch it to output first.`);
    }
    if (change.mode === 'off' && before.tool !== 'pinctrl') throw new AppError('invalid', 'This device can’t switch a pin off. Set it to input instead.');
    commands.push(`${before.tool} set ${change.bcm} ${args}`);
  }
  if (commands.length) {
    const script = commands.join(' && ');
    const result = await ssh.sh(script);
    if (result.exitCode !== 0 || /permission|must be root|failed|error/i.test(result.stdout + result.stderr)) {
      expectOk(await ssh.sudo(script), 'The pin could not be changed');
    }
  }
  const after = await getGpio(ssh);
  const stuck = changes.find((c) => c.mode === 'off' && after.pins.some((p) => p.bcm === c.bcm && p.mode !== 'off'));
  if (stuck) throw new AppError('error', `GPIO ${stuck.bcm} did not switch off. Older Raspberry Pi models can’t do that. Set it to input instead.`);
  return after;
}
