/**
 * PiPulse Studio — Interactive Multi-Tab SSH Terminal & Quick Command Deck
 * Owns: window.PiTerminal
 */
(function () {
  'use strict';

  const ANSI_FG_MAP = {
    30: '#475569',
    31: '#ef4444',
    32: '#10b981',
    33: '#f59e0b',
    34: '#3b82f6',
    35: '#ec4899',
    36: '#06b6d4',
    37: '#e2e8f0',
    90: '#64748b',
    91: '#f87171',
    92: '#34d399',
    93: '#fbbf24',
    94: '#60a5fa',
    95: '#f472b6',
    96: '#22d3ee',
    97: '#ffffff'
  };

  const ANSI_BG_MAP = {
    40: 'rgba(15, 23, 42, 0.85)',
    41: 'rgba(239, 68, 68, 0.28)',
    42: 'rgba(16, 185, 129, 0.28)',
    43: 'rgba(245, 158, 11, 0.28)',
    44: 'rgba(59, 130, 246, 0.28)',
    45: 'rgba(236, 72, 153, 0.28)',
    46: 'rgba(6, 182, 212, 0.28)',
    47: 'rgba(226, 232, 240, 0.2)'
  };

  const CATEGORIES = [
    'All',
    'System',
    'Thermal & Power',
    'Storage',
    'Network',
    'GPIO',
    'Services',
    'Tailscale Mesh',
    'Kali & NetSec',
    'Custom'
  ];

  // Built-in Tailscale Mesh & Kali NetSec macros (merged client-side when the backend
  // snippet store does not already provide commands in these categories)
  const BUILTIN_MESH_SNIPPETS = [
    { id: 'ts-builtin-status', title: 'Tailscale Status', command: 'tailscale status', category: 'Tailscale Mesh', description: 'List all Tailnet peers, their 100.x.y.z IPs, OS and connection state.', sudo: false },
    { id: 'ts-builtin-netcheck', title: 'Tailscale Netcheck', command: 'tailscale netcheck', category: 'Tailscale Mesh', description: 'Report UDP/NAT traversal, nearest DERP relay region and latency.', sudo: false },
    { id: 'ts-builtin-ip', title: 'Tailscale IPs', command: 'tailscale ip -4 && tailscale ip -6', category: 'Tailscale Mesh', description: 'Show this node\'s Tailscale IPv4 (100.x.y.z) and IPv6 addresses.', sudo: false },
    { id: 'ts-builtin-ping', title: 'Tailscale Ping Kali VM', command: 'tailscale ping -c 3 kali-vm', category: 'Tailscale Mesh', description: 'WireGuard-level ping showing direct P2P vs DERP relay path.', sudo: false },
    { id: 'ts-builtin-ssh', title: 'Enable Tailscale SSH', command: 'tailscale up --ssh', category: 'Tailscale Mesh', description: 'Enable keyless Tailscale SSH on this node (Tailnet ACL auth).', sudo: true },
    { id: 'ts-builtin-iface', title: 'tailscale0 Interface', command: 'ip -br a show tailscale0', category: 'Tailscale Mesh', description: 'Inspect the WireGuard tailscale0 tunnel interface.', sudo: false },
    { id: 'kali-builtin-nmap-fast', title: 'Nmap Fast Scan (localhost)', command: 'nmap -F 127.0.0.1', category: 'Kali & NetSec', description: 'Scan the top 100 TCP ports on the local machine.', sudo: false },
    { id: 'kali-builtin-nmap-sv', title: 'Nmap Service Versions', command: 'nmap -sV 127.0.0.1', category: 'Kali & NetSec', description: 'Probe open ports for service names and version banners.', sudo: false },
    { id: 'kali-builtin-ss', title: 'Listening Sockets', command: 'ss -tulnp', category: 'Kali & NetSec', description: 'List all TCP/UDP listening sockets with owning processes.', sudo: true },
    { id: 'kali-builtin-ipbr', title: 'Brief Interface Table', command: 'ip -br a', category: 'Kali & NetSec', description: 'Compact view of eth0, tun0, tailscale0 and other interfaces.', sudo: false },
    { id: 'kali-builtin-whoami', title: 'Identity & Kernel', command: 'whoami && id && uname -a', category: 'Kali & NetSec', description: 'Confirm current user, groups and kernel build.', sudo: false },
    { id: 'kali-builtin-release', title: 'Kali Release Info', command: 'cat /etc/os-release', category: 'Kali & NetSec', description: 'Show distribution name and rolling release version.', sudo: false }
  ];

  function mergeBuiltinSnippets(list) {
    const base = Array.isArray(list) ? list.slice() : [];
    const haveCats = new Set(base.map((s) => s && s.category));
    const haveIds = new Set(base.map((s) => s && s.id));
    BUILTIN_MESH_SNIPPETS.forEach((s) => {
      if (!haveIds.has(s.id) && !haveCats.has(s.category + '::provided')) {
        // Only inject a built-in when the backend has not already supplied the category
        if (!haveCats.has(s.category) || base.some((b) => b && String(b.id || '').startsWith(s.id.split('-builtin-')[0] + '-builtin-'))) {
          base.push({ ...s });
        }
      }
    });
    return base;
  }

  /**
   * Resolve the active session's OS target (Raspberry Pi / Kali VM / Linux VM) and route (Tailscale / LAN)
   */
  function getSessionContext() {
    const appState = (window.PiApp && window.PiApp.state) || {};
    const s = appState.activeSession || {};
    const t = appState.telemetry || {};
    const sid = String(getSessionId() || '');
    const host = String(s.host || '');
    const ts = (t && t.tailscale) || {};
    const osType =
      s.osType ||
      (s.systemInfo && s.systemInfo.osType) ||
      t.osType ||
      (s.username === 'kali' || /kali/i.test(sid) || /kali/i.test(host) || /kali/i.test(String(s.profileId || ''))
        ? 'kali-linux'
        : 'raspberry-pi');
    const isTailscale = Boolean(
      s.connectionVia === 'tailscale' ||
        (s.systemInfo && s.systemInfo.connectionVia === 'tailscale') ||
        (!s.connectionVia && t.connectionVia === 'tailscale') ||
        host.startsWith('100.') ||
        host.endsWith('.ts.net') ||
        s.authType === 'tailscale-ssh'
    );
    const tailscaleIp =
      s.tailscaleIp ||
      (s.systemInfo && s.systemInfo.tailscaleIp) ||
      ts.ip ||
      (host.startsWith('100.') ? host : '');
    const isKali = osType === 'kali-linux';
    const isVm = osType === 'linux-vm';
    return {
      osType,
      isKali,
      isVm,
      isTailscale,
      tailscaleIp,
      host,
      username: s.username || (isKali ? 'kali' : 'pi'),
      hostname: t.hostname || (isKali ? 'kali-vm' : isVm ? 'linux-vm' : 'raspberrypi'),
      osLabel: isKali ? '🐉 Kali Linux VM' : isVm ? '🐧 Linux VM' : '🍓 Raspberry Pi',
      routeLabel: isTailscale ? `🔗 Tailscale Mesh (${tailscaleIp || '100.x.y.z'})` : '🏠 LAN'
    };
  }

  function shellPrompt() {
    const ctx = getSessionContext();
    return `\x1b[1;32m${ctx.username}@${ctx.hostname}\x1b[0m:\x1b[1;34m~\x1b[0m$ `;
  }

  function renderSessionBadgeHtml() {
    const ctx = getSessionContext();
    return `
      <span class="piterm-sess-chip ${ctx.isKali ? 'kali' : ctx.isVm ? 'vm' : 'pi'}" title="Active shell target: ${escapeHtml(ctx.osType)}">${escapeHtml(ctx.osLabel)}</span>
      <span class="piterm-sess-chip ${ctx.isTailscale ? 'ts' : 'lan'}" title="${ctx.isTailscale ? 'Routed over the Tailscale WireGuard mesh' : 'Routed over the local network'}">${escapeHtml(ctx.routeLabel)}</span>
    `;
  }

  function updateSessionBadge() {
    if (!state.mountContainer) return;
    const el = state.mountContainer.querySelector('#piterm-session-badge');
    if (!el) return;
    const html = renderSessionBadgeHtml();
    if (el.getAttribute('data-sig') !== html) {
      el.setAttribute('data-sig', html);
      el.innerHTML = html;
    }
  }

  const state = {
    initialized: false,
    mountContainer: null,
    mountMode: 'compact', // 'compact' | 'full'
    tabs: [],
    activeTabId: null,
    tabCounter: 0,
    sudoEnabled: false,
    cmdHistory: [
      'vcgencmd measure_temp',
      'pinout',
      'df -h',
      'free -h',
      'ip -br addr',
      'top -bn1 | head -n 20'
    ],
    historyCursor: -1,
    snippets: [],
    selectedCategory: 'All',
    snippetSearch: '',
    activeDeckTab: 'snippets', // 'snippets' | 'history' | 'create'
    execHistory: [],
    liveExecModal: null, // { title, command, sudo, running, stdout, stderr, exitCode, durationMs, timestamp }
    lastKnownSessionId: null,
    wsCheckTimer: null
  };

  function getSessionId() {
    return (
      (window.PiApp && window.PiApp.state && window.PiApp.state.sessionId) ||
      state.lastKnownSessionId ||
      'demo-pi5'
    );
  }

  function toast(msg, type = 'info') {
    if (window.PiApp && typeof window.PiApp.toast === 'function') {
      window.PiApp.toast(msg, type);
    } else {
      console.log(`[PiTerminal ${type}]`, msg);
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

  function sendWs(payload) {
    if (!window.PiApp) return false;
    if (typeof window.PiApp.sendWs === 'function') {
      window.PiApp.sendWs(payload);
      return true;
    }
    if (typeof window.PiApp.wsSend === 'function') {
      window.PiApp.wsSend(payload);
      return true;
    }
    const ws = (window.PiApp.state && window.PiApp.state.ws) || window.PiApp.ws;
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }

  function isWsOpen() {
    if (!window.PiApp) return false;
    const ws = (window.PiApp.state && window.PiApp.state.ws) || window.PiApp.ws;
    return Boolean(ws && ws.readyState === 1);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /**
   * Process raw terminal stream chunk into a tab's line buffer, supporting:
   * - \x1b[2J or \x1bc (clear screen)
   * - \r (carriage return to start of line)
   * - \n (line feed)
   * - \b or \x7f (backspace)
   * - OSC sequences \x1b]...\x07 / \x1b]...\x1b\\ (stripped)
   */
  function appendRawToTab(tab, rawChunk) {
    if (!rawChunk) return;
    let text = String(rawChunk);

    // Strip OSC window title sequences like \x1b]0;pi@raspberrypi: ~\x07
    text = text.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '');
    // Strip bracketed paste mode & cursor visibility sequences
    text = text.replace(/\x1b\[\?[0-9;]*[a-zA-Z]/g, '');

    // Check clear screen sequences: \x1b[2J or \x1bc or \x1b[H\x1b[2J
    if (/\x1b\[2J|\x1bc/.test(text)) {
      const parts = text.split(/\x1b\[2J|\x1bc/);
      tab.lines = [''];
      tab.rawLog = '';
      text = parts[parts.length - 1].replace(/^\x1b\[[0-9;]*H/, '');
    }

    // Strip cursor positioning sequences like \x1b[H, \x1b[1;1H, \x1b[K
    text = text.replace(/\x1b\[[0-9;]*[ABCDEFGHJKSTf]/g, '');

    tab.rawLog += text.replace(/\x1b\[[0-9;]*m/g, '');
    if (tab.rawLog.length > 120000) {
      tab.rawLog = tab.rawLog.slice(-100000);
    }

    if (!tab.lines || tab.lines.length === 0) {
      tab.lines = [''];
    }

    let i = 0;
    while (i < text.length) {
      const ch = text[i];
      if (ch === '\r') {
        if (text[i + 1] === '\n') {
          tab.lines.push('');
          i += 2;
          continue;
        } else {
          // Standalone \r marks pending overwrite on next printable char
          tab.pendingCr = true;
          i++;
          continue;
        }
      } else if (ch === '\n') {
        tab.pendingCr = false;
        tab.lines.push('');
        i++;
        continue;
      } else if (ch === '\b' || ch === '\x7f') {
        const lastIdx = tab.lines.length - 1;
        if (tab.lines[lastIdx].length > 0) {
          tab.lines[lastIdx] = tab.lines[lastIdx].slice(0, -1);
        }
        i++;
        continue;
      } else {
        if (tab.pendingCr) {
          tab.lines[tab.lines.length - 1] = '';
          tab.pendingCr = false;
        }
        tab.lines[tab.lines.length - 1] += ch;
        i++;
      }
    }

    if (tab.lines.length > 600) {
      tab.lines = tab.lines.slice(-500);
    }
  }

  /**
   * Convert a line containing ANSI SGR codes (\x1b[...m) into styled HTML spans
   */
  function renderAnsiLineToHtml(line) {
    if (!line) return '';
    let fg = null;
    let bg = null;
    let bold = false;
    let dim = false;

    const regex = /\x1b\[([0-9;]*)m/g;
    let lastIndex = 0;
    let html = '';
    let match;

    function pushSegment(seg) {
      if (!seg) return;
      const escaped = escapeHtml(seg);
      if (!fg && !bg && !bold && !dim) {
        html += escaped;
        return;
      }
      const styles = [];
      if (fg) styles.push(`color:${fg}`);
      if (bg) styles.push(`background:${bg}`);
      if (bold) styles.push('font-weight:700');
      if (dim) styles.push('opacity:0.7');
      html += `<span style="${styles.join(';')}">${escaped}</span>`;
    }

    while ((match = regex.exec(line)) !== null) {
      if (match.index > lastIndex) {
        pushSegment(line.slice(lastIndex, match.index));
      }
      lastIndex = regex.lastIndex;

      const rawCodes = match[1];
      const codes = rawCodes === '' ? [0] : rawCodes.split(';').map((n) => parseInt(n, 10));
      for (let k = 0; k < codes.length; k++) {
        const c = Number.isNaN(codes[k]) ? 0 : codes[k];
        if (c === 0) {
          fg = null;
          bg = null;
          bold = false;
          dim = false;
        } else if (c === 1) {
          bold = true;
        } else if (c === 2) {
          dim = true;
        } else if (c === 22) {
          bold = false;
          dim = false;
        } else if (c === 39) {
          fg = null;
        } else if (c === 49) {
          bg = null;
        } else if (ANSI_FG_MAP[c]) {
          fg = ANSI_FG_MAP[c];
        } else if (ANSI_BG_MAP[c]) {
          bg = ANSI_BG_MAP[c];
        } else if (c === 38 && codes[k + 1] === 5 && typeof codes[k + 2] === 'number') {
          const n = codes[k + 2];
          fg = n < 8 ? ANSI_FG_MAP[30 + n] : n < 16 ? ANSI_FG_MAP[90 + (n - 8)] : '#38bdf8';
          k += 2;
        }
      }
    }

    if (lastIndex < line.length) {
      pushSegment(line.slice(lastIndex));
    }

    return html;
  }

  function renderTabHtml(tab) {
    if (!tab || !tab.lines) return '';
    return tab.lines.map((line) => renderAnsiLineToHtml(line)).join('\n');
  }

  function createTerminalTab(customTitle) {
    state.tabCounter += 1;
    const num = state.tabCounter;
    const termId = `term-${num}-${Date.now().toString(36)}`;
    const sessionId = getSessionId();
    const tab = {
      id: termId,
      title: customTitle || `Session ${num}`,
      sessionId,
      openedOnServer: false,
      connected: false,
      lines: [
        `\x1b[1;36mPiPulse Studio Interactive SSH Shell\x1b[0m \x1b[90m[${termId}]\x1b[0m`,
        `\x1b[90mConnecting to Raspberry Pi session (${sessionId})...\x1b[0m`,
        ''
      ],
      rawLog: `PiPulse Studio Interactive SSH Shell [${termId}]\n`,
      pendingCr: false,
      inputBuffer: ''
    };
    state.tabs.push(tab);
    state.activeTabId = tab.id;
    openTabOnServer(tab);
    render();
    return tab;
  }

  function openTabOnServer(tab) {
    if (!tab) return;
    tab.sessionId = getSessionId();
    const sent = sendWs({
      type: 'term:open',
      termId: tab.id,
      sessionId: tab.sessionId,
      cols: 100,
      rows: 28
    });
    if (sent) {
      tab.openedOnServer = true;
      tab.connected = true;
    }
  }

  function getActiveTab() {
    let tab = state.tabs.find((t) => t.id === state.activeTabId);
    if (!tab && state.tabs.length > 0) {
      tab = state.tabs[0];
      state.activeTabId = tab.id;
    }
    if (!tab) {
      tab = createTerminalTab('Session 1');
    }
    return tab;
  }

  function updateTerminalViewportOnly() {
    if (!state.mountContainer) return;
    const viewport = state.mountContainer.querySelector('#piterm-viewport-pre');
    const tab = getActiveTab();
    if (viewport && tab) {
      viewport.innerHTML =
        renderTabHtml(tab) +
        (tab.inputBuffer
          ? `<span class="piterm-local-echo">${escapeHtml(tab.inputBuffer)}</span>`
          : '') +
        '<span class="piterm-cursor">▋</span>';
      const scroller = state.mountContainer.querySelector('#piterm-viewport');
      if (scroller) {
        scroller.scrollTop = scroller.scrollHeight;
      }
    }
  }

  async function sendInputToActiveTab(data, echoIfFallback = false) {
    const tab = getActiveTab();
    if (!tab) return;

    if (!tab.openedOnServer && isWsOpen()) {
      openTabOnServer(tab);
    }

    const sent = sendWs({
      type: 'term:input',
      termId: tab.id,
      sessionId: getSessionId(),
      data
    });

    if (!sent && echoIfFallback) {
      // Fallback if WebSocket is still initializing: execute via REST /api/exec
      const cleanCmd = String(data).trim();
      if (!cleanCmd || cleanCmd === '\x03') return;
      appendRawToTab(tab, `\r\n\x1b[1;32mpi@raspberrypi\x1b[0m:\x1b[1;34m~\x1b[0m$ ${cleanCmd}\r\n`);
      updateTerminalViewportOnly();
      if (cleanCmd === 'clear') {
        tab.lines = [''];
        tab.rawLog = '';
        updateTerminalViewportOnly();
        return;
      }
      try {
        const res = await apiCall('/api/exec', {
          method: 'POST',
          body: { sessionId: getSessionId(), command: cleanCmd, sudo: false }
        });
        if (res.stdout) appendRawToTab(tab, res.stdout.endsWith('\n') ? res.stdout : res.stdout + '\n');
        if (res.stderr) appendRawToTab(tab, `\x1b[31m${res.stderr}\x1b[0m\n`);
        appendRawToTab(tab, `\x1b[1;32mpi@raspberrypi\x1b[0m:\x1b[1;34m~\x1b[0m$ `);
        updateTerminalViewportOnly();
      } catch (err) {
        appendRawToTab(tab, `\x1b[31mError: ${err.message}\x1b[0m\r\n`);
        updateTerminalViewportOnly();
      }
    }
  }

  function runCommandInTerminal(cmd) {
    if (!cmd) return;
    const tab = getActiveTab();
    const rawCmd = String(cmd).trim();
    if (!rawCmd) return;

    const finalCmd =
      state.sudoEnabled && !rawCmd.startsWith('sudo ') ? `sudo ${rawCmd}` : rawCmd;

    if (state.cmdHistory[0] !== finalCmd) {
      state.cmdHistory.unshift(finalCmd);
      if (state.cmdHistory.length > 100) state.cmdHistory.pop();
    }
    state.historyCursor = -1;

    if (finalCmd === 'clear') {
      tab.lines = [''];
      tab.rawLog = '';
      updateTerminalViewportOnly();
    }

    sendInputToActiveTab(finalCmd + '\n', true);
  }

  async function executeQuickCommand(command, sudo = false, title = '') {
    const cleanCmd = String(command || '').trim();
    if (!cleanCmd) return;

    state.liveExecModal = {
      title: title || cleanCmd,
      command: cleanCmd,
      sudo: Boolean(sudo),
      running: true,
      stdout: '',
      stderr: '',
      exitCode: null,
      durationMs: null,
      timestamp: new Date().toLocaleTimeString()
    };
    renderLiveExecModal();

    const started = performance.now();
    try {
      const res = await apiCall('/api/exec', {
        method: 'POST',
        body: {
          sessionId: getSessionId(),
          command: cleanCmd,
          sudo: Boolean(sudo)
        }
      });
      const elapsed = Math.round(performance.now() - started);
      state.liveExecModal.running = false;
      state.liveExecModal.stdout = res.stdout || '';
      state.liveExecModal.stderr = res.stderr || '';
      state.liveExecModal.exitCode = typeof res.exitCode === 'number' ? res.exitCode : 0;
      state.liveExecModal.durationMs = typeof res.durationMs === 'number' ? res.durationMs : elapsed;
      renderLiveExecModal();
      loadHistory();
    } catch (err) {
      state.liveExecModal.running = false;
      state.liveExecModal.stderr = err.message || 'Command execution failed';
      state.liveExecModal.exitCode = 1;
      state.liveExecModal.durationMs = Math.round(performance.now() - started);
      renderLiveExecModal();
      toast(`Execution failed: ${err.message}`, 'error');
    }
  }

  async function refreshSnippets() {
    try {
      const res = await apiCall('/api/snippets');
      const rawList = Array.isArray(res) ? res : res.snippets || [];
      const list = mergeBuiltinSnippets(rawList);
      state.snippets = list;
      if (window.PiApp && window.PiApp.state) {
        window.PiApp.state.snippets = list;
      }
      renderDeckAreaOnly();
      return list;
    } catch (err) {
      const fallback =
        window.PiApp && window.PiApp.state && Array.isArray(window.PiApp.state.snippets)
          ? window.PiApp.state.snippets
          : [];
      state.snippets = mergeBuiltinSnippets(fallback);
      renderDeckAreaOnly();
      return state.snippets;
    }
  }

  async function loadHistory() {
    try {
      const res = await apiCall('/api/history');
      state.execHistory = Array.isArray(res) ? res : res.history || [];
      if (state.activeDeckTab === 'history') {
        renderDeckAreaOnly();
      }
    } catch (_) {
      // ignore
    }
  }

  function exportActiveTranscript() {
    const tab = getActiveTab();
    if (!tab) return;
    const content =
      `# PiPulse Studio Terminal Transcript — ${tab.title}\n` +
      `# Exported: ${new Date().toISOString()}\n` +
      `# Session: ${getSessionId()}\n` +
      `================================================================\n\n` +
      (tab.rawLog || tab.lines.join('\n').replace(/\x1b\[[0-9;]*m/g, ''));

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pipulse-${tab.title.toLowerCase().replace(/\s+/g, '-')}-${Date.now()}.log`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast(`Exported session transcript (.log)`, 'success');
  }

  async function copyActiveTranscript() {
    const tab = getActiveTab();
    if (!tab) return;
    const plain = (tab.rawLog || tab.lines.join('\n')).replace(/\x1b\[[0-9;]*m/g, '');
    try {
      await navigator.clipboard.writeText(plain);
      toast('Terminal output copied to clipboard', 'success');
    } catch (_) {
      toast('Clipboard copy not available', 'warning');
    }
  }

  function injectStyles() {
    if (document.getElementById('piterm-scoped-styles')) return;
    const style = document.createElement('style');
    style.id = 'piterm-scoped-styles';
    style.textContent = `
      .piterm-root {
        display: flex;
        flex-direction: column;
        width: 100%;
        height: 100%;
        min-height: 0;
        color: #e2e8f0;
        font-family: 'Inter', 'Segoe UI', system-ui, sans-serif;
        gap: 10px;
      }
      .piterm-root.piterm-mode-full {
        display: grid;
        grid-template-columns: minmax(480px, 1.35fr) minmax(360px, 1fr);
        gap: 12px;
        height: 100%;
        min-height: 0;
      }
      @media (max-width: 1100px) {
        .piterm-root.piterm-mode-full {
          grid-template-columns: 1fr;
        }
      }
      .piterm-shell-card, .piterm-deck-card {
        display: flex;
        flex-direction: column;
        background: #111827;
        border: 1px solid #1e293b;
        border-radius: 10px;
        overflow: hidden;
        min-height: 0;
        height: 100%;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.32);
      }
      .piterm-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        background: #0b111e;
        border-bottom: 1px solid #1e293b;
        padding: 6px 10px;
        gap: 8px;
        flex-shrink: 0;
        flex-wrap: wrap;
      }
      .piterm-tabs {
        display: flex;
        align-items: center;
        gap: 4px;
        overflow-x: auto;
        max-width: 65%;
      }
      .piterm-tab {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 5px 10px;
        border-radius: 6px;
        font-size: 12px;
        font-weight: 600;
        color: #94a3b8;
        background: #111827;
        border: 1px solid #1e293b;
        cursor: pointer;
        transition: all 120ms ease;
        user-select: none;
        white-space: nowrap;
      }
      .piterm-tab:hover {
        color: #f8fafc;
        border-color: #334155;
      }
      .piterm-tab.active {
        color: #ffffff;
        background: rgba(255, 42, 109, 0.14);
        border-color: #ff2a6d;
      }
      .piterm-tab-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #10b981;
        box-shadow: 0 0 6px #10b981;
      }
      .piterm-tab-close {
        font-size: 13px;
        line-height: 1;
        color: #64748b;
        padding: 0 2px;
        border-radius: 4px;
      }
      .piterm-tab-close:hover {
        color: #ff2a6d;
        background: rgba(255, 42, 109, 0.15);
      }
      .piterm-btn {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 4px 9px;
        border-radius: 6px;
        font-size: 11.5px;
        font-weight: 600;
        color: #cbd5e1;
        background: #1e293b;
        border: 1px solid #334155;
        cursor: pointer;
        transition: all 120ms ease;
        white-space: nowrap;
      }
      .piterm-btn:hover {
        color: #ffffff;
        background: #334155;
        border-color: #475569;
      }
      .piterm-btn-primary {
        background: #ff2a6d;
        border-color: #ff2a6d;
        color: #ffffff;
      }
      .piterm-btn-primary:hover {
        background: #e11d48;
        border-color: #e11d48;
      }
      .piterm-btn-emerald {
        background: rgba(16, 185, 129, 0.16);
        border-color: rgba(16, 185, 129, 0.45);
        color: #34d399;
      }
      .piterm-btn-emerald:hover {
        background: rgba(16, 185, 129, 0.28);
        color: #ffffff;
      }
      .piterm-viewport {
        flex: 1;
        min-height: 120px;
        background: #060911;
        padding: 10px 12px;
        overflow-y: auto;
        overflow-x: auto;
        font-family: 'Cascadia Code', 'Consolas', 'JetBrains Mono', monospace;
        font-size: 12.5px;
        line-height: 1.48;
        color: #e2e8f0;
        outline: none;
        cursor: text;
        position: relative;
      }
      .piterm-viewport:focus {
        box-shadow: inset 0 0 0 1px rgba(6, 182, 212, 0.45);
      }
      .piterm-viewport pre {
        margin: 0;
        font-family: inherit;
        font-size: inherit;
        line-height: inherit;
        white-space: pre-wrap;
        word-break: break-word;
      }
      .piterm-cursor {
        display: inline-block;
        color: #ff2a6d;
        animation: piterm-blink 1s steps(2, start) infinite;
        margin-left: 1px;
      }
      .piterm-local-echo {
        color: #38bdf8;
      }
      @keyframes piterm-blink {
        to { visibility: hidden; }
      }
      .piterm-powerbar {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 8px 10px;
        background: #0b111e;
        border-top: 1px solid #1e293b;
        flex-shrink: 0;
      }
      .piterm-input-row {
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .piterm-sudo-toggle {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 5px 8px;
        border-radius: 6px;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.03em;
        cursor: pointer;
        border: 1px solid #334155;
        background: #111827;
        color: #94a3b8;
        user-select: none;
        transition: all 120ms ease;
      }
      .piterm-sudo-toggle.active {
        background: rgba(255, 42, 109, 0.18);
        border-color: #ff2a6d;
        color: #ff2a6d;
      }
      .piterm-cmd-input {
        flex: 1;
        background: #060911;
        border: 1px solid #1e293b;
        border-radius: 6px;
        padding: 6px 10px;
        color: #f8fafc;
        font-family: 'Cascadia Code', 'Consolas', monospace;
        font-size: 12.5px;
        outline: none;
      }
      .piterm-cmd-input:focus {
        border-color: #06b6d4;
      }
      .piterm-quick-pills {
        display: flex;
        align-items: center;
        gap: 5px;
        flex-wrap: wrap;
      }
      .piterm-pill-label {
        font-size: 10.5px;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: #64748b;
        font-weight: 700;
        margin-right: 2px;
      }
      .piterm-qpill {
        padding: 2px 8px;
        border-radius: 999px;
        font-size: 11px;
        font-family: 'Cascadia Code', 'Consolas', monospace;
        background: #111827;
        border: 1px solid #1e293b;
        color: #38bdf8;
        cursor: pointer;
        transition: all 120ms ease;
      }
      .piterm-qpill:hover {
        background: rgba(6, 182, 212, 0.15);
        border-color: #06b6d4;
        color: #ffffff;
      }
      .piterm-qpill.danger {
        color: #fb7185;
      }
      .piterm-qpill.danger:hover {
        background: rgba(255, 42, 109, 0.16);
        border-color: #ff2a6d;
      }
      .piterm-qpill.ts {
        color: #38bdf8;
        border-color: rgba(59, 130, 246, 0.45);
        background: rgba(59, 130, 246, 0.12);
      }
      .piterm-qpill.ts:hover {
        background: rgba(59, 130, 246, 0.25);
        border-color: #3b82f6;
        color: #ffffff;
      }
      .piterm-qpill.kali {
        color: #c084fc;
        border-color: rgba(139, 92, 246, 0.45);
        background: rgba(139, 92, 246, 0.12);
      }
      .piterm-qpill.kali:hover {
        background: rgba(139, 92, 246, 0.25);
        border-color: #8b5cf6;
        color: #ffffff;
      }
      .piterm-sess-chip {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 3px 8px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 700;
        border: 1px solid #334155;
        background: #111827;
        color: #e2e8f0;
        white-space: nowrap;
      }
      .piterm-sess-chip.pi {
        background: rgba(255, 42, 109, 0.15);
        border-color: rgba(255, 42, 109, 0.45);
        color: #fda4af;
      }
      .piterm-sess-chip.kali {
        background: rgba(139, 92, 246, 0.18);
        border-color: rgba(139, 92, 246, 0.5);
        color: #d8b4fe;
      }
      .piterm-sess-chip.vm {
        background: rgba(16, 185, 129, 0.15);
        border-color: rgba(16, 185, 129, 0.4);
        color: #6ee7b7;
      }
      .piterm-sess-chip.ts {
        background: rgba(6, 182, 212, 0.16);
        border-color: rgba(6, 182, 212, 0.45);
        color: #67e8f9;
      }
      .piterm-sess-chip.lan {
        background: rgba(148, 163, 184, 0.14);
        border-color: rgba(148, 163, 184, 0.35);
        color: #cbd5e1;
      }
      /* Quick Command Deck (Right Pane in full mode) */
      .piterm-deck-body {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        padding: 10px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .piterm-cat-bar {
        display: flex;
        gap: 5px;
        flex-wrap: wrap;
      }
      .piterm-cat-btn {
        padding: 4px 9px;
        border-radius: 6px;
        font-size: 11px;
        font-weight: 600;
        background: #0b111e;
        border: 1px solid #1e293b;
        color: #94a3b8;
        cursor: pointer;
        transition: all 120ms ease;
      }
      .piterm-cat-btn.active {
        background: rgba(6, 182, 212, 0.16);
        border-color: #06b6d4;
        color: #22d3ee;
      }
      .piterm-snippets-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
        gap: 8px;
      }
      .piterm-snippet-card {
        background: #0b111e;
        border: 1px solid #1e293b;
        border-radius: 8px;
        padding: 9px 10px;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 6px;
        cursor: pointer;
        transition: all 120ms ease;
      }
      .piterm-snippet-card:hover {
        border-color: #ff2a6d;
        transform: translateY(-1px);
        box-shadow: 0 4px 12px rgba(255, 42, 109, 0.12);
      }
      .piterm-snippet-top {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 6px;
      }
      .piterm-snippet-title {
        font-size: 12.5px;
        font-weight: 700;
        color: #f8fafc;
      }
      .piterm-badge {
        font-size: 10px;
        font-weight: 700;
        padding: 1px 6px;
        border-radius: 4px;
        background: rgba(6, 182, 212, 0.14);
        color: #22d3ee;
        border: 1px solid rgba(6, 182, 212, 0.3);
        white-space: nowrap;
      }
      .piterm-badge.sudo {
        background: rgba(255, 42, 109, 0.14);
        color: #fb7185;
        border-color: rgba(255, 42, 109, 0.35);
      }
      .piterm-snippet-cmd {
        font-family: 'Cascadia Code', 'Consolas', monospace;
        font-size: 11px;
        color: #10b981;
        background: #060911;
        padding: 4px 6px;
        border-radius: 4px;
        border: 1px solid #1e293b;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .piterm-snippet-desc {
        font-size: 11px;
        color: #94a3b8;
        line-height: 1.35;
      }
      .piterm-snippet-actions {
        display: flex;
        align-items: center;
        justify-content: flex-end;
        gap: 5px;
        margin-top: 2px;
      }
      .piterm-form-group {
        display: flex;
        flex-direction: column;
        gap: 4px;
        margin-bottom: 8px;
      }
      .piterm-form-group label {
        font-size: 11.5px;
        font-weight: 600;
        color: #cbd5e1;
      }
      .piterm-input, .piterm-select {
        background: #060911;
        border: 1px solid #1e293b;
        border-radius: 6px;
        padding: 6px 9px;
        color: #f8fafc;
        font-size: 12px;
        outline: none;
      }
      .piterm-input:focus, .piterm-select:focus {
        border-color: #06b6d4;
      }
      /* Live Execution Output Modal */
      .piterm-exec-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(5, 8, 15, 0.76);
        backdrop-filter: blur(4px);
        z-index: 9500;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 20px;
      }
      .piterm-exec-modal {
        width: min(740px, 95vw);
        max-height: 82vh;
        background: #111827;
        border: 1px solid #334155;
        border-radius: 12px;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        box-shadow: 0 20px 50px rgba(0, 0, 0, 0.65);
      }
      .piterm-exec-body {
        padding: 12px 14px;
        overflow-y: auto;
        font-family: 'Cascadia Code', 'Consolas', monospace;
        font-size: 12px;
        background: #060911;
        color: #e2e8f0;
        white-space: pre-wrap;
        min-height: 140px;
        max-height: 55vh;
      }
    `;
    document.head.appendChild(style);
  }

  function renderDeckContentHtml() {
    if (state.activeDeckTab === 'create') {
      return `
        <form id="piterm-create-snippet-form" style="background:#0b111e;border:1px solid #1e293b;border-radius:8px;padding:12px;">
          <div style="font-size:13px;font-weight:700;color:#f8fafc;margin-bottom:10px;">New Custom Command / Macro</div>
          <div class="piterm-form-group">
            <label>Macro Title *</label>
            <input type="text" name="title" class="piterm-input" placeholder="e.g. Check Pi 5 PMIC Voltages" required />
          </div>
          <div class="piterm-form-group">
            <label>Shell Command *</label>
            <input type="text" name="command" class="piterm-input" style="font-family:monospace;" placeholder="e.g. vcgencmd pmic_read_adc" required />
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <div class="piterm-form-group">
              <label>Category</label>
              <select name="category" class="piterm-select">
                ${CATEGORIES.filter((c) => c !== 'All')
                  .map((c) => `<option value="${escapeHtml(c)}" ${c === 'Custom' ? 'selected' : ''}>${escapeHtml(c)}</option>`)
                  .join('')}
              </select>
            </div>
            <div class="piterm-form-group" style="justify-content:flex-end;">
              <label style="display:flex;align-items:center;gap:6px;cursor:pointer;padding:6px 0;">
                <input type="checkbox" name="sudo" />
                <span>Execute with <code>sudo</code></span>
              </label>
            </div>
          </div>
          <div class="piterm-form-group">
            <label>Description</label>
            <input type="text" name="description" class="piterm-input" placeholder="What does this command inspect or configure?" />
          </div>
          <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px;">
            <button type="button" class="piterm-btn" id="piterm-cancel-create">Cancel</button>
            <button type="submit" class="piterm-btn piterm-btn-primary">Save Command Macro</button>
          </div>
        </form>
      `;
    }

    if (state.activeDeckTab === 'history') {
      const items = state.execHistory || [];
      return `
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px;">
          <span style="font-size:12px;color:#94a3b8;">Recent Command Executions (${items.length})</span>
          <button type="button" class="piterm-btn" id="piterm-clear-history-btn">Clear History</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;">
          ${
            items.length === 0
              ? `<div style="padding:20px;text-align:center;color:#64748b;font-size:12px;">No command history recorded yet. Click any command card or run a command to log it.</div>`
              : items
                  .map(
                    (h) => `
                <div style="background:#0b111e;border:1px solid #1e293b;border-radius:8px;padding:8px 10px;display:flex;flex-direction:column;gap:4px;">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                    <code style="color:#10b981;font-size:11.5px;font-weight:600;">${escapeHtml(h.command)}</code>
                    <div style="display:flex;align-items:center;gap:5px;">
                      <span class="piterm-badge" style="color:${h.exitCode === 0 ? '#10b981' : '#ef4444'}">EXIT ${h.exitCode ?? 0}</span>
                      <span class="piterm-badge">${h.durationMs ?? 0} ms</span>
                      <button type="button" class="piterm-btn piterm-rerun-history" data-cmd="${escapeHtml(h.command)}">Re-run</button>
                    </div>
                  </div>
                  ${
                    h.stdoutPreview
                      ? `<div style="font-family:monospace;font-size:11px;color:#94a3b8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(h.stdoutPreview)}</div>`
                      : ''
                  }
                </div>
              `
                  )
                  .join('')
          }
        </div>
      `;
    }

    // Default: Snippets Deck
    const q = state.snippetSearch.trim().toLowerCase();
    const filtered = (state.snippets || []).filter((s) => {
      if (state.selectedCategory !== 'All' && s.category !== state.selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        String(s.title || '').toLowerCase().includes(q) ||
        String(s.command || '').toLowerCase().includes(q) ||
        String(s.description || '').toLowerCase().includes(q)
      );
    });

    return `
      <div style="display:flex;align-items:center;gap:6px;">
        <input type="text" id="piterm-snippet-search" class="piterm-input" style="flex:1;" placeholder="Search Pi commands (e.g. temp, gpio, disk, service)..." value="${escapeHtml(state.snippetSearch)}" />
      </div>
      <div class="piterm-cat-bar">
        ${CATEGORIES.map(
          (cat) => `
          <button type="button" class="piterm-cat-btn ${state.selectedCategory === cat ? 'active' : ''}" data-cat="${escapeHtml(cat)}">
            ${escapeHtml(cat)}
          </button>
        `
        ).join('')}
      </div>
      <div class="piterm-snippets-grid">
        ${
          filtered.length === 0
            ? `<div style="grid-column:1/-1;padding:18px;text-align:center;color:#64748b;font-size:12px;">No matching command macros found.</div>`
            : filtered
                .map(
                  (s) => `
              <div class="piterm-snippet-card" data-snippet-id="${escapeHtml(s.id)}" data-cmd="${escapeHtml(s.command)}" data-sudo="${s.sudo ? '1' : '0'}" data-title="${escapeHtml(s.title)}">
                <div>
                  <div class="piterm-snippet-top">
                    <span class="piterm-snippet-title">${escapeHtml(s.title)}</span>
                    <div style="display:flex;gap:4px;">
                      ${s.sudo ? '<span class="piterm-badge sudo">SUDO</span>' : ''}
                      <span class="piterm-badge">${escapeHtml(s.category || 'System')}</span>
                    </div>
                  </div>
                  <div class="piterm-snippet-cmd" style="margin-top:5px;" title="${escapeHtml(s.command)}">${escapeHtml(s.command)}</div>
                  ${s.description ? `<div class="piterm-snippet-desc" style="margin-top:4px;">${escapeHtml(s.description)}</div>` : ''}
                </div>
                <div class="piterm-snippet-actions">
                  <button type="button" class="piterm-btn piterm-snippet-to-shell" data-cmd="${escapeHtml(s.command)}" title="Send into interactive SSH shell">&gt;_ Shell</button>
                  <button type="button" class="piterm-btn piterm-btn-emerald piterm-snippet-exec" data-cmd="${escapeHtml(s.command)}" data-sudo="${s.sudo ? '1' : '0'}" data-title="${escapeHtml(s.title)}">&#9654; Run</button>
                  ${
                    s.category === 'Custom' || String(s.id || '').startsWith('custom-')
                      ? `<button type="button" class="piterm-btn piterm-snippet-delete" data-id="${escapeHtml(s.id)}" title="Delete macro">&times;</button>`
                      : ''
                  }
                </div>
              </div>
            `
                )
                .join('')
        }
      </div>
    `;
  }

  function renderDeckAreaOnly() {
    if (!state.mountContainer) return;
    const deckBody = state.mountContainer.querySelector('#piterm-deck-body');
    if (deckBody) {
      deckBody.innerHTML = renderDeckContentHtml();
      bindDeckEvents(deckBody);
    }
  }

  function renderLiveExecModal() {
    let backdrop = document.getElementById('piterm-live-exec-backdrop');
    if (!state.liveExecModal) {
      if (backdrop) backdrop.remove();
      return;
    }
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'piterm-live-exec-backdrop';
      backdrop.className = 'piterm-exec-backdrop';
      document.body.appendChild(backdrop);
    }
    const m = state.liveExecModal;
    const isOk = m.exitCode === 0;
    backdrop.innerHTML = `
      <div class="piterm-exec-modal">
        <div class="piterm-header" style="padding:10px 14px;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span style="font-weight:700;font-size:13.5px;color:#ffffff;">${escapeHtml(m.title)}</span>
            <code style="background:#060911;padding:2px 7px;border-radius:4px;color:#38bdf8;font-size:11.5px;">${escapeHtml(m.sudo && !m.command.startsWith('sudo ') ? 'sudo ' + m.command : m.command)}</code>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            ${
              m.running
                ? `<span class="piterm-badge" style="color:#fbbf24;">Running...</span>`
                : `
                  <span class="piterm-badge" style="color:${isOk ? '#10b981' : '#ef4444'};border-color:${isOk ? '#10b981' : '#ef4444'};">
                    EXIT ${m.exitCode}
                  </span>
                  <span class="piterm-badge">${m.durationMs} ms</span>
                `
            }
            <button type="button" class="piterm-btn" id="piterm-modal-send-shell">&gt;_ Send to Terminal</button>
            <button type="button" class="piterm-btn piterm-btn-primary" id="piterm-modal-close">Close</button>
          </div>
        </div>
        <div class="piterm-exec-body">${
          m.running
            ? '<span style="color:#94a3b8;">Executing command on Raspberry Pi...</span>'
            : (m.stdout ? escapeHtml(m.stdout) : '') +
              (m.stderr ? `\n<span style="color:#f87171;">${escapeHtml(m.stderr)}</span>` : '') ||
              '<span style="color:#64748b;">(Command completed with no stdout output)</span>'
        }</div>
      </div>
    `;

    backdrop.onclick = (e) => {
      if (e.target === backdrop) {
        state.liveExecModal = null;
        renderLiveExecModal();
      }
    };
    const closeBtn = backdrop.querySelector('#piterm-modal-close');
    if (closeBtn) {
      closeBtn.onclick = () => {
        state.liveExecModal = null;
        renderLiveExecModal();
      };
    }
    const sendShellBtn = backdrop.querySelector('#piterm-modal-send-shell');
    if (sendShellBtn) {
      sendShellBtn.onclick = () => {
        const cmd = m.command;
        state.liveExecModal = null;
        renderLiveExecModal();
        runCommandInTerminal(cmd);
      };
    }
  }

  function render() {
    const container = state.mountContainer;
    if (!container) return;

    if (state.tabs.length === 0) {
      createTerminalTab('Session 1');
      return;
    }

    const activeTab = getActiveTab();
    const isFull = state.mountMode === 'full';

    container.innerHTML = `
      <div class="piterm-root ${isFull ? 'piterm-mode-full' : 'piterm-mode-compact'}">
        <!-- Left / Main Interactive Multi-Tab SSH Terminal -->
        <div class="piterm-shell-card">
          <div class="piterm-header">
            <div class="piterm-tabs" id="piterm-tabs-bar">
              ${state.tabs
                .map(
                  (t) => `
                <div class="piterm-tab ${t.id === activeTab.id ? 'active' : ''}" data-tab-id="${escapeHtml(t.id)}">
                  <span class="piterm-tab-dot"></span>
                  <span>${escapeHtml(t.title)}</span>
                  ${
                    state.tabs.length > 1
                      ? `<span class="piterm-tab-close" data-close-tab="${escapeHtml(t.id)}" title="Close tab">&times;</span>`
                      : ''
                  }
                </div>
              `
                )
                .join('')}
              <button type="button" class="piterm-btn" id="piterm-new-tab-btn" title="Open new SSH shell tab">+ New Shell</button>
            </div>
            <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
              <div id="piterm-session-badge" style="display:inline-flex;align-items:center;gap:5px;margin-right:4px;">
                ${renderSessionBadgeHtml()}
              </div>
              <button type="button" class="piterm-btn" id="piterm-clear-btn" title="Clear terminal output">Clear</button>
              <button type="button" class="piterm-btn" id="piterm-reconnect-btn" title="Reconnect shell session">Reconnect</button>
              <button type="button" class="piterm-btn" id="piterm-copy-btn" title="Copy session transcript">Copy</button>
              <button type="button" class="piterm-btn" id="piterm-export-btn" title="Export session transcript to .log">Export .log</button>
            </div>
          </div>

          <div class="piterm-viewport" id="piterm-viewport" tabindex="0" title="Click here to type directly into the interactive SSH terminal">
            <pre id="piterm-viewport-pre">${renderTabHtml(activeTab)}<span class="piterm-cursor">▋</span></pre>
          </div>

          <div class="piterm-powerbar">
            <div class="piterm-input-row">
              <button type="button" class="piterm-sudo-toggle ${state.sudoEnabled ? 'active' : ''}" id="piterm-sudo-btn" title="Toggle automatic sudo prefix">
                SUDO ${state.sudoEnabled ? 'ON' : 'OFF'}
              </button>
              <input
                type="text"
                id="piterm-cmd-input"
                class="piterm-cmd-input"
                placeholder="Type a Raspberry Pi or Kali Linux command and press Enter (Up/Down for history)..."
                autocomplete="off"
                spellcheck="false"
              />
              <button type="button" class="piterm-btn piterm-btn-primary" id="piterm-send-btn">Send</button>
              <button type="button" class="piterm-btn piterm-btn-emerald" id="piterm-exec-modal-btn" title="Execute via /api/exec and inspect latency & exit code">Quick Exec</button>
            </div>
            <div class="piterm-quick-pills">
              <span class="piterm-pill-label">Quick Send:</span>
              <button type="button" class="piterm-qpill danger" data-qsend="CTRL_C">Ctrl+C</button>
              <button type="button" class="piterm-qpill" data-qsend="clear">clear</button>
              <button type="button" class="piterm-qpill ts" data-qsend="tailscale status">tailscale status</button>
              <button type="button" class="piterm-qpill ts" data-qsend="tailscale netcheck">tailscale netcheck</button>
              <button type="button" class="piterm-qpill kali" data-qsend="nmap -F 127.0.0.1">nmap -F 127.0.0.1</button>
              <button type="button" class="piterm-qpill kali" data-qsend="ip -br a">ip -br a</button>
              <button type="button" class="piterm-qpill" data-qsend="htop">htop</button>
              <button type="button" class="piterm-qpill" data-qsend="pinout">pinout</button>
              <button type="button" class="piterm-qpill" data-qsend="vcgencmd measure_temp">vcgencmd measure_temp</button>
              <button type="button" class="piterm-qpill" data-qsend="df -h">df -h</button>
              <button type="button" class="piterm-qpill" data-qsend="free -h">free -h</button>
            </div>
          </div>
        </div>

        ${
          isFull
            ? `
          <!-- Right Column: Quick Command Deck & Script Studio -->
          <div class="piterm-deck-card">
            <div class="piterm-header">
              <div style="display:flex;align-items:center;gap:6px;">
                <button type="button" class="piterm-btn ${state.activeDeckTab === 'snippets' ? 'piterm-btn-primary' : ''}" data-deck-tab="snippets">Command Deck (${state.snippets.length})</button>
                <button type="button" class="piterm-btn ${state.activeDeckTab === 'history' ? 'piterm-btn-primary' : ''}" data-deck-tab="history">History</button>
              </div>
              <button type="button" class="piterm-btn piterm-btn-emerald" data-deck-tab="create">+ New Macro</button>
            </div>
            <div class="piterm-deck-body" id="piterm-deck-body">
              ${renderDeckContentHtml()}
            </div>
          </div>
        `
            : ''
        }
      </div>
    `;

    bindTerminalEvents(container);
    const deckBody = container.querySelector('#piterm-deck-body');
    if (deckBody) bindDeckEvents(deckBody);

    const scroller = container.querySelector('#piterm-viewport');
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }

  function bindTerminalEvents(container) {
    // Tab switching & closing
    container.querySelectorAll('.piterm-tab').forEach((tabEl) => {
      tabEl.addEventListener('click', (e) => {
        const closeId = e.target.getAttribute('data-close-tab');
        if (closeId) {
          e.stopPropagation();
          sendWs({ type: 'term:close', termId: closeId });
          state.tabs = state.tabs.filter((t) => t.id !== closeId);
          if (state.activeTabId === closeId && state.tabs.length > 0) {
            state.activeTabId = state.tabs[state.tabs.length - 1].id;
          }
          render();
          return;
        }
        const tabId = tabEl.getAttribute('data-tab-id');
        if (tabId && tabId !== state.activeTabId) {
          state.activeTabId = tabId;
          render();
        }
      });
    });

    const newTabBtn = container.querySelector('#piterm-new-tab-btn');
    if (newTabBtn) {
      newTabBtn.onclick = () => createTerminalTab();
    }

    const clearBtn = container.querySelector('#piterm-clear-btn');
    if (clearBtn) {
      clearBtn.onclick = () => {
        const tab = getActiveTab();
        tab.lines = [''];
        tab.rawLog = '';
        updateTerminalViewportOnly();
      };
    }

    const reconnectBtn = container.querySelector('#piterm-reconnect-btn');
    if (reconnectBtn) {
      reconnectBtn.onclick = () => {
        const tab = getActiveTab();
        appendRawToTab(tab, `\r\n\x1b[33m[Reconnecting shell session (${getSessionId()})...]\x1b[0m\r\n`);
        openTabOnServer(tab);
        updateTerminalViewportOnly();
        toast('Reconnected SSH terminal session', 'info');
      };
    }

    const copyBtn = container.querySelector('#piterm-copy-btn');
    if (copyBtn) copyBtn.onclick = copyActiveTranscript;

    const exportBtn = container.querySelector('#piterm-export-btn');
    if (exportBtn) exportBtn.onclick = exportActiveTranscript;

    // Direct keyboard capture inside the terminal viewport box
    const viewport = container.querySelector('#piterm-viewport');
    if (viewport) {
      viewport.addEventListener('keydown', (e) => {
        if (e.ctrlKey && e.key.toLowerCase() === 'c') {
          const sel = window.getSelection && window.getSelection().toString();
          if (sel) return; // allow normal copy if text is selected
          e.preventDefault();
          const tab = getActiveTab();
          tab.inputBuffer = '';
          sendInputToActiveTab('\x03', false);
          updateTerminalViewportOnly();
          return;
        }
        if (e.ctrlKey && e.key.toLowerCase() === 'l') {
          e.preventDefault();
          const tab = getActiveTab();
          tab.lines = [''];
          tab.inputBuffer = '';
          updateTerminalViewportOnly();
          return;
        }
        if (e.ctrlKey || e.altKey || e.metaKey) return;

        const tab = getActiveTab();
        if (e.key === 'Enter') {
          e.preventDefault();
          const buffered = tab.inputBuffer || '';
          tab.inputBuffer = '';
          updateTerminalViewportOnly();
          sendInputToActiveTab(buffered + '\n', true);
        } else if (e.key === 'Backspace') {
          e.preventDefault();
          if (tab.inputBuffer && tab.inputBuffer.length > 0) {
            tab.inputBuffer = tab.inputBuffer.slice(0, -1);
            updateTerminalViewportOnly();
          } else {
            sendInputToActiveTab('\x7f', false);
          }
        } else if (e.key === 'Tab') {
          e.preventDefault();
          sendInputToActiveTab('\t', false);
        } else if (e.key.length === 1) {
          e.preventDefault();
          tab.inputBuffer = (tab.inputBuffer || '') + e.key;
          updateTerminalViewportOnly();
        }
      });

      viewport.addEventListener('paste', (e) => {
        const pasted = (e.clipboardData || window.clipboardData).getData('text');
        if (pasted) {
          e.preventDefault();
          const tab = getActiveTab();
          if (pasted.includes('\n')) {
            const full = (tab.inputBuffer || '') + pasted;
            tab.inputBuffer = '';
            sendInputToActiveTab(full, true);
          } else {
            tab.inputBuffer = (tab.inputBuffer || '') + pasted;
          }
          updateTerminalViewportOnly();
        }
      });
    }

    // Power-bar controls
    const sudoBtn = container.querySelector('#piterm-sudo-btn');
    if (sudoBtn) {
      sudoBtn.onclick = () => {
        state.sudoEnabled = !state.sudoEnabled;
        sudoBtn.classList.toggle('active', state.sudoEnabled);
        sudoBtn.textContent = `SUDO ${state.sudoEnabled ? 'ON' : 'OFF'}`;
      };
    }

    const cmdInput = container.querySelector('#piterm-cmd-input');
    const sendBtn = container.querySelector('#piterm-send-btn');
    const execModalBtn = container.querySelector('#piterm-exec-modal-btn');

    function submitPowerBarInput() {
      if (!cmdInput) return;
      const val = cmdInput.value.trim();
      if (!val) return;
      cmdInput.value = '';
      runCommandInTerminal(val);
    }

    if (cmdInput) {
      cmdInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          submitPowerBarInput();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (state.cmdHistory.length > 0) {
            state.historyCursor = Math.min(state.historyCursor + 1, state.cmdHistory.length - 1);
            cmdInput.value = state.cmdHistory[state.historyCursor];
          }
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (state.historyCursor > 0) {
            state.historyCursor -= 1;
            cmdInput.value = state.cmdHistory[state.historyCursor];
          } else {
            state.historyCursor = -1;
            cmdInput.value = '';
          }
        }
      });
    }

    if (sendBtn) sendBtn.onclick = submitPowerBarInput;

    if (execModalBtn) {
      execModalBtn.onclick = () => {
        const val = cmdInput ? cmdInput.value.trim() : '';
        if (!val) {
          toast('Enter a command first or click a Command Card', 'info');
          return;
        }
        cmdInput.value = '';
        executeQuickCommand(val, state.sudoEnabled, 'Ad-Hoc Command Execution');
      };
    }

    container.querySelectorAll('[data-qsend]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cmd = btn.getAttribute('data-qsend');
        if (cmd === 'CTRL_C') {
          sendInputToActiveTab('\x03', false);
          appendRawToTab(getActiveTab(), '^C\r\n');
          updateTerminalViewportOnly();
        } else if (cmd === 'clear') {
          const tab = getActiveTab();
          tab.lines = [''];
          tab.rawLog = '';
          updateTerminalViewportOnly();
          sendInputToActiveTab('clear\n', false);
        } else {
          runCommandInTerminal(cmd);
        }
      });
    });

    // Deck header tabs
    container.querySelectorAll('[data-deck-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tabName = btn.getAttribute('data-deck-tab');
        state.activeDeckTab = tabName;
        if (tabName === 'history') {
          loadHistory();
        }
        render();
      });
    });
  }

  function bindDeckEvents(deckBody) {
    // Search input
    const searchInput = deckBody.querySelector('#piterm-snippet-search');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        state.snippetSearch = e.target.value;
        const pos = e.target.selectionStart;
        renderDeckAreaOnly();
        const nextInput = state.mountContainer.querySelector('#piterm-snippet-search');
        if (nextInput) {
          nextInput.focus();
          nextInput.setSelectionRange(pos, pos);
        }
      });
    }

    // Category tabs
    deckBody.querySelectorAll('[data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedCategory = btn.getAttribute('data-cat');
        renderDeckAreaOnly();
      });
    });

    // Snippet Card click (executes immediately via POST /api/exec)
    deckBody.querySelectorAll('.piterm-snippet-card').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        const cmd = card.getAttribute('data-cmd');
        const sudo = card.getAttribute('data-sudo') === '1';
        const title = card.getAttribute('data-title');
        executeQuickCommand(cmd, sudo, title);
      });
    });

    deckBody.querySelectorAll('.piterm-snippet-exec').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const cmd = btn.getAttribute('data-cmd');
        const sudo = btn.getAttribute('data-sudo') === '1';
        const title = btn.getAttribute('data-title');
        executeQuickCommand(cmd, sudo, title);
      });
    });

    deckBody.querySelectorAll('.piterm-snippet-to-shell').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const cmd = btn.getAttribute('data-cmd');
        runCommandInTerminal(cmd);
      });
    });

    deckBody.querySelectorAll('.piterm-snippet-delete').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-id');
        if (!id) return;
        try {
          await apiCall(`/api/snippets/${encodeURIComponent(id)}`, { method: 'DELETE' });
          toast('Custom command deleted', 'info');
          await refreshSnippets();
        } catch (err) {
          toast(`Failed to delete macro: ${err.message}`, 'error');
        }
      });
    });

    // Create custom snippet form
    const createForm = deckBody.querySelector('#piterm-create-snippet-form');
    if (createForm) {
      const cancelBtn = createForm.querySelector('#piterm-cancel-create');
      if (cancelBtn) {
        cancelBtn.onclick = () => {
          state.activeDeckTab = 'snippets';
          render();
        };
      }
      createForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(createForm);
        const payload = {
          title: String(fd.get('title') || '').trim(),
          command: String(fd.get('command') || '').trim(),
          category: String(fd.get('category') || 'Custom'),
          description: String(fd.get('description') || '').trim(),
          sudo: fd.get('sudo') === 'on'
        };
        if (!payload.title || !payload.command) return;
        try {
          await apiCall('/api/snippets', { method: 'POST', body: payload });
          toast(`Saved macro "${payload.title}"`, 'success');
          state.activeDeckTab = 'snippets';
          await refreshSnippets();
          render();
        } catch (err) {
          toast(`Failed to save macro: ${err.message}`, 'error');
        }
      });
    }

    // History actions
    const clearHistBtn = deckBody.querySelector('#piterm-clear-history-btn');
    if (clearHistBtn) {
      clearHistBtn.onclick = async () => {
        try {
          await apiCall('/api/history', { method: 'DELETE' });
          state.execHistory = [];
          renderDeckAreaOnly();
          toast('Execution history cleared', 'info');
        } catch (err) {
          toast(`Failed to clear history: ${err.message}`, 'error');
        }
      };
    }

    deckBody.querySelectorAll('.piterm-rerun-history').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cmd = btn.getAttribute('data-cmd');
        executeQuickCommand(cmd, false, 'Re-run Command');
      });
    });
  }

  function handleWsTermData(msg) {
    if (!msg) return;
    let tab = state.tabs.find((t) => t.id === msg.termId);
    if (!tab && state.tabs.length > 0) {
      tab = getActiveTab();
    }
    if (!tab) return;
    tab.connected = true;
    appendRawToTab(tab, msg.data || '');
    if (tab.id === state.activeTabId) {
      updateTerminalViewportOnly();
    }
  }

  function handleWsTermExit(msg) {
    if (!msg) return;
    const tab = state.tabs.find((t) => t.id === msg.termId);
    if (!tab) return;
    tab.connected = false;
    tab.openedOnServer = false;
    appendRawToTab(tab, `\r\n\x1b[33m[Shell process exited. Click Reconnect to start a new shell.]\x1b[0m\r\n`);
    if (tab.id === state.activeTabId) {
      updateTerminalViewportOnly();
    }
  }

  function init() {
    if (state.initialized) return;
    state.initialized = true;
    injectStyles();

    if (window.PiApp && typeof window.PiApp.onWs === 'function') {
      window.PiApp.onWs('term:data', handleWsTermData);
      window.PiApp.onWs('term:exit', handleWsTermExit);
    }

    refreshSnippets();
    loadHistory();

    window.addEventListener('pipulse:session-changed', () => {
      updateSessionBadge();
    });

    // Monitor WS readiness & session switches so tabs auto-open seamlessly
    state.wsCheckTimer = setInterval(() => {
      updateSessionBadge();
      const currentSession = getSessionId();
      if (state.lastKnownSessionId && state.lastKnownSessionId !== currentSession) {
        state.lastKnownSessionId = currentSession;
        const ctx = getSessionContext();
        state.tabs.forEach((t) => {
          t.openedOnServer = false;
          appendRawToTab(
            t,
            `\r\n\x1b[36m[Switched active session -> ${ctx.osLabel} (${currentSession}) via ${ctx.routeLabel}]\x1b[0m\r\n`
          );
          openTabOnServer(t);
        });
        updateTerminalViewportOnly();
      } else {
        state.lastKnownSessionId = currentSession;
      }

      if (isWsOpen()) {
        state.tabs.forEach((t) => {
          if (!t.openedOnServer) {
            openTabOnServer(t);
          }
        });
      }
    }, 400);

    // Auto-mount if workspace container is already present
    const defaultMount =
      document.getElementById('workspace-terminal-mount') ||
      document.getElementById('terminal-full-mount');
    if (defaultMount && !state.mountContainer) {
      mount(defaultMount, defaultMount.id === 'terminal-full-mount' ? 'full' : 'compact');
    }
  }

  function mount(containerEl, mode) {
    injectStyles();
    const resolved =
      typeof containerEl === 'string' ? document.querySelector(containerEl) : containerEl;
    if (!resolved) return;

    state.mountContainer = resolved;
    state.mountMode =
      mode || (resolved.id === 'terminal-full-mount' ? 'full' : 'compact');

    if (state.tabs.length === 0) {
      createTerminalTab('Session 1');
    } else {
      render();
    }
  }

  window.PiTerminal = {
    init,
    mount,
    runCommandInTerminal,
    refreshSnippets,
    executeQuickCommand
  };
})();
