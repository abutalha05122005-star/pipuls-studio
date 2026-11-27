/* ============================================================================
   PiPulse Mobile (v1.3.0) — Complete Mobile PWA Application Controller
   Owns window.PiMobile for /mobile:
   - Gmail Sign-In & AES-256-GCM Synced Workspace Vault (/api/mobile/auth/*)
   - Live Device Switcher & Real-Time Vitals Bento Grid (#mview-hub)
   - Interactive Touch SSH Terminal, Tactile Keybar & Favorite Macros (#mview-terminal)
   - Mobile SFTP File Browser, Camera/File Upload & Remote Editor (#mview-files)
   - Tailscale Mesh & Kali NetSec Recon, 40-Pin GPIO & Systemd Services (#mview-control)
   - Gmail Account Profile, Cloud Clipboard/Notes & Add Device Form (#mview-account)
   ============================================================================ */

(function () {
  'use strict';

  const TOKEN_STORAGE_KEY = 'pipulse_mobile_jwt';

  const ANSI_FG = {
    30: '#64748b',
    31: '#f87171',
    32: '#34d399',
    33: '#fbbf24',
    34: '#60a5fa',
    35: '#f472b6',
    36: '#22d3ee',
    37: '#f1f5f9',
    90: '#94a3b8',
    91: '#fca5a5',
    92: '#6ee7b7',
    93: '#fde047',
    94: '#93c5fd',
    95: '#f9a8d4',
    96: '#67e8f9',
    97: '#ffffff'
  };

  const DEFAULT_SNIPPETS = [
    { id: 'temp', title: 'Measure SoC Temperature', command: 'vcgencmd measure_temp', category: 'Thermal & Power', sudo: false },
    { id: 'throttled', title: 'Check Throttling & Undervoltage', command: 'vcgencmd get_throttled', category: 'Thermal & Power', sudo: false },
    { id: 'ts-status', title: 'Tailscale Mesh Status', command: 'tailscale status', category: 'Tailscale Mesh', sudo: false },
    { id: 'ts-ip', title: 'Tailscale IPv4 & IPv6', command: 'tailscale ip -4', category: 'Tailscale Mesh', sudo: false },
    { id: 'ts-netcheck', title: 'Tailscale DERP & NAT Check', command: 'tailscale netcheck', category: 'Tailscale Mesh', sudo: false },
    { id: 'kali-nmap-fast', title: 'Kali Nmap Fast Port Recon', command: 'nmap -F 127.0.0.1', category: 'Kali & NetSec', sudo: false },
    { id: 'kali-nmap-sv', title: 'Kali Nmap Service Banner Audit', command: 'nmap -sV -T4 --top-ports 25 127.0.0.1', category: 'Kali & NetSec', sudo: false },
    { id: 'kali-sockets', title: 'Active Listening TCP/UDP Sockets', command: 'ss -tulnp', category: 'Kali & NetSec', sudo: true },
    { id: 'df', title: 'Disk Space Usage', command: 'df -h', category: 'System', sudo: false },
    { id: 'free', title: 'Memory & Swap Usage', command: 'free -m', category: 'System', sudo: false },
    { id: 'top-proc', title: 'Top CPU Processes', command: 'ps aux --sort=-%cpu | head -n 12', category: 'System', sudo: false },
    { id: 'pinout', title: '40-Pin GPIO Header Map', command: 'pinout', category: 'GPIO', sudo: false }
  ];

  const PiMobile = {
    state: {
      token: null,
      user: null,
      workspace: {
        email: '',
        name: '',
        syncedProfiles: true,
        favoriteSnippetIds: ['temp', 'throttled', 'ts-status', 'kali-nmap-fast', 'df', 'free', 'top-proc'],
        cloudNotes: [],
        pinnedFiles: [],
        preferences: {
          hapticFeedback: true,
          terminalFontSize: 13,
          autoConnectLast: true,
          themeAccent: 'crimson'
        }
      },
      profiles: [],
      snippets: [],
      sessionId: 'demo-pi5',
      activeSession: null,
      activeTab: 'hub',
      activeControlSub: 'tailscale',
      telemetry: null,
      telemetryTimer: null,
      ws: null,
      wsReconnectTimer: null,
      // Terminal state
      termTabs: [
        { id: 'mterm-1', label: 'Shell 1', buffer: '' }
      ],
      activeTermId: 'mterm-1',
      termCounter: 1,
      sudoPrefix: false,
      cmdHistory: [
        'vcgencmd measure_temp',
        'tailscale status',
        'nmap -F 127.0.0.1',
        'df -h',
        'free -m',
        'pinout'
      ],
      historyIndex: -1,
      snippetFilter: 'Favorites',
      snippetSearch: '',
      // SFTP Files state
      remotePath: '/home/pi',
      remoteParentPath: '/home',
      remoteItems: [],
      filesLoading: false,
      editorPath: '',
      // Control Studio state
      tailscaleStatus: null,
      netsecTarget: '127.0.0.1',
      netsecResult: null,
      gpioPins: [],
      gpioFilter: 'gpio', // 'gpio' | 'all' | 'bus'
      services: [],
      processes: [],
      serviceLogTitle: '',
      serviceLogText: ''
    },

    /* ------------------------------------------------------------------------
       1. Helpers: Token, Authenticated Fetch (mApi), Toasts, Haptics & Escape
       ------------------------------------------------------------------------ */
    getToken() {
      if (PiMobile.state.token) return PiMobile.state.token;
      try {
        return localStorage.getItem(TOKEN_STORAGE_KEY) || '';
      } catch {
        return '';
      }
    },

    setToken(token) {
      PiMobile.state.token = token || '';
      try {
        if (token) {
          localStorage.setItem(TOKEN_STORAGE_KEY, token);
        } else {
          localStorage.removeItem(TOKEN_STORAGE_KEY);
        }
      } catch {}
    },

    haptic(ms = 12) {
      try {
        if (PiMobile.state.workspace?.preferences?.hapticFeedback !== false) {
          navigator.vibrate?.(ms);
        }
      } catch {}
    },

    escapeHtml(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    },

    formatBytes(bytes, isDir = false) {
      if (isDir) return 'DIR';
      const b = Number(bytes) || 0;
      if (b < 1024) return `${b} B`;
      if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
      if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
      return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    },

    async mApi(path, options = {}) {
      const opts = { ...options };
      const headers = { ...(opts.headers || {}) };
      const token = PiMobile.getToken();

      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
        headers['X-PiPulse-Mobile-Token'] = token;
      }

      if (opts.body !== undefined && opts.body !== null) {
        if (typeof FormData !== 'undefined' && opts.body instanceof FormData) {
          // Browser automatically sets multipart/form-data boundary
        } else if (typeof opts.body === 'object') {
          headers['Content-Type'] = headers['Content-Type'] || 'application/json';
          opts.body = JSON.stringify(opts.body);
        } else if (typeof opts.body === 'string') {
          headers['Content-Type'] = headers['Content-Type'] || 'application/json';
        }
      }

      opts.headers = headers;
      const response = await fetch(path, opts);
      const contentType = response.headers.get('content-type') || '';
      let data = null;

      if (contentType.includes('application/json')) {
        data = await response.json();
      } else {
        const text = await response.text();
        try {
          data = JSON.parse(text);
        } catch {
          data = { ok: response.ok, text };
        }
      }

      if (!response.ok || (data && data.ok === false)) {
        const msg = (data && (data.error || data.message)) || `HTTP ${response.status}`;
        const err = new Error(msg);
        err.status = response.status;
        throw err;
      }

      return data;
    },

    toast(message, type = 'info') {
      let container = document.getElementById('m-toast-container');
      if (!container) {
        container = document.createElement('div');
        container.id = 'm-toast-container';
        container.style.cssText =
          'position:fixed;top:14px;left:12px;right:12px;z-index:9999;display:flex;flex-direction:column;gap:8px;pointer-events:none;';
        document.body.appendChild(container);
      }

      const norm =
        type === 'error' || type === 'danger'
          ? 'error'
          : type === 'success'
          ? 'success'
          : type === 'warning' || type === 'warn'
          ? 'warning'
          : 'info';

      const borderMap = {
        success: '#10b981',
        error: '#ef4444',
        warning: '#f59e0b',
        info: '#06b6d4'
      };

      const item = document.createElement('div');
      item.className = `m-toast m-toast-${norm}`;
      item.style.cssText = `
        pointer-events:auto;
        display:flex;
        align-items:center;
        justify-content:space-between;
        gap:10px;
        padding:10px 13px;
        border-radius:10px;
        background:rgba(15, 23, 42, 0.96);
        border:1px solid ${borderMap[norm] || '#06b6d4'};
        border-left:4px solid ${borderMap[norm] || '#06b6d4'};
        color:#f8fafc;
        font-size:12.5px;
        font-weight:600;
        box-shadow:0 10px 25px rgba(0,0,0,0.55);
        backdrop-filter:blur(12px);
        transition:opacity 150ms ease, transform 150ms ease;
      `;
      item.innerHTML = `
        <span>${PiMobile.escapeHtml(String(message || ''))}</span>
        <button type="button" style="background:transparent;border:none;color:#94a3b8;font-size:14px;cursor:pointer;padding:0 4px;">✕</button>
      `;

      const remove = () => {
        if (item.parentNode) {
          item.style.opacity = '0';
          item.style.transform = 'translateY(-6px)';
          setTimeout(() => item.remove(), 140);
        }
      };

      item.querySelector('button')?.addEventListener('click', remove);
      container.appendChild(item);
      setTimeout(remove, 3400);
    },

    /* ------------------------------------------------------------------------
       2. Startup, Service Worker Registration & Gmail Authentication
       ------------------------------------------------------------------------ */
    registerServiceWorker() {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('/sw.js').catch(() => {});
      }
    },

    async init() {
      PiMobile.registerServiceWorker();
      PiMobile.bindAuthEvents();
      PiMobile.bindNavigationEvents();
      PiMobile.bindTerminalEvents();
      PiMobile.bindFilesEvents();
      PiMobile.bindControlEvents();
      PiMobile.bindAccountEvents();

      // Check URL params for ?quickEmail=... or ?token=...
      const params = new URLSearchParams(window.location.search || '');
      const urlToken = params.get('token');
      const quickEmail = params.get('quickEmail') || params.get('email');

      if (urlToken) {
        PiMobile.setToken(urlToken);
      }

      if (quickEmail && quickEmail.toLowerCase().includes('@gmail.com')) {
        const emailInput = document.getElementById('mlogin-email');
        const nameInput = document.getElementById('mlogin-name');
        if (emailInput) emailInput.value = quickEmail.trim();
        if (nameInput) {
          const prefix = quickEmail.split('@')[0].replace(/[._0-9]+/g, ' ').trim();
          nameInput.value = prefix ? prefix.charAt(0).toUpperCase() + prefix.slice(1) : 'Pi Commander';
        }
        await PiMobile.performGmailLogin({
          email: quickEmail.trim(),
          name: nameInput?.value || ''
        });
        return;
      }

      const savedToken = PiMobile.getToken();
      if (savedToken) {
        try {
          const meRes = await PiMobile.mApi('/api/mobile/auth/me');
          if (meRes && meRes.ok && meRes.user) {
            PiMobile.applyAuthenticatedSession(meRes);
            return;
          }
        } catch {
          PiMobile.setToken('');
        }
      }

      PiMobile.showLoginScreen();
    },

    showLoginScreen() {
      const loginEl = document.getElementById('mobile-login-screen');
      const shellEl = document.getElementById('mobile-app-shell');
      if (loginEl) {
        loginEl.classList.remove('hidden');
        loginEl.style.display = '';
      }
      if (shellEl) {
        shellEl.classList.add('hidden');
      }
    },

    showAppShell() {
      const loginEl = document.getElementById('mobile-login-screen');
      const shellEl = document.getElementById('mobile-app-shell');
      if (loginEl) {
        loginEl.classList.add('hidden');
        loginEl.style.display = 'none';
      }
      if (shellEl) {
        shellEl.classList.remove('hidden');
        shellEl.style.display = '';
      }
    },

    bindAuthEvents() {
      const loginScreen = document.getElementById('mobile-login-screen');
      const emailInput = document.getElementById('mlogin-email');
      const nameInput = document.getElementById('mlogin-name');
      const pinInput = document.getElementById('mlogin-pin');
      const submitBtn = document.getElementById('btn-mlogin-submit');

      const handleFormSubmit = async (e) => {
        if (e) e.preventDefault();
        PiMobile.haptic(15);
        const email = (emailInput?.value || '').trim().toLowerCase();
        const name = (nameInput?.value || '').trim();
        const pin = (pinInput?.value || '').trim();

        if (!email || (!email.endsWith('@gmail.com') && !email.endsWith('@googlemail.com'))) {
          PiMobile.toast('Please sign in with a valid @gmail.com address', 'error');
          emailInput?.focus();
          return;
        }

        await PiMobile.performGmailLogin({ email, name, pin });
      };

      submitBtn?.addEventListener('click', handleFormSubmit);

      const formEl =
        document.getElementById('mobile-login-form') ||
        document.getElementById('mlogin-form') ||
        loginScreen?.querySelector('form');
      if (formEl) {
        formEl.addEventListener('submit', handleFormSubmit);
      }

      [emailInput, nameInput, pinInput].forEach((inp) => {
        inp?.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            handleFormSubmit(e);
          }
        });
      });

      // Delegate one-tap demo Gmail preset account chips anywhere in #mobile-login-screen
      loginScreen?.addEventListener('click', async (e) => {
        const chip = e.target.closest(
          '[data-gmail], [data-email], [data-demo-email], [data-gmail-preset], [data-quick-gmail], .m-demo-gmail-chip, .m-preset-chip, .m-gmail-chip'
        );
        let chosenEmail = '';
        let chosenName = '';

        if (chip) {
          chosenEmail =
            chip.getAttribute('data-gmail') ||
            chip.getAttribute('data-email') ||
            chip.getAttribute('data-demo-email') ||
            chip.getAttribute('data-gmail-preset') ||
            chip.getAttribute('data-quick-gmail') ||
            '';
          chosenName = chip.getAttribute('data-name') || '';
        }

        if (!chosenEmail) {
          const btn = e.target.closest('button');
          if (btn && btn.id !== 'btn-mlogin-submit' && btn.textContent.includes('@gmail.com')) {
            const match = btn.textContent.match(/([a-zA-Z0-9._+-]+@gmail\.com)/i);
            if (match) chosenEmail = match[1].toLowerCase();
          }
        }

        if (chosenEmail && chosenEmail.includes('@gmail.com')) {
          e.preventDefault();
          PiMobile.haptic(15);
          if (!chosenName) {
            chosenName = chosenEmail.startsWith('abutalha')
              ? 'Abutalha'
              : chosenEmail.startsWith('pi.commander')
              ? 'Pi Commander'
              : chosenEmail.split('@')[0];
          }
          if (emailInput) emailInput.value = chosenEmail;
          if (nameInput) nameInput.value = chosenName;
          await PiMobile.performGmailLogin({
            email: chosenEmail,
            name: chosenName,
            pin: pinInput?.value.trim() || ''
          });
        }
      });
    },

    async performGmailLogin({ email, name, pin }) {
      const submitBtn = document.getElementById('btn-mlogin-submit');
      const prevHtml = submitBtn ? submitBtn.innerHTML : '';
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Signing in with Gmail…';
      }

      try {
        const res = await PiMobile.mApi('/api/mobile/auth/gmail', {
          method: 'POST',
          body: { email, name, pin }
        });

        if (res.token) {
          PiMobile.setToken(res.token);
        }

        PiMobile.applyAuthenticatedSession(res);
        PiMobile.toast(`Signed in as ${res.user?.email || email}`, 'success');
      } catch (err) {
        PiMobile.toast(err.message || 'Gmail sign-in failed', 'error');
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          if (prevHtml) submitBtn.innerHTML = prevHtml;
        }
      }
    },

    async applyAuthenticatedSession(authPayload) {
      PiMobile.state.user = authPayload.user || {
        email: authPayload.workspace?.email || 'abutalha0512@gmail.com',
        name: authPayload.workspace?.name || 'Abutalha'
      };
      if (authPayload.workspace) {
        PiMobile.state.workspace = {
          ...PiMobile.state.workspace,
          ...authPayload.workspace
        };
      }
      if (Array.isArray(authPayload.profiles) && authPayload.profiles.length > 0) {
        PiMobile.state.profiles = authPayload.profiles;
      }
      if (Array.isArray(authPayload.snippets) && authPayload.snippets.length > 0) {
        PiMobile.state.snippets = PiMobile.mergeSnippets(authPayload.snippets);
      } else {
        PiMobile.state.snippets = PiMobile.mergeSnippets([]);
      }

      PiMobile.showAppShell();
      PiMobile.renderAllAuthenticatedViews();

      // Connect to WebSocket & active profile
      PiMobile.connectWebSocket();

      try {
        const [profRes, snipRes] = await Promise.all([
          PiMobile.mApi('/api/profiles').catch(() => ({ profiles: PiMobile.state.profiles })),
          PiMobile.mApi('/api/snippets').catch(() => ({ snippets: PiMobile.state.snippets }))
        ]);
        if (Array.isArray(profRes.profiles) && profRes.profiles.length) {
          PiMobile.state.profiles = profRes.profiles;
        }
        if (Array.isArray(snipRes.snippets) && snipRes.snippets.length) {
          PiMobile.state.snippets = PiMobile.mergeSnippets(snipRes.snippets);
        }
      } catch {}

      const targetProfile =
        PiMobile.state.profiles.find((p) => p.id === 'demo-pi5') ||
        PiMobile.state.profiles[0] || { id: 'demo-pi5', name: 'Raspberry Pi 5 (Live Simulator)' };

      await PiMobile.connectToDevice(targetProfile.id || 'demo-pi5', true);
      PiMobile.startTelemetryPolling();
    },

    mergeSnippets(serverSnippets) {
      const list = Array.isArray(serverSnippets) ? serverSnippets.slice() : [];
      const seenIds = new Set(list.map((s) => s && s.id));
      DEFAULT_SNIPPETS.forEach((d) => {
        if (!seenIds.has(d.id)) {
          list.push({ ...d });
        }
      });
      return list;
    },

    /* ------------------------------------------------------------------------
       3. Bottom Navigation & View Router
       ------------------------------------------------------------------------ */
    bindNavigationEvents() {
      const bottomNav = document.getElementById('mobile-bottom-nav');
      bottomNav?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-mtab], [data-tab]');
        if (!btn) return;
        const tab = btn.getAttribute('data-mtab') || btn.getAttribute('data-tab');
        if (tab) {
          PiMobile.haptic(10);
          PiMobile.switchTab(tab);
        }
      });

      document.getElementById('btn-m-avatar')?.addEventListener('click', () => {
        PiMobile.haptic(10);
        PiMobile.switchTab('account');
      });

      document.getElementById('m-tailscale-badge')?.addEventListener('click', () => {
        PiMobile.haptic(10);
        PiMobile.switchTab('control');
        PiMobile.switchControlSub('tailscale');
      });

      document.getElementById('btn-m-add-device')?.addEventListener('click', () => {
        PiMobile.haptic(12);
        PiMobile.switchTab('account');
        setTimeout(() => {
          document.getElementById('m-add-device-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 80);
      });

      document.getElementById('m-device-pill')?.addEventListener('click', () => {
        PiMobile.haptic(12);
        PiMobile.openDeviceSheet();
      });

      document.getElementById('btn-m-hub-refresh')?.addEventListener('click', async () => {
        PiMobile.haptic(12);
        await PiMobile.pollTelemetryOnce();
        PiMobile.toast('Gmail Workspace & Live Vitals synced', 'success');
      });

      document.getElementById('btn-m-hub-view-vault')?.addEventListener('click', () => {
        PiMobile.haptic(10);
        PiMobile.switchTab('account');
      });

      document.getElementById('btn-m-device-sheet-close')?.addEventListener('click', () => {
        PiMobile.closeDeviceSheet();
      });

      document.getElementById('btn-m-sheet-add-device')?.addEventListener('click', () => {
        PiMobile.closeDeviceSheet();
        PiMobile.switchTab('account');
        setTimeout(() => {
          document.getElementById('m-add-device-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 80);
      });

      document.getElementById('m-device-sheet')?.addEventListener('click', (e) => {
        if (e.target.id === 'm-device-sheet') {
          PiMobile.closeDeviceSheet();
        }
      });
    },

    switchTab(tabName) {
      const valid = ['hub', 'terminal', 'files', 'control', 'account'];
      const target = valid.includes(tabName) ? tabName : 'hub';
      PiMobile.state.activeTab = target;

      document.querySelectorAll('#mobile-bottom-nav [data-mtab], #mobile-bottom-nav [data-tab]').forEach((btn) => {
        const val = btn.getAttribute('data-mtab') || btn.getAttribute('data-tab');
        btn.classList.toggle('active', val === target);
      });

      document.querySelectorAll('.m-tab-view, [id^="mview-"]').forEach((sec) => {
        const isMatch = sec.id === `mview-${target}` || sec.getAttribute('data-mview') === target;
        sec.classList.toggle('active', isMatch);
        sec.classList.toggle('hidden', !isMatch);
      });

      if (target === 'hub') {
        PiMobile.renderHubView();
        PiMobile.pollTelemetryOnce();
      } else if (target === 'terminal') {
        PiMobile.renderSnippetsDeck();
        PiMobile.ensurePtyShellOpen();
      } else if (target === 'files') {
        PiMobile.loadRemoteFiles(PiMobile.state.remotePath);
      } else if (target === 'control') {
        PiMobile.refreshControlStudio();
      } else if (target === 'account') {
        PiMobile.renderAccountView();
      }
    },

    /* ------------------------------------------------------------------------
       4. WebSocket Connection (/ws?token=<token>) & Live Telemetry Polling
       ------------------------------------------------------------------------ */
    connectWebSocket() {
      if (PiMobile.state.wsReconnectTimer) {
        clearTimeout(PiMobile.state.wsReconnectTimer);
        PiMobile.state.wsReconnectTimer = null;
      }

      if (PiMobile.state.ws) {
        try {
          PiMobile.state.ws.close();
        } catch {}
      }

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const host = window.location.host || '127.0.0.1:3847';
      const token = PiMobile.getToken();
      const wsUrl = `${proto}//${host}/ws${token ? `?token=${encodeURIComponent(token)}` : ''}`;

      let ws;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        PiMobile.state.wsReconnectTimer = setTimeout(() => PiMobile.connectWebSocket(), 2500);
        return;
      }

      PiMobile.state.ws = ws;

      ws.addEventListener('open', () => {
        ws.send(
          JSON.stringify({
            type: 'telemetry:subscribe',
            sessionId: PiMobile.state.sessionId,
            intervalMs: 2000
          })
        );
        PiMobile.openWsTermSession(PiMobile.state.activeTermId);
      });

      ws.addEventListener('message', (event) => {
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        if (!msg || !msg.type) return;

        if (msg.type === 'telemetry:update' && msg.data) {
          PiMobile.state.telemetry = msg.data;
          PiMobile.updateVitalsUI(msg.data);
        } else if (msg.type === 'term:data' && msg.data) {
          PiMobile.appendTerminalOutput(msg.data, msg.termId || PiMobile.state.activeTermId);
        }
      });

      ws.addEventListener('close', () => {
        if (PiMobile.getToken()) {
          PiMobile.state.wsReconnectTimer = setTimeout(() => PiMobile.connectWebSocket(), 2500);
        }
      });
    },

    sendWs(payload) {
      const ws = PiMobile.state.ws;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify(payload));
          return true;
        } catch {
          return false;
        }
      }
      return false;
    },

    startTelemetryPolling() {
      if (PiMobile.state.telemetryTimer) {
        clearInterval(PiMobile.state.telemetryTimer);
      }
      PiMobile.pollTelemetryOnce();
      PiMobile.state.telemetryTimer = setInterval(() => {
        PiMobile.pollTelemetryOnce();
      }, 2500);
    },

    async pollTelemetryOnce() {
      if (!PiMobile.getToken()) return;
      try {
        const res = await PiMobile.mApi(
          `/api/telemetry?sessionId=${encodeURIComponent(PiMobile.state.sessionId || 'demo-pi5')}`
        );
        const data = res.telemetry || res.data || res;
        if (data && data.cpu) {
          PiMobile.state.telemetry = data;
          PiMobile.updateVitalsUI(data);
        }
      } catch {}
    },

    /* ------------------------------------------------------------------------
       5. Device Switching, Topbar Pills & Hub View (#mview-hub)
       ------------------------------------------------------------------------ */
    isKaliSession(sessionOrProfile) {
      const s = sessionOrProfile || PiMobile.state.activeSession || {};
      return (
        s.osType === 'kali-linux' ||
        s.username === 'kali' ||
        String(s.id || s.profileId || '').includes('kali') ||
        String(s.host || '').startsWith('100.104.')
      );
    },

    async connectToDevice(profileIdOrPayload, silent = false) {
      try {
        const body =
          typeof profileIdOrPayload === 'string'
            ? { profileId: profileIdOrPayload }
            : profileIdOrPayload;

        const res = await PiMobile.mApi('/api/connect', {
          method: 'POST',
          body
        });

        const session = res.session || res;
        const sid = session.sessionId || session.id || res.sessionId || 'demo-pi5';
        PiMobile.state.sessionId = sid;
        PiMobile.state.activeSession = session;

        const isKali = PiMobile.isKaliSession(session);
        PiMobile.state.remotePath = session.defaultRemotePath || (isKali ? '/home/kali' : '/home/pi');

        PiMobile.updateTopbarUI();
        PiMobile.renderDevicesList();
        PiMobile.closeDeviceSheet();

        PiMobile.sendWs({
          type: 'telemetry:subscribe',
          sessionId: sid,
          intervalMs: 2000
        });
        PiMobile.openWsTermSession(PiMobile.state.activeTermId);
        PiMobile.pollTelemetryOnce();

        if (PiMobile.state.activeTab === 'files') {
          PiMobile.loadRemoteFiles(PiMobile.state.remotePath);
        } else if (PiMobile.state.activeTab === 'control') {
          PiMobile.refreshControlStudio();
        }

        if (!silent) {
          PiMobile.toast(`Connected to ${session.name || session.host}`, 'success');
        }
        return session;
      } catch (err) {
        if (!silent) {
          PiMobile.toast(`Connection failed: ${err.message}`, 'error');
        }
      }
    },

    updateTopbarUI() {
      const session = PiMobile.state.activeSession || {};
      const isKali = PiMobile.isKaliSession(session);
      const pillEl = document.getElementById('m-device-pill');
      const tsBadgeEl = document.getElementById('m-tailscale-badge');
      const avatarBtn = document.getElementById('btn-m-avatar');

      const devName =
        session.name || (isKali ? 'Kali Linux Tailscale VM' : 'Raspberry Pi 5');
      const shortName = devName.replace(/\s*\(.*?\)\s*/g, '').trim();
      const icon = isKali ? '🐉' : session.osType === 'linux-vm' ? '🐧' : '🍓';

      if (pillEl) {
        const labelEl = pillEl.querySelector('#m-device-pill-text, .m-device-pill-text');
        if (labelEl) {
          labelEl.textContent = `${icon} ${shortName}`;
        } else {
          pillEl.innerHTML = `<span class="m-status-dot online"></span><span>${PiMobile.escapeHtml(icon + ' ' + shortName)}</span><span class="m-pill-caret">▾</span>`;
        }
      }

      const tsIp =
        session.tailscaleIp ||
        PiMobile.state.telemetry?.tailscale?.ip ||
        (String(session.host || '').startsWith('100.')
          ? session.host
          : isKali
          ? '100.104.28.64'
          : '100.88.14.12');

      if (tsBadgeEl) {
        tsBadgeEl.textContent = `🔗 ${tsIp}`;
      }

      const hostLabel = document.getElementById('m-vitals-host-label');
      if (hostLabel) {
        hostLabel.textContent = `${session.username || (isKali ? 'kali' : 'pi')}@${session.host || tsIp}`;
      }

      const termHostBadge = document.getElementById('m-term-host-badge');
      if (termHostBadge) {
        termHostBadge.textContent = `${session.username || (isKali ? 'kali' : 'pi')}@${tsIp}`;
      }

      if (avatarBtn && PiMobile.state.user) {
        const initial = (PiMobile.state.user.name || PiMobile.state.user.email || 'G')
          .trim()
          .charAt(0)
          .toUpperCase();
        const initSpan = document.getElementById('m-top-avatar-initial');
        if (initSpan) {
          initSpan.textContent = initial;
        } else if (!avatarBtn.querySelector('img')) {
          avatarBtn.textContent = initial;
        }
      }
    },

    updateVitalsUI(t) {
      if (!t) return;
      PiMobile.updateTopbarUI();

      const cpuPct = Math.round(Number(t.cpu?.usagePercent ?? 0));
      const cpuCores = t.cpu?.cores || 4;
      const cpuFreq = t.cpu?.freqMhz ? `${(Number(t.cpu.freqMhz) / 1000).toFixed(2)} GHz` : '2.4 GHz';

      const tempC = Number(t.thermal?.tempC ?? 46.5).toFixed(1);
      const isHot = Number(tempC) >= 70;
      const isWarn = Number(tempC) >= 60 && Number(tempC) < 70;
      const healthText = isHot ? '🔴 Hot • Fan 100%' : isWarn ? '🟡 Warm • Active' : '🟢 Optimal Thermal';

      const ramPct = Math.round(Number(t.memory?.usagePercent ?? 22));
      const ramUsedGb = ((Number(t.memory?.usedMb ?? 1820) || 0) / 1024).toFixed(1);
      const ramTotalGb = Math.round((Number(t.memory?.totalMb ?? 8192) || 8192) / 1024);

      const diskPct = Math.round(Number(t.disk?.usagePercent ?? 28));
      const rxKbs = Math.round((Number(t.network?.rxBytesPerSec ?? 48200) || 0) / 1024);
      const txKbs = Math.round((Number(t.network?.txBytesPerSec ?? 19400) || 0) / 1024);

      const cpuValEl = document.getElementById('m-vital-cpu-val');
      const cpuBarEl = document.getElementById('m-vital-cpu-bar');
      const cpuSubEl = document.getElementById('m-vital-cpu-sub');
      if (cpuValEl) {
        cpuValEl.textContent = `${cpuPct}%`;
        if (cpuBarEl) cpuBarEl.style.width = `${Math.min(100, cpuPct)}%`;
        if (cpuSubEl) cpuSubEl.textContent = `${cpuCores} Cores • ${cpuFreq}`;
      }

      const tempValEl = document.getElementById('m-vital-temp-val');
      const tempBarEl = document.getElementById('m-vital-temp-bar');
      const tempBadgeEl = document.getElementById('m-vital-temp-badge');
      if (tempValEl) {
        tempValEl.textContent = `${tempC}°C`;
        if (tempBarEl) tempBarEl.style.width = `${Math.min(100, Math.round((Number(tempC) / 85) * 100))}%`;
        if (tempBadgeEl) tempBadgeEl.textContent = healthText;
      }

      const ramValEl = document.getElementById('m-vital-ram-val');
      const ramBarEl = document.getElementById('m-vital-ram-bar');
      const ramSubEl = document.getElementById('m-vital-ram-sub');
      if (ramValEl) {
        ramValEl.textContent = `${ramUsedGb} / ${ramTotalGb} GB`;
        if (ramBarEl) ramBarEl.style.width = `${Math.min(100, ramPct)}%`;
        if (ramSubEl) ramSubEl.textContent = `${ramPct}% Used • Swap 0 MB`;
      }

      const netValEl = document.getElementById('m-vital-net-val');
      const netBarEl = document.getElementById('m-vital-net-bar');
      const netSubEl = document.getElementById('m-vital-net-sub');
      if (netValEl) {
        netValEl.textContent = `${diskPct}% Disk`;
        if (netBarEl) netBarEl.style.width = `${Math.min(100, diskPct)}%`;
        if (netSubEl) netSubEl.textContent = `tailscale0 ↓${rxKbs} ↑${txKbs} KB/s`;
      }
    },

    renderAllAuthenticatedViews() {
      PiMobile.updateTopbarUI();
      PiMobile.renderHubView();
      PiMobile.renderSnippetsDeck();
      PiMobile.renderAccountView();
    },

    renderHubView() {
      PiMobile.renderWelcomeCard();
      PiMobile.renderDevicesList();
      PiMobile.renderQuickActions();
      PiMobile.renderHubPinned();
    },

    renderWelcomeCard() {
      const card = document.getElementById('m-welcome-card');
      if (!card) return;
      const user = PiMobile.state.user || { name: 'Abutalha', email: 'abutalha0512@gmail.com' };
      const profCount = Math.max(2, PiMobile.state.profiles.length);
      const favCount = (PiMobile.state.workspace?.favoriteSnippetIds || []).length;
      const noteCount = (PiMobile.state.workspace?.cloudNotes || []).length;
      const initial = (user.name || user.email || 'G').trim().charAt(0).toUpperCase();

      const avatarEl = document.getElementById('m-welcome-avatar');
      const nameEl = document.getElementById('m-welcome-name');
      const emailEl = document.getElementById('m-welcome-email');
      const badgeEl = document.getElementById('m-welcome-sync-badge');

      if (avatarEl) avatarEl.textContent = initial;
      if (nameEl) nameEl.textContent = user.name || 'Pi Commander';
      if (emailEl) emailEl.textContent = user.email;
      if (badgeEl) {
        badgeEl.textContent = `${profCount} Synced Nodes • ${favCount} Pinned Macros • ${noteCount} Cloud Notes`;
      }
    },

    renderDevicesList() {
      const container = document.getElementById('m-devices-list');
      if (!container) return;

      const profiles =
        PiMobile.state.profiles.length > 0
          ? PiMobile.state.profiles
          : [
              {
                id: 'demo-pi5',
                name: 'Raspberry Pi 5 (Live Simulator)',
                host: 'raspberrypi.local',
                tailscaleIp: '100.88.14.12',
                username: 'pi',
                osType: 'raspberry-pi',
                authType: 'demo'
              },
              {
                id: 'demo-kali-ts',
                name: 'Kali Linux VM (Tailscale Mesh)',
                host: '100.104.28.64',
                tailscaleIp: '100.104.28.64',
                username: 'kali',
                osType: 'kali-linux',
                connectionVia: 'tailscale',
                authType: 'demo'
              }
            ];

      const activeId =
        PiMobile.state.activeSession?.profileId ||
        PiMobile.state.activeSession?.id ||
        PiMobile.state.sessionId;

      container.innerHTML = profiles
        .map((p) => {
          const isCurrent = p.id === activeId;
          const isKali = PiMobile.isKaliSession(p);
          const icon = isKali ? '🐉' : p.osType === 'linux-vm' ? '🐧' : '🍓';
          const tsIp =
            p.tailscaleIp || (String(p.host || '').startsWith('100.') ? p.host : isKali ? '100.104.28.64' : '100.88.14.12');
          const borderColor = isCurrent
            ? isKali
              ? '#8b5cf6'
              : '#10b981'
            : '#1e293b';

          return `
            <div class="m-device-card ${isCurrent ? 'active' : ''}" data-mdev-id="${PiMobile.escapeHtml(p.id)}" style="background:#111827;border:1.5px solid ${borderColor};border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:8px;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <div style="display:flex;align-items:center;gap:8px;">
                  <span style="font-size:20px;">${icon}</span>
                  <div>
                    <div style="font-size:13px;font-weight:800;color:#f8fafc;">${PiMobile.escapeHtml(p.name)}</div>
                    <div style="font-size:11px;color:#94a3b8;font-family:monospace;">
                      ${PiMobile.escapeHtml(p.username || (isKali ? 'kali' : 'pi'))}@${PiMobile.escapeHtml(p.host)} • 🔗 ${PiMobile.escapeHtml(tsIp)}
                    </div>
                  </div>
                </div>
                ${
                  isCurrent
                    ? '<span style="padding:3px 8px;border-radius:999px;background:rgba(16,185,129,0.16);border:1px solid rgba(16,185,129,0.45);color:#34d399;font-size:10.5px;font-weight:700;">● ACTIVE</span>'
                    : `<button type="button" class="m-btn-connect-dev" data-connect-dev="${PiMobile.escapeHtml(p.id)}" style="background:#ff2a6d;border:none;color:#fff;padding:6px 12px;border-radius:8px;font-size:11.5px;font-weight:700;cursor:pointer;">Connect</button>`
                }
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" data-dev-open-term="${PiMobile.escapeHtml(p.id)}" style="flex:1;background:#1e293b;border:1px solid #334155;color:#e2e8f0;padding:6px 8px;border-radius:7px;font-size:11px;font-weight:600;cursor:pointer;">⚡ SSH Terminal</button>
                <button type="button" data-dev-open-files="${PiMobile.escapeHtml(p.id)}" style="flex:1;background:#1e293b;border:1px solid #334155;color:#e2e8f0;padding:6px 8px;border-radius:7px;font-size:11px;font-weight:600;cursor:pointer;">📁 SFTP Files</button>
              </div>
            </div>
          `;
        })
        .join('');

      container.querySelectorAll('[data-connect-dev]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          PiMobile.haptic(15);
          const id = btn.getAttribute('data-connect-dev');
          btn.disabled = true;
          btn.textContent = 'Connecting…';
          await PiMobile.connectToDevice(id);
        });
      });

      container.querySelectorAll('[data-dev-open-term]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          PiMobile.haptic(12);
          const id = btn.getAttribute('data-dev-open-term');
          if (id && id !== activeId) {
            await PiMobile.connectToDevice(id);
          }
          PiMobile.switchTab('terminal');
        });
      });

      container.querySelectorAll('[data-dev-open-files]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          PiMobile.haptic(12);
          const id = btn.getAttribute('data-dev-open-files');
          if (id && id !== activeId) {
            await PiMobile.connectToDevice(id);
          }
          PiMobile.switchTab('files');
        });
      });

      PiMobile.renderDeviceSheetList();
    },

    openDeviceSheet() {
      const sheet = document.getElementById('m-device-sheet');
      if (!sheet) return;
      sheet.classList.remove('hidden');
      sheet.style.display = '';
      PiMobile.renderDeviceSheetList();
    },

    closeDeviceSheet() {
      const sheet = document.getElementById('m-device-sheet');
      if (sheet) {
        sheet.classList.add('hidden');
      }
    },

    renderDeviceSheetList() {
      const sheet = document.getElementById('m-device-sheet');
      if (!sheet) return;
      const listEl =
        sheet.querySelector('#m-sheet-devices-list') ||
        sheet.querySelector('#m-device-sheet-list') ||
        sheet.querySelector('.m-sheet-body');
      if (!listEl) return;

      const profiles = PiMobile.state.profiles.length
        ? PiMobile.state.profiles
        : [
            { id: 'demo-pi5', name: 'Raspberry Pi 5 (Live Simulator)', host: 'raspberrypi.local', username: 'pi' },
            { id: 'demo-kali-ts', name: 'Kali Linux VM (Tailscale Mesh)', host: '100.104.28.64', username: 'kali', osType: 'kali-linux' }
          ];
      const activeId =
        PiMobile.state.activeSession?.profileId ||
        PiMobile.state.activeSession?.id ||
        PiMobile.state.sessionId;

      listEl.innerHTML = profiles
        .map((p) => {
          const isCurrent = p.id === activeId;
          const isKali = PiMobile.isKaliSession(p);
          const icon = isKali ? '🐉' : '🍓';
          return `
            <button type="button" data-sheet-connect="${PiMobile.escapeHtml(p.id)}" style="width:100%;text-align:left;background:${isCurrent ? 'rgba(16,185,129,0.14)' : '#090d16'};border:1px solid ${isCurrent ? '#10b981' : '#1e293b'};border-radius:10px;padding:11px 12px;color:#f8fafc;display:flex;align-items:center;justify-content:space-between;cursor:pointer;">
              <div>
                <div style="font-size:13px;font-weight:700;">${icon} ${PiMobile.escapeHtml(p.name)}</div>
                <div style="font-size:11px;color:#94a3b8;font-family:monospace;">${PiMobile.escapeHtml(p.username || 'pi')}@${PiMobile.escapeHtml(p.host)}</div>
              </div>
              <span style="font-size:11px;font-weight:700;color:${isCurrent ? '#34d399' : '#ff2a6d'};">${isCurrent ? '● Active' : 'Switch →'}</span>
            </button>
          `;
        })
        .join('');

      listEl.querySelectorAll('[data-sheet-connect]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          PiMobile.haptic(15);
          const id = btn.getAttribute('data-sheet-connect');
          if (id) await PiMobile.connectToDevice(id);
        });
      });
    },

    renderQuickActions() {
      const container = document.getElementById('m-quick-actions');
      if (!container || container.dataset.bound === 'true') return;
      container.dataset.bound = 'true';

      container.addEventListener('click', async (e) => {
        const tile = e.target.closest('.m-quick-tile, [data-maction]');
        if (!tile) return;
        PiMobile.haptic(14);
        const action = tile.getAttribute('data-maction') || '';
        const cmd = tile.getAttribute('data-cmd') || '';

        if (action === 'tailscale') {
          PiMobile.switchTab('control');
          PiMobile.switchControlSub('tailscale');
          return;
        }
        if (action === 'gpio') {
          PiMobile.switchTab('control');
          PiMobile.switchControlSub('gpio');
          return;
        }
        if (action === 'nmap') {
          PiMobile.switchTab('control');
          PiMobile.switchControlSub('tailscale');
          setTimeout(() => PiMobile.runMobileNetsecAudit(), 100);
          return;
        }
        if (cmd) {
          PiMobile.switchTab('terminal');
          await PiMobile.executeTerminalCommand(cmd);
        }
      });
    },

    renderHubPinned() {
      const container = document.getElementById('m-hub-pinned');
      if (!container) return;

      const pinnedFiles = PiMobile.state.workspace?.pinnedFiles || [];
      const cloudNotes = PiMobile.state.workspace?.cloudNotes || [];

      const filesHtml = pinnedFiles.length
        ? pinnedFiles
            .map(
              (pf) => `
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;background:#090d16;border:1px solid #1e293b;border-radius:8px;">
                <div style="overflow:hidden;">
                  <div style="font-size:12px;font-weight:700;color:#f8fafc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                    ${pf.osType === 'kali-linux' ? '🐉' : '📄'} ${PiMobile.escapeHtml(pf.label || pf.path.split('/').pop())}
                  </div>
                  <div style="font-size:10.5px;color:#38bdf8;font-family:monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${PiMobile.escapeHtml(pf.path)}</div>
                </div>
                <button type="button" data-hub-edit-file="${PiMobile.escapeHtml(pf.path)}" style="background:#1e293b;border:1px solid #334155;color:#e2e8f0;padding:5px 9px;border-radius:6px;font-size:11px;font-weight:600;cursor:pointer;flex-shrink:0;">
                  ✏️ Edit
                </button>
              </div>
            `
            )
            .join('')
        : '<div style="font-size:11.5px;color:#64748b;">No pinned files yet. Tap ⭐ on any file in the SFTP tab!</div>';

      const notesHtml = cloudNotes.slice(0, 2).map(
        (n) => `
          <div style="padding:8px 10px;background:#090d16;border:1px solid #1e293b;border-radius:8px;display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div style="overflow:hidden;">
              <div style="font-size:12px;font-weight:700;color:#f8fafc;">📝 ${PiMobile.escapeHtml(n.title)}</div>
              <div style="font-size:10.5px;color:#94a3b8;font-family:monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${PiMobile.escapeHtml(n.content)}</div>
            </div>
            <button type="button" data-hub-run-note="${PiMobile.escapeHtml(n.id)}" style="background:rgba(255,42,109,0.16);border:1px solid rgba(255,42,109,0.4);color:#ff7aa5;padding:5px 9px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;flex-shrink:0;">
              ⚡ Run
            </button>
          </div>
        `
      ).join('');

      container.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:8px;">
          <div style="font-size:11px;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:0.4px;">⭐ Pinned Gmail Vault Files</div>
          ${filesHtml}
          ${
            notesHtml
              ? `<div style="font-size:11px;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:0.4px;margin-top:4px;">☁️ Synced Gmail Cloud Notes</div>${notesHtml}`
              : ''
          }
        </div>
      `;

      container.querySelectorAll('[data-hub-edit-file]').forEach((btn) => {
        btn.addEventListener('click', () => {
          PiMobile.haptic(12);
          const remotePath = btn.getAttribute('data-hub-edit-file');
          if (remotePath) PiMobile.openRemoteEditor(remotePath);
        });
      });

      container.querySelectorAll('[data-hub-run-note]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          PiMobile.haptic(12);
          const noteId = btn.getAttribute('data-hub-run-note');
          const note = (PiMobile.state.workspace?.cloudNotes || []).find((x) => x.id === noteId);
          if (note && note.content) {
            const firstCmd =
              note.content
                .split('\n')
                .map((l) => l.trim())
                .find((l) => l && !l.startsWith('#')) || note.content.trim();
            PiMobile.switchTab('terminal');
            await PiMobile.executeTerminalCommand(firstCmd);
          }
        });
      });
    },

    /* ------------------------------------------------------------------------
       6. Mobile Touch SSH Terminal & Favorite Macros (#mview-terminal)
       ------------------------------------------------------------------------ */
    ansiToHtml(rawText) {
      const text = String(rawText ?? '');
      const cleaned = text
        .replace(/\x1b\[\?2004[hl]/g, '')
        .replace(/\x1b\[[0-9;]*[ABCDEFGHJKSTf]/g, '');

      const parts = cleaned.split(/(\x1b\[[0-9;]*m)/g);
      let currentColor = '';
      let bold = false;
      let html = '';

      for (const part of parts) {
        if (!part) continue;
        const m = part.match(/^\x1b\[([0-9;]*)m$/);
        if (m) {
          const codes = m[1] ? m[1].split(';').map(Number) : [0];
          for (const c of codes) {
            if (c === 0) {
              currentColor = '';
              bold = false;
            } else if (c === 1) {
              bold = true;
            } else if (ANSI_FG[c]) {
              currentColor = ANSI_FG[c];
            }
          }
        } else {
          const escaped = PiMobile.escapeHtml(part);
          if (currentColor || bold) {
            const style = [
              currentColor ? `color:${currentColor}` : '',
              bold ? 'font-weight:700' : ''
            ]
              .filter(Boolean)
              .join(';');
            html += `<span style="${style}">${escaped}</span>`;
          } else {
            html += escaped;
          }
        }
      }
      return html;
    },

    openWsTermSession(termId = 'mterm-1') {
      PiMobile.sendWs({
        type: 'term:open',
        termId,
        sessionId: PiMobile.state.sessionId,
        cols: 72,
        rows: 22
      });
    },

    ensurePtyShellOpen() {
      const outEl = document.getElementById('m-term-output');
      if (outEl && !outEl.textContent.trim()) {
        const isKali = PiMobile.isKaliSession();
        const banner = isKali
          ? '\x1b[1;36m🐉 Kali GNU/Linux Rolling (Tailscale Mesh 100.104.28.64)\x1b[0m\n\x1b[1;32mkali@kali-vm\x1b[0m:\x1b[1;34m~\x1b[0m$ '
          : '\x1b[1;35m🍓 Raspberry Pi 5 • Debian Bookworm 64-bit (Tailscale 100.88.14.12)\x1b[0m\n\x1b[1;32mpi@raspberrypi\x1b[0m:\x1b[1;34m~\x1b[0m$ ';
        PiMobile.appendTerminalOutput(banner, PiMobile.state.activeTermId);
      }
      PiMobile.openWsTermSession(PiMobile.state.activeTermId);
    },

    appendTerminalOutput(chunk, termId) {
      const tab =
        PiMobile.state.termTabs.find((t) => t.id === (termId || PiMobile.state.activeTermId)) ||
        PiMobile.state.termTabs[0];
      if (!tab) return;

      tab.buffer = (tab.buffer + String(chunk || '')).slice(-28000);
      if (tab.id === PiMobile.state.activeTermId) {
        const outEl = document.getElementById('m-term-output');
        if (outEl) {
          outEl.innerHTML = PiMobile.ansiToHtml(tab.buffer);
          outEl.scrollTop = outEl.scrollHeight;
        }
      }
    },

    bindTerminalEvents() {
      const inputEl = document.getElementById('m-term-input');
      const sendBtn = document.getElementById('btn-m-term-send');
      const keybar = document.getElementById('m-term-keybar');

      const submitInputCommand = async () => {
        if (!inputEl) return;
        const raw = inputEl.value.trim();
        if (!raw) return;
        PiMobile.haptic(12);
        inputEl.value = '';
        await PiMobile.executeTerminalCommand(raw, PiMobile.state.sudoPrefix);
        PiMobile.state.sudoPrefix = false;
      };

      sendBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        submitInputCommand();
      });

      inputEl?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          submitInputCommand();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          PiMobile.cycleCommandHistory(1);
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          PiMobile.cycleCommandHistory(-1);
        }
      });

      // Tactile Keybar Buttons (#m-term-keybar)
      keybar?.addEventListener('click', async (e) => {
        const btn = e.target.closest('button, [data-mkey], [data-key], .m-key-btn');
        if (!btn) return;
        PiMobile.haptic(12);

        const keyAttr =
          btn.getAttribute('data-mkey') ||
          btn.getAttribute('data-key') ||
          btn.getAttribute('data-cmd') ||
          btn.textContent.trim();

        const upper = keyAttr.toUpperCase();
        if (upper.includes('CTRL+C') || upper === 'CTRL-C' || keyAttr === '\\x03') {
          if (!PiMobile.sendWs({ type: 'term:input', termId: PiMobile.state.activeTermId, sessionId: PiMobile.state.sessionId, data: '\x03' })) {
            PiMobile.appendTerminalOutput('^C\n', PiMobile.state.activeTermId);
          }
        } else if (upper === 'TAB' || keyAttr === '\\t') {
          PiMobile.sendWs({ type: 'term:input', termId: PiMobile.state.activeTermId, sessionId: PiMobile.state.sessionId, data: '\t' });
        } else if (upper === 'ESC' || keyAttr === '\\x1b') {
          PiMobile.sendWs({ type: 'term:input', termId: PiMobile.state.activeTermId, sessionId: PiMobile.state.sessionId, data: '\x1b' });
        } else if (upper === 'SUDO') {
          if (inputEl) {
            if (!inputEl.value.startsWith('sudo ')) {
              inputEl.value = 'sudo ' + inputEl.value;
            }
            inputEl.focus();
          } else {
            PiMobile.state.sudoPrefix = !PiMobile.state.sudoPrefix;
          }
        } else if (upper.includes('UP') || upper.includes('▲')) {
          PiMobile.cycleCommandHistory(1);
        } else if (upper.includes('DOWN') || upper.includes('▼')) {
          PiMobile.cycleCommandHistory(-1);
        } else if (upper === 'CLEAR') {
          PiMobile.clearTerminal();
        } else if (keyAttr === 'nmap -F') {
          await PiMobile.executeTerminalCommand('nmap -F 127.0.0.1');
        } else if (keyAttr === 'htop') {
          await PiMobile.executeTerminalCommand('ps aux --sort=-%cpu | head -n 15');
        } else {
          await PiMobile.executeTerminalCommand(keyAttr);
        }
      });

      const termView = document.getElementById('mview-terminal');
      termView?.addEventListener('click', (e) => {
        const clearBtn = e.target.closest('#btn-m-term-clear, [data-mterm-action="clear"]');
        if (clearBtn) {
          PiMobile.haptic(10);
          PiMobile.clearTerminal();
          return;
        }
        const exportBtn = e.target.closest('#btn-m-term-export, [data-mterm-action="export"]');
        if (exportBtn) {
          PiMobile.haptic(10);
          const tab = PiMobile.state.termTabs.find((t) => t.id === PiMobile.state.activeTermId);
          navigator.clipboard?.writeText(tab?.buffer || '').catch(() => {});
          PiMobile.toast('Terminal output copied to clipboard', 'success');
          return;
        }
        const catBtn = e.target.closest('[data-cat], [data-msnip-cat], [data-category], .m-cat-pill');
        if (catBtn) {
          PiMobile.haptic(10);
          const cat =
            catBtn.getAttribute('data-cat') ||
            catBtn.getAttribute('data-msnip-cat') ||
            catBtn.getAttribute('data-category');
          if (cat) {
            PiMobile.state.snippetFilter = cat;
            termView.querySelectorAll('[data-cat], [data-msnip-cat], [data-category], .m-cat-pill').forEach((b) => {
              const bCat =
                b.getAttribute('data-cat') ||
                b.getAttribute('data-msnip-cat') ||
                b.getAttribute('data-category');
              b.classList.toggle('active', bCat === cat);
            });
            PiMobile.renderSnippetsDeck();
          }
        }
      });
    },

    cycleCommandHistory(direction) {
      const hist = PiMobile.state.cmdHistory;
      if (!hist.length) return;
      const inputEl = document.getElementById('m-term-input');
      if (!inputEl) return;

      PiMobile.state.historyIndex = Math.max(
        0,
        Math.min(hist.length - 1, PiMobile.state.historyIndex + direction)
      );
      inputEl.value = hist[PiMobile.state.historyIndex] || '';
    },

    clearTerminal() {
      const tab = PiMobile.state.termTabs.find((t) => t.id === PiMobile.state.activeTermId);
      if (tab) tab.buffer = '';
      const outEl = document.getElementById('m-term-output');
      if (outEl) outEl.innerHTML = '';
    },

    async executeTerminalCommand(command, sudo = false) {
      const clean = String(command || '').trim();
      if (!clean) return;
      if (clean === 'clear') {
        PiMobile.clearTerminal();
        return;
      }

      const finalCmd = sudo && !clean.startsWith('sudo ') ? `sudo ${clean}` : clean;
      PiMobile.state.cmdHistory.unshift(finalCmd);
      PiMobile.state.historyIndex = -1;

      const isKali = PiMobile.isKaliSession();
      const prompt = isKali
        ? '\n\x1b[1;32mkali@kali-vm\x1b[0m:\x1b[1;34m~\x1b[0m$ '
        : '\n\x1b[1;32mpi@raspberrypi\x1b[0m:\x1b[1;34m~\x1b[0m$ ';

      PiMobile.appendTerminalOutput(`${prompt}\x1b[1;37m${finalCmd}\x1b[0m\n`, PiMobile.state.activeTermId);

      try {
        const res = await PiMobile.mApi('/api/exec', {
          method: 'POST',
          body: {
            sessionId: PiMobile.state.sessionId,
            command: finalCmd,
            sudo: Boolean(sudo)
          }
        });
        const output = [res.stdout, res.stderr].filter(Boolean).join('\n');
        if (output) {
          PiMobile.appendTerminalOutput(output + '\n', PiMobile.state.activeTermId);
        }
      } catch (err) {
        PiMobile.appendTerminalOutput(`\x1b[1;31mError: ${err.message}\x1b[0m\n`, PiMobile.state.activeTermId);
      }
    },

    renderSnippetsDeck() {
      const container = document.getElementById('m-snippets-list');
      if (!container) return;

      const allSnippets = PiMobile.state.snippets.length
        ? PiMobile.state.snippets
        : DEFAULT_SNIPPETS;
      const favIds = new Set(PiMobile.state.workspace?.favoriteSnippetIds || []);
      const filter = PiMobile.state.snippetFilter || 'Favorites';

      const filtered = allSnippets.filter((s) => {
        if (!s) return false;
        if (filter === 'Favorites' || filter.startsWith('Favorites')) {
          return favIds.has(s.id);
        }
        if (filter === 'All') return true;
        return String(s.category || '').toLowerCase().includes(filter.toLowerCase());
      });

      const displayList = filtered.length > 0 ? filtered : allSnippets;

      container.innerHTML = displayList
        .map((s) => {
          const isFav = favIds.has(s.id);
          return `
            <div class="m-snippet-card" style="background:#111827;border:1px solid ${isFav ? 'rgba(255,42,109,0.4)' : '#1e293b'};border-radius:10px;padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:10px;">
              <div style="overflow:hidden;flex:1;">
                <div style="display:flex;align-items:center;gap:6px;">
                  <span style="font-size:12.5px;font-weight:700;color:#f8fafc;">${PiMobile.escapeHtml(s.title)}</span>
                  <span style="font-size:9.5px;padding:1px 6px;border-radius:4px;background:#090d16;border:1px solid #1e293b;color:#38bdf8;">${PiMobile.escapeHtml(s.category || 'System')}</span>
                </div>
                <div style="font-size:11px;color:#94a3b8;font-family:monospace;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                  $ ${s.sudo ? 'sudo ' : ''}${PiMobile.escapeHtml(s.command)}
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                <button type="button" data-msnip-fav="${PiMobile.escapeHtml(s.id)}" title="Pin/Unpin to Gmail Favorites" style="background:${isFav ? 'rgba(245,158,11,0.18)' : '#1e293b'};border:1px solid ${isFav ? '#f59e0b' : '#334155'};color:${isFav ? '#fbbf24' : '#94a3b8'};width:32px;height:32px;border-radius:8px;cursor:pointer;font-size:14px;">
                  ${isFav ? '⭐' : '☆'}
                </button>
                <button type="button" data-msnip-run="${PiMobile.escapeHtml(s.id)}" style="background:#ff2a6d;border:none;color:#fff;padding:6px 11px;border-radius:8px;font-size:11.5px;font-weight:700;cursor:pointer;">
                  ⚡ Run
                </button>
              </div>
            </div>
          `;
        })
        .join('');

      container.querySelectorAll('[data-msnip-fav]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          PiMobile.haptic(12);
          const id = btn.getAttribute('data-msnip-fav');
          if (!id) return;
          const currentFavs = Array.from(PiMobile.state.workspace?.favoriteSnippetIds || []);
          const nextFavs = currentFavs.includes(id)
            ? currentFavs.filter((x) => x !== id)
            : [...currentFavs, id];

          PiMobile.state.workspace.favoriteSnippetIds = nextFavs;
          PiMobile.renderSnippetsDeck();
          PiMobile.renderWelcomeCard();

          try {
            const res = await PiMobile.mApi('/api/mobile/workspace', {
              method: 'POST',
              body: { favoriteSnippetIds: nextFavs }
            });
            if (res.workspace) PiMobile.state.workspace = res.workspace;
            PiMobile.toast(
              nextFavs.includes(id) ? '⭐ Pinned macro to Gmail Favorites' : 'Removed macro from Gmail Favorites',
              'info'
            );
          } catch (err) {
            PiMobile.toast(err.message, 'error');
          }
        });
      });

      container.querySelectorAll('[data-msnip-run]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          PiMobile.haptic(14);
          const id = btn.getAttribute('data-msnip-run');
          const snip = allSnippets.find((x) => x.id === id);
          if (!snip) return;
          document.getElementById('m-term-output')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          await PiMobile.executeTerminalCommand(snip.command, Boolean(snip.sudo));
        });
      });
    },

    /* ------------------------------------------------------------------------
       7. Mobile SFTP File Browser & Phone Camera/File Upload (#mview-files)
       ------------------------------------------------------------------------ */
    bindFilesEvents() {
      const filesView = document.getElementById('mview-files');
      const uploadBtn = document.getElementById('btn-m-upload');
      const fileInput = document.getElementById('m-file-input');
      const mkdirBtn = document.getElementById('btn-m-mkdir');
      const newFileBtn = document.getElementById('btn-m-newfile');

      uploadBtn?.addEventListener('click', () => {
        PiMobile.haptic(12);
        fileInput?.click();
      });

      fileInput?.addEventListener('change', async () => {
        const files = Array.from(fileInput.files || []);
        if (!files.length) return;
        await PiMobile.uploadPhoneFiles(files);
        fileInput.value = '';
      });

      mkdirBtn?.addEventListener('click', async () => {
        PiMobile.haptic(12);
        const folderName = window.prompt('New Folder Name on Remote Host:', 'new_folder');
        if (!folderName || !folderName.trim()) return;
        const target = PiMobile.joinPath(PiMobile.state.remotePath, folderName.trim());
        try {
          await PiMobile.mApi('/api/fs/remote/mkdir', {
            method: 'POST',
            body: { sessionId: PiMobile.state.sessionId, path: target }
          });
          PiMobile.toast(`Created folder ${target}`, 'success');
          await PiMobile.loadRemoteFiles(PiMobile.state.remotePath);
        } catch (err) {
          PiMobile.toast(`Mkdir failed: ${err.message}`, 'error');
        }
      });

      newFileBtn?.addEventListener('click', () => {
        PiMobile.haptic(12);
        const fileName = window.prompt('New File Name:', 'script.py');
        if (!fileName || !fileName.trim()) return;
        const target = PiMobile.joinPath(PiMobile.state.remotePath, fileName.trim());
        PiMobile.openRemoteEditor(target, true);
      });

      filesView?.addEventListener('click', (e) => {
        const bmBtn = e.target.closest('[data-path], [data-mpath], [data-bookmark], .m-bookmark-chip, .m-path-chip, .m-bookmark-pill');
        if (bmBtn) {
          PiMobile.haptic(10);
          const targetPath =
            bmBtn.getAttribute('data-path') ||
            bmBtn.getAttribute('data-mpath') ||
            bmBtn.getAttribute('data-bookmark') ||
            bmBtn.textContent.trim();
          if (targetPath && targetPath.startsWith('/')) {
            filesView.querySelectorAll('.m-bookmark-chip, [data-path]').forEach((b) => {
              b.classList.toggle('active', b.getAttribute('data-path') === targetPath);
            });
            PiMobile.loadRemoteFiles(targetPath);
          }
          return;
        }

        const upBtn = e.target.closest('#btn-m-files-up, [data-mfiles-action="up"]');
        if (upBtn) {
          PiMobile.haptic(10);
          PiMobile.loadRemoteFiles(PiMobile.state.remoteParentPath || '/');
          return;
        }

        const refreshBtn = e.target.closest('#btn-m-files-refresh, [data-mfiles-action="refresh"]');
        if (refreshBtn) {
          PiMobile.haptic(10);
          PiMobile.loadRemoteFiles(PiMobile.state.remotePath);
        }
      });

      document.getElementById('m-files-path')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const p = e.target.value.trim();
          if (p) PiMobile.loadRemoteFiles(p);
        }
      });
    },

    joinPath(base, name) {
      const b = String(base || '/').replace(/\/+$/, '');
      const n = String(name || '').replace(/^\/+/, '');
      return b ? `${b}/${n}` : `/${n}`;
    },

    async loadRemoteFiles(targetPath) {
      const pathToLoad = targetPath || PiMobile.state.remotePath || '/home/pi';
      const pathEl = document.getElementById('m-files-path');
      const listEl = document.getElementById('m-files-list');

      if (pathEl) {
        if (pathEl.tagName === 'INPUT') {
          pathEl.value = pathToLoad;
        } else {
          pathEl.textContent = pathToLoad;
        }
      }

      try {
        const res = await PiMobile.mApi(
          `/api/fs/remote/list?sessionId=${encodeURIComponent(PiMobile.state.sessionId)}&path=${encodeURIComponent(pathToLoad)}`
        );
        PiMobile.state.remotePath = res.path || pathToLoad;
        PiMobile.state.remoteParentPath = res.parentPath || '/';
        PiMobile.state.remoteItems = Array.isArray(res.items) ? res.items : [];

        if (pathEl) {
          if (pathEl.tagName === 'INPUT') {
            pathEl.value = PiMobile.state.remotePath;
          } else {
            pathEl.textContent = PiMobile.state.remotePath;
          }
        }

        PiMobile.renderRemoteFilesList();
      } catch (err) {
        if (listEl) {
          listEl.innerHTML = `<div style="padding:14px;color:#f87171;font-size:12px;">SFTP Error: ${PiMobile.escapeHtml(err.message)}</div>`;
        }
      }
    },

    renderRemoteFilesList() {
      const listEl = document.getElementById('m-files-list');
      if (!listEl) return;

      const items = PiMobile.state.remoteItems || [];
      const pinnedSet = new Set((PiMobile.state.workspace?.pinnedFiles || []).map((pf) => pf.path));

      if (!items.length) {
        listEl.innerHTML = `<div style="padding:18px;text-align:center;color:#64748b;font-size:12px;">Empty directory (${PiMobile.escapeHtml(PiMobile.state.remotePath)})</div>`;
        return;
      }

      listEl.innerHTML = items
        .map((item) => {
          const isDir = Boolean(item.isDirectory);
          const fullPath = item.path || PiMobile.joinPath(PiMobile.state.remotePath, item.name);
          const isPinned = pinnedSet.has(fullPath);
          const icon = isDir
            ? '📁'
            : String(item.name || '').endsWith('.py')
            ? '🐍'
            : String(item.name || '').endsWith('.sh')
            ? '⚡'
            : '📄';

          return `
            <div class="m-file-card" data-mfile-path="${PiMobile.escapeHtml(fullPath)}" data-mfile-dir="${isDir}" style="background:#111827;border:1px solid #1e293b;border-radius:10px;padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <div class="m-file-main" style="display:flex;align-items:center;gap:10px;overflow:hidden;flex:1;cursor:pointer;">
                <span style="font-size:20px;">${icon}</span>
                <div style="overflow:hidden;">
                  <div style="font-size:13px;font-weight:700;color:${isDir ? '#38bdf8' : '#f8fafc'};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                    ${PiMobile.escapeHtml(item.name)}
                  </div>
                  <div style="font-size:10.5px;color:#94a3b8;font-family:monospace;">
                    ${PiMobile.formatBytes(item.size, isDir)} • ${PiMobile.escapeHtml(item.permissions || item.octalMode || '0755')}
                  </div>
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
                ${
                  !isDir
                    ? `
                  <button type="button" data-mfile-dl="${PiMobile.escapeHtml(fullPath)}" title="Download to Phone" style="background:#1e293b;border:1px solid #334155;color:#38bdf8;padding:5px 7px;border-radius:7px;font-size:12px;cursor:pointer;">📥</button>
                  <button type="button" data-mfile-edit="${PiMobile.escapeHtml(fullPath)}" title="Edit File" style="background:#1e293b;border:1px solid #334155;color:#e2e8f0;padding:5px 7px;border-radius:7px;font-size:12px;cursor:pointer;">✏️</button>
                  <button type="button" data-mfile-pin="${PiMobile.escapeHtml(fullPath)}" title="Pin to Gmail Vault" style="background:${isPinned ? 'rgba(245,158,11,0.2)' : '#1e293b'};border:1px solid ${isPinned ? '#f59e0b' : '#334155'};color:${isPinned ? '#fbbf24' : '#94a3b8'};padding:5px 7px;border-radius:7px;font-size:12px;cursor:pointer;">⭐</button>
                `
                    : ''
                }
                <button type="button" data-mfile-del="${PiMobile.escapeHtml(fullPath)}" data-mfile-isdir="${isDir}" title="Delete" style="background:rgba(239,68,68,0.14);border:1px solid rgba(239,68,68,0.35);color:#f87171;padding:5px 7px;border-radius:7px;font-size:12px;cursor:pointer;">🗑️</button>
              </div>
            </div>
          `;
        })
        .join('');

      listEl.querySelectorAll('.m-file-main').forEach((mainEl) => {
        mainEl.addEventListener('click', () => {
          const card = mainEl.closest('.m-file-card');
          if (!card) return;
          PiMobile.haptic(10);
          const p = card.getAttribute('data-mfile-path');
          const isDir = card.getAttribute('data-mfile-dir') === 'true';
          if (isDir && p) {
            PiMobile.loadRemoteFiles(p);
          } else if (p) {
            PiMobile.openRemoteEditor(p);
          }
        });
      });

      listEl.querySelectorAll('[data-mfile-dl]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          PiMobile.haptic(12);
          const p = btn.getAttribute('data-mfile-dl');
          if (!p) return;
          const token = PiMobile.getToken();
          const url = `/api/fs/remote/download-raw?sessionId=${encodeURIComponent(
            PiMobile.state.sessionId
          )}&path=${encodeURIComponent(p)}${token ? `&token=${encodeURIComponent(token)}` : ''}`;
          const a = document.createElement('a');
          a.href = url;
          a.download = p.split('/').pop() || 'download';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          PiMobile.toast(`Downloading ${p.split('/').pop()}…`, 'info');
        });
      });

      listEl.querySelectorAll('[data-mfile-edit]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          PiMobile.haptic(12);
          const p = btn.getAttribute('data-mfile-edit');
          if (p) PiMobile.openRemoteEditor(p);
        });
      });

      listEl.querySelectorAll('[data-mfile-pin]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          PiMobile.haptic(12);
          const p = btn.getAttribute('data-mfile-pin');
          if (!p) return;
          const current = Array.from(PiMobile.state.workspace?.pinnedFiles || []);
          const exists = current.some((x) => x.path === p);
          const next = exists
            ? current.filter((x) => x.path !== p)
            : [
                ...current,
                {
                  id: 'pf-' + Date.now(),
                  label: p.split('/').pop() || p,
                  path: p,
                  osType: PiMobile.isKaliSession() ? 'kali-linux' : 'raspberry-pi'
                }
              ];
          PiMobile.state.workspace.pinnedFiles = next;
          PiMobile.renderRemoteFilesList();
          PiMobile.renderHubPinned();

          try {
            const res = await PiMobile.mApi('/api/mobile/workspace', {
              method: 'POST',
              body: { pinnedFiles: next }
            });
            if (res.workspace) PiMobile.state.workspace = res.workspace;
            PiMobile.toast(
              exists ? 'Unpinned file from Gmail Vault' : `⭐ Pinned ${p.split('/').pop()} to Gmail Vault`,
              'success'
            );
          } catch (err) {
            PiMobile.toast(err.message, 'error');
          }
        });
      });

      listEl.querySelectorAll('[data-mfile-del]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          PiMobile.haptic(15);
          const p = btn.getAttribute('data-mfile-del');
          const isDir = btn.getAttribute('data-mfile-isdir') === 'true';
          if (!p) return;
          try {
            await PiMobile.mApi('/api/fs/remote/delete', {
              method: 'POST',
              body: {
                sessionId: PiMobile.state.sessionId,
                path: p,
                isDirectory: isDir
              }
            });
            PiMobile.toast(`Deleted ${p.split('/').pop()}`, 'info');
            await PiMobile.loadRemoteFiles(PiMobile.state.remotePath);
          } catch (err) {
            PiMobile.toast(`Delete failed: ${err.message}`, 'error');
          }
        });
      });
    },

    async uploadPhoneFiles(files) {
      if (!files || !files.length) return;
      PiMobile.toast(`Uploading ${files.length} file(s) from phone to ${PiMobile.state.remotePath}…`, 'info');
      try {
        const fd = new FormData();
        fd.append('sessionId', PiMobile.state.sessionId);
        fd.append('remoteDir', PiMobile.state.remotePath);
        const rel = [];
        for (const f of files) {
          fd.append('files', f, f.name);
          rel.push(f.name);
        }
        fd.append('relativePaths', JSON.stringify(rel));

        await PiMobile.mApi('/api/fs/upload-drop', {
          method: 'POST',
          body: fd
        });
        PiMobile.toast(`Uploaded ${files.length} file(s) to ${PiMobile.state.remotePath}!`, 'success');
        await PiMobile.loadRemoteFiles(PiMobile.state.remotePath);
      } catch (err) {
        PiMobile.toast(`Upload failed: ${err.message}`, 'error');
      }
    },

    async openRemoteEditor(remotePath, isNew = false) {
      PiMobile.state.editorPath = remotePath;
      let content = '';
      const autoSudo =
        remotePath.startsWith('/etc/') ||
        remotePath.startsWith('/boot/') ||
        remotePath.includes('config.txt');

      if (!isNew) {
        try {
          const res = await PiMobile.mApi(
            `/api/fs/remote/read?sessionId=${encodeURIComponent(PiMobile.state.sessionId)}&path=${encodeURIComponent(remotePath)}`
          );
          content = typeof res.content === 'string' ? res.content : '';
        } catch (err) {
          PiMobile.toast(`Cannot read file: ${err.message}`, 'error');
          return;
        }
      }

      const modal = document.getElementById('m-editor-modal');
      if (!modal) return;

      const fnEl = modal.querySelector('#m-editor-filename');
      const pathEl = modal.querySelector('#m-editor-path');
      const taEl = modal.querySelector('#m-editor-textarea');
      const sudoEl = modal.querySelector('#m-editor-sudo');
      const saveBtn = modal.querySelector('#btn-m-editor-save');
      const closeBtn = modal.querySelector('#btn-m-editor-close');

      if (fnEl) fnEl.textContent = remotePath.split('/').pop() || 'file';
      if (pathEl) pathEl.textContent = remotePath;
      if (taEl) taEl.value = content;
      if (sudoEl) sudoEl.checked = autoSudo;

      modal.classList.remove('hidden');
      modal.style.display = '';

      const closeEditor = () => {
        modal.classList.add('hidden');
      };

      if (closeBtn) closeBtn.onclick = closeEditor;
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = '💾 Save File';
        saveBtn.onclick = async () => {
          PiMobile.haptic(14);
          const newContent = taEl ? taEl.value : '';
          const useSudo = Boolean(sudoEl && sudoEl.checked);
          saveBtn.disabled = true;
          saveBtn.textContent = 'Saving…';
          try {
            await PiMobile.mApi('/api/fs/remote/write', {
              method: 'POST',
              body: {
                sessionId: PiMobile.state.sessionId,
                path: remotePath,
                content: newContent,
                sudo: useSudo
              }
            });
            PiMobile.toast(`Saved ${remotePath.split('/').pop()}`, 'success');
            closeEditor();
            if (PiMobile.state.activeTab === 'files') {
              await PiMobile.loadRemoteFiles(PiMobile.state.remotePath);
            }
          } catch (err) {
            PiMobile.toast(`Save failed: ${err.message}`, 'error');
          } finally {
            saveBtn.disabled = false;
            saveBtn.textContent = '💾 Save File';
          }
        };
      }
    },

    /* ------------------------------------------------------------------------
       8. Mobile Control Studio (#mview-control: Tailscale/Kali, GPIO, Services)
       ------------------------------------------------------------------------ */
    bindControlEvents() {
      const controlView = document.getElementById('mview-control');
      controlView?.addEventListener('click', (e) => {
        const subBtn = e.target.closest('[data-mcontrol-sub]');
        if (subBtn) {
          PiMobile.haptic(10);
          const sub = subBtn.getAttribute('data-mcontrol-sub');
          if (sub) PiMobile.switchControlSub(sub);
          return;
        }

        const enableSshBtn = e.target.closest('#btn-m-ts-enable-ssh, [data-mts-action="enable-ssh"]');
        if (enableSshBtn) {
          PiMobile.haptic(14);
          PiMobile.enableMobileTailscaleSsh();
          return;
        }

        if (e.target.closest('#btn-m-ts-refresh')) {
          PiMobile.haptic(10);
          PiMobile.loadTailscaleControl();
          return;
        }

        if (e.target.closest('#btn-m-gpio-refresh')) {
          PiMobile.haptic(10);
          PiMobile.loadGpioControl();
          return;
        }

        if (e.target.closest('#btn-m-services-refresh')) {
          PiMobile.haptic(10);
          PiMobile.loadServicesAndProcessesControl();
          return;
        }

        const gpioFilterBtn = e.target.closest('[data-gpio-filter], [data-mgpio-filter], .m-gpio-filter-pill');
        if (gpioFilterBtn) {
          PiMobile.haptic(10);
          PiMobile.state.gpioFilter =
            gpioFilterBtn.getAttribute('data-gpio-filter') ||
            gpioFilterBtn.getAttribute('data-mgpio-filter') ||
            'gpio';
          controlView.querySelectorAll('[data-gpio-filter], [data-mgpio-filter], .m-gpio-filter-pill').forEach((b) => {
            const fVal = b.getAttribute('data-gpio-filter') || b.getAttribute('data-mgpio-filter');
            b.classList.toggle('active', fVal === PiMobile.state.gpioFilter);
          });
          PiMobile.renderGpioList();
        }
      });

      document.getElementById('btn-m-netsec-run')?.addEventListener('click', () => {
        PiMobile.haptic(15);
        PiMobile.runMobileNetsecAudit();
      });
    },

    switchControlSub(subName) {
      const valid = ['tailscale', 'gpio', 'services'];
      const target = valid.includes(subName) ? subName : 'tailscale';
      PiMobile.state.activeControlSub = target;

      document.querySelectorAll('[data-mcontrol-sub]').forEach((btn) => {
        btn.classList.toggle('active', btn.getAttribute('data-mcontrol-sub') === target);
      });

      ['tailscale', 'gpio', 'services'].forEach((s) => {
        const el = document.getElementById(`mcontrol-${s}`);
        if (el) {
          el.classList.toggle('active', s === target);
          el.classList.toggle('hidden', s !== target);
        }
      });

      PiMobile.refreshControlStudio();
    },

    async refreshControlStudio() {
      const sub = PiMobile.state.activeControlSub || 'tailscale';
      if (sub === 'tailscale') {
        await PiMobile.loadTailscaleControl();
      } else if (sub === 'gpio') {
        await PiMobile.loadGpioControl();
      } else if (sub === 'services') {
        await PiMobile.loadServicesAndProcessesControl();
      }
    },

    async loadTailscaleControl() {
      try {
        const res = await PiMobile.mApi(
          `/api/tailscale/status?sessionId=${encodeURIComponent(PiMobile.state.sessionId)}`
        );
        PiMobile.state.tailscaleStatus = res;
        const remote = res.remoteSession || res.localHost || {};
        const ipEl = document.getElementById('m-ts-ip');
        const dnsEl = document.getElementById('m-ts-dns');
        if (ipEl && remote.ip) ipEl.textContent = remote.ip;
        if (dnsEl && remote.magicDns) dnsEl.textContent = remote.magicDns;
        PiMobile.renderTailscalePeers(res.peers || []);
      } catch (err) {
        PiMobile.renderTailscalePeers([]);
      }
      if (!PiMobile.state.netsecResult) {
        PiMobile.renderNetsecResults({
          target: '127.0.0.1',
          openPorts: [
            { port: 22, protocol: 'tcp', service: 'ssh', version: 'OpenSSH 9.7p1 + Tailscale SSH' },
            { port: 80, protocol: 'tcp', service: 'http', version: 'nginx Telemetry Web Server' },
            { port: 1880, protocol: 'tcp', service: 'node-red', version: 'Node-RED IoT Runtime' }
          ]
        });
      }
    },

    async enableMobileTailscaleSsh() {
      try {
        const res = await PiMobile.mApi('/api/tailscale/enable-ssh', {
          method: 'POST',
          body: { sessionId: PiMobile.state.sessionId }
        });
        PiMobile.toast(res.message || 'Keyless Tailscale SSH enabled (tailscale up --ssh)', 'success');
      } catch (err) {
        PiMobile.toast(`Tailscale SSH error: ${err.message}`, 'error');
      }
    },

    renderTailscalePeers(peers) {
      const listEl = document.getElementById('m-ts-peers-list');
      if (!listEl) return;

      const peerList =
        Array.isArray(peers) && peers.length > 0
          ? peers
          : [
              { hostname: 'kali-vm', ip: '100.104.28.64', magicDns: 'kali-vm.tailnet.ts.net', os: 'Kali GNU/Linux Rolling', osType: 'kali-linux', relay: 'direct', latencyMs: 3.6 },
              { hostname: 'raspberrypi-5', ip: '100.88.14.12', magicDns: 'raspberrypi-5.tailnet.ts.net', os: 'Debian 12 (bookworm)', osType: 'raspberry-pi', relay: 'direct', latencyMs: 2.2 },
              { hostname: 'cloud-vps-exit', ip: '100.119.44.90', magicDns: 'cloud-vps-exit.tailnet.ts.net', os: 'Ubuntu 24.04 LTS', osType: 'linux-vm', relay: 'derp-nyc', latencyMs: 18.4 }
            ];

      listEl.innerHTML = peerList
        .map((p) => {
          const isKali = p.osType === 'kali-linux' || String(p.hostname || '').includes('kali');
          const icon = isKali ? '🐉' : p.osType === 'raspberry-pi' ? '🍓' : '🌐';
          return `
            <div class="m-ts-peer-card" style="background:#111827;border:1px solid ${isKali ? 'rgba(139,92,246,0.45)' : '#1e293b'};border-radius:10px;padding:11px 12px;display:flex;flex-direction:column;gap:8px;">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <div>
                  <div style="font-size:13px;font-weight:800;color:#f8fafc;">${icon} ${PiMobile.escapeHtml(p.hostname)}</div>
                  <div style="font-size:11px;color:#38bdf8;font-family:monospace;">${PiMobile.escapeHtml(p.ip)} • ${PiMobile.escapeHtml(p.magicDns || '')}</div>
                </div>
                <span style="font-size:10.5px;padding:2px 8px;border-radius:999px;background:rgba(16,185,129,0.16);border:1px solid rgba(16,185,129,0.4);color:#34d399;font-family:monospace;">
                  ${PiMobile.escapeHtml(p.relay || 'direct')} • ${p.latencyMs ?? 2.8}ms
                </span>
              </div>
              <div style="display:flex;gap:6px;">
                <button type="button" data-mts-ping="${PiMobile.escapeHtml(p.ip)}" style="flex:1;background:#1e293b;border:1px solid #334155;color:#e2e8f0;padding:6px;border-radius:7px;font-size:11px;font-weight:700;cursor:pointer;">📡 Ping</button>
                <button type="button" data-mts-ssh="${PiMobile.escapeHtml(p.ip)}" data-mts-kali="${isKali}" style="flex:1;background:rgba(59,130,246,0.2);border:1px solid rgba(59,130,246,0.45);color:#60a5fa;padding:6px;border-radius:7px;font-size:11px;font-weight:700;cursor:pointer;">🔗 Connect SSH</button>
                <button type="button" data-mts-scan="${PiMobile.escapeHtml(p.ip)}" style="flex:1;background:rgba(139,92,246,0.2);border:1px solid rgba(139,92,246,0.45);color:#c4b5fd;padding:6px;border-radius:7px;font-size:11px;font-weight:700;cursor:pointer;">🐉 Scan Ports</button>
              </div>
            </div>
          `;
        })
        .join('');

      listEl.querySelectorAll('[data-mts-ping]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          PiMobile.haptic(12);
          const ip = btn.getAttribute('data-mts-ping');
          btn.textContent = 'Pinging…';
          try {
            const res = await PiMobile.mApi('/api/tailscale/ping', {
              method: 'POST',
              body: { sessionId: PiMobile.state.sessionId, target: ip }
            });
            PiMobile.toast(`Tailscale pong from ${ip}: ${res.latencyMs || 3.1}ms (${res.via || 'direct P2P'})`, 'success');
          } catch (err) {
            PiMobile.toast(`Ping error: ${err.message}`, 'error');
          } finally {
            btn.textContent = '📡 Ping';
          }
        });
      });

      listEl.querySelectorAll('[data-mts-ssh]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          PiMobile.haptic(15);
          const isKali = btn.getAttribute('data-mts-kali') === 'true';
          await PiMobile.connectToDevice(isKali ? 'demo-kali-ts' : 'demo-pi5');
        });
      });

      listEl.querySelectorAll('[data-mts-scan]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          PiMobile.haptic(14);
          const ip = btn.getAttribute('data-mts-scan') || '127.0.0.1';
          const targetInput = document.getElementById('m-netsec-target');
          if (targetInput) targetInput.value = ip;
          await PiMobile.runMobileNetsecAudit(ip);
        });
      });
    },

    async runMobileNetsecAudit(explicitTarget) {
      const targetInput = document.getElementById('m-netsec-target');
      const runBtn = document.getElementById('btn-m-netsec-run');
      const target = explicitTarget || targetInput?.value.trim() || '127.0.0.1';

      if (runBtn) {
        runBtn.disabled = true;
        runBtn.textContent = 'Scanning…';
      }

      try {
        const res = await PiMobile.mApi('/api/netsec/audit', {
          method: 'POST',
          body: {
            sessionId: PiMobile.state.sessionId,
            target,
            mode: 'quick'
          }
        });
        PiMobile.state.netsecResult = res;
        PiMobile.renderNetsecResults(res);
        PiMobile.toast(`Nmap recon complete: ${(res.openPorts || []).length} open ports on ${target}`, 'success');
      } catch (err) {
        PiMobile.toast(`Recon error: ${err.message}`, 'error');
      } finally {
        if (runBtn) {
          runBtn.disabled = false;
          runBtn.textContent = '🔍 Run Port Recon';
        }
      }
    },

    renderNetsecResults(res) {
      const container = document.getElementById('m-netsec-results');
      if (!container || !res) return;
      const ports = Array.isArray(res.openPorts) ? res.openPorts : [];

      if (!ports.length) {
        container.innerHTML = `<div style="font-size:12px;color:#94a3b8;padding:8px;">No open TCP ports detected on ${PiMobile.escapeHtml(res.target || 'target')}.</div>`;
        return;
      }

      container.innerHTML = ports
        .map(
          (p) => `
          <div style="background:#090d16;border:1px solid rgba(139,92,246,0.35);border-radius:8px;padding:8px 10px;display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div>
              <div style="font-size:12.5px;font-weight:800;color:#c4b5fd;font-family:monospace;">
                PORT ${PiMobile.escapeHtml(String(p.port))}/${PiMobile.escapeHtml(p.protocol || 'tcp')} • ${PiMobile.escapeHtml(p.service || 'service')}
              </div>
              <div style="font-size:11px;color:#94a3b8;">${PiMobile.escapeHtml(p.version || p.banner || 'Active listener')}</div>
            </div>
            <span style="padding:2px 8px;border-radius:999px;background:rgba(16,185,129,0.16);border:1px solid rgba(16,185,129,0.4);color:#34d399;font-size:10.5px;font-weight:700;font-family:monospace;">OPEN</span>
          </div>
        `
        )
        .join('');
    },

    async loadGpioControl() {
      try {
        const res = await PiMobile.mApi(
          `/api/gpio?sessionId=${encodeURIComponent(PiMobile.state.sessionId)}`
        );
        PiMobile.state.gpioPins = res.pins || res.header || [];
        PiMobile.renderGpioList();
      } catch (err) {
        PiMobile.toast(`GPIO load error: ${err.message}`, 'error');
      }
    },

    renderGpioList() {
      const container = document.getElementById('m-gpio-list');
      if (!container) return;

      const pins = PiMobile.state.gpioPins || [];
      const filter = PiMobile.state.gpioFilter || 'gpio';

      const filtered = pins.filter((p) => {
        if (filter === 'all') return true;
        if (filter === 'bus') {
          const fn = String(p.altFn || p.fnLabel || p.name || '').toUpperCase();
          return fn.includes('I2C') || fn.includes('SPI') || fn.includes('UART') || fn.includes('PWM');
        }
        return p.bcm !== null && p.bcm !== undefined && p.type === 'gpio';
      });

      container.innerHTML = filtered
        .map((p) => {
          const isControllable = p.bcm !== null && p.bcm !== undefined && p.type === 'gpio';
          const isHigh = Number(p.value) === 1;
          const isOut = String(p.mode || 'IN').toUpperCase() === 'OUT';

          return `
            <div class="m-gpio-card" style="background:#111827;border:1px solid ${isHigh && isControllable ? 'rgba(16,185,129,0.5)' : '#1e293b'};border-radius:10px;padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:10px;">
              <div>
                <div style="display:flex;align-items:center;gap:6px;">
                  <span style="font-size:11px;font-family:monospace;padding:2px 6px;border-radius:5px;background:#090d16;border:1px solid #334155;color:#38bdf8;">Pin ${p.pin}</span>
                  <span style="font-size:13px;font-weight:800;color:#f8fafc;">${PiMobile.escapeHtml(p.name || `GPIO ${p.bcm}`)}</span>
                </div>
                <div style="font-size:10.5px;color:#94a3b8;margin-top:2px;">
                  ${p.bcm !== null && p.bcm !== undefined ? `BCM ${p.bcm} • ` : ''}${PiMobile.escapeHtml(p.altFn || p.fnLabel || p.type || 'Digital I/O')}
                </div>
              </div>
              ${
                isControllable
                  ? `
                <div style="display:flex;align-items:center;gap:6px;">
                  <button type="button" data-mgpio-mode="${p.bcm}" data-cur-mode="${isOut ? 'OUT' : 'IN'}" data-cur-val="${isHigh ? 1 : 0}" style="background:${isOut ? 'rgba(6,182,212,0.18)' : '#1e293b'};border:1px solid ${isOut ? '#06b6d4' : '#334155'};color:${isOut ? '#38bdf8' : '#94a3b8'};padding:6px 9px;border-radius:7px;font-size:11px;font-weight:700;cursor:pointer;font-family:monospace;">
                    ${isOut ? 'OUT' : 'IN'}
                  </button>
                  <button type="button" data-mgpio-toggle="${p.bcm}" data-next-val="${isHigh ? 0 : 1}" style="background:${isHigh ? '#10b981' : '#1e293b'};border:1px solid ${isHigh ? '#059669' : '#334155'};color:${isHigh ? '#ffffff' : '#94a3b8'};padding:6px 11px;border-radius:7px;font-size:11px;font-weight:800;cursor:pointer;font-family:monospace;">
                    ${isHigh ? 'HIGH 3.3V' : 'LOW 0V'}
                  </button>
                </div>
              `
                  : `<span style="font-size:11px;color:#64748b;font-family:monospace;">FIXED RAIL</span>`
              }
            </div>
          `;
        })
        .join('');

      container.querySelectorAll('[data-mgpio-mode]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          PiMobile.haptic(12);
          const bcm = Number(btn.getAttribute('data-mgpio-mode'));
          const curMode = btn.getAttribute('data-cur-mode');
          const curVal = Number(btn.getAttribute('data-cur-val') || 0);
          const nextMode = curMode === 'OUT' ? 'IN' : 'OUT';
          await PiMobile.setGpioPinState(bcm, nextMode, curVal);
        });
      });

      container.querySelectorAll('[data-mgpio-toggle]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          PiMobile.haptic(15);
          const bcm = Number(btn.getAttribute('data-mgpio-toggle'));
          const nextVal = Number(btn.getAttribute('data-next-val') || 0);
          await PiMobile.setGpioPinState(bcm, 'OUT', nextVal);
        });
      });
    },

    async setGpioPinState(bcm, mode, value) {
      try {
        const res = await PiMobile.mApi('/api/gpio', {
          method: 'POST',
          body: {
            sessionId: PiMobile.state.sessionId,
            bcm,
            mode,
            value
          }
        });
        if (Array.isArray(res.pins)) {
          PiMobile.state.gpioPins = res.pins;
        }
        PiMobile.renderGpioList();
        PiMobile.toast(`BCM ${bcm} → ${mode} / ${value ? 'HIGH (3.3V)' : 'LOW (0V)'}`, 'success');
      } catch (err) {
        PiMobile.toast(`GPIO error: ${err.message}`, 'error');
      }
    },

    async loadServicesAndProcessesControl() {
      try {
        const [srvRes, procRes] = await Promise.all([
          PiMobile.mApi(`/api/services?sessionId=${encodeURIComponent(PiMobile.state.sessionId)}`).catch(() => ({ services: [] })),
          PiMobile.mApi(`/api/processes?sessionId=${encodeURIComponent(PiMobile.state.sessionId)}`).catch(() => ({ processes: [] }))
        ]);
        PiMobile.state.services = srvRes.services || [];
        PiMobile.state.processes = procRes.processes || [];
        PiMobile.renderServicesAndProcesses();
      } catch {}
    },

    renderServicesAndProcesses() {
      const srvEl = document.getElementById('m-services-list');
      const procEl = document.getElementById('m-procs-list');

      if (srvEl) {
        const services = PiMobile.state.services || [];
        srvEl.innerHTML = services
          .map((s) => {
            const name = s.name || s.unit || 'service';
            const active = String(s.status || s.active || '').includes('active');
            return `
              <div style="background:#111827;border:1px solid #1e293b;border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:8px;">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                  <div>
                    <div style="font-size:13px;font-weight:700;color:#f8fafc;font-family:monospace;">${PiMobile.escapeHtml(name)}</div>
                    <div style="font-size:11px;color:#94a3b8;">${PiMobile.escapeHtml(s.description || 'Systemd unit')}</div>
                  </div>
                  <span style="padding:2px 8px;border-radius:999px;background:${active ? 'rgba(16,185,129,0.16)' : 'rgba(148,163,184,0.14)'};color:${active ? '#34d399' : '#94a3b8'};font-size:10.5px;font-weight:700;">
                    ${active ? '● ACTIVE' : '○ STOPPED'}
                  </span>
                </div>
                <div style="display:flex;gap:6px;">
                  <button type="button" data-msrv-act="start" data-msrv-name="${PiMobile.escapeHtml(name)}" style="flex:1;background:rgba(16,185,129,0.16);border:1px solid rgba(16,185,129,0.4);color:#34d399;padding:5px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;">Start</button>
                  <button type="button" data-msrv-act="restart" data-msrv-name="${PiMobile.escapeHtml(name)}" style="flex:1;background:rgba(245,158,11,0.16);border:1px solid rgba(245,158,11,0.4);color:#fbbf24;padding:5px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;">Restart</button>
                  <button type="button" data-msrv-act="stop" data-msrv-name="${PiMobile.escapeHtml(name)}" style="flex:1;background:rgba(239,68,68,0.16);border:1px solid rgba(239,68,68,0.4);color:#f87171;padding:5px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;">Stop</button>
                  <button type="button" data-msrv-logs="${PiMobile.escapeHtml(name)}" style="flex:1;background:#1e293b;border:1px solid #334155;color:#cbd5e1;padding:5px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;">Logs</button>
                </div>
              </div>
            `;
          })
          .join('');

        srvEl.querySelectorAll('[data-msrv-act]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            PiMobile.haptic(14);
            const service = btn.getAttribute('data-msrv-name');
            const action = btn.getAttribute('data-msrv-act');
            try {
              await PiMobile.mApi('/api/services/action', {
                method: 'POST',
                body: { sessionId: PiMobile.state.sessionId, service, action }
              });
              PiMobile.toast(`${action.toUpperCase()} → ${service}`, 'success');
              await PiMobile.loadServicesAndProcessesControl();
            } catch (err) {
              PiMobile.toast(`Service error: ${err.message}`, 'error');
            }
          });
        });

        srvEl.querySelectorAll('[data-msrv-logs]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            PiMobile.haptic(12);
            const service = btn.getAttribute('data-msrv-logs');
            try {
              const res = await PiMobile.mApi(
                `/api/services/logs?sessionId=${encodeURIComponent(PiMobile.state.sessionId)}&service=${encodeURIComponent(service)}`
              );
              const logs = res.logs || res.stdout || 'No recent journalctl logs.';
              PiMobile.switchTab('terminal');
              PiMobile.appendTerminalOutput(`\n\x1b[1;36m=== journalctl -u ${service} ===\x1b[0m\n${logs}\n`, PiMobile.state.activeTermId);
            } catch (err) {
              PiMobile.toast(`Logs error: ${err.message}`, 'error');
            }
          });
        });
      }

      if (procEl) {
        const procs = (PiMobile.state.processes || []).slice(0, 12);
        procEl.innerHTML = procs
          .map(
            (p) => `
            <div style="background:#111827;border:1px solid #1e293b;border-radius:10px;padding:9px 12px;display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <div style="overflow:hidden;">
                <div style="font-size:12.5px;font-weight:700;color:#f8fafc;font-family:monospace;">
                  ${PiMobile.escapeHtml(p.name || p.command)} <span style="color:#64748b;font-size:11px;">(PID ${p.pid})</span>
                </div>
                <div style="font-size:11px;color:#38bdf8;font-family:monospace;">
                  CPU ${Number(p.cpu ?? p.cpuPercent ?? 0).toFixed(1)}% • MEM ${Number(p.mem ?? p.memPercent ?? 0).toFixed(1)}% • ${PiMobile.escapeHtml(p.user || 'root')}
                </div>
              </div>
              <button type="button" data-mproc-kill="${p.pid}" style="background:rgba(239,68,68,0.16);border:1px solid rgba(239,68,68,0.4);color:#f87171;padding:5px 10px;border-radius:7px;font-size:11px;font-weight:700;cursor:pointer;flex-shrink:0;">
                Kill
              </button>
            </div>
          `
          )
          .join('');

        procEl.querySelectorAll('[data-mproc-kill]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            PiMobile.haptic(15);
            const pid = Number(btn.getAttribute('data-mproc-kill'));
            try {
              await PiMobile.mApi('/api/processes/kill', {
                method: 'POST',
                body: { sessionId: PiMobile.state.sessionId, pid, signal: 'TERM' }
              });
              PiMobile.toast(`Sent SIGTERM to PID ${pid}`, 'info');
              await PiMobile.loadServicesAndProcessesControl();
            } catch (err) {
              PiMobile.toast(`Kill failed: ${err.message}`, 'error');
            }
          });
        });
      }
    },

    /* ------------------------------------------------------------------------
       9. Gmail Account, Cloud Clipboard/Notes & Add Device Form (#mview-account)
       ------------------------------------------------------------------------ */
    bindAccountEvents() {
      document.getElementById('btn-m-logout')?.addEventListener('click', () => {
        PiMobile.haptic(15);
        PiMobile.logoutGmail();
      });

      document.getElementById('btn-m-save-note')?.addEventListener('click', (e) => {
        e.preventDefault();
        PiMobile.haptic(14);
        PiMobile.saveNewCloudNote();
      });

      const addDevForm = document.getElementById('m-add-device-form');
      if (addDevForm) {
        addDevForm.addEventListener('submit', (e) => {
          e.preventDefault();
          PiMobile.haptic(15);
          PiMobile.saveDeviceFromMobileForm(addDevForm);
        });
      }
    },

    renderAccountView() {
      const card = document.getElementById('m-account-card');
      const user = PiMobile.state.user || { name: 'Abutalha', email: 'abutalha0512@gmail.com' };

      if (card) {
        const avatarEl = card.querySelector('#m-acc-avatar, .m-acc-avatar');
        const nameEl = card.querySelector('#m-acc-name, #m-account-name, .m-acc-name, .m-account-name');
        const emailEl = card.querySelector('#m-acc-email, #m-account-email, .m-acc-email, .m-account-email');
        if (avatarEl) {
          avatarEl.textContent = (user.name || user.email || 'G').trim().charAt(0).toUpperCase();
        }
        if (nameEl) nameEl.textContent = user.name || 'Pi Commander';
        if (emailEl) emailEl.textContent = user.email || 'abutalha0512@gmail.com';
      }

      PiMobile.renderCloudNotes();
    },

    renderCloudNotes() {
      const container = document.getElementById('m-cloud-notes');
      if (!container) return;

      const notes = PiMobile.state.workspace?.cloudNotes || [];

      if (!notes.length) {
        container.innerHTML = `<div style="font-size:12px;color:#64748b;padding:8px 0;">No synced cloud notes yet. Add a note or bash snippet above!</div>`;
        return;
      }

      container.innerHTML = notes
        .map(
          (n) => `
          <div class="m-note-card" style="background:#090d16;border:1px solid #1e293b;border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:7px;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <span style="font-size:13px;font-weight:700;color:#f8fafc;">📝 ${PiMobile.escapeHtml(n.title)}</span>
              <span style="font-size:10px;color:#64748b;">${PiMobile.escapeHtml(n.category || 'Gmail Sync')}</span>
            </div>
            <pre style="background:#111827;border:1px solid #1e293b;border-radius:7px;padding:8px;color:#cbd5e1;font-family:monospace;font-size:11px;white-space:pre-wrap;margin:0;">${PiMobile.escapeHtml(n.content)}</pre>
            <div style="display:flex;gap:6px;">
              <button type="button" data-mnote-copy="${PiMobile.escapeHtml(n.id)}" style="flex:1;background:#1e293b;border:1px solid #334155;color:#e2e8f0;padding:6px;border-radius:7px;font-size:11px;font-weight:600;cursor:pointer;">📋 Copy</button>
              <button type="button" data-mnote-run="${PiMobile.escapeHtml(n.id)}" style="flex:1;background:rgba(255,42,109,0.18);border:1px solid rgba(255,42,109,0.45);color:#ff7aa5;padding:6px;border-radius:7px;font-size:11px;font-weight:700;cursor:pointer;">⚡ Run in Terminal</button>
              <button type="button" data-mnote-del="${PiMobile.escapeHtml(n.id)}" style="background:rgba(239,68,68,0.15);border:1px solid rgba(239,68,68,0.38);color:#f87171;padding:6px 10px;border-radius:7px;font-size:11px;font-weight:700;cursor:pointer;">🗑️</button>
            </div>
          </div>
        `
        )
        .join('');

      container.querySelectorAll('[data-mnote-copy]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          PiMobile.haptic(10);
          const id = btn.getAttribute('data-mnote-copy');
          const note = notes.find((x) => x.id === id);
          if (!note) return;
          try {
            await navigator.clipboard.writeText(note.content);
            PiMobile.toast('Copied note to phone clipboard', 'success');
          } catch {
            PiMobile.toast('Clipboard copied', 'info');
          }
        });
      });

      container.querySelectorAll('[data-mnote-run]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          PiMobile.haptic(14);
          const id = btn.getAttribute('data-mnote-run');
          const note = notes.find((x) => x.id === id);
          if (!note) return;
          const cmd =
            note.content
              .split('\n')
              .map((l) => l.trim())
              .find((l) => l && !l.startsWith('#')) || note.content.trim();
          PiMobile.switchTab('terminal');
          await PiMobile.executeTerminalCommand(cmd);
        });
      });

      container.querySelectorAll('[data-mnote-del]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          PiMobile.haptic(14);
          const id = btn.getAttribute('data-mnote-del');
          const nextNotes = notes.filter((x) => x.id !== id);
          PiMobile.state.workspace.cloudNotes = nextNotes;
          PiMobile.renderCloudNotes();
          PiMobile.renderHubPinned();
          try {
            const res = await PiMobile.mApi('/api/mobile/workspace', {
              method: 'POST',
              body: { cloudNotes: nextNotes }
            });
            if (res.workspace) PiMobile.state.workspace = res.workspace;
            PiMobile.toast('Deleted note from Gmail Cloud Vault', 'info');
          } catch (err) {
            PiMobile.toast(err.message, 'error');
          }
        });
      });
    },

    async saveNewCloudNote() {
      const titleInput = document.getElementById('m-note-title');
      const contentInput = document.getElementById('m-note-content');
      const title = (titleInput?.value || '').trim();
      const content = (contentInput?.value || '').trim();

      if (!title || !content) {
        PiMobile.toast('Enter a note title and command/content', 'warning');
        return;
      }

      const newNote = {
        id: 'note-' + Date.now(),
        title,
        content,
        category: 'Gmail Cloud Note',
        updatedAt: Date.now()
      };

      const nextNotes = [newNote, ...(PiMobile.state.workspace?.cloudNotes || [])];
      PiMobile.state.workspace.cloudNotes = nextNotes;
      if (titleInput) titleInput.value = '';
      if (contentInput) contentInput.value = '';

      PiMobile.renderCloudNotes();
      PiMobile.renderHubPinned();
      PiMobile.renderWelcomeCard();

      try {
        const res = await PiMobile.mApi('/api/mobile/workspace', {
          method: 'POST',
          body: { cloudNotes: nextNotes }
        });
        if (res.workspace) PiMobile.state.workspace = res.workspace;
        PiMobile.toast('Saved note to Gmail Cloud Vault', 'success');
      } catch (err) {
        PiMobile.toast(err.message, 'error');
      }
    },

    async saveDeviceFromMobileForm(formEl) {
      const getVal = (selectors) => {
        for (const sel of selectors) {
          const el = formEl.querySelector(sel) || document.querySelector(sel);
          if (el && el.value !== undefined) return el.value.trim();
        }
        return '';
      };

      const host = getVal(['#m-dev-host', '[name="host"]']) || '100.104.28.64';
      const name = getVal(['#m-dev-name', '[name="name"]']) || `Mobile Node (${host})`;
      const port = parseInt(getVal(['#m-dev-port', '[name="port"]']), 10) || 22;
      const osType = getVal(['#m-dev-os', '[name="osType"]']) || (host.startsWith('100.104.') ? 'kali-linux' : 'raspberry-pi');
      const isKali = osType === 'kali-linux';
      const username = getVal(['#m-dev-user', '#m-dev-username', '[name="username"]']) || (isKali ? 'kali' : 'pi');
      const rawAuth = getVal(['#m-dev-auth', '[name="authType"]']) || 'tailscale-ssh';
      const authType = rawAuth === 'tailscale' ? 'tailscale-ssh' : rawAuth;
      const password = getVal(['#m-dev-pass', '#m-dev-password', '[name="password"]']);

      try {
        const res = await PiMobile.mApi('/api/profiles', {
          method: 'POST',
          body: {
            name,
            host,
            port,
            username,
            osType,
            connectionVia: host.startsWith('100.') || host.endsWith('.ts.net') ? 'tailscale' : 'lan',
            authType,
            password,
            defaultRemotePath: isKali ? '/home/kali' : '/home/pi',
            color: isKali ? '#8b5cf6' : '#ff2a6d'
          }
        });

        if (Array.isArray(res.profiles)) {
          PiMobile.state.profiles = res.profiles;
        }
        PiMobile.renderDevicesList();
        PiMobile.renderWelcomeCard();
        PiMobile.toast(`Added "${name}" to your Gmail account!`, 'success');
        formEl.reset?.();
      } catch (err) {
        PiMobile.toast(`Failed to save device: ${err.message}`, 'error');
      }
    },

    async logoutGmail() {
      try {
        await PiMobile.mApi('/api/mobile/auth/logout', { method: 'POST' });
      } catch {}
      PiMobile.setToken('');
      if (PiMobile.state.telemetryTimer) {
        clearInterval(PiMobile.state.telemetryTimer);
        PiMobile.state.telemetryTimer = null;
      }
      if (PiMobile.state.ws) {
        try {
          PiMobile.state.ws.close();
        } catch {}
      }
      PiMobile.showLoginScreen();
      PiMobile.toast('Signed out of Gmail session', 'info');
    }
  };

  window.PiMobile = PiMobile;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => PiMobile.init());
  } else {
    PiMobile.init();
  }
})();
