import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testApi, until } from '../helpers';
import { signIn } from './setup';

let t: ReturnType<typeof testApi>;
let s: string; // signed in with a password that sudo also needs
beforeAll(async () => ({ t, s } = await signIn()));
afterAll(() => t.api.dispose());

describe('terminal', () => {
  it('is a real terminal with resize, UTF-8 and exit', async () => {
    let screen = '';
    let exited = false;
    const offData = t.on('term:data', (d) => {
      if (d.termId === 'a') screen += d.data;
      void t.call('term:ack', { termId: d.termId, chars: d.data.length });
    });
    const offExit = t.on('term:exit', (d) => void (exited ||= d.termId === 'a'));
    await t.call('term:open', { sessionId: s, termId: 'a', cols: 90, rows: 30 });
    await t.call('term:write', { termId: 'a', data: 'tty; echo "$TERM"; stty size\r' });
    await until(() => screen.includes('30 90') && screen.includes('xterm-256color') && screen.includes('/dev/pts/'));
    await t.call('term:resize', { termId: 'a', cols: 120, rows: 40 });
    await t.call('term:write', { termId: 'a', data: 'stty size; seq 1 20000 | sed "s/$/ żółć/"; echo fin""ished\r' });
    await until(() => screen.includes('40 120') && screen.includes('finished'));
    expect(screen).toContain('20000 żółć');
    expect(screen).not.toContain('\ufffd');
    await t.call('term:write', { termId: 'a', data: 'exit\r' });
    await until(() => exited);
    offData();
    offExit();
  });

  it('leaves no shell behind when its tab closes while it is still starting', async () => {
    const shells = async () => Number((await t.call('exec:run', { sessionId: s, command: 'ps -u pitest -o args= | grep -c -- "^-bash"', sudo: false })).stdout);
    const before = await shells();
    const opening = t.call('term:open', { sessionId: s, termId: 'quick', cols: 80, rows: 24 });
    await t.call('term:close', { termId: 'quick' });
    await opening;
    await until(async () => (await shells()) === before);
  });

  it('slows the device down when the screen cannot keep up, then continues', async () => {
    let received = 0;
    const off = t.on('term:data', (d) => void (d.termId === 'b' && (received += d.data.length)));
    await t.call('term:open', { sessionId: s, termId: 'b', cols: 80, rows: 24 });
    await t.call('term:write', { termId: 'b', data: 'yes 0123456789012345678901234567890123456789\r' });
    await until(() => received > 400_000);
    await new Promise((r) => setTimeout(r, 400));
    const paused = received;
    await new Promise((r) => setTimeout(r, 400));
    expect(received).toBe(paused);
    expect(paused).toBeLessThan(6_000_000);
    await t.call('term:ack', { termId: 'b', chars: paused });
    await until(() => received > paused);
    await t.call('term:close', { termId: 'b' });
    off();
  });
});
