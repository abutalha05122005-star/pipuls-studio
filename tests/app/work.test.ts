import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { tempDir, until } from '../helpers';
import { addDevice, launch, prepareKey, screen } from './launch';

let running: Awaited<ReturnType<typeof launch>>;
const home = tempDir();
const remote = '/home/pitest/app-test';
beforeAll(async () => {
  prepareKey();
  execFileSync('sh', ['-c', `rm -rf ${remote} && mkdir ${remote} && printf 'one\\r\\ntwo\\r\\n' > ${remote}/dos.txt && echo old > ${remote}/clash.txt && chown -R pitest: ${remote}; rm -f /tmp/pipulse-pins`]);
  writeFileSync(path.join(home, 'clash.txt'), 'new');
  running = await launch({ home });
  await addDevice(running.page, 'Desk Pi', 'pitest');
  await running.page.getByRole('button', { name: 'Trust and connect' }).click();
  await running.page.locator('.xterm-rows').waitFor();
});
afterAll(async () => {
  await running.app.close();
  execFileSync('rm', ['-rf', remote]);
  expect(running.problems).toEqual([]);
});

it('edits a file without touching its line endings, and asks before replacing', async () => {
  const { page } = running;
  await page.keyboard.press('Alt+3');
  const pane = page.getByRole('region', { name: 'Desk Pi' });
  await pane.getByLabel('Desk Pi folder').fill(remote);
  await pane.getByLabel('Desk Pi folder').press('Enter');
  await pane.getByRole('option', { name: /dos.txt/ }).dblclick();
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('three');
  await page.keyboard.press('Control+s');
  await page.getByText('dos.txt was saved.').waitFor();
  expect(readFileSync(`${remote}/dos.txt`, 'utf8')).toBe('one\r\ntwo\r\nthree');

  // Someone else changes the file while it is open here.
  execFileSync('sh', ['-c', `echo theirs > ${remote}/dos.txt; touch -d 2030-01-01 ${remote}/dos.txt`]);
  await page.keyboard.type('!');
  await page.keyboard.press('Control+s');
  await page.getByText('The file changed somewhere else').waitFor();
  await page.getByRole('button', { name: 'Cancel' }).last().click();
  expect(readFileSync(`${remote}/dos.txt`, 'utf8')).toBe('theirs\n');
  await page.getByRole('button', { name: 'Close', exact: true }).last().click();
  await page.getByRole('button', { name: 'Discard' }).click();

  await page.getByRole('region', { name: 'This computer' }).getByRole('option', { name: /clash.txt/ }).click();
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  await page.getByText('clash.txt already exists').waitFor();
  expect(readFileSync(`${remote}/clash.txt`, 'utf8')).toBe('old\n');
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await until(() => readFileSync(`${remote}/clash.txt`, 'utf8') === 'new');

  await pane.getByRole('option', { name: /clash.txt/ }).click();
  await pane.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await until(() => !existsSync(`${remote}/clash.txt`));
});

it('asks for the sudo password once, says when it is wrong, and then remembers it', async () => {
  const { page } = running;
  await page.keyboard.press('Alt+2');
  await page.getByLabel('Command', { exact: true }).fill('id -u');
  await page.getByLabel('sudo').check();
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await page.getByLabel(/Your sudo password/).fill('wrong');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByText('That password was not accepted').waitFor();
  await page.getByLabel(/Your sudo password/).fill('correct horse');
  await page.getByRole('button', { name: 'Continue' }).click();
  await until(async () => (await page.locator('pre.output').innerText()).trim() === '0');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await page.locator('pre.output').waitFor();
  await page.keyboard.press('Escape');
});

it('pastes text with any characters into the terminal', async () => {
  const { page, app } = running;
  await app.evaluate(({ clipboard }) => clipboard.writeText('echo "żółć ✓ 日本"'));
  await page.locator('.xterm-helper-textarea').focus();
  await page.keyboard.press('Control+v');
  await page.keyboard.press('Enter');
  await until(async () => (await screen(page)).split('żółć ✓').length >= 3);
});

it('sets only outputs low and leaves inputs alone', async () => {
  const { page } = running;
  await page.keyboard.press('Alt+4');
  await page.getByRole('button', { name: /GPIO 17, pin 11, Output, high/ }).waitFor();
  await page.getByRole('button', { name: 'All outputs low' }).click();
  await page.getByText('GPIO 17. Inputs').waitFor();
  await page.getByRole('button', { name: 'Set low', exact: true }).click();
  await page.getByRole('button', { name: /GPIO 17, pin 11, Output, low/ }).waitFor();
  await page.getByRole('button', { name: /GPIO 2, pin 3, Special function \(A0\), high/ }).waitFor();
});

it('saves a schedule and opens every system screen', async () => {
  const { page } = running;
  execFileSync('sh', ['-c', 'crontab -r -u pitest 2>/dev/null || true']);
  await page.keyboard.press('Alt+5');
  await page.getByRole('cell', { name: 'sshd', exact: true }).first().waitFor();
  await page.getByRole('tab', { name: 'Schedule' }).click();
  await page.getByRole('button', { name: 'Every hour' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('The schedule was saved.').waitFor();
  expect(execFileSync('crontab', ['-l', '-u', 'pitest'], { encoding: 'utf8' })).toBe('0 * * * * /path/to/command\n');
  await page.getByRole('tab', { name: 'Services' }).click();
  await page.getByRole('button', { name: 'Restart cron.service', exact: true }).waitFor();
  await page.getByRole('tab', { name: 'Tunnels & network' }).click();
  await page.getByRole('cell', { name: '2222' }).first().waitFor();
  await page.getByRole('tab', { name: 'Tailscale & scan' }).click();
  await page.getByText('Tailscale is not installed on Desk Pi.').waitFor();
});
