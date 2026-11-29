/**
 * PiPulse Studio — Dual-Pane Bidirectional Drag-and-Drop File Studio (Windows <-> Raspberry Pi SFTP)
 * Owns: window.PiFiles
 */
(function () {
  'use strict';

  function getRemoteBookmarks() {
    const sess = window.PiApp && window.PiApp.state && window.PiApp.state.activeSession;
    const home =
      (sess && sess.defaultRemotePath) ||
      (sess && sess.username ? (sess.username === 'root' ? '/root' : `/home/${sess.username}`) : '/home/pi');
    const items = [
      { label: home, path: home },
      { label: '/etc', path: '/etc' },
      { label: '/var/log', path: '/var/log' },
      { label: '/tmp', path: '/tmp' }
    ];
    if (!sess || sess.osType !== 'kali-linux') {
      items.splice(1, 0, { label: '/boot/firmware', path: '/boot/firmware' });
    }
    return items;
  }

  const state = {
    initialized: false,
    mountContainer: null,
    mountMode: 'compact', // 'compact' | 'full'
    // Local Windows Explorer state
    localDrives: ['C:\\'],
    localShortcuts: [],
    localPath: '',
    localParentPath: '',
    localItems: [],
    localFilter: '',
    selectedLocal: new Set(),
    lastLocalClickedIdx: -1,
    localLoading: false,
    // Remote SFTP state
    remotePath: '/home/pi',
    remoteParentPath: '/home',
    remoteItems: [],
    remoteFilter: '',
    selectedRemote: new Set(),
    lastRemoteClickedIdx: -1,
    remoteLoading: false,
    // Modals & staging
    editorModal: null, // { scope: 'remote'|'local', path, content, sudo, saving, isNew }
    chmodModal: null, // { path, name, isDirectory, octal: '755', bits: {...} }
    promptModal: null, // { title, label, defaultValue, onSubmit }
    confirmModal: null, // { title, message, confirmLabel, onConfirm }
    stagedTempPaths: new Map(), // remotePath -> localTempPath
    lastSessionId: null
  };

  function getSessionId() {
    return (
      (window.PiApp && window.PiApp.state && window.PiApp.state.sessionId) ||
      ''
    );
  }

  function toast(msg, type = 'info') {
    if (window.PiApp && typeof window.PiApp.toast === 'function') {
      window.PiApp.toast(msg, type);
    } else {
      console.log(`[PiFiles ${type}]`, msg);
    }
  }

  async function apiCall(url, options = {}) {
    if (window.PiApp && typeof window.PiApp.api === 'function') {
      return window.PiApp.api(url, options);
    }
    const fetchOpts = {
      method: options.method || 'GET',
      headers: Object.assign({ 'Content-Type': 'application/json' }, options.headers || {})
    };
    if (options.body && typeof options.body !== 'string') {
      fetchOpts.body = JSON.stringify(options.body);
    } else if (typeof options.body === 'string') {
      fetchOpts.body = options.body;
    }
    const res = await fetch(url, fetchOpts);
    const data = await res.json();
    if (data && data.ok === false) {
      throw new Error(data.error || 'Request failed');
    }
    return data;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes, isDirectory) {
    if (isDirectory) return '<DIR>';
    const n = Number(bytes);
    if (!Number.isFinite(n) || n < 0) return '—';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function formatDate(ms) {
    if (!ms) return '—';
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString(undefined, {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  }

  function getFileIcon(item) {
    if (item.isDirectory) return '📁';
    const name = String(item.name || '').toLowerCase();
    if (name.endsWith('.py')) return '🐍';
    if (name.endsWith('.sh') || name.endsWith('.bash')) return '⚡';
    if (name.endsWith('.json') || name.endsWith('.yaml') || name.endsWith('.yml')) return '⚙️';
    if (name.endsWith('.txt') || name.endsWith('.md') || name.endsWith('.log')) return '📄';
    if (name.endsWith('.svg') || name.endsWith('.png') || name.endsWith('.jpg')) return '🖼️';
    if (name.endsWith('.zip') || name.endsWith('.tar') || name.endsWith('.gz')) return '📦';
    return '📄';
  }

  function joinRemotePath(base, name) {
    const cleanBase = String(base || '/').replace(/\/+$/, '');
    const cleanName = String(name || '').replace(/^\/+/, '');
    return cleanBase ? `${cleanBase}/${cleanName}` : `/${cleanName}`;
  }

  function joinLocalPath(base, name) {
    const sep = String(base || '').includes('/') && !String(base || '').includes('\\') ? '/' : '\\';
    const cleanBase = String(base || '').replace(/[\\/]+$/, '');
    return `${cleanBase}${sep}${name}`;
  }

  async function loadLocalDrives() {
    try {
      const res = await apiCall('/api/fs/local/drives');
      state.localDrives = res.drives || ['C:\\'];
      state.localShortcuts = res.shortcuts || [];
      renderPaneHeadersOnly();
    } catch (_) {
      // ignore
    }
  }

  async function loadLocalDir(targetPath) {
    state.localLoading = true;
    const query = targetPath ? `?path=${encodeURIComponent(targetPath)}` : '';
    try {
      const res = await apiCall(`/api/fs/local/list${query}`);
      state.localPath = res.path || targetPath || '';
      state.localParentPath = res.parentPath || '';
      state.localItems = Array.isArray(res.items) ? res.items : [];
      state.selectedLocal.clear();
      state.lastLocalClickedIdx = -1;
    } catch (err) {
      toast(`Local FS error: ${err.message}`, 'error');
    } finally {
      state.localLoading = false;
      renderLocalPaneOnly();
      updateBridgeCounts();
    }
  }

  async function loadRemoteDir(targetPath) {
    const sessionId = getSessionId();
    if (!sessionId) {
      state.remoteLoading = false;
      state.remoteItems = [];
      state.selectedRemote.clear();
      state.lastRemoteClickedIdx = -1;
      renderRemotePaneOnly();
      updateBridgeCounts();
      return;
    }
    state.remoteLoading = true;
    const pathToLoad = targetPath || state.remotePath || '/home/pi';
    try {
      const res = await apiCall(
        `/api/fs/remote/list?sessionId=${encodeURIComponent(sessionId)}&path=${encodeURIComponent(pathToLoad)}`
      );
      state.remotePath = res.path || pathToLoad;
      state.remoteParentPath = res.parentPath || '/';
      state.remoteItems = Array.isArray(res.items) ? res.items : [];
      state.selectedRemote.clear();
      state.lastRemoteClickedIdx = -1;
    } catch (err) {
      toast(`Remote SFTP error: ${err.message}`, 'error');
    } finally {
      state.remoteLoading = false;
      renderRemotePaneOnly();
      updateBridgeCounts();
    }
  }

  async function refreshBoth() {
    if (getSessionId()) {
      await Promise.all([loadLocalDir(state.localPath), loadRemoteDir(state.remotePath)]);
    } else {
      await loadLocalDir(state.localPath);
      renderRemotePaneOnly();
    }
  }

  /**
   * Bidirectional transfer helper: calls POST /api/fs/transfer
   */
  async function runTransfer(direction, items, destinationDir) {
    if (!getSessionId()) {
      toast('Connect to a device first', 'warning');
      return;
    }
    if (!items || items.length === 0) {
      toast(`Select at least one item to ${direction}`, 'warning');
      return;
    }
    const label =
      direction === 'upload'
        ? `Uploading ${items.length} item(s) to Pi:${destinationDir}...`
        : `Downloading ${items.length} item(s) to Windows:${destinationDir}...`;
    toast(label, 'info');

    try {
      const res = await apiCall('/api/fs/transfer', {
        method: 'POST',
        body: {
          sessionId: getSessionId(),
          direction,
          items,
          destinationDir
        }
      });
      toast(
        direction === 'upload'
          ? `Uploaded ${items.length} item(s) to ${destinationDir}`
          : `Downloaded ${items.length} item(s) to ${destinationDir}`,
        'success'
      );
      if (direction === 'upload') {
        await loadRemoteDir(state.remotePath);
      } else {
        await loadLocalDir(state.localPath);
      }
      return res;
    } catch (err) {
      toast(`Transfer failed: ${err.message}`, 'error');
    }
  }

  /**
   * External Windows File Explorer drop onto Remote Pi Pane
   */
  async function handleExternalDropToRemote(fileList) {
    if (!getSessionId()) {
      toast('Connect to a device first', 'warning');
      return;
    }
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    // 1. Check window.piDesktop?.getFilePath(file) or file.path first
    const nativePaths = [];
    for (const f of files) {
      let p = '';
      if (window.piDesktop && typeof window.piDesktop.getFilePath === 'function') {
        try {
          p = window.piDesktop.getFilePath(f) || '';
        } catch (_) {
          p = '';
        }
      }
      if (!p && f.path) {
        p = f.path;
      }
      if (p) nativePaths.push(p);
    }

    if (nativePaths.length === files.length && nativePaths.length > 0) {
      await runTransfer('upload', nativePaths, state.remotePath);
      return;
    }

    // 2. Browser / HTML5 FormData fallback -> POST /api/fs/upload-drop
    toast(`Uploading ${files.length} dropped file(s) to ${state.remotePath}...`, 'info');
    try {
      const fd = new FormData();
      fd.append('sessionId', getSessionId());
      fd.append('remoteDir', state.remotePath);
      const relPaths = [];
      for (const f of files) {
        fd.append('files', f, f.name);
        relPaths.push(f.webkitRelativePath || f.name);
      }
      fd.append('relativePaths', JSON.stringify(relPaths));

      const res = await fetch('/api/fs/upload-drop', {
        method: 'POST',
        headers: { 'X-Requested-With': 'PiPulseStudio' },
        body: fd
      });
      const data = await res.json();
      if (data && data.ok === false) {
        throw new Error(data.error || 'Upload drop failed');
      }
      toast(`Uploaded ${files.length} file(s) to ${state.remotePath}`, 'success');
      await loadRemoteDir(state.remotePath);
    } catch (err) {
      toast(`Drop upload failed: ${err.message}`, 'error');
    }
  }

  /**
   * Stage a remote file for native Windows Explorer drag-out
   */
  async function stageRemoteFileForDrag(remotePath) {
    if (!remotePath) return null;
    try {
      const res = await apiCall('/api/fs/stage-drag', {
        method: 'POST',
        body: {
          sessionId: getSessionId(),
          remotePath
        }
      });
      if (res && res.localTempPath) {
        state.stagedTempPaths.set(remotePath, res.localTempPath);
        return res.localTempPath;
      }
    } catch (_) {
      // ignore
    }
    return null;
  }

  function downloadRemoteFileInBrowser(remotePath) {
    if (!remotePath) return;
    const url = `/api/fs/remote/download-raw?sessionId=${encodeURIComponent(
      getSessionId()
    )}&path=${encodeURIComponent(remotePath)}`;
    const a = document.createElement('a');
    a.href = url;
    a.download = remotePath.split('/').pop() || 'download';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  /**
   * Built-in Remote or Local File Code/Config Editor
   */
  async function openRemoteEditor(remotePath, isNew = false) {
    if (!remotePath) return;
    const autoSudo =
      remotePath.startsWith('/etc/') ||
      remotePath.startsWith('/boot/') ||
      remotePath.includes('config.txt');

    if (isNew) {
      state.editorModal = {
        scope: 'remote',
        path: remotePath,
        content: '',
        sudo: autoSudo,
        saving: false,
        isNew: true
      };
      renderModals();
      return;
    }

    try {
      const res = await apiCall(
        `/api/fs/remote/read?sessionId=${encodeURIComponent(getSessionId())}&path=${encodeURIComponent(remotePath)}`
      );
      state.editorModal = {
        scope: 'remote',
        path: remotePath,
        content: typeof res.content === 'string' ? res.content : '',
        sudo: autoSudo,
        saving: false,
        isNew: false
      };
      renderModals();
    } catch (err) {
      toast(`Cannot open remote file: ${err.message}`, 'error');
    }
  }

  async function openLocalEditor(localPath) {
    if (!localPath) return;
    const lower = String(localPath).toLowerCase();
    const binaryExts = ['.exe', '.dll', '.apk', '.zip', '.gz', '.tar', '.7z', '.rar', '.png', '.jpg', '.jpeg', '.gif', '.ico', '.webp', '.mp4', '.mp3', '.pdf', '.iso', '.img', '.bin'];
    if (binaryExts.some((ext) => lower.endsWith(ext))) {
      await revealLocalPath(localPath);
      return;
    }
    try {
      const res = await apiCall(`/api/fs/local/read?path=${encodeURIComponent(localPath)}`);
      if (Number(res.size || 0) > 1024 * 1024) {
        toast('File is larger than 1 MB — opening folder in Explorer instead', 'info');
        await revealLocalPath(localPath);
        return;
      }
      state.editorModal = {
        scope: 'local',
        path: localPath,
        content: typeof res.content === 'string' ? res.content : '',
        sudo: false,
        saving: false,
        isNew: false
      };
      renderModals();
    } catch (err) {
      toast(`Cannot open local file: ${err.message}`, 'error');
    }
  }

  async function revealLocalPath(targetPath) {
    const target = targetPath || state.localPath;
    if (!target) return;
    if (window.piDesktop && typeof window.piDesktop.revealInExplorer === 'function') {
      window.piDesktop.revealInExplorer(target);
      return;
    }
    try {
      await apiCall('/api/fs/local/reveal', { method: 'POST', body: { path: target } });
      toast('Opened in Windows Explorer', 'info');
    } catch (err) {
      toast(`Could not open Explorer: ${err.message}`, 'error');
    }
  }

  function openConfirmModal({ title, message, confirmLabel = 'Delete', onConfirm }) {
    state.confirmModal = { title, message, confirmLabel, onConfirm };
    renderModals();
  }

  /**
   * Interactive Chmod Permissions Modal
   */
  function openChmodModal(item) {
    if (!item) return;
    const rawOctal = String(item.octalMode || '0755').replace(/^0+/, '') || '755';
    const padded = rawOctal.padStart(3, '0').slice(-3);
    const o = parseInt(padded[0], 8) || 7;
    const g = parseInt(padded[1], 8) || 5;
    const u = parseInt(padded[2], 8) || 5;

    state.chmodModal = {
      path: item.path,
      name: item.name,
      isDirectory: Boolean(item.isDirectory),
      bits: {
        ur: Boolean(o & 4),
        uw: Boolean(o & 2),
        ux: Boolean(o & 1),
        gr: Boolean(g & 4),
        gw: Boolean(g & 2),
        gx: Boolean(g & 1),
        or: Boolean(u & 4),
        ow: Boolean(u & 2),
        ox: Boolean(u & 1)
      }
    };
    renderModals();
  }

  function computeOctalFromBits(bits) {
    const u = (bits.ur ? 4 : 0) + (bits.uw ? 2 : 0) + (bits.ux ? 1 : 0);
    const g = (bits.gr ? 4 : 0) + (bits.gw ? 2 : 0) + (bits.gx ? 1 : 0);
    const o = (bits.or ? 4 : 0) + (bits.ow ? 2 : 0) + (bits.ox ? 1 : 0);
    return `${u}${g}${o}`;
  }

  function computeSymbolicFromBits(bits, isDir) {
    const d = isDir ? 'd' : '-';
    const s = [
      bits.ur ? 'r' : '-',
      bits.uw ? 'w' : '-',
      bits.ux ? 'x' : '-',
      bits.gr ? 'r' : '-',
      bits.gw ? 'w' : '-',
      bits.gx ? 'x' : '-',
      bits.or ? 'r' : '-',
      bits.ow ? 'w' : '-',
      bits.ox ? 'x' : '-'
    ].join('');
    return d + s;
  }

  function openPromptModal({ title, label, defaultValue = '', onSubmit }) {
    state.promptModal = { title, label, defaultValue, onSubmit };
    renderModals();
  }

  function injectStyles() {
    if (document.getElementById('pifiles-scoped-styles')) return;
    const style = document.createElement('style');
    style.id = 'pifiles-scoped-styles';
    style.textContent = `
      .pifiles-root {
        display: grid;
        grid-template-columns: minmax(250px, 1fr) 96px minmax(250px, 1fr);
        gap: 8px;
        width: 100%;
        height: 100%;
        min-height: 0;
        padding: 6px 8px;
        color: #e2e8f0;
        font-family: 'Inter', 'Segoe UI', system-ui, sans-serif;
      }
      @media (max-width: 880px) {
        .pifiles-root {
          grid-template-columns: 1fr;
          grid-template-rows: 1fr auto 1fr;
        }
        .pifiles-bridge {
          flex-direction: row !important;
          padding: 6px 10px !important;
        }
        .pifiles-bridge-title {
          display: none;
        }
        .pifiles-bridge-btn {
          width: auto !important;
          flex: 1;
          flex-direction: row !important;
          justify-content: center;
          padding: 6px 10px !important;
        }
        .pifiles-bridge-sync {
          width: auto !important;
          margin-top: 0 !important;
        }
      }
      .pifiles-pane {
        display: flex;
        flex-direction: column;
        background: #111827;
        border: 1px solid #1e293b;
        border-radius: 9px;
        overflow: hidden;
        min-height: 0;
        min-width: 0;
        height: 100%;
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 6px 20px rgba(0, 0, 0, 0.3);
        transition: border-color 120ms ease, background 120ms ease, box-shadow 120ms ease;
      }
      .pifiles-pane.dropzone-active {
        border: 2px dashed #ff2a6d !important;
        background: rgba(255, 42, 109, 0.08) !important;
        box-shadow: inset 0 0 24px rgba(255, 42, 109, 0.16);
      }
      .pifiles-pane-header {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 7px 9px;
        background: #0b111e;
        border-bottom: 1px solid #1e293b;
        flex-shrink: 0;
      }
      .pifiles-pane-titlebar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        flex-wrap: nowrap;
        min-width: 0;
      }
      .pifiles-pane-title {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 12px;
        font-weight: 700;
        color: #f8fafc;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .pifiles-toolbar-group {
        display: flex;
        align-items: center;
        gap: 3px;
        flex-shrink: 0;
      }
      .pifiles-jump-select {
        background: #111827;
        border: 1px solid #1e293b;
        border-radius: 6px;
        padding: 3px 6px;
        height: 26px;
        color: #cbd5e1;
        font-size: 11px;
        font-weight: 600;
        outline: none;
        cursor: pointer;
        max-width: 114px;
        flex-shrink: 0;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        color-scheme: dark;
      }
      .pifiles-jump-select:focus {
        border-color: #06b6d4;
      }
      .pifiles-jump-select option {
        background: #0f172a;
        color: #f8fafc;
      }
      .pifiles-path-row {
        display: flex;
        align-items: center;
        gap: 5px;
        min-width: 0;
      }
      .pifiles-path-input {
        flex: 1;
        min-width: 0;
        background: #060911;
        border: 1px solid #1e293b;
        border-radius: 6px;
        padding: 4px 8px;
        color: #f8fafc;
        font-family: 'Cascadia Code', 'Consolas', monospace;
        font-size: 11.5px;
        outline: none;
      }
      .pifiles-path-input:focus {
        border-color: #06b6d4;
      }
      .pifiles-search-input {
        width: 96px;
        flex-shrink: 0;
        background: #060911;
        border: 1px solid #1e293b;
        border-radius: 6px;
        padding: 4px 7px;
        color: #cbd5e1;
        font-size: 11px;
        outline: none;
      }
      .pifiles-search-input:focus {
        border-color: #06b6d4;
      }
      .pifiles-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 3px;
        padding: 3px 6px;
        border-radius: 5px;
        font-size: 10.5px;
        font-weight: 600;
        color: #cbd5e1;
        background: #172033;
        border: 1px solid #283548;
        cursor: pointer;
        transition: all 120ms ease;
        white-space: nowrap;
      }
      .pifiles-btn:hover {
        color: #ffffff;
        background: #283548;
        border-color: #475569;
      }
      .pifiles-btn-icon {
        padding: 3px 6px;
        min-width: 24px;
      }
      .pifiles-btn-crimson {
        background: #ff2a6d;
        border-color: #ff2a6d;
        color: #ffffff;
      }
      .pifiles-btn-crimson:hover {
        background: #e11d48;
      }
      .pifiles-btn-emerald {
        background: rgba(16, 185, 129, 0.16);
        border-color: rgba(16, 185, 129, 0.45);
        color: #34d399;
      }
      .pifiles-btn-emerald:hover {
        background: #059669;
        color: #ffffff;
      }
      .pifiles-mode-pill {
        display: inline-block;
        padding: 1px 6px;
        border-radius: 4px;
        background: rgba(6, 182, 212, 0.1);
        border: 1px solid rgba(6, 182, 212, 0.28);
        color: #38bdf8;
        font-family: 'Cascadia Code', 'Consolas', monospace;
        font-size: 10.5px;
        cursor: pointer;
        transition: all 110ms ease;
      }
      .pifiles-mode-pill:hover {
        background: rgba(6, 182, 212, 0.25);
        color: #ffffff;
      }
      .pifiles-table-wrap {
        flex: 1;
        min-height: 90px;
        overflow-y: auto;
        overflow-x: hidden;
        background: #090d16;
      }
      .pifiles-table {
        width: 100%;
        table-layout: fixed;
        border-collapse: collapse;
        font-size: 12px;
      }
      .pifiles-table th {
        position: sticky;
        top: 0;
        background: #0f172a;
        color: #94a3b8;
        font-size: 10px;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        font-weight: 700;
        text-align: left;
        padding: 6px 8px;
        border-bottom: 1px solid #1e293b;
        z-index: 2;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .pifiles-row {
        border-bottom: 1px solid rgba(30, 41, 59, 0.48);
        cursor: pointer;
        user-select: none;
        transition: background 90ms ease;
      }
      .pifiles-row:hover {
        background: rgba(30, 41, 59, 0.6);
      }
      .pifiles-row.selected {
        background: rgba(255, 42, 109, 0.16);
      }
      .pifiles-row.dragging {
        opacity: 0.5;
      }
      .pifiles-row td {
        padding: 5px 8px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .pifiles-name-cell {
        display: flex;
        align-items: center;
        gap: 6px;
        font-weight: 500;
        color: #f1f5f9;
        min-width: 0;
        overflow: hidden;
      }
      .pifiles-name-text {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
        flex: 1;
      }
      .pifiles-name-cell.is-dir {
        color: #38bdf8;
        font-weight: 600;
      }
      /* Center Action Bridge */
      .pifiles-bridge {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 8px;
        background: #0b111e;
        border: 1px solid #1e293b;
        border-radius: 9px;
        padding: 8px 6px;
        text-align: center;
      }
      .pifiles-bridge-btn {
        width: 100%;
        padding: 7px 4px;
        border-radius: 7px;
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
        border: 1px solid #334155;
        background: #111827;
        color: #f8fafc;
        transition: all 120ms ease;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 2px;
      }
      .pifiles-bridge-btn.upload {
        border-color: rgba(255, 42, 109, 0.45);
        background: rgba(255, 42, 109, 0.12);
        color: #fb7185;
      }
      .pifiles-bridge-btn.upload:hover {
        background: #ff2a6d;
        color: #ffffff;
      }
      .pifiles-bridge-btn.download {
        border-color: rgba(16, 185, 129, 0.45);
        background: rgba(16, 185, 129, 0.12);
        color: #34d399;
      }
      .pifiles-bridge-btn.download:hover {
        background: #059669;
        color: #ffffff;
      }
      /* Modals */
      .pifiles-modal-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(5, 8, 15, 0.78);
        backdrop-filter: blur(4px);
        z-index: 9600;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 20px;
      }
      .pifiles-modal {
        width: min(760px, 95vw);
        background: #111827;
        border: 1px solid #334155;
        border-radius: 12px;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.7);
      }
      .pifiles-code-textarea {
        width: 100%;
        min-height: 360px;
        background: #060911;
        color: #e2e8f0;
        border: none;
        border-top: 1px solid #1e293b;
        border-bottom: 1px solid #1e293b;
        padding: 12px 14px;
        font-family: 'Cascadia Code', 'Consolas', monospace;
        font-size: 12.5px;
        line-height: 1.5;
        resize: vertical;
        outline: none;
      }
      .pifiles-chmod-grid {
        display: grid;
        grid-template-columns: 110px repeat(3, 1fr);
        gap: 8px;
        align-items: center;
        padding: 12px;
        background: #0b111e;
        border: 1px solid #1e293b;
        border-radius: 8px;
      }
    `;
    document.head.appendChild(style);
  }

  function renderLocalJumpOptionsHtml() {
    const drives = (state.localDrives || []).map(
      (d) => `<option value="${escapeHtml(d)}">💽 ${escapeHtml(d)}</option>`
    );
    const shortcuts = (state.localShortcuts || []).map(
      (s) => `<option value="${escapeHtml(s.path)}">📁 ${escapeHtml(s.name)}</option>`
    );
    return `<option value="">Quick Jump…</option>${drives.join('')}${shortcuts.join('')}`;
  }

  function renderRemoteJumpOptionsHtml() {
    const bookmarks = getRemoteBookmarks();
    return (
      `<option value="">Bookmarks…</option>` +
      bookmarks
        .map(
          (b) =>
            `<option value="${escapeHtml(b.path)}" ${state.remotePath === b.path ? 'selected' : ''}>${escapeHtml(b.label)}</option>`
        )
        .join('')
    );
  }

  function getFilteredLocalItems() {
    const q = state.localFilter.trim().toLowerCase();
    if (!q) return state.localItems;
    return state.localItems.filter((it) => String(it.name || '').toLowerCase().includes(q));
  }

  function getFilteredRemoteItems() {
    const q = state.remoteFilter.trim().toLowerCase();
    if (!q) return state.remoteItems;
    return state.remoteItems.filter((it) => String(it.name || '').toLowerCase().includes(q));
  }

  function renderLocalRowsHtml() {
    const items = getFilteredLocalItems();
    let html = '';

    if (state.localParentPath && state.localParentPath !== state.localPath) {
      html += `
        <tr class="pifiles-row" data-local-parent="${escapeHtml(state.localParentPath)}">
          <td colspan="4">
            <div class="pifiles-name-cell is-dir">
              <span>↩</span>
              <span class="pifiles-name-text">..</span>
            </div>
          </td>
        </tr>
      `;
    }

    if (items.length === 0) {
      html += `
        <tr>
          <td colspan="4" style="padding:24px;text-align:center;color:#64748b;">
            ${state.localLoading ? 'Loading local files...' : 'Empty folder'}
          </td>
        </tr>
      `;
      return html;
    }

    items.forEach((item, idx) => {
      const isSelected = state.selectedLocal.has(item.path);
      html += `
        <tr
          class="pifiles-row ${isSelected ? 'selected' : ''}"
          draggable="true"
          data-local-idx="${idx}"
          data-local-path="${escapeHtml(item.path)}"
          data-local-isdir="${item.isDirectory ? '1' : '0'}"
          data-local-name="${escapeHtml(item.name)}"
        >
          <td>
            <div class="pifiles-name-cell ${item.isDirectory ? 'is-dir' : ''}">
              <span>${escapeHtml(getFileIcon(item))}</span>
              <span class="pifiles-name-text" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</span>
            </div>
          </td>
          <td style="color:#94a3b8;font-family:monospace;font-size:11px;">${escapeHtml(formatBytes(item.size, item.isDirectory))}</td>
          <td style="color:#64748b;font-size:11px;">${escapeHtml(formatDate(item.modifiedMs))}</td>
          <td style="text-align:right;">
            <button type="button" class="pifiles-btn pifiles-btn-icon pifiles-local-upload-one" data-path="${escapeHtml(item.path)}" title="Upload to remote">↑</button>
          </td>
        </tr>
      `;
    });

    return html;
  }

  function renderRemoteRowsHtml() {
    if (!getSessionId()) {
      return `
        <tr>
          <td colspan="5" style="padding:28px;text-align:center;color:#64748b;">
            Connect to a device to browse remote SFTP files.
          </td>
        </tr>
      `;
    }
    const items = getFilteredRemoteItems();
    let html = '';

    if (state.remoteParentPath && state.remotePath !== '/') {
      html += `
        <tr class="pifiles-row" data-remote-parent="${escapeHtml(state.remoteParentPath)}">
          <td colspan="5">
            <div class="pifiles-name-cell is-dir">
              <span>↩</span>
              <span class="pifiles-name-text">..</span>
            </div>
          </td>
        </tr>
      `;
    }

    if (items.length === 0) {
      html += `
        <tr>
          <td colspan="5" style="padding:24px;text-align:center;color:#64748b;">
            ${state.remoteLoading ? 'Loading remote directory...' : 'Empty directory'}
          </td>
        </tr>
      `;
      return html;
    }

    items.forEach((item, idx) => {
      const isSelected = state.selectedRemote.has(item.path);
      const perms = item.permissions || (item.isDirectory ? 'drwxr-xr-x' : '-rw-r--r--');
      const octal = String(item.octalMode || (item.isDirectory ? '0755' : '0644')).replace(/^0/, '');
      html += `
        <tr
          class="pifiles-row ${isSelected ? 'selected' : ''}"
          draggable="true"
          data-remote-idx="${idx}"
          data-remote-path="${escapeHtml(item.path)}"
          data-remote-isdir="${item.isDirectory ? '1' : '0'}"
          data-remote-name="${escapeHtml(item.name)}"
        >
          <td>
            <div class="pifiles-name-cell ${item.isDirectory ? 'is-dir' : ''}">
              <span>${escapeHtml(getFileIcon(item))}</span>
              <span class="pifiles-name-text" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</span>
            </div>
          </td>
          <td>
            <button type="button" class="pifiles-mode-pill pifiles-remote-chmod-one" data-idx="${idx}" title="${escapeHtml(perms)} — Click to change permissions">${escapeHtml(octal)}</button>
          </td>
          <td style="color:#94a3b8;font-family:monospace;font-size:11px;">${escapeHtml(formatBytes(item.size, item.isDirectory))}</td>
          <td style="color:#64748b;font-size:11px;">${escapeHtml(formatDate(item.modifiedMs))}</td>
          <td style="text-align:right;">
            <div style="display:inline-flex;gap:3px;justify-content:flex-end;">
              ${
                !item.isDirectory
                  ? `<button type="button" class="pifiles-btn pifiles-btn-icon pifiles-remote-edit-one" data-path="${escapeHtml(item.path)}" title="Edit file">✎</button>`
                  : ''
              }
              <button type="button" class="pifiles-btn pifiles-btn-icon pifiles-remote-dl-one" data-path="${escapeHtml(item.path)}" data-isdir="${item.isDirectory ? '1' : '0'}" title="Download to local">↓</button>
            </div>
          </td>
        </tr>
      `;
    });

    return html;
  }

  function renderLocalPaneOnly() {
    if (!state.mountContainer) return;
    const pathInput = state.mountContainer.querySelector('#pifiles-local-path-input');
    if (pathInput) pathInput.value = state.localPath;
    const tbody = state.mountContainer.querySelector('#pifiles-local-tbody');
    if (tbody) {
      tbody.innerHTML = renderLocalRowsHtml();
      bindLocalTableEvents(tbody);
    }
  }

  function renderRemotePaneOnly() {
    if (!state.mountContainer) return;
    const pathInput = state.mountContainer.querySelector('#pifiles-remote-path-input');
    if (pathInput) pathInput.value = state.remotePath;
    const jumpSel = state.mountContainer.querySelector('#pifiles-remote-jump-select');
    if (jumpSel) {
      jumpSel.innerHTML = renderRemoteJumpOptionsHtml();
    }
    const tbody = state.mountContainer.querySelector('#pifiles-remote-tbody');
    if (tbody) {
      tbody.innerHTML = renderRemoteRowsHtml();
      bindRemoteTableEvents(tbody);
    }
  }

  function renderPaneHeadersOnly() {
    if (!state.mountContainer) return;
    const jumpSel = state.mountContainer.querySelector('#pifiles-local-jump-select');
    if (jumpSel) {
      jumpSel.innerHTML = renderLocalJumpOptionsHtml();
    }
  }

  function updateBridgeCounts() {
    if (!state.mountContainer) return;
    const upCount = state.mountContainer.querySelector('#pifiles-upload-count');
    const dlCount = state.mountContainer.querySelector('#pifiles-download-count');
    if (upCount) {
      upCount.textContent =
        state.selectedLocal.size > 0 ? `${state.selectedLocal.size} selected` : 'Selected';
    }
    if (dlCount) {
      dlCount.textContent =
        state.selectedRemote.size > 0 ? `${state.selectedRemote.size} selected` : 'Selected';
    }
  }

  function render() {
    const container = state.mountContainer;
    if (!container) return;
    const activeSess = window.PiApp?.state?.activeSession;
    const remoteTitle = activeSess ? `${activeSess.host}` : 'Remote SFTP';

    container.innerHTML = `
      <div class="pifiles-root">
        <!-- LEFT PANE: Local Windows -->
        <div class="pifiles-pane" id="pifiles-local-pane">
          <div class="pifiles-pane-header">
            <div class="pifiles-pane-titlebar">
              <div class="pifiles-pane-title" title="Local Windows">
                <span>💻 Local Windows</span>
              </div>
              <div class="pifiles-toolbar-group">
                <button type="button" class="pifiles-btn" id="pifiles-local-mkdir-btn" title="New local folder">+ Folder</button>
                <button type="button" class="pifiles-btn" id="pifiles-local-rename-btn" title="Rename selected">Rename</button>
                <button type="button" class="pifiles-btn" id="pifiles-local-delete-btn" title="Delete selected">Delete</button>
                <button type="button" class="pifiles-btn" id="pifiles-local-reveal-btn" title="Open in Windows Explorer">Explorer</button>
                <button type="button" class="pifiles-btn pifiles-btn-icon" id="pifiles-local-refresh-btn" title="Refresh">&#8635;</button>
              </div>
            </div>

            <div class="pifiles-path-row">
              <select class="pifiles-jump-select" id="pifiles-local-jump-select" aria-label="Local quick jump">
                ${renderLocalJumpOptionsHtml()}
              </select>
              <button type="button" class="pifiles-btn pifiles-btn-icon" id="pifiles-local-up-btn" title="Up one folder">↑</button>
              <input
                type="text"
                id="pifiles-local-path-input"
                class="pifiles-path-input"
                value="${escapeHtml(state.localPath)}"
                placeholder="C:\\Users\\..."
              />
              <input
                type="text"
                id="pifiles-local-filter"
                class="pifiles-search-input"
                value="${escapeHtml(state.localFilter)}"
                placeholder="Filter..."
              />
            </div>
          </div>

          <div class="pifiles-table-wrap">
            <table class="pifiles-table">
              <colgroup>
                <col />
                <col style="width:68px;" />
                <col style="width:102px;" />
                <col style="width:44px;" />
              </colgroup>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Size</th>
                  <th>Modified</th>
                  <th style="text-align:right;">Up</th>
                </tr>
              </thead>
              <tbody id="pifiles-local-tbody">
                ${renderLocalRowsHtml()}
              </tbody>
            </table>
          </div>
        </div>

        <!-- CENTER ACTION BRIDGE -->
        <div class="pifiles-bridge">
          <div class="pifiles-bridge-title" style="font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.06em;">
            Transfer
          </div>
          <button type="button" class="pifiles-bridge-btn upload" id="pifiles-bridge-upload-btn" title="Upload selected local files to remote">
            <span>Upload &rarr;</span>
            <span id="pifiles-upload-count" style="font-size:10px;font-weight:500;opacity:0.85;">Selected</span>
          </button>
          <button type="button" class="pifiles-bridge-btn download" id="pifiles-bridge-download-btn" title="Download selected remote files to local">
            <span>&larr; Download</span>
            <span id="pifiles-download-count" style="font-size:10px;font-weight:500;opacity:0.85;">Selected</span>
          </button>
          <button type="button" class="pifiles-btn pifiles-bridge-sync" id="pifiles-bridge-sync-btn" style="width:100%;margin-top:2px;" title="Refresh both panes">
            &#8635; Sync
          </button>
        </div>

        <!-- RIGHT PANE: Remote Host (SFTP) -->
        <div class="pifiles-pane" id="pifiles-remote-pane">
          <div class="pifiles-pane-header">
            <div class="pifiles-pane-titlebar">
              <div class="pifiles-pane-title" title="${escapeHtml(remoteTitle)}">
                <span>📡 ${escapeHtml(remoteTitle)}</span>
              </div>
              <div class="pifiles-toolbar-group">
                <button type="button" class="pifiles-btn" id="pifiles-remote-mkdir-btn" title="New remote folder">+ Folder</button>
                <button type="button" class="pifiles-btn" id="pifiles-remote-newfile-btn" title="New remote file">+ File</button>
                <button type="button" class="pifiles-btn" id="pifiles-remote-rename-btn" title="Rename selected">Rename</button>
                <button type="button" class="pifiles-btn pifiles-btn-crimson" id="pifiles-remote-upload-btn" title="Upload from computer">+ Upload</button>
                <input type="file" id="pifiles-hidden-file-input" multiple style="display:none;" />
                <button type="button" class="pifiles-btn" id="pifiles-remote-delete-btn" title="Delete selected">Delete</button>
                <button type="button" class="pifiles-btn pifiles-btn-icon" id="pifiles-remote-refresh-btn" title="Refresh">&#8635;</button>
              </div>
            </div>

            <div class="pifiles-path-row">
              <select class="pifiles-jump-select" id="pifiles-remote-jump-select" aria-label="Remote bookmarks">
                ${renderRemoteJumpOptionsHtml()}
              </select>
              <button type="button" class="pifiles-btn pifiles-btn-icon" id="pifiles-remote-up-btn" title="Up one directory">↑</button>
              <input
                type="text"
                id="pifiles-remote-path-input"
                class="pifiles-path-input"
                value="${escapeHtml(state.remotePath)}"
                placeholder="/home/..."
              />
              <input
                type="text"
                id="pifiles-remote-filter"
                class="pifiles-search-input"
                value="${escapeHtml(state.remoteFilter)}"
                placeholder="Filter..."
              />
            </div>
          </div>

          <div class="pifiles-table-wrap">
            <table class="pifiles-table">
              <colgroup>
                <col />
                <col style="width:54px;" />
                <col style="width:68px;" />
                <col style="width:102px;" />
                <col style="width:72px;" />
              </colgroup>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Mode</th>
                  <th>Size</th>
                  <th>Modified</th>
                  <th style="text-align:right;">Actions</th>
                </tr>
              </thead>
              <tbody id="pifiles-remote-tbody">
                ${renderRemoteRowsHtml()}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    bindPaneEvents(container);
    const localTbody = container.querySelector('#pifiles-local-tbody');
    if (localTbody) bindLocalTableEvents(localTbody);
    const remoteTbody = container.querySelector('#pifiles-remote-tbody');
    if (remoteTbody) bindRemoteTableEvents(remoteTbody);
    updateBridgeCounts();
  }

  function bindPaneEvents(container) {
    // Quick-jump dropdowns & Up buttons
    const localJumpSel = container.querySelector('#pifiles-local-jump-select');
    if (localJumpSel) {
      localJumpSel.addEventListener('change', () => {
        const val = localJumpSel.value;
        if (val) {
          loadLocalDir(val);
          localJumpSel.value = '';
        }
      });
    }

    const remoteJumpSel = container.querySelector('#pifiles-remote-jump-select');
    if (remoteJumpSel) {
      remoteJumpSel.addEventListener('change', () => {
        const val = remoteJumpSel.value;
        if (val) {
          loadRemoteDir(val);
        }
      });
    }

    const localUpBtn = container.querySelector('#pifiles-local-up-btn');
    if (localUpBtn) {
      localUpBtn.onclick = () => {
        if (state.localParentPath && state.localParentPath !== state.localPath) {
          loadLocalDir(state.localParentPath);
        }
      };
    }

    const remoteUpBtn = container.querySelector('#pifiles-remote-up-btn');
    if (remoteUpBtn) {
      remoteUpBtn.onclick = () => {
        if (state.remoteParentPath && state.remotePath !== '/') {
          loadRemoteDir(state.remoteParentPath);
        }
      };
    }

    // Path inputs
    const localPathInput = container.querySelector('#pifiles-local-path-input');
    if (localPathInput) {
      localPathInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') loadLocalDir(localPathInput.value.trim());
      });
    }

    const remotePathInput = container.querySelector('#pifiles-remote-path-input');
    if (remotePathInput) {
      remotePathInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') loadRemoteDir(remotePathInput.value.trim());
      });
    }

    // Filter inputs
    const localFilterInput = container.querySelector('#pifiles-local-filter');
    if (localFilterInput) {
      localFilterInput.addEventListener('input', () => {
        state.localFilter = localFilterInput.value;
        const tbody = container.querySelector('#pifiles-local-tbody');
        if (tbody) {
          tbody.innerHTML = renderLocalRowsHtml();
          bindLocalTableEvents(tbody);
        }
      });
    }

    const remoteFilterInput = container.querySelector('#pifiles-remote-filter');
    if (remoteFilterInput) {
      remoteFilterInput.addEventListener('input', () => {
        state.remoteFilter = remoteFilterInput.value;
        const tbody = container.querySelector('#pifiles-remote-tbody');
        if (tbody) {
          tbody.innerHTML = renderRemoteRowsHtml();
          bindRemoteTableEvents(tbody);
        }
      });
    }

    // Local toolbar buttons
    const localMkdirBtn = container.querySelector('#pifiles-local-mkdir-btn');
    if (localMkdirBtn) {
      localMkdirBtn.onclick = () => {
        openPromptModal({
          title: 'Create Local Windows Folder',
          label: `New folder name inside ${state.localPath}:`,
          defaultValue: 'NewFolder',
          onSubmit: async (folderName) => {
            if (!folderName) return;
            const fullPath = joinLocalPath(state.localPath, folderName);
            await apiCall('/api/fs/local/mkdir', { method: 'POST', body: { path: fullPath } });
            toast(`Created local folder ${folderName}`, 'success');
            await loadLocalDir(state.localPath);
          }
        });
      };
    }

    const localRenameBtn = container.querySelector('#pifiles-local-rename-btn');
    if (localRenameBtn) {
      localRenameBtn.onclick = () => {
        const first = Array.from(state.selectedLocal)[0];
        if (!first) {
          toast('Select a local file or folder to rename', 'info');
          return;
        }
        const oldName = first.split(/[\\/]/).pop();
        openPromptModal({
          title: 'Rename Local Item',
          label: `Rename "${oldName}" to:`,
          defaultValue: oldName,
          onSubmit: async (newName) => {
            if (!newName || newName === oldName) return;
            const newPath = joinLocalPath(state.localPath, newName);
            await apiCall('/api/fs/local/rename', {
              method: 'POST',
              body: { oldPath: first, newPath }
            });
            toast(`Renamed to ${newName}`, 'success');
            await loadLocalDir(state.localPath);
          }
        });
      };
    }

    const localDeleteBtn = container.querySelector('#pifiles-local-delete-btn');
    if (localDeleteBtn) {
      localDeleteBtn.onclick = () => {
        const targets = Array.from(state.selectedLocal);
        if (targets.length === 0) {
          toast('Select local file(s) to delete', 'info');
          return;
        }
        const preview = targets.length === 1
          ? targets[0].split(/[\\/]/).pop()
          : `${targets.length} local items`;
        openConfirmModal({
          title: 'Delete Local Item(s)',
          message: `Permanently delete "${preview}" from Windows? This action cannot be undone.`,
          confirmLabel: 'Delete Permanently',
          onConfirm: async () => {
            for (const p of targets) {
              await apiCall('/api/fs/local/delete', { method: 'POST', body: { path: p } });
            }
            toast(`Deleted ${targets.length} local item(s)`, 'info');
            await loadLocalDir(state.localPath);
          }
        });
      };
    }

    const localRevealBtn = container.querySelector('#pifiles-local-reveal-btn');
    if (localRevealBtn) {
      localRevealBtn.onclick = () => {
        const target = Array.from(state.selectedLocal)[0] || state.localPath;
        revealLocalPath(target);
      };
    }

    const localRefreshBtn = container.querySelector('#pifiles-local-refresh-btn');
    if (localRefreshBtn) localRefreshBtn.onclick = () => loadLocalDir(state.localPath);

    // Center Bridge Buttons
    const bridgeUploadBtn = container.querySelector('#pifiles-bridge-upload-btn');
    if (bridgeUploadBtn) {
      bridgeUploadBtn.onclick = () => {
        const items = Array.from(state.selectedLocal);
        runTransfer('upload', items, state.remotePath);
      };
    }

    const bridgeDownloadBtn = container.querySelector('#pifiles-bridge-download-btn');
    if (bridgeDownloadBtn) {
      bridgeDownloadBtn.onclick = () => {
        const items = Array.from(state.selectedRemote);
        runTransfer('download', items, state.localPath);
      };
    }

    const bridgeSyncBtn = container.querySelector('#pifiles-bridge-sync-btn');
    if (bridgeSyncBtn) bridgeSyncBtn.onclick = refreshBoth;

    // Remote toolbar buttons
    const requireSession = () => {
      if (!getSessionId()) {
        toast('Connect to a device first', 'warning');
        return false;
      }
      return true;
    };

    const remoteMkdirBtn = container.querySelector('#pifiles-remote-mkdir-btn');
    if (remoteMkdirBtn) {
      remoteMkdirBtn.onclick = () => {
        if (!requireSession()) return;
        openPromptModal({
          title: 'Create Remote Directory',
          label: `New directory inside ${state.remotePath}:`,
          defaultValue: 'new_folder',
          onSubmit: async (dirName) => {
            if (!dirName) return;
            const fullPath = joinRemotePath(state.remotePath, dirName);
            await apiCall('/api/fs/remote/mkdir', {
              method: 'POST',
              body: { sessionId: getSessionId(), path: fullPath }
            });
            toast(`Created remote folder ${fullPath}`, 'success');
            await loadRemoteDir(state.remotePath);
          }
        });
      };
    }

    const remoteNewFileBtn = container.querySelector('#pifiles-remote-newfile-btn');
    if (remoteNewFileBtn) {
      remoteNewFileBtn.onclick = () => {
        if (!requireSession()) return;
        openPromptModal({
          title: 'Create Remote File',
          label: `File name inside ${state.remotePath}:`,
          defaultValue: 'script.py',
          onSubmit: async (fileName) => {
            if (!fileName) return;
            const fullPath = joinRemotePath(state.remotePath, fileName);
            openRemoteEditor(fullPath, true);
          }
        });
      };
    }

    const remoteRenameBtn = container.querySelector('#pifiles-remote-rename-btn');
    if (remoteRenameBtn) {
      remoteRenameBtn.onclick = () => {
        if (!requireSession()) return;
        const first = Array.from(state.selectedRemote)[0];
        if (!first) {
          toast('Select a remote file or folder to rename', 'info');
          return;
        }
        const oldName = first.split('/').filter(Boolean).pop() || '';
        openPromptModal({
          title: 'Rename Remote Item',
          label: `Rename "${oldName}" to:`,
          defaultValue: oldName,
          onSubmit: async (newName) => {
            if (!newName || newName === oldName) return;
            const newPath = joinRemotePath(state.remotePath, newName);
            await apiCall('/api/fs/remote/rename', {
              method: 'POST',
              body: { sessionId: getSessionId(), oldPath: first, newPath }
            });
            toast(`Renamed remote item to ${newName}`, 'success');
            await loadRemoteDir(state.remotePath);
          }
        });
      };
    }

    const remoteUploadBtn = container.querySelector('#pifiles-remote-upload-btn');
    const hiddenFileInput = container.querySelector('#pifiles-hidden-file-input');
    if (remoteUploadBtn) {
      remoteUploadBtn.onclick = async () => {
        if (!requireSession()) return;
        if (window.piDesktop && typeof window.piDesktop.pickFiles === 'function') {
          try {
            const picked = await window.piDesktop.pickFiles();
            const paths = Array.isArray(picked) ? picked : picked && picked.filePaths ? picked.filePaths : [];
            if (paths.length > 0) {
              await runTransfer('upload', paths, state.remotePath);
              return;
            }
          } catch (_) {
            // fallback to input
          }
        }
        if (hiddenFileInput) hiddenFileInput.click();
      };
    }

    if (hiddenFileInput) {
      hiddenFileInput.onchange = async (e) => {
        if (e.target.files && e.target.files.length > 0) {
          await handleExternalDropToRemote(e.target.files);
          hiddenFileInput.value = '';
        }
      };
    }

    const remoteDeleteBtn = container.querySelector('#pifiles-remote-delete-btn');
    if (remoteDeleteBtn) {
      remoteDeleteBtn.onclick = () => {
        if (!requireSession()) return;
        const targets = Array.from(state.selectedRemote);
        if (targets.length === 0) {
          toast('Select remote item(s) to delete', 'info');
          return;
        }
        const preview = targets.length === 1
          ? targets[0].split('/').filter(Boolean).pop() || targets[0]
          : `${targets.length} remote items`;
        openConfirmModal({
          title: 'Delete Remote Item(s)',
          message: `Permanently delete "${preview}" on the remote host? This action cannot be undone.`,
          confirmLabel: 'Delete Remote',
          onConfirm: async () => {
            for (const p of targets) {
              const matched = state.remoteItems.find((it) => it.path === p);
              await apiCall('/api/fs/remote/delete', {
                method: 'POST',
                body: { sessionId: getSessionId(), path: p, isDirectory: Boolean(matched?.isDirectory) }
              });
            }
            toast(`Deleted ${targets.length} remote item(s)`, 'info');
            await loadRemoteDir(state.remotePath);
          }
        });
      };
    }

    const remoteRefreshBtn = container.querySelector('#pifiles-remote-refresh-btn');
    if (remoteRefreshBtn) remoteRefreshBtn.onclick = () => loadRemoteDir(state.remotePath);

    // DRAG AND DROP ON PANES
    const localPane = container.querySelector('#pifiles-local-pane');
    const remotePane = container.querySelector('#pifiles-remote-pane');

    if (localPane) {
      localPane.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        localPane.classList.add('dropzone-active');
      });
      localPane.addEventListener('dragleave', (e) => {
        if (!localPane.contains(e.relatedTarget)) {
          localPane.classList.remove('dropzone-active');
        }
      });
      localPane.addEventListener('drop', async (e) => {
        e.preventDefault();
        localPane.classList.remove('dropzone-active');
        const raw = e.dataTransfer.getData('application/x-pipulse-drag') || e.dataTransfer.getData('text/plain');
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            if (parsed && parsed.source === 'remote' && Array.isArray(parsed.paths)) {
              await runTransfer('download', parsed.paths, state.localPath);
            }
          } catch (_) {
            // ignore non-json text
          }
        }
      });
    }

    if (remotePane) {
      remotePane.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        remotePane.classList.add('dropzone-active');
      });
      remotePane.addEventListener('dragleave', (e) => {
        if (!remotePane.contains(e.relatedTarget)) {
          remotePane.classList.remove('dropzone-active');
        }
      });
      remotePane.addEventListener('drop', async (e) => {
        e.preventDefault();
        remotePane.classList.remove('dropzone-active');

        // Check internal drag from Local Windows Pane first
        const raw = e.dataTransfer.getData('application/x-pipulse-drag');
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            if (parsed && parsed.source === 'local' && Array.isArray(parsed.paths)) {
              await runTransfer('upload', parsed.paths, state.remotePath);
              return;
            }
          } catch (_) {
            // continue to external file check
          }
        }

        // External Windows File Explorer drop onto Remote Pi Pane
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          await handleExternalDropToRemote(e.dataTransfer.files);
        }
      });
    }
  }

  function bindLocalTableEvents(tbody) {
    const parentRow = tbody.querySelector('[data-local-parent]');
    if (parentRow) {
      parentRow.ondblclick = () => loadLocalDir(parentRow.getAttribute('data-local-parent'));
      parentRow.onclick = () => loadLocalDir(parentRow.getAttribute('data-local-parent'));
    }

    const filtered = getFilteredLocalItems();

    tbody.querySelectorAll('[data-local-path]').forEach((row) => {
      const itemPath = row.getAttribute('data-local-path');
      const idx = parseInt(row.getAttribute('data-local-idx'), 10);
      const isDir = row.getAttribute('data-local-isdir') === '1';

      row.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        if (e.shiftKey && state.lastLocalClickedIdx >= 0) {
          const [start, end] = [
            Math.min(state.lastLocalClickedIdx, idx),
            Math.max(state.lastLocalClickedIdx, idx)
          ];
          if (!e.ctrlKey && !e.metaKey) state.selectedLocal.clear();
          for (let i = start; i <= end; i++) {
            if (filtered[i]) state.selectedLocal.add(filtered[i].path);
          }
        } else if (e.ctrlKey || e.metaKey) {
          if (state.selectedLocal.has(itemPath)) {
            state.selectedLocal.delete(itemPath);
          } else {
            state.selectedLocal.add(itemPath);
          }
          state.lastLocalClickedIdx = idx;
        } else {
          state.selectedLocal.clear();
          state.selectedLocal.add(itemPath);
          state.lastLocalClickedIdx = idx;
        }
        renderLocalPaneOnly();
        updateBridgeCounts();
      });

      row.addEventListener('dblclick', (e) => {
        if (e.target.closest('button')) return;
        if (isDir) {
          loadLocalDir(itemPath);
        } else {
          openLocalEditor(itemPath);
        }
      });

      row.addEventListener('dragstart', (e) => {
        if (!state.selectedLocal.has(itemPath)) {
          state.selectedLocal.clear();
          state.selectedLocal.add(itemPath);
        }
        row.classList.add('dragging');
        const paths = Array.from(state.selectedLocal);
        const payload = JSON.stringify({ source: 'local', paths });
        e.dataTransfer.setData('application/x-pipulse-drag', payload);
        e.dataTransfer.setData('text/plain', payload);
        e.dataTransfer.effectAllowed = 'copy';
      });

      row.addEventListener('dragend', () => {
        row.classList.remove('dragging');
      });
    });

    tbody.querySelectorAll('.pifiles-local-upload-one').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const p = btn.getAttribute('data-path');
        runTransfer('upload', [p], state.remotePath);
      });
    });
  }

  function bindRemoteTableEvents(tbody) {
    const parentRow = tbody.querySelector('[data-remote-parent]');
    if (parentRow) {
      parentRow.ondblclick = () => loadRemoteDir(parentRow.getAttribute('data-remote-parent'));
      parentRow.onclick = () => loadRemoteDir(parentRow.getAttribute('data-remote-parent'));
    }

    const filtered = getFilteredRemoteItems();

    tbody.querySelectorAll('[data-remote-path]').forEach((row) => {
      const itemPath = row.getAttribute('data-remote-path');
      const itemName = row.getAttribute('data-remote-name');
      const idx = parseInt(row.getAttribute('data-remote-idx'), 10);
      const isDir = row.getAttribute('data-remote-isdir') === '1';

      row.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        if (e.shiftKey && state.lastRemoteClickedIdx >= 0) {
          const [start, end] = [
            Math.min(state.lastRemoteClickedIdx, idx),
            Math.max(state.lastRemoteClickedIdx, idx)
          ];
          if (!e.ctrlKey && !e.metaKey) state.selectedRemote.clear();
          for (let i = start; i <= end; i++) {
            if (filtered[i]) state.selectedRemote.add(filtered[i].path);
          }
        } else if (e.ctrlKey || e.metaKey) {
          if (state.selectedRemote.has(itemPath)) {
            state.selectedRemote.delete(itemPath);
          } else {
            state.selectedRemote.add(itemPath);
          }
          state.lastRemoteClickedIdx = idx;
        } else {
          state.selectedRemote.clear();
          state.selectedRemote.add(itemPath);
          state.lastRemoteClickedIdx = idx;
        }
        // Pre-stage file in background if single file selected so native Windows drag-out is instant
        if (!isDir) {
          stageRemoteFileForDrag(itemPath);
        }
        renderRemotePaneOnly();
        updateBridgeCounts();
      });

      row.addEventListener('dblclick', (e) => {
        if (e.target.closest('button')) return;
        if (isDir) {
          loadRemoteDir(itemPath);
        } else {
          openRemoteEditor(itemPath);
        }
      });

      row.addEventListener('dragstart', (e) => {
        if (!state.selectedRemote.has(itemPath)) {
          state.selectedRemote.clear();
          state.selectedRemote.add(itemPath);
        }
        row.classList.add('dragging');
        const paths = Array.from(state.selectedRemote);
        const payload = JSON.stringify({ source: 'remote', paths });
        e.dataTransfer.setData('application/x-pipulse-drag', payload);
        e.dataTransfer.setData('text/plain', payload);
        e.dataTransfer.effectAllowed = 'copy';

        // Support dragging out to External Windows Explorer
        if (!isDir) {
          const dlUrl = `${window.location.origin}/api/fs/remote/download-raw?sessionId=${encodeURIComponent(
            getSessionId()
          )}&path=${encodeURIComponent(itemPath)}`;
          e.dataTransfer.setData('DownloadURL', `application/octet-stream:${itemName}:${dlUrl}`);

          if (window.piDesktop && typeof window.piDesktop.startNativeDrag === 'function') {
            const staged = state.stagedTempPaths.get(itemPath);
            if (staged) {
              try {
                window.piDesktop.startNativeDrag(staged);
              } catch (_) {
                // ignore
              }
            } else {
              stageRemoteFileForDrag(itemPath).then((localTempPath) => {
                if (localTempPath && window.piDesktop && typeof window.piDesktop.startNativeDrag === 'function') {
                  try {
                    window.piDesktop.startNativeDrag(localTempPath);
                  } catch (_) {
                    // ignore
                  }
                }
              });
            }
          }
        }
      });

      row.addEventListener('dragend', () => {
        row.classList.remove('dragging');
      });
    });

    tbody.querySelectorAll('.pifiles-remote-edit-one').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openRemoteEditor(btn.getAttribute('data-path'));
      });
    });

    tbody.querySelectorAll('.pifiles-remote-chmod-one').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = parseInt(btn.getAttribute('data-idx'), 10);
        const item = filtered[idx];
        if (item) openChmodModal(item);
      });
    });

    tbody.querySelectorAll('.pifiles-remote-dl-one').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const p = btn.getAttribute('data-path');
        const isDir = btn.getAttribute('data-isdir') === '1';
        if (e.altKey && !isDir) {
          downloadRemoteFileInBrowser(p);
        } else {
          runTransfer('download', [p], state.localPath);
        }
      });
    });
  }

  function renderModals() {
    let host = document.getElementById('pifiles-modals-host');
    if (!state.editorModal && !state.chmodModal && !state.promptModal && !state.confirmModal) {
      if (host) host.remove();
      return;
    }
    if (!host) {
      host = document.createElement('div');
      host.id = 'pifiles-modals-host';
      document.body.appendChild(host);
    }

    // 1. Local or Remote Code / Config Editor Modal
    if (state.editorModal) {
      const m = state.editorModal;
      const isLocal = m.scope === 'local';
      host.innerHTML = `
        <div class="pifiles-modal-backdrop" id="pifiles-editor-backdrop">
          <div class="pifiles-modal">
            <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:#0b111e;border-bottom:1px solid #1e293b;gap:8px;">
              <div style="display:flex;align-items:center;gap:8px;min-width:0;">
                <span style="font-weight:700;font-size:13.5px;color:#ffffff;white-space:nowrap;">${isLocal ? 'Local File Editor' : 'Remote Code & Config Editor'}</span>
                <code style="background:#060911;padding:3px 8px;border-radius:4px;color:#38bdf8;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(m.path)}">${escapeHtml(m.path)}</code>
              </div>
              <button type="button" class="pifiles-btn" id="pifiles-editor-close">&times; Close</button>
            </div>
            <textarea class="pifiles-code-textarea" id="pifiles-editor-textarea" spellcheck="false">${escapeHtml(m.content)}</textarea>
            <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:#0b111e;gap:10px;flex-wrap:wrap;">
              ${
                isLocal
                  ? `<span style="font-size:11.5px;color:#94a3b8;">Editing local Windows file directly on disk.</span>`
                  : `<label style="display:flex;align-items:center;gap:7px;font-size:12px;color:#cbd5e1;cursor:pointer;">
                      <input type="checkbox" id="pifiles-editor-sudo" ${m.sudo ? 'checked' : ''} />
                      <span>Save with <code>sudo</code> (for <code>/boot/*</code> &amp; <code>/etc/*</code>)</span>
                    </label>`
              }
              <div style="display:flex;gap:8px;margin-left:auto;">
                ${
                  isLocal
                    ? `<button type="button" class="pifiles-btn" id="pifiles-editor-reveal">Explorer</button>`
                    : `<button type="button" class="pifiles-btn" id="pifiles-editor-download-raw">Download Copy</button>`
                }
                <button type="button" class="pifiles-btn pifiles-btn-crimson" id="pifiles-editor-save">
                  ${m.saving ? 'Saving...' : isLocal ? 'Save File' : 'Save to Remote'}
                </button>
              </div>
            </div>
          </div>
        </div>
      `;

      const textarea = host.querySelector('#pifiles-editor-textarea');
      const sudoCb = host.querySelector('#pifiles-editor-sudo');
      const closeEditor = () => {
        state.editorModal = null;
        renderModals();
      };
      host.querySelector('#pifiles-editor-backdrop').onclick = (e) => {
        if (e.target.id === 'pifiles-editor-backdrop') closeEditor();
      };
      host.querySelector('#pifiles-editor-close').onclick = closeEditor;
      const dlBtn = host.querySelector('#pifiles-editor-download-raw');
      if (dlBtn) dlBtn.onclick = () => downloadRemoteFileInBrowser(m.path);
      const revBtn = host.querySelector('#pifiles-editor-reveal');
      if (revBtn) revBtn.onclick = () => revealLocalPath(m.path);
      host.querySelector('#pifiles-editor-save').onclick = async () => {
        const newContent = textarea ? textarea.value : m.content;
        try {
          if (isLocal) {
            await apiCall('/api/fs/local/write', {
              method: 'POST',
              body: { path: m.path, content: newContent }
            });
            toast(`Saved local file ${m.path.split(/[\\/]/).pop()}`, 'success');
            closeEditor();
            await loadLocalDir(state.localPath);
          } else {
            const useSudo = sudoCb ? sudoCb.checked : m.sudo;
            await apiCall('/api/fs/remote/write', {
              method: 'POST',
              body: {
                sessionId: getSessionId(),
                path: m.path,
                content: newContent,
                sudo: useSudo
              }
            });
            toast(`Saved remote file ${m.path}`, 'success');
            closeEditor();
            await loadRemoteDir(state.remotePath);
          }
        } catch (err) {
          toast(`Failed to save file: ${err.message}`, 'error');
        }
      };
      return;
    }

    // 2. Chmod Permissions Matrix Modal
    if (state.chmodModal) {
      const m = state.chmodModal;
      const octal = computeOctalFromBits(m.bits);
      const symbolic = computeSymbolicFromBits(m.bits, m.isDirectory);

      host.innerHTML = `
        <div class="pifiles-modal-backdrop" id="pifiles-chmod-backdrop">
          <div class="pifiles-modal" style="width:min(480px,95vw);">
            <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:#0b111e;border-bottom:1px solid #1e293b;">
              <span style="font-weight:700;font-size:13.5px;color:#ffffff;">Chmod Permissions — ${escapeHtml(m.name)}</span>
              <button type="button" class="pifiles-btn" id="pifiles-chmod-close">&times;</button>
            </div>
            <div style="padding:14px;display:flex;flex-direction:column;gap:12px;">
              <div style="font-size:11.5px;color:#94a3b8;">
                Target: <code style="color:#38bdf8;">${escapeHtml(m.path)}</code>
              </div>
              <div class="pifiles-chmod-grid">
                <div style="font-weight:700;font-size:11.5px;color:#94a3b8;">Scope</div>
                <div style="font-weight:700;font-size:11.5px;color:#cbd5e1;">Read (4)</div>
                <div style="font-weight:700;font-size:11.5px;color:#cbd5e1;">Write (2)</div>
                <div style="font-weight:700;font-size:11.5px;color:#cbd5e1;">Execute (1)</div>

                <div style="font-weight:600;color:#f8fafc;">Owner</div>
                <label><input type="checkbox" data-bit="ur" ${m.bits.ur ? 'checked' : ''} /> r</label>
                <label><input type="checkbox" data-bit="uw" ${m.bits.uw ? 'checked' : ''} /> w</label>
                <label><input type="checkbox" data-bit="ux" ${m.bits.ux ? 'checked' : ''} /> x</label>

                <div style="font-weight:600;color:#f8fafc;">Group</div>
                <label><input type="checkbox" data-bit="gr" ${m.bits.gr ? 'checked' : ''} /> r</label>
                <label><input type="checkbox" data-bit="gw" ${m.bits.gw ? 'checked' : ''} /> w</label>
                <label><input type="checkbox" data-bit="gx" ${m.bits.gx ? 'checked' : ''} /> x</label>

                <div style="font-weight:600;color:#f8fafc;">Others</div>
                <label><input type="checkbox" data-bit="or" ${m.bits.or ? 'checked' : ''} /> r</label>
                <label><input type="checkbox" data-bit="ow" ${m.bits.ow ? 'checked' : ''} /> w</label>
                <label><input type="checkbox" data-bit="ox" ${m.bits.ox ? 'checked' : ''} /> x</label>
              </div>

              <div style="display:flex;align-items:center;justify-content:space-between;background:#060911;padding:10px 12px;border-radius:8px;border:1px solid #1e293b;">
                <div>
                  <span style="font-size:11px;color:#64748b;text-transform:uppercase;">Live Preview:</span>
                  <code style="font-size:14px;font-weight:700;color:#10b981;margin-left:8px;">0${escapeHtml(octal)}</code>
                  <code style="font-size:12.5px;color:#38bdf8;margin-left:8px;">${escapeHtml(symbolic)}</code>
                </div>
                <div style="display:flex;gap:4px;">
                  <button type="button" class="pifiles-btn" data-preset="755">755</button>
                  <button type="button" class="pifiles-btn" data-preset="644">644</button>
                  <button type="button" class="pifiles-btn" data-preset="777">777</button>
                </div>
              </div>

              <div style="display:flex;justify-content:flex-end;gap:8px;">
                <button type="button" class="pifiles-btn" id="pifiles-chmod-cancel">Cancel</button>
                <button type="button" class="pifiles-btn pifiles-btn-crimson" id="pifiles-chmod-apply">Apply chmod ${escapeHtml(octal)}</button>
              </div>
            </div>
          </div>
        </div>
      `;

      host.querySelectorAll('[data-bit]').forEach((cb) => {
        cb.addEventListener('change', () => {
          const bit = cb.getAttribute('data-bit');
          m.bits[bit] = cb.checked;
          renderModals();
        });
      });

      host.querySelectorAll('[data-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const p = btn.getAttribute('data-preset');
          const o = parseInt(p[0], 8);
          const g = parseInt(p[1], 8);
          const u = parseInt(p[2], 8);
          m.bits = {
            ur: Boolean(o & 4),
            uw: Boolean(o & 2),
            ux: Boolean(o & 1),
            gr: Boolean(g & 4),
            gw: Boolean(g & 2),
            gx: Boolean(g & 1),
            or: Boolean(u & 4),
            ow: Boolean(u & 2),
            ox: Boolean(u & 1)
          };
          renderModals();
        });
      });

      const closeFn = () => {
        state.chmodModal = null;
        renderModals();
      };
      host.querySelector('#pifiles-chmod-backdrop').onclick = (e) => {
        if (e.target.id === 'pifiles-chmod-backdrop') closeFn();
      };
      host.querySelector('#pifiles-chmod-close').onclick = closeFn;
      host.querySelector('#pifiles-chmod-cancel').onclick = closeFn;
      host.querySelector('#pifiles-chmod-apply').onclick = async () => {
        try {
          await apiCall('/api/fs/remote/chmod', {
            method: 'POST',
            body: {
              sessionId: getSessionId(),
              path: m.path,
              mode: octal
            }
          });
          toast(`Permissions updated to 0${octal} on ${m.name}`, 'success');
          closeFn();
          await loadRemoteDir(state.remotePath);
        } catch (err) {
          toast(`Chmod failed: ${err.message}`, 'error');
        }
      };
      return;
    }

    // 3. Confirmation Modal (Safe Delete)
    if (state.confirmModal) {
      const c = state.confirmModal;
      host.innerHTML = `
        <div class="pifiles-modal-backdrop" id="pifiles-confirm-backdrop">
          <div class="pifiles-modal" style="width:min(420px,95vw);">
            <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:#0b111e;border-bottom:1px solid #1e293b;">
              <span style="font-weight:700;font-size:13px;color:#ffffff;">${escapeHtml(c.title)}</span>
              <button type="button" class="pifiles-btn" id="pifiles-confirm-close">&times;</button>
            </div>
            <div style="padding:14px;display:flex;flex-direction:column;gap:14px;">
              <div style="font-size:12.5px;color:#cbd5e1;line-height:1.5;">${escapeHtml(c.message)}</div>
              <div style="display:flex;justify-content:flex-end;gap:8px;">
                <button type="button" class="pifiles-btn" id="pifiles-confirm-cancel">Cancel</button>
                <button type="button" class="pifiles-btn pifiles-btn-crimson" id="pifiles-confirm-ok">${escapeHtml(c.confirmLabel || 'Delete')}</button>
              </div>
            </div>
          </div>
        </div>
      `;
      const closeConfirm = () => {
        state.confirmModal = null;
        renderModals();
      };
      host.querySelector('#pifiles-confirm-backdrop').onclick = (e) => {
        if (e.target.id === 'pifiles-confirm-backdrop') closeConfirm();
      };
      host.querySelector('#pifiles-confirm-close').onclick = closeConfirm;
      host.querySelector('#pifiles-confirm-cancel').onclick = closeConfirm;
      host.querySelector('#pifiles-confirm-ok').onclick = async () => {
        const fn = c.onConfirm;
        closeConfirm();
        if (fn) {
          try {
            await fn();
          } catch (err) {
            toast(`Delete failed: ${err.message}`, 'error');
          }
        }
      };
      return;
    }

    // 4. Generic Prompt Modal (New Folder / Rename / New File)
    if (state.promptModal) {
      const p = state.promptModal;
      host.innerHTML = `
        <div class="pifiles-modal-backdrop" id="pifiles-prompt-backdrop">
          <div class="pifiles-modal" style="width:min(420px,95vw);">
            <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:#0b111e;border-bottom:1px solid #1e293b;">
              <span style="font-weight:700;font-size:13px;color:#ffffff;">${escapeHtml(p.title)}</span>
              <button type="button" class="pifiles-btn" id="pifiles-prompt-close">&times;</button>
            </div>
            <form id="pifiles-prompt-form" style="padding:14px;display:flex;flex-direction:column;gap:10px;">
              <label style="font-size:12px;color:#cbd5e1;">${escapeHtml(p.label)}</label>
              <input type="text" id="pifiles-prompt-input" class="pifiles-path-input" value="${escapeHtml(p.defaultValue)}" required />
              <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:4px;">
                <button type="button" class="pifiles-btn" id="pifiles-prompt-cancel">Cancel</button>
                <button type="submit" class="pifiles-btn pifiles-btn-crimson">Confirm</button>
              </div>
            </form>
          </div>
        </div>
      `;
      const inputEl = host.querySelector('#pifiles-prompt-input');
      if (inputEl) {
        inputEl.focus();
        inputEl.select();
      }
      const closePrompt = () => {
        state.promptModal = null;
        renderModals();
      };
      host.querySelector('#pifiles-prompt-backdrop').onclick = (e) => {
        if (e.target.id === 'pifiles-prompt-backdrop') closePrompt();
      };
      host.querySelector('#pifiles-prompt-close').onclick = closePrompt;
      host.querySelector('#pifiles-prompt-cancel').onclick = closePrompt;
      host.querySelector('#pifiles-prompt-form').onsubmit = async (e) => {
        e.preventDefault();
        const val = inputEl ? inputEl.value.trim() : '';
        const cb = p.onSubmit;
        closePrompt();
        if (cb && val) {
          try {
            await cb(val);
          } catch (err) {
            toast(err.message || 'Operation failed', 'error');
          }
        }
      };
    }
  }

  function init() {
    if (state.initialized) return;
    state.initialized = true;
    injectStyles();

    loadLocalDrives();
    loadLocalDir('');
    if (getSessionId()) {
      const sess = window.PiApp?.state?.activeSession;
      const defaultPath = (sess && sess.defaultRemotePath) || '/home/pi';
      state.remotePath = defaultPath;
      loadRemoteDir(defaultPath);
    }

    window.addEventListener('pipulse:session-changed', (e) => {
      const sess = e && e.detail;
      const current = (sess && (sess.sessionId || sess.id)) || '';
      state.lastSessionId = current || null;
      if (!current) {
        state.remoteItems = [];
        state.selectedRemote.clear();
        render();
      } else {
        const nextRemotePath = sess?.defaultRemotePath || (sess?.username === 'root' ? '/root' : `/home/${sess?.username || 'pi'}`);
        state.remotePath = nextRemotePath;
        render();
        loadRemoteDir(nextRemotePath);
      }
    });

    const defaultMount =
      document.getElementById('workspace-files-mount') ||
      document.getElementById('files-full-mount');
    if (defaultMount && !state.mountContainer) {
      mount(defaultMount, defaultMount.id === 'files-full-mount' ? 'full' : 'compact');
    }
  }

  function mount(containerEl, mode) {
    injectStyles();
    const resolved =
      typeof containerEl === 'string' ? document.querySelector(containerEl) : containerEl;
    if (!resolved) return;

    if (state.mountContainer && state.mountContainer !== resolved) {
      state.mountContainer.innerHTML = '';
    }
    state.mountContainer = resolved;
    state.mountMode = mode || (resolved.id === 'files-full-mount' ? 'full' : 'compact');
    render();
  }

  window.PiFiles = {
    init,
    mount,
    refreshBoth,
    openRemoteEditor,
    openLocalEditor,
    openChmodModal
  };
})();
