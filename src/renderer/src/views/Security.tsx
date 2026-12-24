import { Copy, Eye, EyeOff, KeyRound, ShieldCheck, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { KnownHost, Profile } from '@shared/types';
import { Badge, Empty, IconButton } from '../components/ui';
import { api } from '../lib/api';
import { confirm } from '../lib/dialogs';
import { plural, when } from '../lib/format';
import { attempt, toast, useStore } from '../lib/store';

const HIDE_AFTER = 15;

function Secret({ profile, field }: { profile: Profile; field: 'password' | 'passphrase' }) {
  const [text, setText] = useState('');
  useEffect(() => {
    if (!text) return;
    const timer = setTimeout(() => setText(''), HIDE_AFTER * 1000);
    return () => clearTimeout(timer);
  }, [text]);
  const name = field === 'password' ? 'password' : 'key passphrase';
  return (
    <li>
      <div className="grow">
        <b>{profile.name}</b>
        <small className="muted">
          {profile.username}@{profile.host}, {name}
        </small>
      </div>
      <code className="secret">{text || '••••••••••'}</code>
      <IconButton
        icon={text ? EyeOff : Eye}
        label={text ? 'Hide' : `Show the ${name} for ${profile.name}`}
        onClick={async () => {
          if (text) return setText('');
          setText((await attempt(() => api('vault:reveal', { id: profile.id, field }))) ?? '');
        }}
      />
      <IconButton
        icon={Copy}
        label={`Copy the ${name} for ${profile.name}`}
        onClick={() => void attempt(() => api('vault:copy', { id: profile.id, field }), 'Copied. It is cleared from the clipboard after 30 seconds.')}
      />
    </li>
  );
}

export function Security() {
  const profiles = useStore((s) => s.profiles);
  const sessions = useStore((s) => s.sessions).filter((s) => s.connected);
  const info = useStore((s) => s.info);
  const [hosts, setHosts] = useState<KnownHost[]>([]);
  const load = () => void attempt(async () => setHosts(await api('hosts:list')));
  useEffect(load, [sessions.length]);
  const secrets = profiles.flatMap((p) => [...(p.hasPassword ? [{ p, field: 'password' as const }] : []), ...(p.hasPassphrase ? [{ p, field: 'passphrase' as const }] : [])]);

  return (
    <main className="page">
      <header className="page-head">
        <h1>Security</h1>
      </header>
      <section className="card stack">
        <h2>Connections</h2>
        {sessions.length === 0 && <p className="muted">No device is connected.</p>}
        {sessions.map((s) => (
          <dl key={s.id} className="facts">
            <dt>{s.name}</dt>
            <dd>
              {s.username}@{s.host}:{s.port}, since {when(s.connectedAt)}
            </dd>
            <dt>Encryption</dt>
            <dd>
              <code>{s.transport.cipher}</code>
            </dd>
            <dt>Key exchange</dt>
            <dd>
              <code>{s.transport.kex}</code>
            </dd>
            <dt>Identity</dt>
            <dd>
              <code>
                {s.transport.hostKeyType} {s.transport.fingerprint}
              </code>
            </dd>
          </dl>
        ))}
      </section>
      <section className="card stack">
        <div className="row">
          <h2 className="grow">Saved passwords</h2>
          <Badge tone={info?.canEncrypt ? 'ok' : 'warn'}>{info?.canEncrypt ? 'Encrypted with your Windows account' : 'Secure storage is not available'}</Badge>
        </div>
        <p className="muted">Anyone who can use your Windows account can also see these, so lock your computer when you leave it. A shown password hides again after {HIDE_AFTER} seconds.</p>
        {secrets.length === 0 ? (
          <Empty icon={KeyRound} title="No saved passwords" />
        ) : (
          <ul className="list">
            {secrets.map(({ p, field }) => (
              <Secret key={p.id + field} profile={p} field={field} />
            ))}
          </ul>
        )}
      </section>
      <section className="card stack">
        <h2>Trusted devices</h2>
        <p className="muted">PiPulse refuses to connect if one of these shows a different identity.</p>
        {hosts.length === 0 ? (
          <Empty icon={ShieldCheck} title="None yet">
            A device is added the first time you connect to it and accept its fingerprint.
          </Empty>
        ) : (
          <ul className="list">
            {hosts.map((h) => (
              <li key={h.id}>
                <div className="grow">
                  <b>
                    {h.host}:{h.port}
                  </b>
                  <code className="clip">{h.fingerprint}</code>
                  <small className="muted">
                    First seen {when(h.firstSeen)}, last checked {when(h.lastVerified)}
                  </small>
                </div>
                <IconButton
                  icon={Trash2}
                  label={`Stop trusting ${h.host}`}
                  onClick={async () => {
                    if (!(await confirm({ title: `Stop trusting ${h.host}?`, body: 'PiPulse will ask you to check its fingerprint the next time you connect.', action: 'Stop trusting', danger: true }))) return;
                    await attempt(() => api('hosts:remove', { id: h.id }));
                    toast('ok', `${h.host} is no longer trusted.`);
                    load();
                  }}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="muted">
        {plural(profiles.length, 'device')} saved in <code>{info?.dataDir}</code>. PiPulse {info?.version}.
      </p>
    </main>
  );
}
