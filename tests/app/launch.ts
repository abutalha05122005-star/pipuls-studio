import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { _electron, type Page } from 'playwright-core';
import { tempDir } from '../helpers';

/**
 * These tests click through the built app against the SSH server from tests/ssh/server.sh.
 * Build first with "npm run build". On Linux without a screen, run them under xvfb-run.
 */
const ROOT = path.resolve(import.meta.dirname, '../..');
const DIR = process.env.PIPULSE_SSHD_DIR ?? '/tmp/pipulse-sshd';
export const KEY = path.join(DIR, 'app_key');

/** A key without a passphrase for both test users. The app can't save passwords on a Linux test machine. */
export function prepareKey(): void {
  if (!existsSync(KEY)) execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', KEY]);
  const key = readFileSync(`${KEY}.pub`, 'utf8');
  for (const user of ['pitest', 'pifree']) {
    const file = `/home/${user}/.ssh/authorized_keys2`;
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, key);
    execFileSync('chown', ['-R', `${user}:${user}`, path.dirname(file)]);
    execFileSync('chmod', ['700', path.dirname(file)]);
    execFileSync('chmod', ['600', file]);
  }
}

export async function launch(options: { data?: string; home?: string } = {}) {
  const data = options.data ?? tempDir();
  const home = options.home ?? tempDir();
  const app = await _electron.launch({
    executablePath: (await import('electron')).default as unknown as string,
    args: ['--no-sandbox', `--user-data-dir=${data}`, ...(process.env.PIPULSE_ELECTRON_ARGS?.split(' ') ?? []), ROOT],
    env: { ...(process.env as Record<string, string>), HOME: home, NODE_OPTIONS: '' },
    timeout: 15_000
  });
  const page = await app.firstWindow({ timeout: 10_000 });
  page.setDefaultTimeout(8000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => void (m.type() === 'error' && problems.push(m.text())));
  await page.getByRole('heading', { name: 'Devices', exact: true }).waitFor();
  return { app, page, problems, data, home };
}

export async function addDevice(page: Page, name: string, user: string): Promise<void> {
  await page.getByRole('button', { name: 'Add device' }).click();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Address').fill('127.0.0.1');
  await page.getByLabel('User name').fill(user);
  await page.getByLabel('Port').fill('2222');
  await page.getByRole('button', { name: 'Key file' }).click();
  await page.getByLabel(/^Private key file/).fill(KEY);
  await page.getByRole('button', { name: 'Save and connect' }).click();
}

/** Text on the terminal screen. */
export const screen = (page: Page): Promise<string> => page.locator('.xterm-rows').innerText().then((t) => t.replaceAll('\u00a0', ' '));

/** The app puts terminal input focus back a moment after a view opens. */
export async function type(page: Page, text: string): Promise<void> {
  await page.locator('.xterm-helper-textarea').focus();
  await page.keyboard.type(text);
}
