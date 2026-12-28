import { ArrowRight, FolderInput, KeyRound, MonitorSmartphone, Pencil, Plus, Radar, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ProfileInput } from '@shared/contract';
import type { DiscoveredDevice, OsType, Profile } from '@shared/types';
import { Badge, Button, Empty, Field, IconButton, Loading, Modal, Segmented, TextInput } from '../components/ui';
import { api, messageOf } from '../lib/api';
import { connectDevice } from '../lib/actions';
import { confirm, tell } from '../lib/dialogs';
import { ago, plural } from '../lib/format';
import { ask, attempt, refreshProfiles, toast, useStore } from '../lib/store';
import { closeTabsOf } from '../lib/terminals';

export const OS_NAMES: Record<OsType, string> = { 'raspberry-pi': 'Raspberry Pi', 'kali-linux': 'Kali Linux', linux: 'Linux' };
const COLORS = ['#ff2a6d', '#0891b2', '#10b981', '#f59e0b', '#8b5cf6', '#64748b'];

type Draft = Omit<ProfileInput, 'password' | 'passphrase'> & { password?: string; passphrase?: string };
const blank: Draft = {
  name: '',
  host: '',
  port: 22,
  username: 'pi',
  authType: 'password',
  osType: 'raspberry-pi',
  via: 'lan',
  privateKeyPath: '',
  defaultRemotePath: '',
  color: COLORS[0] as string
};

const PRESETS: { label: string; draft: Partial<Draft> }[] = [
  { label: 'Raspberry Pi', draft: { osType: 'raspberry-pi', username: 'pi', host: 'raspberrypi.local', via: 'lan', authType: 'password', color: '#ff2a6d' } },
  { label: 'Kali Linux', draft: { osType: 'kali-linux', username: 'kali', via: 'lan', authType: 'password', color: '#0891b2' } },
  { label: 'Linux server', draft: { osType: 'linux', username: '', via: 'lan', authType: 'key', color: '#10b981' } },
  { label: 'Tailscale SSH', draft: { via: 'tailscale', authType: 'tailscale-ssh', color: '#8b5cf6' } }
];

function DeviceEditor({ initial, existing, done }: { initial: Partial<Draft>; existing?: Profile; done: (saved: { profile: Profile; connect: boolean } | null) => void }) {
  const [d, setDraft] = useState<Draft>({ ...blank, ...initial });
  const [port, setPort] = useState(String(initial.port ?? 22));
  const [keys, setKeys] = useState<{ name: string; path: string }[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const canEncrypt = useStore((s) => s.info?.canEncrypt ?? true);
  const change = (patch: Partial<Draft>) => setDraft((x) => ({ ...x, ...patch }));
  useEffect(() => void api('keys:list').then(setKeys, () => {}), []);

  const save = async (connect: boolean) => {
    setBusy(true);
    setError('');
    try {
      const portNumber = Number(port);
      if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) throw new Error('The port must be a number from 1 to 65535.');
      if (d.authType === 'key' && !d.privateKeyPath) throw new Error('Choose a private key file.');
      const profile = await api('profiles:save', { ...d, port: portNumber });
      done({ profile, connect });
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };

  const saved = (has: boolean | undefined) => (has ? 'Saved. Type to replace it.' : '');
  return (
    <Modal
      title={existing ? `Edit ${existing.name}` : 'Add a device'}
      wide
      onClose={() => done(null)}
      onSubmit={() => void save(true)}
      footer={
        <>
          <Button onClick={() => done(null)}>Cancel</Button>
          <Button busy={busy} onClick={() => void save(false)}>
            Save
          </Button>
          <Button type="submit" kind="primary" busy={busy}>
            Save and connect
          </Button>
        </>
      }
    >
      {!existing && (
        <div className="row wrap">
          <span className="muted">Start from</span>
          {PRESETS.map((p) => (
            <Button key={p.label} onClick={() => change(p.draft)}>
              {p.label}
            </Button>
          ))}
        </div>
      )}
      <div className="grid-2">
        <Field label="Name">
          <TextInput autoFocus value={d.name} placeholder={d.host || 'Living room Pi'} onChange={(e) => change({ name: e.target.value })} />
        </Field>
        <Field label="Type">
          <select className="input" value={d.osType} onChange={(e) => change({ osType: e.target.value as OsType })}>
            {Object.entries(OS_NAMES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Address" hint="An IP address or a name such as raspberrypi.local">
          <TextInput required value={d.host} onChange={(e) => change({ host: e.target.value.trim() })} />
        </Field>
        <div className="grid-port">
          <Field label="User name">
            <TextInput required value={d.username} onChange={(e) => change({ username: e.target.value.trim() })} />
          </Field>
          <Field label="Port">
            <TextInput inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value)} />
          </Field>
        </div>
      </div>
      <div className="grid-2">
        <div className="field">
          <span className="field-label">Network</span>
          <Segmented
            label="Network"
            value={d.via}
            options={[
              { value: 'lan', label: 'Local network' },
              { value: 'tailscale', label: 'Tailscale' }
            ]}
            onChange={(via) => change({ via })}
          />
        </div>
        <div className="field">
          <span className="field-label">Sign in with</span>
          <Segmented
            label="Sign in with"
            value={d.authType}
            options={[
              { value: 'password', label: 'Password' },
              { value: 'key', label: 'Key file' },
              { value: 'tailscale-ssh', label: 'Tailscale SSH' }
            ]}
            onChange={(authType) => change({ authType })}
          />
        </div>
      </div>
      {d.authType === 'password' && (
        <Field label="Password" hint={canEncrypt ? 'Encrypted with your Windows account before it is saved.' : 'This computer has no secure storage, so the password can’t be saved.'}>
          <TextInput type="password" value={d.password ?? ''} placeholder={saved(existing?.hasPassword)} onChange={(e) => change({ password: e.target.value })} />
        </Field>
      )}
      {d.authType === 'key' && (
        <div className="grid-2">
          <Field label="Private key file" hint={keys.length ? `Found in your .ssh folder: ${keys.map((k) => k.name).join(', ')}` : undefined}>
            <span className="input-group">
              <TextInput list="ssh-keys" value={d.privateKeyPath} onChange={(e) => change({ privateKeyPath: e.target.value })} />
              <datalist id="ssh-keys">
                {keys.map((k) => (
                  <option key={k.path} value={k.path} />
                ))}
              </datalist>
              <Button
                icon={KeyRound}
                onClick={async () => {
                  const picked = await api('keys:browse');
                  if (picked) change({ privateKeyPath: picked });
                }}
              >
                Browse
              </Button>
            </span>
          </Field>
          <Field label="Passphrase" hint="Leave empty if the key has none.">
            <TextInput type="password" value={d.passphrase ?? ''} placeholder={saved(existing?.hasPassphrase)} onChange={(e) => change({ passphrase: e.target.value })} />
          </Field>
        </div>
      )}
      {d.authType === 'tailscale-ssh' && <p className="callout">Tailscale signs you in, so no password or key is needed. Tailscale must be running on this computer, and Tailscale SSH must be on at the device.</p>}
      <div className="grid-2">
        <Field label="Folder to open first" hint="Leave empty for your home folder.">
          <TextInput value={d.defaultRemotePath} placeholder="/home/pi/projects" onChange={(e) => change({ defaultRemotePath: e.target.value })} />
        </Field>
        <div className="field">
          <span className="field-label">Colour</span>
          <div className="swatches">
            {COLORS.map((c) => (
              <button key={c} type="button" aria-label={`Colour ${c}`} aria-pressed={d.color === c} style={{ background: c }} onClick={() => change({ color: c })} />
            ))}
          </div>
        </div>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}

const draftOf = ({ hasPassword: _a, hasPassphrase: _b, lastConnected: _c, ...rest }: Profile): Draft => rest;

async function editDevice(initial: Partial<Draft>, existing?: Profile): Promise<void> {
  const result = await ask<{ profile: Profile; connect: boolean }>((done) => <DeviceEditor initial={initial} {...(existing ? { existing } : {})} done={done} />);
  if (!result) return;
  await refreshProfiles();
  const live = useStore.getState().sessions.some((s) => s.id === result.profile.id && s.connected);
  if (result.connect && !live) await connectDevice(result.profile);
  else toast('ok', live ? `${result.profile.name} was saved. Reconnect to use the new settings.` : `${result.profile.name} was saved.`);
}

function ScanDialog({ onClose }: { onClose: () => void }) {
  const [found, setFound] = useState<DiscoveredDevice[] | null>(null);
  const [error, setError] = useState('');
  const run = () => {
    setFound(null);
    setError('');
    api('discovery:scan').then(setFound, (err: unknown) => {
      setError(messageOf(err));
      setFound([]);
    });
  };
  useEffect(run, []);
  return (
    <Modal title="Devices on your network" wide onClose={onClose} footer={<Button icon={Radar} disabled={!found} onClick={run}>Scan again</Button>}>
      {!found && <Loading text="Looking for devices that accept SSH. This takes a few seconds." />}
      {error && <p className="form-error">{error}</p>}
      {found?.length === 0 && (
        <Empty icon={Radar} title="Nothing found">
          Check that the device is on, connected to the same network, and has SSH turned on. You can still add it by its address.
        </Empty>
      )}
      {found && found.length > 0 && (
        <ul className="list">
          {found.map((d) => (
            <li key={`${d.via}-${d.ip}`}>
              <div className="grow">
                <b>{d.hostname || d.ip}</b>
                <small className="muted">
                  {d.hostname && `${d.ip} · `}
                  {d.banner || 'SSH is off'}
                </small>
              </div>
              <Badge tone={d.osType === 'raspberry-pi' ? 'ok' : 'muted'}>{OS_NAMES[d.osType]}</Badge>
              {d.via === 'tailscale' && <Badge tone="info">Tailscale</Badge>}
              <Button
                icon={ArrowRight}
                onClick={() => {
                  onClose();
                  void editDevice({
                    host: d.ip,
                    name: (d.hostname.split('.')[0] ?? '') || d.ip,
                    osType: d.osType,
                    via: d.via,
                    username: d.osType === 'kali-linux' ? 'kali' : d.osType === 'raspberry-pi' ? 'pi' : '',
                    ...(/tailscale/i.test(d.banner) ? { authType: 'tailscale-ssh' as const } : {})
                  });
                }}
              >
                Use
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

async function importOld(): Promise<void> {
  const r = await attempt(() => api('profiles:importV2'));
  if (!r || r.cancelled) return;
  await refreshProfiles();
  const parts = [`${plural(r.devices, 'device')} added`, `${plural(r.knownHosts, 'trusted identity', 'trusted identities')}`, `${plural(r.snippets, 'custom command')}`];
  await tell(
    'Import finished',
      <>
        <p>{parts.join(', ')}. Your old files were not changed.</p>
        {r.skipped > 0 && <p>{plural(r.skipped, 'device')} skipped because {r.skipped === 1 ? 'it was' : 'they were'} already here or incomplete.</p>}
        {r.unreadableSecrets > 0 && <p>{plural(r.unreadableSecrets, 'password')} could not be read, usually because the computer was renamed. Edit those devices and type the password again.</p>}
      </>
  );
}

export function Devices() {
  const profiles = useStore((s) => s.profiles);
  const sessions = useStore((s) => s.sessions);
  const connecting = useStore((s) => s.connecting);
  const sorted = [...profiles].sort((a, b) => (b.lastConnected ?? 0) - (a.lastConnected ?? 0));
  const scan = () => void ask((done) => <ScanDialog onClose={() => done(null)} />);

  return (
    <main className="page">
      <header className="page-head">
        <h1>Devices</h1>
        <Button icon={FolderInput} onClick={() => void importOld()}>
          Import from PiPulse 2
        </Button>
        <Button icon={Radar} onClick={scan}>
          Find devices
        </Button>
        <Button icon={Plus} kind="primary" onClick={() => void editDevice({})}>
          Add device
        </Button>
      </header>
      {sorted.length === 0 ? (
        <Empty
          icon={MonitorSmartphone}
          title="Add your first device"
          action={
            <div className="row">
              <Button icon={Radar} kind="primary" onClick={scan}>
                Find devices on my network
              </Button>
              <Button icon={Plus} onClick={() => void editDevice({})}>
                Add by address
              </Button>
            </div>
          }
        >
          Connect to a Raspberry Pi or any Linux machine that has SSH turned on.
        </Empty>
      ) : (
        <ul className="cards">
          {sorted.map((p) => {
            const session = sessions.find((s) => s.id === p.id);
            return (
              <li key={p.id} className="card device" style={{ borderTopColor: p.color }}>
                <div className="row">
                  <h2>{p.name}</h2>
                  {session?.connected && <Badge tone="ok">Connected</Badge>}
                  {session && !session.connected && <Badge tone="bad">Offline</Badge>}
                </div>
                <code>
                  {p.username}@{p.host}
                  {p.port !== 22 && `:${p.port}`}
                </code>
                <p className="muted">
                  {OS_NAMES[p.osType]} · {p.via === 'tailscale' ? 'Tailscale' : 'Local network'} · {ago(p.lastConnected)}
                </p>
                <div className="row">
                  <Button
                    kind={session?.connected ? 'plain' : 'primary'}
                    busy={connecting === p.id}
                    disabled={connecting !== null}
                    onClick={() => (session?.connected ? useStore.setState({ activeId: p.id, view: 'workspace' }) : void connectDevice(p))}
                  >
                    {session?.connected ? 'Open' : session ? 'Reconnect' : 'Connect'}
                  </Button>
                  <span className="grow" />
                  <IconButton icon={Pencil} label={`Edit ${p.name}`} onClick={() => void editDevice(draftOf(p), p)} />
                  <IconButton
                    icon={Trash2}
                    label={`Delete ${p.name}`}
                    onClick={async () => {
                      if (!(await confirm({ title: `Delete ${p.name}?`, body: 'This removes the saved address and password from this computer. Nothing changes on the device.', action: 'Delete', danger: true }))) return;
                      closeTabsOf(p.id);
                      await attempt(() => api('profiles:delete', { id: p.id }));
                      await refreshProfiles();
                    }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
