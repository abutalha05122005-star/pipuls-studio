import { expect, it } from 'vitest';
import { launch } from './launch';

/** Needs no SSH server, so it also runs on Windows. */
it('opens, and keeps a saved password readable after a restart', async () => {
  let running = await launch();
  let { page } = running;
  // With any language here, Chromium contacts Google at startup.
  expect(await running.app.evaluate(({ session }) => session.defaultSession.getSpellCheckerLanguages())).toEqual([]);
  await page.getByRole('button', { name: 'Add device' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Smoke Pi');
  await page.getByLabel('Address').fill('192.0.2.1');
  await page.getByLabel('User name').fill('pi');
  // A Linux test machine without a key store can't save passwords. Windows always can.
  const canSave = await page.getByText(/^Encrypted with your/).isVisible();
  if (process.platform === 'win32') expect(canSave).toBe(true);
  if (canSave) await page.getByLabel(/^Password/).fill('correct horse');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Smoke Pi').first().waitFor();
  await running.app.close();

  running = await launch({ data: running.data });
  page = running.page;
  await page.getByText('Smoke Pi').first().waitFor();
  if (canSave) {
    await page.getByRole('button', { name: 'Security' }).click();
    await page.getByRole('button', { name: 'Show the password for Smoke Pi' }).click();
    await page.getByText('correct horse').waitFor();
  }
  expect(running.problems).toEqual([]);
  await running.app.close();
});
