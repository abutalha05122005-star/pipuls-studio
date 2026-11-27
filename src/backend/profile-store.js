const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.resolve(__dirname, '../../data');
const PROFILES_FILE = path.join(DATA_DIR, 'profiles.json');
const SNIPPETS_FILE = path.join(DATA_DIR, 'snippets.json');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');

const DEFAULT_PROFILES = [
  {
    id: 'demo-pi5',
    name: 'Raspberry Pi 5 (Live Simulator)',
    host: 'raspberrypi.local',
    port: 22,
    username: 'pi',
    authType: 'demo',
    password: '',
    privateKeyPath: '',
    passphrase: '',
    defaultRemotePath: '/home/pi',
    color: '#ff2a6d',
    lastConnected: Date.now()
  },
  {
    id: 'local-pi',
    name: 'My Raspberry Pi (SSH)',
    host: '192.168.1.100',
    port: 22,
    username: 'pi',
    authType: 'password',
    password: '',
    privateKeyPath: '',
    passphrase: '',
    defaultRemotePath: '/home/pi',
    color: '#10b981',
    lastConnected: null
  }
];

const DEFAULT_SNIPPETS = [
  {
    id: 'snip-temp',
    title: 'SoC Core Temperature',
    command: 'vcgencmd measure_temp',
    category: 'Thermal & Power',
    description: 'Read current Broadcom SoC thermal sensor in Celsius',
    icon: 'thermometer',
    sudo: false
  },
  {
    id: 'snip-throttled',
    title: 'Throttle & Voltage Status',
    command: 'vcgencmd get_throttled',
    category: 'Thermal & Power',
    description: 'Check bitmask for under-voltage, frequency capping, or thermal throttling',
    icon: 'zap',
    sudo: false
  },
  {
    id: 'snip-clock-arm',
    title: 'ARM CPU Clock Frequency',
    command: 'vcgencmd measure_clock arm',
    category: 'Thermal & Power',
    description: 'Read real-time ARM Cortex-A76 clock speed in Hz',
    icon: 'cpu',
    sudo: false
  },
  {
    id: 'snip-volts-core',
    title: 'Core Voltage Level',
    command: 'vcgencmd measure_volts core',
    category: 'Thermal & Power',
    description: 'Read current VC4/VC7 core rail voltage',
    icon: 'activity',
    sudo: false
  },
  {
    id: 'snip-pinout',
    title: 'Physical 40-Pin Board Pinout',
    command: 'pinout',
    category: 'GPIO',
    description: 'Display ASCII diagram of Raspberry Pi 5 40-pin GPIO header & board specs',
    icon: 'grid',
    sudo: false
  },
  {
    id: 'snip-pinctrl',
    title: 'GPIO Pin States (pinctrl)',
    command: 'pinctrl get 2-27',
    category: 'GPIO',
    description: 'Inspect hardware pull resistors, alt modes, and drive levels for BCM 2..27',
    icon: 'sliders',
    sudo: false
  },
  {
    id: 'snip-df',
    title: 'Disk Space & Partitions',
    command: 'df -h',
    category: 'Storage',
    description: 'Human-readable filesystem usage across SD card / NVMe mounts',
    icon: 'hard-drive',
    sudo: false
  },
  {
    id: 'snip-lsblk',
    title: 'Block Devices & Partitions',
    command: 'lsblk',
    category: 'Storage',
    description: 'Tree view of all attached storage blocks, mmcblk0, and NVMe drives',
    icon: 'database',
    sudo: false
  },
  {
    id: 'snip-free',
    title: 'RAM & Swap Usage',
    command: 'free -h',
    category: 'System',
    description: 'Show used, free, shared, and cached LPDDR4X memory and swap',
    icon: 'layers',
    sudo: false
  },
  {
    id: 'snip-top',
    title: 'Top CPU Processes Snapshot',
    command: 'top -bn1 | head -n 20',
    category: 'System',
    description: 'Batch snapshot of load averages and highest CPU/RAM tasks',
    icon: 'bar-chart-2',
    sudo: false
  },
  {
    id: 'snip-dmesg',
    title: 'Recent Kernel Ring Buffer',
    command: 'dmesg -T | tail -n 30',
    category: 'System',
    description: 'View last 30 hardware/driver events with human-readable timestamps',
    icon: 'terminal',
    sudo: false
  },
  {
    id: 'snip-lsusb',
    title: 'Connected USB Devices',
    command: 'lsusb',
    category: 'System',
    description: 'List all USB buses and attached peripherals',
    icon: 'usb',
    sudo: false
  },
  {
    id: 'snip-ip-addr',
    title: 'Network Interfaces & IPs',
    command: 'ip -br addr',
    category: 'Network',
    description: 'Concise overview of eth0, wlan0, lo IPv4/IPv6 addresses and link states',
    icon: 'wifi',
    sudo: false
  },
  {
    id: 'snip-iwconfig',
    title: 'Wi-Fi Signal & Link Quality',
    command: 'iwconfig',
    category: 'Network',
    description: 'Inspect wireless SSID, frequency band, bit rate, and RSSI dBm level',
    icon: 'radio',
    sudo: false
  },
  {
    id: 'snip-systemd-failed',
    title: 'Failed Systemd Units',
    command: 'systemctl --failed',
    category: 'Services',
    description: 'Check if any background systemd daemons have crashed or failed to start',
    icon: 'alert-circle',
    sudo: false
  },
  {
    id: 'snip-apt-upgrade',
    title: 'Check Upgradable APT Packages',
    command: 'sudo apt update && sudo apt list --upgradable',
    category: 'System',
    description: 'Refresh Debian Bookworm repositories and list pending package updates',
    icon: 'package',
    sudo: true
  },
  {
    id: 'snip-reboot',
    title: 'Reboot Raspberry Pi',
    command: 'sudo reboot',
    category: 'System',
    description: 'Safely restart the Raspberry Pi operating system',
    icon: 'refresh-cw',
    sudo: true
  }
];

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readJsonFile(filePath, defaultData) {
  ensureDataDir();
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, JSON.stringify(defaultData, null, 2), 'utf8');
    return JSON.parse(JSON.stringify(defaultData));
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw || !raw.trim()) {
      fs.writeFileSync(filePath, JSON.stringify(defaultData, null, 2), 'utf8');
      return JSON.parse(JSON.stringify(defaultData));
    }
    return JSON.parse(raw);
  } catch (err) {
    return JSON.parse(JSON.stringify(defaultData));
  }
}

function writeJsonFile(filePath, data) {
  ensureDataDir();
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

// Initialize files on module load
ensureDataDir();
if (!fs.existsSync(PROFILES_FILE)) {
  writeJsonFile(PROFILES_FILE, DEFAULT_PROFILES);
}
if (!fs.existsSync(SNIPPETS_FILE)) {
  writeJsonFile(SNIPPETS_FILE, DEFAULT_SNIPPETS);
}
if (!fs.existsSync(HISTORY_FILE)) {
  writeJsonFile(HISTORY_FILE, []);
}

function getProfiles() {
  const list = readJsonFile(PROFILES_FILE, DEFAULT_PROFILES);
  return Array.isArray(list) ? list : DEFAULT_PROFILES;
}

function saveProfile(profile) {
  if (!profile || typeof profile !== 'object') {
    throw new Error('Invalid profile object');
  }
  const profiles = getProfiles();
  const id = profile.id || `pi-${crypto.randomBytes(4).toString('hex')}`;
  const idx = profiles.findIndex((p) => p.id === id);

  const normalized = {
    id,
    name: profile.name || profile.host || 'Raspberry Pi',
    host: profile.host || 'raspberrypi.local',
    port: Number(profile.port) || 22,
    username: profile.username || 'pi',
    authType: profile.authType || 'password',
    password: profile.password !== undefined ? profile.password : (idx >= 0 ? profiles[idx].password : ''),
    privateKeyPath: profile.privateKeyPath !== undefined ? profile.privateKeyPath : (idx >= 0 ? profiles[idx].privateKeyPath : ''),
    passphrase: profile.passphrase !== undefined ? profile.passphrase : (idx >= 0 ? profiles[idx].passphrase : ''),
    defaultRemotePath: profile.defaultRemotePath || (idx >= 0 ? profiles[idx].defaultRemotePath : '/home/pi') || '/home/pi',
    color: profile.color || (idx >= 0 ? profiles[idx].color : '#10b981') || '#10b981',
    lastConnected: profile.lastConnected !== undefined ? profile.lastConnected : (idx >= 0 ? profiles[idx].lastConnected : null)
  };

  if (idx >= 0) {
    profiles[idx] = { ...profiles[idx], ...normalized };
  } else {
    profiles.push(normalized);
  }
  writeJsonFile(PROFILES_FILE, profiles);
  return normalized;
}

function deleteProfile(id) {
  const profiles = getProfiles();
  const filtered = profiles.filter((p) => p.id !== id);
  writeJsonFile(PROFILES_FILE, filtered);
  return filtered;
}

function getSnippets() {
  const list = readJsonFile(SNIPPETS_FILE, DEFAULT_SNIPPETS);
  return Array.isArray(list) ? list : DEFAULT_SNIPPETS;
}

function saveSnippet(snippet) {
  if (!snippet || typeof snippet !== 'object') {
    throw new Error('Invalid snippet object');
  }
  const snippets = getSnippets();
  const id = snippet.id || `snip-${crypto.randomBytes(4).toString('hex')}`;
  const idx = snippets.findIndex((s) => s.id === id);

  const normalized = {
    id,
    title: snippet.title || snippet.command || 'Custom Command',
    command: snippet.command || 'echo "Hello Pi"',
    category: snippet.category || 'Custom',
    description: snippet.description || '',
    icon: snippet.icon || 'terminal',
    sudo: Boolean(snippet.sudo)
  };

  if (idx >= 0) {
    snippets[idx] = { ...snippets[idx], ...normalized };
  } else {
    snippets.push(normalized);
  }
  writeJsonFile(SNIPPETS_FILE, snippets);
  return normalized;
}

function deleteSnippet(id) {
  const snippets = getSnippets();
  const filtered = snippets.filter((s) => s.id !== id);
  writeJsonFile(SNIPPETS_FILE, filtered);
  return filtered;
}

function getHistory() {
  const list = readJsonFile(HISTORY_FILE, []);
  return Array.isArray(list) ? list : [];
}

function addHistory(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const history = getHistory();
  const item = {
    id: entry.id || `hist-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    sessionId: entry.sessionId || 'demo',
    command: entry.command || '',
    exitCode: entry.exitCode !== undefined ? Number(entry.exitCode) : 0,
    durationMs: entry.durationMs !== undefined ? Number(entry.durationMs) : 0,
    timestamp: entry.timestamp || Date.now(),
    stdoutPreview: String(entry.stdoutPreview || entry.stdout || '').slice(0, 500)
  };
  history.unshift(item);
  if (history.length > 200) {
    history.length = 200;
  }
  writeJsonFile(HISTORY_FILE, history);
  return item;
}

function clearHistory() {
  writeJsonFile(HISTORY_FILE, []);
  return [];
}

module.exports = {
  getProfiles,
  saveProfile,
  deleteProfile,
  getSnippets,
  saveSnippet,
  deleteSnippet,
  getHistory,
  addHistory,
  clearHistory
};
