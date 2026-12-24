import { existsSync, readdirSync, readFileSync, statSync, symlinkSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { testApi } from '../helpers';
import { root, signIn } from './setup';

let t: ReturnType<typeof testApi>;
let s: string; // signed in with a password that sudo also needs
beforeAll(async () => ({ t, s } = await signIn()));
afterAll(() => t.api.dispose());

describe('device files', () => {
  let dir: string;
  beforeEach(async () => {
    dir = (await t.call('exec:run', { sessionId: s, command: 'mktemp -d ~/t.XXXXXX', sudo: false })).stdout.trim();
  });

  it('lists folders, links and permissions', async () => {
    await t.call('exec:run', { sessionId: s, command: `cd ${dir} && mkdir -p sub .hid && echo hi > "a b'c.txt" && chmod 640 a* && ln -s sub link && ln -s nowhere broken`, sudo: false });
    const l = await t.call('remote:list', { sessionId: s, path: dir });
    expect(l.parent).toBe('/home/pitest');
    expect(l.items.map((i) => [i.name, i.isDirectory, i.isLink])).toEqual([
      ['.hid', true, false],
      ['link', true, true],
      ['sub', true, false],
      ["a b'c.txt", false, false],
      ['broken', false, true]
    ]);
    expect(l.items.find((i) => i.name.startsWith('a'))).toMatchObject({ mode: '0640', size: 3, owner: 'pitest' });
    expect((await t.call('remote:list', { sessionId: s, path: '~' })).path).toBe('/home/pitest');
    await expect(t.call('remote:list', { sessionId: s, path: '/root' })).rejects.toThrow(/permission/);
  });

  it('creates, renames, changes permissions and deletes', async () => {
    await t.call('remote:mkdir', { sessionId: s, dir, name: 'new' });
    await expect(t.call('remote:mkdir', { sessionId: s, dir, name: 'new' })).rejects.toMatchObject({ code: 'exists' });
    await t.call('remote:write', { sessionId: s, path: `${dir}/f`, content: 'x', sudo: false, expectedMs: null });
    await expect(t.call('remote:write', { sessionId: s, path: `${dir}/f`, content: 'y', sudo: false, expectedMs: null })).rejects.toMatchObject({ code: 'exists' });
    await expect(t.call('remote:rename', { sessionId: s, path: `${dir}/f`, name: 'new' })).rejects.toMatchObject({ code: 'exists' });
    await t.call('remote:rename', { sessionId: s, path: `${dir}/f`, name: 'g' });
    await t.call('remote:chmod', { sessionId: s, path: `${dir}/g`, mode: '755' });
    expect(statSync(`${dir}/g`).mode & 0o777).toBe(0o755);
    // Deleting a link must leave what it points to.
    symlinkSync(`${dir}/g`, `${dir}/l`);
    await t.call('remote:delete', { sessionId: s, paths: [`${dir}/l`, `${dir}/new`] });
    expect(readdirSync(dir)).toEqual(['g']);
    await expect(t.call('remote:delete', { sessionId: s, paths: [`${dir}/g`, '/home/pitest/'] })).rejects.toThrow(/system folder/);
    expect(existsSync(`${dir}/g`)).toBe(true);
  });

  it('saves a root file without changing its owner, permissions or link', async () => {
    root(`mkdir -p /etc/pipulse-test && printf 'old\\n' > /etc/pipulse-test/a.conf && chown root:adm /etc/pipulse-test/a.conf && chmod 640 /etc/pipulse-test/a.conf && ln -sf a.conf /etc/pipulse-test/l.conf`);
    const target = '/etc/pipulse-test/l.conf';
    await expect(t.call('remote:read', { sessionId: s, path: target, sudo: false })).rejects.toThrow(/[Pp]ermission/);
    const file = await t.call('remote:read', { sessionId: s, path: target, sudo: true });
    expect(file.content).toBe('old\n');
    const content = `new "quoted" $HOME \`x\` 'y' ünï\r\n${'line\n'.repeat(5000)}`;
    const saved = await t.call('remote:write', { sessionId: s, path: target, content, sudo: true, expectedMs: file.modifiedMs });
    expect(readFileSync('/etc/pipulse-test/a.conf', 'utf8')).toBe(content);
    expect(root("stat -c '%U:%G %a' /etc/pipulse-test/a.conf").trim()).toBe('root:adm 640');
    expect(root('readlink /etc/pipulse-test/l.conf').trim()).toBe('a.conf');
    expect(readdirSync('/etc/pipulse-test').sort()).toEqual(['a.conf', 'l.conf']);
    expect((await t.call('remote:read', { sessionId: s, path: target, sudo: true })).content).toBe(content);

    root('touch -d "2030-01-01" /etc/pipulse-test/a.conf');
    await expect(t.call('remote:write', { sessionId: s, path: target, content: 'z', sudo: true, expectedMs: saved.modifiedMs })).rejects.toMatchObject({ code: 'conflict' });
    expect(readFileSync('/etc/pipulse-test/a.conf', 'utf8')).toBe(content);
    root('rm -rf /etc/pipulse-test');
  });

  it('saves a shared file it does not own by filling it in place', async () => {
    root(`echo old > ${dir}/shared && chown root:pitest ${dir}/shared && chmod 664 ${dir}/shared`);
    const file = await t.call('remote:read', { sessionId: s, path: `${dir}/shared`, sudo: false });
    await t.call('remote:write', { sessionId: s, path: `${dir}/shared`, content: 'new', sudo: false, expectedMs: file.modifiedMs });
    expect(readFileSync(`${dir}/shared`, 'utf8')).toBe('new');
    expect(root(`stat -c '%U %a' ${dir}/shared`).trim()).toBe('root 664');
  });

  it('refuses to open binary, oversized and special files as text', async () => {
    root(`head -c 100 /dev/zero > ${dir}/bin; head -c 3000000 /dev/zero | tr '\\0' a > ${dir}/big; chmod 644 ${dir}/*`);
    await expect(t.call('remote:read', { sessionId: s, path: `${dir}/bin`, sudo: false })).rejects.toThrow(/not a text file/);
    await expect(t.call('remote:read', { sessionId: s, path: `${dir}/big`, sudo: false })).rejects.toThrow(/larger than 2 MB/);
    await expect(t.call('remote:read', { sessionId: s, path: '/dev/zero', sudo: false })).rejects.toThrow(/regular file/);
  });
});
