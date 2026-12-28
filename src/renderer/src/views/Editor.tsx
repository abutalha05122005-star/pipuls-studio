import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { python } from '@codemirror/lang-python';
import { yaml } from '@codemirror/lang-yaml';
import { StreamLanguage, type StreamParser } from '@codemirror/language';
import { c, cpp } from '@codemirror/legacy-modes/mode/clike';
import { css } from '@codemirror/legacy-modes/mode/css';
import { dockerFile } from '@codemirror/legacy-modes/mode/dockerfile';
import { nginx } from '@codemirror/legacy-modes/mode/nginx';
import { properties } from '@codemirror/legacy-modes/mode/properties';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { toml } from '@codemirror/legacy-modes/mode/toml';
import { html, xml } from '@codemirror/legacy-modes/mode/xml';
import { EditorState, type Extension } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { keymap } from '@codemirror/view';
import { basicSetup, EditorView } from 'codemirror';
import { RotateCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { TextFile } from '@shared/types';
import { Button, Check, Modal } from '../components/ui';
import { connectDevice } from '../lib/actions';
import { messageOf } from '../lib/api';
import { confirm } from '../lib/dialogs';
import { bytes } from '../lib/format';
import { ask, isCode, toast, useStore } from '../lib/store';
import { useUnsaved } from '../lib/unsaved';

const legacy = (parser: StreamParser<unknown>) => StreamLanguage.define(parser);

function languageFor(path: string, content: string): Extension {
  const name = path.split(/[/\\]/).pop()?.toLowerCase() ?? '';
  const ext = name.includes('.') ? (name.split('.').pop() ?? '') : '';
  if (/^(sh|bash|zsh|profile|bashrc)$/.test(ext) || /^#!.*\b(ba|z|da)?sh\b/.test(content)) return legacy(shell);
  if (ext === 'py' || /^#!.*python/.test(content)) return python();
  if (/^(js|mjs|cjs|ts|tsx|jsx)$/.test(ext)) return javascript({ typescript: ext.startsWith('t'), jsx: ext.endsWith('x') });
  if (ext === 'json') return json();
  if (ext === 'yml' || ext === 'yaml') return yaml();
  if (ext === 'toml') return legacy(toml);
  if (ext === 'css') return legacy(css);
  if (ext === 'html' || ext === 'htm') return legacy(html);
  if (ext === 'xml' || ext === 'svg') return legacy(xml);
  if (ext === 'c' || ext === 'h' || ext === 'ino') return legacy(c);
  if (ext === 'cpp' || ext === 'hpp') return legacy(cpp);
  if (name === 'dockerfile') return legacy(dockerFile);
  if (path.includes('/nginx/')) return legacy(nginx);
  if (/^(conf|cfg|ini|service|timer|socket|env|properties|list)$/.test(ext) || path.startsWith('/etc/') || name === 'config.txt') return legacy(properties);
  return [];
}

/**
 * The editor joins lines with one kind of line break. A file that mixes both keeps its extra
 * carriage returns as ordinary characters, so saving never rewrites lines you did not touch.
 */
function separatorOf(content: string): '\r\n' | '\n' {
  const all = content.split('\n').length - 1;
  const windows = content.split('\r\n').length - 1;
  return all > 0 && all === windows ? '\r\n' : '\n';
}

const APP_COLORS = EditorView.theme({ '&': { backgroundColor: '#090d16' }, '.cm-gutters': { backgroundColor: '#090d16' }, '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: '#1e293b66' } });

export interface EditTarget {
  title: string;
  file: TextFile;
  /** Set for files on a device, where saving may need administrator rights. */
  sudo?: boolean;
  /** The device the file is on. */
  sessionId?: string;
  save: (content: string, expectedMs: number | null, sudo: boolean) => Promise<TextFile | undefined>;
  reload: (sudo: boolean) => Promise<TextFile | undefined>;
}

function EditorDialog({ target, onClose }: { target: EditTarget; onClose: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const file = useRef(target.file);
  const saved = useRef(target.file.content);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sudo, setSudo] = useState(target.sudo ?? false);
  const [error, setError] = useState('');
  const save = useRef<(force?: boolean) => Promise<void>>(async () => {});
  const offline = useStore((s) => s.sessions.find((x) => x.id === target.sessionId && !x.connected));
  const connecting = useStore((s) => s.connecting !== null);
  useUnsaved(target.title, dirty);

  const text = () => view.current?.state.sliceDoc() ?? '';

  const show = (next: TextFile) => {
    file.current = next;
    saved.current = next.content;
    const separator = separatorOf(next.content);
    view.current?.destroy();
    view.current = new EditorView({
      parent: host.current as HTMLDivElement,
      state: EditorState.create({
        doc: next.content,
        extensions: [
          EditorState.lineSeparator.of(separator),
          // Text copied in Windows has Windows line breaks, which would end up as stray characters in a Linux file.
          EditorView.clipboardInputFilter.of((pasted) => pasted.replace(/\r\n?|\n/g, separator)),
          keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => (void save.current(), true) }]),
          basicSetup,
          APP_COLORS,
          oneDark,
          languageFor(next.path, next.content),
          EditorView.updateListener.of((u) => u.docChanged && setDirty(u.state.sliceDoc() !== saved.current))
        ]
      })
    });
    setDirty(false);
    view.current.focus();
  };

  useEffect(() => {
    show(target.file);
    return () => view.current?.destroy();
  }, []);

  save.current = async (force = false) => {
    if (busy) return;
    setBusy(true);
    setError('');
    const content = text();
    try {
      let expected: number | null = file.current.modifiedMs;
      if (force) expected = (await target.reload(sudo))?.modifiedMs ?? expected;
      const result = await target.save(content, expected, sudo);
      if (result) {
        file.current = result;
        saved.current = content;
        setDirty(text() !== content);
        toast('ok', `${target.title} was saved.`);
      }
    } catch (err) {
      if (isCode(err, 'conflict')) {
        setBusy(false);
        if (await confirm({ title: 'The file changed somewhere else', body: `${messageOf(err)} Saving now replaces those changes with yours.`, action: 'Replace with mine', danger: true })) return save.current(true);
        return;
      }
      setError(messageOf(err));
    }
    setBusy(false);
  };

  const close = async () => {
    if (!dirty || (await confirm({ title: 'Discard your changes?', body: `${target.title} has changes you have not saved.`, action: 'Discard', danger: true }))) onClose();
  };

  return (
    <Modal
      title={`${target.title}${dirty ? ' •' : ''}`}
      wide
      onClose={() => void close()}
      footer={
        <>
          <span className="muted grow">
            {file.current.path} · {bytes(file.current.size)}
          </span>
          {target.sudo !== undefined && <Check label="Save with sudo" checked={sudo} onChange={setSudo} />}
          <Button onClick={() => void close()}>Close</Button>
          <Button kind="primary" busy={busy} disabled={!dirty} onClick={() => void save.current()}>
            Save
          </Button>
        </>
      }
    >
      {offline && (
        <div className="callout callout-warn" role="alert">
          <span className="grow">{offline.name} is offline. Your text is still here, and you can save it after you reconnect.</span>
          <Button icon={RotateCw} busy={connecting} onClick={() => void connectDevice(offline)}>
            Reconnect
          </Button>
        </div>
      )}
      {error && !offline && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="editor" ref={host} />
    </Modal>
  );
}

export const openEditor = (target: EditTarget): Promise<null> => ask<null>((done) => <EditorDialog target={target} onClose={() => done(null)} />).then(() => null);
