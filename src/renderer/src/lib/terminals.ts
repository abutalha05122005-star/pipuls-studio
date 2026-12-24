import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal } from '@xterm/xterm';
import { create } from 'zustand';
import { api, messageOf } from './api';
import { toast, useStore } from './store';

export interface Tab {
  id: string;
  sessionId: string;
  title: string;
  state: 'starting' | 'open' | 'ended';
}

interface Screen {
  term: Terminal;
  fit: FitAddon;
  search: SearchAddon;
  element: HTMLDivElement;
}

export const useTabs = create<{ tabs: Tab[]; current: Record<string, string> }>(() => ({ tabs: [], current: {} }));

/** Screens live outside React, so switching views never clears a terminal. */
const screens = new Map<string, Screen>();
let counter = 0;

const THEME = {
  background: '#090d16',
  foreground: '#e2e8f0',
  cursor: '#ff2a6d',
  cursorAccent: '#090d16',
  selectionBackground: '#33507a',
  black: '#1e293b',
  red: '#f87171',
  green: '#34d399',
  yellow: '#fbbf24',
  blue: '#60a5fa',
  magenta: '#f472b6',
  cyan: '#22d3ee',
  white: '#e2e8f0',
  brightBlack: '#64748b',
  brightRed: '#fca5a5',
  brightGreen: '#6ee7b7',
  brightYellow: '#fde68a',
  brightBlue: '#93c5fd',
  brightMagenta: '#f9a8d4',
  brightCyan: '#67e8f9',
  brightWhite: '#f8fafc'
};

const setState = (id: string, state: Tab['state']) => useTabs.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, state } : t)) }));

function copySelection(term: Terminal): boolean {
  const text = term.getSelection();
  if (!text) return false;
  void api('app:clipboardWrite', { text });
  term.clearSelection();
  return true;
}

async function paste(term: Terminal): Promise<void> {
  const text = await api('app:clipboardRead');
  if (text) term.paste(text);
}

/** Opens a new tab on a device, or returns the current one when it already has a tab. */
export function openTab(sessionId: string, another = false): string {
  const existing = useTabs.getState().tabs.filter((t) => t.sessionId === sessionId);
  if (existing.length && !another) {
    // After a reconnect the old tabs are still on screen. Start them again.
    for (const t of existing) if (t.state === 'ended') void start(t.id);
    return existing[0]?.id as string;
  }

  const id = crypto.randomUUID();
  const used = new Set(existing.map((t) => t.title));
  let n = 1;
  while (used.has(`Shell ${n}`)) n++;

  const term = new Terminal({
    fontFamily: '"Cascadia Mono", "JetBrains Mono", Consolas, "DejaVu Sans Mono", monospace',
    fontSize: 13.5,
    lineHeight: 1.2,
    cursorBlink: true,
    scrollback: 10_000,
    theme: THEME
  });
  const fit = new FitAddon();
  const search = new SearchAddon();
  term.loadAddon(fit);
  term.loadAddon(search);
  term.loadAddon(new WebLinksAddon((_event, url) => void api('app:openExternal', { url }).catch((err: unknown) => toast('error', messageOf(err)))));
  const element = document.createElement('div');
  element.className = 'term-screen';
  element.dataset.term = String(++counter);
  screens.set(id, { term, fit, search, element });

  term.onData((data) => void api('term:write', { termId: id, data }));
  term.onResize(({ cols, rows }) => void api('term:resize', { termId: id, cols, rows }));
  term.attachCustomKeyEventHandler((e) => {
    // These belong to PiPulse. Everything else goes to the device.
    if (e.altKey && !e.ctrlKey && /^Digit[1-5]$/.test(e.code)) return false;
    if (e.ctrlKey && e.shiftKey && (e.code === 'KeyP' || e.code === 'KeyF')) return false;
    if (e.type !== 'keydown' || !e.ctrlKey || e.altKey) return true;
    if (e.code === 'KeyC' && (e.shiftKey || term.hasSelection())) {
      e.preventDefault();
      copySelection(term);
      return false;
    }
    if (e.code === 'KeyV') {
      e.preventDefault();
      void paste(term);
      return false;
    }
    return true;
  });
  element.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!copySelection(term)) void paste(term);
  });

  useTabs.setState((s) => ({ tabs: [...s.tabs, { id, sessionId, title: `Shell ${n}`, state: 'starting' }], current: { ...s.current, [sessionId]: id } }));
  void start(id);
  return id;
}

async function start(id: string): Promise<void> {
  const tab = useTabs.getState().tabs.find((t) => t.id === id);
  const screen = screens.get(id);
  if (!tab || !screen) return;
  setState(id, 'starting');
  try {
    await api('term:open', { sessionId: tab.sessionId, termId: id, cols: screen.term.cols, rows: screen.term.rows });
    setState(id, 'open');
    // The size may have changed while the terminal was opening.
    await api('term:resize', { termId: id, cols: screen.term.cols, rows: screen.term.rows });
  } catch (err) {
    screen.term.writeln(`\r\n\x1b[31m${messageOf(err)}\x1b[0m`);
    setState(id, 'ended');
  }
}

export function restartTab(id: string): void {
  screens.get(id)?.term.reset();
  void start(id);
}

export function closeTab(id: string): void {
  void api('term:close', { termId: id });
  screens.get(id)?.term.dispose();
  screens.get(id)?.element.remove();
  screens.delete(id);
  useTabs.setState((s) => {
    const closing = s.tabs.find((t) => t.id === id);
    const tabs = s.tabs.filter((t) => t.id !== id);
    if (!closing || s.current[closing.sessionId] !== id) return { tabs };
    const next = tabs.filter((t) => t.sessionId === closing.sessionId).at(-1);
    return { tabs, current: { ...s.current, [closing.sessionId]: next?.id ?? '' } };
  });
}

export function closeTabsOf(sessionId: string): void {
  for (const t of useTabs.getState().tabs) if (t.sessionId === sessionId) closeTab(t.id);
}

export const selectTab = (tab: Tab): void => useTabs.setState((s) => ({ current: { ...s.current, [tab.sessionId]: tab.id } }));
export const currentTab = (sessionId: string): Tab | undefined => {
  const { tabs, current } = useTabs.getState();
  return tabs.find((t) => t.id === current[sessionId]);
};

/** Types text into the current terminal of a device. */
export function sendToTerminal(sessionId: string, text: string): boolean {
  const tab = currentTab(sessionId);
  if (tab?.state !== 'open') {
    toast('info', 'Open a terminal first.');
    return false;
  }
  void api('term:write', { termId: tab.id, data: text });
  return true;
}

/** Puts a screen into the page and keeps it fitted. Returns a function that takes it out again. */
export function mountScreen(id: string, parent: HTMLElement): () => void {
  const screen = screens.get(id);
  if (!screen) return () => {};
  parent.append(screen.element);
  if (!screen.term.element) screen.term.open(screen.element);
  const refit = () => {
    if (parent.clientWidth > 40 && parent.clientHeight > 40) screen.fit.fit();
  };
  const observer = new ResizeObserver(refit);
  observer.observe(parent);
  refit();
  screen.term.focus();
  return () => {
    observer.disconnect();
    screen.element.remove();
  };
}

export const clearScreen = (id: string): void => screens.get(id)?.term.clear();
export const focusScreen = (id: string): void => screens.get(id)?.term.focus();
export function findInScreen(id: string, text: string, back = false): boolean {
  const search = screens.get(id)?.search;
  return (back ? search?.findPrevious(text) : search?.findNext(text)) ?? false;
}

/** Everything in the terminal as plain text, including what has scrolled away. */
export function screenText(id: string): string {
  const buffer = screens.get(id)?.term.buffer.active;
  if (!buffer) return '';
  const lines: string[] = [];
  for (let i = 0; i < buffer.length; i++) {
    const line = buffer.getLine(i);
    if (!line) continue;
    const text = line.translateToString(!buffer.getLine(i + 1)?.isWrapped);
    if (line.isWrapped && lines.length) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  return lines.join('\n').trimEnd();
}

export function bootTerminals(): void {
  window.pipulse.on('term:data', ({ termId, data }) => {
    const ack = () => void api('term:ack', { termId, chars: data.length });
    const screen = screens.get(termId);
    if (screen) screen.term.write(data, ack);
    else ack();
  });
  window.pipulse.on('term:exit', ({ termId }) => {
    if (!screens.has(termId)) return;
    screens.get(termId)?.term.write('\r\n\x1b[90mThis shell has ended.\x1b[0m\r\n');
    setState(termId, 'ended');
  });
  // A session keeps its id when it reconnects, so bring its tabs back too.
  let before = new Set<string>();
  useStore.subscribe(({ sessions }) => {
    const now = new Set(sessions.filter((s) => s.connected).map((s) => s.id));
    for (const id of now) if (!before.has(id)) for (const t of useTabs.getState().tabs) if (t.sessionId === id && t.state === 'ended') void start(t.id);
    before = now;
  });
}
