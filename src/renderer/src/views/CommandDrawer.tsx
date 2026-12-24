import { Pencil, Play, Plus, SquareTerminal, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { SNIPPET_CATEGORIES } from '@shared/snippets';
import type { HistoryEntry, Session, Snippet } from '@shared/types';
import { Badge, Button, Check, Empty, Field, IconButton, Modal, Segmented, TextInput } from '../components/ui';
import { api, messageOf } from '../lib/api';
import { confirm } from '../lib/dialogs';
import { millis, when } from '../lib/format';
import { ask, attempt } from '../lib/store';
import { currentTab, focusScreen, sendToTerminal } from '../lib/terminals';
import { runCommand } from './Terminal';

function SnippetEditor({ initial, done }: { initial?: Snippet; done: (saved: true | null) => void }) {
  const [s, setS] = useState({ title: '', command: '', category: 'Custom', description: '', sudo: false, ...initial });
  const [error, setError] = useState('');
  return (
    <Modal
      title={initial ? 'Edit command' : 'New command'}
      onClose={() => done(null)}
      onSubmit={async () => {
        try {
          await api('snippets:save', { ...(initial ? { id: initial.id } : {}), title: s.title, command: s.command, category: s.category, description: s.description, sudo: s.sudo });
          done(true);
        } catch (err) {
          setError(messageOf(err));
        }
      }}
      footer={
        <>
          <Button onClick={() => done(null)}>Cancel</Button>
          <Button type="submit" kind="primary">
            Save
          </Button>
        </>
      }
    >
      <Field label="Name">
        <TextInput autoFocus value={s.title} onChange={(e) => setS({ ...s, title: e.target.value })} />
      </Field>
      <Field label="Command">
        <textarea className="input mono" rows={3} spellCheck={false} value={s.command} onChange={(e) => setS({ ...s, command: e.target.value })} />
      </Field>
      <Field label="What it does">
        <TextInput value={s.description} onChange={(e) => setS({ ...s, description: e.target.value })} />
      </Field>
      <Field label="Category">
        <select className="input" value={s.category} onChange={(e) => setS({ ...s, category: e.target.value })}>
          {SNIPPET_CATEGORIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </Field>
      <Check label="Run with sudo" checked={s.sudo} onChange={(sudo) => setS({ ...s, sudo })} />
      {error && <p className="form-error">{error}</p>}
    </Modal>
  );
}

export function CommandDrawer({ session, onClose }: { session: Session; onClose: () => void }) {
  const [mode, setMode] = useState<'saved' | 'history'>('saved');
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [category, setCategory] = useState('All');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState('');
  const load = () => void attempt(async () => {
    const [a, b] = await Promise.all([api('snippets:list'), api('history:list')]);
    setSnippets(a);
    setHistory(b);
  });
  useEffect(load, []);

  const match = (text: string) => text.toLowerCase().includes(query.toLowerCase());
  const run = async (id: string, command: string, sudo: boolean) => {
    setBusy(id);
    await runCommand(session, command, sudo);
    setBusy('');
    load();
  };
  const type = (text: string) => {
    if (!sendToTerminal(session.id, text)) return;
    const tab = currentTab(session.id);
    if (tab) focusScreen(tab.id);
  };
  const edit = async (snippet?: Snippet) => {
    if (await ask<true>((done) => <SnippetEditor {...(snippet ? { initial: snippet } : {})} done={done} />)) load();
  };

  return (
    <aside className="side" aria-label="Commands">
      <header className="bar">
        <Segmented
          label="Show"
          value={mode}
          options={[
            { value: 'saved', label: 'Commands' },
            { value: 'history', label: 'History' }
          ]}
          onChange={setMode}
        />
        <span className="grow" />
        {mode === 'saved' ? (
          <IconButton icon={Plus} label="New command" onClick={() => void edit()} />
        ) : (
          <IconButton
            icon={Trash2}
            label="Clear history"
            disabled={!history.length}
            onClick={async () => {
              if (!(await confirm({ title: 'Clear the command history?', body: 'This can’t be undone.', action: 'Clear', danger: true }))) return;
              await attempt(() => api('history:clear'));
              load();
            }}
          />
        )}
        <IconButton icon={X} label="Close" onClick={onClose} />
      </header>
      <div className="side-filters">
        <TextInput aria-label="Search commands" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
        {mode === 'saved' && (
          <select className="input" aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
            {['All', ...SNIPPET_CATEGORIES].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        )}
      </div>
      <ul className="side-list">
        {mode === 'saved' &&
          snippets
            .filter((s) => (category === 'All' || s.category === category) && match(`${s.title} ${s.command} ${s.description}`))
            .map((s) => (
              <li key={s.id}>
                <div className="row">
                  <b className="grow">{s.title}</b>
                  {s.custom && <IconButton icon={Pencil} size={14} label={`Edit ${s.title}`} onClick={() => void edit(s)} />}
                  {s.custom && (
                    <IconButton
                      icon={Trash2}
                      size={14}
                      label={`Delete ${s.title}`}
                      onClick={async () => {
                        if (!(await confirm({ title: `Delete “${s.title}”?`, body: s.command, action: 'Delete', danger: true }))) return;
                        await attempt(() => api('snippets:delete', { id: s.id }));
                        load();
                      }}
                    />
                  )}
                  <IconButton icon={SquareTerminal} size={15} label="Type into terminal" onClick={() => type(`${s.sudo ? 'sudo ' : ''}${s.command}`)} />
                  <IconButton icon={Play} size={15} label={`Run ${s.title}`} disabled={busy !== ''} onClick={() => void run(s.id, s.command, s.sudo)} />
                </div>
                <code>
                  {s.sudo && 'sudo '}
                  {s.command}
                </code>
                <small className="muted">{s.description}</small>
              </li>
            ))}
        {mode === 'history' &&
          history
            .filter((h) => match(`${h.command} ${h.host}`))
            .map((h) => (
              <li key={h.id}>
                <div className="row">
                  <code className="grow">{h.command}</code>
                  <IconButton icon={SquareTerminal} size={15} label="Type into terminal" onClick={() => type(h.command)} />
                  <IconButton icon={Play} size={15} label="Run again" disabled={busy !== ''} onClick={() => void run(h.id, h.command, false)} />
                </div>
                <small className="muted">
                  {h.exitCode !== 0 && <Badge tone="bad">Exit {h.exitCode}</Badge>} {h.host} · {when(h.timestamp)} · {millis(h.durationMs)}
                </small>
              </li>
            ))}
      </ul>
      {mode === 'history' && history.length === 0 && (
        <Empty icon={SquareTerminal} title="No history yet">
          Commands you start with Run are listed here. What you type in the terminal is not recorded.
        </Empty>
      )}
    </aside>
  );
}
