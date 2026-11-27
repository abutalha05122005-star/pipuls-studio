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

      if (select && PiApp.state.profiles.length > 0) {
        select.innerHTML = PiApp.state.profiles
          .map((p) => {
            const isSim = p.authType === 'demo' ? ' [SIM]' : ` (${p.host})`;
            return `<option value="${PiApp.escapeHtml(p.id)}">${PiApp.escapeHtml(p.name)}${PiApp.escapeHtml(isSim)}</option>`;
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
        return;
      }

      if (dot) dot.className = 'status-dot connected';
      if (badge) {
        const isDemo =
          session.isDemo ||
          session.mode === 'demo' ||
          session.authType === 'demo' ||
          session.profileId === 'demo-pi5';
        badge.className = `connection-badge ${isDemo ? 'mode-demo' : 'mode-ssh'}`;
        badge.textContent = `${session.username || 'pi'}@${session.host || 'raspberrypi.local'} • ${
          isDemo ? 'SIMULATOR' : 'SSH LIVE'
        }`;
      }
    },

    updateHeaderTelemetry(data) {
      if (!data) return;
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
          const modeBadge =
            p.authType === 'demo'
              ? '<span class="badge badge-crimson">Simulator</span>'
              : p.authType === 'key'
              ? '<span class="badge badge-cyan">SSH Key</span>'
              : '<span class="badge badge-emerald">SSH Password</span>';

          return `
            <div class="profile-item-card ${isCurrent ? 'active-profile' : ''}">
              <div class="profile-item-meta">
                <div class="profile-color-bar" style="background:${PiApp.escapeHtml(p.color || '#ff2a6d')}"></div>
                <div>
                  <div class="profile-item-title">
                    ${PiApp.escapeHtml(p.name)}
                    ${isCurrent ? '<span class="badge badge-emerald" style="margin-left:6px;">Active</span>' : ''}
                  </div>
                  <div class="profile-item-sub">${PiApp.escapeHtml(p.username || 'pi')}@${PiApp.escapeHtml(p.host)}:${p.port || 22} • ${PiApp.escapeHtml(p.defaultRemotePath || '/home/pi')}</div>
                </div>
              </div>
              <div class="profile-item-actions">
                ${modeBadge}
                <button class="btn btn-xs btn-primary" data-connect-profile="${PiApp.escapeHtml(p.id)}">Connect</button>
                <button class="btn btn-xs btn-secondary" data-edit-profile="${PiApp.escapeHtml(p.id)}">Edit</button>
                ${
                  p.id !== 'demo-pi5'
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

    populateProfileForm(prof = null) {
      document.getElementById('prof-id').value = prof ? prof.id : '';
      document.getElementById('prof-name').value = prof ? prof.name : '';
      document.getElementById('prof-host').value = prof ? prof.host : '';
      document.getElementById('prof-port').value = prof ? prof.port || 22 : 22;
      document.getElementById('prof-username').value = prof ? prof.username || 'pi' : 'pi';
      document.getElementById('prof-auth-type').value = prof ? prof.authType || 'password' : 'password';
      document.getElementById('prof-password').value = prof ? prof.password || '' : '';
      document.getElementById('prof-key-path').value = prof ? prof.privateKeyPath || '' : '';
      document.getElementById('prof-passphrase').value = prof ? prof.passphrase || '' : '';
      document.getElementById('prof-remote-path').value = prof ? prof.defaultRemotePath || '/home/pi' : '/home/pi';
      document.getElementById('prof-color').value = prof ? prof.color || '#ff2a6d' : '#10b981';

      const titleEl = document.getElementById('profile-form-title');
      const pillEl = document.getElementById('profile-form-mode-pill');
      if (titleEl) titleEl.textContent = prof ? `Edit: ${prof.name}` : 'Create New Profile';
      if (pillEl) pillEl.textContent = prof ? 'Editing' : 'New Profile';

      PiApp.syncProfileAuthFields();
    },

    syncProfileAuthFields() {
      const authType = document.getElementById('prof-auth-type')?.value || 'password';
      const passGroup = document.getElementById('prof-password-group');
      const keyGroup = document.getElementById('prof-key-group');
      if (passGroup) passGroup.classList.toggle('hidden', authType !== 'password');
      if (keyGroup) keyGroup.classList.toggle('hidden', authType !== 'key');
    },

    readProfileFormPayload() {
      return {
        id: document.getElementById('prof-id').value.trim() || undefined,
        name: document.getElementById('prof-name').value.trim() || 'My Raspberry Pi',
        host: document.getElementById('prof-host').value.trim() || 'raspberrypi.local',
        port: parseInt(document.getElementById('prof-port').value, 10) || 22,
        username: document.getElementById('prof-username').value.trim() || 'pi',
        authType: document.getElementById('prof-auth-type').value || 'password',
        password: document.getElementById('prof-password').value,
        privateKeyPath: document.getElementById('prof-key-path').value.trim(),
        passphrase: document.getElementById('prof-passphrase').value,
        defaultRemotePath: document.getElementById('prof-remote-path').value.trim() || '/home/pi',
        color: document.getElementById('prof-color').value || '#ff2a6d'
      };
    },

    async runLanScanner() {
      const tbody = document.getElementById('lan-scan-tbody');
      const spinner = document.getElementById('lan-scan-spinner');
      const btn = document.getElementById('btn-run-lan-scan');
      if (!tbody) return;

      if (spinner) spinner.classList.remove('hidden');
      if (btn) btn.disabled = true;
      tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">Scanning Windows ARP table, mDNS &amp; SSH Port 22…</td></tr>`;

      try {
        const res = await PiApp.api('/api/scan');
        const devices = res.devices || res.results || [];
        if (!devices.length) {
          tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">No devices responded on LAN scan.</td></tr>`;
          return;
        }

        tbody.innerHTML = devices
          .map((d) => {
            const sshBadge = d.isSimulator
              ? '<span class="badge badge-crimson">SIMULATOR READY</span>'
              : d.sshOpen
              ? '<span class="badge badge-emerald">OPEN (22)</span>'
              : '<span class="badge">Closed</span>';
            const rpiTag = d.isRaspberryPi
              ? '<span class="badge badge-cyan" style="margin-left:4px;">Raspberry Pi</span>'
              : '';

            return `
              <tr>
                <td class="mono" style="font-weight:700;color:#f8fafc;">${PiApp.escapeHtml(d.ip)}</td>
                <td class="mono">${PiApp.escapeHtml(d.hostname || '—')}${rpiTag}</td>
                <td class="mono">${PiApp.escapeHtml(d.mac || '—')} <span style="color:#64748b;">(${PiApp.escapeHtml(d.vendor || 'LAN')})</span></td>
                <td>${sshBadge}</td>
                <td>
                  <button class="btn btn-xs btn-cyan" data-use-lan-ip="${PiApp.escapeHtml(d.ip)}" data-is-sim="${Boolean(d.isSimulator)}">
                    Use IP
                  </button>
                </td>
              </tr>
            `;
          })
          .join('');

        tbody.querySelectorAll('[data-use-lan-ip]').forEach((useBtn) => {
          useBtn.addEventListener('click', () => {
            const ip = useBtn.getAttribute('data-use-lan-ip');
            const isSim = useBtn.getAttribute('data-is-sim') === 'true';
            document.getElementById('prof-id').value = '';
            document.getElementById('prof-name').value = isSim ? 'Raspberry Pi Simulator' : `Raspberry Pi (${ip})`;
            document.getElementById('prof-host').value = ip;
            document.getElementById('prof-auth-type').value = isSim ? 'demo' : 'password';
            PiApp.syncProfileAuthFields();
            PiApp.toast(`Populated host ${ip} into profile form`, 'info');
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

      // Profile Form Events
      document.getElementById('prof-auth-type')?.addEventListener('change', () => PiApp.syncProfileAuthFields());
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
