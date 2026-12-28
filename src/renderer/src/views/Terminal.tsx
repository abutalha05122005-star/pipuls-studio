import { Copy, Download, Eraser, Library, Play, Plus, RotateCw, Search, SquareTerminal, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { asRoot } from '@shared/shell';
import type { ExecResult, HistoryEntry, Session } from '@shared/types';
import { Badge, Button, Check, Empty, IconButton, Modal, TextInput } from '../components/ui';
import { api } from '../lib/api';
import { withSudo } from '../lib/dialogs';
import { millis } from '../lib/format';
import { ask, attempt, toast } from '../lib/store';
import { clearScreen, closeTab, findInScreen, focusScreen, mountScreen, openTab, restartTab, screenText, selectTab, sendToTerminal, useTabs } from '../lib/terminals';
import { CommandDrawer } from './CommandDrawer';

function OutputDialog({ command, result, onClose }: { command: string; result: ExecResult; onClose: () => void }) {
  const text = [result.stdout, result.stderr].filter(Boolean).join('\n');
  return (
    <Modal
      title="Result"
      wide
      onClose={onClose}
      footer={
        <>
          <Button icon={Copy} onClick={() => void api('app:clipboardWrite', { text }).then(() => toast('ok', 'Copied.'))}>
            Copy
          </Button>
          <Button icon={Download} onClick={() => void attempt(() => api('app:saveText', { suggestedName: 'output.txt', text }))}>
            Save as
          </Button>
          <Button kind="primary" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      <div className="row wrap">
        <code className="grow">{command}</code>
        <Badge tone={result.exitCode === 0 ? 'ok' : 'bad'}>{result.exitCode === 0 ? 'Finished' : `Failed, exit code ${result.exitCode}`}</Badge>
        <span className="muted">{millis(result.durationMs)}</span>
      </div>
      {result.truncated && <p className="callout callout-warn">Only the first 2 MB is shown. PiPulse stopped the command.</p>}
      <pre className="output">{result.stdout}</pre>
      {result.stderr && (
        <>
          <h3>Errors and warnings</h3>
          <pre className="output is-error">{result.stderr}</pre>
        </>
      )}
      {!text && <p className="muted">The command printed nothing.</p>}
    </Modal>
  );
}

/** Runs a command outside the terminal and shows its output on its own. */
export async function runCommand(session: Session, command: string, sudo: boolean): Promise<void> {
  const result = await attempt(() => withSudo(session.id, () => api('exec:run', { sessionId: session.id, command, sudo })));
  if (result) void ask((done) => <OutputDialog command={sudo ? asRoot(command) : command} result={result} onClose={() => done(null)} />);
}

function Screen({ id }: { id: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => (ref.current ? mountScreen(id, ref.current) : undefined), [id]);
  return <div className="term-host" ref={ref} />;
}

function CommandBar({ session }: { session: Session }) {
  const [text, setText] = useState('');
  const [sudo, setSudo] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Position -1 is the text you are typing yourself. */
  const past = useRef<{ list: string[]; at: number; typed: string }>({ list: [], at: -1, typed: '' });

  const recall = async (step: number) => {
    const p = past.current;
    if (p.at === -1 && step < 0) return;
    if (p.at === -1) p.typed = text;
    if (p.at === -1) p.list = [...new Set((await api('history:list').catch((): HistoryEntry[] => [])).map((h) => h.command))];
    p.at = Math.min(p.list.length - 1, Math.max(-1, p.at + step));
    setText(p.list[p.at] ?? p.typed);
  };
  const run = async () => {
    const command = text.trim();
    if (!command || busy) return;
    setBusy(true);
    past.current.at = -1;
    await runCommand(session, command, sudo);
    setBusy(false);
  };

  return (
    <form
      className="command-bar"
      onSubmit={(e) => {
        e.preventDefault();
        void run();
      }}
    >
      <TextInput
        aria-label="Command"
        placeholder="Run a command and see its output on its own"
        value={text}
        onChange={(e) => {
          past.current.at = -1;
          setText(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          void recall(e.key === 'ArrowUp' ? 1 : -1);
        }}
      />
      <Check label="sudo" checked={sudo} onChange={setSudo} />
      <Button
        disabled={!text.trim()}
        title="Type it into the terminal and press Enter"
        onClick={() => {
          if (sendToTerminal(session.id, `${sudo ? asRoot(text.trim()) : text.trim()}\r`)) setText('');
        }}
      >
        Send to terminal
      </Button>
      <Button type="submit" kind="primary" icon={Play} busy={busy} disabled={!text.trim()}>
        Run
      </Button>
      <Button title="Interrupt what the terminal is running" onClick={() => sendToTerminal(session.id, '\x03')}>
        Ctrl+C
      </Button>
    </form>
  );
}

export function TerminalDeck({ session, compact }: { session: Session; compact?: boolean }) {
  const tabs = useTabs((s) => s.tabs).filter((t) => t.sessionId === session.id);
  const currentId = useTabs((s) => s.current[session.id]);
  const current = tabs.find((t) => t.id === currentId) ?? tabs[0];
  const [drawer, setDrawer] = useState(false);
  const [finding, setFinding] = useState(false);
  const [needle, setNeedle] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.code === 'KeyF') {
        e.preventDefault();
        setFinding(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <section className="deck" aria-label="Terminal">
      <header className="bar">
        <div className="tabs" role="tablist">
          {tabs.map((t) => (
            <div key={t.id} className={`tab ${t.id === current?.id ? 'is-active' : ''}`}>
              <button type="button" role="tab" aria-selected={t.id === current?.id} onClick={() => selectTab(t)}>
                {t.title}
                {t.state === 'ended' && <span className="muted"> ended</span>}
              </button>
              <IconButton icon={X} size={13} label={`Close ${t.title}`} onClick={() => closeTab(t.id)} />
            </div>
          ))}
          <IconButton icon={Plus} label="New terminal" disabled={!session.connected} onClick={() => openTab(session.id, true)} />
        </div>
        <span className="grow" />
        {current && (
          <>
            {current.state === 'ended' && (
              <Button icon={RotateCw} disabled={!session.connected} onClick={() => restartTab(current.id)}>
                Restart
              </Button>
            )}
            <IconButton icon={Search} label="Find (Ctrl+Shift+F)" active={finding} onClick={() => setFinding(!finding)} />
            <IconButton icon={Eraser} label="Clear" onClick={() => clearScreen(current.id)} />
            <IconButton icon={Copy} label="Copy everything" onClick={() => void api('app:clipboardWrite', { text: screenText(current.id) }).then(() => toast('ok', 'Copied.'))} />
            <IconButton icon={Download} label="Save as a log file" onClick={() => void attempt(() => api('app:saveText', { suggestedName: `${session.name.replace(/[^\w-]+/g, '-')}.log`, text: screenText(current.id) }))} />
          </>
        )}
        <Button icon={Library} aria-pressed={drawer} onClick={() => setDrawer(!drawer)}>
          {compact ? '' : 'Commands'}
        </Button>
      </header>
      {finding && current && (
        <form
          className="find"
          onSubmit={(e) => {
            e.preventDefault();
            if (needle && !findInScreen(current.id, needle, true)) toast('info', `“${needle}” is not in this terminal.`);
          }}
        >
          <TextInput autoFocus aria-label="Find in terminal" placeholder="Find" value={needle} onChange={(e) => setNeedle(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && (setFinding(false), focusScreen(current.id))} />
          <Button type="submit">Previous</Button>
          <Button onClick={() => findInScreen(current.id, needle)}>Next</Button>
        </form>
      )}
      <div className="deck-body">
        {current ? (
          <Screen key={current.id} id={current.id} />
        ) : (
          <Empty icon={SquareTerminal} title="No terminal open" action={<Button kind="primary" icon={Plus} disabled={!session.connected} onClick={() => openTab(session.id, true)}>New terminal</Button>} />
        )}
        {drawer && <CommandDrawer session={session} onClose={() => setDrawer(false)} />}
      </div>
      <CommandBar session={session} />
    </section>
  );
}
