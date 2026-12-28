import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, net, protocol, safeStorage, session, shell, Tray, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { createApi } from './api';

const ORIGIN = 'app://pipulse';
const DEV_URL = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
const RENDERER_DIR = path.join(import.meta.dirname, '../renderer');
const ICON = path.join(import.meta.dirname, '../../resources/icon.png');
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const TITLE_BAR = { color: '#0b111c', symbolColor: '#94a3b8', height: 44 };

// The interface is served from its own origin, not from file://, so it has no access to other files.
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.setAppUserModelId('com.pipulse.studio');

let window: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let unsaved: string[] = [];

function show(): void {
  if (!window) return createWindow();
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', show);
  void app.whenReady().then(start);
}

const tempDir = path.join(app.getPath('temp'), 'pipulse-studio');

const api = createApi({
  version: app.getVersion(),
  dataDir: path.join(app.getPath('userData'), 'data'),
  tempDir,
  vault: {
    available: () => safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
    encrypt: (text) => safeStorage.encryptString(text).toString('base64'),
    decrypt: (sealed) => safeStorage.decryptString(Buffer.from(sealed, 'base64'))
  },
  setUnsaved: (names) => (unsaved = names),
  openExternal: (url) => shell.openExternal(url),
  pickFiles: async () => (await openDialog({ title: 'Choose files to upload', properties: ['openFile', 'multiSelections'] })) ?? [],
  pickKey: async () => (await openDialog({ title: 'Choose a private key', defaultPath: path.join(app.getPath('home'), '.ssh'), properties: ['openFile', 'showHiddenFiles'] }))?.[0] ?? null,
  pickFolder: async (title) => (await openDialog({ title, properties: ['openDirectory'] }))?.[0] ?? null,
  saveText: async (name, text) => {
    const options = { title: 'Save as', defaultPath: path.join(app.getPath('downloads'), name) };
    const { filePath, canceled } = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
    if (canceled || !filePath) return false;
    await fs.writeFile(filePath, text);
    return true;
  },
  folders: () => (['desktop', 'documents', 'downloads', 'pictures'] as const).map((n) => ({ name: n[0]?.toUpperCase() + n.slice(1), path: app.getPath(n) })),
  trash: (p) => shell.trashItem(path.normalize(p)),
  reveal: async (p) => {
    const target = path.normalize(p);
    if ((await fs.stat(target)).isDirectory()) await shell.openPath(target);
    else shell.showItemInFolder(target);
  },
  copy: (text) => clipboard.writeText(text),
  paste: () => clipboard.readText(),
  copySecret: async (text) => {
    await clipboard.writeText(text);
    // Do not leave a password on the clipboard, unless something else was copied since.
    setTimeout(async () => {
      if ((await clipboard.readText()) === text) await clipboard.clear();
    }, 30_000);
  },
  emit: (event, payload) => {
    if (window && !window.isDestroyed()) window.webContents.send('event', event, payload);
    if (event === 'sessions:changed') updateTray();
  }
});

async function openDialog(options: Electron.OpenDialogOptions): Promise<string[] | null> {
  const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
  return result.canceled ? null : result.filePaths;
}

/** Only our own page, in the main frame of our own window, may talk to the main process. */
function isTrusted(event: IpcMainInvokeEvent | IpcMainEvent): boolean {
  const frame = event.senderFrame;
  if (!window || !frame || event.sender !== window.webContents || frame !== window.webContents.mainFrame) return false;
  return isOwnUrl(frame.url);
}
function isOwnUrl(url: string): boolean {
  return url.startsWith(`${ORIGIN}/`) || (DEV_URL !== undefined && url.startsWith(DEV_URL));
}

function start(): void {
  Menu.setApplicationMenu(null);
  protocol.handle('app', async (request) => {
    const url = new URL(request.url);
    const file = path.normalize(path.join(RENDERER_DIR, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)));
    if (url.host !== 'pipulse' || !file.startsWith(RENDERER_DIR + path.sep)) return new Response('Not found', { status: 404 });
    const response = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(response.headers);
    headers.set('Content-Security-Policy', CSP);
    return new Response(response.body, { status: response.status, headers });
  });
  // Chromium downloads a spelling dictionary from Google for each language here, even when spell check is off.
  session.defaultSession.setSpellCheckerLanguages([]);
  // PiPulse never needs the camera, location, notifications or any other browser permission.
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  ipcMain.handle('call', (event, channel: unknown, input: unknown) => {
    if (!isTrusted(event)) return { ok: false, code: 'invalid', message: 'Refused.' };
    return api.call(channel, input);
  });
  ipcMain.on('drag', (event, files: unknown) => {
    if (!isTrusted(event) || !Array.isArray(files)) return;
    const list = files.filter((f): f is string => typeof f === 'string' && path.isAbsolute(f) && existsSync(f));
    const [first] = list;
    if (first) event.sender.startDrag({ file: first, files: list, icon: nativeImage.createFromPath(ICON).resize({ width: 32 }) });
  });

  // A file that another program still has open can stay behind. The folder must exist either way.
  void fs
    .rm(tempDir, { recursive: true, force: true })
    .catch(() => {})
    .then(() => fs.mkdir(tempDir, { recursive: true }));
  createWindow();
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16 }));
  tray.setToolTip('PiPulse Studio');
  tray.on('click', show);
  updateTray();
}

function updateTray(): void {
  if (!tray) return;
  const connected = api.sessions.list().filter((s) => s.connected);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open PiPulse Studio', click: show },
      { type: 'separator' },
      ...(connected.length
        ? connected.map((s) => ({ label: `Disconnect ${s.name}`, click: () => api.sessions.disconnect(s.id) }))
        : [{ label: 'No device connected', enabled: false }]),
      { type: 'separator' },
      { label: 'Quit', click: quit }
    ])
  );
}

function quit(): void {
  if (!mayDiscard()) return;
  quitting = true;
  app.quit();
}

/** Asks before text that was typed and not saved is lost. */
function mayDiscard(): boolean {
  if (!window || unsaved.length === 0) return true;
  show();
  const choice = dialog.showMessageBoxSync(window, {
    type: 'warning',
    title: 'PiPulse Studio',
    message: 'You have changes that are not saved.',
    detail: `${unsaved.join('\n')}\n\nThey are lost when PiPulse quits.`,
    buttons: ['Keep editing', 'Quit without saving'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  });
  if (choice !== 1) return false;
  unsaved = [];
  return true;
}

function createWindow(): void {
  window = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    show: false,
    title: 'PiPulse Studio',
    icon: ICON,
    backgroundColor: '#090d16',
    titleBarStyle: 'hidden',
    titleBarOverlay: TITLE_BAR,
    webPreferences: {
      preload: path.join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false
    }
  });
  // The window opens once the page is drawn, so there is no white flash. If drawing never reports back, open it anyway.
  const opened = window;
  const reveal = () => {
    clearTimeout(fallback);
    if (!opened.isDestroyed() && !opened.isVisible()) opened.show();
  };
  const fallback = setTimeout(reveal, 5000);
  opened.once('ready-to-show', reveal);
  let lastCrash = 0;
  opened.webContents.on('render-process-gone', (_event, details) => {
    unsaved = [];
    // Load the page again after a crash, but not over and over.
    if (details.reason === 'clean-exit' || quitting || Date.now() - lastCrash < 10_000) return;
    lastCrash = Date.now();
    opened.reload();
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (!isOwnUrl(url)) event.preventDefault();
  });
  window.on('close', (event) => {
    if (quitting || !window) return;
    if (!api.isBusy()) return void (mayDiscard() || event.preventDefault());
    event.preventDefault();
    const choice = dialog.showMessageBoxSync(window, {
      type: 'question',
      title: 'PiPulse Studio',
      message: 'Tunnels or file transfers are still running.',
      detail: 'They stop when PiPulse quits.',
      buttons: ['Keep running in the tray', 'Quit anyway', 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      noLink: true
    });
    if (choice === 0) window.hide();
    if (choice === 1) quit();
  });
  window.on('closed', () => (window = null));
  void window.loadURL(DEV_URL ?? `${ORIGIN}/index.html`);
}

app.on('window-all-closed', quit);
app.on('before-quit', () => {
  quitting = true;
  api.dispose();
});
