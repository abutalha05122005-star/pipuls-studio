import { ArrowDownToLine, ArrowUpFromLine, CircleAlert, CircleCheck, FolderOpen, Info, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { asRoot } from '@shared/shell';
import type { Snippet } from '@shared/types';
import { api } from '../lib/api';
import { connectDevice, disconnectDevice } from '../lib/actions';
import { bytes, plural } from '../lib/format';
import { attempt, dismissToast, go, useActive, useStore } from '../lib/store';
import { openTab, sendToTerminal } from '../lib/terminals';
import { DEVICE_VIEWS } from './Nav';
import { Button, IconButton } from './ui';

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const dialogs = useStore((s) => s.dialogs.length);
  const ref = useRef<HTMLDivElement>(null);
  // An open dialog covers everything else on the page. Showing the messages again puts them on top of it.
  useEffect(() => {
    ref.current?.hidePopover();
    if (toasts.length) ref.current?.showPopover();
  }, [toasts, dialogs]);
  const Icon = { ok: CircleCheck, error: CircleAlert, info: Info };
  return (
    <div className="toasts" role="status" aria-live="polite" popover="manual" ref={ref}>
      {toasts.map((t) => {
        const I = Icon[t.kind];
        return (
          <div key={t.id} className={`toast toast-${t.kind}`}>
            <I size={17} aria-hidden />
            <span>{t.text}</span>
            <IconButton icon={X} size={14} label="Dismiss" onClick={() => dismissToast(t.id)} />
          </div>
        );
      })}
    </div>
  );
}

export function Notices() {
  const notices = useStore((s) => s.info?.notices);
  return notices?.map((n) => (
    <div key={n.id} className="notice" role="alert">
      <Info size={16} aria-hidden />
      <span>{n.text}</span>
      {/https:\/\/\S+/.test(n.text) && <Button onClick={() => void attempt(() => api('app:openExternal', { url: /https:\/\/\S+/.exec(n.text)?.[0] as string }))}>Open link</Button>}
      <IconButton
        icon={X}
        label="Dismiss"
        onClick={() => {
          void api('app:dismissNotice', { id: n.id });
          useStore.setState((s) => (s.info ? { info: { ...s.info, notices: s.info.notices.filter((x) => x.id !== n.id) } } : {}));
        }}
      />
    </div>
  ));
}

export function TransfersDrawer() {
  const transfers = useStore((s) => s.transfers);
  const open = useStore((s) => s.transfersOpen);
  const sessions = useStore((s) => s.sessions);
  if (!open) return null;
  const running = transfers.filter((t) => t.finishedAt === null).length;
  return (
    <aside className="drawer" aria-label="Transfers">
      <header>
        <h2>Transfers</h2>
        <span className="muted">{running ? `${running} running` : plural(transfers.length, 'finished', 'finished')}</span>
        <Button kind="ghost" disabled={transfers.length === running} onClick={() => void attempt(() => api('transfers:clear'))}>
          Clear finished
        </Button>
        <IconButton icon={X} label="Close" onClick={() => useStore.setState({ transfersOpen: false })} />
      </header>
      {transfers.length === 0 && <p className="muted pad">Files you upload or download show up here.</p>}
      <ul>
        {transfers.map((t) => {
          const percent = t.status === 'done' ? 100 : t.totalBytes ? Math.min(100, (t.bytes / t.totalBytes) * 100) : 0;
          const Icon = t.direction === 'upload' ? ArrowUpFromLine : ArrowDownToLine;
          return (
            <li key={t.id} className={`transfer is-${t.status}`}>
              <Icon size={16} aria-label={t.direction === 'upload' ? 'Upload' : 'Download'} />
              <div>
                <b title={t.source}>{t.name}</b>
                <div className="progress" role="progressbar" aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100}>
                  <span style={{ width: `${percent}%` }} />
                </div>
                <small>
                  {t.status === 'queued' && 'Waiting'}
                  {t.status === 'running' && `${bytes(t.bytes)} of ${bytes(t.totalBytes)} · ${bytes(t.speedBps)}/s`}
                  {t.status === 'done' && `${bytes(t.bytes)} ${t.direction === 'upload' ? 'to' : 'from'} ${sessions.find((s) => s.id === t.sessionId)?.name ?? 'device'}`}
                  {t.status === 'cancelled' && 'Cancelled'}
                  {t.status === 'failed' && t.error}
                </small>
              </div>
              {t.finishedAt === null && <IconButton icon={X} label={`Cancel ${t.name}`} onClick={() => void api('transfers:cancel', { id: t.id })} />}
              {t.status === 'done' && t.direction === 'download' && <IconButton icon={FolderOpen} label="Show in Explorer" onClick={() => void attempt(() => api('local:reveal', { path: t.target }))} />}
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

interface Entry {
  id: string;
  group: string;
  label: string;
  detail: string;
  run: () => void;
}

export function Palette() {
  const open = useStore((s) => s.paletteOpen);
  return open ? <PaletteBody /> : null;
}

function PaletteBody() {
  const profiles = useStore((s) => s.profiles);
  const sessions = useStore((s) => s.sessions);
  const active = useActive();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const list = useRef<HTMLUListElement>(null);
  const close = () => useStore.setState({ paletteOpen: false });
  useEffect(() => void api('snippets:list').then(setSnippets, () => {}), []);

  const entries = useMemo<Entry[]>(() => {
    const connected = new Set(sessions.filter((s) => s.connected).map((s) => s.id));
    return [
      ...(sessions.length ? DEVICE_VIEWS : []).map((v) => ({ id: v.view, group: 'Go to', label: v.label, detail: '', run: () => go(v.view) })),
      { id: 'devices', group: 'Go to', label: 'Devices', detail: '', run: () => go('devices') },
      { id: 'security', group: 'Go to', label: 'Security', detail: '', run: () => go('security') },
      ...profiles.filter((p) => !connected.has(p.id)).map((p) => ({ id: `c-${p.id}`, group: 'Connect', label: p.name, detail: `${p.username}@${p.host}`, run: () => void connectDevice(p) })),
      ...sessions.map((s) => ({ id: `d-${s.id}`, group: 'Disconnect', label: s.name, detail: s.host, run: () => void disconnectDevice(s) })),
      ...(active?.connected
        ? [
            { id: 'new-tab', group: 'Terminal', label: 'New terminal tab', detail: active.name, run: () => (openTab(active.id, true), go('terminal')) },
            ...snippets.map((s) => ({
              id: s.id,
              group: 'Type into terminal',
              label: s.title,
              detail: s.command,
              run: () => {
                go('terminal');
                sendToTerminal(active.id, s.sudo ? asRoot(s.command) : s.command);
              }
            }))
          ]
        : [])
    ];
  }, [profiles, sessions, active, snippets]);

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = entries.filter((e) => words.every((w) => `${e.group} ${e.label} ${e.detail}`.toLowerCase().includes(w))).slice(0, 60);
  const at = Math.min(index, shown.length - 1);
  useEffect(() => void list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }), [at]);
  const choose = (e: Entry | undefined) => {
    if (!e) return;
    close();
    e.run();
  };

  return (
    <div className="palette-back" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-label="Search">
        <div className="palette-input">
          <Search size={17} aria-hidden />
          <input
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={shown[at] ? `palette-${shown[at].id}` : undefined}
            placeholder="Search screens, devices and commands"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') setIndex(Math.min(at + 1, shown.length - 1));
              else if (e.key === 'ArrowUp') setIndex(Math.max(at - 1, 0));
              else if (e.key === 'Enter') choose(shown[at]);
              else if (e.key === 'Escape') close();
              else return;
              e.preventDefault();
            }}
          />
        </div>
        <ul id="palette-list" role="listbox" ref={list}>
          {shown.map((e, i) => (
            <li key={e.id} id={`palette-${e.id}`} role="option" aria-selected={i === at} onMouseMove={() => setIndex(i)} onClick={() => choose(e)}>
              <small>{e.group}</small>
              <span>{e.label}</span>
              <code>{e.detail}</code>
            </li>
          ))}
          {shown.length === 0 && <li className="muted">Nothing matches “{query}”.</li>}
        </ul>
      </div>
    </div>
  );
}
