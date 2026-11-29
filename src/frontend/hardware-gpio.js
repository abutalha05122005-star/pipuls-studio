/**
 * PiPulse Studio — Hardware Telemetry & Interactive 40-Pin Physical GPIO Studio
 * Owns: window.PiHardware = { init(), refreshTelemetry(), refreshGpio(), renderTelemetryUpdate(data) }
 */
(function () {
  'use strict';

  const HISTORY_MAX = 60;

  // Canonical 40-Pin Physical Raspberry Pi Header Layout (Pins 1..40)
  const CANONICAL_40_PIN_HEADER = [
    { pin: 1, name: '3.3V Power', type: 'power3v3', bcm: null, bus: ['Power/GND'], fnLabel: '3V3 DC' },
    { pin: 2, name: '5V Power', type: 'power5v', bcm: null, bus: ['Power/GND'], fnLabel: '5V DC' },
    { pin: 3, name: 'GPIO 2', type: 'gpio', bcm: 2, bus: ['GPIO', 'I2C'], fnLabel: 'I2C1 SDA' },
    { pin: 4, name: '5V Power', type: 'power5v', bcm: null, bus: ['Power/GND'], fnLabel: '5V DC' },
    { pin: 5, name: 'GPIO 3', type: 'gpio', bcm: 3, bus: ['GPIO', 'I2C'], fnLabel: 'I2C1 SCL' },
    { pin: 6, name: 'Ground', type: 'gnd', bcm: null, bus: ['Power/GND'], fnLabel: 'GND' },
    { pin: 7, name: 'GPIO 4', type: 'gpio', bcm: 4, bus: ['GPIO'], fnLabel: 'GPCLK0 / 1-Wire' },
    { pin: 8, name: 'GPIO 14', type: 'gpio', bcm: 14, bus: ['GPIO', 'UART'], fnLabel: 'UART TXD' },
    { pin: 9, name: 'Ground', type: 'gnd', bcm: null, bus: ['Power/GND'], fnLabel: 'GND' },
    { pin: 10, name: 'GPIO 15', type: 'gpio', bcm: 15, bus: ['GPIO', 'UART'], fnLabel: 'UART RXD' },
    { pin: 11, name: 'GPIO 17', type: 'gpio', bcm: 17, bus: ['GPIO', 'UART'], fnLabel: 'UART RTS' },
    { pin: 12, name: 'GPIO 18', type: 'gpio', bcm: 18, bus: ['GPIO', 'PWM'], fnLabel: 'PWM0 / PCM CLK' },
    { pin: 13, name: 'GPIO 27', type: 'gpio', bcm: 27, bus: ['GPIO'], fnLabel: 'GEN2' },
    { pin: 14, name: 'Ground', type: 'gnd', bcm: null, bus: ['Power/GND'], fnLabel: 'GND' },
    { pin: 15, name: 'GPIO 22', type: 'gpio', bcm: 22, bus: ['GPIO'], fnLabel: 'GEN3' },
    { pin: 16, name: 'GPIO 23', type: 'gpio', bcm: 23, bus: ['GPIO'], fnLabel: 'GEN4' },
    { pin: 17, name: '3.3V Power', type: 'power3v3', bcm: null, bus: ['Power/GND'], fnLabel: '3V3 DC' },
    { pin: 18, name: 'GPIO 24', type: 'gpio', bcm: 24, bus: ['GPIO'], fnLabel: 'GEN5' },
    { pin: 19, name: 'GPIO 10', type: 'gpio', bcm: 10, bus: ['GPIO', 'SPI'], fnLabel: 'SPI0 MOSI' },
    { pin: 20, name: 'Ground', type: 'gnd', bcm: null, bus: ['Power/GND'], fnLabel: 'GND' },
    { pin: 21, name: 'GPIO 9', type: 'gpio', bcm: 9, bus: ['GPIO', 'SPI'], fnLabel: 'SPI0 MISO' },
    { pin: 22, name: 'GPIO 25', type: 'gpio', bcm: 25, bus: ['GPIO'], fnLabel: 'GEN6' },
    { pin: 23, name: 'GPIO 11', type: 'gpio', bcm: 11, bus: ['GPIO', 'SPI'], fnLabel: 'SPI0 SCLK' },
    { pin: 24, name: 'GPIO 8', type: 'gpio', bcm: 8, bus: ['GPIO', 'SPI'], fnLabel: 'SPI0 CE0' },
    { pin: 25, name: 'Ground', type: 'gnd', bcm: null, bus: ['Power/GND'], fnLabel: 'GND' },
    { pin: 26, name: 'GPIO 7', type: 'gpio', bcm: 7, bus: ['GPIO', 'SPI'], fnLabel: 'SPI0 CE1' },
    { pin: 27, name: 'GPIO 0 (ID_SD)', type: 'eeprom', bcm: 0, bus: ['I2C'], fnLabel: 'I2C0 EEPROM SDA' },
    { pin: 28, name: 'GPIO 1 (ID_SC)', type: 'eeprom', bcm: 1, bus: ['I2C'], fnLabel: 'I2C0 EEPROM SCL' },
    { pin: 29, name: 'GPIO 5', type: 'gpio', bcm: 5, bus: ['GPIO'], fnLabel: 'GPCLK1' },
    { pin: 30, name: 'Ground', type: 'gnd', bcm: null, bus: ['Power/GND'], fnLabel: 'GND' },
    { pin: 31, name: 'GPIO 6', type: 'gpio', bcm: 6, bus: ['GPIO'], fnLabel: 'GPCLK2' },
    { pin: 32, name: 'GPIO 12', type: 'gpio', bcm: 12, bus: ['GPIO', 'PWM'], fnLabel: 'PWM0' },
    { pin: 33, name: 'GPIO 13', type: 'gpio', bcm: 13, bus: ['GPIO', 'PWM'], fnLabel: 'PWM1' },
    { pin: 34, name: 'Ground', type: 'gnd', bcm: null, bus: ['Power/GND'], fnLabel: 'GND' },
    { pin: 35, name: 'GPIO 19', type: 'gpio', bcm: 19, bus: ['GPIO', 'SPI', 'PWM'], fnLabel: 'SPI1 MISO / PWM1' },
    { pin: 36, name: 'GPIO 16', type: 'gpio', bcm: 16, bus: ['GPIO', 'SPI'], fnLabel: 'SPI1 CE2' },
    { pin: 37, name: 'GPIO 26', type: 'gpio', bcm: 26, bus: ['GPIO'], fnLabel: 'GEN7' },
    { pin: 38, name: 'GPIO 20', type: 'gpio', bcm: 20, bus: ['GPIO', 'SPI'], fnLabel: 'SPI1 MOSI' },
    { pin: 39, name: 'Ground', type: 'gnd', bcm: null, bus: ['Power/GND'], fnLabel: 'GND' },
    { pin: 40, name: 'GPIO 21', type: 'gpio', bcm: 21, bus: ['GPIO', 'SPI'], fnLabel: 'SPI1 SCLK' }
  ];

  const state = {
    initialized: false,
    telemetry: null,
    detailsOpen: false,
    history: {
      cpu: [],
      temp: [],
      ram: []
    },
    pins: CANONICAL_40_PIN_HEADER.map((p) => ({
      ...p,
      mode: p.type === 'gpio' ? 'IN' : 'FIXED',
      value: p.type === 'power3v3' || p.type === 'power5v' ? 1 : 0,
      pull: 'NONE'
    })),
    selectedPinNumber: 12, // Default selected controllable GPIO pin (Pin 12 / BCM 18)
    busFilter: 'All',
    autoStream: true,
    subscribedSessionId: null,
    pollTimer: null,
    savingBcm: null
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
      throw new Error(data.error || 'Request failed');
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

  function formatUptime(sec) {
    const s = Math.max(0, Number(sec) || 0);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    return `${d}d ${h}h ${m}m`;
  }

  function injectStyles() {
    if (document.getElementById('pi-hardware-styles')) return;
    const style = document.createElement('style');
    style.id = 'pi-hardware-styles';
    style.textContent = `
      .hw-studio-wrap {
        display: flex;
        flex-direction: column;
        gap: 16px;
        padding: 16px;
        color: #e2e8f0;
        font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      }
      .hw-banner {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 14px;
        background: linear-gradient(135deg, rgba(17, 24, 39, 0.96), rgba(15, 23, 42, 0.92));
        border: 1px solid #1e293b;
        border-left: 4px solid #ff2a6d;
        border-radius: 12px;
        padding: 14px 18px;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
      }
      .hw-banner-left {
        display: flex;
        align-items: center;
        gap: 14px;
      }
      .hw-chip-icon {
        width: 44px;
        height: 44px;
        border-radius: 10px;
        background: rgba(255, 42, 109, 0.14);
        border: 1px solid rgba(255, 42, 109, 0.35);
        display: flex;
        align-items: center;
        justify-content: center;
        color: #ff2a6d;
        font-weight: 800;
        font-size: 14px;
        letter-spacing: 0.5px;
      }
      .hw-banner-title {
        font-size: 16px;
        font-weight: 700;
        color: #f8fafc;
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .hw-banner-meta {
        display: flex;
        flex-wrap: wrap;
        gap: 14px;
        margin-top: 4px;
        font-size: 12px;
        color: #94a3b8;
      }
      .hw-banner-meta span strong {
        color: #cbd5e1;
        font-weight: 600;
      }
      .hw-banner-actions {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .hw-btn {
        background: #1e293b;
        color: #e2e8f0;
        border: 1px solid #334155;
        border-radius: 7px;
        padding: 6px 12px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        transition: all 120ms ease;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .hw-btn:hover {
        background: #334155;
        border-color: #475569;
      }
      .hw-btn-primary {
        background: #ff2a6d;
        border-color: #ff2a6d;
        color: #ffffff;
      }
      .hw-btn-primary:hover {
        background: #e01e5a;
        border-color: #e01e5a;
      }
      .hw-btn-emerald {
        background: rgba(16, 185, 129, 0.16);
        border-color: rgba(16, 185, 129, 0.45);
        color: #34d399;
      }
      .hw-btn-emerald:hover {
        background: rgba(16, 185, 129, 0.28);
      }
      .hw-throttle-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        background: #111827;
        border: 1px solid #1e293b;
        border-radius: 10px;
        padding: 10px 14px;
      }
      .hw-throttle-title {
        font-size: 12px;
        font-weight: 700;
        color: #94a3b8;
        text-transform: uppercase;
        letter-spacing: 0.6px;
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .hw-throttle-pills {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      .hw-health-pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 4px 10px;
        border-radius: 999px;
        font-size: 11.5px;
        font-weight: 600;
        border: 1px solid transparent;
      }
      .hw-health-pill.ok {
        background: rgba(16, 185, 129, 0.12);
        border-color: rgba(16, 185, 129, 0.35);
        color: #34d399;
      }
      .hw-health-pill.warn {
        background: rgba(245, 158, 11, 0.16);
        border-color: rgba(245, 158, 11, 0.45);
        color: #fbbf24;
      }
      .hw-health-pill.crit {
        background: rgba(239, 68, 68, 0.18);
        border-color: rgba(239, 68, 68, 0.5);
        color: #f87171;
      }
      .hw-telemetry-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(275px, 1fr));
        gap: 14px;
      }
      .hw-card {
        background: #111827;
        border: 1px solid #1e293b;
        border-radius: 11px;
        padding: 14px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .hw-card-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .hw-card-title {
        font-size: 12px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.6px;
        color: #94a3b8;
      }
      .hw-card-metric {
        font-size: 20px;
        font-weight: 800;
        color: #f8fafc;
        font-variant-numeric: tabular-nums;
      }
      .hw-sparkline-box {
        width: 100%;
        height: 52px;
        background: rgba(9, 13, 22, 0.65);
        border: 1px solid rgba(30, 41, 59, 0.8);
        border-radius: 8px;
        overflow: hidden;
        position: relative;
      }
      .hw-cores-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
      }
      .hw-core-item {
        background: rgba(15, 23, 42, 0.7);
        border: 1px solid #1e293b;
        border-radius: 6px;
        padding: 5px 8px;
        font-size: 11px;
      }
      .hw-core-top {
        display: flex;
        justify-content: space-between;
        margin-bottom: 4px;
        color: #cbd5e1;
        font-weight: 600;
      }
      .hw-bar-track {
        width: 100%;
        height: 6px;
        background: #090d16;
        border-radius: 999px;
        overflow: hidden;
      }
      .hw-bar-fill {
        height: 100%;
        border-radius: 999px;
        transition: width 180ms ease;
      }
      .hw-sub-row {
        display: flex;
        justify-content: space-between;
        font-size: 11.5px;
        color: #94a3b8;
      }
      .hw-sub-row strong {
        color: #e2e8f0;
      }
      /* Section 2: 40-Pin GPIO Studio */
      .hw-gpio-section {
        background: #111827;
        border: 1px solid #1e293b;
        border-radius: 12px;
        padding: 16px;
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .hw-gpio-header-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
      }
      .hw-filter-group {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      .hw-filter-pill {
        background: #090d16;
        color: #94a3b8;
        border: 1px solid #1e293b;
        border-radius: 999px;
        padding: 4px 11px;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
        transition: all 120ms ease;
      }
      .hw-filter-pill:hover {
        color: #f8fafc;
        border-color: #334155;
      }
      .hw-filter-pill.active {
        background: #ff2a6d;
        color: #ffffff;
        border-color: #ff2a6d;
      }
      .hw-gpio-layout {
        display: grid;
        grid-template-columns: minmax(480px, 1.45fr) minmax(300px, 1fr);
        gap: 16px;
        align-items: start;
      }
      @media (max-width: 1100px) {
        .hw-gpio-layout {
          grid-template-columns: 1fr;
        }
      }
      .hw-board-pcb {
        background: linear-gradient(180deg, #063927 0%, #052e1f 100%);
        border: 2px solid #10b981;
        border-radius: 12px;
        padding: 12px;
        box-shadow: inset 0 0 24px rgba(0, 0, 0, 0.55);
      }
      .hw-board-silk {
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-family: 'JetBrains Mono', Consolas, monospace;
        font-size: 11px;
        color: #6ee7b7;
        margin-bottom: 8px;
        padding: 0 6px;
        letter-spacing: 0.6px;
      }
      .hw-pin-rows {
        display: flex;
        flex-direction: column;
        gap: 3px;
        background: rgba(9, 13, 22, 0.72);
        border: 1px solid rgba(16, 185, 129, 0.25);
        border-radius: 8px;
        padding: 8px;
      }
      .hw-pin-pair {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
      }
      .hw-pin-cell {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 4px 8px;
        border-radius: 6px;
        background: rgba(17, 24, 39, 0.88);
        border: 1px solid #1e293b;
        font-size: 11.5px;
        cursor: pointer;
        transition: all 100ms ease;
        user-select: none;
      }
      .hw-pin-cell.even {
        flex-direction: row-reverse;
      }
      .hw-pin-cell:hover {
        border-color: #64748b;
        background: rgba(30, 41, 59, 0.92);
      }
      .hw-pin-cell.selected {
        border-color: #06b6d4;
        box-shadow: 0 0 0 1px #06b6d4;
        background: rgba(6, 182, 212, 0.14);
      }
      .hw-pin-cell.dimmed {
        opacity: 0.26;
      }
      .hw-pin-info {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
      }
      .hw-pin-cell.even .hw-pin-info {
        flex-direction: row-reverse;
        text-align: right;
      }
      .hw-pin-name {
        font-weight: 700;
        color: #f1f5f9;
        white-space: nowrap;
      }
      .hw-pin-fn {
        font-size: 10px;
        color: #94a3b8;
        padding: 1px 5px;
        border-radius: 4px;
        background: rgba(15, 23, 42, 0.85);
        border: 1px solid #1e293b;
        white-space: nowrap;
      }
      .hw-pin-meta {
        display: flex;
        align-items: center;
        gap: 5px;
      }
      .hw-pin-cell.even .hw-pin-meta {
        flex-direction: row-reverse;
      }
      .hw-pin-mode-tag {
        font-size: 9.5px;
        font-weight: 700;
        padding: 1px 5px;
        border-radius: 4px;
        font-family: 'JetBrains Mono', Consolas, monospace;
      }
      .hw-pin-mode-tag.mode-out {
        background: rgba(255, 42, 109, 0.18);
        color: #ff2a6d;
        border: 1px solid rgba(255, 42, 109, 0.4);
      }
      .hw-pin-mode-tag.mode-in {
        background: rgba(6, 182, 212, 0.16);
        color: #22d3ee;
        border: 1px solid rgba(6, 182, 212, 0.35);
      }
      .hw-pin-socket {
        width: 22px;
        height: 22px;
        border-radius: 50%;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 10px;
        font-weight: 800;
        font-family: 'JetBrains Mono', Consolas, monospace;
        border: 2px solid transparent;
        flex-shrink: 0;
      }
      .hw-pin-socket.pin-3v3 {
        background: rgba(245, 158, 11, 0.25);
        border-color: #f59e0b;
        color: #fbbf24;
      }
      .hw-pin-socket.pin-5v {
        background: rgba(239, 68, 68, 0.25);
        border-color: #ef4444;
        color: #fca5a5;
      }
      .hw-pin-socket.pin-gnd {
        background: #090d16;
        border-color: #475569;
        color: #94a3b8;
      }
      .hw-pin-socket.pin-eeprom {
        background: rgba(168, 85, 247, 0.22);
        border-color: #a855f7;
        color: #d8b4fe;
      }
      .hw-pin-socket.pin-gpio-high {
        background: rgba(16, 185, 129, 0.3);
        border-color: #10b981;
        color: #6ee7b7;
        box-shadow: 0 0 8px rgba(16, 185, 129, 0.5);
      }
      .hw-pin-socket.pin-gpio-low {
        background: rgba(255, 42, 109, 0.18);
        border-color: #f43f5e;
        color: #fda4af;
      }
      .hw-inspector-card {
        background: #090d16;
        border: 1px solid #1e293b;
        border-radius: 10px;
        padding: 16px;
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .hw-seg-group {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(70px, 1fr));
        gap: 6px;
      }
      .hw-seg-btn {
        background: #111827;
        color: #cbd5e1;
        border: 1px solid #1e293b;
        border-radius: 7px;
        padding: 8px 10px;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
        transition: all 120ms ease;
        text-align: center;
      }
      .hw-seg-btn:hover:not(:disabled) {
        border-color: #475569;
        color: #ffffff;
      }
      .hw-seg-btn.active-emerald {
        background: rgba(16, 185, 129, 0.2);
        border-color: #10b981;
        color: #34d399;
      }
      .hw-seg-btn.active-crimson {
        background: rgba(255, 42, 109, 0.22);
        border-color: #ff2a6d;
        color: #ff2a6d;
      }
      .hw-seg-btn.active-cyan {
        background: rgba(6, 182, 212, 0.2);
        border-color: #06b6d4;
        color: #22d3ee;
      }
      .hw-legend-row {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
        font-size: 11px;
        color: #94a3b8;
      }
      .hw-legend-dot {
        width: 10px;
        height: 10px;
        border-radius: 50%;
        display: inline-block;
        margin-right: 4px;
      }
      .hw-ts-banner {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        background: linear-gradient(135deg, rgba(15, 23, 42, 0.95), rgba(8, 47, 73, 0.45));
        border: 1px solid rgba(6, 182, 212, 0.4);
        border-left: 4px solid #06b6d4;
        border-radius: 11px;
        padding: 12px 16px;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.25);
      }
      .hw-ts-banner.kali {
        background: linear-gradient(135deg, rgba(17, 24, 39, 0.96), rgba(76, 29, 149, 0.38));
        border-color: rgba(139, 92, 246, 0.48);
        border-left-color: #8b5cf6;
      }
      .hw-ts-metrics {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 12px;
      }
      .hw-ts-stat {
        background: rgba(9, 13, 22, 0.72);
        border: 1px solid rgba(51, 65, 85, 0.75);
        border-radius: 8px;
        padding: 6px 11px;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .hw-ts-stat-label {
        font-size: 10px;
        text-transform: uppercase;
        letter-spacing: 0.5px;
        color: #94a3b8;
        font-weight: 700;
      }
      .hw-ts-stat-val {
        font-size: 12.5px;
        font-weight: 800;
        color: #f8fafc;
        font-family: 'JetBrains Mono', Consolas, monospace;
      }
      .hw-gpio-mode-badge {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 4px 11px;
        border-radius: 999px;
        font-size: 11.5px;
        font-weight: 700;
      }
      .hw-gpio-mode-badge.kali {
        background: rgba(139, 92, 246, 0.18);
        color: #d8b4fe;
        border: 1px solid rgba(139, 92, 246, 0.5);
      }
      .hw-gpio-mode-badge.pi {
        background: rgba(16, 185, 129, 0.15);
        color: #34d399;
        border: 1px solid rgba(16, 185, 129, 0.4);
      }
    `;
    document.head.appendChild(style);
  }

  function unwrapTelemetry(payload) {
    if (!payload) return null;
    if (payload.telemetry && typeof payload.telemetry === 'object') return payload.telemetry;
    if (payload.data && typeof payload.data === 'object' && (payload.data.cpu || payload.data.thermal)) {
      return payload.data;
    }
    if (payload.cpu || payload.thermal || payload.memory) return payload;
    return null;
  }

  function decodeThrottled(thermal = {}) {
    const rawHex = String(thermal.throttledHex || '0x0');
    const mask = parseInt(rawHex, 16) || 0;
    return {
      rawHex,
      underVoltage: Boolean(thermal.underVoltage || (mask & 0x1)),
      freqCapped: Boolean(thermal.freqCapped || (mask & 0x2)),
      throttledNow: Boolean(thermal.throttledNow || (mask & 0x4)),
      softTempLimit: Boolean(thermal.softTempLimit || (mask & 0x8)),
      healthy:
        !thermal.underVoltage &&
        !thermal.freqCapped &&
        !thermal.throttledNow &&
        !thermal.softTempLimit &&
        mask === 0
    };
  }

  function buildSparklineSvg(values, color = '#06b6d4', maxVal = 100) {
    const pts = values && values.length ? values : [0];
    const width = 260;
    const height = 52;
    const step = width / Math.max(1, HISTORY_MAX - 1);
    const coords = pts.map((val, idx) => {
      const x = (idx + (HISTORY_MAX - pts.length)) * step;
      const clamped = Math.max(0, Math.min(maxVal, Number(val) || 0));
      const y = height - 4 - (clamped / maxVal) * (height - 10);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const linePoints = coords.join(' ');
    const firstX = ((HISTORY_MAX - pts.length) * step).toFixed(1);
    const lastX = ((HISTORY_MAX - 1) * step).toFixed(1);
    const areaPoints = `${firstX},${height} ${linePoints} ${lastX},${height}`;
    const gradId = 'grad-' + color.replace(/[^a-zA-Z0-9]/g, '');

    return `
      <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" style="width:100%;height:100%;display:block;">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${color}" stop-opacity="0.38"/>
            <stop offset="100%" stop-color="${color}" stop-opacity="0.02"/>
          </linearGradient>
        </defs>
        <polygon points="${areaPoints}" fill="url(#${gradId})" />
        <polyline fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${linePoints}" />
      </svg>
    `;
  }

  function updateHeaderPills(t) {
    if (!t) return;
    if (window.PiApp && typeof window.PiApp.updateHeaderTelemetry === 'function') {
      window.PiApp.updateHeaderTelemetry(t);
      return;
    }
    const cpuVal = Number(t.cpu?.usagePercent ?? 0).toFixed(0);
    const tempVal = Number(t.thermal?.tempC ?? 0).toFixed(1);
    const ramUsed = Number(t.memory?.usedMb ?? 0);
    const ramTotal = Number(t.memory?.totalMb ?? 8192);
    const ramPct = Number(t.memory?.usagePercent ?? ((ramUsed / Math.max(1, ramTotal)) * 100)).toFixed(0);

    const cpuEl = document.getElementById('header-cpu-pill');
    if (cpuEl) {
      const v = cpuEl.querySelector('.pill-value');
      if (v) v.textContent = `${cpuVal}%`;
      else cpuEl.textContent = `CPU ${cpuVal}%`;
    }
    const tempEl = document.getElementById('header-temp-pill');
    if (tempEl) {
      const v = tempEl.querySelector('.pill-value');
      if (v) v.textContent = `${tempVal}°C`;
      else tempEl.textContent = `${tempVal}°C`;
    }
    const ramEl = document.getElementById('header-ram-pill');
    if (ramEl) {
      const v = ramEl.querySelector('.pill-value');
      if (v) v.textContent = `${ramPct}%`;
      else ramEl.textContent = `RAM ${ramPct}%`;
    }
  }

  function mergeGpioPins(incomingList) {
    if (!Array.isArray(incomingList)) return;
    const byPin = new Map();
    const byBcm = new Map();
    for (const item of incomingList) {
      if (item && item.pin != null) byPin.set(Number(item.pin), item);
      if (item && item.bcm != null) byBcm.set(Number(item.bcm), item);
    }
    state.pins = CANONICAL_40_PIN_HEADER.map((canon) => {
      const match =
        byPin.get(canon.pin) ||
        (canon.bcm != null ? byBcm.get(canon.bcm) : null);
      if (!match) {
        const prev = state.pins.find((p) => p.pin === canon.pin);
        return prev || {
          ...canon,
          mode: canon.type === 'gpio' ? 'IN' : 'FIXED',
          value: canon.type === 'power3v3' || canon.type === 'power5v' ? 1 : 0,
          pull: 'NONE'
        };
      }
      return {
        ...canon,
        name: match.name || canon.name,
        fnLabel: match.fnLabel || canon.fnLabel,
        mode: String(match.mode || (canon.type === 'gpio' ? 'IN' : 'FIXED')).toUpperCase(),
        value: Number(match.value ?? (canon.type === 'power3v3' || canon.type === 'power5v' ? 1 : 0)),
        pull: String(match.pull || 'NONE').toUpperCase()
      };
    });
  }

  function pinMatchesFilter(pinObj, filter) {
    if (!filter || filter === 'All') return true;
    return Array.isArray(pinObj.bus) && pinObj.bus.includes(filter);
  }

  function getSocketClass(pinObj) {
    if (pinObj.type === 'power3v3') return 'pin-3v3';
    if (pinObj.type === 'power5v') return 'pin-5v';
    if (pinObj.type === 'gnd') return 'pin-gnd';
    if (pinObj.type === 'eeprom') return 'pin-eeprom';
    return pinObj.value ? 'pin-gpio-high' : 'pin-gpio-low';
  }

  function renderPinCell(pinObj) {
    const isEven = pinObj.pin % 2 === 0;
    const isSelected = state.selectedPinNumber === pinObj.pin;
    const matches = pinMatchesFilter(pinObj, state.busFilter);
    const socketClass = getSocketClass(pinObj);
    const controllable = pinObj.type === 'gpio';
    const modeClass = pinObj.mode === 'OUT' ? 'mode-out' : 'mode-in';
    const stateBadge = controllable
      ? `<span class="hw-pin-mode-tag ${modeClass}">${escapeHtml(pinObj.mode)}:${pinObj.value ? '1' : '0'}</span>`
      : '';

    return `
      <div class="hw-pin-cell ${isEven ? 'even' : 'odd'} ${isSelected ? 'selected' : ''} ${matches ? '' : 'dimmed'}"
           data-pin="${pinObj.pin}"
           ${pinObj.bcm != null ? `data-bcm="${pinObj.bcm}"` : ''}
           title="Physical Pin ${pinObj.pin} — ${escapeHtml(pinObj.name)} (${escapeHtml(pinObj.fnLabel)})">
        <div class="hw-pin-info">
          <span class="hw-pin-name">${escapeHtml(pinObj.name)}</span>
          <span class="hw-pin-fn">${escapeHtml(pinObj.fnLabel)}</span>
        </div>
        <div class="hw-pin-meta">
          ${stateBadge}
          <span class="hw-pin-socket ${socketClass}">${pinObj.pin}</span>
        </div>
      </div>
    `;
  }

  function renderSelectedPinInspector() {
    const pinObj = state.pins.find((p) => p.pin === state.selectedPinNumber) || state.pins[11];
    if (!pinObj) return '';
    const isControllable = pinObj.type === 'gpio';
    const isBusy = state.savingBcm === pinObj.bcm;

    if (!isControllable) {
      return `
        <div class="hw-inspector-card">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div>
              <div style="font-size:11px;color:#94a3b8;text-transform:uppercase;font-weight:700;">Physical Pin #${pinObj.pin}</div>
              <div style="font-size:17px;font-weight:800;color:#f8fafc;margin-top:2px;">${escapeHtml(pinObj.name)}</div>
            </div>
            <span class="hw-pin-socket ${getSocketClass(pinObj)}" style="width:32px;height:32px;font-size:12px;">${pinObj.pin}</span>
          </div>
          <div style="font-size:12px;color:#94a3b8;background:#111827;padding:10px 12px;border-radius:8px;border:1px solid #1e293b;">
            Fixed hardware rail (${escapeHtml(pinObj.fnLabel)}). Select any GPIO 2–27 pin to configure.
          </div>
        </div>
      `;
    }

    const levelColor = pinObj.value ? '#10b981' : '#f43f5e';
    const levelLabel = pinObj.value ? 'HIGH (3.3V)' : 'LOW (0.0V)';

    return `
      <div class="hw-inspector-card">
        <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #1e293b;padding-bottom:10px;">
          <div>
            <div style="font-size:11px;color:#06b6d4;text-transform:uppercase;font-weight:700;letter-spacing:0.5px;">
              Physical Pin #${pinObj.pin} • BCM ${pinObj.bcm}
            </div>
            <div style="font-size:18px;font-weight:800;color:#f8fafc;margin-top:2px;">
              ${escapeHtml(pinObj.name)} <span style="font-size:12px;color:#94a3b8;font-weight:500;">(${escapeHtml(pinObj.fnLabel)})</span>
            </div>
          </div>
          <div style="text-align:right;">
            <span style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:11.5px;font-weight:800;background:${pinObj.value ? 'rgba(16,185,129,0.18)' : 'rgba(244,63,94,0.18)'};color:${levelColor};border:1px solid ${levelColor};">
              ${levelLabel}
            </span>
          </div>
        </div>

        <div>
          <div style="font-size:11px;font-weight:700;color:#94a3b8;text-transform:uppercase;margin-bottom:6px;">
            Direction
          </div>
          <div class="hw-seg-group">
            <button type="button" class="hw-seg-btn ${pinObj.mode === 'IN' ? 'active-cyan' : ''}"
                    data-gpio-action="mode" data-bcm="${pinObj.bcm}" data-val="IN" ${isBusy ? 'disabled' : ''}>
              INPUT
            </button>
            <button type="button" class="hw-seg-btn ${pinObj.mode === 'OUT' ? 'active-crimson' : ''}"
                    data-gpio-action="mode" data-bcm="${pinObj.bcm}" data-val="OUT" ${isBusy ? 'disabled' : ''}>
              OUTPUT
            </button>
          </div>
        </div>

        <div>
          <div style="font-size:11px;font-weight:700;color:#94a3b8;text-transform:uppercase;margin-bottom:6px;">
            Output Level (3.3V)
          </div>
          <div class="hw-seg-group">
            <button type="button" class="hw-seg-btn ${pinObj.value === 1 ? 'active-emerald' : ''}"
                    data-gpio-action="value" data-bcm="${pinObj.bcm}" data-val="1" ${isBusy ? 'disabled' : ''}>
              HIGH (3.3V)
            </button>
            <button type="button" class="hw-seg-btn ${pinObj.value === 0 ? 'active-crimson' : ''}"
                    data-gpio-action="value" data-bcm="${pinObj.bcm}" data-val="0" ${isBusy ? 'disabled' : ''}>
              LOW (0V)
            </button>
          </div>
        </div>

        <div>
          <div style="font-size:11px;font-weight:700;color:#94a3b8;text-transform:uppercase;margin-bottom:6px;">
            Pull Resistor
          </div>
          <div class="hw-seg-group">
            <button type="button" class="hw-seg-btn ${pinObj.pull === 'NONE' ? 'active-cyan' : ''}"
                    data-gpio-action="pull" data-bcm="${pinObj.bcm}" data-val="NONE" ${isBusy ? 'disabled' : ''}>
              NONE
            </button>
            <button type="button" class="hw-seg-btn ${pinObj.pull === 'UP' ? 'active-cyan' : ''}"
                    data-gpio-action="pull" data-bcm="${pinObj.bcm}" data-val="UP" ${isBusy ? 'disabled' : ''}>
              PULL-UP
            </button>
            <button type="button" class="hw-seg-btn ${pinObj.pull === 'DOWN' ? 'active-cyan' : ''}"
                    data-gpio-action="pull" data-bcm="${pinObj.bcm}" data-val="DOWN" ${isBusy ? 'disabled' : ''}>
              PULL-DOWN
            </button>
          </div>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;padding-top:6px;border-top:1px solid #1e293b;gap:8px;">
          <span style="font-size:10.5px;color:#64748b;font-family:'JetBrains Mono',Consolas,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
            pinctrl set ${pinObj.bcm} ${pinObj.mode === 'OUT' ? 'op' : 'ip'} ${pinObj.pull === 'UP' ? 'pu' : pinObj.pull === 'DOWN' ? 'pd' : 'pn'} ${pinObj.value ? 'dh' : 'dl'}
          </span>
          <button type="button" class="hw-btn hw-btn-primary" data-gpio-action="toggle" data-bcm="${pinObj.bcm}" ${isBusy ? 'disabled' : ''}>
            ⚡ Toggle
          </button>
        </div>
      </div>
    `;
  }

  function renderCoresHtml(cores) {
    if (!Array.isArray(cores) || cores.length === 0) return '';
    return cores
      .map(
        (cPct, idx) => `
      <div class="hw-core-item">
        <div class="hw-core-top">
          <span>Core ${idx}</span>
          <span>${Number(cPct).toFixed(0)}%</span>
        </div>
        <div class="hw-bar-track">
          <div class="hw-bar-fill" style="width:${Math.min(100, Math.max(0, Number(cPct)))}%;background:#06b6d4;"></div>
        </div>
      </div>
    `
      )
      .join('');
  }

  function renderTempDetailsHtml(t, tempC, tempColor, tempStatusLabel) {
    return `
      <div class="hw-sub-row">
        <span>Thermal Status</span>
        <strong style="color:${tempColor};">${tempStatusLabel}</strong>
      </div>
      <div class="hw-bar-track" style="height:8px;">
        <div class="hw-bar-fill" style="width:${Math.min(100, Math.max(5, (tempC / 85) * 100))}%;background:${tempColor};"></div>
      </div>
      <div class="hw-sub-row">
        <span>Fan</span>
        <strong>${t.thermal?.fanRpm != null ? `${Number(t.thermal.fanRpm)} RPM` : 'N/A'}</strong>
      </div>
    `;
  }

  function renderRamDetailsHtml(t) {
    return `
      <div class="hw-bar-track" style="height:8px;display:flex;">
        <div style="width:${((t.memory?.usedMb || 0) / Math.max(1, t.memory?.totalMb || 1)) * 100}%;background:#10b981;" title="Used RAM"></div>
        <div style="width:${((t.memory?.cachedMb || 0) / Math.max(1, t.memory?.totalMb || 1)) * 100}%;background:#06b6d4;opacity:0.55;" title="Page Cache"></div>
      </div>
      <div class="hw-sub-row">
        <span>Used: <strong>${t.memory?.usedMb || 0} MB</strong></span>
        <span>Free: <strong>${t.memory?.freeMb || 0} MB</strong></span>
        <span>Total: <strong>${t.memory?.totalMb || 0} MB</strong></span>
      </div>
    `;
  }

  function renderDisksAndNetHtml(disks, netIfaces) {
    const diskHtml = (disks || [])
      .map(
        (d) => `
      <div style="background:rgba(15,23,42,0.7);border:1px solid #1e293b;border-radius:6px;padding:6px 8px;">
        <div class="hw-sub-row" style="margin-bottom:4px;">
          <span><strong>${escapeHtml(d.mount)}</strong></span>
          <span><strong>${Number(d.usedGb ?? 0).toFixed(1)}</strong> / ${Number(d.totalGb ?? 0).toFixed(1)} GB (${Number(d.usagePercent ?? 0).toFixed(0)}%)</span>
        </div>
        <div class="hw-bar-track">
          <div class="hw-bar-fill" style="width:${Math.min(100, Number(d.usagePercent || 0))}%;background:#ff2a6d;"></div>
        </div>
      </div>
    `
      )
      .join('');

    const netHtml = (netIfaces || [])
      .map((iface) => {
        const hasWifi = iface.signalDbm !== undefined && iface.signalDbm !== null;
        const wifiQuality = hasWifi
          ? Math.max(0, Math.min(100, 2 * (Number(iface.signalDbm) + 100)))
          : null;
        return `
        <div style="background:rgba(15,23,42,0.7);border:1px solid #1e293b;border-radius:6px;padding:6px 8px;">
          <div class="hw-sub-row">
            <span><strong>${escapeHtml(iface.name)}</strong> (${escapeHtml(iface.ip || 'No IP')})</span>
            <span style="font-family:'JetBrains Mono',Consolas,monospace;font-size:11px;">
              <span style="color:#34d399;">↓ ${Number(iface.rxKbps ?? 0).toFixed(1)}</span> •
              <span style="color:#38bdf8;">↑ ${Number(iface.txKbps ?? 0).toFixed(1)} KB/s</span>
            </span>
          </div>
          ${
            hasWifi
              ? `
            <div class="hw-sub-row" style="margin-top:4px;align-items:center;">
              <span>Wi-Fi: <strong>${iface.signalDbm} dBm (${wifiQuality}%)</strong></span>
              <div class="hw-bar-track" style="width:90px;">
                <div class="hw-bar-fill" style="width:${wifiQuality}%;background:#10b981;"></div>
              </div>
            </div>
          `
              : ''
          }
        </div>
      `;
      })
      .join('');

    return diskHtml + netHtml || '<div style="color:#64748b;font-size:12px;">No storage or interface stats available.</div>';
  }

  function renderThrottlePillsHtml(th) {
    return `
      <span class="hw-health-pill ${th.underVoltage ? 'crit' : 'ok'}">${th.underVoltage ? '✖ Under-Voltage' : '✔ Voltage OK'}</span>
      <span class="hw-health-pill ${th.freqCapped ? 'warn' : 'ok'}">${th.freqCapped ? '▲ Freq Capped' : '✔ Freq Nominal'}</span>
      <span class="hw-health-pill ${th.throttledNow ? 'crit' : 'ok'}">${th.throttledNow ? '✖ Throttled' : '✔ Not Throttled'}</span>
      <span class="hw-health-pill ${th.softTempLimit ? 'warn' : 'ok'}">${th.softTempLimit ? '▲ Soft Temp Limit' : '✔ Temp Clear'}</span>
    `;
  }

  function patchTelemetryDom(t) {
    const mount = document.getElementById('hardware-mount');
    if (!mount || !mount.querySelector('#hw-telemetry-cards') || !t) return false;

    const th = decodeThrottled(t.thermal);
    const tempC = Number(t.thermal?.tempC ?? 0);
    const tempColor = tempC > 70 ? '#ef4444' : tempC >= 55 ? '#f59e0b' : '#10b981';
    const tempStatusLabel = tempC > 70 ? 'HOT (>70°C)' : tempC >= 55 ? 'WARM' : 'COOL';
    const activeSess = window.PiApp?.state?.activeSession || {};
    const cores = Array.isArray(t.cpu?.cores) ? t.cpu.cores : [];
    const disks = Array.isArray(t.disks) ? t.disks : [];
    const netIfaces = Array.isArray(t.network?.interfaces) ? t.network.interfaces : [];

    const healthPill = mount.querySelector('#hw-health-pill');
    if (healthPill) {
      healthPill.className = `hw-health-pill ${th.healthy ? 'ok' : 'warn'}`;
      healthPill.textContent = th.healthy ? '● Nominal' : '▲ Throttling';
    }
    const hostEl = mount.querySelector('#hw-id-host');
    if (hostEl) hostEl.textContent = t.hostname || activeSess.host || '—';
    const upEl = mount.querySelector('#hw-id-uptime');
    if (upEl) upEl.textContent = formatUptime(t.uptimeSeconds);
    const clkEl = mount.querySelector('#hw-id-clock');
    if (clkEl) clkEl.textContent = `${Number(t.cpu?.freqMhz || 0)} MHz`;

    const fanEl = mount.querySelector('#hw-id-fan');
    if (fanEl) fanEl.textContent = t.thermal?.fanRpm != null ? `${Number(t.thermal.fanRpm)} RPM` : 'N/A';
    const thHex = mount.querySelector('#hw-throttle-hex');
    if (thHex) {
      thHex.textContent = th.rawHex;
      thHex.style.color = th.healthy ? '#10b981' : '#f59e0b';
    }
    const thPills = mount.querySelector('#hw-throttle-pills');
    if (thPills) thPills.innerHTML = renderThrottlePillsHtml(th);

    const cpuMetric = mount.querySelector('#hw-cpu-metric');
    if (cpuMetric) cpuMetric.textContent = `${Number(t.cpu?.usagePercent ?? 0).toFixed(1)}%`;
    const cpuSpark = mount.querySelector('#hw-cpu-spark');
    if (cpuSpark) cpuSpark.innerHTML = buildSparklineSvg(state.history.cpu, '#06b6d4', 100);
    const cpuCores = mount.querySelector('#hw-cpu-cores');
    if (cpuCores) cpuCores.innerHTML = renderCoresHtml(cores);
    const cpuSub = mount.querySelector('#hw-cpu-sub');
    if (cpuSub) {
      cpuSub.innerHTML = `
        <span>Load Avg: <strong>${(t.cpu?.loadAvg || [0, 0, 0]).join(' / ')}</strong></span>
        <span>Clock: <strong>${t.cpu?.freqMhz || 0} MHz</strong></span>
      `;
    }

    const tempMetric = mount.querySelector('#hw-temp-metric');
    if (tempMetric) {
      tempMetric.textContent = `${tempC.toFixed(1)}°C`;
      tempMetric.style.color = tempColor;
    }
    const tempSpark = mount.querySelector('#hw-temp-spark');
    if (tempSpark) tempSpark.innerHTML = buildSparklineSvg(state.history.temp, tempColor, 95);
    const tempDetails = mount.querySelector('#hw-temp-details');
    if (tempDetails) tempDetails.innerHTML = renderTempDetailsHtml(t, tempC, tempColor, tempStatusLabel);

    const ramMetric = mount.querySelector('#hw-ram-metric');
    if (ramMetric) ramMetric.textContent = `${Number(t.memory?.usagePercent ?? 0).toFixed(1)}%`;
    const ramSpark = mount.querySelector('#hw-ram-spark');
    if (ramSpark) ramSpark.innerHTML = buildSparklineSvg(state.history.ram, '#10b981', 100);
    const ramDetails = mount.querySelector('#hw-ram-details');
    if (ramDetails) ramDetails.innerHTML = renderRamDetailsHtml(t);

    const disksNet = mount.querySelector('#hw-disks-net');
    if (disksNet) disksNet.innerHTML = renderDisksAndNetHtml(disks, netIfaces);
    return true;
  }

  function renderFullMount() {
    const mount = document.getElementById('hardware-mount');
    if (!mount) return;
    injectStyles();

    const sessionId = getSessionId();
    const t = state.telemetry;
    if (!sessionId) {
      const profiles = Array.isArray(window.PiApp?.state?.profiles) ? window.PiApp.state.profiles : [];
      mount.innerHTML = `
        <div class="empty-connect-shell">
          <div class="empty-connect-card">
            <div class="empty-connect-icon">⚡</div>
            <div class="empty-connect-title">Hardware &amp; GPIO Studio</div>
            <div class="empty-connect-desc">
              Connect a Raspberry Pi or Linux host to stream live CPU, thermal, memory, storage, and interactive 40-pin GPIO status.
            </div>
            <div class="empty-connect-actions">
              ${profiles
                .slice(0, 3)
                .map(
                  (p) => `
                  <button type="button" class="btn btn-emerald" data-hw-quick-connect="${escapeHtml(p.id)}">
                    Connect ${escapeHtml(p.name || p.host)}
                  </button>
                `
                )
                .join('')}
              <button type="button" class="btn btn-primary" id="hw-btn-open-connect">Manage / Scan Devices</button>
            </div>
          </div>
        </div>
      `;
      const connBtn = mount.querySelector('#hw-btn-open-connect');
      if (connBtn) {
        connBtn.addEventListener('click', () => window.PiApp?.openProfilesModal?.(false));
      }
      mount.querySelectorAll('[data-hw-quick-connect]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const pid = btn.getAttribute('data-hw-quick-connect');
          if (pid) window.PiApp?.connectToProfile?.(pid);
        });
      });
      return;
    }

    if (!t) {
      mount.innerHTML = `
        <div class="empty-connect-shell">
          <div class="empty-connect-card">
            <div class="empty-connect-icon">📡</div>
            <div class="empty-connect-title">Reading Hardware Telemetry…</div>
            <div class="empty-connect-desc">Waiting for the first live sample from the connected host.</div>
            <div class="empty-connect-actions">
              <button type="button" class="btn btn-secondary" id="hw-btn-retry-telemetry">↻ Retry Now</button>
            </div>
          </div>
        </div>
      `;
      const retryBtn = mount.querySelector('#hw-btn-retry-telemetry');
      if (retryBtn) retryBtn.addEventListener('click', () => refreshTelemetry());
      return;
    }

    const th = decodeThrottled(t.thermal);
    const tempC = Number(t.thermal?.tempC ?? 0);
    const tempColor = tempC > 70 ? '#ef4444' : tempC >= 55 ? '#f59e0b' : '#10b981';
    const tempStatusLabel = tempC > 70 ? 'HOT (>70°C)' : tempC >= 55 ? 'WARM' : 'COOL';

    const cores = Array.isArray(t.cpu?.cores) ? t.cpu.cores : [];
    const disks = Array.isArray(t.disks) ? t.disks : [];
    const netIfaces = Array.isArray(t.network?.interfaces) ? t.network.interfaces : [];

    const activeSess = window.PiApp?.state?.activeSession || {};
    const resolvedOsType =
      t.osType ||
      activeSess.osType ||
      activeSess.systemInfo?.osType ||
      (/kali/i.test(String(t.hostname || '')) || /kali/i.test(String(t.os || ''))
        ? 'kali-linux'
        : 'raspberry-pi');
    const isKaliOrVm = resolvedOsType === 'kali-linux' || resolvedOsType === 'linux-vm';
    const isKali = resolvedOsType === 'kali-linux';

    const tsObj = t.tailscale || {};
    const tsIface =
      netIfaces.find((i) => i && (i.name === 'tailscale0' || String(i.ip || '').startsWith('100.'))) ||
      null;
    const tsIp = tsObj.ip || tsIface?.ip || activeSess.tailscaleIp || '';
    const tsMagicDns = tsObj.magicDns || activeSess.magicDns || '';
    const tsRelayRaw = String(tsObj.relayMode || 'direct').toLowerCase();
    const isDerpRelay = tsRelayRaw.includes('derp');
    const tsTunnelModeLabel = isDerpRelay
      ? `DERP (${String(tsObj.derpRegion || '').toUpperCase() || 'Relay'})`
      : 'Direct P2P';

    // Build 20 pairs for physical pins 1..40
    const pinPairsHtml = [];
    for (let i = 0; i < 40; i += 2) {
      const oddPin = state.pins[i];
      const evenPin = state.pins[i + 1];
      pinPairsHtml.push(`
        <div class="hw-pin-pair">
          ${renderPinCell(oddPin)}
          ${renderPinCell(evenPin)}
        </div>
      `);
    }

    const filterBuses = ['All', 'GPIO', 'Power/GND', 'I2C', 'SPI', 'UART', 'PWM'];

    mount.innerHTML = `
      <div class="hw-studio-wrap">
        <!-- Scannable System Identity Header -->
        <div class="hw-banner">
          <div class="hw-banner-left">
            <div class="hw-chip-icon">${isKali ? 'KALI' : isKaliOrVm ? 'LINUX' : 'RPi'}</div>
            <div>
              <div class="hw-banner-title">
                <span>${escapeHtml(t.model || t.hostname || activeSess.host || 'Connected Host')}</span>
                <span class="hw-health-pill ${th.healthy ? 'ok' : 'warn'}" id="hw-health-pill">
                  ${th.healthy ? '● Nominal' : '▲ Throttling'}
                </span>
              </div>
              <div class="hw-banner-meta">
                <span>Host: <strong id="hw-id-host">${escapeHtml(t.hostname || activeSess.host || '—')}</strong></span>
                <span>Uptime: <strong id="hw-id-uptime">${formatUptime(t.uptimeSeconds)}</strong></span>
                <span>Clock: <strong id="hw-id-clock">${Number(t.cpu?.freqMhz || 0)} MHz</strong></span>
              </div>
            </div>
          </div>
          <div class="hw-banner-actions">
            <button type="button" class="hw-btn ${state.detailsOpen ? 'hw-btn-primary' : ''}" id="hw-btn-details-toggle">
              ${state.detailsOpen ? '▾ Hide Details' : '▸ Details'}
            </button>
            <button type="button" class="hw-btn ${state.autoStream ? 'hw-btn-emerald' : ''}" id="hw-btn-stream-toggle">
              ${state.autoStream ? '● Live (2s)' : '○ Paused'}
            </button>
            <button type="button" class="hw-btn" id="hw-btn-refresh-now">
              ↻ Refresh
            </button>
          </div>
        </div>

        <!-- Collapsible Details Drawer (collapsed by default) -->
        ${
          state.detailsOpen
            ? `
          <div class="hw-throttle-bar" id="hw-details-drawer" style="flex-direction:column;align-items:stretch;gap:10px;">
            <div class="hw-banner-meta" style="margin-top:0;">
              <span>OS: <strong id="hw-id-os">${escapeHtml(t.os || 'Linux')}</strong></span>
              <span>Kernel: <strong id="hw-id-kernel">${escapeHtml(t.kernel || '—')}</strong></span>
              <span>Governor: <strong>${escapeHtml(t.cpu?.governor || '—')}</strong></span>
              <span>Fan PWM: <strong id="hw-id-fan">${t.thermal?.fanRpm != null ? `${Number(t.thermal.fanRpm)} RPM` : 'N/A'}</strong></span>
              ${
                tsIp
                  ? `<span>Tailscale: <strong>${escapeHtml(tsIp)}</strong>${tsMagicDns ? ` (${escapeHtml(tsMagicDns)})` : ''} • ${escapeHtml(tsTunnelModeLabel)}</span>`
                  : ''
              }
              ${
                isKaliOrVm
                  ? `<span>GPIO Mode: <strong>Virtual Hardware Emulation</strong></span>`
                  : ''
              }
            </div>
            <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;border-top:1px solid #1e293b;padding-top:8px;">
              <div class="hw-throttle-title">
                <span>Throttling Flags (<code>vcgencmd get_throttled</code>):</span>
                <span id="hw-throttle-hex" style="font-family:'JetBrains Mono',Consolas,monospace;padding:2px 8px;border-radius:5px;background:#090d16;color:${th.healthy ? '#10b981' : '#f59e0b'};border:1px solid #1e293b;">
                  ${escapeHtml(th.rawHex)}
                </span>
              </div>
              <div class="hw-throttle-pills" id="hw-throttle-pills">
                ${renderThrottlePillsHtml(th)}
              </div>
            </div>
          </div>
        `
            : ''
        }

        <!-- Section 1: Scannable Telemetry Cards -->
        <div class="hw-telemetry-grid" id="hw-telemetry-cards">
          <!-- CPU Card -->
          <div class="hw-card">
            <div class="hw-card-head">
              <span class="hw-card-title">CPU Load</span>
              <span class="hw-card-metric" id="hw-cpu-metric" style="color:#06b6d4;">${Number(t.cpu?.usagePercent ?? 0).toFixed(1)}%</span>
            </div>
            <div class="hw-sparkline-box" id="hw-cpu-spark">
              ${buildSparklineSvg(state.history.cpu, '#06b6d4', 100)}
            </div>
            <div class="hw-cores-grid" id="hw-cpu-cores" ${cores.length ? '' : 'style="display:none;"'}>
              ${renderCoresHtml(cores)}
            </div>
            <div class="hw-sub-row" id="hw-cpu-sub">
              <span>Load Avg: <strong>${(t.cpu?.loadAvg || [0, 0, 0]).join(' / ')}</strong></span>
              <span>Clock: <strong>${t.cpu?.freqMhz || 0} MHz</strong></span>
            </div>
          </div>

          <!-- SoC Temperature Card -->
          <div class="hw-card">
            <div class="hw-card-head">
              <span class="hw-card-title">SoC Thermal</span>
              <span class="hw-card-metric" id="hw-temp-metric" style="color:${tempColor};">${tempC.toFixed(1)}°C</span>
            </div>
            <div class="hw-sparkline-box" id="hw-temp-spark">
              ${buildSparklineSvg(state.history.temp, tempColor, 95)}
            </div>
            <div id="hw-temp-details" style="display:flex;flex-direction:column;gap:8px;margin-top:2px;">
              ${renderTempDetailsHtml(t, tempC, tempColor, tempStatusLabel)}
            </div>
          </div>

          <!-- Memory & Swap Card -->
          <div class="hw-card">
            <div class="hw-card-head">
              <span class="hw-card-title">Memory &amp; Swap</span>
              <span class="hw-card-metric" id="hw-ram-metric" style="color:#10b981;">${Number(t.memory?.usagePercent ?? 0).toFixed(1)}%</span>
            </div>
            <div class="hw-sparkline-box" id="hw-ram-spark">
              ${buildSparklineSvg(state.history.ram, '#10b981', 100)}
            </div>
            <div id="hw-ram-details" style="display:flex;flex-direction:column;gap:7px;">
              ${renderRamDetailsHtml(t)}
            </div>
          </div>

          <!-- Storage & Network Live Card -->
          <div class="hw-card">
            <div class="hw-card-head">
              <span class="hw-card-title">Storage &amp; Network</span>
              <span style="font-size:11px;color:#34d399;font-weight:700;">Live I/O</span>
            </div>
            <div id="hw-disks-net" style="display:flex;flex-direction:column;gap:8px;">
              ${renderDisksAndNetHtml(disks, netIfaces)}
            </div>
          </div>
        </div>

        <!-- Section 2: Interactive 40-Pin Physical GPIO Header Controller -->
        <div class="hw-gpio-section">
          <div class="hw-gpio-header-bar">
            <div style="font-size:14.5px;font-weight:800;color:#f8fafc;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span>40-Pin GPIO Header</span>
              <span class="hw-gpio-mode-badge ${isKaliOrVm ? 'kali' : 'pi'}" id="hw-gpio-os-badge">
                ${isKaliOrVm ? 'Emulated' : 'Physical J8'}
              </span>
            </div>

            <div class="hw-filter-group" id="hw-gpio-filters">
              ${filterBuses
                .map(
                  (bus) => `
                <button type="button" class="hw-filter-pill ${state.busFilter === bus ? 'active' : ''}" data-bus-filter="${bus}">
                  ${escapeHtml(bus)}
                </button>
              `
                )
                .join('')}
            </div>
          </div>

          <div class="hw-legend-row">
            <span><i class="hw-legend-dot" style="background:#f59e0b;"></i>3.3V</span>
            <span><i class="hw-legend-dot" style="background:#ef4444;"></i>5V</span>
            <span><i class="hw-legend-dot" style="background:#475569;"></i>GND</span>
            <span><i class="hw-legend-dot" style="background:#10b981;"></i>HIGH</span>
            <span><i class="hw-legend-dot" style="background:#f43f5e;"></i>LOW</span>
            <span><i class="hw-legend-dot" style="background:#a855f7;"></i>EEPROM</span>
          </div>

          <div class="hw-gpio-layout">
            <!-- Left: Authentic 40-Pin Dual-Row PCB Header -->
            <div class="hw-board-pcb">
              <div class="hw-board-silk">
                <span>ODD (1..39)</span>
                <span>J8 40-PIN HEADER</span>
                <span>EVEN (2..40)</span>
              </div>
              <div class="hw-pin-rows" id="hw-gpio-pin-grid">
                ${pinPairsHtml.join('')}
              </div>
            </div>

            <!-- Right: Pin Control Inspector + Quick GPIO Utilities -->
            <div style="display:flex;flex-direction:column;gap:12px;">
              <div id="hw-gpio-inspector">
                ${renderSelectedPinInspector()}
              </div>

              <div class="hw-inspector-card" style="gap:10px;">
                <div style="font-size:11px;font-weight:700;color:#94a3b8;text-transform:uppercase;">
                  Utilities
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:8px;">
                  <button type="button" class="hw-btn" id="hw-btn-gpio-refresh">↻ Sync Pins</button>
                  <button type="button" class="hw-btn" id="hw-btn-all-low">⬇ All LOW</button>
                  <button type="button" class="hw-btn" id="hw-btn-run-pinout">🖥 pinout</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    bindEvents(mount);
  }

  function bindEvents(mount) {
    const detailsBtn = mount.querySelector('#hw-btn-details-toggle');
    if (detailsBtn) {
      detailsBtn.addEventListener('click', () => {
        state.detailsOpen = !state.detailsOpen;
        renderFullMount();
      });
    }

    const streamBtn = mount.querySelector('#hw-btn-stream-toggle');
    if (streamBtn) {
      streamBtn.addEventListener('click', () => {
        state.autoStream = !state.autoStream;
        if (state.autoStream) {
          subscribeTelemetryWs();
          refreshTelemetry();
        }
        renderFullMount();
      });
    }

    const refreshBtn = mount.querySelector('#hw-btn-refresh-now');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', async () => {
        await Promise.all([refreshTelemetry(), refreshGpio()]);
        showToast('Telemetry and GPIO refreshed', 'success');
      });
    }

    const filterBtns = mount.querySelectorAll('[data-bus-filter]');
    filterBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.busFilter = btn.getAttribute('data-bus-filter') || 'All';
        renderFullMount();
      });
    });

    const pinCells = mount.querySelectorAll('.hw-pin-cell[data-pin]');
    pinCells.forEach((cell) => {
      cell.addEventListener('click', (e) => {
        const pinNum = Number(cell.getAttribute('data-pin'));
        const pinObj = state.pins.find((p) => p.pin === pinNum);
        state.selectedPinNumber = pinNum;
        // If user double-clicks or holds Alt on a controllable GPIO pin, toggle its value immediately
        if (pinObj && pinObj.type === 'gpio' && e.altKey) {
          updateGpioPin(pinObj.bcm, {
            mode: 'OUT',
            value: pinObj.value ? 0 : 1,
            pull: pinObj.pull
          });
          return;
        }
        renderFullMount();
      });
    });

    const actionBtns = mount.querySelectorAll('[data-gpio-action]');
    actionBtns.forEach((btn) => {
      btn.addEventListener('click', async () => {
        const action = btn.getAttribute('data-gpio-action');
        const bcm = Number(btn.getAttribute('data-bcm'));
        const val = btn.getAttribute('data-val');
        const pinObj = state.pins.find((p) => p.bcm === bcm);
        if (!pinObj) return;

        let nextMode = pinObj.mode === 'OUT' ? 'OUT' : 'IN';
        let nextValue = Number(pinObj.value) ? 1 : 0;
        let nextPull = pinObj.pull || 'NONE';

        if (action === 'mode') {
          nextMode = val;
        } else if (action === 'value') {
          nextMode = 'OUT';
          nextValue = Number(val);
        } else if (action === 'pull') {
          nextPull = val;
        } else if (action === 'toggle') {
          nextMode = 'OUT';
          nextValue = nextValue ? 0 : 1;
        }

        await updateGpioPin(bcm, { mode: nextMode, value: nextValue, pull: nextPull });
      });
    });

    const syncGpioBtn = mount.querySelector('#hw-btn-gpio-refresh');
    if (syncGpioBtn) {
      syncGpioBtn.addEventListener('click', () => refreshGpio());
    }

    const allLowBtn = mount.querySelector('#hw-btn-all-low');
    if (allLowBtn) {
      allLowBtn.addEventListener('click', async () => {
        const activeHighs = state.pins.filter((p) => p.type === 'gpio' && p.value === 1);
        for (const p of activeHighs) {
          await updateGpioPin(p.bcm, { mode: p.mode, value: 0, pull: p.pull }, true);
        }
        showToast('All active GPIO outputs pulled LOW (0V)', 'info');
        renderFullMount();
      });
    }

    const pinoutBtn = mount.querySelector('#hw-btn-run-pinout');
    if (pinoutBtn) {
      pinoutBtn.addEventListener('click', () => {
        if (window.PiApp && typeof window.PiApp.switchView === 'function') {
          window.PiApp.switchView('terminal');
        }
        if (window.PiTerminal && typeof window.PiTerminal.runCommandInTerminal === 'function') {
          window.PiTerminal.runCommandInTerminal('pinout');
        }
      });
    }
  }

  async function updateGpioPin(bcm, { mode, value, pull }, silent = false) {
    state.savingBcm = bcm;
    // Optimistic update
    const target = state.pins.find((p) => p.bcm === Number(bcm));
    if (target) {
      target.mode = mode;
      target.value = Number(value);
      target.pull = pull;
    }
    renderFullMount();

    try {
      const sessionId = getSessionId();
      const res = await apiCall('/api/gpio', {
        method: 'POST',
        body: { sessionId, bcm: Number(bcm), mode, value: Number(value), pull }
      });
      const updatedPins = res?.pins || res?.header || res?.gpio || (Array.isArray(res) ? res : null);
      if (updatedPins) {
        mergeGpioPins(updatedPins);
      } else if (res?.pin && typeof res.pin === 'object') {
        mergeGpioPins([res.pin]);
      }
      if (!silent) {
        showToast(`GPIO ${bcm} set to ${mode} (${value ? 'HIGH 3.3V' : 'LOW 0V'}, Pull: ${pull})`, 'success');
      }
    } catch (err) {
      showToast(`Failed to update GPIO ${bcm}: ${err.message}`, 'error');
    } finally {
      state.savingBcm = null;
      renderFullMount();
    }
  }

  function renderTelemetryUpdate(rawPayload) {
    const t = unwrapTelemetry(rawPayload);
    if (!t) return;
    const isDuplicateTick = t.timestamp && state.telemetry && state.telemetry.timestamp === t.timestamp;
    state.telemetry = t;
    if (window.PiApp && window.PiApp.state) {
      window.PiApp.state.telemetry = t;
    }

    if (!isDuplicateTick) {
      state.history.cpu.push(Number(t.cpu?.usagePercent ?? 0));
      if (state.history.cpu.length > HISTORY_MAX) state.history.cpu.shift();

      state.history.temp.push(Number(t.thermal?.tempC ?? 0));
      if (state.history.temp.length > HISTORY_MAX) state.history.temp.shift();

      state.history.ram.push(Number(t.memory?.usagePercent ?? 0));
      if (state.history.ram.length > HISTORY_MAX) state.history.ram.shift();
    }

    updateHeaderPills(t);

    const mount = document.getElementById('hardware-mount');
    const isHardwareView = !window.PiApp?.state?.activeView || window.PiApp.state.activeView === 'hardware';
    if (mount && isHardwareView) {
      // Patch telemetry DOM in-place so GPIO clicks and scroll position are never disrupted
      if (!patchTelemetryDom(t)) {
        renderFullMount();
      }
    }
  }

  async function refreshTelemetry() {
    const sessionId = getSessionId();
    if (!sessionId) {
      state.telemetry = null;
      renderFullMount();
      return null;
    }
    try {
      const query = `?sessionId=${encodeURIComponent(sessionId)}`;
      const res = await apiCall(`/api/telemetry${query}`);
      renderTelemetryUpdate(res);
      return state.telemetry;
    } catch (err) {
      const mount = document.getElementById('hardware-mount');
      if (mount && !mount.innerHTML.trim()) {
        renderFullMount();
      }
      return null;
    }
  }

  async function refreshGpio() {
    const sessionId = getSessionId();
    if (!sessionId) {
      renderFullMount();
      return state.pins;
    }
    try {
      const query = `?sessionId=${encodeURIComponent(sessionId)}`;
      const res = await apiCall(`/api/gpio${query}`);
      const list = res?.pins || res?.header || res?.gpio || res?.data || (Array.isArray(res) ? res : null);
      if (list) {
        mergeGpioPins(list);
      }
      renderFullMount();
      return state.pins;
    } catch (err) {
      renderFullMount();
      return state.pins;
    }
  }

  function subscribeTelemetryWs() {
    const sessionId = getSessionId();
    if (!sessionId) {
      state.subscribedSessionId = null;
      return;
    }
    const msg = {
      type: 'telemetry:subscribe',
      sessionId,
      intervalMs: 2000
    };
    try {
      if (window.PiApp && typeof window.PiApp.sendWs === 'function') {
        window.PiApp.sendWs(msg);
        state.subscribedSessionId = sessionId;
        return;
      }
      const ws = window.PiApp?.state?.ws || window.PiApp?.ws;
      if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify(msg));
        state.subscribedSessionId = sessionId;
      }
    } catch (_) {
      // Ignore WS send errors before socket opens
    }
  }

  function init() {
    injectStyles();
    renderFullMount();

    if (!state.initialized) {
      state.initialized = true;

      if (window.PiApp && typeof window.PiApp.onWs === 'function') {
        window.PiApp.onWs('telemetry:update', (msg) => {
          if (!state.autoStream || !getSessionId()) return;
          renderTelemetryUpdate(msg?.data || msg?.telemetry || msg);
        });
      }

      window.addEventListener('pipulse:session-changed', (e) => {
        const sess = e && e.detail;
        if (!sess) {
          state.telemetry = null;
          state.history = { cpu: [], temp: [], ram: [] };
          state.subscribedSessionId = null;
          renderFullMount();
        } else {
          state.telemetry = null;
          state.history = { cpu: [], temp: [], ram: [] };
          subscribeTelemetryWs();
          if (window.PiApp?.state?.activeView === 'hardware') {
            refreshTelemetry();
            refreshGpio();
          }
        }
      });

      // Periodic check to ensure WS subscription stays active and fallback poll if needed
      if (state.pollTimer) clearInterval(state.pollTimer);
      state.pollTimer = setInterval(() => {
        const currentSession = getSessionId();
        if (!state.autoStream || !currentSession) return;
        if (state.subscribedSessionId !== currentSession) {
          subscribeTelemetryWs();
        }
        const ws = window.PiApp?.state?.ws || window.PiApp?.ws;
        if (!ws || ws.readyState !== 1) {
          refreshTelemetry();
        }
      }, 3000);
    }

    if (getSessionId()) {
      subscribeTelemetryWs();
      refreshTelemetry();
      refreshGpio();
    }
  }

  window.PiHardware = {
    init,
    refreshTelemetry,
    refreshGpio,
    renderTelemetryUpdate,
    refreshAll: async function () {
      await Promise.all([refreshTelemetry(), refreshGpio()]);
    }
  };
})();
