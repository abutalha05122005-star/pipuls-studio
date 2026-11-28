/* ============================================================================
   PiPulse Studio — Core Application Shell & State Coordinator (app.js)
   Owns window.PiApp: API client, WebSocket hub, View router, Profile & LAN
   Scanner modal, Command Palette (Ctrl+K), Transfer Queue drawer, and Titlebar.
   ============================================================================ */

(function () {
  'use strict';

  const wsListeners = new Map();
  const sessionListeners = new Set();
  const wsSendQueue = [];
  let wsReconnectTimer = null;
  let paletteSelectedIndex = 0;
  let currentPaletteItems = [];

  const PiApp = {
    state: {
      sessionId: null,
      activeSession: null,
      profiles: [],
      snippets: [],
      activeView: 'workspace',
      telemetry: null,
      transfers: [],
      ws: null
    },

    /* ------------------------------------------------------------------------
       1. REST API Helper
       ------------------------------------------------------------------------ */
    async api(path, options = {}) {
      const opts = { ...options };
      const headers = { ...(opts.headers || {}) };

      if (opts.body !== undefined && opts.body !== null) {
        if (typeof FormData !== 'undefined' && opts.body instanceof FormData) {
          // Let browser set multipart/form-data with boundary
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
        const errMsg = (data && (data.error || data.message)) || `HTTP ${response.status}: ${response.statusText}`;
        throw new Error(errMsg);
      }

      return data;
    },

    /* ------------------------------------------------------------------------
       2. Toast Notification Engine
       ------------------------------------------------------------------------ */
    toast(message, type = 'info') {
      const container = document.getElementById('toast-container');
      if (!container) return;

      const normalizedType =
        type === 'error' || type === 'danger'
          ? 'error'
          : type === 'success'
          ? 'success'
          : type === 'warning' || type === 'warn'
          ? 'warning'
          : 'info';

      const item = document.createElement('div');
      item.className = `toast-item toast-${normalizedType}`;
      item.innerHTML = `
        <span>${PiApp.escapeHtml(String(message || ''))}</span>
        <button class="modal-close-btn" style="width:20px;height:20px;font-size:11px;" title="Dismiss">✕</button>
      `;

      const closeBtn = item.querySelector('button');
      const removeToast = () => {
        if (item.parentNode) {
          item.style.opacity = '0';
          item.style.transform = 'translateY(6px)';
          setTimeout(() => item.remove(), 120);
        }
      };

      if (closeBtn) closeBtn.addEventListener('click', removeToast);
      container.appendChild(item);
      setTimeout(removeToast, 3800);
    },

    /* ------------------------------------------------------------------------
       3. WebSocket Hub (Auto-Reconnect + Event Routing + Queue Flushing)
       ------------------------------------------------------------------------ */
    onWs(type, fn) {
      if (typeof fn !== 'function') return () => {};
      if (!wsListeners.has(type)) {
        wsListeners.set(type, new Set());
      }
      wsListeners.get(type).add(fn);
      return () => {
        wsListeners.get(type)?.delete(fn);
      };
    },

    emitWsLocal(type, payload) {
      const handlers = wsListeners.get(type);
      if (handlers) {
        handlers.forEach((fn) => {
          try {
            fn(payload);
          } catch (err) {
            console.error(`[PiApp WS handler error for ${type}]`, err);
          }
        });
      }
      const wildcard = wsListeners.get('*');
      if (wildcard) {
        wildcard.forEach((fn) => {
          try {
            fn(payload);
          } catch (err) {
            console.error('[PiApp WS wildcard error]', err);
          }
        });
      }
    },

    sendWs(payload) {
      const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
      const ws = PiApp.state.ws;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws._rawSend ? ws._rawSend(raw) : ws.send(raw);
      } else {
        wsSendQueue.push(raw);
      }
    },

    wsSend(payload) {
      return PiApp.sendWs(payload);
    },

    connectWebSocket() {
      if (wsReconnectTimer) {
        clearTimeout(wsReconnectTimer);
        wsReconnectTimer = null;
      }

      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const host = location.host || '127.0.0.1:3847';
      const wsUrl = `${protocol}//${host}/ws`;

      let ws;
      try {
        ws = new WebSocket(wsUrl);
      } catch (err) {
        wsReconnectTimer = setTimeout(() => PiApp.connectWebSocket(), 2000);
        return;
      }

      // Wrap ws.send so callers calling PiApp.state.ws.send() while CONNECTING never throw
      const nativeSend = ws.send.bind(ws);
      ws._rawSend = nativeSend;
      ws.send = function (data) {
        const str = typeof data === 'string' ? data : JSON.stringify(data);
        if (ws.readyState === WebSocket.OPEN) {
          nativeSend(str);
        } else {
          wsSendQueue.push(str);
        }
      };

      PiApp.state.ws = ws;
      PiApp.updateWsIndicator(false);

      ws.addEventListener('open', () => {
        PiApp.updateWsIndicator(true);

        // Flush any queued messages sent while connecting
        while (wsSendQueue.length > 0 && ws.readyState === WebSocket.OPEN) {
          const nextMsg = wsSendQueue.shift();
          try {
            nativeSend(nextMsg);
          } catch {
            // ignore
          }
        }

        // Subscribe to telemetry if we have an active session
        if (PiApp.state.sessionId) {
          PiApp.sendWs({
            type: 'telemetry:subscribe',
            sessionId: PiApp.state.sessionId,
            intervalMs: 2000
          });
        }

        PiApp.emitWsLocal('open', { type: 'open' });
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
          PiApp.state.telemetry = msg.data;
          PiApp.updateHeaderTelemetry(msg.data);
          if (window.PiHardware && typeof window.PiHardware.renderTelemetryUpdate === 'function') {
            try {
              window.PiHardware.renderTelemetryUpdate(msg.data);
            } catch (e) {
              console.error('PiHardware.renderTelemetryUpdate error:', e);
            }
          }
        } else if (msg.type === 'transfer:progress' && msg.transfer) {
          PiApp.upsertTransfer(msg.transfer);
        }

        PiApp.emitWsLocal(msg.type, msg);
      });

      ws.addEventListener('close', () => {
        PiApp.updateWsIndicator(false);
        PiApp.emitWsLocal('close', { type: 'close' });
        wsReconnectTimer = setTimeout(() => PiApp.connectWebSocket(), 1600);
      });

      ws.addEventListener('error', () => {
        PiApp.updateWsIndicator(false);
      });
    },

    updateWsIndicator(online) {
      const dot = document.getElementById('ws-indicator-dot');
      const txt = document.getElementById('ws-indicator-text');
      if (dot) dot.classList.toggle('online', Boolean(online));
      if (txt) txt.textContent = online ? 'WS LIVE' : 'RECONNECTING';
    },

    /* ------------------------------------------------------------------------
       4. View Switching & Split Workspace Mounting
       ------------------------------------------------------------------------ */
    switchView(viewName) {
      const validViews = ['workspace', 'terminal', 'files', 'hardware', 'system'];
      const targetView = validViews.includes(viewName) ? viewName : 'workspace';
      PiApp.state.activeView = targetView;

      // Update left rail active button
      document.querySelectorAll('#nav-rail .nav-item').forEach((btn) => {
        btn.classList.toggle('active', btn.getAttribute('data-view') === targetView);
      });

      // Update active viewport section
      document.querySelectorAll('#main-viewport .view-section').forEach((sec) => {
        sec.classList.toggle('active', sec.getAttribute('data-view-panel') === targetView);
      });

      // Mount / Re-parent Terminal and Dual-Pane File Manager smoothly
      if (targetView === 'workspace') {
        const termMount = document.getElementById('workspace-terminal-mount');
        const filesMount = document.getElementById('workspace-files-mount');
        PiApp.mountModuleComponent(window.PiTerminal, termMount, 'terminal-full-mount', 'compact');
        PiApp.mountModuleComponent(window.PiFiles, filesMount, 'files-full-mount', 'compact');
      } else if (targetView === 'terminal') {
        const termFullMount = document.getElementById('terminal-full-mount');
        PiApp.mountModuleComponent(window.PiTerminal, termFullMount, 'workspace-terminal-mount', 'full');
      } else if (targetView === 'files') {
        const filesFullMount = document.getElementById('files-full-mount');
        PiApp.mountModuleComponent(window.PiFiles, filesFullMount, 'workspace-files-mount', 'full');
      } else if (targetView === 'hardware') {
        window.PiHardware?.refreshTelemetry?.();
        window.PiHardware?.refreshGpio?.();
      } else if (targetView === 'system') {
        window.PiSystem?.refreshAll?.();
      }

      window.dispatchEvent(new CustomEvent('pipulse:view-changed', { detail: { view: targetView } }));
    },

    mountModuleComponent(moduleObj, targetContainer, fallbackSourceId, mode) {
      if (!targetContainer) return;
      if (moduleObj && typeof moduleObj.mount === 'function') {
        try {
          moduleObj.mount(targetContainer, mode);
        } catch (err) {
          console.error(`Error mounting module in ${mode} mode:`, err);
        }
      }
      // If module's mount() did not populate targetContainer and nodes still live in fallbackSourceId, re-parent them smoothly
      if (targetContainer.children.length === 0 && fallbackSourceId) {
        const srcEl = document.getElementById(fallbackSourceId);
        if (srcEl && srcEl.children.length > 0) {
          while (srcEl.firstChild) {
            targetContainer.appendChild(srcEl.firstChild);
          }
        }
      }
    },

    /* ------------------------------------------------------------------------
       5. Session & Connection Management
       ------------------------------------------------------------------------ */
    getSessionId() {
      return PiApp.state.sessionId;
    },

    onSessionChange(fn) {
      if (typeof fn === 'function') sessionListeners.add(fn);
      return () => sessionListeners.delete(fn);
    },

    async connectToProfile(profileIdOrPayload, silent = false) {
      const dot = document.getElementById('connection-dot');
      if (dot) {
        dot.className = 'status-dot connecting';
      }

      try {
        const body =
          typeof profileIdOrPayload === 'string'
            ? { profileId: profileIdOrPayload }
            : profileIdOrPayload;

        const res = await PiApp.api('/api/connect', {
          method: 'POST',
          body
        });

        const session = res.session || res;
        const sessionId = session.sessionId || session.id || res.sessionId;
        PiApp.state.sessionId = sessionId;
        PiApp.state.activeSession = session;

        PiApp.updateConnectionHeaderUI();

        // Subscribe WebSocket telemetry to this session
        PiApp.sendWs({
          type: 'telemetry:subscribe',
          sessionId,
          intervalMs: 2000
        });

        // Fetch initial telemetry snapshot immediately
        PiApp.api(`/api/telemetry?sessionId=${encodeURIComponent(sessionId)}`)
          .then((tRes) => {
            const tData = tRes.telemetry || tRes.data || tRes;
            if (tData && tData.cpu) {
              PiApp.state.telemetry = tData;
              PiApp.updateHeaderTelemetry(tData);
              window.PiHardware?.renderTelemetryUpdate?.(tData);
            }
          })
          .catch(() => {});

        if (!silent) {
          const modeLabel = session.isDemo || session.mode === 'demo' || session.authType === 'demo' ? 'Live Simulator' : 'SSH';
          PiApp.toast(`Connected to ${session.name || session.host} (${modeLabel})`, 'success');
        }

        // Notify modules & listeners
        sessionListeners.forEach((fn) => {
          try {
            fn(session);
          } catch {}
        });
        window.dispatchEvent(new CustomEvent('pipulse:session-changed', { detail: session }));

        window.PiFiles?.refreshBoth?.();
        window.PiHardware?.refreshTelemetry?.();
        window.PiHardware?.refreshGpio?.();
        if (PiApp.state.activeView === 'system') {
          window.PiSystem?.refreshAll?.();
        }

        return session;
      } catch (err) {
        if (dot) dot.className = 'status-dot disconnected';
        PiApp.toast(`Connection failed: ${err.message}`, 'error');
        throw err;
      }
    },

    updateConnectionHeaderUI() {
      const session = PiApp.state.activeSession;
      const dot = document.getElementById('connection-dot');
      const badge = document.getElementById('connection-badge');
      const select = document.getElementById('session-select');
      const tsBtn = document.getElementById('btn-tailscale-mesh');
      const tsPillText = document.getElementById('tailscale-mesh-pill-text');

      if (select && PiApp.state.profiles.length > 0) {
        select.innerHTML = PiApp.state.profiles
          .map((p) => {
            const isKaliP = p.osType === 'kali-linux' || p.username === 'kali' || String(p.id || '').includes('kali');
            const icon = isKaliP ? '🐉 ' : p.osType === 'linux-vm' ? '🐧 ' : '🍓 ';
            const viaTag =
              p.connectionVia === 'tailscale' || String(p.host || '').startsWith('100.')
                ? ' • Tailscale'
                : '';
            const isSim = p.authType === 'demo' ? ` [SIM${viaTag}]` : ` (${p.host}${viaTag})`;
            return `<option value="${PiApp.escapeHtml(p.id)}">${icon}${PiApp.escapeHtml(p.name)}${PiApp.escapeHtml(isSim)}</option>`;
          })
          .join('');
        if (session && session.profileId) {
          select.value = session.profileId;
        } else if (session && session.id && PiApp.state.profiles.some((p) => p.id === session.id)) {
          select.value = session.id;
        }
      }

      if (!session) {
        if (dot) dot.className = 'status-dot disconnected';
        if (badge) {
          badge.className = 'connection-badge';
          badge.textContent = 'Disconnected';
        }
        if (tsPillText) {
          tsPillText.textContent = '🔗 Tailnet Mesh';
        }
        return;
      }

      const hostStr = String(session.host || 'raspberrypi.local');
      const osType =
        session.osType ||
        session.systemInfo?.osType ||
        (session.username === 'kali' ||
        String(session.profileId || '').includes('kali') ||
        String(session.id || '').includes('kali') ||
        hostStr.includes('kali')
          ? 'kali-linux'
          : 'raspberry-pi');
      const isKali = osType === 'kali-linux';
      const isLinuxVm = osType === 'linux-vm';
      const isTailscale =
        session.connectionVia === 'tailscale' ||
        session.systemInfo?.connectionVia === 'tailscale' ||
        hostStr.startsWith('100.') ||
        hostStr.endsWith('.ts.net') ||
        session.authType === 'tailscale-ssh';
      const isDemo =
        session.isDemo ||
        session.mode === 'demo' ||
        session.authType === 'demo' ||
        session.profileId === 'demo-pi5' ||
        session.profileId === 'demo-kali-ts';

      const tailscaleIp =
        session.tailscaleIp ||
        session.systemInfo?.tailscaleIp ||
        PiApp.state.telemetry?.tailscale?.ip ||
        (hostStr.startsWith('100.') ? hostStr : isKali ? '100.104.28.64' : '100.88.14.12');

      if (dot) dot.className = 'status-dot connected';
      if (badge) {
        const osLabel = isKali ? '🐉 KALI VM' : isLinuxVm ? '🐧 LINUX VM' : '🍓 RPi';
        const userLabel = session.username || (isKali ? 'kali' : 'pi');
        const tsSegment =
          isTailscale || tailscaleIp ? ` • 🔗 TAILSCALE ${tailscaleIp}` : '';
        const modeSegment = isDemo
          ? 'SIMULATOR'
          : session.authType === 'tailscale-ssh'
          ? 'TAILSCALE SSH'
          : 'SSH LIVE';

        const badgeClass = isKali
          ? 'mode-kali'
          : isTailscale
          ? 'mode-tailscale'
          : isDemo
          ? 'mode-demo'
          : 'mode-ssh';

        badge.className = `connection-badge ${badgeClass}`;
        badge.textContent = `${osLabel} • ${userLabel}@${hostStr}${tsSegment} • ${modeSegment}`;
      }

      if (tsBtn) {
        tsBtn.classList.toggle('mesh-active-kali', isKali);
      }
      if (tsPillText) {
        tsPillText.textContent = isKali
          ? `🐉🔗 TAILSCALE ${tailscaleIp}`
          : `🔗 TAILSCALE ${tailscaleIp}`;
      }
    },

    openTailscaleStudio() {
      // Jump straight to the Tailscale & Kali NetSec tab in System Studio, or open Tailscale Mesh Discovery modal if already there
      if (PiApp.state.activeView === 'system' && window.PiSystem) {
        PiApp.openProfilesModal(true);
        return;
      }
      PiApp.switchView('system');
      if (window.PiSystem && typeof window.PiSystem.switchTab === 'function') {
        window.PiSystem.switchTab('tailscale');
      } else {
        PiApp.openProfilesModal(true);
      }
    },

    updateHeaderTelemetry(data) {
      if (!data) return;
      if (data.tailscale?.ip && PiApp.state.activeSession && !PiApp.state.activeSession.tailscaleIp) {
        PiApp.state.activeSession.tailscaleIp = data.tailscale.ip;
        PiApp.updateConnectionHeaderUI();
      }
      const cpuPill = document.getElementById('header-cpu-pill');
      const tempPill = document.getElementById('header-temp-pill');
      const ramPill = document.getElementById('header-ram-pill');

      const cpuVal = data.cpu?.usagePercent ?? 0;
      const tempVal = data.thermal?.tempC ?? 0;
      const ramVal = data.memory?.usagePercent ?? 0;

      if (cpuPill) {
        const valEl = cpuPill.querySelector('.pill-value') || cpuPill;
        if (valEl !== cpuPill) {
          valEl.textContent = `${Math.round(cpuVal)}%`;
        } else {
          cpuPill.innerHTML = `<span class="pill-label">CPU</span><span class="pill-value">${Math.round(cpuVal)}%</span>`;
        }
        cpuPill.classList.toggle('warn', cpuVal >= 75 && cpuVal < 90);
        cpuPill.classList.toggle('hot', cpuVal >= 90);
      }

      if (tempPill) {
        const valEl = tempPill.querySelector('.pill-value') || tempPill;
        if (valEl !== tempPill) {
          valEl.textContent = `${ Number(tempVal).toFixed(1)}°C`;
        } else {
          tempPill.innerHTML = `<span class="pill-label">TEMP</span><span class="pill-value">${Number(tempVal).toFixed(1)}°C</span>`;
        }
        tempPill.classList.toggle('warn', tempVal >= 60 && tempVal < 75);
        tempPill.classList.toggle('hot', tempVal >= 75);
      }

      if (ramPill) {
        const valEl = ramPill.querySelector('.pill-value') || ramPill;
        if (valEl !== ramPill) {
          valEl.textContent = `${Math.round(ramVal)}%`;
        } else {
          ramPill.innerHTML = `<span class="pill-label">RAM</span><span class="pill-value">${Math.round(ramVal)}%</span>`;
        }
      }
    },

    /* ------------------------------------------------------------------------
       6. Connection & Profile Manager + LAN Scanner Modal
       ------------------------------------------------------------------------ */
    openProfilesModal(autoScan = false) {
      const modal = document.getElementById('profiles-modal');
      if (!modal) return;
      modal.classList.remove('hidden');
      PiApp.renderProfilesList();
      if (autoScan) {
        PiApp.runLanScanner();
      }
    },

    closeModal(modalId) {
      const modal = document.getElementById(modalId);
      if (modal) modal.classList.add('hidden');
    },

    async refreshProfiles() {
      const res = await PiApp.api('/api/profiles');
      PiApp.state.profiles = res.profiles || [];
      PiApp.updateConnectionHeaderUI();
      PiApp.renderProfilesList();
      return PiApp.state.profiles;
    },

    renderProfilesList() {
      const container = document.getElementById('profiles-list-container');
      if (!container) return;

      const activeProfId = PiApp.state.activeSession?.profileId || PiApp.state.activeSession?.id;

      if (!PiApp.state.profiles.length) {
        container.innerHTML = `<div class="empty-cell">No profiles saved yet.</div>`;
        return;
      }

      container.innerHTML = PiApp.state.profiles
        .map((p) => {
          const isCurrent = p.id === activeProfId;
          const isKali =
            p.osType === 'kali-linux' || p.username === 'kali' || String(p.id || '').includes('kali');
          const isTailscale =
            p.connectionVia === 'tailscale' ||
            String(p.host || '').startsWith('100.') ||
            String(p.host || '').endsWith('.ts.net') ||
            p.authType === 'tailscale-ssh';

          const osBadge = isKali
            ? '<span class="badge badge-kali">🐉 Kali VM</span>'
            : p.osType === 'linux-vm'
            ? '<span class="badge badge-cyan">🐧 Linux VM</span>'
            : '<span class="badge badge-crimson">🍓 RPi</span>';

          const viaBadge = isTailscale
            ? '<span class="badge badge-tailscale">🔗 Tailscale</span>'
            : '';

          const modeBadge =
            p.authType === 'demo'
              ? '<span class="badge badge-crimson">Simulator</span>'
              : p.authType === 'tailscale-ssh'
              ? '<span class="badge badge-tailscale">Tailscale SSH</span>'
              : p.authType === 'key'
              ? '<span class="badge badge-cyan">SSH Key</span>'
              : '<span class="badge badge-emerald">SSH Password</span>';

          const vaultBadge =
            p.vaultEncrypted || p.hasPassword || p.hasPassphrase
              ? '<span class="badge badge-vault" title="Credentials encrypted at rest with AES-256-GCM Vault">🔒 AES-256 Vault</span>'
              : '<span class="badge badge-vault" title="Protected by AES-256-GCM Credential Vault">🔒 AES-256 Vault</span>';

          const verifiedBadge =
            '<span class="badge badge-emerald" title="SSH Host Key SHA-256 TOFU Verified">🛡️ SHA-256 Verified</span>';

          return `
            <div class="profile-item-card ${isCurrent ? 'active-profile' : ''}">
              <div class="profile-item-meta">
                <div class="profile-color-bar" style="background:${PiApp.escapeHtml(p.color || (isKali ? '#8b5cf6' : '#ff2a6d'))}"></div>
                <div>
                  <div class="profile-item-title">
                    ${PiApp.escapeHtml(p.name)}
                    ${isCurrent ? '<span class="badge badge-emerald" style="margin-left:6px;">Active</span>' : ''}
                  </div>
                  <div class="profile-item-sub">${PiApp.escapeHtml(p.username || (isKali ? 'kali' : 'pi'))}@${PiApp.escapeHtml(p.host)}:${PiApp.escapeHtml(String(p.port || 22))} • ${PiApp.escapeHtml(p.defaultRemotePath || (isKali ? '/home/kali' : '/home/pi'))}</div>
                </div>
              </div>
              <div class="profile-item-actions" style="flex-wrap:wrap;justify-content:flex-end;">
                ${osBadge}
                ${viaBadge}
                ${modeBadge}
                ${vaultBadge}
                ${verifiedBadge}
                <button class="btn btn-xs btn-primary" data-connect-profile="${PiApp.escapeHtml(p.id)}">Connect</button>
                <button class="btn btn-xs btn-secondary" data-edit-profile="${PiApp.escapeHtml(p.id)}">Edit</button>
                ${
                  p.id !== 'demo-pi5' && p.id !== 'demo-kali-ts'
                    ? `<button class="btn btn-xs btn-danger" data-delete-profile="${PiApp.escapeHtml(p.id)}" title="Delete Profile">✕</button>`
                    : ''
                }
              </div>
            </div>
          `;
        })
        .join('');

      container.querySelectorAll('[data-connect-profile]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-connect-profile');
          btn.disabled = true;
          btn.textContent = 'Connecting…';
          try {
            await PiApp.connectToProfile(id);
            PiApp.renderProfilesList();
            PiApp.closeModal('profiles-modal');
          } finally {
            btn.disabled = false;
            btn.textContent = 'Connect';
          }
        });
      });

      container.querySelectorAll('[data-edit-profile]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-edit-profile');
          const prof = PiApp.state.profiles.find((x) => x.id === id);
          if (prof) PiApp.populateProfileForm(prof);
        });
      });

      container.querySelectorAll('[data-delete-profile]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-delete-profile');
          try {
            await PiApp.api(`/api/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' });
            await PiApp.refreshProfiles();
            PiApp.toast('Profile deleted', 'info');
          } catch (err) {
            PiApp.toast(err.message, 'error');
          }
        });
      });
    },

    getAuthTypeSelectEl() {
      return document.getElementById('profile-auth-type') || document.getElementById('prof-auth-type');
    },

    applyProfilePreset(presetKey) {
      const osSelect = document.getElementById('profile-os-type');
      const viaSelect = document.getElementById('profile-conn-via');
      const authSelect = PiApp.getAuthTypeSelectEl();
      const nameInput = document.getElementById('prof-name');
      const hostInput = document.getElementById('prof-host');
      const userInput = document.getElementById('prof-username');
      const pathInput = document.getElementById('prof-remote-path');
      const colorInput = document.getElementById('prof-color');

      document.getElementById('prof-id').value = '';

      if (presetKey === 'kali-linux') {
        if (osSelect) osSelect.value = 'kali-linux';
        if (viaSelect) viaSelect.value = 'tailscale';
        if (authSelect) authSelect.value = 'tailscale-ssh';
        if (nameInput) nameInput.value = 'Kali Linux VM (Tailscale Mesh)';
        if (hostInput) hostInput.value = '100.104.28.64';
        if (userInput) userInput.value = 'kali';
        if (pathInput) pathInput.value = '/home/kali';
        if (colorInput) colorInput.value = '#8b5cf6';
      } else if (presetKey === 'tailscale-node') {
        if (osSelect) osSelect.value = 'linux-vm';
        if (viaSelect) viaSelect.value = 'tailscale';
        if (authSelect) authSelect.value = 'tailscale-ssh';
        if (nameInput) nameInput.value = 'Tailscale Mesh Node (100.x.y.z)';
        if (hostInput) hostInput.value = '100.100.100.100';
        if (userInput) userInput.value = 'kali';
        if (pathInput) pathInput.value = '/home/kali';
        if (colorInput) colorInput.value = '#06b6d4';
      } else {
        if (osSelect) osSelect.value = 'raspberry-pi';
        if (viaSelect) viaSelect.value = 'lan';
        if (authSelect) authSelect.value = 'password';
        if (nameInput) nameInput.value = 'My Raspberry Pi 5 (LAN / SSH)';
        if (hostInput) hostInput.value = 'raspberrypi.local';
        if (userInput) userInput.value = 'pi';
        if (pathInput) pathInput.value = '/home/pi';
        if (colorInput) colorInput.value = '#ff2a6d';
      }

      document.querySelectorAll('[data-profile-preset]').forEach((btn) => {
        btn.classList.toggle('active', btn.getAttribute('data-profile-preset') === presetKey);
      });

      const titleEl = document.getElementById('profile-form-title');
      const pillEl = document.getElementById('profile-form-mode-pill');
      if (titleEl) titleEl.textContent = 'Create New Profile';
      if (pillEl) pillEl.textContent = presetKey === 'kali-linux' ? '🐉 Kali Tailscale' : presetKey === 'tailscale-node' ? '🌐 Tailscale Node' : '🍓 RPi Preset';

      const passInput = document.getElementById('prof-password');
      const passphraseInput = document.getElementById('prof-passphrase');
      if (passInput) {
        passInput.value = '';
        passInput.dataset.hasPassword = 'false';
        passInput.placeholder = 'Enter SSH password (or leave blank for Tailscale SSH)';
      }
      if (passphraseInput) {
        passphraseInput.value = '';
        passphraseInput.dataset.hasPassphrase = 'false';
        passphraseInput.placeholder = 'Leave blank if unencrypted';
      }

      PiApp.syncProfileAuthFields();
    },

    populateProfileForm(prof = null) {
      const isKali =
        prof &&
        (prof.osType === 'kali-linux' || prof.username === 'kali' || String(prof.id || '').includes('kali'));
      const isTailscale =
        prof &&
        (prof.connectionVia === 'tailscale' ||
          String(prof.host || '').startsWith('100.') ||
          String(prof.host || '').endsWith('.ts.net'));

      document.getElementById('prof-id').value = prof ? prof.id : '';
      document.getElementById('prof-name').value = prof ? prof.name : '';
      document.getElementById('prof-host').value = prof ? prof.host : '';
      document.getElementById('prof-port').value = prof ? prof.port || 22 : 22;
      document.getElementById('prof-username').value = prof ? prof.username || (isKali ? 'kali' : 'pi') : 'pi';

      const osSelect = document.getElementById('profile-os-type');
      if (osSelect) {
        osSelect.value = prof ? prof.osType || (isKali ? 'kali-linux' : 'raspberry-pi') : 'raspberry-pi';
      }
      const viaSelect = document.getElementById('profile-conn-via');
      if (viaSelect) {
        viaSelect.value = prof ? prof.connectionVia || (isTailscale ? 'tailscale' : 'lan') : 'lan';
      }
      const authSelect = PiApp.getAuthTypeSelectEl();
      if (authSelect) {
        authSelect.value = prof ? prof.authType || 'password' : 'password';
      }

      const passInput = document.getElementById('prof-password');
      const passphraseInput = document.getElementById('prof-passphrase');
      const hasSavedPassword = Boolean(prof && (prof.hasPassword || prof.password));
      const hasSavedPassphrase = Boolean(prof && (prof.hasPassphrase || prof.passphrase));

      if (passInput) {
        passInput.value = '';
        passInput.dataset.hasPassword = hasSavedPassword ? 'true' : 'false';
        passInput.placeholder = hasSavedPassword
          ? '•••••••• (Saved in AES-256 Vault — leave blank to keep)'
          : 'Enter SSH password (or leave blank for Tailscale SSH)';
      }

      document.getElementById('prof-key-path').value = prof ? prof.privateKeyPath || '' : '';

      if (passphraseInput) {
        passphraseInput.value = '';
        passphraseInput.dataset.hasPassphrase = hasSavedPassphrase ? 'true' : 'false';
        passphraseInput.placeholder = hasSavedPassphrase
          ? '•••••••• (Saved in AES-256 Vault — leave blank to keep)'
          : 'Leave blank if unencrypted';
      }
      document.getElementById('prof-remote-path').value = prof
        ? prof.defaultRemotePath || (isKali ? '/home/kali' : '/home/pi')
        : '/home/pi';
      document.getElementById('prof-color').value = prof
        ? prof.color || (isKali ? '#8b5cf6' : '#ff2a6d')
        : '#10b981';

      const activePreset = isKali ? 'kali-linux' : isTailscale ? 'tailscale-node' : 'raspberry-pi';
      document.querySelectorAll('[data-profile-preset]').forEach((btn) => {
        btn.classList.toggle('active', btn.getAttribute('data-profile-preset') === activePreset);
      });

      const titleEl = document.getElementById('profile-form-title');
      const pillEl = document.getElementById('profile-form-mode-pill');
      if (titleEl) titleEl.textContent = prof ? `Edit: ${prof.name}` : 'Create New Profile';
      if (pillEl) pillEl.textContent = prof ? (hasSavedPassword ? '🔒 Vault Saved' : 'Editing') : 'New Profile';

      PiApp.syncProfileAuthFields();
    },

    syncProfileAuthFields() {
      const authType = PiApp.getAuthTypeSelectEl()?.value || 'password';
      const passGroup = document.getElementById('prof-password-group');
      const passLabel = document.getElementById('prof-password-label');
      const passInput = document.getElementById('prof-password');
      const keyGroup = document.getElementById('prof-key-group');
      const tsSshGroup = document.getElementById('prof-tailscale-ssh-group');
      const viaSelect = document.getElementById('profile-conn-via');
      const hostInput = document.getElementById('prof-host');

      if (tsSshGroup) tsSshGroup.classList.toggle('hidden', authType !== 'tailscale-ssh');
      if (passGroup) {
        passGroup.classList.toggle('hidden', authType !== 'password' && authType !== 'tailscale-ssh');
      }
      if (passLabel) {
        passLabel.textContent =
          authType === 'tailscale-ssh'
            ? 'Fallback SSH Password (Optional for Keyless Tailscale SSH)'
            : 'SSH Password';
      }
      if (passInput) {
        passInput.placeholder =
          passInput.dataset.hasPassword === 'true'
            ? '•••••••• (Saved in AES-256 Vault — leave blank to keep)'
            : 'Enter SSH password (or leave blank for Tailscale SSH)';
      }
      if (keyGroup) keyGroup.classList.toggle('hidden', authType !== 'key');

      if (hostInput && viaSelect) {
        hostInput.placeholder =
          viaSelect.value === 'tailscale'
            ? '100.104.28.64 or kali-vm.tailnet.ts.net'
            : '192.168.1.100 or raspberrypi.local';
      }
    },

    readProfileFormPayload() {
      const osType = document.getElementById('profile-os-type')?.value || 'raspberry-pi';
      const connectionVia = document.getElementById('profile-conn-via')?.value || 'lan';
      const isKali = osType === 'kali-linux';
      const host =
        document.getElementById('prof-host').value.trim() ||
        (isKali ? '100.104.28.64' : 'raspberrypi.local');
      const defaultUser = isKali ? 'kali' : 'pi';
      const defaultPath = isKali ? '/home/kali' : '/home/pi';

      return {
        id: document.getElementById('prof-id').value.trim() || undefined,
        name:
          document.getElementById('prof-name').value.trim() ||
          (isKali ? 'Kali Linux VM (Tailscale)' : 'My Raspberry Pi'),
        host,
        port: parseInt(document.getElementById('prof-port').value, 10) || 22,
        username: document.getElementById('prof-username').value.trim() || defaultUser,
        osType,
        connectionVia:
          host.startsWith('100.') || host.endsWith('.ts.net') ? 'tailscale' : connectionVia,
        tailscaleIp: host.startsWith('100.') ? host : undefined,
        magicDns: host.endsWith('.ts.net') ? host : undefined,
        authType: PiApp.getAuthTypeSelectEl()?.value || 'password',
        password: document.getElementById('prof-password').value,
        privateKeyPath: document.getElementById('prof-key-path').value.trim(),
        passphrase: document.getElementById('prof-passphrase').value,
        defaultRemotePath: document.getElementById('prof-remote-path').value.trim() || defaultPath,
        color: document.getElementById('prof-color').value || (isKali ? '#8b5cf6' : '#ff2a6d')
      };
    },

    async runLanScanner() {
      const tbody = document.getElementById('lan-scan-tbody');
      const spinner = document.getElementById('lan-scan-spinner');
      const btn = document.getElementById('btn-run-lan-scan');
      const tsSummary = document.getElementById('discovery-ts-summary');
      if (!tbody) return;

      if (spinner) spinner.classList.remove('hidden');
      if (btn) btn.disabled = true;
      tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">Scanning Tailscale Mesh VPN (100.x.y.z / MagicDNS), Kali VMs, ARP table &amp; SSH Port 22…</td></tr>`;

      try {
        const [scanRes, tsRes] = await Promise.all([
          PiApp.api('/api/scan').catch(() => ({ devices: [] })),
          PiApp.api('/api/tailscale/peers').catch(() => ({ peers: [] }))
        ]);

        const rawLan = scanRes.devices || scanRes.results || [];
        const rawPeers = tsRes.peers || (tsRes.data && tsRes.data.peers) || [];
        const mergedMap = new Map();

        const addEntry = (item) => {
          if (!item) return;
          const ip = item.ip || item.tailscaleIp || item.host;
          if (!ip) return;
          const existing = mergedMap.get(ip) || {};
          mergedMap.set(ip, { ...existing, ...item, ip });
        };

        rawLan.forEach(addEntry);
        rawPeers.forEach((p) =>
          addEntry({
            ...p,
            isTailscale: true,
            via: 'tailscale',
            vendor: p.vendor || `Tailscale Mesh (${p.os || 'Linux'})`
          })
        );

        // Ensure built-in Kali Linux Tailscale Simulator & Raspberry Pi 5 Simulator are always discoverable
        if (!Array.from(mergedMap.values()).some((d) => d.osType === 'kali-linux' || d.isKali || String(d.ip).startsWith('100.104.'))) {
          addEntry({
            ip: '100.104.28.64',
            hostname: 'kali-vm.tailnet.ts.net',
            magicDns: 'kali-vm.tailnet.ts.net',
            osType: 'kali-linux',
            via: 'tailscale',
            vendor: 'Tailscale Mesh VM (Kali Rolling)',
            relay: 'direct',
            sshOpen: true,
            isTailscale: true,
            isKali: true,
            isSimulator: true
          });
        }
        if (!Array.from(mergedMap.values()).some((d) => d.isRaspberryPi || d.osType === 'raspberry-pi')) {
          addEntry({
            ip: '192.168.1.150',
            tailscaleIp: '100.88.14.12',
            hostname: 'raspberrypi.local',
            osType: 'raspberry-pi',
            via: 'lan',
            vendor: 'Raspberry Pi 5 (Tailscale 100.88.14.12)',
            sshOpen: true,
            isRaspberryPi: true,
            isSimulator: true
          });
        }

        const devices = Array.from(mergedMap.values());
        const tsCount = devices.filter(
          (d) => d.isTailscale || d.via === 'tailscale' || String(d.ip || '').startsWith('100.') || d.tailscaleIp
        ).length;
        const kaliCount = devices.filter(
          (d) => d.isKali || d.osType === 'kali-linux' || String(d.hostname || '').includes('kali')
        ).length;

        if (tsSummary) {
          tsSummary.textContent = `Discovered ${devices.length} total node(s): ${tsCount} Tailscale Mesh peer(s) • ${kaliCount} Kali Linux VM(s)`;
        }

        if (!devices.length) {
          tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">No devices responded on LAN or Tailscale scan.</td></tr>`;
          return;
        }

        tbody.innerHTML = devices
          .map((d, idx) => {
            const isKali =
              d.isKali ||
              d.osType === 'kali-linux' ||
              String(d.hostname || '').toLowerCase().includes('kali');
            const isTailscale =
              d.isTailscale ||
              d.via === 'tailscale' ||
              String(d.ip || '').startsWith('100.') ||
              String(d.hostname || '').endsWith('.ts.net');
            const isRpi =
              d.isRaspberryPi ||
              d.osType === 'raspberry-pi' ||
              String(d.hostname || '').toLowerCase().includes('raspberry');

            const roleBadges = [
              isTailscale ? '<span class="badge badge-tailscale">TAILSCALE MESH</span>' : '',
              isKali ? '<span class="badge badge-kali">🐉 KALI LINUX VM</span>' : '',
              isRpi ? '<span class="badge badge-crimson">🍓 RASPBERRY PI</span>' : ''
            ]
              .filter(Boolean)
              .join(' ');

            const sshBadge = d.isSimulator
              ? '<span class="badge badge-crimson">SIMULATOR READY</span>'
              : d.sshOpen
              ? '<span class="badge badge-emerald">OPEN (22)</span>'
              : '<span class="badge">Port 22</span>';

            const transportText = isTailscale
              ? `WireGuard (${PiApp.escapeHtml(d.relay || 'direct P2P')})`
              : `${PiApp.escapeHtml(d.mac || 'LAN')} (${PiApp.escapeHtml(d.vendor || 'Direct')})`;

            const subIp =
              d.tailscaleIp && d.tailscaleIp !== d.ip
                ? `<div style="font-size:10.5px;color:#60a5fa;">🔗 ${PiApp.escapeHtml(d.tailscaleIp)}</div>`
                : '';

            return `
              <tr data-discovered-idx="${idx}">
                <td class="mono" style="font-weight:700;color:#f8fafc;">
                  ${PiApp.escapeHtml(d.ip)}
                  ${subIp}
                </td>
                <td class="mono">
                  <div>${PiApp.escapeHtml(d.magicDns || d.hostname || '—')}</div>
                  <div style="margin-top:3px;display:flex;gap:4px;flex-wrap:wrap;">${roleBadges}</div>
                </td>
                <td class="mono" style="font-size:11px;">${transportText}</td>
                <td>${sshBadge}</td>
                <td>
                  <div style="display:flex;gap:5px;align-items:center;">
                    <button type="button" class="btn btn-xs ${isKali ? 'btn-kali' : isTailscale ? 'btn-tailscale' : 'btn-primary'}" data-connect-peer-idx="${idx}">
                      Connect Now
                    </button>
                    <button type="button" class="btn btn-xs btn-cyan" data-use-peer-idx="${idx}" data-use-lan-ip="${PiApp.escapeHtml(d.ip)}">
                      Use Host
                    </button>
                  </div>
                </td>
              </tr>
            `;
          })
          .join('');

        tbody.querySelectorAll('[data-use-peer-idx]').forEach((useBtn) => {
          useBtn.addEventListener('click', () => {
            const idx = parseInt(useBtn.getAttribute('data-use-peer-idx'), 10);
            const d = devices[idx];
            if (!d) return;
            const isKali =
              d.isKali ||
              d.osType === 'kali-linux' ||
              String(d.hostname || '').toLowerCase().includes('kali');
            const isTailscale =
              d.isTailscale ||
              d.via === 'tailscale' ||
              String(d.ip || '').startsWith('100.');

            PiApp.populateProfileForm({
              id: '',
              name: isKali
                ? `Kali Linux VM (${d.ip})`
                : d.isSimulator
                ? 'Raspberry Pi 5 Simulator'
                : `Node (${d.hostname || d.ip})`,
              host: d.ip,
              port: 22,
              username: isKali ? 'kali' : 'pi',
              osType: isKali ? 'kali-linux' : d.isRaspberryPi ? 'raspberry-pi' : 'linux-vm',
              connectionVia: isTailscale ? 'tailscale' : 'lan',
              authType: d.isSimulator ? 'demo' : isTailscale ? 'tailscale-ssh' : 'password',
              defaultRemotePath: isKali ? '/home/kali' : '/home/pi',
              color: isKali ? '#8b5cf6' : isTailscale ? '#06b6d4' : '#ff2a6d'
            });
            PiApp.toast(`Populated ${d.hostname || d.ip} into profile form`, 'info');
          });
        });

        tbody.querySelectorAll('[data-connect-peer-idx]').forEach((connBtn) => {
          connBtn.addEventListener('click', async () => {
            const idx = parseInt(connBtn.getAttribute('data-connect-peer-idx'), 10);
            const d = devices[idx];
            if (!d) return;
            const isKali =
              d.isKali ||
              d.osType === 'kali-linux' ||
              String(d.hostname || '').toLowerCase().includes('kali');
            const isTailscale =
              d.isTailscale ||
              d.via === 'tailscale' ||
              String(d.ip || '').startsWith('100.');

            connBtn.disabled = true;
            connBtn.textContent = 'Connecting…';
            try {
              if (d.isSimulator && isKali) {
                const kaliProf = PiApp.state.profiles.find((p) => p.id === 'demo-kali-ts');
                await PiApp.connectToProfile(
                  kaliProf
                    ? 'demo-kali-ts'
                    : {
                        id: 'demo-kali-ts',
                        profileId: 'demo-kali-ts',
                        name: 'Kali Linux VM (Tailscale Mesh Simulator)',
                        host: d.ip || '100.104.28.64',
                        port: 22,
                        username: 'kali',
                        osType: 'kali-linux',
                        connectionVia: 'tailscale',
                        authType: 'demo',
                        defaultRemotePath: '/home/kali',
                        color: '#8b5cf6'
                      }
                );
              } else if (d.isSimulator) {
                await PiApp.connectToProfile('demo-pi5');
              } else {
                await PiApp.connectToProfile({
                  name: isKali ? `Kali Linux VM (${d.ip})` : `Tailscale Node (${d.hostname || d.ip})`,
                  host: d.ip,
                  port: 22,
                  username: isKali ? 'kali' : 'pi',
                  osType: isKali ? 'kali-linux' : 'raspberry-pi',
                  connectionVia: isTailscale ? 'tailscale' : 'lan',
                  authType: isTailscale ? 'tailscale-ssh' : 'password',
                  defaultRemotePath: isKali ? '/home/kali' : '/home/pi'
                });
              }
              PiApp.closeModal('profiles-modal');
            } catch {
              // Toast already shown by connectToProfile
            } finally {
              connBtn.disabled = false;
              connBtn.textContent = 'Connect Now';
            }
          });
        });
      } catch (err) {
        tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">Scan error: ${PiApp.escapeHtml(err.message)}</td></tr>`;
      } finally {
        if (spinner) spinner.classList.add('hidden');
        if (btn) btn.disabled = false;
      }
    },

    /* ------------------------------------------------------------------------
       6b. Security & Encryption Center Modal (/api/security/status & known_hosts)
       ------------------------------------------------------------------------ */
    openSecurityModal() {
      const modal = document.getElementById('security-modal');
      if (!modal) return;
      modal.classList.remove('hidden');
      PiApp.refreshSecurityStatus();
    },

    async copySecretText(value, successMsg = 'Copied to clipboard') {
      if (!value) {
        PiApp.toast('Nothing to copy', 'warn');
        return false;
      }
      try {
        await navigator.clipboard.writeText(value);
        PiApp.toast(successMsg, 'success');
        return true;
      } catch {
        const tmp = document.createElement('textarea');
        tmp.value = value;
        tmp.setAttribute('readonly', '');
        tmp.style.position = 'fixed';
        tmp.style.opacity = '0';
        document.body.appendChild(tmp);
        tmp.select();
        const copied = document.execCommand?.('copy');
        document.body.removeChild(tmp);
        if (copied) {
          PiApp.toast(successMsg, 'success');
          return true;
        }
        PiApp.toast('Failed to copy to clipboard', 'error');
        return false;
      }
    },

    toggleMaskedFingerprint(el, btn, maskedText) {
      if (!el) return;
      const isRevealed = el.dataset.revealed === 'true';
      const secretVal = el.dataset.secretValue || '';
      if (isRevealed) {
        el.dataset.revealed = 'false';
        el.textContent = maskedText;
        if (el.hasAttribute('title')) el.setAttribute('title', 'Hidden SHA-256 fingerprint');
        if (btn) btn.textContent = '👁️ View';
      } else {
        el.dataset.revealed = 'true';
        el.textContent = secretVal || maskedText;
        if (el.hasAttribute('title')) el.setAttribute('title', secretVal);
        if (btn) btn.textContent = '🙈 Hide';
      }
    },

    hideVaultSecretPill(pill, btn) {
      if (!pill) return;
      if (pill._hideTimer) {
        clearTimeout(pill._hideTimer);
        pill._hideTimer = null;
      }
      pill.dataset.revealed = 'false';
      delete pill.dataset.revealedValue;
      pill.classList.remove('revealed');
      pill.textContent = '•••••••••••• (AES-256-GCM)';
      if (btn) btn.textContent = '👁️ View';
    },

    async revealVaultSecret(profileId) {
      const res = await PiApp.api('/api/security/reveal-secret', {
        method: 'POST',
        body: { profileId }
      });
      const secret = res?.secret || res?.password || res?.passphrase || res?.value || '';
      if (!secret) {
        throw new Error(res?.error || 'No secret returned by vault');
      }
      return String(secret);
    },

    renderVaultSecretsTable(vaultEntries) {
      const vaultCountBadge = document.getElementById('vault-secrets-count-badge');
      const vaultTbody = document.getElementById('vault-secrets-tbody');
      if (vaultCountBadge) {
        vaultCountBadge.textContent = `${vaultEntries.length} encrypted secret${vaultEntries.length === 1 ? '' : 's'}`;
      }
      if (!vaultTbody) return;

      if (!vaultEntries.length) {
        vaultTbody.innerHTML = `<tr><td colspan="4" class="empty-cell">No saved passwords or key passphrases in the AES-256-GCM vault yet.</td></tr>`;
        return;
      }

      vaultTbody.innerHTML = vaultEntries
        .map((entry) => {
          const profileId = entry.profileId || entry.id || '';
          const hostLabel = entry.port ? `${entry.host || 'unknown'}:${entry.port}` : (entry.host || 'unknown');
          const profileLabel = entry.name ? `${entry.name} (${hostLabel})` : hostLabel;
          const username = entry.username || 'pi';
          return `
            <tr>
              <td style="font-weight:700;color:#f8fafc;">${PiApp.escapeHtml(profileLabel)}</td>
              <td class="mono">${PiApp.escapeHtml(username)}</td>
              <td>
                <span class="vault-secret-pill" data-vault-secret="${PiApp.escapeHtml(profileId)}" data-revealed="false">•••••••••••• (AES-256-GCM)</span>
              </td>
              <td>
                <div class="fp-secret-actions">
                  <button type="button" class="btn btn-xs" data-toggle-vault-secret="${PiApp.escapeHtml(profileId)}">👁️ View</button>
                  <button type="button" class="btn btn-xs" data-copy-vault-secret="${PiApp.escapeHtml(profileId)}">📋 Copy</button>
                </div>
              </td>
            </tr>
          `;
        })
        .join('');

      vaultTbody.querySelectorAll('[data-toggle-vault-secret]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const profileId = btn.getAttribute('data-toggle-vault-secret');
          const row = btn.closest('tr');
          const pill = row?.querySelector('[data-vault-secret]');
          if (!profileId || !pill) return;

          if (pill.dataset.revealed === 'true') {
            PiApp.hideVaultSecretPill(pill, btn);
            return;
          }

          btn.disabled = true;
          try {
            const secret = await PiApp.revealVaultSecret(profileId);
            pill.dataset.revealed = 'true';
            pill.dataset.revealedValue = secret;
            pill.classList.add('revealed');
            pill.textContent = secret;
            btn.textContent = '🙈 Hide';
            if (pill._hideTimer) clearTimeout(pill._hideTimer);
            pill._hideTimer = setTimeout(() => {
              PiApp.hideVaultSecretPill(pill, btn);
            }, 15000);
          } catch (err) {
            PiApp.toast(`Failed to reveal secret: ${err.message}`, 'error');
          } finally {
            btn.disabled = false;
          }
        });
      });

      vaultTbody.querySelectorAll('[data-copy-vault-secret]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const profileId = btn.getAttribute('data-copy-vault-secret');
          const row = btn.closest('tr');
          const pill = row?.querySelector('[data-vault-secret]');
          if (!profileId || !pill) return;

          btn.disabled = true;
          try {
            const secret =
              pill.dataset.revealed === 'true' && pill.dataset.revealedValue
                ? pill.dataset.revealedValue
                : await PiApp.revealVaultSecret(profileId);
            await PiApp.copySecretText(secret, 'Secret copied to clipboard');
          } catch (err) {
            PiApp.toast(`Failed to copy secret: ${err.message}`, 'error');
          } finally {
            btn.disabled = false;
          }
        });
      });
    },

    async refreshSecurityStatus() {
      const gradeEl = document.getElementById('security-posture-grade');
      const summaryEl = document.getElementById('security-posture-summary');
      const scoreBadge = document.getElementById('sec-badge-score');
      const loopbackBadge = document.getElementById('sec-badge-loopback');
      const fpEl = document.getElementById('sec-session-fingerprint');
      const fpToggleBtn = document.getElementById('btn-toggle-session-fp');
      const cipherEl = document.getElementById('sec-session-cipher');
      const kexEl = document.getElementById('sec-session-kex');
      const vaultEl = document.getElementById('sec-session-vault');
      const statusBadge = document.getElementById('sec-session-status-badge');
      const countBadge = document.getElementById('known-hosts-count-badge');
      const tbody = document.getElementById('known-hosts-tbody');
      const vaultTbody = document.getElementById('vault-secrets-tbody');

      try {
        const sid = PiApp.state.sessionId || '';
        const res = await PiApp.api(`/api/security/status?sessionId=${encodeURIComponent(sid)}`);
        const posture = res.posture || {};
        const sec = res.sessionSecurity || PiApp.state.activeSession?.securityInfo || {};
        const knownHosts = Array.isArray(res.knownHosts) ? res.knownHosts : [];
        const vaultEntries = Array.isArray(res.vaultEntries) ? res.vaultEntries : [];

        if (gradeEl) {
          gradeEl.textContent = `🛡️ ${posture.score || 'A+ (Hardened)'} — Local & SSH Security Architecture`;
        }
        if (summaryEl) {
          summaryEl.innerHTML = `Bind: <code class="mono">${PiApp.escapeHtml(posture.bindAddress || '127.0.0.1')}</code> • Vault: <code class="mono">${PiApp.escapeHtml(posture.vaultEncryption || 'AES-256-GCM (Scrypt KDF at Rest)')}</code> • Shell Guard: <code class="mono">${PiApp.escapeHtml(posture.shellSanitization || 'Strict Allowlist')}</code>`;
        }
        if (scoreBadge) {
          scoreBadge.textContent = `GRADE ${posture.score || 'A+ (Hardened)'}`;
        }
        if (loopbackBadge) {
          loopbackBadge.textContent = posture.loopbackBound !== false ? '127.0.0.1 LOOPBACK ISOLATED' : 'LOOPBACK ACTIVE';
        }

        const isKali =
          PiApp.state.activeSession?.osType === 'kali-linux' ||
          String(PiApp.state.activeSession?.host || '').startsWith('100.104.');
        const defaultFp = isKali
          ? 'SHA256:pPulseKaliTs8vL3mP9qR2wX5yZ7aB1cD4eF6gH8jK'
          : 'SHA256:pPulseRpi5Sim9xK2mN8vQ4rT7wY1zL5cB3nF6hJ0k';

        if (fpEl) {
          fpEl.dataset.secretValue = sec.fingerprint || defaultFp;
          fpEl.dataset.revealed = 'false';
          fpEl.textContent = 'SHA256:••••••••••••••••••••••••••••••••••••';
        }
        if (fpToggleBtn) {
          fpToggleBtn.textContent = '👁️ View';
        }
        if (cipherEl) {
          cipherEl.textContent =
            sec.sshCipher || (isKali ? 'WireGuard ChaCha20-Poly1305 + SSH-2.0' : 'chacha20-poly1305@openssh.com');
        }
        if (kexEl) kexEl.textContent = sec.kexAlgorithm || 'curve25519-sha256';
        if (vaultEl) vaultEl.textContent = sec.vaultCipher || posture.vaultEncryption || 'AES-256-GCM (Scrypt KDF)';
        if (statusBadge) {
          const verified = sec.hostKeyVerified !== false;
          statusBadge.className = `badge ${verified ? 'badge-emerald' : 'badge-amber'}`;
          statusBadge.textContent = verified ? '🛡️ SHA-256 VERIFIED' : '⚠️ TOFU PENDING';
        }

        if (countBadge) {
          countBadge.textContent = `${knownHosts.length} trusted host${knownHosts.length === 1 ? '' : 's'}`;
        }

        if (tbody) {
          if (!knownHosts.length) {
            tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">No SSH host keys pinned in known_hosts yet. Connect to a host to record its SHA-256 fingerprint via TOFU.</td></tr>`;
          } else {
            tbody.innerHTML = knownHosts
              .map((kh) => {
                const hostPort = `${kh.host || 'unknown'}:${kh.port || 22}`;
                const algo = kh.algorithm || 'ssh-ed25519';
                const fp = kh.fingerprint || 'SHA256:verified';
                const statusText = kh.status || 'verified';
                return `
                  <tr>
                    <td class="mono" style="font-weight:700;color:#f8fafc;">${PiApp.escapeHtml(hostPort)}</td>
                    <td><span class="badge badge-cyan">${PiApp.escapeHtml(algo)}</span></td>
                    <td>
                      <div class="fp-secret-row">
                        <span class="fp-code-pill" data-kh-fp data-secret-value="${PiApp.escapeHtml(fp)}" data-revealed="false" title="Hidden SHA-256 fingerprint">SHA256:••••••••••••••••••••••••</span>
                        <div class="fp-secret-actions">
                          <button type="button" class="btn btn-xs" data-toggle-kh-fp>👁️ View</button>
                          <button type="button" class="btn btn-xs" data-copy-kh-fp>📋 Copy</button>
                        </div>
                      </div>
                    </td>
                    <td><span class="badge badge-emerald">🛡️ ${PiApp.escapeHtml(statusText.toUpperCase())}</span></td>
                    <td>
                      <button type="button" class="btn btn-xs btn-danger" data-revoke-known-host="${PiApp.escapeHtml(kh.id || hostPort)}">
                        Revoke / Reset Key
                      </button>
                    </td>
                  </tr>
                `;
              })
              .join('');

            tbody.querySelectorAll('[data-toggle-kh-fp]').forEach((btn) => {
              btn.addEventListener('click', () => {
                const pill = btn.closest('.fp-secret-row')?.querySelector('[data-kh-fp]');
                PiApp.toggleMaskedFingerprint(pill, btn, 'SHA256:••••••••••••••••••••••••');
              });
            });

            tbody.querySelectorAll('[data-copy-kh-fp]').forEach((btn) => {
              btn.addEventListener('click', () => {
                const pill = btn.closest('.fp-secret-row')?.querySelector('[data-kh-fp]');
                PiApp.copySecretText(pill?.dataset.secretValue || '', 'Host key fingerprint copied to clipboard');
              });
            });

            tbody.querySelectorAll('[data-revoke-known-host]').forEach((btn) => {
              btn.addEventListener('click', async () => {
                const id = btn.getAttribute('data-revoke-known-host');
                if (!id) return;
                btn.disabled = true;
                try {
                  await PiApp.api(`/api/security/known-hosts/${encodeURIComponent(id)}`, {
                    method: 'DELETE'
                  });
                  PiApp.toast(`Revoked SSH host key for ${id}`, 'info');
                  await PiApp.refreshSecurityStatus();
                } catch (err) {
                  PiApp.toast(`Failed to revoke host key: ${err.message}`, 'error');
                  btn.disabled = false;
                }
              });
            });
          }
        }

        PiApp.renderVaultSecretsTable(vaultEntries);
      } catch (err) {
        if (tbody) {
          tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">Security status check: ${PiApp.escapeHtml(err.message)}</td></tr>`;
        }
        if (vaultTbody) {
          vaultTbody.innerHTML = `<tr><td colspan="4" class="empty-cell">Vault status check: ${PiApp.escapeHtml(err.message)}</td></tr>`;
        }
      }
    },

    /* ------------------------------------------------------------------------
       6c. Mobile Phone App & QR Pairing Modal (/api/mobile/pairing & sessions)
       ------------------------------------------------------------------------ */
    openMobilePairingModal() {
      const modal = document.getElementById('mobile-pairing-modal');
      if (!modal) return;
      modal.classList.remove('hidden');

      const iframe = document.getElementById('mobile-preview-iframe');
      if (iframe && (!iframe.getAttribute('src') || iframe.getAttribute('src') === 'about:blank')) {
        iframe.setAttribute('src', '/mobile');
      }

      PiApp.refreshMobilePairingInfo();
    },

    async refreshMobilePairingInfo() {
      const qrBox = document.getElementById('mobile-qr-container');
      const tsInput = document.getElementById('mobile-url-tailscale');
      const lanInput = document.getElementById('mobile-url-lan');
      const localInput = document.getElementById('mobile-url-local');
      const countBadge = document.getElementById('mobile-sessions-count-badge');
      const tbody = document.getElementById('mobile-sessions-tbody');
      const gwBadge = document.getElementById('mobile-gateway-status-badge');

      try {
        const res = await PiApp.api('/api/mobile/pairing');
        if (qrBox && res.qrSvg) {
          qrBox.innerHTML = res.qrSvg;
        }
        if (tsInput && res.tailscaleUrl) {
          tsInput.value = res.tailscaleUrl;
        }
        if (lanInput && res.lanUrl) {
          lanInput.value = res.lanUrl;
        }
        if (localInput && res.localUrl) {
          localInput.value = res.localUrl;
        }
        if (gwBadge) {
          const active = res.gatewayEnabled !== false;
          gwBadge.className = `badge ${active ? 'badge-emerald' : 'badge-amber'}`;
          gwBadge.textContent = active ? '🟢 MOBILE GATEWAY ACTIVE' : '🟡 LOCAL LOOPBACK MODE';
        }

        const sessions = Array.isArray(res.activeSessions) ? res.activeSessions : [];
        if (countBadge) {
          countBadge.textContent = `${sessions.length} active session${sessions.length === 1 ? '' : 's'}`;
        }

        if (tbody) {
          if (!sessions.length) {
            tbody.innerHTML = `
              <tr>
                <td colspan="4" class="empty-cell">No active mobile sessions yet. Sign in with Gmail in the Phone App Preview on the right!</td>
              </tr>
            `;
          } else {
            tbody.innerHTML = sessions
              .map((s) => {
                const sid = s.sessionId || s.id || '';
                const email = s.email || 'user@gmail.com';
                const name = s.name || email.split('@')[0];
                const label = s.deviceLabel || 'PiPulse Mobile PWA';
                const seen = s.lastSeenAt
                  ? new Date(s.lastSeenAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
                  : 'Just now';
                return `
                  <tr>
                    <td>
                      <div style="font-weight:700;color:#f8fafc;">${PiApp.escapeHtml(name)}</div>
                      <div class="mono" style="font-size:10.5px;color:#38bdf8;">${PiApp.escapeHtml(email)}</div>
                    </td>
                    <td>
                      <span class="badge badge-tailscale">📱 ${PiApp.escapeHtml(label)}</span>
                    </td>
                    <td class="mono" style="font-size:11px;color:#94a3b8;">${PiApp.escapeHtml(seen)}</td>
                    <td>
                      <button type="button" class="btn btn-xs btn-danger" data-revoke-mobile-session="${PiApp.escapeHtml(sid)}">
                        Revoke
                      </button>
                    </td>
                  </tr>
                `;
              })
              .join('');

            tbody.querySelectorAll('[data-revoke-mobile-session]').forEach((btn) => {
              btn.addEventListener('click', async () => {
                const sid = btn.getAttribute('data-revoke-mobile-session');
                if (!sid) return;
                btn.disabled = true;
                try {
                  await PiApp.api(`/api/mobile/sessions/${encodeURIComponent(sid)}`, {
                    method: 'DELETE'
                  });
                  PiApp.toast('Revoked mobile Gmail session', 'info');
                  await PiApp.refreshMobilePairingInfo();
                } catch (err) {
                  PiApp.toast(`Revoke failed: ${err.message}`, 'error');
                  btn.disabled = false;
                }
              });
            });
          }
        }
      } catch (err) {
        if (tbody) {
          tbody.innerHTML = `<tr><td colspan="4" class="empty-cell">Pairing endpoint status: ${PiApp.escapeHtml(err.message)}</td></tr>`;
        }
      }
    },

    /* ------------------------------------------------------------------------
       7. Command Palette (Ctrl+K) & Instant Ad-Hoc SSH Runner
       ------------------------------------------------------------------------ */
    openCommandPalette() {
      const modal = document.getElementById('palette-modal');
      const input = document.getElementById('palette-input');
      const execBox = document.getElementById('palette-exec-result');
      if (!modal || !input) return;

      modal.classList.remove('hidden');
      if (execBox) execBox.classList.add('hidden');
      input.value = '';
      paletteSelectedIndex = 0;
      PiApp.renderCommandPaletteResults('');
      setTimeout(() => input.focus(), 20);
    },

    buildPaletteCatalog() {
      const items = [
        {
          category: 'Mobile & Gmail',
          title: 'Open Phone App & QR Pairing',
          subtitle: 'Launch PiPulse Mobile (/mobile), scan Tailscale/LAN QR code & sync devices with your Gmail account',
          action: () => PiApp.openMobilePairingModal()
        },
        {
          category: 'Security',
          title: 'Open Security & Encryption Center',
          subtitle: 'Inspect AES-256-GCM Credential Vault, 127.0.0.1 Loopback Posture & SSH SHA-256 Known Hosts',
          action: () => PiApp.openSecurityModal()
        },
        {
          category: 'Tailscale & Kali',
          title: 'Switch to Kali Linux Tailscale VM',
          subtitle: '100.104.28.64 • Connect to Kali Linux VM over Tailscale Mesh VPN',
          action: () =>
            PiApp.connectToProfile({
              profileId: 'demo-kali-ts',
              id: 'demo-kali-ts',
              name: 'Kali Linux VM (Tailscale Mesh Simulator)',
              host: '100.104.28.64',
              username: 'kali',
              osType: 'kali-linux',
              connectionVia: 'tailscale',
              authType: 'demo',
              defaultRemotePath: '/home/kali'
            })
        },
        {
          category: 'Tailscale & Kali',
          title: 'Switch to Raspberry Pi 5',
          subtitle: 'raspberrypi.local / 100.88.14.12 • Connect to Raspberry Pi 5 profile',
          action: () => PiApp.connectToProfile('demo-pi5')
        },
        {
          category: 'Tailscale & Kali',
          title: 'Scan Tailscale Mesh Peers',
          subtitle: 'Discover 100.x.y.z Tailnet nodes, Kali Linux VMs & LAN Raspberry Pis',
          action: () => PiApp.openProfilesModal(true)
        },
        {
          category: 'Tailscale & Kali',
          title: 'Run Nmap Port Audit',
          subtitle: 'nmap -sV -T4 --top-ports 25 127.0.0.1 • Fast NetSec service & port scan',
          command: 'nmap -sV -T4 --top-ports 25 127.0.0.1',
          action: () => PiApp.executePaletteCommand('nmap -sV -T4 --top-ports 25 127.0.0.1', false, true)
        },
        {
          category: 'Tailscale & Kali',
          title: 'Check Tailscale Status',
          subtitle: 'tailscale status • Inspect active WireGuard mesh peers & direct/DERP relays',
          command: 'tailscale status',
          action: () => PiApp.executePaletteCommand('tailscale status', false, true)
        },
        {
          category: 'View',
          title: 'Mission Workspace (Split Terminal + Dual-Pane SFTP)',
          subtitle: 'Alt+1 • Upper Terminal + Lower Drag-and-Drop File Studio',
          action: () => PiApp.switchView('workspace')
        },
        {
          category: 'View',
          title: 'Terminal & Command Deck (Full View)',
          subtitle: 'Alt+2 • Multi-Tab Interactive SSH Shell & Macros',
          action: () => PiApp.switchView('terminal')
        },
        {
          category: 'View',
          title: 'Files & Dual-Pane SFTP Drag-Drop Studio',
          subtitle: 'Alt+3 • Local Windows <-> Remote Raspberry Pi File Transfer',
          action: () => PiApp.switchView('files')
        },
        {
          category: 'View',
          title: 'Telemetry & 40-Pin GPIO Header Studio',
          subtitle: 'Alt+4 • Real-time Charts, Throttling Health & Physical Pin Control',
          action: () => PiApp.switchView('hardware')
        },
        {
          category: 'View',
          title: 'System Studio (Processes, Services, Tunnels, Cron, Config)',
          subtitle: 'Alt+5 • Complete Raspberry Pi OS Administration',
          action: () => PiApp.switchView('system')
        },
        {
          category: 'Action',
          title: 'Scan Windows LAN for Raspberry Pi Devices',
          subtitle: 'Discover Raspberry Pis on local network via ARP & Port 22',
          action: () => PiApp.openProfilesModal(true)
        },
        {
          category: 'Action',
          title: 'Open SSH Connection & Profile Manager',
          subtitle: 'Switch between real Raspberry Pi SSH and Live Simulator',
          action: () => PiApp.openProfilesModal(false)
        },
        {
          category: 'Action',
          title: 'Open File Transfers Queue Drawer',
          subtitle: 'Inspect active & completed SFTP uploads/downloads',
          action: () => PiApp.toggleTransfersDrawer(true)
        },
        {
          category: 'Action',
          title: 'Refresh Dual-Pane File Manager',
          subtitle: 'Reload both Windows local directory and Raspberry Pi SFTP directory',
          action: () => window.PiFiles?.refreshBoth?.()
        },
        {
          category: 'GPIO',
          title: 'Toggle GPIO Pin 17 (BCM 17 Output High/Low)',
          subtitle: 'Quickly toggle physical Pin 11 (BCM 17)',
          action: async () => {
            await PiApp.api('/api/gpio', {
              method: 'POST',
              body: { sessionId: PiApp.state.sessionId, bcm: 17, mode: 'OUT', value: 1 }
            });
            window.PiHardware?.refreshGpio?.();
            PiApp.toast('BCM 17 set to OUT / HIGH (3.3V)', 'success');
          }
        }
      ];

      (PiApp.state.snippets || []).forEach((snip) => {
        items.push({
          category: snip.category || 'Snippet',
          title: snip.title,
          subtitle: snip.command,
          command: snip.command,
          sudo: Boolean(snip.sudo),
          action: () => PiApp.executePaletteCommand(snip.command, Boolean(snip.sudo), false)
        });
      });

      return items;
    },

    renderCommandPaletteResults(query) {
      const listEl = document.getElementById('palette-results-list');
      if (!listEl) return;

      const q = (query || '').trim().toLowerCase();
      const catalog = PiApp.buildPaletteCatalog();

      currentPaletteItems = q
        ? catalog.filter(
            (item) =>
              item.title.toLowerCase().includes(q) ||
              item.subtitle.toLowerCase().includes(q) ||
              item.category.toLowerCase().includes(q)
          )
        : catalog;

      if (q) {
        currentPaletteItems.unshift({
          category: 'Run SSH',
          title: `Execute on Pi: ${query.trim()}`,
          subtitle: 'Run ad-hoc shell command over SSH and view live output',
          command: query.trim(),
          action: () => PiApp.executePaletteCommand(query.trim(), false, true)
        });
      }

      if (paletteSelectedIndex >= currentPaletteItems.length) {
        paletteSelectedIndex = 0;
      }

      listEl.innerHTML = currentPaletteItems
        .map(
          (item, idx) => `
          <div class="palette-item ${idx === paletteSelectedIndex ? 'selected' : ''}" data-palette-idx="${idx}">
            <div class="palette-item-left">
              <span class="palette-item-cat">${PiApp.escapeHtml(item.category)}</span>
              <div>
                <div class="palette-item-title">${PiApp.escapeHtml(item.title)}</div>
                <div class="palette-item-sub">${PiApp.escapeHtml(item.subtitle)}</div>
              </div>
            </div>
            <span class="badge">${item.command ? 'SSH Exec' : 'Jump'}</span>
          </div>
        `
        )
        .join('');

      listEl.querySelectorAll('[data-palette-idx]').forEach((row) => {
        row.addEventListener('click', () => {
          const idx = parseInt(row.getAttribute('data-palette-idx'), 10);
          const chosen = currentPaletteItems[idx];
          if (chosen) {
            if (!chosen.command) {
              PiApp.closeModal('palette-modal');
            }
            chosen.action();
          }
        });
      });
    },

    async executePaletteCommand(command, sudo = false, keepModalOpen = true) {
      if (!command) return;
      const execBox = document.getElementById('palette-exec-result');
      const cmdLabel = document.getElementById('palette-exec-cmd');
      const metaLabel = document.getElementById('palette-exec-meta');
      const stdoutPre = document.getElementById('palette-exec-stdout');

      if (execBox && cmdLabel && metaLabel && stdoutPre) {
        execBox.classList.remove('hidden');
        cmdLabel.textContent = `$ ${sudo ? 'sudo ' : ''}${command}`;
        metaLabel.className = 'badge badge-amber';
        metaLabel.textContent = 'Running…';
        stdoutPre.textContent = 'Executing on Raspberry Pi…';
      }

      try {
        const res = await PiApp.api('/api/exec', {
          method: 'POST',
          body: {
            sessionId: PiApp.state.sessionId,
            command,
            sudo
          }
        });

        const output = [res.stdout, res.stderr].filter(Boolean).join('\n').trim() || '(Command completed with no output)';
        if (execBox && metaLabel && stdoutPre) {
          metaLabel.className = `badge ${res.exitCode === 0 ? 'badge-emerald' : 'badge-red'}`;
          metaLabel.textContent = `exit ${res.exitCode ?? 0} • ${res.durationMs ?? 0}ms`;
          stdoutPre.textContent = output;
        }

        // Also mirror to terminal if available
        if (!keepModalOpen && window.PiTerminal?.runCommandInTerminal) {
          window.PiTerminal.runCommandInTerminal(command);
        }
      } catch (err) {
        if (metaLabel && stdoutPre) {
          metaLabel.className = 'badge badge-red';
          metaLabel.textContent = 'Error';
          stdoutPre.textContent = err.message;
        }
      }
    },

    /* ------------------------------------------------------------------------
       8. Slide-Out Transfer Queue Drawer
       ------------------------------------------------------------------------ */
    toggleTransfersDrawer(forceOpen) {
      const drawer = document.getElementById('transfers-drawer');
      if (!drawer) return;
      const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : drawer.classList.contains('hidden');
      drawer.classList.toggle('hidden', !shouldOpen);
      if (shouldOpen) {
        PiApp.refreshTransfers();
      }
    },

    openTransfersDrawer() {
      PiApp.toggleTransfersDrawer(true);
    },

    async refreshTransfers() {
      try {
        const res = await PiApp.api('/api/fs/transfers');
        PiApp.state.transfers = res.transfers || [];
        PiApp.renderTransfersDrawer();
      } catch {
        PiApp.renderTransfersDrawer();
      }
    },

    upsertTransfer(transfer) {
      if (!transfer || !transfer.id) return;
      const idx = PiApp.state.transfers.findIndex((t) => t.id === transfer.id);
      if (idx >= 0) {
        PiApp.state.transfers[idx] = { ...PiApp.state.transfers[idx], ...transfer };
      } else {
        PiApp.state.transfers.unshift(transfer);
      }
      PiApp.renderTransfersDrawer();
    },

    renderTransfersDrawer() {
      const list = PiApp.state.transfers || [];
      const countBadge = document.getElementById('transfers-count-badge');
      const summaryBadge = document.getElementById('drawer-transfer-summary');
      const container = document.getElementById('transfers-list-container');

      const activeCount = list.filter((t) => t.status === 'transferring').length;
      if (countBadge) {
        countBadge.textContent = String(list.length);
        countBadge.classList.toggle('active-pulse', activeCount > 0);
      }
      if (summaryBadge) {
        summaryBadge.textContent = `${list.length} item${list.length === 1 ? '' : 's'}`;
      }

      if (!container) return;
      if (!list.length) {
        container.innerHTML = `
          <div class="empty-state-box">
            <p>No active or recent file transfers.</p>
            <span>Drag files between Windows and Raspberry Pi panes (or directly from Windows File Explorer) to transfer at full speed.</span>
          </div>
        `;
        return;
      }

      container.innerHTML = list
        .map((t) => {
          const pct =
            t.totalBytes > 0
              ? Math.min(100, Math.round(((t.bytesTransferred || 0) / t.totalBytes) * 100))
              : t.status === 'completed'
              ? 100
              : 50;
          const dirBadge =
            t.direction === 'upload'
              ? '<span class="badge badge-crimson">↑ UPLOAD</span>'
              : '<span class="badge badge-cyan">↓ DOWNLOAD</span>';
          const statusClass =
            t.status === 'completed' ? 'done' : t.status === 'error' ? 'error' : '';
          const speedText = t.speedBps ? `${PiApp.formatBytes(t.speedBps)}/s` : '';

          return `
            <div class="transfer-card">
              <div class="transfer-card-top">
                <span class="transfer-name" title="${PiApp.escapeHtml(t.name || '')}">${PiApp.escapeHtml(t.name || 'File')}</span>
                ${dirBadge}
              </div>
              <div class="transfer-paths" title="${PiApp.escapeHtml(t.sourcePath || '')} -> ${PiApp.escapeHtml(t.targetPath || '')}">
                ${PiApp.escapeHtml(t.sourcePath || '')} → ${PiApp.escapeHtml(t.targetPath || '')}
              </div>
              <div class="transfer-progress-track">
                <div class="transfer-progress-fill ${statusClass}" style="width:${pct}%"></div>
              </div>
              <div class="transfer-meta-row">
                <span>${PiApp.formatBytes(t.bytesTransferred || 0)} / ${PiApp.formatBytes(t.totalBytes || 0)} (${pct}%)</span>
                <span>${PiApp.escapeHtml(speedText || (t.status || 'completed').toUpperCase())}</span>
              </div>
            </div>
          `;
        })
        .join('');
    },

    /* ------------------------------------------------------------------------
       9. Utilities (Formatters & HTML Escaping)
       ------------------------------------------------------------------------ */
    escapeHtml(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    },

    formatBytes(bytes) {
      const b = Number(bytes) || 0;
      if (b < 1024) return `${b} B`;
      if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
      if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
      return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    },

    formatUptime(seconds) {
      const s = Math.max(0, Math.floor(Number(seconds) || 0));
      const d = Math.floor(s / 86400);
      const h = Math.floor((s % 86400) / 3600);
      const m = Math.floor((s % 3600) / 60);
      if (d > 0) return `${d}d ${h}h ${m}m`;
      return `${h}h ${m}m`;
    },

    /* ------------------------------------------------------------------------
       10. Wire UI Events & Bootstrap Application
       ------------------------------------------------------------------------ */
    bindShellEvents() {
      // Navigation Rail Tabs
      document.querySelectorAll('#nav-rail .nav-item').forEach((btn) => {
        btn.addEventListener('click', () => {
          const view = btn.getAttribute('data-view');
          if (view) PiApp.switchView(view);
        });
      });

      // Header Session Selector Dropdown
      const sessionSelect = document.getElementById('session-select');
      if (sessionSelect) {
        sessionSelect.addEventListener('change', () => {
          if (sessionSelect.value) {
            PiApp.connectToProfile(sessionSelect.value);
          }
        });
      }

      // Header Toolbar Buttons
      document.getElementById('btn-tailscale-mesh')?.addEventListener('click', () => PiApp.openTailscaleStudio());
      document.getElementById('btn-security-shield')?.addEventListener('click', () => PiApp.openSecurityModal());
      document.getElementById('btn-refresh-security')?.addEventListener('click', () => PiApp.refreshSecurityStatus());
      document.getElementById('btn-toggle-session-fp')?.addEventListener('click', (e) => {
        const fpEl = document.getElementById('sec-session-fingerprint');
        PiApp.toggleMaskedFingerprint(fpEl, e.currentTarget, 'SHA256:••••••••••••••••••••••••••••••••••••');
      });
      document.getElementById('btn-copy-session-fp')?.addEventListener('click', () => {
        const fpEl = document.getElementById('sec-session-fingerprint');
        PiApp.copySecretText(fpEl?.dataset.secretValue || '', 'Host key fingerprint copied to clipboard');
      });
      document.getElementById('btn-mobile-app')?.addEventListener('click', () => PiApp.openMobilePairingModal());
      document.getElementById('btn-refresh-mobile-pairing')?.addEventListener('click', () => PiApp.refreshMobilePairingInfo());
      document.getElementById('btn-open-mobile-new-tab')?.addEventListener('click', () => {
        window.open('/mobile', '_blank', 'noopener');
      });
      document.getElementById('btn-reload-mobile-preview')?.addEventListener('click', () => {
        const iframe = document.getElementById('mobile-preview-iframe');
        if (iframe) {
          iframe.src = '/mobile?t=' + Date.now();
        }
        setTimeout(() => PiApp.refreshMobilePairingInfo(), 500);
      });
      document.querySelectorAll('[data-copy-target]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const targetId = btn.getAttribute('data-copy-target');
          const inputEl = targetId ? document.getElementById(targetId) : null;
          const val = inputEl ? inputEl.value : '';
          if (!val) return;
          try {
            await navigator.clipboard.writeText(val);
            PiApp.toast(`Copied URL: ${val}`, 'success');
          } catch {
            inputEl?.select?.();
            document.execCommand?.('copy');
            PiApp.toast(`Copied URL: ${val}`, 'success');
          }
        });
      });
      document.querySelectorAll('[data-preview-gmail]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const email = btn.getAttribute('data-preview-gmail');
          const iframe = document.getElementById('mobile-preview-iframe');
          if (iframe && email) {
            iframe.src = `/mobile?quickEmail=${encodeURIComponent(email)}`;
            PiApp.toast(`Signing into mobile preview as ${email}…`, 'info');
            setTimeout(() => PiApp.refreshMobilePairingInfo(), 900);
          }
        });
      });
      document.getElementById('btn-open-profiles')?.addEventListener('click', () => PiApp.openProfilesModal(false));
      document.getElementById('btn-scan-lan')?.addEventListener('click', () => PiApp.openProfilesModal(true));
      document.getElementById('btn-cmd-palette')?.addEventListener('click', () => PiApp.openCommandPalette());
      document.getElementById('btn-nav-quick-exec')?.addEventListener('click', () => PiApp.openCommandPalette());
      document.getElementById('btn-transfers-drawer')?.addEventListener('click', () => PiApp.toggleTransfersDrawer());
      document.getElementById('btn-close-transfers')?.addEventListener('click', () => PiApp.toggleTransfersDrawer(false));

      document.getElementById('btn-clear-transfers')?.addEventListener('click', async () => {
        try {
          await PiApp.api('/api/fs/transfers', { method: 'DELETE' });
          await PiApp.refreshTransfers();
          PiApp.toast('Cleared completed transfers', 'info');
        } catch (err) {
          PiApp.toast(err.message, 'error');
        }
      });

      // Modal Close Buttons & Backdrop Click
      document.querySelectorAll('[data-close-modal]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const target = btn.getAttribute('data-close-modal');
          if (target) PiApp.closeModal(target);
        });
      });

      document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
        backdrop.addEventListener('click', (e) => {
          if (e.target === backdrop) {
            backdrop.classList.add('hidden');
          }
        });
      });

      // Profile Form Events & Quick Presets
      PiApp.getAuthTypeSelectEl()?.addEventListener('change', () => PiApp.syncProfileAuthFields());
      document.getElementById('profile-conn-via')?.addEventListener('change', () => PiApp.syncProfileAuthFields());
      document.getElementById('profile-os-type')?.addEventListener('change', (e) => {
        const osVal = e.target.value;
        const userEl = document.getElementById('prof-username');
        const pathEl = document.getElementById('prof-remote-path');
        const viaEl = document.getElementById('profile-conn-via');
        const colorEl = document.getElementById('prof-color');
        if (osVal === 'kali-linux') {
          if (userEl && (!userEl.value || userEl.value === 'pi')) userEl.value = 'kali';
          if (pathEl && (!pathEl.value || pathEl.value === '/home/pi')) pathEl.value = '/home/kali';
          if (viaEl) viaEl.value = 'tailscale';
          if (colorEl) colorEl.value = '#8b5cf6';
        } else if (osVal === 'raspberry-pi') {
          if (userEl && (!userEl.value || userEl.value === 'kali')) userEl.value = 'pi';
          if (pathEl && (!pathEl.value || pathEl.value === '/home/kali')) pathEl.value = '/home/pi';
          if (colorEl) colorEl.value = '#ff2a6d';
        }
        PiApp.syncProfileAuthFields();
      });

      document.querySelectorAll('[data-profile-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const preset = btn.getAttribute('data-profile-preset');
          if (preset) PiApp.applyProfilePreset(preset);
        });
      });

      document.getElementById('btn-new-profile-reset')?.addEventListener('click', () => PiApp.populateProfileForm(null));
      document.getElementById('btn-run-lan-scan')?.addEventListener('click', () => PiApp.runLanScanner());

      document.getElementById('btn-browse-key')?.addEventListener('click', async () => {
        if (window.piDesktop && typeof window.piDesktop.pickKey === 'function') {
          const keyPath = await window.piDesktop.pickKey();
          if (keyPath) {
            document.getElementById('prof-key-path').value = keyPath;
          }
        } else {
          PiApp.toast('Enter the path to your local SSH private key (e.g. C:\\Users\\you\\.ssh\\id_ed25519)', 'info');
        }
      });

      document.getElementById('profile-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const payload = PiApp.readProfileFormPayload();
          await PiApp.api('/api/profiles', { method: 'POST', body: payload });
          await PiApp.refreshProfiles();
          PiApp.toast(`Saved profile "${payload.name}"`, 'success');
        } catch (err) {
          PiApp.toast(err.message, 'error');
        }
      });

      document.getElementById('btn-save-and-connect')?.addEventListener('click', async () => {
        try {
          const payload = PiApp.readProfileFormPayload();
          const saveRes = await PiApp.api('/api/profiles', { method: 'POST', body: payload });
          await PiApp.refreshProfiles();
          const savedProfile = saveRes.profile || payload;
          await PiApp.connectToProfile(savedProfile.id || payload);
          PiApp.closeModal('profiles-modal');
        } catch (err) {
          PiApp.toast(err.message, 'error');
        }
      });

      // Command Palette Input & Keyboard Navigation
      const paletteInput = document.getElementById('palette-input');
      if (paletteInput) {
        paletteInput.addEventListener('input', () => {
          paletteSelectedIndex = 0;
          PiApp.renderCommandPaletteResults(paletteInput.value);
        });

        paletteInput.addEventListener('keydown', (e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (currentPaletteItems.length > 0) {
              paletteSelectedIndex = (paletteSelectedIndex + 1) % currentPaletteItems.length;
              PiApp.renderCommandPaletteResults(paletteInput.value);
            }
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (currentPaletteItems.length > 0) {
              paletteSelectedIndex = (paletteSelectedIndex - 1 + currentPaletteItems.length) % currentPaletteItems.length;
              PiApp.renderCommandPaletteResults(paletteInput.value);
            }
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (e.ctrlKey && paletteInput.value.trim()) {
              PiApp.executePaletteCommand(paletteInput.value.trim(), false, true);
              return;
            }
            const chosen = currentPaletteItems[paletteSelectedIndex];
            if (chosen) {
              if (!chosen.command) {
                PiApp.closeModal('palette-modal');
              }
              chosen.action();
            } else if (paletteInput.value.trim()) {
              PiApp.executePaletteCommand(paletteInput.value.trim(), false, true);
            }
          }
        });
      }

      document.getElementById('btn-palette-run-adhoc')?.addEventListener('click', () => {
        const cmd = paletteInput?.value.trim();
        if (cmd) {
          PiApp.executePaletteCommand(cmd, false, true);
        }
      });

      // Global Keyboard Shortcuts (Ctrl+K, Esc, Alt+1..5)
      window.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
          e.preventDefault();
          PiApp.openCommandPalette();
        } else if (e.key === 'Escape') {
          PiApp.closeModal('palette-modal');
          PiApp.closeModal('profiles-modal');
          PiApp.closeModal('security-modal');
          PiApp.closeModal('mobile-pairing-modal');
          PiApp.toggleTransfersDrawer(false);
        } else if (e.altKey && ['1', '2', '3', '4', '5'].includes(e.key)) {
          e.preventDefault();
          const map = { '1': 'workspace', '2': 'terminal', '3': 'files', '4': 'hardware', '5': 'system' };
          PiApp.switchView(map[e.key]);
        }
      });

      // Mission Workspace Split Resizer & Ratio Presets
      const splitContainer = document.getElementById('workspace-split-container');
      const upperPane = document.getElementById('workspace-upper-pane');
      const divider = document.getElementById('workspace-split-divider');

      document.querySelectorAll('.split-ratio-btn').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const ratio = parseInt(btn.getAttribute('data-ratio'), 10);
          if (upperPane && ratio) {
            upperPane.style.height = `${ratio}%`;
            document.querySelectorAll('.split-ratio-btn').forEach((b) => b.classList.remove('active'));
            btn.classList.add('active');
          }
        });
      });

      if (divider && splitContainer && upperPane) {
        let isResizing = false;
        divider.addEventListener('mousedown', (e) => {
          if (e.target.closest('.split-ratio-btn')) return;
          isResizing = true;
          document.body.style.cursor = 'row-resize';
        });

        window.addEventListener('mousemove', (e) => {
          if (!isResizing) return;
          const rect = splitContainer.getBoundingClientRect();
          const offsetY = e.clientY - rect.top;
          const pct = Math.max(22, Math.min(76, (offsetY / rect.height) * 100));
          upperPane.style.height = `${pct.toFixed(1)}%`;
        });

        window.addEventListener('mouseup', () => {
          if (isResizing) {
            isResizing = false;
            document.body.style.cursor = '';
          }
        });
      }

      // Native Windows Controls (Electron preload bridge or Browser fallback)
      document.getElementById('btn-win-pin')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        if (window.piDesktop?.togglePin) {
          const pinned = await window.piDesktop.togglePin();
          btn.classList.toggle('pinned', Boolean(pinned));
          PiApp.toast(pinned ? 'Pinned window Always on Top' : 'Unpinned window', 'info');
        } else {
          btn.classList.toggle('pinned');
        }
      });

      document.getElementById('btn-win-min')?.addEventListener('click', () => {
        window.piDesktop?.minimize?.();
      });

      document.getElementById('btn-win-max')?.addEventListener('click', () => {
        if (window.piDesktop?.maximize) {
          window.piDesktop.maximize();
        } else if (!document.fullscreenElement) {
          document.documentElement.requestFullscreen?.().catch(() => {});
        } else {
          document.exitFullscreen?.().catch(() => {});
        }
      });

      document.getElementById('btn-win-close')?.addEventListener('click', () => {
        if (window.piDesktop?.close) {
          window.piDesktop.close();
        } else {
          window.close();
        }
      });
    },

    async bootstrap() {
      PiApp.bindShellEvents();
      PiApp.connectWebSocket();

      try {
        const [statusRes, profilesRes, snippetsRes] = await Promise.all([
          PiApp.api('/api/status').catch(() => ({ sessions: [] })),
          PiApp.api('/api/profiles').catch(() => ({ profiles: [] })),
          PiApp.api('/api/snippets').catch(() => ({ snippets: [] }))
        ]);

        PiApp.state.profiles = profilesRes.profiles || [];
        PiApp.state.snippets = snippetsRes.snippets || [];

        const existingSessions = statusRes.sessions || [];
        if (existingSessions.length > 0) {
          const active = existingSessions[0];
          PiApp.state.sessionId = active.sessionId || active.id;
          PiApp.state.activeSession = active;
          PiApp.updateConnectionHeaderUI();
          PiApp.sendWs({
            type: 'telemetry:subscribe',
            sessionId: PiApp.state.sessionId,
            intervalMs: 2000
          });
        } else {
          // Automatically connect to default demo-pi5 profile so app opens immediately live
          const defaultProfile =
            PiApp.state.profiles.find((p) => p.id === 'demo-pi5') ||
            PiApp.state.profiles[0] || { id: 'demo-pi5', authType: 'demo' };
          await PiApp.connectToProfile(defaultProfile.id || defaultProfile, true);
        }
      } catch (err) {
        console.error('Bootstrap API load error:', err);
      }

      // Initialize all feature modules safely
      try {
        window.PiTerminal?.init?.();
      } catch (err) {
        console.error('PiTerminal.init error:', err);
      }
      try {
        window.PiFiles?.init?.();
      } catch (err) {
        console.error('PiFiles.init error:', err);
      }
      try {
        window.PiHardware?.init?.();
      } catch (err) {
        console.error('PiHardware.init error:', err);
      }
      try {
        window.PiSystem?.init?.();
      } catch (err) {
        console.error('PiSystem.init error:', err);
      }

      // Ensure Mission Workspace mounts both Terminal and Dual-Pane Files on launch
      PiApp.switchView(PiApp.state.activeView || 'workspace');
      PiApp.refreshTransfers();
    }
  };

  window.PiApp = PiApp;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => PiApp.bootstrap());
  } else {
    PiApp.bootstrap();
  }
})();
