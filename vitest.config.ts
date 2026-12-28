import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const alias = { '@shared': resolve(import.meta.dirname, 'src/shared') };

export default defineConfig({
  test: {
    projects: [
      { resolve: { alias }, test: { name: 'unit', include: ['tests/unit/**/*.test.ts'] } },
      { resolve: { alias }, test: { name: 'ssh', include: ['tests/ssh/**/*.test.ts'], testTimeout: 20_000, hookTimeout: 20_000 } },
      // One file at a time: these share the clipboard, the pins and the schedule of the test device.
      { resolve: { alias }, test: { name: 'app', fileParallelism: false, include: ['tests/app/**/*.test.ts'], globalSetup: 'tests/app/setup.ts', testTimeout: 60_000, hookTimeout: 40_000 } },
      { resolve: { alias }, test: { name: 'device', include: ['tests/device/**/*.test.ts'], testTimeout: 30_000, hookTimeout: 30_000 } }
    ]
  }
});
