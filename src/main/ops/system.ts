import { AppError } from '@shared/errors';
import type { ProcessInfo, ServiceInfo } from '@shared/types';
import { expectOk, quote, type SshConnection } from '../ssh/connection';

export function parseProcesses(text: string): ProcessInfo[] {
  return text.split('\n').flatMap((line) => {
    const m = /^\s*(\d+)\s+(\S+)\s+([\d.]+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.*)$/.exec(line);
    if (!m) return [];
    const command = m[8] as string;
    // Kernel threads look like "[kworker/0:1]" and have no path to shorten.
    const name = command.startsWith('[') ? command : ((command.split(' ')[0] as string).split('/').pop() ?? command).replace(/:$/, '');
    return [
      {
        pid: Number(m[1]),
        user: m[2] as string,
        cpu: Number(m[3]),
        mem: Number(m[4]),
        rssMb: Number((Number(m[5]) / 1024).toFixed(1)),
        state: m[6] as string,
        time: m[7] as string,
        name: name || command,
        command
      }
    ];
  });
}

export async function listProcesses(ssh: SshConnection): Promise<ProcessInfo[]> {
  const result = await ssh.sh('ps -eo pid=,user:32=,pcpu=,pmem=,rss=,stat=,time=,args= --sort=-pcpu');
  return parseProcesses(expectOk(result, 'The process list could not be read').stdout);
}

export async function killProcess(ssh: SshConnection, pid: number, signal: 'TERM' | 'KILL'): Promise<void> {
  const script = `kill -${signal} ${pid}`;
  const result = await ssh.sh(script);
  if (result.exitCode === 0) return;
  if (/no such process/i.test(result.stderr)) throw new AppError('invalid', 'That process has already ended.');
  expectOk(await ssh.sudo(script), 'The process could not be stopped');
}

export function parseServices(units: string, files: string): ServiceInfo[] {
  const services = new Map<string, ServiceInfo>();
  for (const line of files.split('\n')) {
    const m = /^(\S+\.service)\s+(\S+)/.exec(line.trim());
    // "name@.service" is a template. It can't be started without a value after the @.
    // An alias is a second name for a service that is already in the list.
    if (!m || (m[1] as string).endsWith('@.service') || m[2] === 'alias') continue;
    services.set(m[1] as string, { unit: m[1] as string, description: '', active: 'inactive', sub: 'dead', enabled: m[2] as string });
  }
  for (const line of units.split('\n')) {
    const m = /^(?:[●*]\s+)?(\S+\.service)\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/.exec(line.trim());
    if (!m || m[2] === 'not-found') continue;
    const unit = m[1] as string;
    // A running copy of a template takes its start-up setting from its own link, which list-unit-files does not show.
    services.set(unit, { unit, active: m[3] as string, sub: m[4] as string, description: m[5] as string, enabled: services.get(unit)?.enabled ?? 'unknown' });
  }
  return [...services.values()].sort((a, b) => a.unit.localeCompare(b.unit));
}

export async function listServices(ssh: SshConnection): Promise<ServiceInfo[]> {
  const result = await ssh.sh(
    'command -v systemctl >/dev/null || exit 9; systemctl list-units --type=service --all --plain --no-legend --no-pager --full; echo @@files; systemctl list-unit-files --type=service --no-legend --no-pager --full'
  );
  if (result.exitCode === 9) throw new AppError('error', 'This device does not use systemd, so PiPulse can’t list its services.');
  const [units = '', files = ''] = expectOk(result, 'The service list could not be read').stdout.split('@@files');
  return parseServices(units, files);
}

export async function serviceAction(ssh: SshConnection, unit: string, action: string): Promise<void> {
  expectOk(await ssh.sudo(`systemctl ${action} -- ${quote(unit)}`, { timeoutMs: 100_000 }), `${unit} could not ${action}`);
}

export async function serviceLogs(ssh: SshConnection, unit: string): Promise<string> {
  const result = await ssh.sudoIfReady(`journalctl -u ${quote(unit)} -n 300 --no-pager -o short-iso 2>&1`);
  return expectOk(result, 'The log could not be read').stdout;
}

const readCrontab = `out=$(crontab -l 2>&1; echo "x$?"); code=\${out##*x}; out=\${out%x*}
if [ "$code" = 0 ]; then printf %s "$out"; else case "$out" in *"no crontab for"*) ;; *) printf %s "$out" >&2; exit 1;; esac; fi`;

export async function getCrontab(ssh: SshConnection): Promise<string> {
  const result = await ssh.sh(`command -v crontab >/dev/null || { echo "cron is not installed on this device" >&2; exit 1; }; ${readCrontab}`);
  return expectOk(result, 'The schedule could not be read').stdout;
}

export async function setCrontab(ssh: SshConnection, text: string, expected: string): Promise<string> {
  if ((await getCrontab(ssh)) !== expected) {
    throw new AppError('conflict', 'The schedule changed on the device since you opened it. Reload it before saving.');
  }
  const normalized = text.replace(/\r\n/g, '\n');
  // cron ignores a last line that has no line break.
  const stdin = normalized === '' || normalized.endsWith('\n') ? normalized : `${normalized}\n`;
  expectOk(await ssh.sh('crontab -', { stdin }), 'cron did not accept the schedule');
  return getCrontab(ssh);
}

export async function powerAction(ssh: SshConnection, action: 'reboot' | 'poweroff'): Promise<void> {
  try {
    // The short delay lets the answer arrive before the network goes down.
    expectOk(await ssh.sudo(`(sleep 1; systemctl ${action} || ${action}) >/dev/null 2>&1 &`), 'The device refused');
  } catch (err) {
    if (err instanceof AppError && err.code === 'not-connected') return;
    throw err;
  }
}
