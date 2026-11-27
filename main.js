'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');
const zlib = require('zlib');
const {
  app,
  BrowserWindow,
  ipcMain,
  shell,
  dialog,
  nativeImage
} = require('electron');
const { startServer } = require('./src/backend/server');

const DEFAULT_PORT = Number(process.env.PIPULSE_PORT) || 3847;

let mainWindow = null;
let backendInstance = null;
let cachedDragIcon = null;

/**
 * Computes standard IEEE 802.3 CRC32 for PNG chunk generation.
 */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);

  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Dynamically generates a valid 32x32 RGBA PNG buffer for native file drag operations
 * and window icon usage without relying on external binary icon assets.
 */
function create32x32PngBuffer() {
  const width = 32;
  const height = 32;
  const rowStride = width * 4 + 1;
  const raw = Buffer.alloc(rowStride * height, 0);

  for (let y = 0; y < height; y++) {
    const rowOffset = y * rowStride;
    raw[rowOffset] = 0; // PNG filter type 0 (None)

    for (let x = 0; x < width; x++) {
      const px = rowOffset + 1 + x * 4;
      const inCard = x >= 4 && x <= 27 && y >= 2 && y <= 29;
      if (!inCard) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }

      const isBorder = x === 4 || x === 27 || y === 2 || y === 29;
      const isHeader = y >= 2 && y <= 8;
      const isStripe = (y === 13 || y === 17 || y === 21 || y === 25) && x >= 8 && x <= 23;

      if (isBorder || isHeader) {
        // Raspberry crimson (#ff2a6d)
        raw[px] = 255;
        raw[px + 1] = 42;
        raw[px + 2] = 109;
        raw[px + 3] = 255;
      } else if (isStripe) {
        // Cyan data line (#06b6d4)
        raw[px] = 6;
        raw[px + 1] = 182;
        raw[px + 2] = 212;
        raw[px + 3] = 255;
      } else {
        // Deep slate card body (#111827)
        raw[px] = 17;
        raw[px + 1] = 24;
        raw[px + 2] = 39;
        raw[px + 3] = 245;
      }
    }
  }

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // color type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const idatData = zlib.deflateSync(raw);

  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idatData),
    makePngChunk('IEND', Buffer.alloc(0))
  ]);
}

function getNativeDragIcon() {
  if (!cachedDragIcon) {
    const pngBuffer = create32x32PngBuffer();
    cachedDragIcon = nativeImage.createFromBuffer(pngBuffer);
  }
  return cachedDragIcon;
}

function isTrustedLocalUrl(targetUrl) {
  if (!targetUrl || typeof targetUrl !== 'string') return false;
  try {
    const parsed = new URL(targetUrl);
    return (
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    );
  } catch (_) {
    return false;
  }
}

function isSafeExternalUrl(targetUrl) {
  if (!targetUrl || typeof targetUrl !== 'string') return false;
  const trimmed = targetUrl.trim();
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch (_) {
    return false;
  }
}

function registerIpcHandlers() {
  ipcMain.handle('window:minimize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    if (win && !win.isDestroyed()) {
      win.minimize();
    }
    return { ok: true };
  });

  ipcMain.handle('window:maximize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    if (win && !win.isDestroyed()) {
      if (win.isMaximized()) {
        win.unmaximize();
      } else {
        win.maximize();
      }
      return { ok: true, isMaximized: win.isMaximized() };
    }
    return { ok: false, isMaximized: false };
  });

  ipcMain.handle('window:close', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    if (win && !win.isDestroyed()) {
      win.close();
    }
    return { ok: true };
  });

  ipcMain.handle('window:toggle-pin', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    if (win && !win.isDestroyed()) {
      const nextState = !win.isAlwaysOnTop();
      win.setAlwaysOnTop(nextState);
      return nextState;
    }
    return false;
  });

  ipcMain.handle('window:is-maximized', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    const maximized = Boolean(win && !win.isDestroyed() && win.isMaximized());
    return maximized;
  });

  ipcMain.handle('shell:reveal-in-explorer', async (_event, fullPath) => {
    if (!fullPath || typeof fullPath !== 'string' || fullPath.includes('\0')) {
      return { ok: false, error: 'Invalid path' };
    }
    const resolved = path.resolve(fullPath);
    shell.showItemInFolder(resolved);
    return { ok: true, path: resolved };
  });

  ipcMain.handle('shell:open-path', async (_event, fullPath) => {
    if (!fullPath || typeof fullPath !== 'string' || fullPath.includes('\0')) {
      return { ok: false, error: 'Invalid path' };
    }
    const resolved = path.resolve(fullPath);
    const errorMessage = await shell.openPath(resolved);
    return {
      ok: !errorMessage,
      path: resolved,
      error: errorMessage || null
    };
  });

  ipcMain.handle('shell:open-external', async (_event, targetUrl) => {
    if (!isSafeExternalUrl(targetUrl)) {
      return { ok: false, error: 'Blocked unsafe external URL protocol (only http:// and https:// allowed)' };
    }
    await shell.openExternal(targetUrl.trim());
    return { ok: true, url: targetUrl.trim() };
  });

  ipcMain.handle('dialog:pick-files', async (event, options = {}) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    const properties = Array.isArray(options.properties) && options.properties.length > 0
      ? options.properties
      : (options.directory || options.directories)
        ? ['openDirectory', 'multiSelections']
        : ['openFile', 'multiSelections'];

    const result = await dialog.showOpenDialog(win, {
      title: options.title || 'Select Files or Folders',
      defaultPath: options.defaultPath || os.homedir(),
      buttonLabel: options.buttonLabel || undefined,
      filters: options.filters || undefined,
      properties
    });

    return {
      ok: !result.canceled,
      canceled: result.canceled,
      filePaths: result.filePaths || [],
      paths: result.filePaths || [],
      filePath: (result.filePaths && result.filePaths[0]) || null
    };
  });

  ipcMain.handle('dialog:pick-key', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    const sshDir = path.join(os.homedir(), '.ssh');
    const defaultPath = fs.existsSync(sshDir) ? sshDir : os.homedir();

    const result = await dialog.showOpenDialog(win, {
      title: 'Select SSH Private Key',
      defaultPath,
      properties: ['openFile', 'showHiddenFiles'],
      filters: [
        { name: 'SSH Private Keys', extensions: ['pem', 'ppk', 'key', 'pub', '*'] },
        { name: 'All Files', extensions: ['*'] }
      ]
    });

    const selectedPath = (result.filePaths && result.filePaths[0]) || '';
    return result.canceled ? '' : selectedPath;
  });

  ipcMain.on('drag:start-native', (event, filePathPayload) => {
    try {
      const rawPath = typeof filePathPayload === 'string'
        ? filePathPayload
        : (filePathPayload && (filePathPayload.filePath || filePathPayload.file || filePathPayload.localTempPath || filePathPayload.path));

      if (!rawPath || typeof rawPath !== 'string') return;
      const resolvedPath = path.resolve(rawPath);
      if (!fs.existsSync(resolvedPath)) return;

      const icon = getNativeDragIcon();
      event.sender.startDrag({
        file: resolvedPath,
        icon
      });
    } catch (err) {
      console.error('[PiPulse] Native drag error:', err.message);
    }
  });
}

async function ensureBackendServer() {
  try {
    backendInstance = await startServer(DEFAULT_PORT);
    const port = (backendInstance && backendInstance.port) || DEFAULT_PORT;
    const url = (backendInstance && backendInstance.url) || `http://127.0.0.1:${port}`;
    return url;
  } catch (err) {
    if (err && err.code === 'EADDRINUSE') {
      return `http://127.0.0.1:${DEFAULT_PORT}`;
    }
    // Fallback to dynamic port if default port could not be bound
    backendInstance = await startServer(0);
    const port = backendInstance && backendInstance.port;
    return (backendInstance && backendInstance.url) || `http://127.0.0.1:${port}`;
  }
}

async function createMainWindow() {
  const serverUrl = await ensureBackendServer();

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    frame: false,
    backgroundColor: '#090d16',
    show: false,
    title: 'PiPulse Studio — RPi Windows Control Center',
    icon: getNativeDragIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false
    }
  });

  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    if (!isTrustedLocalUrl(navigationUrl)) {
      event.preventDefault();
      if (isSafeExternalUrl(navigationUrl)) {
        shell.openExternal(navigationUrl);
      }
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(serverUrl);
}

app.whenReady().then(async () => {
  registerIpcHandlers();
  await createMainWindow();

  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      await createMainWindow();
    }
  });
}).catch((err) => {
  console.error('[PiPulse] Failed to launch desktop window:', err);
});

app.on('window-all-closed', () => {
  if (backendInstance && backendInstance.server && typeof backendInstance.server.close === 'function') {
    try {
      backendInstance.server.close();
    } catch (_) {
      // Ignore close errors on shutdown
    }
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
