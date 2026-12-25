import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { until } from '../helpers';
import { addDevice, launch, prepareKey, screen, type } from './launch';

beforeAll(() => {
  prepareKey();
  writeFileSync('/home/pifree/config.ini', '[main]\nled=17\n');
});
let running: Awaited<ReturnType<typeof launch>>;
afterEach(async () => {
  expect(running.problems).toEqual([]);
  await running.app.close();
});

it('connects, keeps the terminal while switching screens, and survives a lost connection', async () => {
  running = await launch();
  const { page } = running;
  await addDevice(page, 'Bench Pi', 'pifree');
  await page.getByRole('dialog').getByText('SHA256:').waitFor();
  await page.getByRole('button', { name: 'Trust and connect' }).click();
  await page.locator('.xterm-rows').waitFor();
  await until(async () => (await screen(page)).includes('$'));

  await type(page, 'echo kept-$((40+2))\n');
  await until(async () => (await screen(page)).includes('kept-42'));
  await page.keyboard.press('Alt+3');
  await page.getByRole('option', { name: 'config.ini' }).waitFor();
  await page.keyboard.press('Alt+2');
  await until(async () => (await screen(page)).includes('kept-42'));

  // A full-screen program must draw and then give the old screen back.
  await type(page, 'vi config.ini\n');
  await until(async () => (await screen(page)).includes('[main]'));
  await type(page, ':q!\n');
  await until(async () => (await screen(page)).includes('kept-42') && !(await screen(page)).includes('[main]'));

  await type(page, 'clear; echo pid=$(ps -o ppid= -p $$ | tr -d " ")=\n');
  const pid = await until(async () => /pid=(\d+)=/.exec(await screen(page))?.[1]);
  execFileSync('kill', ['-9', pid]);
  await page.getByText(/Bench Pi is offline/).waitFor();
  await page.getByRole('button', { name: 'Reconnect' }).click();
  await page.getByText(/Bench Pi is offline/).waitFor({ state: 'hidden' });
  await until(async () => (await screen(page)).trimEnd().endsWith('$'));
  await type(page, 'echo back-$((1+1))\n');
  await until(async () => (await screen(page)).includes('back-2'));
});

it('warns when the identity of a device changed', async () => {
  running = await launch();
  let { page } = running;
  await addDevice(page, 'Swapped', 'pifree');
  await page.getByRole('button', { name: 'Trust and connect' }).click();
  await page.locator('.xterm-rows').waitFor();
  await running.app.close();

  const file = path.join(running.data, 'data/known-hosts.json');
  writeFileSync(file, readFileSync(file, 'utf8').replace(/SHA256:[^"]+/, 'SHA256:somethingelse'));
  running = await launch({ data: running.data });
  page = running.page;
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByText(/not showing the key PiPulse saved/).waitFor();
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect(await page.getByText('Connected', { exact: true }).count()).toBe(0);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByRole('button', { name: 'Replace the saved identity' }).click();
  await page.locator('.xterm-rows').waitFor();
});

it('tells the user when saved data was damaged and restored', async () => {
  running = await launch();
  await addDevice(running.page, 'Kept', 'pifree');
  await running.page.getByRole('button', { name: 'Cancel' }).click();
  await running.app.close();
  writeFileSync(path.join(running.data, 'data/devices.json'), '[{"id": "bro');
  running = await launch({ data: running.data });
  await running.page.getByText(/devices.json was damaged, so PiPulse restored its backup/).waitFor();
  await running.page.getByRole('heading', { name: 'Kept' }).waitFor();
});
