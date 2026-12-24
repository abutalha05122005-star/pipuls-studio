import { Activity, ArrowDownUp, Columns2, Command, FolderTree, MonitorSmartphone, ServerCog, ShieldCheck, SquareTerminal, type LucideIcon } from 'lucide-react';
import { go, useStore, type View } from '../lib/store';

export const DEVICE_VIEWS: { view: View; label: string; icon: LucideIcon }[] = [
  { view: 'workspace', label: 'Workspace', icon: Columns2 },
  { view: 'terminal', label: 'Terminal', icon: SquareTerminal },
  { view: 'files', label: 'Files', icon: FolderTree },
  { view: 'health', label: 'GPIO & Health', icon: Activity },
  { view: 'system', label: 'System', icon: ServerCog }
];

export function Nav() {
  const view = useStore((s) => s.view);
  const hasSession = useStore((s) => s.sessions.length > 0);
  const running = useStore((s) => s.transfers.filter((t) => t.finishedAt === null).length);
  const item = (v: View, label: string, Icon: LucideIcon, hint: string, disabled = false) => (
    <button key={v} type="button" className={`nav-item ${view === v ? 'is-active' : ''}`} aria-current={view === v ? 'page' : undefined} disabled={disabled} title={disabled ? 'Connect to a device first' : hint} onClick={() => go(v)}>
      <Icon size={19} aria-hidden />
      <span>{label}</span>
    </button>
  );
  return (
    <nav className="nav" aria-label="Main">
      {item('devices', 'Devices', MonitorSmartphone, 'Devices')}
      <hr />
      {DEVICE_VIEWS.map((v, i) => item(v.view, v.label, v.icon, `${v.label} (Alt+${i + 1})`, !hasSession))}
      <div className="nav-space" />
      {item('security', 'Security', ShieldCheck, 'Security')}
      <button type="button" className="nav-item" title="Transfers" onClick={() => useStore.setState((s) => ({ transfersOpen: !s.transfersOpen }))}>
        <ArrowDownUp size={19} aria-hidden />
        <span>Transfers</span>
        {running > 0 && <i className="nav-count">{running}</i>}
      </button>
      <button type="button" className="nav-item" title="Search everything (Ctrl+K)" onClick={() => useStore.setState({ paletteOpen: true })}>
        <Command size={19} aria-hidden />
        <span>Search</span>
      </button>
    </nav>
  );
}
