import { RotateCw, Unplug } from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
import type { Session } from '@shared/types';
import { DEVICE_VIEWS, Nav } from './components/Nav';
import { Notices, Palette, Toasts, TransfersDrawer } from './components/Overlays';
import { TitleBar } from './components/TitleBar';
import { Button, Loading } from './components/ui';
import { connectDevice } from './lib/actions';
import { api } from './lib/api';
import { go, useActive, useStore } from './lib/store';
import { Devices } from './views/Devices';
import { Files } from './views/Files';
import { Health } from './views/Health';
import { Security } from './views/Security';
import { System } from './views/System';
import { TerminalDeck } from './views/Terminal';

function Workspace({ session }: { session: Session }) {
  const [share, setShare] = useState(() => Number(localStorage.getItem('split')) || 50);
  const host = useRef<HTMLDivElement>(null);
  const move = (value: number) => {
    const next = Math.min(80, Math.max(20, value));
    setShare(next);
    localStorage.setItem('split', String(next));
  };
  return (
    <div className="workspace">
      <div className="split-presets" role="group" aria-label="Terminal and files size">
        {[35, 50, 65].map((n) => (
          <button key={n} type="button" aria-pressed={share === n} onClick={() => move(n)}>
            {n}/{100 - n}
          </button>
        ))}
      </div>
      <div className="split" ref={host} style={{ gridTemplateColumns: `minmax(0, ${share}fr) 8px minmax(0, ${100 - share}fr)` }}>
        <TerminalDeck session={session} compact />
        <div
          className="divider"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize"
          aria-valuenow={Math.round(share)}
          aria-valuemin={20}
          aria-valuemax={80}
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') move(share - 2);
            if (e.key === 'ArrowRight') move(share + 2);
          }}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => {
            const box = host.current?.getBoundingClientRect();
            if (box && e.currentTarget.hasPointerCapture(e.pointerId)) move(((e.clientX - box.left) / box.width) * 100);
          }}
        />
        <Files session={session} stacked />
      </div>
    </div>
  );
}

function OfflineBar({ session }: { session: Session }) {
  const connecting = useStore((s) => s.connecting);
  return (
    <div className="notice notice-bad" role="alert">
      <Unplug size={16} aria-hidden />
      <span>
        {session.name} is offline. {session.disconnectReason}
      </span>
      <Button icon={RotateCw} kind="primary" busy={connecting === session.id} onClick={() => void connectDevice(session)}>
        Reconnect
      </Button>
    </div>
  );
}

export function App() {
  const ready = useStore((s) => s.ready);
  const view = useStore((s) => s.view);
  const dialogs = useStore((s) => s.dialogs);
  const paused = useStore((s) => s.paused);
  const session = useActive();
  const watch = session?.connected && !paused ? session.id : null;
  const connectedAt = session?.connectedAt;

  useEffect(() => {
    if (!watch) return;
    void api('telemetry:subscribe', { sessionId: watch }).catch(() => {});
    return () => void api('telemetry:unsubscribe', { sessionId: watch }).catch(() => {});
  }, [watch, connectedAt]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { sessions, dialogs: open } = useStore.getState();
      if (open.length) return;
      const inTerminal = (e.target as HTMLElement).closest?.('.term-screen');
      const digit = /^Digit([1-5])$/.exec(e.code);
      // Ctrl plus a digit sends a control character in a terminal, so only Alt works there.
      if (digit && !e.shiftKey && e.altKey !== e.ctrlKey && (e.altKey || !inTerminal) && sessions.length) go(DEVICE_VIEWS[Number(digit[1]) - 1]?.view ?? 'workspace');
      // In a terminal, Ctrl+K belongs to the shell. Ctrl+Shift+P works everywhere.
      else if (e.ctrlKey && ((e.code === 'KeyK' && !inTerminal) || (e.shiftKey && e.code === 'KeyP'))) useStore.setState((s) => ({ paletteOpen: !s.paletteOpen }));
      else if (e.key === 'Escape' && !inTerminal && useStore.getState().transfersOpen) useStore.setState({ transfersOpen: false });
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    // A file dropped outside a pane must not replace the app with that file.
    const stop = (e: Event) => e.preventDefault();
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('dragover', stop);
      window.removeEventListener('drop', stop);
    };
  }, []);

  return (
    <>
      <TitleBar />
      <div className="shell">
        <Nav />
        <div className="content">
          <Notices />
          {session && !session.connected && view !== 'devices' && view !== 'security' && <OfflineBar session={session} />}
          {!ready && <Loading />}
          {ready && view === 'devices' && <Devices />}
          {ready && view === 'security' && <Security />}
          {ready && session && (
            <Fragment key={session.id}>
              {view === 'workspace' && <Workspace session={session} />}
              {view === 'terminal' && <TerminalDeck session={session} />}
              {view === 'files' && <Files session={session} />}
              {view === 'health' && <Health key={session.connectedAt} session={session} />}
              {view === 'system' && <System session={session} />}
            </Fragment>
          )}
        </div>
        <TransfersDrawer />
      </div>
      <Palette />
      {dialogs.map((d) => (
        <Fragment key={d.id}>{d.render(() => {})}</Fragment>
      ))}
      <Toasts />
    </>
  );
}
