import { ArrowUp, File, FileSymlink, FilePlus, Folder, FolderPlus, FolderSymlink, RefreshCw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import type { DirListing, FileItem } from '@shared/types';
import { IconButton, Loading, TextInput } from '../components/ui';
import { messageOf } from '../lib/api';
import { prompt } from '../lib/dialogs';
import { bytes, plural, when } from '../lib/format';

/** What a pane can do. The computer and the device each provide their own version. */
export interface Source {
  side: 'local' | 'remote';
  title: string;
  places: { name: string; path: string }[];
  list: (path: string | undefined) => Promise<DirListing>;
  mkdir: (dir: string, name: string) => Promise<unknown>;
  newFile: (dir: string, name: string) => Promise<unknown>;
  rename: (item: FileItem, name: string) => Promise<unknown>;
  remove: (items: FileItem[]) => Promise<boolean>;
  open: (item: FileItem) => Promise<unknown>;
  /** Receives things dragged in: from the other pane or from Explorer. */
  drop: (event: DragEvent, dir: string) => Promise<unknown>;
  dragStart: (event: DragEvent, items: FileItem[]) => void;
}

export interface PaneState {
  dir: string;
  items: FileItem[];
  selected: FileItem[];
  reload: () => void;
}

export function FilePane({ source, start, actions, onState }: { source: Source; start: string | undefined; actions: (state: PaneState) => ReactNode; onState: (state: PaneState) => void }) {
  const [listing, setListing] = useState<DirListing | null>(null);
  const [error, setError] = useState('');
  /** Why the last action failed. Reading the folder again does not clear it. */
  const [failure, setFailure] = useState('');
  const [loading, setLoading] = useState(true);
  const [typed, setTyped] = useState('');
  const [filter, setFilter] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [over, setOver] = useState(false);
  const anchor = useRef<string | null>(null);
  const request = useRef(0);
  /** Someone is typing a path, which a folder that finishes loading must not replace. */
  const typing = useRef(false);
  const src = useRef(source);
  src.current = source;

  const load = useCallback(async (path: string | undefined, keep = false) => {
    const mine = ++request.current;
    if (!keep) typing.current = false;
    setLoading(true);
    try {
      const next = await src.current.list(path);
      // A slower answer for a folder you already left must not replace the current one.
      if (mine !== request.current) return;
      setListing(next);
      if (!typing.current) setTyped(next.path);
      setError('');
      if (!keep) {
        setFailure('');
        setFilter('');
        setPicked(new Set());
        anchor.current = null;
      }
    } catch (err) {
      if (mine === request.current) setError(messageOf(err));
    }
    if (mine === request.current) setLoading(false);
  }, []);

  useEffect(() => void load(start), [load, start]);

  const dir = listing?.path ?? '';
  const reload = useCallback(() => void load(dir || undefined, true), [load, dir]);
  const items = (listing?.items ?? []).filter((i) => i.name.toLowerCase().includes(filter.toLowerCase()));
  const selected = items.filter((i) => picked.has(i.path));
  const state: PaneState = { dir, items: listing?.items ?? [], selected, reload };
  useEffect(() => void onState(state));

  const run = async (work: () => Promise<unknown>) => {
    try {
      await work();
      setFailure('');
    } catch (err) {
      setFailure(messageOf(err));
    }
    reload();
  };

  const select = (item: FileItem, e: { ctrlKey: boolean; shiftKey: boolean }) => {
    const a = items.findIndex((i) => i.path === anchor.current);
    // The first item can be gone, or hidden by the filter.
    if (e.shiftKey && a >= 0) {
      const b = items.indexOf(item);
      return setPicked(new Set(items.slice(Math.min(a, b), Math.max(a, b) + 1).map((i) => i.path)));
    }
    anchor.current = item.path;
    if (!e.ctrlKey) return setPicked(new Set([item.path]));
    const next = new Set(picked);
    if (!next.delete(item.path)) next.add(item.path);
    setPicked(next);
  };
  const open = (item: FileItem) => (item.isDirectory ? void load(item.path) : void run(() => source.open(item)));
  const rename = (item: FileItem) => void prompt({ title: `Rename ${item.name}`, label: 'New name', initial: item.name, action: 'Rename', submit: (name) => source.rename(item, name) }).then(reload);
  const remove = () => selected.length > 0 && void run(() => source.remove(selected));

  return (
    <section className={`pane ${over ? 'is-over' : ''}`} aria-label={source.title}>
      <header className="bar">
        <b className="pane-title">{source.title}</b>
        <select className="input is-small" aria-label="Go to a place" value="" onChange={(e) => e.target.value && void load(e.target.value)}>
          <option value="">Places</option>
          {source.places.map((p) => (
            <option key={p.path} value={p.path}>
              {p.name}
            </option>
          ))}
        </select>
        <span className="grow" />
        <TextInput className="is-small filter" aria-label={`Filter ${source.title}`} placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <IconButton icon={FolderPlus} label="New folder" onClick={() => void prompt({ title: 'New folder', label: 'Name', action: 'Create', submit: (name) => source.mkdir(dir, name) }).then(reload)} />
        <IconButton icon={FilePlus} label="New file" onClick={() => void prompt({ title: 'New file', label: 'Name', action: 'Create', submit: (name) => source.newFile(dir, name) }).then(reload)} />
      </header>
      <form
        className="path-bar"
        onSubmit={(e) => {
          e.preventDefault();
          void load(typed);
        }}
      >
        <IconButton icon={ArrowUp} label="Up one folder" disabled={!listing?.parent} onClick={() => listing?.parent && void load(listing.parent)} />
        <TextInput aria-label={`${source.title} folder`} className="mono" value={typed} onChange={(e) => ((typing.current = true), setTyped(e.target.value))} />
        <IconButton icon={RefreshCw} label="Refresh" onClick={() => (setFailure(''), reload())} />
      </form>
      {[error, failure].filter(Boolean).map((text) => (
        <p key={text} className="form-error pad" role="alert">
          {text}
        </p>
      ))}
      <div
        className="files"
        tabIndex={0}
        role="listbox"
        aria-multiselectable
        aria-label={`Files on ${source.title}`}
        onClick={(e) => e.target === e.currentTarget && setPicked(new Set())}
        onKeyDown={(e) => {
          const last = items.findIndex((i) => i.path === anchor.current);
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            const next = items[Math.min(items.length - 1, Math.max(0, last + (e.key === 'ArrowDown' ? 1 : -1)))];
            if (next) {
              anchor.current = next.path;
              setPicked(new Set([next.path]));
              document.getElementById(`${source.side}:${next.path}`)?.scrollIntoView({ block: 'nearest' });
            }
          } else if (e.key === 'Enter' && selected[0]) open(selected[0]);
          else if (e.key === 'Backspace' && listing?.parent) void load(listing.parent);
          else if (e.key === 'F2' && selected.length === 1) rename(selected[0] as FileItem);
          else if (e.key === 'F5') (setFailure(''), reload());
          else if (e.key === 'Delete') remove();
          else if (e.key === 'a' && e.ctrlKey) setPicked(new Set(items.map((i) => i.path)));
          else return;
          e.preventDefault();
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          setOver(true);
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void run(() => source.drop(e, dir));
        }}
      >
        {loading && !listing && <Loading />}
        {items.map((item) => {
          const Icon = item.isDirectory ? (item.isLink ? FolderSymlink : Folder) : item.isLink ? FileSymlink : File;
          return (
            <div
              key={item.path}
              id={`${source.side}:${item.path}`}
              role="option"
              aria-selected={picked.has(item.path)}
              className={`file ${item.isDirectory ? 'is-dir' : ''}`}
              draggable
              onDragStart={(e) => {
                const moving = picked.has(item.path) ? selected : [item];
                if (!picked.has(item.path)) setPicked(new Set([item.path]));
                source.dragStart(e, moving);
              }}
              onClick={(e) => select(item, e)}
              onDoubleClick={() => open(item)}
            >
              <Icon size={16} aria-hidden />
              <span className="file-name" title={item.name}>
                {item.name}
              </span>
              <span className="file-mode">{item.mode}</span>
              <span className="file-size">{item.isDirectory ? '' : bytes(item.size)}</span>
              <span className="file-date">{when(item.modifiedMs)}</span>
            </div>
          );
        })}
        {listing && items.length === 0 && <p className="muted pad">{filter ? `Nothing matches “${filter}”.` : 'This folder is empty.'}</p>}
      </div>
      <footer className="bar pane-foot">
        <span className="muted">{selected.length ? `${plural(selected.length, 'item')} selected, ${bytes(selected.reduce((n, i) => n + (i.isDirectory ? 0 : i.size), 0))}` : plural(items.length, 'item')}</span>
        <span className="grow" />
        {actions(state)}
        <IconButton icon={Trash2} label="Delete" disabled={!selected.length} onClick={remove} />
      </footer>
    </section>
  );
}
