import { Pause, Plus, Unplug } from 'lucide-react';
import logo from '../logo.png';
import { disconnectDevice } from '../lib/actions';
import { go, useActive, useStore } from '../lib/store';
import { IconButton } from './ui';

export function TitleBar() {
  const sessions = useStore((s) => s.sessions);
  const activeId = useStore((s) => s.activeId);
  const paused = useStore((s) => s.paused);
  const active = useActive();
  const vitals = useStore((s) => (s.activeId ? s.vitals[s.activeId] : undefined));
  const t = active?.connected ? vitals?.latest : null;

  return (
    <header className="titlebar">
      <img src={logo} alt="" width={20} height={20} />
      <strong>PiPulse Studio</strong>
      <nav className="device-tabs" aria-label="Connected devices">
        {sessions.map((s) => (
          <button key={s.id} type="button" className={s.id === activeId ? 'is-active' : ''} aria-current={s.id === activeId || undefined} title={`${s.username}@${s.host}`} onClick={() => useStore.setState((x) => ({ activeId: s.id, view: x.view === 'devices' ? 'workspace' : x.view }))}>
            <span className={`dot ${s.connected ? 'is-on' : 'is-off'}`} style={s.connected ? { background: s.color } : undefined} />
            {s.name}
            {!s.connected && <span className="muted">offline</span>}
          </button>
        ))}
        <IconButton icon={Plus} label="Connect another device" onClick={() => go('devices')} />
      </nav>
      {active?.connected && (
        <div className="vitals" aria-label={`${active.name} right now`}>
          {paused && <Pause size={13} aria-label="Paused" />}
          <span>
            CPU <b>{t?.cpu.usagePercent == null ? '–' : `${Math.round(t.cpu.usagePercent)}%`}</b>
          </span>
          {t?.thermal.tempC != null && (
            <span className={t.thermal.tempC >= 80 ? 'is-hot' : ''}>
              Temp <b>{Math.round(t.thermal.tempC)}°C</b>
            </span>
          )}
          <span>
            Memory <b>{t ? `${Math.round(t.memory.usagePercent)}%` : '–'}</b>
          </span>
          <IconButton icon={Unplug} label={`Disconnect ${active.name}`} onClick={() => void disconnectDevice(active)} />
        </div>
      )}
    </header>
  );
}
