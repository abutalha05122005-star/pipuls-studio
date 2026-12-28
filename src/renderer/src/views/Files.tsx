import { ArrowLeft, ArrowRight, FolderOpen, GripVertical, KeySquare, MousePointer2, PenLine, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FileItem, Session } from '@shared/types';
import { Button, Field, IconButton, Modal, TextInput } from '../components/ui';
import { api, messageOf } from '../lib/api';
import { confirm, prompt, withSudo } from '../lib/dialogs';
import { plural } from '../lib/format';
import { ask, attempt, toast, useStore } from '../lib/store';
import { openEditor } from './Editor';
import { FilePane, type PaneState, type Source } from './FilePane';

const REMOTE_DRAG = 'application/x-pipulse-remote';
const SYSTEM_FOLDERS = /^\/(etc|boot|usr|lib|opt|var|root)(\/|$)/;
const BINARY = /\.(zip|gz|xz|bz2|7z|rar|tar|img|iso|png|jpe?g|gif|webp|ico|mp[34]|mkv|avi|mov|wav|flac|pdf|docx?|xlsx?|pptx?|exe|dll|so|deb|apk|bin|db|sqlite)$/i;

/** Copies between the two sides, asking once when names already exist. */
async function transfer(session: Session, direction: 'upload' | 'download', paths: string[], destination: string): Promise<void> {
  const request = { sessionId: session.id, direction, paths, destination };
  const { conflicts } = await api('transfers:start', { ...request, onConflict: 'ask' });
  if (conflicts.length) {
    const choice = await ask<'overwrite' | 'skip'>((done) => (
      <Modal
        title={conflicts.length === 1 ? `${conflicts[0]} already exists` : `${conflicts.length} items already exist`}
        onClose={() => done(null)}
        footer={
          <>
            <Button onClick={() => done(null)}>Cancel</Button>
            {paths.length > conflicts.length && <Button onClick={() => done('skip')}>Skip {conflicts.length === 1 ? 'it' : 'them'}</Button>}
            <Button kind="danger" onClick={() => done('overwrite')}>
              Replace
            </Button>
          </>
        }
      >
        <p>In {destination}:</p>
        <ul className="plain-list">
          {conflicts.slice(0, 8).map((c) => (
            <li key={c}>
              <code>{c}</code>
            </li>
          ))}
          {conflicts.length > 8 && <li>and {conflicts.length - 8} more</li>}
        </ul>
        <p className="muted">Replacing a folder replaces files with the same name inside it and keeps the rest.</p>
      </Modal>
    ));
    if (!choice) return;
    await api('transfers:start', { ...request, onConflict: choice });
  }
  useStore.setState({ transfersOpen: true });
}

function PermissionsDialog({ session, item, done }: { session: Session; item: FileItem; done: (saved: true | null) => void }) {
  const [mode, setMode] = useState(item.mode ?? '0644');
  const [error, setError] = useState('');
  const bits = Number.parseInt(mode, 8) || 0;
  const valid = /^[0-7]{3,4}$/.test(mode);
  const flip = (bit: number) => setMode((bits ^ bit).toString(8).padStart(4, '0'));
  return (
    <Modal
      title={`Permissions of ${item.name}`}
      onClose={() => done(null)}
      onSubmit={async () => {
        try {
          await api('remote:chmod', { sessionId: session.id, path: item.path, mode });
          done(true);
        } catch (err) {
          setError(messageOf(err));
        }
      }}
      footer={
        <>
          <Button onClick={() => done(null)}>Cancel</Button>
          <Button type="submit" kind="primary" disabled={!valid}>
            Apply
          </Button>
        </>
      }
    >
      <table className="chmod">
        <thead>
          <tr>
            <th />
            <th>Read</th>
            <th>Write</th>
            <th>Run</th>
          </tr>
        </thead>
        <tbody>
          {(
            [
              ['Owner', 6],
              ['Group', 3],
              ['Everyone else', 0]
            ] as const
          ).map(([who, shift]) => (
            <tr key={who}>
              <th>{who}</th>
              {[4, 2, 1].map((b, i) => (
                <td key={b}>
                  <input type="checkbox" aria-label={`${who} can ${['read', 'write', 'run'][i]}`} checked={(bits & (b << shift)) !== 0} onChange={() => flip(b << shift)} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <Field label="Octal">
        <TextInput className="mono" value={mode} onChange={(e) => setMode(e.target.value)} />
      </Field>
      <div className="row">
        {[
          ['755', 'Programs and folders'],
          ['644', 'Ordinary files'],
          ['600', 'Private files'],
          ['777', 'Open to everyone']
        ].map(([value, hint]) => (
          <Button key={value} title={hint} onClick={() => setMode(value as string)}>
            {value}
          </Button>
        ))}
      </div>
      {(bits & 0o002) !== 0 && <p className="callout callout-warn">Every user on the device will be able to change this.</p>}
      {error && <p className="form-error">{error}</p>}
    </Modal>
  );
}

function editRemote(session: Session, item: FileItem): Promise<unknown> {
  const system = SYSTEM_FOLDERS.test(item.path);
  const read = (sudo: boolean) => withSudo(session.id, () => api('remote:read', { sessionId: session.id, path: item.path, sudo }));
  return (async () => {
    let file;
    try {
      file = await read(false);
    } catch (err) {
      if (!system || !/permission/i.test(messageOf(err))) throw err;
      file = await read(true);
    }
    if (!file) return;
    await openEditor({
      title: item.name,
      file,
      sudo: system,
      sessionId: session.id,
      reload: read,
      save: (content, expectedMs, sudo) => withSudo(session.id, () => api('remote:write', { sessionId: session.id, path: item.path, content, sudo, expectedMs }))
    });
  })();
}

/** A dialog with one job: hold a downloaded copy that can be dragged into Explorer. */
async function dragOut(session: Session, item: FileItem): Promise<void> {
  toast('info', `Getting ${item.name} ready…`);
  const staged = await attempt(() => api('remote:stage', { sessionId: session.id, path: item.path }));
  if (!staged) return;
  await ask((done) => (
    <Modal title="Ready to drag" onClose={() => done(null)}>
      <p>Drag this into Explorer, an email or any other program.</p>
      <div
        className="drag-chip"
        draggable
        onDragStart={(e) => {
          e.preventDefault();
          window.pipulse.drag([staged]);
        }}
      >
        <GripVertical size={16} aria-hidden /> {item.name}
      </div>
    </Modal>
  ));
}

export function Files({ session, stacked }: { session: Session; stacked?: boolean }) {
  const [places, setPlaces] = useState<{ name: string; path: string }[]>([]);
  const profile = useStore((s) => s.profiles.find((p) => p.id === session.id));
  const local = useRef<PaneState | null>(null);
  const remote = useRef<PaneState | null>(null);
  const finished = useStore((s) => s.transfers.filter((t) => t.sessionId === session.id && t.finishedAt !== null && t.status !== 'cancelled').length);
  useEffect(() => void api('local:places').then(setPlaces, () => {}), []);
  useEffect(() => {
    if (!finished) return;
    local.current?.reload();
    remote.current?.reload();
  }, [finished]);

  const localSource = useMemo<Source>(
    () => ({
      side: 'local',
      title: 'This computer',
      places,
      list: (path) => api('local:list', path === undefined ? {} : { path }),
      mkdir: (dir, name) => api('local:mkdir', { dir, name }),
      newFile: (dir, name) => api('local:write', { path: `${dir.replace(/[\\/]$/, '')}/${name}`, content: '', expectedMs: null }),
      rename: (item, name) => api('local:rename', { path: item.path, name }),
      remove: async (items) => {
        const what = items.length === 1 ? `“${items[0]?.name}”` : plural(items.length, 'item');
        if (!(await confirm({ title: `Move ${what} to the Recycle Bin?`, body: 'You can restore it from there.', action: 'Move to Recycle Bin', danger: true }))) return false;
        await api('local:trash', { paths: items.map((i) => i.path) });
        return true;
      },
      open: async (item) => {
        if (BINARY.test(item.name)) return api('local:reveal', { path: item.path });
        const read = () => api('local:read', { path: item.path });
        return openEditor({ title: item.name, file: await read(), reload: read, save: (content, expectedMs) => api('local:write', { path: item.path, content, expectedMs }) });
      },
      drop: async (event, dir) => {
        const fromDevice = event.dataTransfer.getData(REMOTE_DRAG);
        if (fromDevice) return transfer(session, 'download', JSON.parse(fromDevice) as string[], dir);
        const paths = [...event.dataTransfer.files].map((f) => window.pipulse.pathOf(f)).filter(Boolean);
        const parentOf = (p: string) => p.replace(/[\\/][^\\/]*$/, '');
        // Dropping a file back where it came from does nothing.
        const others = paths.filter((p) => parentOf(p) !== dir.replace(/[\\/]$/, ''));
        return others.length ? api('local:copyIn', { paths: others, dir }) : undefined;
      },
      dragStart: (event, items) => {
        // A real file drag works in Explorer, in other programs and in the device pane.
        event.preventDefault();
        window.pipulse.drag(items.map((i) => i.path));
      }
    }),
    [places, session]
  );

  const remoteSource = useMemo<Source>(
    () => ({
      side: 'remote',
      title: session.name,
      places: [
        { name: 'Home', path: '~' },
        ...(session.osType === 'raspberry-pi' ? [{ name: '/boot/firmware', path: '/boot/firmware' }] : []),
        ...['/etc', '/var/log', '/tmp', '/'].map((path) => ({ name: path, path }))
      ],
      list: (path) => api('remote:list', { sessionId: session.id, path: path ?? '~' }),
      mkdir: (dir, name) => api('remote:mkdir', { sessionId: session.id, dir, name }),
      newFile: (dir, name) => api('remote:write', { sessionId: session.id, path: `${dir.replace(/\/$/, '')}/${name}`, content: '', sudo: false, expectedMs: null }),
      rename: (item, name) => api('remote:rename', { sessionId: session.id, path: item.path, name }),
      remove: async (items) => {
        const what = items.length === 1 ? `“${items[0]?.name}”` : plural(items.length, 'item');
        const folders = items.some((i) => i.isDirectory && !i.isLink);
        if (!(await confirm({ title: `Delete ${what} from ${session.name}?`, body: `${folders ? 'Folders are deleted with everything in them. ' : ''}The device has no recycle bin, so this can’t be undone.`, action: 'Delete', danger: true }))) return false;
        await api('remote:delete', { sessionId: session.id, paths: items.map((i) => i.path) });
        return true;
      },
      open: (item) => {
        if (BINARY.test(item.name)) throw new Error(`${item.name} is not a text file. Download it to open it.`);
        return editRemote(session, item);
      },
      drop: async (event, dir) => {
        if (event.dataTransfer.types.includes(REMOTE_DRAG)) return;
        const paths = [...event.dataTransfer.files].map((f) => window.pipulse.pathOf(f)).filter(Boolean);
        if (paths.length) await transfer(session, 'upload', paths, dir);
      },
      dragStart: (event, items) => {
        event.dataTransfer.setData(REMOTE_DRAG, JSON.stringify(items.map((i) => i.path)));
        event.dataTransfer.effectAllowed = 'copy';
      }
    }),
    [session]
  );

  const copy = (direction: 'upload' | 'download', paths: string[]) => {
    const to = direction === 'upload' ? remote.current?.dir : local.current?.dir;
    if (to && paths.length) void attempt(() => transfer(session, direction, paths, to));
  };

  return (
    <div className={`file-panes ${stacked ? 'is-stacked' : ''}`}>
      <FilePane
        source={localSource}
        start={undefined}
        onState={(s) => (local.current = s)}
        actions={(s) => (
          <>
            <IconButton icon={FolderOpen} label="Show in Explorer" disabled={!s.dir} onClick={() => void attempt(() => api('local:reveal', { path: s.selected[0]?.path ?? s.dir }))} />
            <IconButton icon={PenLine} label="Rename" disabled={s.selected.length !== 1} onClick={() => void prompt({ title: 'Rename', label: 'New name', initial: s.selected[0]?.name ?? '', action: 'Rename', submit: (name) => localSource.rename(s.selected[0] as FileItem, name) }).then(s.reload)} />
            <Button icon={ArrowRight} kind="primary" disabled={!s.selected.length || !session.connected} onClick={() => copy('upload', s.selected.map((i) => i.path))}>
              Upload
            </Button>
          </>
        )}
      />
      {session.connected ? (
        <FilePane
          key={session.connectedAt}
          source={remoteSource}
          start={profile?.defaultRemotePath || '~'}
          onState={(s) => (remote.current = s)}
          actions={(s) => (
            <>
              <IconButton
                icon={Upload}
                label="Upload files from this computer"
                onClick={async () => {
                  const paths = await attempt(() => api('app:pickFiles'));
                  if (paths?.length) copy('upload', paths);
                }}
              />
              <IconButton icon={PenLine} label="Rename" disabled={s.selected.length !== 1} onClick={() => void prompt({ title: 'Rename', label: 'New name', initial: s.selected[0]?.name ?? '', action: 'Rename', submit: (name) => remoteSource.rename(s.selected[0] as FileItem, name) }).then(s.reload)} />
              <IconButton
                icon={KeySquare}
                label="Permissions"
                disabled={s.selected.length !== 1}
                onClick={async () => {
                  if (await ask<true>((done) => <PermissionsDialog session={session} item={s.selected[0] as FileItem} done={done} />)) s.reload();
                }}
              />
              <IconButton icon={MousePointer2} label="Drag to Explorer" disabled={s.selected.length !== 1} onClick={() => void dragOut(session, s.selected[0] as FileItem)} />
              <Button icon={ArrowLeft} kind="primary" disabled={!s.selected.length} onClick={() => copy('download', s.selected.map((i) => i.path))}>
                Download
              </Button>
            </>
          )}
        />
      ) : (
        <section className="pane">
          <p className="muted pad">Reconnect to {session.name} to see its files.</p>
        </section>
      )}
    </div>
  );
}
