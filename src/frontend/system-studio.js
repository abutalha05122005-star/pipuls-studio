/**
 * PiPulse Studio — System Studio (Processes, Systemd Services, SSH Tunnels, Cron Scheduler, Raspi-Config)
 * Owns: window.PiSystem = { init(), refreshAll() }
 */
(function () {
  'use strict';

  const TABS = [
    { id: 'processes', label: 'Processes', icon: '⚡' },
    { id: 'services', label: 'Services', icon: '⚙️' },
    { id: 'network', label: 'Tunnels & Net', icon: '🌐' },
    { id: 'tailscale', label: 'Tailscale & Scan', icon: '🔗' },
    { id: 'cron', label: 'Cron', icon: '⏱️' },
    { id: 'config', label: 'Pi Config', icon: '🍓' }
  ];

  const TUNNEL_PRESETS = [
    { name: 'HTTP Web', localPort: 8080, remoteHost: '127.0.0.1', remotePort: 80 },
    { name: 'Node-RED', localPort: 1880, remoteHost: '127.0.0.1', remotePort: 1880 },
    { name: 'VNC', localPort: 5900, remoteHost: '127.0.0.1', remotePort: 5900 },
    { name: 'Cockpit', localPort: 9090, remoteHost: '127.0.0.1', remotePort: 9090 },
    { name: 'Home Assistant', localPort: 8123, remoteHost: '127.0.0.1', remotePort: 8123 }
  ];

  const CRON_PRESETS = [
    { label: '@reboot', expr: '@reboot' },
    { label: 'Every Min', expr: '* * * * *' },
    { label: 'Every 5m', expr: '*/5 * * * *' },
    { label: 'Hourly', expr: '0 * * * *' },
    { label: 'Daily', expr: '0 0 * * *' }
  ];

  const RASPI_CONFIG_ITEMS = [
    {
      key: 'i2c',
      title: 'I2C Bus (ARM I2C1)',
      desc: 'Enable /dev/i2c-1 on GPIO 2 & 3.',
      dtparam: 'dtparam=i2c_arm=on'
    },
    {
      key: 'spi',
      title: 'SPI Bus (SPI0)',
      desc: 'Enable SPI0 on GPIO 7–11.',
      dtparam: 'dtparam=spi=on'
    },
    {
      key: 'serial',
      title: 'UART Serial Port',
      desc: 'Enable UART on GPIO 14 & 15.',
      dtparam: 'enable_uart=1'
    },
    {
      key: 'onewire',
      title: '1-Wire (w1-gpio)',
      desc: 'Enable 1-Wire on GPIO 4.',
      dtparam: 'dtoverlay=w1-gpio'
    },
    {
      key: 'ssh',
      title: 'OpenSSH Server',
      desc: 'SSH & SFTP access on port 22.',
      dtparam: 'systemctl enable ssh'
    },
    {
      key: 'vnc',
      title: 'WayVNC / RealVNC',
      desc: 'Remote desktop on port 5900.',
      dtparam: 'systemctl enable wayvnc'
    },
    {
      key: 'camera',
      title: 'CSI Camera',
      desc: 'Auto-detect MIPI CSI-2 cameras.',
      dtparam: 'camera_auto_detect=1'
    },
    {
      key: 'fan',
      title: 'Active PWM Fan',
      desc: 'Active thermal fan curve.',
      dtparam: 'dtparam=cooling_fan=on'
    }
  ];

  const state = {
    activeTab: 'processes',
    loadedForSession: {},
    // 1. Processes
    processes: [],
    procSearch: '',
    procSortBy: 'cpu', // 'cpu' | 'mem' | 'pid' | 'name'
    procSortDir: 'desc',
    // 2. Services
    services: [],
    serviceSearch: '',
    selectedServiceLogsName: '',
    selectedServiceLogsText: '',
    loadingLogs: false,
    // 3. Network & Tunnels
    forwards: [],
    listeningSockets: [],
    rawSocketOutput: '',
    tunnelForm: {
      localPort: '8080',
      remoteHost: '127.0.0.1',
      remotePort: '80',
      label: 'HTTP Tunnel'
    },
    // 4. Cron
    cronLines: [],
    newCronExpr: '*/5 * * * *',
    newCronCmd: '',
    // 5. Raspi-Config
    raspiConfig: {
      i2c: false,
      spi: false,
      serial: false,
      onewire: false,
      ssh: true,
      vnc: false,
      camera: false,
      fan: false
    },
    // 6. Tailscale Mesh & Port Recon
    tailscaleStatus: {
      localHost: null,
      remoteSession: null,
      peers: []
    },
    pingResultsByIp: {},
    pingingIp: null,
    enablingTsSsh: false,
    netsecTarget: '127.0.0.1',
    netsecMode: 'quick', // 'quick' | 'full'
    netsecRunning: false,
    netsecResult: {
      target: '127.0.0.1',
      mode: 'quick',
      durationMs: 0,
      openPorts: [],
      rawOutput: ''
    }
  };

  function getSessionId() {
    return (
      window.PiApp?.state?.sessionId ||
      window.PiApp?.state?.activeSession?.sessionId ||
      ''
    );
  }

  async function apiCall(url, options = {}) {
    if (window.PiApp && typeof window.PiApp.api === 'function') {
      return await window.PiApp.api(url, options);
    }
    const fetchOpts = {
      method: options.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
    };
    if (options.body && typeof options.body !== 'string') {
      fetchOpts.body = JSON.stringify(options.body);
    } else if (options.body) {
      fetchOpts.body = options.body;
    }
    const res = await fetch(url, fetchOpts);
    const data = await res.json();
    if (data && data.ok === false) {
      throw new Error(data.error || 'API request failed');
    }
    return data;
  }

  function showToast(msg, type = 'info') {
    if (window.PiApp && typeof window.PiApp.toast === 'function') {
      window.PiApp.toast(msg, type);
    }
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function injectStyles() {
    if (document.getElementById('pi-system-styles')) return;
    const style = document.createElement('style');
    style.id = 'pi-system-styles';
    style.textContent = `
      .sys-studio-wrap {
        display: flex;
        flex-direction: column;
        gap: 16px;
        padding: 16px;
        color: #e2e8f0;
        font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      }
      .sys-tab-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        background: #111827;
        border: 1px solid #1e293b;
        border-radius: 12px;
        padding: 8px 12px;
      }
      .sys-tabs-left {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      .sys-tab-btn {
        background: transparent;
        color: #94a3b8;
        border: 1px solid transparent;
        border-radius: 8px;
        padding: 8px 13px;
        font-size: 12.5px;
        font-weight: 700;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        transition: all 120ms ease;
      }
      .sys-tab-btn:hover {
        color: #f8fafc;
        background: rgba(30, 41, 59, 0.6);
      }
      .sys-tab-btn.active {
        background: rgba(255, 42, 109, 0.16);
        color: #ffffff;
        border-color: rgba(255, 42, 109, 0.45);
        box-shadow: 0 2px 10px rgba(255, 42, 109, 0.15);
      }
      .sys-tab-badge {
        font-size: 9.5px;
        padding: 1px 6px;
        border-radius: 4px;
        background: #090d16;
        color: #06b6d4;
        border: 1px solid #1e293b;
        font-family: 'JetBrains Mono', Consolas, monospace;
      }
      .sys-panel {
        background: #111827;
        border: 1px solid #1e293b;
        border-radius: 12px;
        padding: 16px;
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .sys-toolbar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
      }
      .sys-input {
        background: #090d16;
        color: #f8fafc;
        border: 1px solid #1e293b;
        border-radius: 7px;
        padding: 7px 11px;
        font-size: 12.5px;
        outline: none;
        color-scheme: dark;
        transition: border-color 120ms ease;
      }
      select.sys-input option {
        background: #0f172a;
        color: #f8fafc;
      }
      .sys-input:focus {
        border-color: #06b6d4;
      }
      .sys-btn {
        background: #1e293b;
        color: #e2e8f0;
        border: 1px solid #334155;
        border-radius: 7px;
        padding: 6px 11px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        transition: all 120ms ease;
      }
      .sys-btn:hover {
        background: #334155;
        border-color: #475569;
      }
      .sys-btn-primary {
        background: #ff2a6d;
        border-color: #ff2a6d;
        color: #ffffff;
      }
      .sys-btn-primary:hover {
        background: #e01e5a;
        border-color: #e01e5a;
      }
      .sys-btn-emerald {
        background: rgba(16, 185, 129, 0.16);
        border-color: rgba(16, 185, 129, 0.45);
        color: #34d399;
      }
      .sys-btn-emerald:hover {
        background: rgba(16, 185, 129, 0.28);
      }
      .sys-btn-warn {
        background: rgba(245, 158, 11, 0.16);
        border-color: rgba(245, 158, 11, 0.45);
        color: #fbbf24;
      }
      .sys-btn-warn:hover {
        background: rgba(245, 158, 11, 0.28);
      }
      .sys-btn-danger {
        background: rgba(239, 68, 68, 0.16);
        border-color: rgba(239, 68, 68, 0.45);
        color: #f87171;
      }
      .sys-btn-danger:hover {
        background: rgba(239, 68, 68, 0.28);
      }
      .sys-table-wrap {
        overflow-x: auto;
        border: 1px solid #1e293b;
        border-radius: 9px;
        background: #090d16;
      }
      .sys-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 12.5px;
      }
      .sys-table th {
        text-align: left;
        padding: 10px 12px;
        background: #0f172a;
        color: #94a3b8;
        font-weight: 700;
        font-size: 11px;
        text-transform: uppercase;
        letter-spacing: 0.5px;
        border-bottom: 1px solid #1e293b;
        user-select: none;
      }
      .sys-table th.sortable {
        cursor: pointer;
      }
      .sys-table th.sortable:hover {
        color: #f8fafc;
      }
      .sys-table td {
        padding: 9px 12px;
        border-bottom: 1px solid rgba(30, 41, 59, 0.65);
        color: #e2e8f0;
        vertical-align: middle;
      }
      .sys-table tr:hover td {
        background: rgba(30, 41, 59, 0.35);
      }
      .sys-badge {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 2px 9px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 700;
      }
      .sys-badge.active {
        background: rgba(16, 185, 129, 0.16);
        color: #34d399;
        border: 1px solid rgba(16, 185, 129, 0.4);
      }
      .sys-badge.inactive {
        background: rgba(148, 163, 184, 0.14);
        color: #94a3b8;
        border: 1px solid rgba(148, 163, 184, 0.3);
      }
      .sys-badge.failed {
        background: rgba(239, 68, 68, 0.18);
        color: #f87171;
        border: 1px solid rgba(239, 68, 68, 0.45);
      }
      .sys-log-viewer {
        background: #05080f;
        border: 1px solid #1e293b;
        border-radius: 9px;
        padding: 12px;
        font-family: 'JetBrains Mono', Consolas, monospace;
        font-size: 11.5px;
        color: #a7f3d0;
        max-height: 260px;
        overflow-y: auto;
        white-space: pre-wrap;
        line-height: 1.5;
      }
      .sys-grid-2 {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
        gap: 14px;
      }
      .sys-config-card {
        background: #090d16;
        border: 1px solid #1e293b;
        border-radius: 10px;
        padding: 14px;
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
      }
      .sys-switch {
        position: relative;
        width: 44px;
        height: 24px;
        border-radius: 999px;
        background: #1e293b;
        border: 1px solid #334155;
        cursor: pointer;
        flex-shrink: 0;
        transition: all 140ms ease;
      }
      .sys-switch.on {
        background: #10b981;
        border-color: #059669;
      }
      .sys-switch::after {
        content: '';
        position: absolute;
        top: 2px;
        left: 2px;
        width: 18px;
        height: 18px;
        border-radius: 50%;
        background: #ffffff;
        transition: transform 140ms ease;
      }
      .sys-switch.on::after {
        transform: translateX(20px);
      }
    `;
    document.head.appendChild(style);
  }

  // =========================================================================
  // Data Fetching Methods
  // =========================================================================

  async function refreshProcesses() {
    const sessionId = getSessionId();
    if (!sessionId) {
      state.processes = [];
      render();
      return [];
    }
    try {
      const q = `?sessionId=${encodeURIComponent(sessionId)}`;
      const res = await apiCall(`/api/processes${q}`);
      const list = res?.processes || res?.items || res?.data || (Array.isArray(res) ? res : []);
      state.processes = list.map((p) => ({
        pid: Number(p.pid ?? p.PID ?? 0),
        user: p.user || p.USER || 'root',
        cpu: Number(p.cpu ?? p.cpuPercent ?? p['%CPU'] ?? 0),
        mem: Number(p.mem ?? p.memPercent ?? p['%MEM'] ?? 0),
        rssMb: p.rssMb ?? p.memoryMb ?? null,
        name: p.name || p.comm || p.command || 'process',
        command: p.command || p.cmd || p.args || p.name || ''
      }));
      render();
      return state.processes;
    } catch (err) {
      render();
      return state.processes;
    }
  }

  async function refreshServices() {
    const sessionId = getSessionId();
    if (!sessionId) {
      state.services = [];
      render();
      return [];
    }
    try {
      const q = `?sessionId=${encodeURIComponent(sessionId)}`;
      const res = await apiCall(`/api/services${q}`);
      const list = res?.services || res?.items || res?.data || (Array.isArray(res) ? res : []);
      state.services = list.map((s) => {
        const rawName = s.name || s.service || s.unit || 'unknown.service';
        const rawStatus = String(s.status || s.active || s.state || 'inactive').toLowerCase();
        return {
          name: rawName,
          status: rawStatus.includes('fail')
            ? 'failed'
            : rawStatus.includes('active') || rawStatus.includes('run')
            ? 'active'
            : 'inactive',
          subState: s.subState || s.sub || (rawStatus.includes('active') ? 'running' : 'dead'),
          enabled: s.enabled !== undefined ? Boolean(s.enabled) : rawStatus.includes('active'),
          pid: s.pid || '-',
          memory: s.memory || s.memoryMb ? `${s.memory || s.memoryMb}` : '-',
          description: s.description || s.desc || ''
        };
      });
      render();
      return state.services;
    } catch (err) {
      render();
      return state.services;
    }
  }

  async function viewServiceLogs(serviceName) {
    const sessionId = getSessionId();
    if (!sessionId) return;
    state.selectedServiceLogsName = serviceName;
    state.loadingLogs = true;
    render();
    try {
      const q = `?sessionId=${encodeURIComponent(sessionId)}&service=${encodeURIComponent(serviceName)}&serviceName=${encodeURIComponent(serviceName)}`;
      const res = await apiCall(`/api/services/logs${q}`);
      const logs =
        res?.logs ||
        res?.output ||
        res?.stdout ||
        (Array.isArray(res?.lines) ? res.lines.join('\n') : '') ||
        `No journalctl entries returned for ${serviceName}.`;
      state.selectedServiceLogsText = Array.isArray(logs) ? logs.join('\n') : String(logs);
    } catch (err) {
      state.selectedServiceLogsText = `Error fetching logs for ${serviceName}: ${err.message}`;
    } finally {
      state.loadingLogs = false;
      render();
    }
  }

  async function refreshNetwork() {
    const sessionId = getSessionId();
    if (!sessionId) {
      state.forwards = [];
      state.listeningSockets = [];
      state.rawSocketOutput = '';
      render();
      return { forwards: [], listeningSockets: [] };
    }
    try {
      const q = `?sessionId=${encodeURIComponent(sessionId)}`;
      const res = await apiCall(`/api/network${q}`);
      const netObj = res?.network || res?.data || res || {};
      const fwds =
        netObj.forwards ||
        netObj.portForwards ||
        netObj.tunnels ||
        res?.forwards ||
        res?.portForwards ||
        res?.tunnels ||
        [];
      state.forwards = Array.isArray(fwds) ? fwds : [];

      const sockets =
        netObj.listening ||
        netObj.listeningPorts ||
        netObj.sockets ||
        netObj.ports ||
        res?.listening ||
        res?.listeningPorts ||
        res?.sockets ||
        [];
      state.listeningSockets = Array.isArray(sockets) ? sockets : [];
      state.rawSocketOutput = typeof sockets === 'string' ? sockets : netObj.rawSs || res?.rawSs || '';
      render();
      return { forwards: state.forwards, listeningSockets: state.listeningSockets };
    } catch (err) {
      render();
      return { forwards: state.forwards, listeningSockets: state.listeningSockets };
    }
  }

  async function refreshCron() {
    const sessionId = getSessionId();
    if (!sessionId) {
      state.cronLines = [];
      render();
      return [];
    }
    try {
      const q = `?sessionId=${encodeURIComponent(sessionId)}`;
      const res = await apiCall(`/api/cron${q}`);
      let lines = res?.lines || res?.cron || res?.jobs || res?.data;
      if (typeof lines === 'string') {
        lines = lines.split(/\r?\n/).filter((l) => l.trim().length > 0);
      } else if (typeof res?.crontab === 'string') {
        lines = res.crontab.split(/\r?\n/).filter((l) => l.trim().length > 0);
      }
      if (Array.isArray(lines)) {
        state.cronLines = lines.map((item) => {
          if (typeof item === 'string') return item;
          if (item && item.schedule && item.command) return `${item.schedule} ${item.command}`;
          return String(item?.line || item?.raw || '');
        }).filter(Boolean);
      }
      render();
      return state.cronLines;
    } catch (err) {
      render();
      return state.cronLines;
    }
  }

  async function refreshRaspiConfig() {
    const sessionId = getSessionId();
    if (!sessionId) {
      render();
      return state.raspiConfig;
    }
    try {
      const q = `?sessionId=${encodeURIComponent(sessionId)}`;
      const res = await apiCall(`/api/raspi-config${q}`);
      const cfg = res?.config || res?.raspiConfig || res?.flags || res?.settings || res?.data || res;
      if (cfg && typeof cfg === 'object' && !Array.isArray(cfg)) {
        for (const item of RASPI_CONFIG_ITEMS) {
          if (cfg[item.key] !== undefined) {
            state.raspiConfig[item.key] = Boolean(cfg[item.key]);
          }
        }
      } else if (Array.isArray(cfg)) {
        for (const entry of cfg) {
          if (entry && entry.key) {
            state.raspiConfig[entry.key] = Boolean(entry.enabled ?? entry.value);
          }
        }
      }
      render();
      return state.raspiConfig;
    } catch (err) {
      render();
      return state.raspiConfig;
    }
  }

  async function refreshTailscale() {
    const sessionId = getSessionId();
    if (!sessionId) {
      state.tailscaleStatus = { localHost: null, remoteSession: null, peers: [] };
      render();
      return state.tailscaleStatus;
    }
    try {
      const q = `?sessionId=${encodeURIComponent(sessionId)}`;
      const res = await apiCall(`/api/tailscale/status${q}`);
      const payload = res?.status && typeof res.status === 'object' ? res.status : res;
      if (payload) {
        state.tailscaleStatus = {
          localHost: payload.localHost || null,
          remoteSession: payload.remoteSession || null,
          peers: Array.isArray(payload.peers) ? payload.peers : []
        };
      }
      render();
      return state.tailscaleStatus;
    } catch (err) {
      render();
      return state.tailscaleStatus;
    }
  }

  function resetDataState() {
    state.loadedForSession = {};
    state.processes = [];
    state.services = [];
    state.selectedServiceLogsName = '';
    state.selectedServiceLogsText = '';
    state.forwards = [];
    state.listeningSockets = [];
    state.rawSocketOutput = '';
    state.cronLines = [];
    state.tailscaleStatus = { localHost: null, remoteSession: null, peers: [] };
    state.pingResultsByIp = {};
  }

  async function refreshActiveTab(force = false) {
    const sid = getSessionId();
    if (!sid) {
      resetDataState();
      render();
      return;
    }
    const tab = state.activeTab || 'processes';
    if (!force && state.loadedForSession[tab] === sid) {
      render();
      return;
    }
    state.loadedForSession[tab] = sid;
    if (tab === 'processes') return refreshProcesses();
    if (tab === 'services') return refreshServices();
    if (tab === 'network') return refreshNetwork();
    if (tab === 'tailscale') return refreshTailscale();
    if (tab === 'cron') return refreshCron();
    if (tab === 'config') return refreshRaspiConfig();
  }

  async function refreshAll() {
    const sid = getSessionId();
    if (!sid) {
      resetDataState();
      render();
      return;
    }
    ['processes', 'services', 'network', 'tailscale', 'cron', 'config'].forEach((t) => {
      state.loadedForSession[t] = sid;
    });
    await Promise.all([
      refreshProcesses(),
      refreshServices(),
      refreshNetwork(),
      refreshTailscale(),
      refreshCron(),
      refreshRaspiConfig()
    ]);
  }

  // =========================================================================
  // Tab Renderers
  // =========================================================================

  function renderProcessesTab() {
    const q = state.procSearch.trim().toLowerCase();
    const filtered = state.processes.filter((p) => {
      if (!q) return true;
      return (
        String(p.pid).includes(q) ||
        String(p.name).toLowerCase().includes(q) ||
        String(p.command).toLowerCase().includes(q) ||
        String(p.user).toLowerCase().includes(q)
      );
    });

    filtered.sort((a, b) => {
      const dir = state.procSortDir === 'asc' ? 1 : -1;
      if (state.procSortBy === 'pid') return (a.pid - b.pid) * dir;
      if (state.procSortBy === 'mem') return (a.mem - b.mem) * dir;
      if (state.procSortBy === 'name') return String(a.name).localeCompare(String(b.name)) * dir;
      return (a.cpu - b.cpu) * dir;
    });

    const sortArrow = (col) =>
      state.procSortBy === col ? (state.procSortDir === 'asc' ? ' ▲' : ' ▼') : '';

    return `
      <div class="sys-panel">
        <div class="sys-toolbar">
          <div style="font-size:14.5px;font-weight:800;color:#f8fafc;">Processes (${filtered.length})</div>
          <div style="display:flex;gap:8px;align-items:center;">
            <input type="text" class="sys-input" id="sys-proc-search" placeholder="Filter PID, name, user..." value="${escapeHtml(state.procSearch)}" style="width:230px;" />
            <button type="button" class="sys-btn" id="sys-proc-refresh">↻ Refresh</button>
          </div>
        </div>

        <div class="sys-table-wrap">
          <table class="sys-table">
            <thead>
              <tr>
                <th class="sortable" data-proc-sort="pid">PID${sortArrow('pid')}</th>
                <th>User</th>
                <th class="sortable" data-proc-sort="name">Process${sortArrow('name')}</th>
                <th class="sortable" data-proc-sort="cpu">CPU %${sortArrow('cpu')}</th>
                <th class="sortable" data-proc-sort="mem">MEM %${sortArrow('mem')}</th>
                <th>Command</th>
                <th style="text-align:right;">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${
                filtered.length === 0
                  ? `<tr><td colspan="7" style="text-align:center;color:#64748b;padding:24px;">No processes found.</td></tr>`
                  : filtered
                      .map(
                        (p) => `
                  <tr>
                    <td style="font-family:'JetBrains Mono',Consolas,monospace;color:#06b6d4;font-weight:700;">${p.pid}</td>
                    <td><span style="padding:2px 6px;border-radius:4px;background:#111827;font-size:11px;">${escapeHtml(p.user)}</span></td>
                    <td style="font-weight:700;color:#f8fafc;">${escapeHtml(p.name)}</td>
                    <td style="font-family:'JetBrains Mono',Consolas,monospace;color:${p.cpu > 50 ? '#f87171' : p.cpu > 15 ? '#fbbf24' : '#34d399'};font-weight:700;">
                      ${Number(p.cpu).toFixed(1)}%
                    </td>
                    <td style="font-family:'JetBrains Mono',Consolas,monospace;">
                      ${Number(p.mem).toFixed(1)}%
                    </td>
                    <td style="font-family:'JetBrains Mono',Consolas,monospace;font-size:11.5px;color:#94a3b8;max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(p.command)}">
                      ${escapeHtml(p.command)}
                    </td>
                    <td style="text-align:right;white-space:nowrap;">
                      <button type="button" class="sys-btn sys-btn-warn" data-kill-pid="${p.pid}" data-kill-sig="TERM" style="padding:4px 8px;font-size:11px;">TERM</button>
                      <button type="button" class="sys-btn sys-btn-danger" data-kill-pid="${p.pid}" data-kill-sig="KILL" style="padding:4px 8px;font-size:11px;margin-left:4px;">KILL</button>
                    </td>
                  </tr>
                `
                      )
                      .join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderServicesTab() {
    const q = state.serviceSearch.trim().toLowerCase();
    const filtered = state.services.filter((s) => {
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.status.toLowerCase().includes(q)
      );
    });

    return `
      <div class="sys-panel">
        <div class="sys-toolbar">
          <div style="font-size:14.5px;font-weight:800;color:#f8fafc;">Systemd Services (${filtered.length})</div>
          <div style="display:flex;gap:8px;align-items:center;">
            <input type="text" class="sys-input" id="sys-svc-search" placeholder="Filter units..." value="${escapeHtml(state.serviceSearch)}" style="width:230px;" />
            <button type="button" class="sys-btn" id="sys-svc-refresh">↻ Refresh</button>
          </div>
        </div>

        <div class="sys-table-wrap">
          <table class="sys-table">
            <thead>
              <tr>
                <th>Unit</th>
                <th>Status</th>
                <th>Description</th>
                <th style="text-align:right;">Controls</th>
              </tr>
            </thead>
            <tbody>
              ${
                filtered.length === 0
                  ? `<tr><td colspan="4" style="text-align:center;color:#64748b;padding:24px;">No systemd services found.</td></tr>`
                  : filtered
                      .map((s) => {
                        const badgeClass =
                          s.status === 'active' ? 'active' : s.status === 'failed' ? 'failed' : 'inactive';
                        const badgeText =
                          s.status === 'active'
                            ? '● active'
                            : s.status === 'failed'
                            ? '✖ failed'
                            : '○ inactive';
                        return `
                    <tr>
                      <td style="font-family:'JetBrains Mono',Consolas,monospace;font-weight:700;color:#f8fafc;">${escapeHtml(s.name)}</td>
                      <td><span class="sys-badge ${badgeClass}">${badgeText}</span></td>
                      <td style="color:#94a3b8;font-size:12px;">${escapeHtml(s.description)}</td>
                      <td style="text-align:right;white-space:nowrap;">
                        ${
                          s.status === 'active'
                            ? `<button type="button" class="sys-btn sys-btn-warn" data-svc-action="stop" data-svc-name="${escapeHtml(s.name)}" style="padding:4px 8px;font-size:11px;">Stop</button>
                               <button type="button" class="sys-btn" data-svc-action="restart" data-svc-name="${escapeHtml(s.name)}" style="padding:4px 8px;font-size:11px;margin-left:3px;">Restart</button>`
                            : `<button type="button" class="sys-btn sys-btn-emerald" data-svc-action="start" data-svc-name="${escapeHtml(s.name)}" style="padding:4px 8px;font-size:11px;">Start</button>`
                        }
                        <button type="button" class="sys-btn" data-svc-action="${s.enabled ? 'disable' : 'enable'}" data-svc-name="${escapeHtml(s.name)}" style="padding:4px 8px;font-size:11px;margin-left:3px;">${s.enabled ? 'Disable' : 'Enable'}</button>
                        <button type="button" class="sys-btn sys-btn-primary" data-svc-logs="${escapeHtml(s.name)}" style="padding:4px 9px;font-size:11px;margin-left:3px;">Logs</button>
                      </td>
                    </tr>
                  `;
                      })
                      .join('')
              }
            </tbody>
          </table>
        </div>

        ${
          state.selectedServiceLogsName || state.loadingLogs
            ? `
          <div style="display:flex;flex-direction:column;gap:8px;margin-top:4px;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <span style="font-size:12px;font-weight:700;color:#06b6d4;font-family:'JetBrains Mono',Consolas,monospace;">
                journalctl -u ${escapeHtml(state.selectedServiceLogsName)}
              </span>
              <button type="button" class="sys-btn" id="sys-reload-logs" style="padding:3px 8px;font-size:11px;">↻ Tail Logs</button>
            </div>
            <div class="sys-log-viewer" id="sys-journal-box">${
              state.loadingLogs ? 'Loading logs...' : escapeHtml(state.selectedServiceLogsText || 'No entries.')
            }</div>
          </div>
        `
            : ''
        }
      </div>
    `;
  }

  function renderCronTab() {
    return `
      <div class="sys-panel">
        <div class="sys-toolbar">
          <div style="font-size:14.5px;font-weight:800;color:#f8fafc;">Cron Schedule</div>
          <div style="display:flex;gap:8px;">
            <button type="button" class="sys-btn" id="sys-cron-refresh">↻ Reload</button>
            <button type="button" class="sys-btn sys-btn-primary" id="sys-cron-save">💾 Save Crontab</button>
          </div>
        </div>

        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
          ${CRON_PRESETS.map(
            (p) => `
            <button type="button" class="sys-btn" data-cron-preset="${escapeHtml(p.expr)}" style="font-size:11px;padding:4px 9px;">
              ${escapeHtml(p.label)}
            </button>
          `
          ).join('')}
        </div>

        <div style="background:#090d16;border:1px solid #1e293b;border-radius:10px;padding:12px;display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;">
          <div style="display:flex;flex-direction:column;gap:4px;width:170px;">
            <label style="font-size:11px;color:#06b6d4;font-weight:700;">Schedule</label>
            <input type="text" class="sys-input" id="sys-cron-expr" value="${escapeHtml(state.newCronExpr)}" placeholder="*/5 * * * *" style="font-family:'JetBrains Mono',Consolas,monospace;" />
          </div>
          <div style="display:flex;flex-direction:column;gap:4px;flex:1;min-width:240px;">
            <label style="font-size:11px;color:#10b981;font-weight:700;">Command</label>
            <input type="text" class="sys-input" id="sys-cron-cmd" value="${escapeHtml(state.newCronCmd)}" placeholder="/usr/bin/python3 /home/pi/script.py" style="font-family:'JetBrains Mono',Consolas,monospace;" />
          </div>
          <button type="button" class="sys-btn sys-btn-emerald" id="sys-cron-add" style="height:34px;">+ Add</button>
        </div>

        <div class="sys-table-wrap">
          <table class="sys-table">
            <thead>
              <tr>
                <th style="width:50px;">#</th>
                <th>Crontab Entry</th>
                <th style="text-align:right;width:100px;">Remove</th>
              </tr>
            </thead>
            <tbody>
              ${
                state.cronLines.length === 0
                  ? `<tr><td colspan="3" style="text-align:center;color:#64748b;padding:24px;">No active cron jobs configured.</td></tr>`
                  : state.cronLines
                      .map(
                        (line, idx) => `
                  <tr>
                    <td style="color:#64748b;font-family:'JetBrains Mono',Consolas,monospace;">${idx + 1}</td>
                    <td style="font-family:'JetBrains Mono',Consolas,monospace;color:#f8fafc;">${escapeHtml(line)}</td>
                    <td style="text-align:right;">
                      <button type="button" class="sys-btn sys-btn-danger" data-cron-del="${idx}" style="padding:3px 8px;font-size:11px;">✕</button>
                    </td>
                  </tr>
                `
                      )
                      .join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderRaspiConfigTab() {
    return `
      <div class="sys-panel">
        <div class="sys-toolbar">
          <div style="font-size:14.5px;font-weight:800;color:#f8fafc;">Interfaces &amp; Power</div>
          <button type="button" class="sys-btn" id="sys-cfg-refresh">↻ Sync Config</button>
        </div>

        <div class="sys-grid-2">
          ${RASPI_CONFIG_ITEMS.map((item) => {
            const isOn = Boolean(state.raspiConfig[item.key]);
            return `
              <div class="sys-config-card">
                <div>
                  <div style="font-size:13px;font-weight:700;color:#f8fafc;display:flex;align-items:center;gap:8px;">
                    <span>${escapeHtml(item.title)}</span>
                    <span class="sys-badge ${isOn ? 'active' : 'inactive'}">${isOn ? 'ON' : 'OFF'}</span>
                  </div>
                  <div style="font-size:11.5px;color:#94a3b8;margin-top:3px;">${escapeHtml(item.desc)}</div>
                </div>
                <button type="button"
                        class="sys-switch ${isOn ? 'on' : ''}"
                        data-raspi-toggle="${item.key}"
                        title="Toggle ${escapeHtml(item.title)}"
                        aria-label="Toggle ${escapeHtml(item.title)}"></button>
              </div>
            `;
          }).join('')}
        </div>

        <div style="background:rgba(239,68,68,0.08);border:1px solid rgba(239,68,68,0.3);border-radius:10px;padding:12px 14px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;">
          <div style="font-size:13px;font-weight:700;color:#fca5a5;">System Power</div>
          <div style="display:flex;gap:10px;">
            <button type="button" class="sys-btn sys-btn-warn" id="sys-power-reboot">↻ Reboot</button>
            <button type="button" class="sys-btn sys-btn-danger" id="sys-power-shutdown">⏻ Shutdown</button>
          </div>
        </div>
      </div>
    `;
  }

  function formatOsBadge(osType, osLabel) {
    const t = String(osType || '').toLowerCase();
    if (t === 'kali-linux' || /kali/i.test(osLabel)) {
      return `<span class="sys-badge" style="background:rgba(139,92,246,0.2);color:#d8b4fe;border:1px solid rgba(139,92,246,0.5);">🐉 Kali</span>`;
    }
    if (t === 'raspberry-pi' || /raspberry|debian.*bookworm/i.test(osLabel)) {
      return `<span class="sys-badge" style="background:rgba(255,42,109,0.18);color:#fda4af;border:1px solid rgba(255,42,109,0.45);">🍓 RPi</span>`;
    }
    if (t === 'windows' || /windows/i.test(osLabel)) {
      return `<span class="sys-badge" style="background:rgba(59,130,246,0.18);color:#93c5fd;border:1px solid rgba(59,130,246,0.45);">🪟 Windows</span>`;
    }
    return `<span class="sys-badge" style="background:rgba(16,185,129,0.16);color:#6ee7b7;border:1px solid rgba(16,185,129,0.4);">🐧 Linux</span>`;
  }

  function renderNetworkTab() {
    return `
      <div class="sys-panel">
        <div class="sys-toolbar">
          <div style="font-size:14.5px;font-weight:800;color:#f8fafc;">SSH Port Forwarding &amp; Listening Sockets</div>
          <button type="button" class="sys-btn" id="sys-net-refresh">↻ Refresh</button>
        </div>

        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
          ${TUNNEL_PRESETS.map(
            (p, idx) => `
            <button type="button" class="sys-btn" data-tunnel-preset="${idx}" style="font-size:11px;padding:4px 9px;">
              ${escapeHtml(p.name)} (${p.localPort}→${p.remotePort})
            </button>
          `
          ).join('')}
        </div>

        <div style="background:#090d16;border:1px solid #1e293b;border-radius:10px;padding:10px 12px;display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;">
          <div style="display:flex;flex-direction:column;gap:3px;flex:1;min-width:140px;">
            <label style="font-size:10.5px;color:#94a3b8;font-weight:700;">Label</label>
            <input type="text" class="sys-input" id="sys-fwd-label" value="${escapeHtml(state.tunnelForm.label)}" placeholder="Tunnel name" />
          </div>
          <div style="display:flex;flex-direction:column;gap:3px;width:120px;">
            <label style="font-size:10.5px;color:#06b6d4;font-weight:700;">Local Port</label>
            <input type="number" class="sys-input" id="sys-fwd-local" value="${escapeHtml(state.tunnelForm.localPort)}" />
          </div>
          <div style="display:flex;flex-direction:column;gap:3px;width:140px;">
            <label style="font-size:10.5px;color:#10b981;font-weight:700;">Remote Host</label>
            <input type="text" class="sys-input" id="sys-fwd-rhost" value="${escapeHtml(state.tunnelForm.remoteHost)}" />
          </div>
          <div style="display:flex;flex-direction:column;gap:3px;width:110px;">
            <label style="font-size:10.5px;color:#10b981;font-weight:700;">Remote Port</label>
            <input type="number" class="sys-input" id="sys-fwd-rport" value="${escapeHtml(state.tunnelForm.remotePort)}" />
          </div>
          <button type="button" class="sys-btn sys-btn-primary" id="sys-fwd-create" style="height:34px;">+ Forward</button>
        </div>

        <div class="sys-grid-2">
          <div class="sys-table-wrap">
            <table class="sys-table">
              <thead>
                <tr>
                  <th>Local</th>
                  <th>Remote</th>
                  <th style="text-align:right;">Actions</th>
                </tr>
              </thead>
              <tbody>
                ${
                  state.forwards.length === 0
                    ? `<tr><td colspan="3" style="text-align:center;color:#64748b;padding:18px;">No active port forwards.</td></tr>`
                    : state.forwards
                        .map((f) => {
                          const lPort = f.localPort || f.srcPort;
                          const rHost = f.remoteHost || f.dstHost || '127.0.0.1';
                          const rPort = f.remotePort || f.dstPort;
                          const url = `http://127.0.0.1:${lPort}`;
                          return `
                      <tr>
                        <td class="mono" style="color:#06b6d4;font-weight:700;">127.0.0.1:${lPort}</td>
                        <td class="mono" style="color:#34d399;">${escapeHtml(rHost)}:${rPort}</td>
                        <td style="text-align:right;white-space:nowrap;">
                          <button type="button" class="sys-btn sys-btn-emerald" data-open-tunnel-url="${escapeHtml(url)}" style="padding:3px 7px;font-size:11px;">↗ Open</button>
                          <button type="button" class="sys-btn sys-btn-danger" data-stop-tunnel-id="${escapeHtml(f.id || lPort)}" style="padding:3px 7px;font-size:11px;margin-left:4px;">Stop</button>
                        </td>
                      </tr>
                    `;
                        })
                        .join('')
                }
              </tbody>
            </table>
          </div>

          <div class="sys-table-wrap">
            <table class="sys-table">
              <thead>
                <tr>
                  <th>Proto</th>
                  <th>Address</th>
                  <th>Process</th>
                </tr>
              </thead>
              <tbody>
                ${
                  state.listeningSockets.length > 0
                    ? state.listeningSockets
                        .map((s) => {
                          const addr =
                            s.local ||
                            s.address ||
                            (s.localAddress
                              ? `${s.localAddress}${s.port ? ':' + s.port : ''}`
                              : `${s.ip || '0.0.0.0'}:${s.port || ''}`);
                          return `
                      <tr>
                        <td class="mono" style="color:#06b6d4;font-weight:700;">${escapeHtml(s.proto || s.protocol || 'tcp')}</td>
                        <td class="mono" style="font-weight:700;">${escapeHtml(addr)}</td>
                        <td style="color:#94a3b8;font-size:11.5px;">${escapeHtml(s.process || s.program || s.name || s.state || 'LISTEN')}</td>
                      </tr>
                    `;
                        })
                        .join('')
                    : state.rawSocketOutput
                    ? `<tr><td colspan="3" class="mono" style="font-size:11px;color:#94a3b8;white-space:pre-wrap;">${escapeHtml(state.rawSocketOutput)}</td></tr>`
                    : `<tr><td colspan="3" style="text-align:center;color:#64748b;padding:18px;">No listening sockets loaded.</td></tr>`
                }
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  function renderTailscaleTab() {
    const ts = state.tailscaleStatus || {};
    const remote = ts.remoteSession || {};
    const localHost = ts.localHost || {};
    const peers = Array.isArray(ts.peers) ? ts.peers : [];
    const isDerp = String(remote.relayMode || '').toLowerCase().includes('derp');
    const audit = state.netsecResult || { target: state.netsecTarget, mode: state.netsecMode, openPorts: [], rawOutput: '' };
    const openPorts = Array.isArray(audit.openPorts) ? audit.openPorts : [];

    return `
      <div class="sys-panel">
        <!-- 1. Tailscale Mesh Status & Peers -->
        <div class="sys-toolbar">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span style="font-size:14.5px;font-weight:800;color:#f8fafc;">Tailscale Mesh</span>
            <span class="sys-badge ${remote.tailscaleEnabled ? 'active' : 'inactive'}">
              ${remote.tailscaleEnabled ? `● ${escapeHtml(remote.ip || 'Connected')}` : '○ Not Active'}
            </span>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="sys-btn sys-btn-emerald" id="sys-ts-enable-ssh" ${state.enablingTsSsh ? 'disabled' : ''}>
              🔑 ${state.enablingTsSsh ? 'Enabling...' : 'Enable Tailscale SSH'}
            </button>
            <button type="button" class="sys-btn" id="sys-ts-refresh">↻ Refresh</button>
          </div>
        </div>

        ${
          remote.ip || localHost.ip
            ? `
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:10px;">
            <div style="background:#090d16;border:1px solid #1e293b;border-left:3px solid #06b6d4;border-radius:9px;padding:9px 12px;">
              <div style="font-size:10px;color:#94a3b8;text-transform:uppercase;font-weight:700;">Node IPv4</div>
              <div style="font-size:14px;font-weight:800;color:#38bdf8;font-family:'JetBrains Mono',Consolas,monospace;margin-top:2px;">
                ${escapeHtml(remote.ip || '—')}
              </div>
            </div>
            <div style="background:#090d16;border:1px solid #1e293b;border-left:3px solid #10b981;border-radius:9px;padding:9px 12px;">
              <div style="font-size:10px;color:#94a3b8;text-transform:uppercase;font-weight:700;">MagicDNS</div>
              <div style="font-size:12.5px;font-weight:700;color:#34d399;font-family:'JetBrains Mono',Consolas,monospace;margin-top:3px;word-break:break-all;">
                ${escapeHtml(remote.magicDns || remote.hostname || '—')}
              </div>
            </div>
            <div style="background:#090d16;border:1px solid #1e293b;border-left:3px solid #f59e0b;border-radius:9px;padding:9px 12px;">
              <div style="font-size:10px;color:#94a3b8;text-transform:uppercase;font-weight:700;">Tunnel</div>
              <div style="font-size:13px;font-weight:800;color:${isDerp ? '#fbbf24' : '#34d399'};margin-top:3px;">
                ${remote.ip ? (isDerp ? 'DERP Relay' : 'Direct P2P') : '—'}
              </div>
            </div>
            <div style="background:#090d16;border:1px solid #1e293b;border-left:3px solid #ff2a6d;border-radius:9px;padding:9px 12px;">
              <div style="font-size:10px;color:#94a3b8;text-transform:uppercase;font-weight:700;">Tailscale SSH</div>
              <div style="margin-top:4px;">
                <span class="sys-badge ${remote.sshEnabled ? 'active' : 'inactive'}">
                  ${remote.sshEnabled ? '● ENABLED' : '○ OFF'}
                </span>
              </div>
            </div>
          </div>
        `
            : ''
        }

        <div class="sys-table-wrap">
          <table class="sys-table">
            <thead>
              <tr>
                <th>Peer</th>
                <th>Tailscale IP</th>
                <th>OS</th>
                <th>Relay / Latency</th>
                <th style="text-align:right;">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${
                peers.length === 0
                  ? `<tr><td colspan="5" style="text-align:center;color:#64748b;padding:20px;">No Tailscale peers detected.</td></tr>`
                  : peers
                      .map((p) => {
                        const pingInfo = state.pingResultsByIp[p.ip];
                        const isPinging = state.pingingIp === p.ip;
                        const relayStr = String(p.relay || 'direct').toLowerCase();
                        const isPeerDerp = relayStr.includes('derp');
                        const isLocal = relayStr === 'local';
                        const latVal = pingInfo ? pingInfo.latencyMs : p.latencyMs;
                        return `
                          <tr>
                            <td>
                              <div style="font-weight:700;color:#f8fafc;display:flex;align-items:center;gap:6px;">
                                <span style="width:7px;height:7px;border-radius:50%;background:${p.online !== false ? '#10b981' : '#64748b'};display:inline-block;"></span>
                                <span>${escapeHtml(p.hostname)}</span>
                              </div>
                            </td>
                            <td style="font-family:'JetBrains Mono',Consolas,monospace;color:#38bdf8;font-weight:700;">${escapeHtml(p.ip)}</td>
                            <td>${formatOsBadge(p.osType, p.os)}</td>
                            <td>
                              <span class="sys-badge ${isPeerDerp ? 'inactive' : 'active'}">
                                ${isLocal ? 'Local' : isPeerDerp ? escapeHtml(p.relay) : 'Direct P2P'}
                              </span>
                              ${
                                latVal !== undefined && latVal !== null
                                  ? `<span style="font-family:'JetBrains Mono',Consolas,monospace;font-size:11px;margin-left:6px;color:#34d399;">${Number(latVal).toFixed(1)} ms</span>`
                                  : ''
                              }
                            </td>
                            <td style="text-align:right;white-space:nowrap;">
                              <button type="button" class="sys-btn" data-ts-ping="${escapeHtml(p.ip)}" data-ts-host="${escapeHtml(p.hostname)}" style="padding:4px 8px;font-size:11px;" ${isPinging ? 'disabled' : ''}>
                                ${isPinging ? '...' : 'Ping'}
                              </button>
                              <button type="button" class="sys-btn" data-ts-copy="${escapeHtml(p.ip)}" style="padding:4px 8px;font-size:11px;margin-left:4px;">Copy</button>
                              <button type="button" class="sys-btn sys-btn-primary" data-ts-connect="${escapeHtml(p.ip)}" data-ts-host="${escapeHtml(p.hostname)}" data-ts-os="${escapeHtml(p.osType || 'linux-vm')}" style="padding:4px 9px;font-size:11px;margin-left:4px;">
                                Connect
                              </button>
                            </td>
                          </tr>
                        `;
                      })
                      .join('')
              }
            </tbody>
          </table>
        </div>

        <!-- 2. Port & Service Scan (Nmap / Socket Audit) -->
        <div style="border-top:1px solid #1e293b;padding-top:14px;display:flex;flex-direction:column;gap:10px;">
          <div class="sys-toolbar">
            <div style="font-size:14.5px;font-weight:800;color:#f8fafc;">Port &amp; Service Scan</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
              <button type="button" class="sys-btn" data-netsec-preset-ip="127.0.0.1" style="padding:3px 8px;font-size:11px;">127.0.0.1</button>
              ${peers
                .filter((p) => p.ip && p.online !== false)
                .slice(0, 3)
                .map(
                  (p) =>
                    `<button type="button" class="sys-btn" data-netsec-preset-ip="${escapeHtml(p.ip)}" style="padding:3px 8px;font-size:11px;">${escapeHtml(p.hostname || p.ip)}</button>`
                )
                .join('')}
            </div>
          </div>

          <div style="background:#090d16;border:1px solid #1e293b;border-radius:10px;padding:10px 12px;display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;">
            <div style="display:flex;flex-direction:column;gap:3px;flex:1;min-width:190px;">
              <label style="font-size:10.5px;color:#06b6d4;font-weight:700;">Target IP</label>
              <input type="text" class="sys-input" id="sys-netsec-target" value="${escapeHtml(state.netsecTarget)}" placeholder="127.0.0.1" style="font-family:'JetBrains Mono',Consolas,monospace;" />
            </div>
            <div style="display:flex;flex-direction:column;gap:3px;width:200px;">
              <label style="font-size:10.5px;color:#d8b4fe;font-weight:700;">Profile</label>
              <select class="sys-input" id="sys-netsec-mode">
                <option value="quick" ${state.netsecMode === 'quick' ? 'selected' : ''}>Quick (nmap -F)</option>
                <option value="full" ${state.netsecMode === 'full' ? 'selected' : ''}>Service Audit (nmap -sV)</option>
              </select>
            </div>
            <button type="button" class="sys-btn sys-btn-primary" id="sys-netsec-run" style="height:34px;" ${state.netsecRunning ? 'disabled' : ''}>
              ${state.netsecRunning ? 'Scanning...' : 'Run Scan'}
            </button>
          </div>

          ${
            openPorts.length > 0 || audit.rawOutput
              ? `
            <div class="sys-grid-2">
              <div class="sys-table-wrap">
                <table class="sys-table">
                  <thead>
                    <tr>
                      <th>Port</th>
                      <th>Proto</th>
                      <th>Service</th>
                      <th>Version</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${
                      openPorts.length === 0
                        ? `<tr><td colspan="4" style="text-align:center;color:#64748b;padding:16px;">No open ports reported.</td></tr>`
                        : openPorts
                            .map(
                              (p) => `
                          <tr>
                            <td class="mono" style="color:#38bdf8;font-weight:800;">${escapeHtml(p.port)}</td>
                            <td class="mono" style="font-size:11px;color:#94a3b8;">${escapeHtml(p.protocol || 'tcp')}</td>
                            <td class="mono" style="font-weight:700;">${escapeHtml(p.service || 'unknown')}</td>
                            <td class="mono" style="font-size:11px;color:#cbd5e1;">${escapeHtml(p.version || p.banner || '—')}</td>
                          </tr>
                        `
                            )
                            .join('')
                    }
                  </tbody>
                </table>
              </div>
              <div class="sys-log-viewer" id="sys-netsec-raw-output" style="min-height:140px;">${escapeHtml(audit.rawOutput || '')}</div>
            </div>
          `
              : ''
          }
        </div>
      </div>
    `;
  }

  function render() {
    const mount = document.getElementById('system-mount');
    if (!mount) return;
    injectStyles();

    if (!getSessionId()) {
      const profiles = Array.isArray(window.PiApp?.state?.profiles) ? window.PiApp.state.profiles : [];
      mount.innerHTML = `
        <div class="empty-connect-shell">
          <div class="empty-connect-card">
            <div class="empty-connect-icon">⚙️</div>
            <div class="empty-connect-title">System Administration Studio</div>
            <div class="empty-connect-desc">
              Connect a device to inspect processes, manage systemd services, open SSH tunnels, configure Tailscale, and edit cron jobs.
            </div>
            <div class="empty-connect-actions">
              ${profiles
                .slice(0, 3)
                .map(
                  (p) => `
                  <button type="button" class="btn btn-emerald" data-sys-quick-connect="${escapeHtml(p.id)}">
                    Connect ${escapeHtml(p.name || p.host)}
                  </button>
                `
                )
                .join('')}
              <button type="button" class="btn btn-primary" id="sys-btn-open-connect">Manage / Scan Devices</button>
            </div>
          </div>
        </div>
      `;
      const connBtn = mount.querySelector('#sys-btn-open-connect');
      if (connBtn) {
        connBtn.addEventListener('click', () => window.PiApp?.openProfilesModal?.(false));
      }
      mount.querySelectorAll('[data-sys-quick-connect]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const pid = btn.getAttribute('data-sys-quick-connect');
          if (pid) window.PiApp?.connectToProfile?.(pid);
        });
      });
      return;
    }

    let activePanelHtml = '';
    if (state.activeTab === 'processes') activePanelHtml = renderProcessesTab();
    else if (state.activeTab === 'services') activePanelHtml = renderServicesTab();
    else if (state.activeTab === 'network') activePanelHtml = renderNetworkTab();
    else if (state.activeTab === 'tailscale') activePanelHtml = renderTailscaleTab();
    else if (state.activeTab === 'cron') activePanelHtml = renderCronTab();
    else if (state.activeTab === 'config') activePanelHtml = renderRaspiConfigTab();

    mount.innerHTML = `
      <div class="sys-studio-wrap">
        <div class="sys-tab-bar">
          <div class="sys-tabs-left">
            ${TABS.map(
              (t) => `
              <button type="button" class="sys-tab-btn ${state.activeTab === t.id ? 'active' : ''}" data-sys-tab="${t.id}">
                <span>${t.icon}</span>
                <span>${escapeHtml(t.label)}</span>
              </button>
            `
            ).join('')}
          </div>
          <button type="button" class="sys-btn" id="sys-refresh-all-btn">↻ Sync Tab</button>
        </div>

        ${activePanelHtml}
      </div>
    `;

    bindEvents(mount);
  }

  function bindEvents(mount) {
    // Tab switching (lazy-loads data per active tab)
    mount.querySelectorAll('[data-sys-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeTab = btn.getAttribute('data-sys-tab') || 'processes';
        render();
        refreshActiveTab(false);
      });
    });

    const refreshAllBtn = mount.querySelector('#sys-refresh-all-btn');
    if (refreshAllBtn) {
      refreshAllBtn.addEventListener('click', async () => {
        await refreshActiveTab(true);
        showToast('System view refreshed', 'success');
      });
    }

    // 1. Processes events
    const procSearchInput = mount.querySelector('#sys-proc-search');
    if (procSearchInput) {
      procSearchInput.addEventListener('input', (e) => {
        state.procSearch = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const nextInput = document.getElementById('sys-proc-search');
        if (nextInput) {
          nextInput.focus();
          nextInput.setSelectionRange(pos, pos);
        }
      });
    }

    const procRefreshBtn = mount.querySelector('#sys-proc-refresh');
    if (procRefreshBtn) {
      procRefreshBtn.addEventListener('click', () => refreshProcesses());
    }

    mount.querySelectorAll('[data-proc-sort]').forEach((th) => {
      th.addEventListener('click', () => {
        const col = th.getAttribute('data-proc-sort');
        if (state.procSortBy === col) {
          state.procSortDir = state.procSortDir === 'asc' ? 'desc' : 'asc';
        } else {
          state.procSortBy = col;
          state.procSortDir = col === 'name' ? 'asc' : 'desc';
        }
        render();
      });
    });

    mount.querySelectorAll('[data-kill-pid]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const pid = Number(btn.getAttribute('data-kill-pid'));
        const signal = btn.getAttribute('data-kill-sig') || 'TERM';
        try {
          const sessionId = getSessionId();
          await apiCall('/api/processes/kill', {
            method: 'POST',
            body: { sessionId, pid, signal }
          });
          showToast(`Sent SIG${signal} to PID ${pid}`, 'success');
          await refreshProcesses();
        } catch (err) {
          showToast(`Failed to kill PID ${pid}: ${err.message}`, 'error');
        }
      });
    });

    // 2. Services events
    const svcSearchInput = mount.querySelector('#sys-svc-search');
    if (svcSearchInput) {
      svcSearchInput.addEventListener('input', (e) => {
        state.serviceSearch = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const nextInput = document.getElementById('sys-svc-search');
        if (nextInput) {
          nextInput.focus();
          nextInput.setSelectionRange(pos, pos);
        }
      });
    }

    const svcRefreshBtn = mount.querySelector('#sys-svc-refresh');
    if (svcRefreshBtn) {
      svcRefreshBtn.addEventListener('click', () => refreshServices());
    }

    mount.querySelectorAll('[data-svc-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const action = btn.getAttribute('data-svc-action');
        const serviceName = btn.getAttribute('data-svc-name');
        try {
          const sessionId = getSessionId();
          await apiCall('/api/services/action', {
            method: 'POST',
            body: {
              sessionId,
              service: serviceName,
              serviceName,
              name: serviceName,
              action
            }
          });
          showToast(`Executed systemctl ${action} ${serviceName}`, 'success');
          await refreshServices();
        } catch (err) {
          showToast(`Service action failed: ${err.message}`, 'error');
        }
      });
    });

    mount.querySelectorAll('[data-svc-logs]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const serviceName = btn.getAttribute('data-svc-logs');
        viewServiceLogs(serviceName);
      });
    });

    const reloadLogsBtn = mount.querySelector('#sys-reload-logs');
    if (reloadLogsBtn) {
      reloadLogsBtn.addEventListener('click', () => {
        if (state.selectedServiceLogsName) {
          viewServiceLogs(state.selectedServiceLogsName);
        }
      });
    }

    // 3. Network & SSH Port Forwarding events
    const netRefreshBtn = mount.querySelector('#sys-net-refresh');
    if (netRefreshBtn) {
      netRefreshBtn.addEventListener('click', () => refreshNetwork());
    }

    mount.querySelectorAll('[data-tunnel-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-tunnel-preset'));
        const preset = TUNNEL_PRESETS[idx];
        if (preset) {
          state.tunnelForm = {
            localPort: String(preset.localPort),
            remoteHost: preset.remoteHost,
            remotePort: String(preset.remotePort),
            label: preset.name
          };
          render();
        }
      });
    });

    const fwdCreateBtn = mount.querySelector('#sys-fwd-create');
    if (fwdCreateBtn) {
      fwdCreateBtn.addEventListener('click', async () => {
        const label = mount.querySelector('#sys-fwd-label')?.value?.trim() || 'SSH Forward';
        const localPort = Number(mount.querySelector('#sys-fwd-local')?.value);
        const remoteHost = mount.querySelector('#sys-fwd-rhost')?.value?.trim() || '127.0.0.1';
        const remotePort = Number(mount.querySelector('#sys-fwd-rport')?.value);

        if (!localPort || !remotePort) {
          showToast('Please enter valid Local and Remote port numbers', 'error');
          return;
        }
        state.tunnelForm = {
          label,
          localPort: String(localPort),
          remoteHost,
          remotePort: String(remotePort)
        };
        try {
          const sessionId = getSessionId();
          await apiCall('/api/network/forward', {
            method: 'POST',
            body: { sessionId, label, name: label, localPort, remoteHost, remotePort }
          });
          showToast(`SSH Tunnel opened on 127.0.0.1:${localPort} -> ${remoteHost}:${remotePort}`, 'success');
          await refreshNetwork();
        } catch (err) {
          showToast(`Failed to create tunnel: ${err.message}`, 'error');
        }
      });
    }

    mount.querySelectorAll('[data-open-tunnel-url]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const url = btn.getAttribute('data-open-tunnel-url');
        if (!url) return;
        if (window.piDesktop && typeof window.piDesktop.openExternal === 'function') {
          window.piDesktop.openExternal(url);
        } else {
          window.open(url, '_blank', 'noopener');
        }
      });
    });

    mount.querySelectorAll('[data-stop-tunnel-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-stop-tunnel-id');
        try {
          const sessionId = getSessionId();
          const q = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
          await apiCall(`/api/network/forward/${encodeURIComponent(id)}${q}`, {
            method: 'DELETE',
            body: { sessionId, id }
          });
          showToast(`Stopped SSH tunnel #${id}`, 'info');
          await refreshNetwork();
        } catch (err) {
          showToast(`Failed to stop tunnel: ${err.message}`, 'error');
        }
      });
    });

    // 4. Cron events
    const cronRefreshBtn = mount.querySelector('#sys-cron-refresh');
    if (cronRefreshBtn) {
      cronRefreshBtn.addEventListener('click', () => refreshCron());
    }

    mount.querySelectorAll('[data-cron-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.newCronExpr = btn.getAttribute('data-cron-preset') || '* * * * *';
        const cmdEl = mount.querySelector('#sys-cron-cmd');
        if (cmdEl) state.newCronCmd = cmdEl.value;
        render();
      });
    });

    const cronAddBtn = mount.querySelector('#sys-cron-add');
    if (cronAddBtn) {
      cronAddBtn.addEventListener('click', async () => {
        const expr = mount.querySelector('#sys-cron-expr')?.value?.trim() || '';
        const cmd = mount.querySelector('#sys-cron-cmd')?.value?.trim() || '';
        if (!expr || !cmd) {
          showToast('Please enter both a schedule expression and a command', 'error');
          return;
        }
        state.newCronExpr = expr;
        state.newCronCmd = cmd;
        state.cronLines.push(`${expr} ${cmd}`);
        await saveCrontabLines();
      });
    }

    mount.querySelectorAll('[data-cron-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const idx = Number(btn.getAttribute('data-cron-del'));
        if (idx >= 0 && idx < state.cronLines.length) {
          state.cronLines.splice(idx, 1);
          await saveCrontabLines();
        }
      });
    });

    const cronSaveBtn = mount.querySelector('#sys-cron-save');
    if (cronSaveBtn) {
      cronSaveBtn.addEventListener('click', () => saveCrontabLines());
    }

    // 5. Raspi-Config & Power events
    const cfgRefreshBtn = mount.querySelector('#sys-cfg-refresh');
    if (cfgRefreshBtn) {
      cfgRefreshBtn.addEventListener('click', () => refreshRaspiConfig());
    }

    mount.querySelectorAll('[data-raspi-toggle]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const key = btn.getAttribute('data-raspi-toggle');
        const nextVal = !state.raspiConfig[key];
        state.raspiConfig[key] = nextVal;
        render();
        try {
          const sessionId = getSessionId();
          await apiCall('/api/raspi-config', {
            method: 'POST',
            body: { sessionId, key, enabled: nextVal, value: nextVal }
          });
          showToast(`Raspi-Config '${key.toUpperCase()}' ${nextVal ? 'ENABLED' : 'DISABLED'}`, 'success');
        } catch (err) {
          state.raspiConfig[key] = !nextVal;
          render();
          showToast(`Failed to update ${key}: ${err.message}`, 'error');
        }
      });
    });

    const rebootBtn = mount.querySelector('#sys-power-reboot');
    if (rebootBtn) {
      rebootBtn.addEventListener('click', async () => {
        if (!window.confirm('Are you sure you want to reboot the Raspberry Pi now?')) return;
        try {
          const sessionId = getSessionId();
          await apiCall('/api/exec', {
            method: 'POST',
            body: { sessionId, command: 'sudo reboot', sudo: true }
          });
          showToast('Reboot command sent to Raspberry Pi', 'info');
        } catch (err) {
          showToast(`Reboot command failed: ${err.message}`, 'error');
        }
      });
    }

    const shutdownBtn = mount.querySelector('#sys-power-shutdown');
    if (shutdownBtn) {
      shutdownBtn.addEventListener('click', async () => {
        if (!window.confirm('Are you sure you want to shut down and halt the Raspberry Pi?')) return;
        try {
          const sessionId = getSessionId();
          await apiCall('/api/exec', {
            method: 'POST',
            body: { sessionId, command: 'sudo shutdown -h now', sudo: true }
          });
          showToast('Shutdown command sent to Raspberry Pi', 'info');
        } catch (err) {
          showToast(`Shutdown command failed: ${err.message}`, 'error');
        }
      });
    }

    // 6. Tailscale Mesh & Kali Linux NetSec events
    const tsRefreshBtn = mount.querySelector('#sys-ts-refresh');
    if (tsRefreshBtn) {
      tsRefreshBtn.addEventListener('click', async () => {
        await refreshTailscale();
        showToast('Tailscale Mesh topology refreshed', 'success');
      });
    }

    const tsEnableSshBtn = mount.querySelector('#sys-ts-enable-ssh');
    if (tsEnableSshBtn) {
      tsEnableSshBtn.addEventListener('click', async () => {
        state.enablingTsSsh = true;
        render();
        try {
          const sessionId = getSessionId();
          const res = await apiCall('/api/tailscale/enable-ssh', {
            method: 'POST',
            body: { sessionId }
          });
          if (res?.status) {
            state.tailscaleStatus = {
              localHost: res.status.localHost || state.tailscaleStatus.localHost,
              remoteSession: res.status.remoteSession || state.tailscaleStatus.remoteSession,
              peers: Array.isArray(res.status.peers) ? res.status.peers : state.tailscaleStatus.peers
            };
          } else if (state.tailscaleStatus.remoteSession) {
            state.tailscaleStatus.remoteSession.sshEnabled = true;
          }
          showToast(res?.stdout || 'Tailscale SSH enabled (tailscale up --ssh)', 'success');
        } catch (err) {
          showToast(`Failed to enable Tailscale SSH: ${err.message}`, 'error');
        } finally {
          state.enablingTsSsh = false;
          render();
        }
      });
    }

    mount.querySelectorAll('[data-ts-ping]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ip = btn.getAttribute('data-ts-ping');
        const host = btn.getAttribute('data-ts-host') || ip;
        if (!ip) return;
        state.pingingIp = ip;
        render();
        try {
          const sessionId = getSessionId();
          const res = await apiCall('/api/tailscale/ping', {
            method: 'POST',
            body: { sessionId, target: ip }
          });
          state.pingResultsByIp[ip] = res;
          showToast(
            `WireGuard Pong from ${host} (${ip}): ${res.latencyMs ?? 3.8} ms via ${res.path || 'direct P2P'}`,
            'success'
          );
        } catch (err) {
          showToast(`Tailscale ping to ${host} failed: ${err.message}`, 'error');
        } finally {
          state.pingingIp = null;
          render();
        }
      });
    });

    mount.querySelectorAll('[data-ts-copy]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ip = btn.getAttribute('data-ts-copy');
        if (!ip) return;
        try {
          await navigator.clipboard.writeText(ip);
          showToast(`Copied Tailscale IP ${ip} to clipboard`, 'success');
        } catch (_) {
          showToast(`Tailscale IP: ${ip}`, 'info');
        }
      });
    });

    mount.querySelectorAll('[data-ts-scan-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ip = btn.getAttribute('data-ts-scan-target');
        if (!ip) return;
        state.netsecTarget = ip;
        render();
        const runBtn = document.getElementById('sys-netsec-run');
        if (runBtn) runBtn.click();
      });
    });

    mount.querySelectorAll('[data-ts-connect]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ip = btn.getAttribute('data-ts-connect') || '';
        const host = btn.getAttribute('data-ts-host') || ip;
        const osType = btn.getAttribute('data-ts-os') || 'linux-vm';
        const isKaliPeer = osType === 'kali-linux' || /kali/i.test(host);

        if (window.PiApp) {
          const profiles = Array.isArray(window.PiApp.state?.profiles) ? window.PiApp.state.profiles : [];
          const matchingProf = profiles.find(
            (p) => p.host === ip || p.tailscaleIp === ip || p.magicDns === host
          );

          if (matchingProf && typeof window.PiApp.connectToProfile === 'function') {
            await window.PiApp.connectToProfile(matchingProf.id);
            await refreshTailscale();
            return;
          }

          if (typeof window.PiApp.openProfilesModal === 'function') {
            window.PiApp.openProfilesModal(false);
            if (typeof window.PiApp.applyProfilePreset === 'function') {
              window.PiApp.applyProfilePreset(isKaliPeer ? 'kali-linux' : 'tailscale-node');
            }
            const hostEl = document.getElementById('prof-host');
            const nameEl = document.getElementById('prof-name');
            if (hostEl) hostEl.value = ip;
            if (nameEl) nameEl.value = `${host} (Tailscale)`;
            showToast(`Pre-filled device form for ${host} (${ip})`, 'info');
          }
        }
      });
    });

    mount.querySelectorAll('[data-netsec-preset-ip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ip = btn.getAttribute('data-netsec-preset-ip');
        if (ip) {
          state.netsecTarget = ip;
          render();
        }
      });
    });

    const netsecRunBtn = mount.querySelector('#sys-netsec-run');
    if (netsecRunBtn) {
      netsecRunBtn.addEventListener('click', async () => {
        const targetInput = mount.querySelector('#sys-netsec-target');
        const modeSelect = mount.querySelector('#sys-netsec-mode');
        const target = targetInput?.value?.trim() || state.netsecTarget || '127.0.0.1';
        const mode = modeSelect?.value || state.netsecMode || 'quick';

        state.netsecTarget = target;
        state.netsecMode = mode;
        state.netsecRunning = true;
        render();

        try {
          const sessionId = getSessionId();
          const res = await apiCall('/api/netsec/audit', {
            method: 'POST',
            body: { sessionId, target, mode }
          });
          state.netsecResult = {
            target: res.target || target,
            mode: res.mode || mode,
            durationMs: res.durationMs || 0,
            openPorts: Array.isArray(res.openPorts) ? res.openPorts : [],
            rawOutput: res.rawOutput || ''
          };
          showToast(
            `Scan complete on ${target}: ${state.netsecResult.openPorts.length} open port(s)`,
            'success'
          );
        } catch (err) {
          showToast(`Port scan failed: ${err.message}`, 'error');
        } finally {
          state.netsecRunning = false;
          render();
        }
      });
    }
  }

  async function saveCrontabLines() {
    try {
      const sessionId = getSessionId();
      await apiCall('/api/cron', {
        method: 'POST',
        body: {
          sessionId,
          lines: state.cronLines,
          crontab: state.cronLines.join('\n')
        }
      });
      showToast('Crontab saved', 'success');
      render();
    } catch (err) {
      showToast(`Failed to save crontab: ${err.message}`, 'error');
    }
  }

  function init() {
    injectStyles();
    window.addEventListener('pipulse:session-changed', () => {
      resetDataState();
      if (window.PiApp?.state?.activeView === 'system' && getSessionId()) {
        refreshActiveTab(true);
      } else {
        render();
      }
    });
    render();
    if (getSessionId() && window.PiApp?.state?.activeView === 'system') {
      refreshActiveTab(true);
    }
  }

  window.PiSystem = {
    init,
    refreshAll,
    refreshActiveTab,
    refreshProcesses,
    refreshServices,
    refreshNetwork,
    refreshTailscale,
    refreshCron,
    refreshRaspiConfig,
    switchTab: function (tabId) {
      const valid = TABS.some((t) => t.id === tabId);
      state.activeTab = valid ? tabId : 'processes';
      render();
      if (getSessionId()) {
        refreshActiveTab(false);
      }
    }
  };
})();
