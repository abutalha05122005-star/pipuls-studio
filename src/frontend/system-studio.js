/**
 * PiPulse Studio — System Studio (Processes, Systemd Services, SSH Tunnels, Cron Scheduler, Raspi-Config)
 * Owns: window.PiSystem = { init(), refreshAll() }
 */
(function () {
  'use strict';

  const TABS = [
    { id: 'processes', label: 'Process Task Manager', badge: 'TOP / PS', icon: '⚡' },
    { id: 'services', label: 'Systemd Services & Logs', badge: 'SYSTEMCTL', icon: '⚙️' },
    { id: 'network', label: 'SSH Tunnels & Ports', badge: 'FORWARD', icon: '🌐' },
    { id: 'cron', label: 'Cron & Startup Scheduler', badge: 'CRONTAB', icon: '⏱️' },
    { id: 'config', label: 'Raspi-Config & Power', badge: 'INTERFACES', icon: '🍓' }
  ];

  const TUNNEL_PRESETS = [
    { name: 'Pi Web Server (HTTP)', localPort: 8080, remoteHost: '127.0.0.1', remotePort: 80 },
    { name: 'Node-RED Automation', localPort: 1880, remoteHost: '127.0.0.1', remotePort: 1880 },
    { name: 'VNC Remote Desktop', localPort: 5900, remoteHost: '127.0.0.1', remotePort: 5900 },
    { name: 'Cockpit Web Admin', localPort: 9090, remoteHost: '127.0.0.1', remotePort: 9090 },
    { name: 'Home Assistant', localPort: 8123, remoteHost: '127.0.0.1', remotePort: 8123 }
  ];

  const CRON_PRESETS = [
    { label: 'On Boot (@reboot)', expr: '@reboot' },
    { label: 'Every Minute (* * * * *)', expr: '* * * * *' },
    { label: 'Every 5 Mins (*/5 * * * *)', expr: '*/5 * * * *' },
    { label: 'Hourly (0 * * * *)', expr: '0 * * * *' },
    { label: 'Daily Midnight (0 0 * * *)', expr: '0 0 * * *' }
  ];

  const RASPI_CONFIG_ITEMS = [
    {
      key: 'i2c',
      title: 'I2C Bus Interface (ARM I2C1)',
      desc: 'Enable /dev/i2c-1 on GPIO 2 (SDA) & GPIO 3 (SCL) for OLED displays, RTCs, and environmental sensors.',
      dtparam: 'dtparam=i2c_arm=on'
    },
    {
      key: 'spi',
      title: 'SPI Bus Interface (SPI0)',
      desc: 'Enable high-speed Serial Peripheral Interface on GPIO 7..11 for displays, ADCs, and LoRa modules.',
      dtparam: 'dtparam=spi=on'
    },
    {
      key: 'serial',
      title: 'Serial Port (UART TX/RX)',
      desc: 'Enable hardware UART serial console & communication on GPIO 14 (TXD) & GPIO 15 (RXD).',
      dtparam: 'enable_uart=1'
    },
    {
      key: 'onewire',
      title: '1-Wire Bus Interface (w1-gpio)',
      desc: 'Enable Dallas 1-Wire protocol on GPIO 4 for DS18B20 digital temperature probes.',
      dtparam: 'dtoverlay=w1-gpio'
    },
    {
      key: 'ssh',
      title: 'OpenSSH Remote Server (sshd)',
      desc: 'Allow encrypted SSH command execution, SFTP file transfers, and port forwarding on TCP port 22.',
      dtparam: 'systemctl enable ssh'
    },
    {
      key: 'vnc',
      title: 'WayVNC / RealVNC Server',
      desc: 'Enable graphical remote desktop sharing for Raspberry Pi OS Desktop.',
      dtparam: 'systemctl enable wayvnc'
    },
    {
      key: 'camera',
      title: 'CSI Camera & Libcamera Stack',
      desc: 'Enable MIPI CSI-2 camera auto-detection for Raspberry Pi Camera Module v2 / v3 / HQ.',
      dtparam: 'camera_auto_detect=1'
    },
    {
      key: 'fan',
      title: 'Performance Mode & Active PWM Fan',
      desc: 'Enable active thermal cooling curve and responsive CPU frequency scaling on Raspberry Pi 5.',
      dtparam: 'dtparam=cooling_fan=on'
    }
  ];

  const state = {
    activeTab: 'processes',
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
      label: 'Pi Web Server (HTTP)'
    },
    // 4. Cron
    cronLines: [],
    newCronExpr: '*/5 * * * *',
    newCronCmd: '/usr/bin/python3 /home/pi/projects/sensor_logger.py >> /var/log/sensor.log 2>&1',
    // 5. Raspi-Config
    raspiConfig: {
      i2c: true,
      spi: false,
      serial: true,
      onewire: false,
      ssh: true,
      vnc: false,
      camera: true,
      fan: true
    }
  };

  function getSessionId() {
    return (
      window.PiApp?.state?.sessionId ||
      window.PiApp?.state?.activeSession?.sessionId ||
      window.PiApp?.sessionId ||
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
        transition: border-color 120ms ease;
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
    try {
      const sessionId = getSessionId();
      const q = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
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
    try {
      const sessionId = getSessionId();
      const q = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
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
          description: s.description || s.desc || `Systemd service unit (${rawName})`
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
    state.selectedServiceLogsName = serviceName;
    state.loadingLogs = true;
    render();
    try {
      const sessionId = getSessionId();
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
    try {
      const sessionId = getSessionId();
      const q = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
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
    try {
      const sessionId = getSessionId();
      const q = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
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
    try {
      const sessionId = getSessionId();
      const q = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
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

  async function refreshAll() {
    await Promise.all([
      refreshProcesses(),
      refreshServices(),
      refreshNetwork(),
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
          <div>
            <div style="font-size:15px;font-weight:800;color:#f8fafc;">⚡ Real-Time Linux Process Task Manager</div>
            <div style="font-size:12px;color:#94a3b8;">Inspect active Raspberry Pi processes, sort by CPU/RAM usage, and send SIGTERM or SIGKILL signals.</div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            <input type="text" class="sys-input" id="sys-proc-search" placeholder="Filter by PID, name, command, user..." value="${escapeHtml(state.procSearch)}" style="width:250px;" />
            <button type="button" class="sys-btn" id="sys-proc-refresh">↻ Refresh (${filtered.length})</button>
          </div>
        </div>

        <div class="sys-table-wrap">
          <table class="sys-table">
            <thead>
              <tr>
                <th class="sortable" data-proc-sort="pid">PID${sortArrow('pid')}</th>
                <th>User</th>
                <th class="sortable" data-proc-sort="name">Process Name${sortArrow('name')}</th>
                <th class="sortable" data-proc-sort="cpu">CPU %${sortArrow('cpu')}</th>
                <th class="sortable" data-proc-sort="mem">MEM %${sortArrow('mem')}</th>
                <th>Command Line</th>
                <th style="text-align:right;">Signal Actions</th>
              </tr>
            </thead>
            <tbody>
              ${
                filtered.length === 0
                  ? `<tr><td colspan="7" style="text-align:center;color:#64748b;padding:24px;">No matching processes found.</td></tr>`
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
                      <button type="button" class="sys-btn sys-btn-warn" data-kill-pid="${p.pid}" data-kill-sig="TERM" style="padding:4px 8px;font-size:11px;">
                        End (SIGTERM)
                      </button>
                      <button type="button" class="sys-btn sys-btn-danger" data-kill-pid="${p.pid}" data-kill-sig="KILL" style="padding:4px 8px;font-size:11px;margin-left:4px;">
                        Force Kill (SIGKILL)
                      </button>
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
          <div>
            <div style="font-size:15px;font-weight:800;color:#f8fafc;">⚙️ Systemd Service Manager & Journalctl Viewer</div>
            <div style="font-size:12px;color:#94a3b8;">Start, stop, restart, enable/disable Raspberry Pi daemons and inspect live systemd journal logs.</div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            <input type="text" class="sys-input" id="sys-svc-search" placeholder="Search systemd units (ssh, nginx, docker...)" value="${escapeHtml(state.serviceSearch)}" style="width:250px;" />
            <button type="button" class="sys-btn" id="sys-svc-refresh">↻ Refresh Units</button>
          </div>
        </div>

        <div class="sys-table-wrap">
          <table class="sys-table">
            <thead>
              <tr>
                <th>Service Unit</th>
                <th>Status</th>
                <th>Description</th>
                <th style="text-align:right;">Systemctl Controls & Journal</th>
              </tr>
            </thead>
            <tbody>
              ${
                filtered.length === 0
                  ? `<tr><td colspan="4" style="text-align:center;color:#64748b;padding:24px;">No systemd services matched filter.</td></tr>`
                  : filtered
                      .map((s) => {
                        const badgeClass =
                          s.status === 'active' ? 'active' : s.status === 'failed' ? 'failed' : 'inactive';
                        const badgeText =
                          s.status === 'active'
                            ? '● active / running'
                            : s.status === 'failed'
                            ? '✖ failed'
                            : '○ inactive';
                        return `
                    <tr>
                      <td style="font-family:'JetBrains Mono',Consolas,monospace;font-weight:700;color:#f8fafc;">
                        ${escapeHtml(s.name)}
                      </td>
                      <td>
                        <span class="sys-badge ${badgeClass}">${badgeText}</span>
                      </td>
                      <td style="color:#94a3b8;font-size:12px;">
                        ${escapeHtml(s.description)}
                      </td>
                      <td style="text-align:right;white-space:nowrap;">
                        <button type="button" class="sys-btn sys-btn-emerald" data-svc-action="start" data-svc-name="${escapeHtml(s.name)}" style="padding:4px 8px;font-size:11px;">Start</button>
                        <button type="button" class="sys-btn sys-btn-warn" data-svc-action="stop" data-svc-name="${escapeHtml(s.name)}" style="padding:4px 8px;font-size:11px;">Stop</button>
                        <button type="button" class="sys-btn" data-svc-action="restart" data-svc-name="${escapeHtml(s.name)}" style="padding:4px 8px;font-size:11px;">Restart</button>
                        <button type="button" class="sys-btn" data-svc-action="enable" data-svc-name="${escapeHtml(s.name)}" style="padding:4px 8px;font-size:11px;">Enable</button>
                        <button type="button" class="sys-btn" data-svc-action="disable" data-svc-name="${escapeHtml(s.name)}" style="padding:4px 8px;font-size:11px;">Disable</button>
                        <button type="button" class="sys-btn sys-btn-primary" data-svc-logs="${escapeHtml(s.name)}" style="padding:4px 9px;font-size:11px;margin-left:4px;">
                          📜 View Logs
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

        <!-- Journalctl Dark Log Viewer Panel -->
        <div style="display:flex;flex-direction:column;gap:8px;margin-top:4px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:12px;font-weight:700;color:#06b6d4;font-family:'JetBrains Mono',Consolas,monospace;">
              journalctl -u ${escapeHtml(state.selectedServiceLogsName || 'ssh.service')} -n 50 --no-pager
            </span>
            ${
              state.selectedServiceLogsName
                ? `<button type="button" class="sys-btn" id="sys-reload-logs" style="padding:3px 8px;font-size:11px;">↻ Tail Logs</button>`
                : ''
            }
          </div>
          <div class="sys-log-viewer" id="sys-journal-box">${
            state.loadingLogs
              ? 'Loading systemd journal entries...'
              : escapeHtml(
                  state.selectedServiceLogsText ||
                    'Click "📜 View Logs" on any systemd service above to inspect its journalctl output here.'
                )
          }</div>
        </div>
      </div>
    `;
  }

  function renderNetworkTab() {
    return `
      <div class="sys-panel">
        <div class="sys-toolbar">
          <div>
            <div style="font-size:15px;font-weight:800;color:#f8fafc;">🌐 SSH Tunnel & Local Port Forwarding Studio</div>
            <div style="font-size:12px;color:#94a3b8;">Bind local Windows ports (<code>127.0.0.1:&lt;port&gt;</code>) directly through SSH to services running on your Raspberry Pi.</div>
          </div>
          <button type="button" class="sys-btn" id="sys-net-refresh">↻ Refresh Tunnels & Sockets</button>
        </div>

        <!-- Quick Presets Bar -->
        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
          <span style="font-size:11.5px;color:#94a3b8;font-weight:700;margin-right:4px;">One-Click Presets:</span>
          ${TUNNEL_PRESETS.map(
            (p, idx) => `
            <button type="button" class="sys-btn" data-tunnel-preset="${idx}" style="font-size:11px;padding:4px 9px;">
              ${escapeHtml(p.name)} (${p.localPort} → ${p.remotePort})
            </button>
          `
          ).join('')}
        </div>

        <!-- Create New SSH Port Forward Form -->
        <div style="background:#090d16;border:1px solid #1e293b;border-radius:10px;padding:12px;display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;">
          <div style="display:flex;flex-direction:column;gap:4px;flex:1;min-width:160px;">
            <label style="font-size:11px;color:#94a3b8;font-weight:700;">Tunnel Label</label>
            <input type="text" class="sys-input" id="sys-fwd-label" value="${escapeHtml(state.tunnelForm.label)}" placeholder="e.g. Pi Web Server" />
          </div>
          <div style="display:flex;flex-direction:column;gap:4px;width:150px;">
            <label style="font-size:11px;color:#06b6d4;font-weight:700;">Local Windows Port</label>
            <input type="number" class="sys-input" id="sys-fwd-local" value="${escapeHtml(state.tunnelForm.localPort)}" placeholder="8080" />
          </div>
          <div style="padding-bottom:8px;color:#64748b;font-weight:800;">➔</div>
          <div style="display:flex;flex-direction:column;gap:4px;width:170px;">
            <label style="font-size:11px;color:#10b981;font-weight:700;">Remote Pi Host</label>
            <input type="text" class="sys-input" id="sys-fwd-rhost" value="${escapeHtml(state.tunnelForm.remoteHost)}" placeholder="127.0.0.1" />
          </div>
          <div style="display:flex;flex-direction:column;gap:4px;width:140px;">
            <label style="font-size:11px;color:#10b981;font-weight:700;">Remote Pi Port</label>
            <input type="number" class="sys-input" id="sys-fwd-rport" value="${escapeHtml(state.tunnelForm.remotePort)}" placeholder="80" />
          </div>
          <button type="button" class="sys-btn sys-btn-primary" id="sys-fwd-create" style="height:34px;">
            + Create SSH Tunnel
          </button>
        </div>

        <div class="sys-grid-2">
          <!-- Active SSH Port Forwards -->
          <div style="display:flex;flex-direction:column;gap:8px;">
            <div style="font-size:12.5px;font-weight:700;color:#f8fafc;">Active Local → Remote Tunnels (${state.forwards.length})</div>
            <div class="sys-table-wrap">
              <table class="sys-table">
                <thead>
                  <tr>
                    <th>Windows Endpoint</th>
                    <th>Pi Target</th>
                    <th style="text-align:right;">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${
                    state.forwards.length === 0
                      ? `<tr><td colspan="3" style="text-align:center;color:#64748b;padding:20px;">No active port forwards. Select a preset or click "+ Create SSH Tunnel".</td></tr>`
                      : state.forwards
                          .map((f) => {
                            const lPort = f.localPort || f.srcPort;
                            const rHost = f.remoteHost || f.dstHost || '127.0.0.1';
                            const rPort = f.remotePort || f.dstPort;
                            const url = `http://127.0.0.1:${lPort}`;
                            return `
                        <tr>
                          <td>
                            <div style="font-weight:700;color:#06b6d4;font-family:'JetBrains Mono',Consolas,monospace;">127.0.0.1:${lPort}</div>
                            <div style="font-size:11px;color:#94a3b8;">${escapeHtml(f.label || f.name || 'SSH Forward')}</div>
                          </td>
                          <td style="font-family:'JetBrains Mono',Consolas,monospace;color:#34d399;">
                            ${escapeHtml(rHost)}:${rPort}
                          </td>
                          <td style="text-align:right;white-space:nowrap;">
                            <button type="button" class="sys-btn sys-btn-emerald" data-open-tunnel-url="${escapeHtml(url)}" style="padding:4px 8px;font-size:11px;">
                              ↗ Open in Windows Browser
                            </button>
                            <button type="button" class="sys-btn sys-btn-danger" data-stop-tunnel-id="${escapeHtml(f.id || lPort)}" style="padding:4px 8px;font-size:11px;margin-left:4px;">
                              Stop Tunnel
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
          </div>

          <!-- Pi Active Listening Sockets (ss -tulnp) -->
          <div style="display:flex;flex-direction:column;gap:8px;">
            <div style="font-size:12.5px;font-weight:700;color:#f8fafc;">Raspberry Pi Listening Sockets (<code>ss -tulnp</code>)</div>
            <div class="sys-table-wrap">
              <table class="sys-table">
                <thead>
                  <tr>
                    <th>Proto</th>
                    <th>Local Address:Port</th>
                    <th>Process / State</th>
                  </tr>
                </thead>
                <tbody>
                  ${
                    state.listeningSockets.length > 0
                      ? state.listeningSockets
                          .map(
                            (s) => `
                        <tr>
                          <td style="font-family:'JetBrains Mono',Consolas,monospace;color:#06b6d4;font-weight:700;">
                            ${escapeHtml(s.proto || s.protocol || 'tcp')}
                          </td>
                          <td style="font-family:'JetBrains Mono',Consolas,monospace;font-weight:700;">
                            ${escapeHtml(s.local || s.address || `${s.ip || '0.0.0.0'}:${s.port || 22}`)}
                          </td>
                          <td style="color:#94a3b8;font-size:11.5px;">
                            ${escapeHtml(s.process || s.program || s.name || s.state || 'LISTEN')}
                          </td>
                        </tr>
                      `
                          )
                          .join('')
                      : `
                        <tr>
                          <td colspan="3" style="font-family:'JetBrains Mono',Consolas,monospace;font-size:11.5px;color:#94a3b8;white-space:pre-wrap;">${escapeHtml(
                            state.rawSocketOutput || 'tcp   LISTEN 0 128 0.0.0.0:22 (sshd)\ntcp   LISTEN 0 511 0.0.0.0:80 (nginx)\ntcp   LISTEN 0 128 127.0.0.1:1880 (node-red)'
                          )}</td>
                        </tr>
                      `
                  }
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderCronTab() {
    return `
      <div class="sys-panel">
        <div class="sys-toolbar">
          <div>
            <div style="font-size:15px;font-weight:800;color:#f8fafc;">⏱️ Cron Job & Startup Task Scheduler</div>
            <div style="font-size:12px;color:#94a3b8;">Schedule recurring Raspberry Pi scripts or <code>@reboot</code> startup tasks and save directly to the user's crontab.</div>
          </div>
          <div style="display:flex;gap:8px;">
            <button type="button" class="sys-btn" id="sys-cron-refresh">↻ Reload Crontab</button>
            <button type="button" class="sys-btn sys-btn-primary" id="sys-cron-save">💾 Save Crontab to Pi</button>
          </div>
        </div>

        <!-- Visual Schedule Preset Helper -->
        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
          <span style="font-size:11.5px;color:#94a3b8;font-weight:700;margin-right:4px;">Schedule Presets:</span>
          ${CRON_PRESETS.map(
            (p) => `
            <button type="button" class="sys-btn" data-cron-preset="${escapeHtml(p.expr)}" style="font-size:11px;padding:4px 9px;">
              ${escapeHtml(p.label)}
            </button>
          `
          ).join('')}
        </div>

        <!-- Add Cron Line Form -->
        <div style="background:#090d16;border:1px solid #1e293b;border-radius:10px;padding:12px;display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;">
          <div style="display:flex;flex-direction:column;gap:4px;width:190px;">
            <label style="font-size:11px;color:#06b6d4;font-weight:700;">Schedule Expression</label>
            <input type="text" class="sys-input" id="sys-cron-expr" value="${escapeHtml(state.newCronExpr)}" placeholder="*/5 * * * * or @reboot" style="font-family:'JetBrains Mono',Consolas,monospace;" />
          </div>
          <div style="display:flex;flex-direction:column;gap:4px;flex:1;min-width:260px;">
            <label style="font-size:11px;color:#10b981;font-weight:700;">Command / Script to Execute</label>
            <input type="text" class="sys-input" id="sys-cron-cmd" value="${escapeHtml(state.newCronCmd)}" placeholder="/usr/bin/python3 /home/pi/projects/sensor_logger.py" style="font-family:'JetBrains Mono',Consolas,monospace;" />
          </div>
          <button type="button" class="sys-btn sys-btn-emerald" id="sys-cron-add" style="height:34px;">
            + Add Cron Line
          </button>
        </div>

        <!-- Active Crontab Entries -->
        <div class="sys-table-wrap">
          <table class="sys-table">
            <thead>
              <tr>
                <th style="width:50px;">#</th>
                <th>Crontab Entry (Schedule + Command)</th>
                <th style="text-align:right;width:110px;">Remove</th>
              </tr>
            </thead>
            <tbody>
              ${
                state.cronLines.length === 0
                  ? `<tr><td colspan="3" style="text-align:center;color:#64748b;padding:24px;">No active cron jobs configured. Add a schedule above and click "Save Crontab to Pi".</td></tr>`
                  : state.cronLines
                      .map(
                        (line, idx) => `
                  <tr>
                    <td style="color:#64748b;font-family:'JetBrains Mono',Consolas,monospace;">${idx + 1}</td>
                    <td style="font-family:'JetBrains Mono',Consolas,monospace;color:#f8fafc;">${escapeHtml(line)}</td>
                    <td style="text-align:right;">
                      <button type="button" class="sys-btn sys-btn-danger" data-cron-del="${idx}" style="padding:3px 8px;font-size:11px;">
                        ✕ Delete
                      </button>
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
          <div>
            <div style="font-size:15px;font-weight:800;color:#f8fafc;">🍓 Raspi-Config Hardware Interfaces & System Power</div>
            <div style="font-size:12px;color:#94a3b8;">Toggle hardware buses (I2C, SPI, UART, 1-Wire, Camera, Fan) in <code>/boot/firmware/config.txt</code> and manage system power state.</div>
          </div>
          <button type="button" class="sys-btn" id="sys-cfg-refresh">↻ Sync Config</button>
        </div>

        <div class="sys-grid-2">
          ${RASPI_CONFIG_ITEMS.map((item) => {
            const isOn = Boolean(state.raspiConfig[item.key]);
            return `
              <div class="sys-config-card">
                <div>
                  <div style="font-size:13.5px;font-weight:700;color:#f8fafc;display:flex;align-items:center;gap:8px;">
                    <span>${escapeHtml(item.title)}</span>
                    <span class="sys-badge ${isOn ? 'active' : 'inactive'}">${isOn ? 'ENABLED' : 'DISABLED'}</span>
                  </div>
                  <div style="font-size:12px;color:#94a3b8;margin-top:4px;line-height:1.45;">
                    ${escapeHtml(item.desc)}
                  </div>
                  <div style="font-size:11px;color:#06b6d4;font-family:'JetBrains Mono',Consolas,monospace;margin-top:6px;">
                    ${escapeHtml(item.dtparam)}
                  </div>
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

        <!-- Power Management Section -->
        <div style="background:rgba(239,68,68,0.08);border:1px solid rgba(239,68,68,0.3);border-radius:10px;padding:14px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-top:4px;">
          <div>
            <div style="font-size:13.5px;font-weight:800;color:#fca5a5;">⚡ Raspberry Pi Power Actions</div>
            <div style="font-size:12px;color:#94a3b8;">Safely reboot or halt the Raspberry Pi operating system over SSH.</div>
          </div>
          <div style="display:flex;gap:10px;">
            <button type="button" class="sys-btn sys-btn-warn" id="sys-power-reboot">
              ↻ Reboot Raspberry Pi
            </button>
            <button type="button" class="sys-btn sys-btn-danger" id="sys-power-shutdown">
              ⏻ Shutdown Raspberry Pi
            </button>
          </div>
        </div>
      </div>
    `;
  }

  function render() {
    const mount = document.getElementById('system-mount');
    if (!mount) return;
    injectStyles();

    let activePanelHtml = '';
    if (state.activeTab === 'processes') activePanelHtml = renderProcessesTab();
    else if (state.activeTab === 'services') activePanelHtml = renderServicesTab();
    else if (state.activeTab === 'network') activePanelHtml = renderNetworkTab();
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
                <span class="sys-tab-badge">${escapeHtml(t.badge)}</span>
              </button>
            `
            ).join('')}
          </div>
          <button type="button" class="sys-btn" id="sys-refresh-all-btn">↻ Sync All System Tools</button>
        </div>

        ${activePanelHtml}
      </div>
    `;

    bindEvents(mount);
  }

  function bindEvents(mount) {
    // Tab switching
    mount.querySelectorAll('[data-sys-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeTab = btn.getAttribute('data-sys-tab') || 'processes';
        render();
      });
    });

    const refreshAllBtn = mount.querySelector('#sys-refresh-all-btn');
    if (refreshAllBtn) {
      refreshAllBtn.addEventListener('click', async () => {
        await refreshAll();
        showToast('System Studio synchronized with Raspberry Pi', 'success');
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
      showToast('Crontab saved to Raspberry Pi', 'success');
      render();
    } catch (err) {
      showToast(`Failed to save crontab: ${err.message}`, 'error');
    }
  }

  function init() {
    injectStyles();
    render();
    refreshAll();
  }

  window.PiSystem = {
    init,
    refreshAll,
    refreshProcesses,
    refreshServices,
    refreshNetwork,
    refreshCron,
    refreshRaspiConfig,
    switchTab: function (tabId) {
      state.activeTab = tabId;
      render();
    }
  };
})();
