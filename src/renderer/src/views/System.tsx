import { ExternalLink, FileText, Play, Plus, Power, Radar, RefreshCw, RotateCcw, Square, TriangleAlert, Unplug, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { PiConfigKey, PingResult, PortScanResult, ProcessInfo, ServiceInfo, Session } from '@shared/types';
import { Badge, Button, Empty, Field, IconButton, Loading, Modal, Switch, TextInput } from '../components/ui';
import { api } from '../lib/api';
import { powerAction } from '../lib/actions';
import { confirm, withSudo } from '../lib/dialogs';
import { megabytes, millis, plural } from '../lib/format';
import { ask, attempt, toast } from '../lib/store';
import { markUnsaved } from '../lib/unsaved';
import { useRemote } from '../lib/useRemote';

const TABS = [
  ['processes', 'Processes'],
  ['services', 'Services'],
  ['network', 'Tunnels & network'],
  ['tailscale', 'Tailscale & scan'],
  ['schedule', 'Schedule'],
  ['switches', 'Pi switches & power']
] as const;
type TabName = (typeof TABS)[number][0];

const Failed = ({ error, retry }: { error: string; retry: () => void }) => (
  <Empty icon={TriangleAlert} title="That did not work" action={<Button onClick={retry}>Try again</Button>}>
    {error}
  </Empty>
);

function Toolbar({ children, loading, reload }: { children?: ReactNode; loading: boolean; reload: () => void }) {
  return (
    <div className="row wrap toolbar">
      {children}
      <IconButton icon={RefreshCw} label="Refresh" className={loading ? 'is-spinning' : ''} onClick={reload} />
    </div>
  );
}

type SortKey = 'cpu' | 'mem' | 'pid' | 'name' | 'user';

function Processes({ session }: { session: Session }) {
  const { data, error, loading, reload } = useRemote(() => api('processes:list', { sessionId: session.id }), [session.id]);
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; down: boolean }>({ key: 'cpu', down: true });
  useEffect(() => {
    const timer = setInterval(() => void reload(), 5000);
    return () => clearInterval(timer);
  }, [reload]);
  if (!data) return error ? <Failed error={error} retry={reload} /> : <Loading />;

  const list = data
    .filter((p) => `${p.pid} ${p.user} ${p.command}`.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => {
      const [x, y] = [a[sort.key], b[sort.key]];
      const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return sort.down ? -order : order;
    });
  const head = (key: SortKey, label: string, hint?: string) => (
    <th aria-sort={sort.key === key ? (sort.down ? 'descending' : 'ascending') : 'none'} title={hint}>
      <button type="button" onClick={() => setSort({ key, down: sort.key === key ? !sort.down : key === 'cpu' || key === 'mem' })}>
        {label}
        {sort.key === key && (sort.down ? ' ↓' : ' ↑')}
      </button>
    </th>
  );
  const stop = async (p: ProcessInfo, signal: 'TERM' | 'KILL') => {
    const body = signal === 'TERM' ? 'It is asked to close and can save its work first.' : 'It stops at once and loses anything it has not saved.';
    if (!(await confirm({ title: `${signal === 'TERM' ? 'Stop' : 'Force stop'} ${p.name}?`, body: `${body} Process ${p.pid}, started by ${p.user}.`, action: signal === 'TERM' ? 'Stop' : 'Force stop', danger: true }))) return;
    await attempt(() => withSudo(session.id, () => api('processes:kill', { sessionId: session.id, pid: p.pid, signal })));
    void reload();
  };
  return (
    <>
      <Toolbar loading={loading} reload={reload}>
        <TextInput aria-label="Filter processes" placeholder="Filter by name, user or number" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <span className="muted grow">{plural(list.length, 'process', 'processes')}</span>
      </Toolbar>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              {head('pid', 'Number')}
              {head('name', 'Name')}
              {head('user', 'User')}
              {head('cpu', 'CPU', 'Average since the process started')}
              {head('mem', 'Memory')}
              <th>Command</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.slice(0, 400).map((p) => (
              <tr key={p.pid}>
                <td className="num">{p.pid}</td>
                <td className="name" title={p.name}>
                  {p.name}
                </td>
                <td>{p.user}</td>
                <td className="num">{p.cpu.toFixed(1)}%</td>
                <td className="num" title={`${p.mem}%`}>
                  {megabytes(p.rssMb)}
                </td>
                <td className="clip mono" title={p.command}>
                  {p.command}
                </td>
                <td className="actions">
                  <Button kind="ghost" title="Ask it to close" disabled={p.pid < 2} onClick={() => void stop(p, 'TERM')}>
                    Stop
                  </Button>
                  <Button kind="ghost" title="Stop it at once" disabled={p.pid < 2} onClick={() => void stop(p, 'KILL')}>
                    Force
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Stopping one of these can cut off the connection PiPulse is using. */
const LIFELINES = /^(ssh|sshd|NetworkManager|networking|wpa_supplicant|dhcpcd|systemd-networkd|tailscaled)(@.*)?\.service$/;

function Services({ session }: { session: Session }) {
  const { data, error, loading, reload } = useRemote(() => api('services:list', { sessionId: session.id }), [session.id]);
  const [filter, setFilter] = useState('');
  const [state, setState] = useState('all');
  const [busy, setBusy] = useState('');
  if (!data) return error ? <Failed error={error} retry={reload} /> : <Loading />;

  const act = async (s: ServiceInfo, action: 'start' | 'stop' | 'restart' | 'enable' | 'disable') => {
    if ((action === 'stop' || action === 'disable') && LIFELINES.test(s.unit)) {
      if (!(await confirm({ title: `${action === 'stop' ? 'Stop' : 'Disable'} ${s.unit}?`, body: 'You may be connected through this service. Without it you might need a screen and keyboard to get back in.', action: action === 'stop' ? 'Stop it' : 'Disable it', danger: true }))) return;
    }
    setBusy(s.unit);
    await attempt(() => withSudo(session.id, () => api('services:action', { sessionId: session.id, unit: s.unit, action })));
    await reload();
    setBusy('');
  };
  const logs = async (s: ServiceInfo) => {
    const text = await attempt(() => api('services:logs', { sessionId: session.id, unit: s.unit }));
    if (text === undefined) return;
    await ask((done) => (
      <Modal title={`Log of ${s.unit}`} wide onClose={() => done(null)} footer={<Button onClick={() => void attempt(() => api('app:saveText', { suggestedName: `${s.unit}.log`, text }))}>Save as</Button>}>
        <pre className="output">{text || 'The log is empty.'}</pre>
      </Modal>
    ));
  };
  const list = data.filter((s) => `${s.unit} ${s.description}`.toLowerCase().includes(filter.toLowerCase()) && (state === 'all' || s.active === state));
  return (
    <>
      <Toolbar loading={loading} reload={reload}>
        <TextInput aria-label="Filter services" placeholder="Filter by name" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <select className="input" aria-label="State" value={state} onChange={(e) => setState(e.target.value)}>
          <option value="all">All states</option>
          <option value="active">Running</option>
          <option value="inactive">Stopped</option>
          <option value="failed">Failed</option>
        </select>
        <span className="muted grow">{plural(list.length, 'service')}</span>
      </Toolbar>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Service</th>
              <th>State</th>
              <th>At start-up</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((s) => (
              <tr key={s.unit}>
                <td>
                  {s.unit.replace(/\.service$/, '')}
                  {s.description !== s.unit && <small className="muted">{s.description}</small>}
                </td>
                <td>
                  <Badge tone={s.active === 'active' ? 'ok' : s.active === 'failed' ? 'bad' : 'muted'}>{s.active === 'active' ? (s.sub === 'running' ? 'Running' : `Active (${s.sub})`) : s.active === 'failed' ? 'Failed' : 'Stopped'}</Badge>
                </td>
                <td>
                  {s.enabled === 'enabled' || s.enabled === 'disabled' ? (
                    <Switch label={`Start ${s.unit} when the device starts`} checked={s.enabled === 'enabled'} disabled={busy !== ''} onChange={(on) => void act(s, on ? 'enable' : 'disable')} />
                  ) : (
                    <span className="muted" title={s.enabled === 'masked' ? 'Blocked, so nothing can start it.' : 'Something else starts this service, so it has no switch of its own.'}>
                      {s.enabled === 'masked' ? 'Blocked' : 'Automatic'}
                    </span>
                  )}
                </td>
                <td className="actions">
                  {busy === s.unit && <span className="spinner" />}
                  {s.active === 'active' ? <IconButton icon={Square} label={`Stop ${s.unit}`} disabled={busy !== ''} onClick={() => void act(s, 'stop')} /> : <IconButton icon={Play} label={`Start ${s.unit}`} disabled={busy !== '' || s.enabled === 'masked'} onClick={() => void act(s, 'start')} />}
                  <IconButton icon={RotateCcw} label={`Restart ${s.unit}`} disabled={busy !== '' || s.enabled === 'masked'} onClick={() => void act(s, 'restart')} />
                  <IconButton icon={FileText} label={`Log of ${s.unit}`} onClick={() => void logs(s)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

const TUNNEL_PRESETS = [
  { label: 'Web page', localPort: 8080, remotePort: 80 },
  { label: 'Node-RED', localPort: 1880, remotePort: 1880 },
  { label: 'VNC', localPort: 5900, remotePort: 5900 },
  { label: 'Cockpit', localPort: 9090, remotePort: 9090 },
  { label: 'Home Assistant', localPort: 8123, remotePort: 8123 }
];

function Network({ session }: { session: Session }) {
  const net = useRemote(() => api('network:get', { sessionId: session.id }), [session.id]);
  const tunnels = useRemote(() => api('tunnels:list', { sessionId: session.id }), [session.id]);
  const [form, setForm] = useState({ label: '', localPort: '8080', remoteHost: '127.0.0.1', remotePort: '80' });
  const open = async () => {
    // An empty field would count as 0, which stands for any free port.
    if (!form.localPort.trim()) return toast('error', 'Enter a port on this computer.');
    const made = await attempt(() => api('tunnels:create', { sessionId: session.id, label: form.label, localPort: Number(form.localPort), remoteHost: form.remoteHost, remotePort: Number(form.remotePort) }));
    if (made) toast('ok', `Port ${made.localPort} on this computer now leads to ${made.remoteHost}:${made.remotePort}.`);
    void tunnels.reload();
  };
  return (
    <div className="stack">
      <section className="card stack">
        <h2>Tunnels</h2>
        <p className="muted">A tunnel makes something on the device open on this computer, for example a web page at localhost:8080. Only this computer can use it, and it closes when you disconnect.</p>
        <div className="row wrap">
          {TUNNEL_PRESETS.map((p) => (
            <Button key={p.label} onClick={() => setForm({ label: p.label, localPort: String(p.localPort), remoteHost: '127.0.0.1', remotePort: String(p.remotePort) })}>
              {p.label}
            </Button>
          ))}
        </div>
        <form
          className="tunnel-form"
          onSubmit={(e) => {
            e.preventDefault();
            void open();
          }}
        >
          <Field label="Name">
            <TextInput value={form.label} placeholder="Web page" onChange={(e) => setForm({ ...form, label: e.target.value })} />
          </Field>
          <Field label="Port on this computer" className="is-port">
            <TextInput inputMode="numeric" value={form.localPort} onChange={(e) => setForm({ ...form, localPort: e.target.value })} />
          </Field>
          <Field label="Address there">
            <TextInput value={form.remoteHost} onChange={(e) => setForm({ ...form, remoteHost: e.target.value })} />
          </Field>
          <Field label="Port there" className="is-port">
            <TextInput inputMode="numeric" value={form.remotePort} onChange={(e) => setForm({ ...form, remotePort: e.target.value })} />
          </Field>
          <Button type="submit" kind="primary" icon={Plus}>
            Open tunnel
          </Button>
        </form>
        {tunnels.data && tunnels.data.length > 0 && (
          <ul className="list">
            {tunnels.data.map((t) => (
              <li key={t.id}>
                <b>{t.label}</b>
                <code className="grow">
                  localhost:{t.localPort} → {t.remoteHost}:{t.remotePort}
                </code>
                <Button icon={ExternalLink} onClick={() => void attempt(() => api('app:openExternal', { url: `http://localhost:${t.localPort}` }))}>
                  Open in browser
                </Button>
                <IconButton icon={X} label={`Close ${t.label}`} onClick={() => void api('tunnels:remove', { sessionId: session.id, id: t.id }).then(tunnels.reload)} />
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card stack">
        <Toolbar loading={net.loading} reload={net.reload}>
          <h2 className="grow">Open ports on the device</h2>
        </Toolbar>
        {net.error && <p className="form-error">{net.error}</p>}
        {net.data && (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Port</th>
                    <th>Type</th>
                    <th>Open to</th>
                    <th>Program</th>
                  </tr>
                </thead>
                <tbody>
                  {net.data.sockets
                    .toSorted((a, b) => a.port - b.port)
                    .map((s) => {
                      const who = /^(127\.|\[::1\])/.test(s.address) ? 'Only the device itself' : /^(0\.0\.0\.0|\*|\[::\])/.test(s.address) ? 'The whole network' : null;
                      return (
                        <tr key={`${s.proto}${s.address}${s.port}`}>
                          <td className="num">{s.port}</td>
                          <td>{s.proto.toUpperCase()}</td>
                          <td>
                            {who ? `${who} ` : ''}
                            <small className="muted">{s.address}</small>
                          </td>
                          <td>{s.process ? `${s.process} (${s.pid})` : <span className="muted">Not shown without sudo</span>}</td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
            <h3>Interfaces</h3>
            <ul className="list">
              {net.data.interfaces.map((i) => (
                <li key={i.name}>
                  <b>{i.name}</b>
                  <Badge tone={i.state === 'UP' ? 'ok' : 'muted'}>{i.state.toLowerCase()}</Badge>
                  <code className="grow">{i.addresses.join('  ')}</code>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}

function Tailscale({ session }: { session: Session }) {
  const { data, error, loading, reload } = useRemote(() => api('tailscale:status', { sessionId: session.id }), [session.id]);
  const [pings, setPings] = useState<Record<string, PingResult | 'busy'>>({});
  const [target, setTarget] = useState('127.0.0.1');
  const [scanning, setScanning] = useState('');
  const [scan, setScan] = useState<PortScanResult | null>(null);

  const ping = async (host: string) => {
    setPings((p) => ({ ...p, [host]: 'busy' }));
    const result = await attempt(() => api('tailscale:ping', { sessionId: session.id, target: host }));
    setPings(({ [host]: _old, ...rest }) => (result ? { ...rest, [host]: result } : rest));
  };
  const runScan = async (mode: 'quick' | 'full') => {
    setScanning(mode);
    const result = await attempt(() => api('portscan:run', { sessionId: session.id, target, mode }));
    if (result) setScan(result);
    setScanning('');
  };
  return (
    <div className="stack">
      <section className="card stack">
        <Toolbar loading={loading} reload={reload}>
          <h2 className="grow">Tailscale</h2>
        </Toolbar>
        {error && <p className="form-error">{error}</p>}
        {data && !data.installed && <p className="muted">Tailscale is not installed on {session.name}.</p>}
        {data?.installed && !data.running && <p className="muted">Tailscale is installed but not connected. Sign in with “sudo tailscale up” in the terminal.</p>}
        {data?.self && (
          <>
            <div className="row wrap">
              <b>{data.self.dnsName || data.self.hostname}</b>
              <code>{data.self.ip}</code>
              <span className="grow" />
              {data.sshEnabled === true && <Badge tone="ok">Tailscale SSH is on</Badge>}
              {data.sshEnabled === false && (
                <Button
                  onClick={async () => {
                    if (!(await confirm({ title: 'Turn on Tailscale SSH?', body: 'People your tailnet rules allow can then sign in without a password. If you are connected through Tailscale now, this connection may drop.', action: 'Turn on' }))) return;
                    await attempt(() => withSudo(session.id, () => api('tailscale:enableSsh', { sessionId: session.id })));
                    void reload();
                  }}
                >
                  Turn on Tailscale SSH
                </Button>
              )}
            </div>
            <ul className="list">
              {data.peers.map((p) => {
                const result = pings[p.ip];
                return (
                  <li key={p.dnsName || p.ip}>
                    <span className={`dot ${p.online ? 'is-on' : 'is-off'}`} aria-label={p.online ? 'Online' : 'Offline'} />
                    <div className="grow">
                      <b>{p.hostname}</b>
                      <small className="muted">
                        {p.ip} · {p.os || 'unknown system'} · {p.online ? 'online' : 'offline'}
                        {p.path && ` · ${p.path}`}
                      </small>
                    </div>
                    {result && result !== 'busy' && <Badge tone={result.reachable ? 'ok' : 'bad'}>{result.reachable ? `${result.latencyMs ?? '?'} ms ${result.path}` : 'No answer'}</Badge>}
                    <Button kind="ghost" busy={result === 'busy'} disabled={!p.online} onClick={() => void ping(p.ip)}>
                      Ping
                    </Button>
                    <Button kind="ghost" onClick={() => void api('app:clipboardWrite', { text: p.ip }).then(() => toast('ok', 'Address copied.'))}>
                      Copy
                    </Button>
                    <Button kind="ghost" onClick={() => setTarget(p.ip)}>
                      Scan
                    </Button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>
      <section className="card stack">
        <h2>Port scan</h2>
        <p className="muted">Runs on {session.name}. Only scan machines that are yours or that you have permission to test.</p>
        <div className="row wrap is-end">
          <Field label="Address to scan">
            <TextInput value={target} onChange={(e) => setTarget(e.target.value.trim())} />
          </Field>
          <Button icon={Radar} kind="primary" busy={scanning === 'quick'} disabled={!target || scanning !== ''} onClick={() => void runScan('quick')}>
            Quick, 50 ports
          </Button>
          <Button busy={scanning === 'full'} disabled={!target || scanning !== ''} onClick={() => void runScan('full')}>
            Full, 1,000 ports
          </Button>
        </div>
        {scan && (
          <>
            <p>
              {plural(scan.ports.length, 'open port')} on {scan.target}, found in {millis(scan.durationMs)}
              {scan.source === 'ss' && '. nmap is not installed, so this is the device’s own list'}.
            </p>
            {scan.ports.length > 0 && (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Port</th>
                      <th>Service</th>
                      <th>{scan.source === 'nmap' ? 'Version' : 'Address'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scan.ports.map((p, i) => (
                      <tr key={i}>
                        <td className="num">
                          {p.port}/{p.protocol}
                        </td>
                        <td>{p.service}</td>
                        <td>{p.version}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <details>
              <summary>Full output</summary>
              <pre className="output">{scan.output}</pre>
            </details>
          </>
        )}
      </section>
    </div>
  );
}

const CRON_PRESETS = [
  ['Every 5 minutes', '*/5 * * * *'],
  ['Every hour', '0 * * * *'],
  ['Every night at 3:00', '0 3 * * *'],
  ['Every Monday at 8:00', '0 8 * * 1'],
  ['When the device starts', '@reboot']
] as const;

/** Changes that are not saved yet, by device. They stay while you look at another screen. */
const drafts = new Map<string, { text: string; base: string }>();

function Schedule({ session }: { session: Session }) {
  const { data: loaded, setData, error, loading, reload } = useRemote(() => api('cron:get', { sessionId: session.id }), [session.id]);
  const [draft, setDraft] = useState(drafts.get(session.id));
  const [busy, setBusy] = useState(false);
  // A draft keeps the schedule it started from, so saving still notices a change made somewhere else.
  const data = draft?.base ?? loaded;
  const text = draft?.text ?? data ?? '';
  const change = (next: string, base = data) => {
    const kept = base !== null && next !== base ? { text: next, base } : undefined;
    if (kept) drafts.set(session.id, kept);
    else drafts.delete(session.id);
    markUnsaved(`schedule-${session.id}`, kept ? `Schedule of ${session.name}` : null);
    setDraft(kept);
  };
  if (data === null) return error ? <Failed error={error} retry={reload} /> : <Loading />;
  const dirty = text !== data;
  const refresh = async () => {
    if (dirty && !(await confirm({ title: 'Discard your changes?', body: 'Reloading replaces what you typed with the schedule on the device.', action: 'Discard', danger: true }))) return;
    change(data);
    await reload();
  };
  return (
    <section className="card stack">
      <Toolbar loading={loading} reload={() => void refresh()}>
        <h2 className="grow">Scheduled commands for {session.username}</h2>
      </Toolbar>
      <p className="muted">One per line: minute, hour, day, month, weekday, then the command. Lines that start with # are notes.</p>
      <div className="row wrap">
        <span className="muted">Add a line</span>
        {CRON_PRESETS.map(([label, when]) => (
          <Button key={label} disabled={busy} onClick={() => change(`${text}${text && !text.endsWith('\n') ? '\n' : ''}${when} /path/to/command\n`)}>
            {label}
          </Button>
        ))}
      </div>
      <textarea className="input mono" rows={16} spellCheck={false} aria-label="Schedule" placeholder="0 3 * * * /home/pi/backup.sh" readOnly={busy} value={text} onChange={(e) => change(e.target.value)} />
      {error && <p className="form-error">{error}</p>}
      <div className="row">
        <span className="grow" />
        <Button disabled={!dirty} onClick={() => change(data)}>
          Undo changes
        </Button>
        <Button
          kind="primary"
          busy={busy}
          disabled={!dirty}
          onClick={async () => {
            setBusy(true);
            const saved = await attempt(() => api('cron:set', { sessionId: session.id, text, expected: data }), 'The schedule was saved.');
            if (saved !== undefined) {
              setData(saved);
              change(saved, saved);
            }
            setBusy(false);
          }}
        >
          Save
        </Button>
      </div>
    </section>
  );
}

const SWITCHES: { key: PiConfigKey; name: string; text: string; warnOff?: string; warnOn?: string }[] = [
  { key: 'ssh', name: 'SSH', text: 'Lets PiPulse and other programs sign in over the network.', warnOff: 'PiPulse connects through SSH. If you turn it off you can’t reconnect without a screen and keyboard.' },
  { key: 'i2c', name: 'I2C', text: 'For sensors and small displays on GPIO 2 and 3.' },
  { key: 'spi', name: 'SPI', text: 'For fast displays and converters on GPIO 7 to 11.' },
  { key: 'serial', name: 'Serial port', text: 'UART on GPIO 14 and 15.' },
  { key: 'onewire', name: '1-Wire', text: 'For sensors such as the DS18B20, on GPIO 4.' },
  { key: 'camera', name: 'Camera detection', text: 'Finds official camera modules automatically.' },
  { key: 'vnc', name: 'VNC', text: 'Shows the desktop on another computer.' },
  { key: 'fan', name: 'GPIO case fan', text: 'Runs a fan wired to GPIO 14 above 80 °C. The Pi 5 Active Cooler does not need this.', warnOn: 'This uses GPIO 14, which is also the serial port’s transmit pin.' }
];

function Switches({ session }: { session: Session }) {
  const { data, setData, error, loading, reload } = useRemote(() => withSudo(session.id, () => api('piconfig:get', { sessionId: session.id })), [session.id]);
  const [busy, setBusy] = useState<PiConfigKey | ''>('');
  const [changed, setChanged] = useState(false);
  const flip = async (s: (typeof SWITCHES)[number], enabled: boolean) => {
    const warning = enabled ? s.warnOn : s.warnOff;
    if (warning && !(await confirm({ title: `Turn ${enabled ? 'on' : 'off'} ${s.name}?`, body: warning, action: `Turn ${enabled ? 'on' : 'off'}`, danger: true }))) return;
    setBusy(s.key);
    const next = await attempt(() => withSudo(session.id, () => api('piconfig:set', { sessionId: session.id, key: s.key, enabled })));
    if (next) {
      setData(next);
      setChanged(true);
    }
    setBusy('');
  };
  const power = async (action: 'reboot' | 'poweroff') => {
    if (!(await powerAction(session, action))) return;
    const done = await attempt(() => withSudo(session.id, async () => (await api('power:action', { sessionId: session.id, action }), true)));
    if (done) toast('info', action === 'reboot' ? `${session.name} is restarting. Reconnect in about a minute.` : `${session.name} is shutting down.`);
  };
  return (
    <div className="stack">
      <section className="card stack">
        <Toolbar loading={loading} reload={reload}>
          <h2 className="grow">Raspberry Pi switches</h2>
        </Toolbar>
        {error && <p className="callout">{error}</p>}
        {!data && !error && <Loading />}
        {changed && <p className="callout callout-warn">Some of these only take effect after a restart.</p>}
        {data && (
          <ul className="list">
            {SWITCHES.map((s) => (
              <li key={s.key}>
                <div className="grow">
                  <b>{s.name}</b>
                  <small className="muted">{s.text}</small>
                </div>
                {busy === s.key && <span className="spinner" />}
                {data[s.key] === null ? <span className="muted">Not on this system</span> : <Switch label={s.name} checked={data[s.key] === true} disabled={busy !== ''} onChange={(on) => void flip(s, on)} />}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card row wrap">
        <h2 className="grow">Power</h2>
        <Button icon={RotateCcw} onClick={() => void power('reboot')}>
          Restart
        </Button>
        <Button icon={Power} kind="danger" onClick={() => void power('poweroff')}>
          Shut down
        </Button>
      </section>
    </div>
  );
}

export function System({ session }: { session: Session }) {
  const [tab, setTab] = useState<TabName>('processes');
  const Body = { processes: Processes, services: Services, network: Network, tailscale: Tailscale, schedule: Schedule, switches: Switches }[tab];
  return (
    <main className="page">
      <div className="subnav" role="tablist" aria-label="System">
        {TABS.map(([name, label]) => (
          <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => setTab(name)}>
            {label}
          </button>
        ))}
      </div>
      {session.connected ? <Body key={`${tab}-${session.id}`} session={session} /> : <Empty icon={Unplug} title={`${session.name} is not connected`} />}
    </main>
  );
}

