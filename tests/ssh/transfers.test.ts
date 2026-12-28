import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { tempDir, testApi, until } from '../helpers';
import { root, signIn } from './setup';

let t: ReturnType<typeof testApi>;
let s: string; // signed in with a password that sudo also needs
beforeAll(async () => ({ t, s } = await signIn()));
afterAll(() => t.api.dispose());

describe('transfers', () => {
  const settled = (name: string) => until(async () => (await t.call('transfers:list')).find((x) => x.name === name && x.finishedAt !== null), 15_000);
  let here: string;
  let there: string;
  beforeEach(async () => {
    await t.call('transfers:clear');
    here = tempDir();
    there = mkdtempSync('/home/pitest/x.');
    root(`chown pitest ${there} && chmod 755 ${there}`);
  });

  it('copies a folder both ways, byte for byte', async () => {
    const big = randomBytes(12_000_000);
    mkdirSync(`${here}/proj/empty`, { recursive: true });
    writeFileSync(`${here}/proj/big.bin`, big);
    writeFileSync(`${here}/proj/zero`, '');
    writeFileSync(`${here}/proj/ünï ' name.txt`, 'hello');
    await t.call('transfers:start', { sessionId: s, direction: 'upload', paths: [`${here}/proj`], destination: there, onConflict: 'ask' });
    expect(await settled('proj')).toMatchObject({ status: 'done', totalBytes: big.length + 5, bytes: big.length + 5, error: null });
    expect(readFileSync(`${there}/proj/big.bin`).equals(big)).toBe(true);
    expect(readdirSync(`${there}/proj`).sort()).toEqual(['big.bin', 'empty', "ünï ' name.txt", 'zero'].sort());

    await t.call('transfers:clear');
    const back = tempDir();
    await t.call('transfers:start', { sessionId: s, direction: 'download', paths: [`${there}/proj`], destination: back, onConflict: 'ask' });
    expect(await settled('proj')).toMatchObject({ status: 'done' });
    expect(readFileSync(`${back}/proj/big.bin`).equals(big)).toBe(true);
    expect(spawnSync('diff', ['-r', `${here}/proj`, `${back}/proj`]).status).toBe(0);
  });

  it('asks before replacing, and keeps permissions when it does', async () => {
    writeFileSync(`${here}/run.sh`, 'new');
    writeFileSync(`${there}/run.sh`, 'old');
    root(`chown pitest ${there}/run.sh && chmod 750 ${there}/run.sh`);
    const start = (onConflict: 'ask' | 'skip' | 'overwrite') => t.call('transfers:start', { sessionId: s, direction: 'upload', paths: [`${here}/run.sh`], destination: there, onConflict });
    expect(await start('ask')).toEqual({ conflicts: ['run.sh'] });
    await start('skip');
    expect(await t.call('transfers:list')).toEqual([]);
    await start('overwrite');
    expect((await settled('run.sh')).status).toBe('done');
    expect(readFileSync(`${there}/run.sh`, 'utf8')).toBe('new');
    expect(statSync(`${there}/run.sh`).mode & 0o777).toBe(0o750);
  });

  it('keeps items apart that would get the same name', async () => {
    mkdirSync(`${there}/other`);
    writeFileSync(`${there}/File.txt`, 'AAA');
    writeFileSync(`${there}/file.txt`, 'bb');
    writeFileSync(`${there}/other/file.txt`, 'c');
    const paths = ['File.txt', 'file.txt', 'other/file.txt'].map((n) => `${there}/${n}`);
    await t.call('transfers:start', { sessionId: s, direction: 'download', paths, destination: here, onConflict: 'ask' });
    await until(async () => (await t.call('transfers:list')).filter((x) => x.status === 'done').length === 3);
    expect(readdirSync(here).sort().map((n) => [n, readFileSync(`${here}/${n}`, 'utf8')])).toEqual([['File.txt', 'AAA'], ['file (2).txt', 'bb'], ['file (3).txt', 'c']]);

    writeFileSync(`${here}/large`, randomBytes(50_000_000));
    const start = () => t.call('transfers:start', { sessionId: s, direction: 'upload', paths: [`${here}/large`], destination: there, onConflict: 'ask' });
    await start();
    await expect(start()).rejects.toThrow(/large is already being copied/);
    expect((await settled('large')).status).toBe('done');
  });

  it('says what it could not copy instead of reporting success', async () => {
    mkdirSync(`${there}/d`);
    writeFileSync(`${there}/d/ok`, '1');
    writeFileSync(`${there}/d/secret`, '2');
    chmodSync(`${there}/d/secret`, 0o600);
    symlinkSync('/', `${there}/d/loop`);
    await t.call('transfers:start', { sessionId: s, direction: 'download', paths: [`${there}/d`], destination: here, onConflict: 'ask' });
    const r = await settled('d');
    expect(r.status).toBe('failed');
    expect(r.error).toMatch(/2 items were left out/);
    expect(r.error).toMatch(/loop \(link to a folder\)/);
    expect(r.error).toMatch(/secret/);
    expect(readdirSync(`${here}/d`)).toEqual(['ok']);
  });

  it('leaves the old file alone and cleans up when cancelled', async () => {
    writeFileSync(`${here}/huge`, randomBytes(200_000_000));
    writeFileSync(`${there}/huge`, 'old');
    root(`chown pitest ${there}/huge`);
    await t.call('transfers:start', { sessionId: s, direction: 'upload', paths: [`${here}/huge`], destination: there, onConflict: 'overwrite' });
    const running = await until(async () => (await t.call('transfers:list')).find((x) => x.bytes > 1_000_000));
    await t.call('transfers:cancel', { id: running.id });
    expect((await settled('huge')).status).toBe('cancelled');
    await until(() => !readdirSync(there).some((f) => f.includes('pipulse')));
    expect(readFileSync(`${there}/huge`, 'utf8')).toBe('old');
    expect((await t.call('remote:list', { sessionId: s, path: there })).items).toHaveLength(1);
    rmSync(here, { recursive: true });
  });

  it('prepares a file for dragging out', async () => {
    writeFileSync(`${there}/note.txt`, 'drag me');
    const staged = await t.call('remote:stage', { sessionId: s, path: `${there}/note.txt` });
    expect(path.basename(staged)).toBe('note.txt');
    expect(readFileSync(staged, 'utf8')).toBe('drag me');
  });
});
