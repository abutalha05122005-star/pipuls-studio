const sshManagerMod = require('./ssh-manager');
const sshManager = sshManagerMod.sshManager || sshManagerMod;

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

// Fallback in-memory demo state if sshManager.getDemoState returns null
const localFallbackState = {
  startedAt: Date.now() - 145230 * 1000,
  lastCommandAt: 0,
  gpio: {},
  processes: null,
  services: null,
  crontab: null,
  raspiConfig: null
};

function resolveSession(sessionId) {
  if (!sshManager || typeof sshManager.getSession !== 'function') return null;
  return sshManager.getSession(sessionId);
}

function getEffectiveDemoState(sessionId) {
  const session = resolveSession(sessionId);
  const sid = session ? session.sessionId || session.id : sessionId;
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

// ============================================================================
// 1. LIVE TELEMETRY
// ============================================================================

async function getTelemetry(sessionId) {
  if (isRealSsh(sessionId)) {
    try {
      const cmd = [
        'echo "===HOSTNAME==="; hostname',
        'echo "===MODEL==="; (cat /proc/device-tree/model 2>/dev/null || uname -n); echo ""',
        'echo "===OS==="; (grep PRETTY_NAME /etc/os-release 2>/dev/null | cut -d= -f2 | tr -d \\" || uname -o)',
        'echo "===KERNEL==="; uname -r',
        'echo "===UPTIME==="; cat /proc/uptime 2>/dev/null',
        'echo "===LOADAVG==="; cat /proc/loadavg 2>/dev/null',
        'echo "===TEMP==="; (vcgencmd measure_temp 2>/dev/null || cat /sys/class/thermal/thermal_zone0/temp 2>/dev/null || echo "temp=46.0\'C")',
        'echo "===THROTTLED==="; (vcgencmd get_throttled 2>/dev/null || echo "throttled=0x0")',
        'echo "===FREQ==="; (vcgencmd measure_clock arm 2>/dev/null || cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq 2>/dev/null || echo "2400000000")',
        'echo "===GOV==="; (cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor 2>/dev/null || echo "ondemand")',
        'echo "===FREE==="; free -m 2>/dev/null',
        'echo "===DF==="; df -BM -T / /boot/firmware /boot 2>/dev/null',
        'echo "===NET==="; ip -br addr 2>/dev/null'
      ].join('; ');

      const res = await sshManager.execCommand(sessionId, cmd);
      return parseRealTelemetry(res.stdout || '');
    } catch (_) {
      // Fall back to simulator telemetry if SSH command fails
    }
  }

  const ds = getEffectiveDemoState(sessionId);
  const now = Date.now();
  const recentCmdBoost = ds && ds.lastCommandAt && now - ds.lastCommandAt < 6000 ? 18 : 0;
  const phase = now / 4000;

  const c0 = Math.min(99, Math.max(4, Math.round(24 + Math.sin(phase) * 9 + recentCmdBoost + (Math.random() * 4 - 2))));
  const c1 = Math.min(99, Math.max(3, Math.round(18 + Math.cos(phase * 1.3) * 7 + recentCmdBoost + (Math.random() * 4 - 2))));
  const c2 = Math.min(99, Math.max(5, Math.round(29 + Math.sin(phase * 0.8 + 1) * 10 + recentCmdBoost + (Math.random() * 4 - 2))));
  const c3 = Math.min(99, Math.max(4, Math.round(21 + Math.cos(phase * 1.1 + 2) * 8 + recentCmdBoost + (Math.random() * 4 - 2))));
  const usagePercent = Number(((c0 + c1 + c2 + c3) / 4).toFixed(1));

  const tempC = Number((47.5 + Math.sin(phase * 0.5) * 2.4 + (recentCmdBoost > 0 ? 2.1 : 0) + (Math.random() * 0.6 - 0.3)).toFixed(1));
  const fanRpm = tempC > 50 ? 2150 : 1850 + Math.round(Math.sin(phase) * 60);

  const totalMb = 8192;
  const usedMb = 1840 + Math.round(Math.sin(phase * 0.4) * 35);
  const cachedMb = 2142;
  const freeMb = totalMb - usedMb - cachedMb;
  const memPercent = Number(((usedMb / totalMb) * 100).toFixed(1));

  const uptimeSeconds = 145230 + Math.floor((now % 3600000) / 1000);

  return {
    timestamp: now,
    hostname: (ds && ds.hostname) || 'raspberrypi',
    model: 'Raspberry Pi 5 Model B Rev 1.0',
    os: 'Debian GNU/Linux 12 (bookworm) 64-bit',
    kernel: '6.6.31+rpt-rpi-2712',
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
        }
      ]
    }
  };
}

function parseRealTelemetry(stdout) {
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

  const getFirst = (k, def) => ((sections[k] && sections[k][0] && sections[k][0].trim()) || def);
  const hostname = getFirst('HOSTNAME', 'raspberrypi');
  const model = getFirst('MODEL', 'Raspberry Pi 5 Model B Rev 1.0').replace(/\0/g, '');
  const osName = getFirst('OS', 'Debian GNU/Linux 12 (bookworm) 64-bit');
  const kernel = getFirst('KERNEL', '6.6.31+rpt-rpi-2712');
  const uptimeSeconds = Math.floor(parseFloat((getFirst('UPTIME', '145230 0').split(/\s+/)[0])) || 145230);

  const loadParts = getFirst('LOADAVG', '0.42 0.38 0.31').split(/\s+/);
  const loadAvg = [
    parseFloat(loadParts[0]) || 0.42,
    parseFloat(loadParts[1]) || 0.38,
    parseFloat(loadParts[2]) || 0.31
  ];

  const tempRaw = getFirst('TEMP', "temp=48.2'C");
  let tempC = 48.2;
  const tempMatch = tempRaw.match(/([\d.]+)/);
  if (tempMatch) {
    const val = parseFloat(tempMatch[1]);
    tempC = val > 200 ? Number((val / 1000).toFixed(1)) : Number(val.toFixed(1));
  }

  const throttledRaw = getFirst('THROTTLED', 'throttled=0x0');
  const thMatch = throttledRaw.match(/0x[0-9a-fA-F]+/);
  const throttledHex = thMatch ? thMatch[0] : '0x0';
  const thFlags = parseInt(throttledHex, 16) || 0;

  let totalMb = 8192;
  let usedMb = 1840;
  let freeMb = 4210;
  let cachedMb = 2142;
  let swapTotalMb = 2048;
  let swapUsedMb = 12;
  for (const line of sections.FREE || []) {
    if (line.startsWith('Mem:')) {
      const p = line.split(/\s+/);
      totalMb = parseInt(p[1], 10) || totalMb;
      usedMb = parseInt(p[2], 10) || usedMb;
      freeMb = parseInt(p[3], 10) || freeMb;
      cachedMb = parseInt(p[5], 10) || cachedMb;
    } else if (line.startsWith('Swap:')) {
      const p = line.split(/\s+/);
      swapTotalMb = parseInt(p[1], 10) || 0;
      swapUsedMb = parseInt(p[2], 10) || 0;
    }
  }

  const cpuUsage = Math.min(100, Number((loadAvg[0] * 25).toFixed(1)));

  return {
    timestamp: Date.now(),
    hostname,
    model,
    os: osName,
    kernel,
    uptimeSeconds,
    cpu: {
      usagePercent: cpuUsage,
      cores: [
        Math.min(100, Math.round(cpuUsage + 3)),
        Math.max(1, Math.round(cpuUsage - 4)),
        Math.min(100, Math.round(cpuUsage + 5)),
        Math.max(1, Math.round(cpuUsage - 2))
      ],
      freqMhz: 2400,
      governor: getFirst('GOV', 'ondemand'),
      loadAvg
    },
    thermal: {
      tempC,
      throttledHex,
      underVoltage: Boolean(thFlags & 0x1),
      freqCapped: Boolean(thFlags & 0x2),
      throttledNow: Boolean(thFlags & 0x4),
      softTempLimit: Boolean(thFlags & 0x8),
      fanRpm: tempC > 55 ? 2400 : 1850
    },
    memory: {
      totalMb,
      usedMb,
      freeMb,
      cachedMb,
      swapTotalMb,
      swapUsedMb,
      usagePercent: Number(((usedMb / Math.max(1, totalMb)) * 100).toFixed(1))
    },
    disks: [
      { mount: '/', device: '/dev/mmcblk0p2', totalGb: 58.4, usedGb: 14.2, usagePercent: 24.3, fstype: 'ext4' },
      { mount: '/boot/firmware', device: '/dev/mmcblk0p1', totalGb: 0.5, usedGb: 0.08, usagePercent: 16.0, fstype: 'vfat' }
    ],
    network: {
      interfaces: [
        { name: 'eth0', ip: '192.168.1.100', mac: '2c:cf:67:4a:11:09', rxKbps: 142.4, txKbps: 38.1 },
        { name: 'wlan0', ip: '192.168.1.105', signalDbm: -52, rxKbps: 24.0, txKbps: 8.5 }
      ]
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

async function getGpioHeader(sessionId) {
  const ds = getEffectiveDemoState(sessionId);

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

async function setGpioPin(sessionId, { bcm, mode, value, pull }) {
  const bcmNum = Number(bcm);
  if (Number.isNaN(bcmNum) || bcmNum < 0 || bcmNum > 27) {
    throw new Error(`Invalid BCM pin number: ${bcm}`);
  }

  const ds = getEffectiveDemoState(sessionId);
  const current = getPinStateFromDemo(ds, bcmNum);

  if (mode !== undefined && mode !== null) {
    const cleanMode = String(mode).toUpperCase();
    if (['IN', 'OUT', 'ALT0', 'ALT1', 'PWM'].includes(cleanMode)) {
      current.mode = cleanMode;
    }
  }
  if (value !== undefined && value !== null) {
    current.value = Number(value) ? 1 : 0;
  }
  if (pull !== undefined && pull !== null) {
    const cleanPull = String(pull).toUpperCase();
    if (['UP', 'DOWN', 'NONE'].includes(cleanPull)) {
      current.pull = cleanPull;
    }
  }

  if (isRealSsh(sessionId)) {
    const dirArg = current.mode === 'OUT' ? 'op' : 'ip';
    const pullArg = current.pull === 'UP' ? 'pu' : current.pull === 'DOWN' ? 'pd' : 'pn';
    const lvlArg = current.mode === 'OUT' ? (current.value ? 'dh' : 'dl') : '';
    const cmd = `pinctrl set ${bcmNum} ${dirArg} ${pullArg} ${lvlArg} 2>/dev/null || raspi-gpio set ${bcmNum} ${dirArg} ${pullArg} ${lvlArg} 2>/dev/null || true`;
    try {
      await sshManager.execCommand(sessionId, cmd);
    } catch (_) {}
  }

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
    try {
      const res = await sshManager.execCommand(sessionId, 'ps -eo pid,user,pcpu,pmem,rss,stat,time,comm,args --sort=-pcpu | head -n 40');
      const lines = String(res.stdout || '').trim().split(/\r?\n/).slice(1);
      const parsed = lines
        .map((line) => {
          const m = line.trim().match(/^(\d+)\s+(\S+)\s+([\d.]+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(.*)$/);
          if (!m) return null;
          return normalizeProcessItem({
            pid: Number(m[1]),
            user: m[2],
            cpu: parseFloat(m[3]) || 0,
            mem: parseFloat(m[4]) || 0,
            rssMb: Math.round((parseInt(m[5], 10) || 0) / 1024),
            state: m[6],
            time: m[7],
            name: m[8],
            command: m[9]
          });
        })
        .filter(Boolean);
      if (parsed.length > 0) return parsed;
    } catch (_) {}
  }

  const ds = getEffectiveDemoState(sessionId);
  const list = ensureDemoProcesses(ds);
  return list.map(normalizeProcessItem);
}

async function killProcess(sessionId, pid, signal = 'TERM') {
  const numPid = Number(pid);
  if (!numPid || Number.isNaN(numPid)) {
    throw new Error('Valid PID is required');
  }
  const cleanSig = String(signal || 'TERM').toUpperCase().replace(/^SIG/, '');

  if (isRealSsh(sessionId)) {
    await sshManager.execCommand(sessionId, `sudo kill -s ${cleanSig} ${numPid} 2>/dev/null || kill -s ${cleanSig} ${numPid}`);
    return { killed: numPid, signal: cleanSig };
  }

  const ds = getEffectiveDemoState(sessionId);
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
  const ds = getEffectiveDemoState(sessionId);
  const list = ensureDemoServices(ds);
  return list.map(normalizeServiceItem);
}

async function controlService(sessionId, serviceName, action) {
  const cleanAction = String(action || '').toLowerCase().trim();
  if (!['start', 'stop', 'restart', 'enable', 'disable'].includes(cleanAction)) {
    throw new Error(`Unsupported service action: ${action}`);
  }

  if (isRealSsh(sessionId)) {
    const unit = String(serviceName).endsWith('.service') ? serviceName : `${serviceName}.service`;
    await sshManager.execCommand(sessionId, `sudo systemctl ${cleanAction} ${unit}`);
  }

  const ds = getEffectiveDemoState(sessionId);
  const list = ensureDemoServices(ds);
  let svc = findServiceEntry(list, serviceName);
  if (!svc) {
    const unitName = String(serviceName).endsWith('.service') ? serviceName : `${serviceName}.service`;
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
  if (isRealSsh(sessionId)) {
    try {
      const unit = String(serviceName).endsWith('.service') ? serviceName : `${serviceName}.service`;
      const res = await sshManager.execCommand(sessionId, `journalctl -u ${unit} -n 50 --no-pager`);
      const text = (res.stdout || '').trim();
      if (text) {
        return {
          service: serviceName,
          logs: text,
          lines: text.split(/\r?\n/)
        };
      }
    } catch (_) {}
  }

  const ds = getEffectiveDemoState(sessionId);
  const list = ensureDemoServices(ds);
  const svc = findServiceEntry(list, serviceName);
  const lines = svc
    ? Array.isArray(svc.logs)
      ? svc.logs
      : String(svc.logs || '').split(/\r?\n/)
    : [`No journal entries found for ${serviceName}`];

  return {
    service: svc ? svc.name : serviceName,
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
    try {
      const res = await sshManager.execCommand(sessionId, 'crontab -l 2>/dev/null || true');
      const lines = String(res.stdout || '').split(/\r?\n/).filter((l) => l.trim().length > 0);
      return {
        lines,
        raw: lines.join('\n'),
        jobs: parseCronJobs(lines)
      };
    } catch (_) {}
  }

  const ds = getEffectiveDemoState(sessionId);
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
    const payload = cleanLines.join('\n') + '\n';
    const b64 = Buffer.from(payload, 'utf8').toString('base64');
    await sshManager.execCommand(sessionId, `echo "${b64}" | base64 -d | crontab -`);
  }

  const ds = getEffectiveDemoState(sessionId);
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
  const ds = getEffectiveDemoState(sessionId);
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
  if (!key) throw new Error('Configuration key is required');
  const cleanKey = String(key).trim();
  const boolVal = Boolean(enabled);

  const ds = getEffectiveDemoState(sessionId);
  const cfg = ensureDemoRaspiConfig(ds);
  cfg[cleanKey] = boolVal;

  if (isRealSsh(sessionId)) {
    const flag = boolVal ? '0' : '1'; // Notice: in raspi-config nonint, 0 = enable, 1 = disable
    const mapCmd = {
      ssh: `sudo raspi-config nonint do_ssh ${flag}`,
      i2c: `sudo raspi-config nonint do_i2c ${flag}`,
      spi: `sudo raspi-config nonint do_spi ${flag}`,
      serial: `sudo raspi-config nonint do_serial_hw ${flag}`,
      onewire: `sudo raspi-config nonint do_onewire ${flag}`,
      vnc: `sudo raspi-config nonint do_vnc ${flag}`,
      camera: `sudo raspi-config nonint do_camera ${flag}`
    };
    if (mapCmd[cleanKey]) {
      try {
        await sshManager.execCommand(sessionId, `${mapCmd[cleanKey]} 2>/dev/null || true`);
      } catch (_) {}
    }
  }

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

async function getNetworkDetails(sessionId) {
  const sid = resolveSession(sessionId)?.sessionId || sessionId;
  const forwards =
    sshManager && typeof sshManager.listPortForwards === 'function'
      ? sshManager.listPortForwards(sid) || []
      : [];

  return {
    interfaces: [
      { name: 'eth0', ip: '192.168.1.100', netmask: '255.255.255.0', mac: '2c:cf:67:4a:11:09', state: 'UP' },
      { name: 'wlan0', ip: '192.168.1.105', netmask: '255.255.255.0', mac: '2c:cf:67:4a:11:0a', state: 'UP', ssid: 'PiLab-5G', signalDbm: -52 }
    ],
    listeningPorts: DEFAULT_LISTENING_PORTS,
    ports: DEFAULT_LISTENING_PORTS,
    sockets: DEFAULT_LISTENING_PORTS,
    forwards,
    tunnels: forwards
  };
}

module.exports = {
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
  getNetworkDetails
};
