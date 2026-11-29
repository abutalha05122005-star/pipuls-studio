const os = require('os');
const sshManagerMod = require('./ssh-manager');
const sshManager = sshManagerMod.sshManager || sshManagerMod;
const lanScannerMod = require('./lan-scanner');

// ============================================================================
// 0. SECURITY VALIDATION & SHELL ARGUMENT ESCAPING
// ============================================================================

const SHELL_METACHAR_REGEX = /[;&|`$()<>\r\n\0]/;

function escapeShellArg(val) {
  const str = String(val ?? '');
  if (str.includes('\0')) {
    throw new Error('Null byte not permitted in shell argument');
  }
  return `'${str.replace(/'/g, "'\\''")}'`;
}

function assertSafeIdentifier(val, name = 'identifier', regex = /^[a-zA-Z0-9._@-]{1,128}$/) {
  if (val === undefined || val === null) {
    throw new Error(`Invalid or unsafe ${name}`);
  }
  const str = String(val);
  if (!str || SHELL_METACHAR_REGEX.test(str) || !regex.test(str)) {
    throw new Error(`Invalid or unsafe ${name}`);
  }
  return str;
}

// Physical 40-Pin Raspberry Pi J8 Header Layout (Pin 1..40)
const BASE_40_PIN_HEADER = [
  { pin: 1, name: '3.3V Power', type: 'power3v3', bcm: null, fnLabel: 'DC 3.3V' },
  { pin: 2, name: '5V Power', type: 'power5v', bcm: null, fnLabel: 'DC 5V' },
  { pin: 3, name: 'GPIO 2', type: 'gpio', bcm: 2, fnLabel: 'I2C1 SDA' },
  { pin: 4, name: '5V Power', type: 'power5v', bcm: null, fnLabel: 'DC 5V' },
  { pin: 5, name: 'GPIO 3', type: 'gpio', bcm: 3, fnLabel: 'I2C1 SCL' },
  { pin: 6, name: 'GND', type: 'gnd', bcm: null, fnLabel: 'Ground' },
  { pin: 7, name: 'GPIO 4', type: 'gpio', bcm: 4, fnLabel: 'GPCLK0 / 1-Wire' },
  { pin: 8, name: 'GPIO 14', type: 'gpio', bcm: 14, fnLabel: 'UART TX' },
  { pin: 9, name: 'GND', type: 'gnd', bcm: null, fnLabel: 'Ground' },
  { pin: 10, name: 'GPIO 15', type: 'gpio', bcm: 15, fnLabel: 'UART RX' },
  { pin: 11, name: 'GPIO 17', type: 'gpio', bcm: 17, fnLabel: 'SPI1 CE1' },
  { pin: 12, name: 'GPIO 18', type: 'gpio', bcm: 18, fnLabel: 'PWM0 / PCM CLK' },
  { pin: 13, name: 'GPIO 27', type: 'gpio', bcm: 27, fnLabel: 'GEN2' },
  { pin: 14, name: 'GND', type: 'gnd', bcm: null, fnLabel: 'Ground' },
  { pin: 15, name: 'GPIO 22', type: 'gpio', bcm: 22, fnLabel: 'GEN3' },
  { pin: 16, name: 'GPIO 23', type: 'gpio', bcm: 23, fnLabel: 'GEN4' },
  { pin: 17, name: '3.3V Power', type: 'power3v3', bcm: null, fnLabel: 'DC 3.3V' },
  { pin: 18, name: 'GPIO 24', type: 'gpio', bcm: 24, fnLabel: 'GEN5' },
  { pin: 19, name: 'GPIO 10', type: 'gpio', bcm: 10, fnLabel: 'SPI0 MOSI' },
  { pin: 20, name: 'GND', type: 'gnd', bcm: null, fnLabel: 'Ground' },
  { pin: 21, name: 'GPIO 9', type: 'gpio', bcm: 9, fnLabel: 'SPI0 MISO' },
  { pin: 22, name: 'GPIO 25', type: 'gpio', bcm: 25, fnLabel: 'GEN6' },
  { pin: 23, name: 'GPIO 11', type: 'gpio', bcm: 11, fnLabel: 'SPI0 SCLK' },
  { pin: 24, name: 'GPIO 8', type: 'gpio', bcm: 8, fnLabel: 'SPI0 CE0' },
  { pin: 25, name: 'GND', type: 'gnd', bcm: null, fnLabel: 'Ground' },
  { pin: 26, name: 'GPIO 7', type: 'gpio', bcm: 7, fnLabel: 'SPI0 CE1' },
  { pin: 27, name: 'ID_SD', type: 'eeprom', bcm: 0, fnLabel: 'I2C0 EEPROM SDA' },
  { pin: 28, name: 'ID_SC', type: 'eeprom', bcm: 1, fnLabel: 'I2C0 EEPROM SCL' },
  { pin: 29, name: 'GPIO 5', type: 'gpio', bcm: 5, fnLabel: 'GPCLK1' },
  { pin: 30, name: 'GND', type: 'gnd', bcm: null, fnLabel: 'Ground' },
  { pin: 31, name: 'GPIO 6', type: 'gpio', bcm: 6, fnLabel: 'GPCLK2' },
  { pin: 32, name: 'GPIO 12', type: 'gpio', bcm: 12, fnLabel: 'PWM0' },
  { pin: 33, name: 'GPIO 13', type: 'gpio', bcm: 13, fnLabel: 'PWM1' },
  { pin: 34, name: 'GND', type: 'gnd', bcm: null, fnLabel: 'Ground' },
  { pin: 35, name: 'GPIO 19', type: 'gpio', bcm: 19, fnLabel: 'SPI1 MISO / PCM FS' },
  { pin: 36, name: 'GPIO 16', type: 'gpio', bcm: 16, fnLabel: 'SPI1 CE2' },
  { pin: 37, name: 'GPIO 26', type: 'gpio', bcm: 26, fnLabel: 'GEN7' },
  { pin: 38, name: 'GPIO 20', type: 'gpio', bcm: 20, fnLabel: 'SPI1 MOSI / PCM DIN' },
  { pin: 39, name: 'GND', type: 'gnd', bcm: null, fnLabel: 'Ground' },
  { pin: 40, name: 'GPIO 21', type: 'gpio', bcm: 21, fnLabel: 'SPI1 SCLK / PCM DOUT' }
];

const RASPI_CONFIG_META = [
  { key: 'ssh', label: 'SSH Server (OpenSSH)', category: 'Interfaces', description: 'Enable remote command-line and SFTP access over port 22' },
  { key: 'i2c', label: 'I2C Bus Interface (ARM I2C1)', category: 'Interfaces', description: 'Enable /dev/i2c-1 on GPIO 2 (SDA) and GPIO 3 (SCL)' },
  { key: 'spi', label: 'SPI Bus Interface (SPI0)', category: 'Interfaces', description: 'Enable high-speed SPI master bus on GPIO 7-11' },
  { key: 'serial', label: 'UART Serial Port (/dev/ttyAMA0)', category: 'Interfaces', description: 'Enable hardware UART TX/RX on GPIO 14 and GPIO 15' },
  { key: 'onewire', label: '1-Wire Interface (w1-gpio)', category: 'Interfaces', description: 'Enable Dallas 1-Wire bus protocol (e.g. DS18B20 sensors) on GPIO 4' },
  { key: 'camera', label: 'CSI Camera / Libcamera', category: 'Hardware', description: 'Enable MIPI CSI-2 camera stack and libcamera-apps' },
  { key: 'vnc', label: 'RealVNC / WayVNC Desktop Server', category: 'Remote', description: 'Enable remote graphical desktop sharing on port 5900' },
  { key: 'fan', label: 'Active Cooler PWM Fan Control', category: 'Thermal', description: 'Enable automatic RP1 PWM thermal fan curve management' }
];

// In-memory mock state used strictly when PIPULSE_TEST_MODE === '1'
const localFallbackState = {
  startedAt: Date.now() - 145230 * 1000,
  lastCommandAt: 0,
  gpio: {},
  processes: null,
  services: null,
  crontab: null,
  raspiConfig: null
};

function isTestMode() {
  return process.env.PIPULSE_TEST_MODE === '1';
}

function noSessionError(msg = 'No active SSH session. Connect to a device first.') {
  const err = new Error(msg);
  err.statusCode = 400;
  err.code = 'NO_SESSION';
  return err;
}

function resolveSession(sessionId) {
  if (!sshManager || typeof sshManager.getSession !== 'function') return null;
  return sshManager.getSession(sessionId);
}

function getEffectiveDemoState(sessionId) {
  if (!isTestMode()) return null;
  const session = resolveSession(sessionId);
  if (!session || session.mode !== 'demo') return null;
  const sid = session.sessionId || session.id;
  const ds =
    sshManager && typeof sshManager.getDemoState === 'function'
      ? sshManager.getDemoState(sid)
      : null;
  return ds || localFallbackState;
}

function isRealSsh(sessionId) {
  const session = resolveSession(sessionId);
  return Boolean(session && session.mode === 'ssh');
}

function notifyCommandSpike(sessionId) {
  const ds = getEffectiveDemoState(sessionId);
  if (ds) ds.lastCommandAt = Date.now();
}

function getSessionTargetMeta(sessionId) {
  const session = resolveSession(sessionId);
  const ds = getEffectiveDemoState(sessionId);
  const sys = (session && session.systemInfo) || {};
  const explicitSid = String(sessionId || '');
  const sessionMatchesExplicit =
    !explicitSid ||
    (session && (session.sessionId === explicitSid || session.profileId === explicitSid || session.id === explicitSid));
  const effSession = sessionMatchesExplicit ? session : null;
  const effSys = sessionMatchesExplicit ? sys : {};
  const effDs = sessionMatchesExplicit ? ds : null;

  const isDemoMode = Boolean(isTestMode() && effSession && effSession.mode === 'demo');
  const rawSid = `${explicitSid} ${(effSession && (effSession.sessionId || effSession.profileId || effSession.id)) || ''}`;
  const host = String((effSession && effSession.host) || '');
  const username = String((effSession && effSession.username) || (effDs && effDs.username) || '');

  const isKali = Boolean(
    (effSession && effSession.osType === 'kali-linux') ||
      effSys.osType === 'kali-linux' ||
      (effDs && effDs.osType === 'kali-linux') ||
      username === 'kali' ||
      /kali/i.test(host) ||
      (isDemoMode && (explicitSid.includes('kali') || rawSid.includes('kali') || host === '100.104.28.64'))
  );

  const osType = isKali
    ? 'kali-linux'
    : (effSession && effSession.osType) ||
      effSys.osType ||
      (effDs && effDs.osType) ||
      'raspberry-pi';

  const isTailscaleHost =
    host.startsWith('100.') ||
    host.endsWith('.ts.net') ||
    (effSession && effSession.connectionVia === 'tailscale') ||
    effSys.connectionVia === 'tailscale' ||
    (effSession && effSession.authType === 'tailscale-ssh');

  const connectionVia = isTailscaleHost
    ? 'tailscale'
    : (effSession && effSession.connectionVia) || effSys.connectionVia || 'lan';

  const tsSelf = (effDs && effDs.tailscale && (effDs.tailscale.self || effDs.tailscale)) || {};
  const tailscaleIp =
    tsSelf.ip ||
    (effSession && effSession.tailscaleIp) ||
    effSys.tailscaleIp ||
    (host.startsWith('100.') ? host : isDemoMode ? (isKali ? '100.104.28.64' : '100.88.14.12') : '');

  const hostname =
    tsSelf.hostname ||
    effSys.hostname ||
    (effDs && effDs.hostname) ||
    host ||
    (isDemoMode ? (isKali ? 'kali-vm' : 'raspberrypi') : '');

  const magicDns =
    tsSelf.magicDns ||
    (effSession && effSession.magicDns) ||
    effSys.magicDns ||
    (host.endsWith('.ts.net') ? host : isDemoMode ? (isKali ? 'kali-vm.tailnet.ts.net' : 'raspberrypi-5.tailnet.ts.net') : '');

  const relayMode = tsSelf.relayMode || (tailscaleIp ? 'direct' : 'none');
  const derpRegion = tsSelf.derpRegion || '';
  const sshEnabled =
    effDs && effDs.tailscale && typeof effDs.tailscale.sshEnabled === 'boolean'
      ? effDs.tailscale.sshEnabled
      : typeof tsSelf.sshEnabled === 'boolean'
      ? tsSelf.sshEnabled
      : false;

  return {
    session: effSession || session,
    ds: effDs,
    isKali,
    osType,
    connectionVia,
    hostname,
    tailscaleIp,
    ipv6: tsSelf.ipv6 || '',
    magicDns,
    tailnet: tsSelf.tailnet || '',
    relayMode,
    derpRegion,
    sshEnabled,
    version: tsSelf.version || ''
  };
}

// Per-session live telemetry delta caches (for real per-core CPU & interface KB/s on real Pi)
const prevCpuBySession = new Map();
const prevNetBySession = new Map();

function clearSessionCaches(sessionId) {
  if (!sessionId) return;
  prevCpuBySession.delete(sessionId);
  prevNetBySession.delete(sessionId);
}

// ============================================================================
// 1. LIVE TELEMETRY
// ============================================================================

async function getTelemetry(sessionId) {
  const meta = getSessionTargetMeta(sessionId);
  const resolvedSid = (meta.session && (meta.session.sessionId || meta.session.id)) || sessionId;

  if (isRealSsh(sessionId)) {
    const cmd = [
      'echo "===HOSTNAME==="; hostname 2>/dev/null || true',
      'echo "===MODEL==="; (tr -d "\\0" </proc/device-tree/model 2>/dev/null || cat /sys/devices/virtual/dmi/id/product_name 2>/dev/null || uname -n); echo ""',
      'echo "===OS==="; (grep PRETTY_NAME /etc/os-release 2>/dev/null | cut -d= -f2 | tr -d \\" || uname -o)',
      'echo "===KERNEL==="; uname -r',
      'echo "===UPTIME==="; cat /proc/uptime 2>/dev/null',
      'echo "===LOADAVG==="; cat /proc/loadavg 2>/dev/null',
      'echo "===CORES==="; (nproc 2>/dev/null || grep -c ^processor /proc/cpuinfo 2>/dev/null || echo 4)',
      'echo "===PROCSTAT==="; grep "^cpu" /proc/stat 2>/dev/null || true',
      'echo "===TEMP==="; (vcgencmd measure_temp 2>/dev/null || cat /sys/class/thermal/thermal_zone0/temp 2>/dev/null || echo "")',
      'echo "===THROTTLED==="; (vcgencmd get_throttled 2>/dev/null || echo "throttled=0x0")',
      'echo "===FAN==="; (cat /sys/devices/platform/cooling_fan/hwmon/*/fan1_input 2>/dev/null || cat /sys/class/hwmon/hwmon*/fan1_input 2>/dev/null | head -n 1 || echo "")',
      'echo "===FREQ==="; (vcgencmd measure_clock arm 2>/dev/null || cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq 2>/dev/null || echo "0")',
      'echo "===GOV==="; (cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor 2>/dev/null || echo "unknown")',
      'echo "===FREE==="; free -m 2>/dev/null',
      'echo "===DF==="; (df -BM -T / /boot/firmware /boot 2>/dev/null || df -BM -T / 2>/dev/null)',
      'echo "===NET==="; ip -br addr 2>/dev/null',
      'echo "===NETDEV==="; cat /proc/net/dev 2>/dev/null || true',
      'echo "===WIFI==="; (iw dev wlan0 link 2>/dev/null | grep -i signal | head -n 1 || awk "NR==3{print \\"signal: \\" int(\\$4)}" /proc/net/wireless 2>/dev/null || true)',
      'echo "===TSIP==="; (tailscale ip -4 2>/dev/null || true)'
    ].join('; ');

    const res = await sshManager.execCommand(sessionId, cmd);
    return parseRealTelemetry(res.stdout || '', meta, resolvedSid);
  }

  const ds = meta.ds;
  if (!isTestMode() || !ds) {
    throw noSessionError();
  }
  const now = Date.now();
  const recentCmdBoost = ds && ds.lastCommandAt && now - ds.lastCommandAt < 6000 ? 18 : 0;
  const phase = now / 4000;

  const c0 = Math.min(99, Math.max(4, Math.round(24 + Math.sin(phase) * 9 + recentCmdBoost + (Math.random() * 4 - 2))));
  const c1 = Math.min(99, Math.max(3, Math.round(18 + Math.cos(phase * 1.3) * 7 + recentCmdBoost + (Math.random() * 4 - 2))));
  const c2 = Math.min(99, Math.max(5, Math.round(29 + Math.sin(phase * 0.8 + 1) * 10 + recentCmdBoost + (Math.random() * 4 - 2))));
  const c3 = Math.min(99, Math.max(4, Math.round(21 + Math.cos(phase * 1.1 + 2) * 8 + recentCmdBoost + (Math.random() * 4 - 2))));
  const usagePercent = Number(((c0 + c1 + c2 + c3) / 4).toFixed(1));

  const tempC = Number(((meta.isKali ? 42.0 : 47.5) + Math.sin(phase * 0.5) * 2.4 + (recentCmdBoost > 0 ? 2.1 : 0) + (Math.random() * 0.6 - 0.3)).toFixed(1));
  const fanRpm = tempC > 50 ? 2150 : 1850 + Math.round(Math.sin(phase) * 60);

  const totalMb = 8192;
  const usedMb = (meta.isKali ? 2180 : 1840) + Math.round(Math.sin(phase * 0.4) * 35);
  const cachedMb = 2142;
  const freeMb = totalMb - usedMb - cachedMb;
  const memPercent = Number(((usedMb / totalMb) * 100).toFixed(1));

  const uptimeSeconds = 145230 + Math.floor((now % 3600000) / 1000);

  const tailscaleSummary = {
    enabled: true,
    ip: meta.tailscaleIp,
    magicDns: meta.magicDns,
    relayMode: meta.relayMode,
    derpRegion: meta.derpRegion,
    sshEnabled: meta.sshEnabled,
    tailnet: meta.tailnet
  };

  if (meta.isKali) {
    return {
      timestamp: now,
      hostname: 'kali-vm',
      model: 'Kali Linux Rolling VM (Tailscale Mesh)',
      os: 'Kali GNU/Linux Rolling 2026.1 x86_64',
      kernel: '6.8.11-amd64',
      osType: 'kali-linux',
      connectionVia: meta.connectionVia,
      tailscale: tailscaleSummary,
      uptimeSeconds,
      cpu: {
        usagePercent,
        cores: [c0, c1, c2, c3],
        freqMhz: usagePercent > 30 ? 3200 : 2400,
        governor: 'performance',
        loadAvg: [
          Number((0.42 + (usagePercent / 100) * 0.45).toFixed(2)),
          0.41,
          0.35
        ]
      },
      thermal: {
        tempC,
        throttledHex: '0x0',
        underVoltage: false,
        freqCapped: false,
        throttledNow: false,
        softTempLimit: false,
        fanRpm
      },
      memory: {
        totalMb,
        usedMb,
        freeMb,
        cachedMb,
        swapTotalMb: 4096,
        swapUsedMb: 24,
        usagePercent: memPercent
      },
      disks: [
        {
          mount: '/',
          device: '/dev/sda1',
          totalGb: 80.0,
          usedGb: 26.4,
          usagePercent: 33.0,
          fstype: 'ext4'
        }
      ],
      network: {
        interfaces: [
          {
            name: 'tailscale0',
            ip: meta.tailscaleIp || '100.104.28.64',
            mac: 'ts-wireguard-mesh',
            rxKbps: Number((186.4 + Math.sin(phase * 1.6) * 52).toFixed(1)),
            txKbps: Number((64.2 + Math.cos(phase * 1.3) * 22).toFixed(1))
          },
          {
            name: 'eth0',
            ip: '192.168.122.45',
            mac: '52:54:00:8a:22:64',
            rxKbps: Number((118.2 + Math.sin(phase * 1.4) * 35).toFixed(1)),
            txKbps: Number((29.5 + Math.cos(phase * 1.2) * 12).toFixed(1))
          },
          {
            name: 'tun0',
            ip: '10.10.14.8',
            mac: 'tun-netsec-lab',
            rxKbps: Number((42.0 + Math.abs(Math.sin(phase)) * 18).toFixed(1)),
            txKbps: Number((19.5 + Math.abs(Math.cos(phase)) * 9).toFixed(1))
          }
        ]
      }
    };
  }

  return {
    timestamp: now,
    hostname: (ds && ds.hostname) || 'raspberrypi',
    model: 'Raspberry Pi 5 Model B Rev 1.0',
    os: 'Debian GNU/Linux 12 (bookworm) 64-bit',
    kernel: '6.6.31+rpt-rpi-2712',
    osType: meta.osType,
    connectionVia: meta.connectionVia,
    tailscale: tailscaleSummary,
    uptimeSeconds,
    cpu: {
      usagePercent,
      cores: [c0, c1, c2, c3],
      freqMhz: usagePercent > 30 ? 2400 : 1800,
      governor: 'ondemand',
      loadAvg: [
        Number((0.38 + (usagePercent / 100) * 0.4).toFixed(2)),
        0.38,
        0.31
      ]
    },
    thermal: {
      tempC,
      throttledHex: '0x0',
      underVoltage: false,
      freqCapped: false,
      throttledNow: false,
      softTempLimit: false,
      fanRpm
    },
    memory: {
      totalMb,
      usedMb,
      freeMb,
      cachedMb,
      swapTotalMb: 2048,
      swapUsedMb: 12,
      usagePercent: memPercent
    },
    disks: [
      {
        mount: '/',
        device: '/dev/mmcblk0p2',
        totalGb: 58.4,
        usedGb: 14.2,
        usagePercent: 24.3,
        fstype: 'ext4'
      },
      {
        mount: '/boot/firmware',
        device: '/dev/mmcblk0p1',
        totalGb: 0.5,
        usedGb: 0.08,
        usagePercent: 16.0,
        fstype: 'vfat'
      }
    ],
    network: {
      interfaces: [
        {
          name: 'eth0',
          ip: '192.168.1.100',
          mac: '2c:cf:67:4a:11:09',
          rxKbps: Number((142.4 + Math.sin(phase * 1.7) * 45).toFixed(1)),
          txKbps: Number((38.1 + Math.cos(phase * 1.4) * 14).toFixed(1))
        },
        {
          name: 'wlan0',
          ip: '192.168.1.105',
          signalDbm: -52,
          rxKbps: Number((24.0 + Math.abs(Math.sin(phase)) * 12).toFixed(1)),
          txKbps: Number((8.5 + Math.abs(Math.cos(phase)) * 6).toFixed(1))
        },
        {
          name: 'tailscale0',
          ip: meta.tailscaleIp || '100.88.14.12',
          mac: 'ts-wireguard-mesh',
          rxKbps: Number((54.2 + Math.abs(Math.sin(phase * 1.2)) * 20).toFixed(1)),
          txKbps: Number((18.4 + Math.abs(Math.cos(phase * 1.1)) * 9).toFixed(1))
        }
      ]
    }
  };
}

function parseRealTelemetry(stdout, meta = {}, sessionKey = '') {
  const sections = {};
  let currentKey = null;
  for (const line of String(stdout).split(/\r?\n/)) {
    const m = line.match(/^===([A-Z]+)===$/);
    if (m) {
      currentKey = m[1];
      sections[currentKey] = [];
    } else if (currentKey) {
      sections[currentKey].push(line);
    }
  }

  const now = Date.now();
  const getFirst = (k, def = '') => ((sections[k] && sections[k].find((l) => l.trim()) && sections[k].find((l) => l.trim()).trim()) || def);
  const hostname = getFirst('HOSTNAME', meta.hostname || 'linux');
  const osName = getFirst('OS', 'Linux');
  const detectedKali = meta.isKali || /kali/i.test(osName) || /kali/i.test(hostname);
  const osType = detectedKali ? 'kali-linux' : /raspbian|raspberry/i.test(osName) ? 'raspberry-pi' : meta.osType || 'linux-vm';
  const model = getFirst('MODEL', hostname).replace(/\0/g, '');
  const kernel = getFirst('KERNEL', '');
  const uptimeSeconds = Math.floor(parseFloat((getFirst('UPTIME', '0 0').split(/\s+/)[0])) || 0);

  const numCores = Math.max(1, Math.min(64, parseInt(getFirst('CORES', '4'), 10) || 4));
  const loadParts = getFirst('LOADAVG', '0 0 0').split(/\s+/);
  const loadAvg = [
    parseFloat(loadParts[0]) || 0,
    parseFloat(loadParts[1]) || 0,
    parseFloat(loadParts[2]) || 0
  ];

  // Parse true overall & per-core CPU from /proc/stat delta
  const currCpuSnap = {};
  for (const rawLine of sections.PROCSTAT || []) {
    const parts = rawLine.trim().split(/\s+/);
    if (!parts[0] || !/^cpu\d*$/.test(parts[0])) continue;
    const vals = parts.slice(1).map((n) => parseInt(n, 10) || 0);
    const idle = (vals[3] || 0) + (vals[4] || 0);
    const total = vals.reduce((acc, v) => acc + v, 0);
    currCpuSnap[parts[0]] = { idle, total };
  }

  const prevCpuSnap = sessionKey ? prevCpuBySession.get(sessionKey) : null;
  if (sessionKey && Object.keys(currCpuSnap).length > 0) {
    prevCpuBySession.set(sessionKey, currCpuSnap);
  }

  const calcCpuPct = (key) => {
    const cur = currCpuSnap[key];
    const prev = prevCpuSnap && prevCpuSnap[key];
    if (!cur || !prev) return null;
    const dTotal = cur.total - prev.total;
    const dIdle = cur.idle - prev.idle;
    if (dTotal <= 0) return 0;
    return Math.max(0, Math.min(100, Number((((dTotal - dIdle) / dTotal) * 100).toFixed(1))));
  };

  let cpuUsage = calcCpuPct('cpu');
  if (cpuUsage === null) {
    cpuUsage = Math.min(100, Number(((loadAvg[0] / numCores) * 100).toFixed(1)));
  }

  const coresArray = [];
  const coreKeys = Object.keys(currCpuSnap)
    .filter((k) => /^cpu\d+$/.test(k))
    .sort((a, b) => Number(a.slice(3)) - Number(b.slice(3)))
    .slice(0, 8);
  if (coreKeys.length > 0) {
    for (const ck of coreKeys) {
      const pct = calcCpuPct(ck);
      coresArray.push(pct !== null ? Math.round(pct) : Math.round(cpuUsage));
    }
  } else {
    for (let i = 0; i < Math.min(8, numCores); i++) {
      coresArray.push(Math.round(cpuUsage));
    }
  }

  const freqRaw = getFirst('FREQ', '0');
  let freqMhz = 0;
  const freqMatch = freqRaw.match(/(\d+)\s*$/);
  if (freqMatch) {
    const rawVal = parseInt(freqMatch[1], 10);
    if (rawVal > 10000000) {
      freqMhz = Math.round(rawVal / 1000000);
    } else if (rawVal > 1000) {
      freqMhz = Math.round(rawVal / 1000);
    } else {
      freqMhz = rawVal;
    }
  }

  const tempRaw = getFirst('TEMP', '');
  let tempC = 0;
  const tempMatch = tempRaw.match(/([\d.]+)/);
  if (tempMatch) {
    const val = parseFloat(tempMatch[1]);
    tempC = val > 200 ? Number((val / 1000).toFixed(1)) : Number(val.toFixed(1));
  }

  const fanRaw = getFirst('FAN', '');
  const fanMatch = fanRaw.match(/(\d+)/);
  const fanRpm = fanMatch ? parseInt(fanMatch[1], 10) : null;

  const throttledRaw = getFirst('THROTTLED', 'throttled=0x0');
  const thMatch = throttledRaw.match(/0x[0-9a-fA-F]+/);
  const throttledHex = thMatch ? thMatch[0] : '0x0';
  const thFlags = parseInt(throttledHex, 16) || 0;

  let totalMb = 0;
  let usedMb = 0;
  let freeMb = 0;
  let cachedMb = 0;
  let swapTotalMb = 0;
  let swapUsedMb = 0;
  for (const line of sections.FREE || []) {
    if (line.startsWith('Mem:')) {
      const p = line.split(/\s+/);
      totalMb = parseInt(p[1], 10) || 0;
      usedMb = parseInt(p[2], 10) || 0;
      freeMb = parseInt(p[3], 10) || 0;
      cachedMb = parseInt(p[5], 10) || 0;
    } else if (line.startsWith('Swap:')) {
      const p = line.split(/\s+/);
      swapTotalMb = parseInt(p[1], 10) || 0;
      swapUsedMb = parseInt(p[2], 10) || 0;
    }
  }

  const disksMap = new Map();
  for (const line of sections.DF || []) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('Filesystem')) continue;
    const p = trimmed.split(/\s+/);
    if (p.length < 7) continue;
    const device = p[0];
    const fstype = p[1];
    const totalM = parseFloat(p[2]) || 0;
    const usedM = parseFloat(p[3]) || 0;
    const pctNum = parseFloat(String(p[5] || '0').replace('%', '')) || 0;
    const mount = p.slice(6).join(' ');
    if (mount && !disksMap.has(mount)) {
      disksMap.set(mount, {
        mount,
        device,
        totalGb: Number((totalM / 1024).toFixed(2)),
        usedGb: Number((usedM / 1024).toFixed(2)),
        usagePercent: pctNum || (totalM > 0 ? Number(((usedM / totalM) * 100).toFixed(1)) : 0),
        fstype
      });
    }
  }

  // Parse live interface RX/TX bytes from /proc/net/dev
  const currNetBytes = {};
  for (const rawLine of sections.NETDEV || []) {
    const idx = rawLine.indexOf(':');
    if (idx <= 0) continue;
    const ifName = rawLine.slice(0, idx).trim();
    const nums = rawLine.slice(idx + 1).trim().split(/\s+/);
    if (nums.length >= 9) {
      currNetBytes[ifName] = {
        rx: parseFloat(nums[0]) || 0,
        tx: parseFloat(nums[8]) || 0
      };
    }
  }
  const prevNet = sessionKey ? prevNetBySession.get(sessionKey) : null;
  if (sessionKey && Object.keys(currNetBytes).length > 0) {
    prevNetBySession.set(sessionKey, { ts: now, bytes: currNetBytes });
  }
  const dtSec = prevNet && now > prevNet.ts ? (now - prevNet.ts) / 1000 : 0;

  // Wi-Fi signal dBm if available
  const wifiRaw = getFirst('WIFI', '');
  const wifiMatch = wifiRaw.match(/(-\d+)/);
  const wifiSignalDbm = wifiMatch ? parseInt(wifiMatch[1], 10) : null;

  const tsIpRaw = getFirst('TSIP', '');
  const tsIp = (tsIpRaw && /^100\.\d+\.\d+\.\d+$/.test(tsIpRaw) ? tsIpRaw : '') || (meta.tailscaleIp && /^100\./.test(meta.tailscaleIp) ? meta.tailscaleIp : '');

  const parsedIfaces = [];
  for (const line of sections.NET || []) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\s+/);
    const name = parts[0];
    if (!name || name === 'lo') continue;
    const ipv4Token = parts.slice(2).find((tok) => /^\d+\.\d+\.\d+\.\d+/.test(tok));
    if (ipv4Token) {
      let rxKbps = 0;
      let txKbps = 0;
      const curB = currNetBytes[name];
      const prevB = prevNet && prevNet.bytes && prevNet.bytes[name];
      if (curB && prevB && dtSec > 0.1) {
        rxKbps = Number((Math.max(0, curB.rx - prevB.rx) / 1024 / dtSec).toFixed(1));
        txKbps = Number((Math.max(0, curB.tx - prevB.tx) / 1024 / dtSec).toFixed(1));
      }
      const entry = {
        name,
        ip: ipv4Token.split('/')[0],
        rxKbps,
        txKbps
      };
      if (name.startsWith('wlan') && wifiSignalDbm !== null) {
        entry.signalDbm = wifiSignalDbm;
      }
      parsedIfaces.push(entry);
    }
  }

  return {
    timestamp: now,
    hostname,
    model,
    os: osName,
    kernel,
    osType,
    connectionVia: meta.connectionVia || (tsIp && meta.session?.host === tsIp ? 'tailscale' : 'lan'),
    tailscale: {
      enabled: Boolean(tsIp),
      ip: tsIp,
      magicDns: tsIp ? meta.magicDns || '' : '',
      relayMode: tsIp ? meta.relayMode || 'direct' : 'none',
      derpRegion: meta.derpRegion || '',
      sshEnabled: Boolean(tsIp && meta.sshEnabled)
    },
    uptimeSeconds,
    cpu: {
      usagePercent: cpuUsage,
      cores: coresArray,
      freqMhz,
      governor: getFirst('GOV', 'unknown'),
      loadAvg
    },
    thermal: {
      tempC,
      throttledHex,
      underVoltage: Boolean(thFlags & 0x1),
      freqCapped: Boolean(thFlags & 0x2),
      throttledNow: Boolean(thFlags & 0x4),
      softTempLimit: Boolean(thFlags & 0x8),
      fanRpm
    },
    memory: {
      totalMb,
      usedMb,
      freeMb,
      cachedMb,
      swapTotalMb,
      swapUsedMb,
      usagePercent: totalMb > 0 ? Number(((usedMb / totalMb) * 100).toFixed(1)) : 0
    },
    disks: Array.from(disksMap.values()),
    network: {
      interfaces: parsedIfaces
    }
  };
}

// ============================================================================
// 2. 40-PIN PHYSICAL GPIO HEADER CONTROLLER
// ============================================================================

function getPinStateFromDemo(ds, bcm) {
  const defaultState = {
    bcm,
    mode: bcm === 18 || bcm === 17 ? 'OUT' : 'IN',
    value: bcm === 17 ? 1 : 0,
    pull: bcm === 2 || bcm === 3 ? 'UP' : 'NONE'
  };
  if (!ds || !ds.gpio) return defaultState;

  if (ds.gpio instanceof Map) {
    if (!ds.gpio.has(bcm)) ds.gpio.set(bcm, { ...defaultState });
    return ds.gpio.get(bcm);
  }
  if (Array.isArray(ds.gpio)) {
    let found = ds.gpio.find((p) => Number(p.bcm) === Number(bcm));
    if (!found) {
      found = { ...defaultState };
      ds.gpio.push(found);
    }
    return found;
  }
  if (typeof ds.gpio === 'object') {
    if (!ds.gpio[bcm]) {
      ds.gpio[bcm] = { ...defaultState };
    }
    return ds.gpio[bcm];
  }
  return defaultState;
}

function parseRealGpioOutput(stdout = '') {
  const map = new Map();
  for (const rawLine of String(stdout).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    // pinctrl format: "17: op -- pn | hi // GPIO17 = output" or "2: a0    pu | hi // GPIO2"
    const pm = line.match(/^(\d+):\s*(\S+)\s+(?:--\s+)?(pu|pd|pn|no|--)?\s*\|\s*(hi|lo|--)/i);
    if (pm) {
      const bcm = Number(pm[1]);
      const rawMode = pm[2].toLowerCase();
      const rawPull = (pm[3] || 'pn').toLowerCase();
      const rawLvl = pm[4].toLowerCase();
      const mode = rawMode === 'op' ? 'OUT' : rawMode.startsWith('a') ? 'ALT0' : 'IN';
      const pull = rawPull === 'pu' ? 'UP' : rawPull === 'pd' ? 'DOWN' : 'NONE';
      const value = rawLvl === 'hi' ? 1 : 0;
      map.set(bcm, { bcm, mode, value, pull });
      continue;
    }

    // raspi-gpio format: "GPIO 17: level=1 fsel=1 func=OUTPUT pull=NONE"
    const rm = line.match(/^GPIO\s+(\d+):\s*(.*)$/i);
    if (rm) {
      const bcm = Number(rm[1]);
      const rest = rm[2];
      const levelM = rest.match(/level=([01])/i);
      const funcM = rest.match(/func=(\S+)/i);
      const pullM = rest.match(/pull=(\S+)/i);
      const fn = (funcM ? funcM[1] : '').toUpperCase();
      const mode = fn === 'OUTPUT' ? 'OUT' : fn === 'INPUT' || fn === 'NONE' ? 'IN' : 'ALT0';
      const pullRaw = (pullM ? pullM[1] : 'NONE').toUpperCase();
      const pull = pullRaw === 'UP' || pullRaw === 'DOWN' ? pullRaw : 'NONE';
      const value = levelM ? Number(levelM[1]) : 0;
      map.set(bcm, { bcm, mode, value, pull });
    }
  }
  return map;
}

function buildHeaderFromPinMap(pinMap) {
  return BASE_40_PIN_HEADER.map((basePin) => {
    if (basePin.type !== 'gpio' && basePin.type !== 'eeprom') {
      return {
        pin: basePin.pin,
        name: basePin.name,
        type: basePin.type,
        bcm: null,
        mode: null,
        value: basePin.type === 'power3v3' || basePin.type === 'power5v' ? 1 : 0,
        pull: 'NONE',
        fnLabel: basePin.fnLabel
      };
    }

    const st = pinMap.get(basePin.bcm) || { mode: 'IN', value: 0, pull: 'NONE' };
    return {
      pin: basePin.pin,
      name: basePin.name,
      type: basePin.type,
      bcm: basePin.bcm,
      mode: st.mode || 'IN',
      value: Number(st.value ?? 0) ? 1 : 0,
      pull: st.pull || 'NONE',
      fnLabel: basePin.fnLabel
    };
  });
}

async function getGpioHeader(sessionId) {
  if (isRealSsh(sessionId)) {
    const res = await sshManager.execCommand(
      sessionId,
      'pinctrl get 0-27 2>/dev/null || raspi-gpio get 0-27 2>/dev/null || true'
    );
    const pinMap = parseRealGpioOutput(res.stdout || '');
    return buildHeaderFromPinMap(pinMap);
  }

  const ds = getEffectiveDemoState(sessionId);
  if (!isTestMode() || !ds) {
    throw noSessionError();
  }

  return BASE_40_PIN_HEADER.map((basePin) => {
    if (basePin.type !== 'gpio' && basePin.type !== 'eeprom') {
      return {
        pin: basePin.pin,
        name: basePin.name,
        type: basePin.type,
        bcm: null,
        mode: null,
        value: basePin.type === 'power3v3' || basePin.type === 'power5v' ? 1 : 0,
        pull: 'NONE',
        fnLabel: basePin.fnLabel
      };
    }

    const st = getPinStateFromDemo(ds, basePin.bcm);
    return {
      pin: basePin.pin,
      name: basePin.name,
      type: basePin.type,
      bcm: basePin.bcm,
      mode: st.mode || 'IN',
      value: Number(st.value ?? 0) ? 1 : 0,
      pull: st.pull || 'NONE',
      fnLabel: basePin.fnLabel
    };
  });
}

async function setGpioPin(sessionId, { bcm, mode, value, pull } = {}) {
  const bcmStr = String(bcm ?? '').trim();
  const bcmNum = Number(bcm);
  if (!/^\d+$/.test(bcmStr) || !Number.isInteger(bcmNum) || bcmNum < 0 || bcmNum > 27) {
    throw new Error(`Invalid BCM pin number: ${bcm}`);
  }

  let nextMode = null;
  if (mode !== undefined && mode !== null) {
    const cleanMode = String(mode).toUpperCase().trim();
    if (!['IN', 'OUT', 'ALT0'].includes(cleanMode)) {
      throw new Error(`Invalid or unsafe GPIO mode: ${mode}`);
    }
    nextMode = cleanMode;
  }

  let nextValue = null;
  if (value !== undefined && value !== null) {
    if (
      typeof value !== 'boolean' &&
      (!['0', '1'].includes(String(value).trim()) || ![0, 1].includes(Number(value)))
    ) {
      throw new Error(`Invalid or unsafe GPIO value: ${value}`);
    }
    nextValue = Number(value) ? 1 : 0;
  }

  let nextPull = null;
  if (pull !== undefined && pull !== null) {
    const cleanPull = String(pull).toUpperCase().trim();
    if (!['NONE', 'UP', 'DOWN'].includes(cleanPull)) {
      throw new Error(`Invalid or unsafe GPIO pull: ${pull}`);
    }
    nextPull = cleanPull;
  }

  if (isRealSsh(sessionId)) {
    const currentHeader = await getGpioHeader(sessionId);
    const existingPin = currentHeader.find((p) => p.bcm === bcmNum) || { mode: 'IN', value: 0, pull: 'NONE' };
    const finalMode = nextMode ?? existingPin.mode ?? 'IN';
    const finalValue = nextValue ?? existingPin.value ?? 0;
    const finalPull = nextPull ?? existingPin.pull ?? 'NONE';

    const dirArg = finalMode === 'OUT' ? 'op' : 'ip';
    const pullArg = finalPull === 'UP' ? 'pu' : finalPull === 'DOWN' ? 'pd' : 'pn';
    const lvlArg = finalMode === 'OUT' ? (finalValue ? 'dh' : 'dl') : '';
    const argsStr = `${bcmNum} ${dirArg} ${pullArg}${lvlArg ? ' ' + lvlArg : ''}`;
    let res = await sshManager.execCommand(
      sessionId,
      `pinctrl set ${argsStr} 2>&1 || raspi-gpio set ${argsStr} 2>&1`
    );
    if (res && res.exitCode && res.exitCode !== 0 && typeof sshManager.execSudoCommand === 'function') {
      res = await sshManager.execSudoCommand(
        sessionId,
        `pinctrl set ${argsStr} 2>&1 || raspi-gpio set ${argsStr} 2>&1`
      );
    }
    if (res && res.exitCode && res.exitCode !== 0) {
      throw new Error((res.stderr || res.stdout || `Failed to update GPIO BCM ${bcmNum}`).trim());
    }
    const fullHeader = await getGpioHeader(sessionId);
    const updatedPin = fullHeader.find((p) => p.bcm === bcmNum);
    return { pin: updatedPin, header: fullHeader };
  }

  const ds = getEffectiveDemoState(sessionId);
  if (!isTestMode() || !ds) {
    throw noSessionError();
  }
  const current = getPinStateFromDemo(ds, bcmNum);
  if (nextMode !== null) current.mode = nextMode;
  if (nextValue !== null) current.value = nextValue;
  if (nextPull !== null) current.pull = nextPull;

  const fullHeader = await getGpioHeader(sessionId);
  const updatedPin = fullHeader.find((p) => p.bcm === bcmNum);
  return {
    pin: updatedPin,
    header: fullHeader
  };
}

// ============================================================================
// 3. PROCESS TASK MANAGER
// ============================================================================

const DEFAULT_PROCESSES = [
  { pid: 1, user: 'root', cpu: 0.2, mem: 0.4, rssMb: 32, state: 'Ss', time: '00:12.40', name: 'systemd', command: '/sbin/init splash' },
  { pid: 412, user: 'root', cpu: 0.1, mem: 0.3, rssMb: 24, state: 'Ss', time: '00:04.11', name: 'systemd-journald', command: '/lib/systemd/systemd-journald' },
  { pid: 589, user: 'root', cpu: 0.4, mem: 0.2, rssMb: 16, state: 'Ss', time: '00:08.55', name: 'sshd', command: 'sshd: /usr/sbin/sshd -D [listener]' },
  { pid: 644, user: 'root', cpu: 1.2, mem: 0.8, rssMb: 64, state: 'Ssl', time: '01:18.20', name: 'pigpiod', command: '/usr/bin/pigpiod -l' },
  { pid: 718, user: 'www-data', cpu: 0.8, mem: 0.6, rssMb: 48, state: 'S', time: '00:22.10', name: 'nginx', command: 'nginx: worker process' },
  { pid: 890, user: 'root', cpu: 3.4, mem: 2.8, rssMb: 228, state: 'Ssl', time: '04:41.90', name: 'dockerd', command: '/usr/bin/dockerd -H fd:// --containerd=/run/containerd/containerd.sock' },
  { pid: 1120, user: 'pi', cpu: 8.6, mem: 3.1, rssMb: 254, state: 'Sl', time: '12:05.33', name: 'node-red', command: 'node-red' },
  { pid: 1455, user: 'pi', cpu: 4.2, mem: 1.1, rssMb: 90, state: 'S+', time: '02:19.04', name: 'python3', command: 'python3 /home/pi/projects/sensor_logger.py --interval 5' },
  { pid: 1582, user: 'pi', cpu: 1.9, mem: 0.7, rssMb: 56, state: 'S', time: '00:44.18', name: 'python3', command: 'python3 /home/pi/projects/gpio_blink.py' },
  { pid: 1840, user: 'pi', cpu: 0.5, mem: 0.3, rssMb: 24, state: 'Ss', time: '00:01.80', name: 'bash', command: '-bash' }
];

function ensureDemoProcesses(ds) {
  if (!ds.processes || !Array.isArray(ds.processes) || ds.processes.length === 0) {
    ds.processes = DEFAULT_PROCESSES.map((p) => ({ ...p }));
  }
  return ds.processes;
}

function normalizeProcessItem(p) {
  const cpuVal = Number(p.cpu ?? p.cpuPercent ?? 0.5);
  const memVal = Number(p.mem ?? p.memPercent ?? 0.5);
  const cmdStr = p.command || p.cmd || p.name || 'process';
  const nameStr = p.name || cmdStr.split(/\s+/)[0].split('/').pop();
  return {
    pid: Number(p.pid),
    name: nameStr,
    user: p.user || 'pi',
    cpu: cpuVal,
    cpuPercent: cpuVal,
    mem: memVal,
    memPercent: memVal,
    rssMb: Number(p.rssMb ?? Math.round((memVal / 100) * 8192)),
    state: p.state || p.status || 'S',
    time: p.time || '00:05.00',
    command: cmdStr,
    cmd: cmdStr
  };
}

async function getProcesses(sessionId) {
  if (isRealSsh(sessionId)) {
    const res = await sshManager.execCommand(
      sessionId,
      'ps -eo pid=,user:24=,pcpu=,pmem=,rss=,stat=,time=,args= --sort=-pcpu 2>/dev/null | head -n 60'
    );
    const lines = String(res.stdout || '').trim().split(/\r?\n/);
    return lines
      .map((line) => {
        const m = line.trim().match(/^(\d+)\s+(\S+)\s+([\d.]+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.*)$/);
        if (!m) return null;
        const fullArgs = m[8] || '';
        const binToken = fullArgs.split(/\s+/)[0] || 'process';
        const procName = binToken.replace(/^\[|\]$/g, '').split('/').pop() || binToken;
        return normalizeProcessItem({
          pid: Number(m[1]),
          user: m[2],
          cpu: parseFloat(m[3]) || 0,
          mem: parseFloat(m[4]) || 0,
          rssMb: Math.round((parseInt(m[5], 10) || 0) / 1024),
          state: m[6],
          time: m[7],
          name: procName,
          command: fullArgs
        });
      })
      .filter(Boolean);
  }

  const ds = getEffectiveDemoState(sessionId);
  if (!isTestMode() || !ds) {
    throw noSessionError();
  }
  const list = ensureDemoProcesses(ds);
  return list.map(normalizeProcessItem);
}

async function killProcess(sessionId, pid, signal = 'TERM') {
  const pidStr = String(pid ?? '').trim();
  const numPid = Number(pid);
  if (!Number.isInteger(numPid) || numPid <= 0 || !/^\d+$/.test(pidStr)) {
    throw new Error('Invalid or unsafe PID: must be a positive integer');
  }
  const cleanSig = String(signal ?? 'TERM').toUpperCase().trim().replace(/^SIG/, '');
  if (!['TERM', 'KILL', 'INT', 'HUP', 'STOP', 'CONT', '15', '9'].includes(cleanSig)) {
    throw new Error(`Invalid or unsafe signal: ${signal}`);
  }

  if (isRealSsh(sessionId)) {
    let res = await sshManager.execCommand(
      sessionId,
      `kill -s ${escapeShellArg(cleanSig)} ${numPid} 2>&1`
    );
    if (res && res.exitCode && res.exitCode !== 0 && typeof sshManager.execSudoCommand === 'function') {
      res = await sshManager.execSudoCommand(
        sessionId,
        `kill -s ${escapeShellArg(cleanSig)} ${numPid} 2>&1`
      );
    }
    if (res && res.exitCode && res.exitCode !== 0) {
      throw new Error((res.stderr || res.stdout || `Failed to signal PID ${numPid}`).trim());
    }
    return { killed: numPid, signal: cleanSig };
  }

  const ds = getEffectiveDemoState(sessionId);
  if (!isTestMode() || !ds) {
    throw noSessionError();
  }
  const list = ensureDemoProcesses(ds);
  const idx = list.findIndex((p) => Number(p.pid) === numPid);
  if (idx !== -1) {
    list.splice(idx, 1);
  }
  return {
    killed: numPid,
    signal: cleanSig,
    processes: list.map(normalizeProcessItem)
  };
}

// ============================================================================
// 4. SYSTEMD SERVICE MANAGER & LOG VIEWER
// ============================================================================

const DEFAULT_SERVICES = [
  {
    name: 'ssh.service',
    description: 'OpenBSD Secure Shell server',
    status: 'active',
    subState: 'running',
    enabled: true,
    pid: 589,
    memoryMb: 16.4,
    logs: [
      'Nov 12 09:00:01 raspberrypi systemd[1]: Started ssh.service - OpenBSD Secure Shell server.',
      'Nov 12 09:01:14 raspberrypi sshd[589]: Server listening on 0.0.0.0 port 22.',
      'Nov 12 09:15:42 raspberrypi sshd[1832]: Accepted publickey for pi from 192.168.1.50 port 54122 ssh2'
    ]
  },
  {
    name: 'nginx.service',
    description: 'A high performance web server and a reverse proxy server',
    status: 'active',
    subState: 'running',
    enabled: true,
    pid: 718,
    memoryMb: 28.2,
    logs: [
      'Nov 12 09:00:04 raspberrypi systemd[1]: Starting nginx.service - A high performance web server...',
      'Nov 12 09:00:05 raspberrypi systemd[1]: Started nginx.service - A high performance web server.'
    ]
  },
  {
    name: 'docker.service',
    description: 'Docker Application Container Engine',
    status: 'active',
    subState: 'running',
    enabled: true,
    pid: 890,
    memoryMb: 228.0,
    logs: [
      'Nov 12 09:00:08 raspberrypi dockerd[890]: time="2026-11-12T09:00:08Z" level=info msg="Starting up"',
      'Nov 12 09:00:10 raspberrypi dockerd[890]: time="2026-11-12T09:00:10Z" level=info msg="API listen on /run/docker.sock"',
      'Nov 12 09:00:10 raspberrypi systemd[1]: Started docker.service - Docker Application Container Engine.'
    ]
  },
  {
    name: 'pigpiod.service',
    description: 'Daemon required to control GPIO pins via pigpio',
    status: 'active',
    subState: 'running',
    enabled: true,
    pid: 644,
    memoryMb: 12.8,
    logs: [
      'Nov 12 09:00:03 raspberrypi systemd[1]: Started pigpiod.service - Daemon required to control GPIO pins via pigpio.'
    ]
  },
  {
    name: 'node-red.service',
    description: 'Node-RED graphical event wiring tool for Raspberry Pi IoT',
    status: 'active',
    subState: 'running',
    enabled: true,
    pid: 1120,
    memoryMb: 254.0,
    logs: [
      'Nov 12 09:00:12 raspberrypi Node-RED[1120]: 12 Nov 09:00:12 - [info] Node-RED version: v4.0.2',
      'Nov 12 09:00:13 raspberrypi Node-RED[1120]: 12 Nov 09:00:13 - [info] Server now running at http://127.0.0.1:1880/'
    ]
  },
  {
    name: 'cron.service',
    description: 'Regular background program processing daemon',
    status: 'active',
    subState: 'running',
    enabled: true,
    pid: 512,
    memoryMb: 8.4,
    logs: [
      'Nov 12 09:00:02 raspberrypi cron[512]: (CRON) INFO (pidfile fd = 3)',
      'Nov 12 09:00:02 raspberrypi cron[512]: (CRON) INFO (Running @reboot jobs)'
    ]
  },
  {
    name: 'bluetooth.service',
    description: 'Bluetooth wireless service (BCM43455)',
    status: 'active',
    subState: 'running',
    enabled: true,
    pid: 540,
    memoryMb: 11.2,
    logs: [
      'Nov 12 09:00:03 raspberrypi bluetoothd[540]: Bluetooth daemon 5.66',
      'Nov 12 09:00:03 raspberrypi systemd[1]: Started bluetooth.service - Bluetooth service.'
    ]
  },
  {
    name: 'vncserver-x11-serviced.service',
    description: 'RealVNC Server in Service Mode daemon',
    status: 'inactive',
    subState: 'dead',
    enabled: false,
    pid: null,
    memoryMb: 0,
    logs: [
      'Nov 12 09:00:00 raspberrypi systemd[1]: vncserver-x11-serviced.service - RealVNC Server is disabled.'
    ]
  }
];

function ensureDemoServices(ds) {
  if (!ds.services || !Array.isArray(ds.services) || ds.services.length === 0) {
    ds.services = DEFAULT_SERVICES.map((s) => ({ ...s, logs: [...(s.logs || [])] }));
  }
  return ds.services;
}

function normalizeServiceItem(s) {
  const status = s.status || (s.active ? 'active' : 'inactive');
  const active = status === 'active';
  const memMb = Number(s.memoryMb ?? parseFloat(s.memory) ?? (active ? 16 : 0));
  return {
    name: s.name,
    unit: s.name,
    displayName: s.name.replace(/\.service$/, ''),
    description: s.description || `${s.name} systemd unit`,
    status,
    subState: s.subState || (active ? 'running' : 'dead'),
    active,
    enabled: Boolean(s.enabled ?? active),
    pid: active ? Number(s.pid || 1000) : null,
    memoryMb: memMb,
    memory: `${memMb} MB`
  };
}

function findServiceEntry(list, serviceName) {
  const clean = String(serviceName || '').trim();
  const withSuffix = clean.endsWith('.service') ? clean : `${clean}.service`;
  const withoutSuffix = clean.replace(/\.service$/, '');
  return list.find(
    (s) =>
      s.name === clean ||
      s.name === withSuffix ||
      s.name.replace(/\.service$/, '') === withoutSuffix
  );
}

async function getServices(sessionId) {
  if (isRealSsh(sessionId)) {
    const cmd = [
      'echo "===UNITS==="; systemctl list-units --type=service --all --no-pager --no-legend --plain 2>/dev/null | head -n 100',
      'echo "===FILES==="; systemctl list-unit-files --type=service --no-pager --no-legend --plain 2>/dev/null | head -n 180'
    ].join('; ');
    const res = await sshManager.execCommand(sessionId, cmd);
    const out = String(res.stdout || '');
    const enabledMap = new Map();
    let mode = '';
    const units = [];
    for (const rawLine of out.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line === '===UNITS===') { mode = 'units'; continue; }
      if (line === '===FILES===') { mode = 'files'; continue; }
      if (mode === 'files') {
        const fm = line.match(/^(\S+\.service)\s+(\S+)/);
        if (fm) {
          enabledMap.set(fm[1], fm[2].toLowerCase() === 'enabled');
        }
      } else if (mode === 'units') {
        const um = line.match(/^(\S+\.service)\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/);
        if (um && um[2] !== 'not-found') {
          const name = um[1];
          const status = um[3];
          const subState = um[4];
          const description = um[5] || name;
          units.push({
            name,
            unit: name,
            displayName: name.replace(/\.service$/, ''),
            description,
            status,
            subState,
            active: status === 'active',
            enabled: enabledMap.has(name) ? enabledMap.get(name) : status === 'active',
            pid: null,
            memoryMb: 0,
            memory: '-'
          });
        }
      }
    }
    const orderRank = (u) => (u.status === 'failed' ? 0 : u.status === 'active' ? 1 : 2);
    units.sort((a, b) => orderRank(a) - orderRank(b) || a.name.localeCompare(b.name));
    return units.map((u) => ({
      ...u,
      enabled: enabledMap.has(u.name) ? enabledMap.get(u.name) : u.enabled
    }));
  }

  const ds = getEffectiveDemoState(sessionId);
  if (!isTestMode() || !ds) {
    throw noSessionError();
  }
  const list = ensureDemoServices(ds);
  return list.map(normalizeServiceItem);
}

async function controlService(sessionId, serviceName, action) {
  const cleanService = assertSafeIdentifier(serviceName, 'serviceName', /^[a-zA-Z0-9_.@-]{1,128}$/);
  if (cleanService.startsWith('-')) {
    throw new Error('Invalid or unsafe serviceName');
  }
  const cleanAction = String(action || '').toLowerCase().trim();
  if (!['start', 'stop', 'restart', 'enable', 'disable', 'status'].includes(cleanAction)) {
    throw new Error(`Unsupported service action: ${action}`);
  }

  if (isRealSsh(sessionId)) {
    const unit = cleanService.endsWith('.service') ? cleanService : `${cleanService}.service`;
    const runner =
      typeof sshManager.execSudoCommand === 'function'
        ? (c) => sshManager.execSudoCommand(sessionId, c)
        : (c) => sshManager.execCommand(sessionId, `sudo ${c}`);
    const res = await runner(`systemctl ${escapeShellArg(cleanAction)} ${escapeShellArg(unit)} 2>&1`);
    if (res && res.exitCode && res.exitCode !== 0 && cleanAction !== 'status') {
      throw new Error((res.stdout || res.stderr || `systemctl ${cleanAction} ${unit} failed`).trim());
    }
    const services = await getServices(sessionId);
    const matched = findServiceEntry(services, unit) || {
      name: unit,
      unit,
      displayName: unit.replace(/\.service$/, ''),
      status: cleanAction === 'stop' ? 'inactive' : 'active',
      subState: cleanAction === 'stop' ? 'dead' : 'running',
      active: cleanAction !== 'stop',
      enabled: cleanAction === 'enable' ? true : cleanAction === 'disable' ? false : true,
      pid: null,
      memoryMb: 0,
      memory: '-'
    };
    return { service: matched, services };
  }

  const ds = getEffectiveDemoState(sessionId);
  if (!isTestMode() || !ds) {
    throw noSessionError();
  }
  const list = ensureDemoServices(ds);
  let svc = findServiceEntry(list, cleanService);
  if (!svc) {
    const unitName = cleanService.endsWith('.service') ? cleanService : `${cleanService}.service`;
    svc = {
      name: unitName,
      description: `${unitName} managed service`,
      status: 'inactive',
      subState: 'dead',
      enabled: false,
      pid: null,
      memoryMb: 0,
      logs: []
    };
    list.push(svc);
  }

  if (!Array.isArray(svc.logs)) {
    svc.logs = typeof svc.logs === 'string' ? svc.logs.split(/\r?\n/) : [];
  }

  const ts = new Date().toTimeString().slice(0, 8);
  if (cleanAction === 'start') {
    svc.status = 'active';
    svc.subState = 'running';
    svc.pid = svc.pid || Math.floor(1200 + Math.random() * 800);
    svc.memoryMb = svc.memoryMb || 24.5;
    svc.logs.push(`${ts} raspberrypi systemd[1]: Started ${svc.name} - ${svc.description}.`);
  } else if (cleanAction === 'stop') {
    svc.status = 'inactive';
    svc.subState = 'dead';
    svc.pid = null;
    svc.memoryMb = 0;
    svc.logs.push(`${ts} raspberrypi systemd[1]: Stopped ${svc.name} - ${svc.description}.`);
  } else if (cleanAction === 'restart') {
    svc.status = 'active';
    svc.subState = 'running';
    svc.pid = Math.floor(1200 + Math.random() * 800);
    svc.memoryMb = svc.memoryMb || 24.5;
    svc.logs.push(`${ts} raspberrypi systemd[1]: Stopping ${svc.name}...`);
    svc.logs.push(`${ts} raspberrypi systemd[1]: Started ${svc.name} (PID ${svc.pid}).`);
  } else if (cleanAction === 'enable') {
    svc.enabled = true;
    svc.logs.push(`${ts} raspberrypi systemd[1]: Created symlink /etc/systemd/system/multi-user.target.wants/${svc.name}.`);
  } else if (cleanAction === 'disable') {
    svc.enabled = false;
    svc.logs.push(`${ts} raspberrypi systemd[1]: Removed /etc/systemd/system/multi-user.target.wants/${svc.name}.`);
  }

  return {
    service: normalizeServiceItem(svc),
    services: list.map(normalizeServiceItem)
  };
}

async function getServiceLogs(sessionId, serviceName) {
  const cleanService = assertSafeIdentifier(serviceName, 'serviceName', /^[a-zA-Z0-9_.@-]{1,128}$/);
  if (cleanService.startsWith('-')) {
    throw new Error('Invalid or unsafe serviceName');
  }

  if (isRealSsh(sessionId)) {
    const unit = cleanService.endsWith('.service') ? cleanService : `${cleanService}.service`;
    const res = await sshManager.execCommand(
      sessionId,
      `journalctl -u ${escapeShellArg(unit)} -n 60 --no-pager 2>&1 || true`
    );
    const text = (res.stdout || '').trim();
    const lines = text ? text.split(/\r?\n/) : [`No journal entries found for ${unit}`];
    return {
      service: unit,
      logs: lines.join('\n'),
      lines
    };
  }

  const ds = getEffectiveDemoState(sessionId);
  if (!isTestMode() || !ds) {
    throw noSessionError();
  }
  const list = ensureDemoServices(ds);
  const svc = findServiceEntry(list, cleanService);
  const lines = svc
    ? Array.isArray(svc.logs)
      ? svc.logs
      : String(svc.logs || '').split(/\r?\n/)
    : [`No journal entries found for ${cleanService}`];

  return {
    service: svc ? svc.name : cleanService,
    logs: lines.join('\n'),
    lines
  };
}

// ============================================================================
// 5. CRONTAB SCHEDULER
// ============================================================================

const DEFAULT_CRONTAB = [
  '# m h  dom mon dow   command',
  '@reboot /usr/bin/python3 /home/pi/projects/sensor_logger.py --daemon',
  '*/5 * * * * /usr/bin/vcgencmd measure_temp >> /var/log/pi_thermal.log',
  '0 3 * * * /bin/tar -czf /home/pi/Backups/projects_daily.tar.gz /home/pi/projects'
];

function ensureDemoCrontab(ds) {
  if (!ds.crontab) {
    ds.crontab = [...DEFAULT_CRONTAB];
  } else if (typeof ds.crontab === 'string') {
    ds.crontab = ds.crontab.split(/\r?\n/);
  }
  return ds.crontab;
}

function parseCronJobs(lines) {
  const jobs = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = String(lines[i] || '').trim();
    if (!raw || raw.startsWith('#')) continue;
    if (raw.startsWith('@')) {
      const parts = raw.split(/\s+/);
      jobs.push({
        index: i,
        schedule: parts[0],
        command: parts.slice(1).join(' '),
        line: raw
      });
    } else {
      const parts = raw.split(/\s+/);
      if (parts.length >= 6) {
        jobs.push({
          index: i,
          schedule: parts.slice(0, 5).join(' '),
          command: parts.slice(5).join(' '),
          line: raw
        });
      } else {
        jobs.push({ index: i, schedule: '* * * * *', command: raw, line: raw });
      }
    }
  }
  return jobs;
}

async function getCrontab(sessionId) {
  if (isRealSsh(sessionId)) {
    const res = await sshManager.execCommand(sessionId, 'crontab -l 2>/dev/null || true');
    const lines = String(res.stdout || '').split(/\r?\n/).filter((l) => l.trim().length > 0);
    return {
      lines,
      raw: lines.join('\n'),
      jobs: parseCronJobs(lines)
    };
  }

  const ds = getEffectiveDemoState(sessionId);
  if (!isTestMode() || !ds) {
    throw noSessionError();
  }
  const lines = ensureDemoCrontab(ds);
  return {
    lines: [...lines],
    raw: lines.join('\n'),
    jobs: parseCronJobs(lines)
  };
}

async function saveCrontab(sessionId, linesArray) {
  let cleanLines = [];
  if (Array.isArray(linesArray)) {
    cleanLines = linesArray.map((l) => String(l).trim()).filter((l) => l.length > 0);
  } else if (typeof linesArray === 'string') {
    cleanLines = linesArray.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  } else if (linesArray && Array.isArray(linesArray.lines)) {
    cleanLines = linesArray.lines.map((l) => String(l).trim()).filter((l) => l.length > 0);
  }

  if (isRealSsh(sessionId)) {
    const payload = cleanLines.length > 0 ? cleanLines.join('\n') + '\n' : '';
    const b64 = Buffer.from(payload, 'utf8').toString('base64');
    const res = await sshManager.execCommand(sessionId, `echo "${b64}" | base64 -d | crontab - 2>&1`);
    if (res && res.exitCode && res.exitCode !== 0) {
      throw new Error((res.stdout || res.stderr || 'Failed to save crontab').trim());
    }
    return {
      lines: [...cleanLines],
      raw: cleanLines.join('\n'),
      jobs: parseCronJobs(cleanLines)
    };
  }

  const ds = getEffectiveDemoState(sessionId);
  if (!isTestMode() || !ds) {
    throw noSessionError();
  }
  if (Array.isArray(ds.cron)) {
    ds.cron.length = 0;
    ds.cron.push(...cleanLines);
    ds.crontab = ds.cron;
  } else {
    ds.cron = cleanLines;
    ds.crontab = cleanLines;
  }

  return {
    lines: [...cleanLines],
    raw: cleanLines.join('\n'),
    jobs: parseCronJobs(cleanLines)
  };
}

// ============================================================================
// 6. RASPI-CONFIG HARDWARE & INTERFACE TOGGLES
// ============================================================================

const DEFAULT_RASPI_CONFIG = {
  ssh: true,
  i2c: true,
  spi: true,
  serial: false,
  onewire: false,
  camera: true,
  vnc: false,
  fan: true
};

function ensureDemoRaspiConfig(ds) {
  if (!ds.raspiConfig || typeof ds.raspiConfig !== 'object') {
    ds.raspiConfig = { ...DEFAULT_RASPI_CONFIG };
  } else {
    for (const [k, v] of Object.entries(DEFAULT_RASPI_CONFIG)) {
      if (ds.raspiConfig[k] === undefined) {
        ds.raspiConfig[k] = v;
      }
    }
  }
  return ds.raspiConfig;
}

async function getRaspiConfig(sessionId) {
  if (isRealSsh(sessionId)) {
    const cmd = [
      'for fn in get_ssh get_i2c get_spi get_serial_hw get_onewire get_camera get_vnc get_fan; do',
      '  val=$(raspi-config nonint $fn 2>/dev/null || echo "")',
      '  echo "$fn=$val"',
      'done',
      'echo "i2c_dev=$(ls /dev/i2c-* 2>/dev/null | head -n 1)"',
      'echo "spi_dev=$(ls /dev/spidev* 2>/dev/null | head -n 1)"',
      'echo "ssh_svc=$(systemctl is-active ssh 2>/dev/null || systemctl is-active sshd 2>/dev/null || echo inactive)"'
    ].join('; ');
    const res = await sshManager.execCommand(sessionId, cmd);
    const kv = {};
    for (const line of String(res.stdout || '').split(/\r?\n/)) {
      const idx = line.indexOf('=');
      if (idx > 0) {
        kv[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
      }
    }
    const cfg = {
      ssh: kv.get_ssh !== '' ? kv.get_ssh === '0' : kv.ssh_svc === 'active',
      i2c: kv.get_i2c !== '' ? kv.get_i2c === '0' : Boolean(kv.i2c_dev),
      spi: kv.get_spi !== '' ? kv.get_spi === '0' : Boolean(kv.spi_dev),
      serial: kv.get_serial_hw === '0',
      onewire: kv.get_onewire === '0',
      camera: kv.get_camera === '0',
      vnc: kv.get_vnc === '0',
      fan: kv.get_fan === '0'
    };
    const items = RASPI_CONFIG_META.map((meta) => ({
      ...meta,
      enabled: Boolean(cfg[meta.key])
    }));
    return {
      ...cfg,
      config: { ...cfg },
      items
    };
  }

  const ds = getEffectiveDemoState(sessionId);
  if (!isTestMode() || !ds) {
    throw noSessionError();
  }
  const cfg = ensureDemoRaspiConfig(ds);
  const items = RASPI_CONFIG_META.map((meta) => ({
    ...meta,
    enabled: Boolean(cfg[meta.key])
  }));

  return {
    ...cfg,
    config: { ...cfg },
    items
  };
}

async function setRaspiConfig(sessionId, key, enabled) {
  const cleanKey = assertSafeIdentifier(key, 'raspi-config key', /^[a-zA-Z0-9_-]{1,32}$/);
  if (cleanKey.startsWith('-')) {
    throw new Error('Invalid or unsafe raspi-config key');
  }
  const boolVal = Boolean(enabled);

  if (isRealSsh(sessionId)) {
    const flag = boolVal ? '0' : '1'; // In raspi-config nonint, 0 = enable, 1 = disable
    const mapCmd = {
      ssh: `raspi-config nonint do_ssh ${flag}`,
      i2c: `raspi-config nonint do_i2c ${flag}`,
      spi: `raspi-config nonint do_spi ${flag}`,
      serial: `raspi-config nonint do_serial_hw ${flag}`,
      onewire: `raspi-config nonint do_onewire ${flag}`,
      vnc: `raspi-config nonint do_vnc ${flag}`,
      camera: `raspi-config nonint do_camera ${flag}`,
      fan: `raspi-config nonint do_fan ${flag}`
    };
    if (mapCmd[cleanKey]) {
      const runner =
        typeof sshManager.execSudoCommand === 'function'
          ? (c) => sshManager.execSudoCommand(sessionId, c)
          : (c) => sshManager.execCommand(sessionId, `sudo ${c}`);
      const res = await runner(`${mapCmd[cleanKey]} 2>&1`);
      if (res && res.exitCode && res.exitCode !== 0 && (res.stdout || res.stderr)) {
        throw new Error((res.stdout || res.stderr).trim());
      }
    }
    return await getRaspiConfig(sessionId);
  }

  const ds = getEffectiveDemoState(sessionId);
  if (!isTestMode() || !ds) {
    throw noSessionError();
  }
  const cfg = ensureDemoRaspiConfig(ds);
  cfg[cleanKey] = boolVal;

  return await getRaspiConfig(sessionId);
}

// ============================================================================
// 7. NETWORK SOCKETS & SSH PORT FORWARDS
// ============================================================================

const DEFAULT_LISTENING_PORTS = [
  { proto: 'tcp', localAddress: '0.0.0.0', port: 22, pid: 589, process: 'sshd', state: 'LISTEN' },
  { proto: 'tcp', localAddress: '0.0.0.0', port: 80, pid: 718, process: 'nginx', state: 'LISTEN' },
  { proto: 'tcp', localAddress: '0.0.0.0', port: 1880, pid: 1120, process: 'node-red', state: 'LISTEN' },
  { proto: 'tcp', localAddress: '127.0.0.1', port: 8888, pid: 644, process: 'pigpiod', state: 'LISTEN' }
];

const KALI_LISTENING_PORTS = [
  { proto: 'tcp', localAddress: '0.0.0.0', port: 22, pid: 612, process: 'sshd', state: 'LISTEN' },
  { proto: 'tcp', localAddress: '100.104.28.64', port: 22, pid: 504, process: 'tailscaled', state: 'LISTEN' },
  { proto: 'tcp', localAddress: '0.0.0.0', port: 80, pid: 942, process: 'apache2', state: 'LISTEN' },
  { proto: 'tcp', localAddress: '127.0.0.1', port: 8080, pid: 1418, process: 'java (burpsuite)', state: 'LISTEN' },
  { proto: 'tcp', localAddress: '127.0.0.1', port: 9050, pid: 1084, process: 'tor', state: 'LISTEN' }
];

async function getNetworkDetails(sessionId) {
  const meta = getSessionTargetMeta(sessionId);
  const sid = meta.session?.sessionId || sessionId;
  const forwards =
    sshManager && typeof sshManager.listPortForwards === 'function'
      ? sshManager.listPortForwards(sid) || []
      : [];

  if (isRealSsh(sessionId)) {
    const cmd = [
      'echo "===IFACES==="; ip -br addr 2>/dev/null',
      'echo "===PORTS==="; (ss -tulnp 2>/dev/null || ss -tuln 2>/dev/null || netstat -tuln 2>/dev/null || true)'
    ].join('; ');
    const res = await sshManager.execCommand(sessionId, cmd);
    const out = String(res.stdout || '');
    const interfaces = [];
    const listeningPorts = [];
    let section = '';

    for (const rawLine of out.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line === '===IFACES===') { section = 'ifaces'; continue; }
      if (line === '===PORTS===') { section = 'ports'; continue; }
      if (section === 'ifaces') {
        const parts = line.split(/\s+/);
        const name = parts[0];
        if (!name || name === 'lo') continue;
        const state = parts[1] || 'UNKNOWN';
        const ipv4 = parts.slice(2).find((tok) => /^\d+\.\d+\.\d+\.\d+/.test(tok)) || '';
        interfaces.push({
          name,
          ip: ipv4 ? ipv4.split('/')[0] : '',
          netmask: '',
          mac: '',
          state
        });
      } else if (section === 'ports') {
        if (/^(Netid|Proto|Active)/i.test(line)) continue;
        const parts = line.split(/\s+/);
        if (parts.length >= 5) {
          const proto = parts[0].toLowerCase();
          const state = parts[1];
          const localAddrPort = parts[4];
          const colonIdx = localAddrPort.lastIndexOf(':');
          const localAddress = colonIdx > 0 ? localAddrPort.slice(0, colonIdx) : localAddrPort;
          const port = colonIdx > 0 ? Number(localAddrPort.slice(colonIdx + 1)) || 0 : 0;
          const procStr = parts.slice(6).join(' ');
          const procMatch = procStr.match(/"([^"]+)",pid=(\d+)/);
          listeningPorts.push({
            proto,
            localAddress,
            ip: localAddress,
            local: port ? `${localAddress}:${port}` : localAddress,
            port,
            pid: procMatch ? Number(procMatch[2]) : null,
            process: procMatch ? procMatch[1] : procStr || '-',
            state
          });
        }
      }
    }

    return {
      interfaces,
      listeningPorts,
      ports: listeningPorts,
      sockets: listeningPorts,
      forwards,
      tunnels: forwards
    };
  }

  if (!isTestMode() || !meta.ds) {
    throw noSessionError();
  }

  const interfaces = meta.isKali
    ? [
        { name: 'tailscale0', ip: meta.tailscaleIp || '100.104.28.64', netmask: '255.192.0.0', mac: 'ts-wireguard-mesh', state: 'UP' },
        { name: 'eth0', ip: '192.168.122.45', netmask: '255.255.255.0', mac: '52:54:00:8a:22:64', state: 'UP' },
        { name: 'tun0', ip: '10.10.14.8', netmask: '255.255.254.0', mac: 'tun-netsec-lab', state: 'UP' }
      ]
    : [
        { name: 'eth0', ip: '192.168.1.100', netmask: '255.255.255.0', mac: '2c:cf:67:4a:11:09', state: 'UP' },
        { name: 'wlan0', ip: '192.168.1.105', netmask: '255.255.255.0', mac: '2c:cf:67:4a:11:0a', state: 'UP', ssid: 'PiLab-5G', signalDbm: -52 },
        { name: 'tailscale0', ip: meta.tailscaleIp || '100.88.14.12', netmask: '255.192.0.0', mac: 'ts-wireguard-mesh', state: 'UP' }
      ];

  const portsList =
    meta.ds && Array.isArray(meta.ds.listeningPorts) && meta.ds.listeningPorts.length > 0
      ? meta.ds.listeningPorts
      : meta.isKali
      ? KALI_LISTENING_PORTS
      : DEFAULT_LISTENING_PORTS;

  return {
    interfaces,
    listeningPorts: portsList,
    ports: portsList,
    sockets: portsList,
    forwards,
    tunnels: forwards
  };
}

// ============================================================================
// 8. TAILSCALE MESH VPN & KALI LINUX NETSEC OPERATIONS
// ============================================================================

const DEFAULT_TAILSCALE_PEERS = [
  {
    id: 'ts-peer-kali',
    hostname: 'kali-vm',
    ip: '100.104.28.64',
    magicDns: 'kali-vm.tailnet.ts.net',
    os: 'Kali GNU/Linux Rolling (2026.1)',
    osType: 'kali-linux',
    online: true,
    relay: 'direct',
    latencyMs: 3.8,
    sshOpen: true,
    isSimulator: true
  },
  {
    id: 'ts-peer-pi5',
    hostname: 'raspberrypi-5',
    ip: '100.88.14.12',
    magicDns: 'raspberrypi-5.tailnet.ts.net',
    os: 'Debian GNU/Linux 12 (bookworm)',
    osType: 'raspberry-pi',
    online: true,
    relay: 'direct',
    latencyMs: 2.4,
    sshOpen: true,
    isSimulator: true
  },
  {
    id: 'ts-peer-win',
    hostname: 'windows-workstation',
    ip: '100.64.10.5',
    magicDns: 'windows-workstation.tailnet.ts.net',
    os: 'Windows 11 Pro',
    osType: 'windows',
    online: true,
    relay: 'local',
    latencyMs: 0.4,
    sshOpen: false,
    isSimulator: true
  },
  {
    id: 'ts-peer-vps',
    hostname: 'cloud-vps-exit',
    ip: '100.119.44.90',
    magicDns: 'cloud-vps-exit.tailnet.ts.net',
    os: 'Ubuntu 24.04 LTS',
    osType: 'linux-vm',
    online: true,
    relay: 'derp-nyc',
    latencyMs: 18.6,
    sshOpen: true,
    isSimulator: true
  }
];

async function safeDiscoverTailscalePeers() {
  try {
    const fn =
      (lanScannerMod && typeof lanScannerMod.discoverTailscalePeers === 'function'
        ? lanScannerMod.discoverTailscalePeers
        : null) ||
      (typeof require('./lan-scanner').discoverTailscalePeers === 'function'
        ? require('./lan-scanner').discoverTailscalePeers
        : null);
    if (fn) {
      const res = await fn();
      if (res && typeof res === 'object') return res;
    }
  } catch (_) {}

  const winHost = (os.hostname() || 'windows-workstation').toLowerCase();
  return {
    installed: false,
    localNode: {
      ip: '',
      hostname: winHost,
      magicDns: '',
      online: false,
      status: 'Not Installed'
    },
    peers: []
  };
}

async function getTailscaleStatus(sessionId) {
  const meta = getSessionTargetMeta(sessionId);
  const isMockSession = Boolean(isTestMode() && meta.session && meta.session.mode === 'demo' && meta.ds);
  const sid = (meta.session && (meta.session.sessionId || meta.session.id)) || sessionId || null;
  const localDiscovery = await safeDiscoverTailscalePeers();
  const localNode = localDiscovery.localNode || {};
  const winHost = localNode.hostname || os.hostname() || 'windows-workstation';

  const localHost = {
    installed: Boolean(localDiscovery.installed),
    online: Boolean(localNode.online),
    ip: localNode.ip || (isMockSession ? '100.64.10.5' : ''),
    hostname: winHost,
    magicDns: localNode.magicDns || (isMockSession ? `${String(winHost).toLowerCase()}.tailnet.ts.net` : ''),
    status: localNode.status || (localDiscovery.installed ? 'Running' : isMockSession ? 'Test Mock Active' : 'Not Installed')
  };

  let remoteSession = {
    connected: Boolean(meta.session && meta.session.connected !== false),
    sessionId: sid,
    osType: meta.osType,
    connectionVia: meta.connectionVia,
    tailscaleEnabled: Boolean(isMockSession || (meta.tailscaleIp && /^100\./.test(meta.tailscaleIp))),
    ip: meta.tailscaleIp || '',
    ipv6: meta.ipv6 || '',
    hostname: meta.hostname || '',
    magicDns: meta.magicDns || '',
    tailnet: meta.tailnet || '',
    sshEnabled: Boolean(meta.sshEnabled),
    relayMode: meta.relayMode || 'none',
    derpRegion: meta.derpRegion || '',
    version: meta.version || ''
  };

  let remoteJsonPeers = [];
  if (isRealSsh(sessionId)) {
    try {
      const res = await sshManager.execCommand(sessionId, 'tailscale status --json 2>/dev/null || true');
      if (res && res.stdout && res.stdout.trim().startsWith('{')) {
        const parsed = JSON.parse(res.stdout);
        const selfNode = parsed.Self || {};
        const tsIps = Array.isArray(selfNode.TailscaleIPs) ? selfNode.TailscaleIPs : [];
        const ipv4 = tsIps.find((ip) => !ip.includes(':')) || '';
        const ipv6 = tsIps.find((ip) => ip.includes(':')) || '';
        const dnsName = String(selfNode.DNSName || '').replace(/\.$/, '');
        remoteSession = {
          ...remoteSession,
          tailscaleEnabled: parsed.BackendState === 'Running' || Boolean(ipv4),
          ip: ipv4,
          ipv6,
          hostname: selfNode.HostName || remoteSession.hostname,
          magicDns: dnsName || remoteSession.magicDns,
          tailnet: parsed.MagicDNSSuffix || '',
          relayMode: parsed.BackendState === 'Running' ? (selfNode.Relay ? 'derp' : 'direct') : 'none',
          derpRegion: selfNode.Relay ? String(selfNode.Relay).toUpperCase() : '',
          version: parsed.Version || ''
        };
        if (parsed.Peer && typeof parsed.Peer === 'object') {
          remoteJsonPeers = Object.entries(parsed.Peer).map(([key, p], idx) => {
            const ips = Array.isArray(p.TailscaleIPs) ? p.TailscaleIPs : [];
            const pIp = ips.find((i) => !i.includes(':')) || ips[0] || '';
            const pHost = p.HostName || `peer-${idx + 1}`;
            const pOs = p.OS || 'linux';
            return {
              id: `ts-remote-${idx}-${key.slice(0, 6)}`,
              hostname: pHost,
              ip: pIp,
              magicDns: String(p.DNSName || '').replace(/\.$/, ''),
              os: pOs,
              osType: /kali/i.test(pHost) || /kali/i.test(pOs) ? 'kali-linux' : /pi|raspbian/i.test(pHost) ? 'raspberry-pi' : 'linux-vm',
              online: Boolean(p.Online),
              relay: p.CurAddr ? 'direct' : (p.Relay ? `derp:${p.Relay}` : 'offline'),
              latencyMs: null,
              sshOpen: Boolean(p.Online),
              isSimulator: false
            };
          });
        }
      } else {
        remoteSession.tailscaleEnabled = false;
      }
    } catch (_) {
      remoteSession.tailscaleEnabled = false;
    }
  }

  const demoPeers =
    isMockSession && meta.ds && meta.ds.tailscale && Array.isArray(meta.ds.tailscale.peers)
      ? meta.ds.tailscale.peers
      : [];
  const discoveredPeers = Array.isArray(localDiscovery.peers)
    ? localDiscovery.peers.filter((p) => !p.isSimulator)
    : [];

  const peerMap = new Map();
  const addPeerCandidate = (p, idx) => {
    if (!p || typeof p !== 'object') return;
    const ip = p.ip || p.tailscaleIp || '';
    const hostname = p.hostname || p.name || ip || `peer-${idx}`;
    const key = ip || hostname;
    if (!key) return;

    const existing = peerMap.get(key) || {};
    const mergedIp = ip || existing.ip || '';
    const mergedHost = String(hostname).split(' ')[0].replace(/\.tailnet\.ts\.net$/, '');
    const isKaliPeer =
      p.osType === 'kali-linux' ||
      existing.osType === 'kali-linux' ||
      /kali/i.test(mergedHost) ||
      /kali/i.test(p.os || '');
    const isPiPeer =
      p.osType === 'raspberry-pi' ||
      existing.osType === 'raspberry-pi' ||
      /raspberry|\bpi\b/i.test(mergedHost);

    const osType = isKaliPeer
      ? 'kali-linux'
      : isPiPeer
      ? 'raspberry-pi'
      : p.osType || existing.osType || 'linux-vm';

    const relay = p.relay || existing.relay || 'direct';
    const isCurrentSession = Boolean(
      (mergedIp && remoteSession.ip && mergedIp === remoteSession.ip) ||
        (mergedHost && remoteSession.hostname && mergedHost === remoteSession.hostname) ||
        (p.magicDns && remoteSession.magicDns && p.magicDns === remoteSession.magicDns)
    );

    peerMap.set(key, {
      id: p.id || existing.id || `ts-peer-${mergedHost}`,
      hostname: mergedHost,
      ip: mergedIp,
      magicDns: p.magicDns || existing.magicDns || '',
      os: p.os || existing.os || 'Linux',
      osType,
      online: p.online !== undefined ? Boolean(p.online) : existing.online !== undefined ? existing.online : true,
      relay,
      latencyMs: p.latencyMs !== undefined ? p.latencyMs : (existing.latencyMs !== undefined ? existing.latencyMs : null),
      sshOpen: p.sshOpen !== undefined ? Boolean(p.sshOpen) : existing.sshOpen !== undefined ? existing.sshOpen : true,
      isCurrentSession,
      isSimulator: Boolean(p.isSimulator)
    });
  };

  if (isMockSession) {
    DEFAULT_TAILSCALE_PEERS.forEach(addPeerCandidate);
    demoPeers.forEach(addPeerCandidate);
  }
  discoveredPeers.forEach(addPeerCandidate);
  remoteJsonPeers.forEach(addPeerCandidate);

  const peers = Array.from(peerMap.values());
  return {
    localHost,
    remoteSession,
    peers
  };
}

async function pingTailscalePeer(sessionId, targetIpOrHost) {
  const rawTarget =
    targetIpOrHost === undefined || targetIpOrHost === null || String(targetIpOrHost).trim() === ''
      ? (isTestMode() ? '100.104.28.64' : '')
      : String(targetIpOrHost).trim();
  if (!rawTarget) {
    throw new Error('Target IP or hostname is required.');
  }
  if (rawTarget.startsWith('-')) {
    throw new Error('Invalid or unsafe targetIpOrHost: flag injection is not allowed');
  }
  const target = assertSafeIdentifier(rawTarget, 'targetIpOrHost', /^[a-zA-Z0-9._:-]{1,128}$/);
  const escapedTarget = escapeShellArg(target);

  if (isRealSsh(sessionId)) {
    const res = await sshManager.execCommand(
      sessionId,
      `tailscale ping --timeout=2s -c 1 ${escapedTarget} 2>&1 || ping -c 1 -W 2 ${escapedTarget} 2>&1`
    );
    const rawOutput = String((res && (res.stdout || res.stderr)) || '').trim();
    const reachable = Boolean(rawOutput && /pong from|bytes from/i.test(rawOutput));
    const latMatch = rawOutput.match(/in\s+([\d.]+)\s*ms/i) || rawOutput.match(/time=([\d.]+)\s*ms/i);
    const latencyMs = latMatch ? Number(parseFloat(latMatch[1]).toFixed(1)) : null;
    const isDerp = /via DERP/i.test(rawOutput) && !/via \d+\.\d+\.\d+\.\d+/i.test(rawOutput);
    return {
      target,
      reachable,
      latencyMs,
      path: !reachable ? 'unreachable' : isDerp ? 'DERP relay' : 'direct P2P (WireGuard)',
      rawOutput
    };
  }

  const ds = getEffectiveDemoState(sessionId);
  if (!isTestMode() || !ds) {
    throw noSessionError();
  }

  const isDerpPeer = target.includes('100.119.44.90') || /vps|exit/i.test(target);
  const isPiPeer = target.includes('100.88.14.12') || /raspberry|pi/i.test(target);
  const hostLabel = isDerpPeer
    ? 'cloud-vps-exit'
    : isPiPeer
    ? 'raspberrypi-5'
    : target.includes('100.64.10.5')
    ? 'windows-workstation'
    : 'kali-vm';
  const ipLabel = /^\d+\.\d+\.\d+\.\d+$/.test(target)
    ? target
    : isDerpPeer
    ? '100.119.44.90'
    : isPiPeer
    ? '100.88.14.12'
    : '100.104.28.64';

  const latencyMs = isDerpPeer
    ? Number((17.2 + Math.random() * 2.6).toFixed(1))
    : Number((2.8 + Math.random() * 2.1).toFixed(1));
  const path = isDerpPeer ? 'DERP relay' : 'direct P2P (WireGuard)';
  const rawOutput = isDerpPeer
    ? `pong from ${hostLabel} (${ipLabel}) via DERP(nyc) in ${latencyMs}ms`
    : `pong from ${hostLabel} (${ipLabel}) via DERP(nyc) in 14.4ms\npong from ${hostLabel} (${ipLabel}) via 192.168.122.45:41641 in ${latencyMs}ms`;

  return {
    target,
    reachable: true,
    latencyMs,
    path,
    rawOutput
  };
}

async function enableTailscaleSsh(sessionId) {
  if (isRealSsh(sessionId)) {
    const runner =
      typeof sshManager.execSudoCommand === 'function'
        ? (c) => sshManager.execSudoCommand(sessionId, c)
        : (c) => sshManager.execCommand(sessionId, `sudo ${c}`);
    const res = await runner('tailscale up --ssh 2>&1');
    const stdout = String((res && (res.stdout || res.stderr)) || '').trim();
    if (res && res.exitCode && res.exitCode !== 0) {
      throw new Error(stdout || 'Failed to enable Tailscale SSH');
    }
    const status = await getTailscaleStatus(sessionId);
    return {
      sshEnabled: true,
      stdout: stdout || 'Tailscale SSH enabled.',
      status
    };
  }

  const meta = getSessionTargetMeta(sessionId);
  const ds = meta.ds;
  if (!isTestMode() || !ds) {
    throw noSessionError();
  }

  if (!ds.tailscale || typeof ds.tailscale !== 'object') {
    ds.tailscale = {
      sshEnabled: true,
      self: {
        ip: meta.tailscaleIp,
        hostname: meta.hostname,
        magicDns: meta.magicDns,
        sshEnabled: true
      }
    };
  } else {
    ds.tailscale.sshEnabled = true;
    if (ds.tailscale.self && typeof ds.tailscale.self === 'object') {
      ds.tailscale.self.sshEnabled = true;
    }
  }

  const res = await sshManager.execCommand(sessionId, 'sudo tailscale up --ssh');
  const stdout = ((res && (res.stdout || res.stderr)) || '').trim();
  const status = await getTailscaleStatus(sessionId);
  return {
    sshEnabled: true,
    stdout: stdout || `[Tailscale SSH] Enabled Tailscale SSH server on ${meta.hostname}.`,
    status
  };
}

async function runNetSecAudit(sessionId, { target = '127.0.0.1', mode = 'quick' } = {}) {
  const startMs = Date.now();
  const meta = getSessionTargetMeta(sessionId);
  const rawTarget =
    target === undefined || target === null || String(target).trim() === ''
      ? '127.0.0.1'
      : String(target).trim();
  if (rawTarget.startsWith('-')) {
    throw new Error('Invalid or unsafe audit target: flag injection is not allowed');
  }
  const cleanTarget = assertSafeIdentifier(rawTarget, 'audit target', /^[a-zA-Z0-9._:-]{1,128}$/);
  const escapedTarget = escapeShellArg(cleanTarget);
  const cleanMode = String(mode || 'quick').trim().toLowerCase() || 'quick';
  if (!['quick', 'full', 'service', 'syn'].includes(cleanMode)) {
    throw new Error(`Invalid or unsafe audit mode: ${mode}`);
  }

  if (isRealSsh(sessionId)) {
    const topCount = cleanMode === 'full' ? 100 : 25;
    const res = await sshManager.execCommand(
      sessionId,
      `nmap -sV -T4 --top-ports ${topCount} -- ${escapedTarget} 2>/dev/null || ss -tulnp 2>/dev/null || ss -tuln 2>/dev/null`
    );
    const rawOutput = String((res && res.stdout) || '').trim();
    const openPorts = [];
    for (const line of rawOutput.split(/\r?\n/)) {
      const m = line.trim().match(/^(\d+)\/(tcp|udp)\s+(open|filtered|closed)\s+(\S+)(?:\s+(.*))?$/i);
      if (m && m[3].toLowerCase() === 'open') {
        openPorts.push({
          port: Number(m[1]),
          protocol: m[2].toLowerCase(),
          state: 'open',
          service: m[4],
          version: (m[5] || 'Active Service').trim()
        });
      } else {
        // Fallback parser for ss -tuln/ss -tulnp output when nmap is not installed
        const sm = line.trim().match(/^(tcp|udp)\s+(LISTEN|UNCONN)\s+\d+\s+\d+\s+\S+:(\d+)\s+/i);
        if (sm) {
          const procM = line.match(/users:\(\("([^"]+)"/);
          openPorts.push({
            port: Number(sm[3]),
            protocol: sm[1].toLowerCase(),
            state: 'open',
            service: procM ? procM[1] : sm[1].toLowerCase(),
            version: sm[2]
          });
        }
      }
    }
    return {
      target: cleanTarget,
      mode: cleanMode,
      timestamp: Date.now(),
      durationMs: Math.max(10, Date.now() - startMs),
      openPorts,
      rawOutput
    };
  }

  if (!isTestMode() || !meta.ds) {
    throw noSessionError();
  }

  const isTargetKali =
    cleanTarget.includes('100.104.28.64') ||
    /kali/i.test(cleanTarget) ||
    ((cleanTarget === '127.0.0.1' || cleanTarget === 'localhost') && meta.isKali);

  const isTargetVps = cleanTarget.includes('100.119.44.90') || /vps|exit/i.test(cleanTarget);

  let openPorts;
  if (isTargetKali) {
    openPorts = [
      { port: 22, protocol: 'tcp', service: 'ssh', version: 'OpenSSH 9.7p1 Debian 7 + Tailscale SSH', state: 'open' },
      { port: 80, protocol: 'tcp', service: 'http', version: 'Apache httpd 2.4.61 ((Kali))', state: 'open' },
      { port: 3000, protocol: 'tcp', service: 'http', version: 'Node.js Express (Kali Recon API)', state: 'open' },
      { port: 8080, protocol: 'tcp', service: 'http-proxy', version: 'Burp Suite Pro Intercept Listener', state: 'open' },
      { port: 9050, protocol: 'tcp', service: 'tor-socks', version: 'Tor SOCKS5 Anonymizing Proxy', state: 'open' }
    ];
    if (cleanMode === 'full' || cleanMode === 'service' || cleanMode === 'syn') {
      openPorts.push({
        port: 4444,
        protocol: 'tcp',
        service: 'krb524',
        version: 'Metasploit multi/handler Reverse Shell Listener',
        state: 'open'
      });
    }
  } else if (isTargetVps) {
    openPorts = [
      { port: 22, protocol: 'tcp', service: 'ssh', version: 'OpenSSH 9.6p1 Ubuntu 3ubuntu13.5', state: 'open' },
      { port: 443, protocol: 'tcp', service: 'ssl/https', version: 'Caddy Tailnet Reverse Proxy', state: 'open' },
      { port: 41641, protocol: 'udp', service: 'wireguard', version: 'Tailscale WireGuard Mesh UDP Endpoint', state: 'open' }
    ];
  } else {
    openPorts = [
      { port: 22, protocol: 'tcp', service: 'ssh', version: 'OpenSSH 9.2p1 Debian 2+deb12u3 (protocol 2.0)', state: 'open' },
      { port: 80, protocol: 'tcp', service: 'http', version: 'nginx 1.22.1 (Raspberry Pi Telemetry Proxy)', state: 'open' },
      { port: 1880, protocol: 'tcp', service: 'http', version: 'Node-RED v4.0.2 IoT Automation Runtime', state: 'open' },
      { port: 8554, protocol: 'tcp', service: 'rtsp', version: 'libcamera-vid H.264 CSI Camera Stream', state: 'open' },
      { port: 8888, protocol: 'tcp', service: 'pigpio', version: 'pigpiod RP1 Southbridge GPIO Daemon', state: 'open' }
    ];
  }

  const durationMs = cleanMode === 'full' ? 680 : 340;
  const tableRows = openPorts
    .map((p) => {
      const col1 = `${p.port}/${p.protocol}`.padEnd(9, ' ');
      const col2 = p.state.padEnd(7, ' ');
      const col3 = p.service.padEnd(12, ' ');
      return `${col1}${col2}${col3}${p.version}`;
    })
    .join('\n');

  const rawOutput = [
    `Starting Nmap 7.95 ( https://nmap.org ) at ${new Date().toISOString()}`,
    `Nmap scan report for ${cleanTarget}`,
    `Host is up (0.0028s latency).`,
    `Not shown: ${25 - openPorts.length} closed tcp ports (conn-refused)`,
    `PORT     STATE  SERVICE     VERSION`,
    tableRows,
    ``,
    `Service detection performed. Please report any incorrect results at https://nmap.org/submit/ .`,
    `Nmap done: 1 IP address (1 host up) scanned in ${(durationMs / 1000).toFixed(2)} seconds`
  ].join('\n');

  return {
    target: cleanTarget,
    mode: cleanMode,
    timestamp: Date.now(),
    durationMs,
    openPorts,
    rawOutput
  };
}

module.exports = {
  escapeShellArg,
  assertSafeIdentifier,
  clearSessionCaches,
  getTelemetry,
  notifyCommandSpike,
  getGpioHeader,
  setGpioPin,
  getProcesses,
  killProcess,
  getServices,
  controlService,
  getServiceLogs,
  getCrontab,
  saveCrontab,
  getRaspiConfig,
  setRaspiConfig,
  getNetworkDetails,
  getTailscaleStatus,
  pingTailscalePeer,
  enableTailscaleSsh,
  runNetSecAudit
};
