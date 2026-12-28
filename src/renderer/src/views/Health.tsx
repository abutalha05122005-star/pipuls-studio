import { CircleCheck, Pause, Play, RefreshCw, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { HEADER, type HeaderPin } from '@shared/pinout';
import type { Input } from '@shared/contract';
import type { GpioPin, GpioPull, GpioState, Session, Telemetry } from '@shared/types';
import { Sparkline } from '../components/Sparkline';
import { Badge, Button, Empty, IconButton, Loading, Meter, Segmented } from '../components/ui';
import { api, messageOf } from '../lib/api';
import { confirm, withSudo } from '../lib/dialogs';
import { duration, megabytes, plural, rate } from '../lib/format';
import { attempt, toast, useStore } from '../lib/store';

const percent = (n: number | null) => (n === null ? '–' : `${Math.round(n)}%`);

function Power({ t }: { t: Telemetry }) {
  const f = t.thermal.throttle;
  if (!f) return null;
  const now = [f.underVoltage && 'the power supply is too weak', f.throttled && 'the processor is slowed down', f.freqCapped && 'the clock speed is capped', f.softTempLimit && 'it is close to its temperature limit'].filter((x) => x !== false);
  if (now.length) {
    return (
      <p className="callout callout-bad">
        <TriangleAlert size={18} aria-hidden />
        <span>
          Right now {now.join(', and ')}.{f.underVoltage && ' Use the official power supply and a short, thick cable.'}
        </span>
      </p>
    );
  }
  if (f.occurredSinceBoot) {
    return (
      <p className="callout callout-warn">
        <TriangleAlert size={18} aria-hidden />
        <span>Everything is fine now, but power or heat trouble has slowed this device down since it started. Code {f.hex}.</span>
      </p>
    );
  }
  return (
    <p className="callout callout-ok">
      <CircleCheck size={18} aria-hidden />
      <span>Power and temperature have been fine since it started.</span>
    </p>
  );
}

function Vitals({ session }: { session: Session }) {
  const vitals = useStore((s) => s.vitals[session.id]);
  const paused = useStore((s) => s.paused);
  const t = vitals?.latest;
  if (!t && paused) {
    return (
      <Empty icon={Pause} title="Readings are paused" action={<Button icon={Play} onClick={() => useStore.setState({ paused: false })}>Resume</Button>} />
    );
  }
  if (!t) return vitals?.error ? <Empty icon={TriangleAlert} title="No readings">{vitals.error}</Empty> : <Loading text="Taking the first reading…" />;
  const { trend } = vitals;
  const { memory: m, cpu, thermal } = t;
  return (
    <section aria-label="Health" className="stack health">
      <div className="row wrap">
        <h2 className="grow">Health</h2>
        <span className="muted">
          {session.system.model || session.system.hostname} · up {duration(t.uptimeSeconds)}
        </span>
        <Button icon={paused ? Play : Pause} onClick={() => useStore.setState({ paused: !paused })}>
          {paused ? 'Resume' : 'Pause'}
        </Button>
      </div>
      {vitals.error && <p className="callout callout-warn">The last reading failed: {vitals.error}</p>}
      <Power t={t} />
      <div className="tiles">
        <article className="card tile">
          <h3>Processor</h3>
          <strong>{percent(cpu.usagePercent)}</strong>
          <Sparkline label="Processor use" values={trend.cpu} max={100} format={percent} />
          <small className="muted">
            Load {cpu.loadAvg.map((l) => l.toFixed(2)).join('  ')}
            {cpu.freqMhz !== null && ` · ${cpu.freqMhz} MHz`}
            {cpu.governor && ` · ${cpu.governor}`}
          </small>
        </article>
        <article className="card tile">
          <h3>Temperature</h3>
          <strong>{thermal.tempC === null ? 'No sensor' : `${thermal.tempC.toFixed(1)} °C`}</strong>
          {trend.temp.length > 0 && <Sparkline label="Temperature" values={trend.temp} min={20} max={85} format={(n) => `${n.toFixed(1)} °C`} />}
          <small className="muted">{thermal.fanRpm === null ? 'No fan reading' : `Fan ${thermal.fanRpm} rpm`}</small>
        </article>
        <article className="card tile">
          <h3>Memory</h3>
          <strong>{percent(m.usagePercent)}</strong>
          <Sparkline label="Memory use" values={trend.mem} max={100} format={percent} />
          <small className="muted">
            {megabytes(m.usedMb)} of {megabytes(m.totalMb)}
            {m.swapTotalMb > 0 && ` · swap ${megabytes(m.swapUsedMb)} of ${megabytes(m.swapTotalMb)}`}
          </small>
        </article>
        <article className="card tile">
          <h3>Network in</h3>
          <strong>{rate(trend.rx.at(-1) ?? null)}</strong>
          <Sparkline label="Network in" values={trend.rx} format={rate} />
          <small className="muted">Out {rate(trend.tx.at(-1) ?? null)}</small>
        </article>
      </div>
      <div className="grid-3">
        <article className="card">
          <h3>Cores</h3>
          <ul className="meters">
            {cpu.cores.map((c, i) => (
              <li key={i}>
                <span>Core {i + 1}</span>
                <Meter label={`Core ${i + 1}`} value={c} warn={85} bad={101} />
                <b>{percent(c)}</b>
              </li>
            ))}
          </ul>
        </article>
        <article className="card">
          <h3>Disks</h3>
          <ul className="meters is-tall">
            {t.disks.map((d) => (
              <li key={d.mount} title={`${d.device}, ${d.fstype}`}>
                <span>{d.mount}</span>
                <Meter label={`Disk ${d.mount}`} value={d.usagePercent} />
                <b>
                  {megabytes(d.usedMb)} of {megabytes(d.totalMb)}
                </b>
              </li>
            ))}
          </ul>
        </article>
        <article className="card">
          <h3>Network</h3>
          <table className="mini">
            <tbody>
              {t.network.map((n) => (
                <tr key={n.name}>
                  <th>
                    {n.name}
                    <small className="muted">
                      {n.ip || 'no address'}
                      {n.signalDbm !== null && ` · ${n.signalDbm} dBm`}
                    </small>
                  </th>
                  <td>in {rate(n.rxKbps)}</td>
                  <td>out {rate(n.txKbps)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </article>
      </div>
    </section>
  );
}

const MODE_NAMES: Record<string, string> = { in: 'Input', out: 'Output', off: 'Not used' };
const modeName = (mode: string) => MODE_NAMES[mode] ?? `Special function (${mode.toUpperCase()})`;
type Bus = 'all' | 'I2C' | 'SPI' | 'UART' | 'PWM';
type Change = Input<'gpio:set'>['changes'][number];

function Inspector({ pin, live, busy, canSwitchOff, change }: { pin: HeaderPin; live: GpioPin | undefined; busy: boolean; canSwitchOff: boolean; change: (c: Change) => void }) {
  const bcm = pin.bcm;
  if (pin.type !== 'gpio' || bcm === null) {
    return (
      <div className="inspector card">
        <h3>
          Pin {pin.pin}: {pin.name}
        </h3>
        <p className="muted">{pin.type === 'eeprom' ? 'Reserved for identifying add-on boards. PiPulse leaves it alone.' : pin.type === 'gnd' ? 'Ground.' : `Always on. Never connect it to ground or to a GPIO pin${pin.type === '5v' ? ': 5 volts damages them' : ''}.`}</p>
      </div>
    );
  }
  if (!live) return <div className="inspector card muted">No reading for this pin.</div>;
  const special = live.mode !== 'in' && live.mode !== 'out' && live.mode !== 'off';
  return (
    <div className="inspector card">
      <h3>
        Pin {pin.pin}: {pin.name}
      </h3>
      <p className="muted">
        Usual role: {pin.fn}. Now: {modeName(live.mode)}
        {live.func && special && `, ${live.func}`}.
      </p>
      {special && <p className="callout callout-warn">A driver is using this pin. Changing it can stop whatever is connected.</p>}
      <div className="field">
        <span className="field-label">Direction</span>
        <Segmented
          label="Direction"
          value={live.mode}
          options={[
            { value: 'in', label: 'Input' },
            { value: 'out', label: 'Output' },
            ...(canSwitchOff ? [{ value: 'off', label: 'Not used' }] : [])
          ]}
          onChange={(mode) => change({ bcm, mode: mode as 'in' | 'out' | 'off' })}
        />
      </div>
      <div className="field">
        <span className="field-label">Level</span>
        {live.mode === 'out' ? (
          <Segmented
            label="Level"
            value={String(live.level)}
            options={[
              { value: '0', label: 'Low (0 V)' },
              { value: '1', label: 'High (3.3 V)' }
            ]}
            onChange={(v) => change({ bcm, level: v === '1' ? 1 : 0 })}
          />
        ) : (
          <span>{live.level === null ? 'Unknown' : live.level ? 'Reads high' : 'Reads low'}</span>
        )}
      </div>
      <div className="field">
        <span className="field-label">Pull resistor</span>
        <Segmented
          label="Pull resistor"
          value={live.pull ?? ''}
          options={[
            { value: 'none', label: 'None' },
            { value: 'up', label: 'Up' },
            { value: 'down', label: 'Down' }
          ]}
          onChange={(pull) => change({ bcm, pull: pull as GpioPull })}
        />
      </div>
      {busy && <span className="spinner" />}
    </div>
  );
}

function Gpio({ session }: { session: Session }) {
  const [state, setState] = useState<GpioState | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [bus, setBus] = useState<Bus>('all');
  const [chosen, setChosen] = useState<HeaderPin>(HEADER[10] as HeaderPin);

  const sync = useCallback(async () => {
    setBusy(true);
    try {
      const next = await withSudo(session.id, () => api('gpio:get', { sessionId: session.id }));
      if (next) setState(next);
      setError(next ? '' : 'Reading the pins of this device needs your sudo password.');
    } catch (err) {
      setError(messageOf(err));
    }
    setBusy(false);
  }, [session.id]);
  useEffect(() => void sync(), [sync]);

  const apply = async (changes: Change[]): Promise<boolean> => {
    const special = changes.map((c) => state?.pins.find((p) => p.bcm === c.bcm)).filter((p) => p && /^a\d/.test(p.mode));
    if (special.length && !(await confirm({ title: `Take over GPIO ${special[0]?.bcm}?`, body: `A driver is using it as ${special[0]?.func || 'a special function'}. Changing it can stop whatever is connected.`, action: 'Change it', danger: true }))) return false;
    setBusy(true);
    const next = await attempt(() => withSudo(session.id, () => api('gpio:set', { sessionId: session.id, changes })));
    if (next) setState(next);
    setBusy(false);
    return next !== undefined;
  };

  if (error && !state) return <Empty icon={TriangleAlert} title="The pins could not be read" action={<Button onClick={() => void sync()}>Try again</Button>}>{error}</Empty>;
  if (!state) return <Loading text="Reading the pins…" />;
  if (!state.tool) {
    return (
      <section>
        <h2>GPIO</h2>
        <p className="muted">{session.name} has no GPIO tool, so there are no pins to show. On a Raspberry Pi, install raspi-utils to get pinctrl.</p>
      </section>
    );
  }

  const live = (pin: HeaderPin) => state.pins.find((p) => p.bcm === pin.bcm);
  // Only the Raspberry Pi 5 family can disconnect a pin, and its pins start that way.
  const canSwitchOff = state.tool === 'pinctrl' && (/Raspberry Pi (5|500|Compute Module 5)/.test(session.system.model) || state.pins.some((p) => p.mode === 'off'));
  const highOutputs = state.pins.filter((p) => p.mode === 'out' && p.level === 1);
  const pinButton = (pin: HeaderPin) => {
    const now = live(pin);
    const level = pin.type === 'gpio' && now ? (now.level === 1 ? 'is-high' : 'is-low') : '';
    const label = pin.type === 'gpio' && now ? `${pin.name}, pin ${pin.pin}, ${modeName(now.mode)}, ${now.level === null ? 'unknown' : now.level ? 'high' : 'low'}` : `${pin.name}, pin ${pin.pin}`;
    return (
      <button key={pin.pin} type="button" aria-label={label} title={label} aria-pressed={chosen.pin === pin.pin} className={`pin pin-${pin.type} ${level} ${now?.mode === 'out' ? 'is-out' : ''} ${bus !== 'all' && pin.bus !== bus ? 'is-dim' : ''}`} onClick={() => setChosen(pin)}>
        <span className="pin-text">
          <b>{pin.name}</b>
          <small>{pin.type === 'gpio' && now ? `${now.mode === 'in' ? 'in' : now.mode === 'out' ? 'out' : now.mode} · ${now.level === null ? '–' : now.level ? 'high' : 'low'}` : pin.fn}</small>
        </span>
        <i>{pin.pin}</i>
      </button>
    );
  };

  return (
    <section aria-label="GPIO" className="stack">
      <div className="row wrap">
        <h2 className="grow">GPIO</h2>
        <Segmented<Bus>
          label="Highlight"
          value={bus}
          options={[
            { value: 'all', label: 'All pins' },
            { value: 'I2C', label: 'I2C' },
            { value: 'SPI', label: 'SPI' },
            { value: 'UART', label: 'UART' },
            { value: 'PWM', label: 'PWM' }
          ]}
          onChange={setBus}
        />
        <Button
          disabled={!highOutputs.length || busy}
          title="Inputs and pins used by drivers are left alone"
          onClick={async () => {
            if (!(await confirm({ title: `Set ${plural(highOutputs.length, 'output')} low?`, body: `GPIO ${highOutputs.map((p) => p.bcm).join(', ')}. Inputs and pins used by drivers are left alone.`, action: 'Set low' }))) return;
            if (await apply(highOutputs.map((p) => ({ bcm: p.bcm, level: 0 as const })))) toast('ok', 'Outputs are low.');
          }}
        >
          All outputs low
        </Button>
        <IconButton icon={RefreshCw} label="Read the pins again" disabled={busy} onClick={() => void sync()} />
      </div>
      <div className="gpio">
        <div className="header-40" role="group" aria-label="40-pin header">
          {HEADER.map(pinButton)}
        </div>
        <Inspector pin={chosen} live={live(chosen)} busy={busy} canSwitchOff={canSwitchOff} change={(c) => void apply([c])} />
      </div>
    </section>
  );
}

export function Health({ session }: { session: Session }) {
  return (
    <main className="page">
      <Vitals session={session} />
      <Gpio session={session} />
    </main>
  );
}
