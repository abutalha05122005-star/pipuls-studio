/** Electron downloads itself when it is first used. Do that once here, before the test files start side by side. */
export default async function setup(): Promise<void> {
  await import('electron');
}
