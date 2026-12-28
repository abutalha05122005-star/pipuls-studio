import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { until } from '../helpers';
import { addDevice, launch, prepareKey } from './launch';

/** Faults found by hand in 3.0.1, one test each. */
let running: Awaited<ReturnType<typeof launch>>;
const remote = '/home/pitest/regressions';
const shell = (script: string) => execFileSync('sh', ['-c', script], { encoding: 'utf8' });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  prepareKey();
  shell(`rm -rf ${remote} && mkdir -p ${remote}/d && cd ${remote} && echo x > x.png && printf '#!/bin/sh\\necho hi\\n' > run.sh && echo n > note.txt && echo 1 > d/ok && ln -s / d/loop && chown -R pitest: ${remote}; rm -f /tmp/pipulse-pins; crontab -r -u pitest 2>/dev/null || true`);
  running = await launch();
  await addDevice(running.page, 'Desk Pi', 'pitest');
  await running.page.getByRole('button', { name: 'Trust and connect' }).click();
  await running.page.locator('.xterm-rows').waitFor();
});
afterAll(async () => {
  await running.app.close();
  shell(`rm -rf ${remote}; crontab -r -u pitest 2>/dev/null || true`);
  expect(running.problems).toEqual([]);
});

async function openFolder() {
  const { page } = running;
  await page.keyboard.press('Alt+3');
  const pane = page.getByRole('region', { name: 'Desk Pi' });
  await pane.getByLabel('Desk Pi folder').fill(remote);
  await pane.getByLabel('Desk Pi folder').press('Enter');
  await pane.getByRole('option', { name: /note.txt/ }).waitFor();
  return pane;
}

it('offers to try again when the sudo question for the pins is cancelled', async () => {
  const { page } = running;
  await page.keyboard.press('Alt+4');
  await page.getByLabel(/Your sudo password/).waitFor();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByText(/needs your sudo password/).waitFor();
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByLabel(/Your sudo password/).waitFor();
  // The question starts in its field, so you can type straight away.
  await page.keyboard.type('correct horse');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: /GPIO 17, pin 11, Output, high/ }).waitFor();
});

it('switches a pin off and back', async () => {
  const { page } = running;
  await page.getByRole('button', { name: /GPIO 17, pin 11/ }).click();
  // The test machine is not a Pi 5, so the choice only appears once a pin is off.
  expect(await page.getByRole('button', { name: 'Not used', exact: true }).count()).toBe(0);
  shell(`sed -i 's/^27 .*/27 no pd --/' /tmp/pipulse-pins`);
  await page.getByRole('button', { name: 'Read the pins again' }).click();
  await page.getByRole('button', { name: 'Not used', exact: true }).click();
  await page.getByRole('button', { name: /GPIO 17, pin 11, Not used/ }).waitFor();
  await page.getByRole('button', { name: 'Output', exact: true }).click();
  await page.getByRole('button', { name: 'High (3.3 V)' }).click();
  await page.getByRole('button', { name: /GPIO 17, pin 11, Output, high/ }).waitFor();
});

it('does not report success when setting the outputs low failed', async () => {
  const { page } = running;
  shell('mv /usr/local/bin/pinctrl /usr/local/bin/pinctrl.off');
  try {
    await page.getByRole('button', { name: 'All outputs low' }).click();
    await page.getByRole('button', { name: 'Set low', exact: true }).click();
    await page.getByText(/has no GPIO tool/).waitFor();
    await wait(300);
    expect(await page.getByText('Outputs are low.').count()).toBe(0);
  } finally {
    shell('mv /usr/local/bin/pinctrl.off /usr/local/bin/pinctrl');
  }
});

it('keeps an error in a file pane until the next action', async () => {
  const { page } = running;
  const pane = await openFolder();
  await pane.getByRole('option', { name: /x.png/ }).dblclick();
  await wait(1200);
  expect(await pane.getByRole('alert').innerText()).toMatch(/Download it/);
  await pane.getByRole('button', { name: 'Refresh' }).click();
  await until(async () => (await page.getByRole('alert').count()) === 0);
});

it('leaves a folder path alone while you type it', async () => {
  const pane = await openFolder();
  const path = pane.getByLabel('Desk Pi folder');
  await path.fill(`${remote}/d`);
  shell(`echo n > ${remote}/later.txt`);
  await pane.getByRole('button', { name: 'Refresh' }).click();
  await pane.getByRole('option', { name: /later.txt/ }).waitFor();
  expect(await path.inputValue()).toBe(`${remote}/d`);
  await path.press('Enter');
  await pane.getByRole('option', { name: /ok/ }).waitFor();
  expect(await path.inputValue()).toBe(`${remote}/d`);
});

it('pastes Windows text into a Linux file without stray characters, and shows messages above the dialog', async () => {
  const { page, app } = running;
  const pane = await openFolder();
  await app.evaluate(({ clipboard }) => clipboard.writeText('echo one\r\necho two\r\n'));
  await pane.getByRole('option', { name: /run.sh/ }).dblclick();
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Control+v');
  await page.keyboard.press('Control+s');
  await page.getByText('run.sh was saved.').waitFor();
  expect(readFileSync(`${remote}/run.sh`, 'utf8')).toBe('#!/bin/sh\necho hi\necho one\necho two\n');
  expect(await page.locator('.toasts').evaluate((e) => e.matches(':popover-open'))).toBe(true);
  await page.keyboard.press('Escape');
});

it('shows a folder that was copied only in part', async () => {
  const { page } = running;
  const pane = await openFolder();
  await pane.getByRole('option', { name: /^d\b/ }).click();
  await pane.getByRole('button', { name: 'Download', exact: true }).click();
  await page.getByText(/left out/).first().waitFor();
  await page.getByRole('region', { name: 'This computer' }).getByRole('option', { name: /^d\b/ }).waitFor();
});

it('keeps typed text when going through the command history', async () => {
  const { page } = running;
  await page.keyboard.press('Alt+2');
  const box = page.getByLabel('Command', { exact: true });
  await box.fill('uname -a');
  await box.press('Enter');
  await page.locator('pre.output').waitFor();
  await page.keyboard.press('Escape');
  await box.fill('half typed');
  await box.press('ArrowDown');
  await wait(200);
  expect(await box.inputValue()).toBe('half typed');
  await box.press('ArrowUp');
  await until(async () => (await box.inputValue()) === 'uname -a');
  await box.press('ArrowDown');
  await until(async () => (await box.inputValue()) === 'half typed');
});

it('keeps schedule changes while another screen is open, and notices a newer schedule', async () => {
  const { page } = running;
  await page.keyboard.press('Alt+5');
  await page.getByRole('tab', { name: 'Schedule' }).click();
  await page.getByRole('button', { name: 'Every hour' }).click();
  await page.keyboard.press('Alt+2');
  shell(`echo '1 1 1 1 1 true' | crontab -u pitest -`);
  await page.keyboard.press('Alt+5');
  await page.getByRole('tab', { name: 'Schedule' }).click();
  expect(await page.getByLabel('Schedule', { exact: true }).inputValue()).toBe('0 * * * * /path/to/command\n');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('status').getByText(/changed/).waitFor();
  expect(shell('crontab -l -u pitest')).toBe('1 1 1 1 1 true\n');
  await page.getByRole('button', { name: 'Undo changes' }).click();
  await until(async () => (await page.getByLabel('Schedule', { exact: true }).inputValue()) === '1 1 1 1 1 true\n');
});

it('says which ports are possible', async () => {
  const { page } = running;
  await page.getByRole('tab', { name: 'Tunnels & network' }).click();
  await page.getByLabel(/^Port on this computer/).fill('');
  await page.getByRole('button', { name: 'Open tunnel' }).click();
  await page.getByText('Enter a port on this computer.').waitFor();
  await page.getByLabel(/^Port on this computer/).fill('80800');
  await page.getByRole('button', { name: 'Open tunnel' }).click();
  await page.getByText('A port is a number from 1 to 65535.').waitFor();
});

it('can save after the connection was lost while editing, and asks before unsaved text is lost', async () => {
  const { page, app } = running;
  const pane = await openFolder();
  await pane.getByRole('option', { name: /note.txt/ }).dblclick();
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('important ');
  shell(`pkill -9 -u pitest sshd`);
  await page.getByText(/Your text is still here/).waitFor();

  await app.evaluate(({ dialog, BrowserWindow }) => {
    const asked: string[] = [];
    Object.assign(globalThis, { asked });
    dialog.showMessageBoxSync = ((_window: unknown, o: { detail: string; cancelId: number }) => (asked.push(o.detail), o.cancelId)) as never;
    BrowserWindow.getAllWindows()[0]?.close();
  });
  await wait(300);
  expect(await app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked)).toEqual([expect.stringContaining('note.txt')]);

  await page.getByRole('dialog').getByRole('button', { name: 'Reconnect' }).click();
  await page.getByText(/Your text is still here/).waitFor({ state: 'hidden' });
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+s');
  await page.getByText('note.txt was saved.').waitFor();
  expect(readFileSync(`${remote}/note.txt`, 'utf8')).toBe('important n\n');
  await page.keyboard.press('Escape');
});

it('can resume readings on a device that was connected while they were paused', async () => {
  const { page } = running;
  await page.keyboard.press('Alt+4');
  // The device forgot the sudo password when it reconnected.
  await page.getByLabel(/Your sudo password/).waitFor();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Devices', exact: true }).click();
  await addDevice(page, 'Free Pi', 'pifree');
  await page.getByRole('button', { name: 'Free Pi' }).first().waitFor();
  await until(async () => (await page.locator('.xterm-rows').count()) === 1);
  await page.keyboard.press('Alt+4');
  await page.getByText('Readings are paused').waitFor();
  await page.getByRole('button', { name: 'Resume' }).click();
  await page.getByRole('heading', { name: 'Processor' }).waitFor();
});

it('keeps every button on the screen in the smallest window', async () => {
  const { page, app } = running;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(960, 620));
  const width = await page.evaluate(() => innerWidth);
  const rightOf = async (name: RegExp) => {
    const box = await page.getByRole('button', { name }).first().boundingBox();
    return (box?.x ?? Infinity) + (box?.width ?? 0);
  };
  await page.keyboard.press('Alt+5');
  await page.getByRole('tab', { name: 'Processes' }).click();
  await page.getByRole('cell', { name: 'sshd', exact: true }).first().waitFor();
  expect(await rightOf(/^Force$/)).toBeLessThan(width);
  await page.keyboard.press('Alt+3');
  const transfers = page.getByRole('complementary', { name: 'Transfers' });
  if (await transfers.isVisible()) await transfers.getByRole('button', { name: 'Close' }).click();
  for (const pane of await page.locator('.pane > .bar').all()) expect((await pane.boundingBox())?.height).toBeLessThan(50);
  // A full bar means 100 percent.
  await page.keyboard.press('Alt+4');
  const meter = page.getByRole('meter', { name: 'Core 1', exact: true });
  await meter.waitFor();
  const [share, shown] = await meter.evaluate((m) => {
    const bar = m.firstElementChild as HTMLElement;
    bar.style.width = '100%';
    return [m.getBoundingClientRect().width, bar.getBoundingClientRect().width];
  });
  expect(shown).toBeCloseTo(share as number, 0);
});
