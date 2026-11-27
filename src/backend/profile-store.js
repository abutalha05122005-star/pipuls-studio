const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.resolve(__dirname, '../../data');
const PROFILES_FILE = path.join(DATA_DIR, 'profiles.json');
const SNIPPETS_FILE = path.join(DATA_DIR, 'snippets.json');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const KNOWN_HOSTS_FILE = path.join(DATA_DIR, 'known_hosts.json');
const VAULT_KEY_FILE = path.join(DATA_DIR, '.vault.key');

const ENC_PREFIX = 'enc:gcm:v1:';
let cachedDerivedKey = null;

const DEFAULT_KNOWN_HOSTS = [
  {
    id: 'kh-demo-pi5',
    host: 'raspberrypi.local',
    port: 22,
    hostPort: 'raspberrypi.local:22',
    keyType: 'ed25519',
    algorithm: 'ssh-ed25519',
    fingerprint: 'SHA256:pPulseRpi5Sim9xK2mN8vQ4rT7wY1zL5cB3nF6hJ0k=',
    status: 'verified',
    trusted: true,
    firstSeen: Date.now() - 86400000,
    lastVerified: Date.now()
  },
  {
    id: 'kh-demo-kali-ts',
    host: '100.104.28.64',
    port: 22,
    hostPort: '100.104.28.64:22',
    keyType: 'ed25519',
    algorithm: 'ssh-ed25519',
    fingerprint: 'SHA256:pPulseKaliTs8vL3mP9qR2wX5yZ7aB1cD4eF6gH8jK=',
    status: 'verified',
    trusted: true,
    firstSeen: Date.now() - 86400000,
    lastVerified: Date.now()
  }
];

const DEFAULT_PROFILES = [
  {
    id: 'demo-pi5',
    name: 'Raspberry Pi 5 (Live Simulator)',
    host: 'raspberrypi.local',
    tailscaleIp: '100.88.14.12',
    magicDns: 'raspberrypi-5.tailnet.ts.net',
    port: 22,
    username: 'pi',
    osType: 'raspberry-pi',
    connectionVia: 'lan',
    authType: 'demo',
    password: '',
    privateKeyPath: '',
    passphrase: '',
    defaultRemotePath: '/home/pi',
    color: '#ff2a6d',
    lastConnected: Date.now()
  },
  {
    id: 'demo-kali-ts',
    name: 'Kali Linux VM (Tailscale Mesh Simulator)',
    host: '100.104.28.64',
    tailscaleIp: '100.104.28.64',
    magicDns: 'kali-vm.tailnet.ts.net',
    port: 22,
    username: 'kali',
    osType: 'kali-linux',
    connectionVia: 'tailscale',
    authType: 'demo',
    password: '',
    privateKeyPath: '',
    passphrase: '',
    defaultRemotePath: '/home/kali',
    color: '#06b6d4',
    lastConnected: null
  },
  {
    id: 'real-kali-ts',
    name: 'My Kali VM (Tailscale 100.x.y.z)',
    host: '100.100.100.100',
    tailscaleIp: '100.100.100.100',
    magicDns: 'kali.tailnet.ts.net',
    port: 22,
    username: 'kali',
    osType: 'kali-linux',
    connectionVia: 'tailscale',
    authType: 'password',
    password: '',
    privateKeyPath: '',
    passphrase: '',
    defaultRemotePath: '/home/kali',
    color: '#8b5cf6',
    lastConnected: null
  },
  {
    id: 'local-pi',
    name: 'My Raspberry Pi (SSH / Tailscale)',
    host: '192.168.1.100',
    tailscaleIp: '',
    magicDns: '',
    port: 22,
    username: 'pi',
    osType: 'raspberry-pi',
    connectionVia: 'lan',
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
  },
  // Tailscale Mesh Snippets
  {
    id: 'snip-ts-status',
    title: 'Tailscale Mesh Status',
    command: 'tailscale status',
    category: 'Tailscale Mesh',
    description: 'Show all Tailnet mesh peers, Tailscale IPs, and direct/DERP relay paths',
    icon: 'share-2',
    sudo: false
  },
  {
    id: 'snip-ts-ip',
    title: 'Tailscale IPv4 Address',
    command: 'tailscale ip -4',
    category: 'Tailscale Mesh',
    description: "Display this machine's Tailscale IPv4 address (100.x.y.z)",
    icon: 'globe',
    sudo: false
  },
  {
    id: 'snip-ts-netcheck',
    title: 'Tailscale DERP & NAT Netcheck',
    command: 'tailscale netcheck',
    category: 'Tailscale Mesh',
    description: 'Analyze UDP/STUN/DERP mesh connectivity and nearest relay latency',
    icon: 'activity',
    sudo: false
  },
  {
    id: 'snip-ts-ssh',
    title: 'Enable Tailscale SSH Server',
    command: 'sudo tailscale up --ssh',
    category: 'Tailscale Mesh',
    description: 'Enable Tailscale SSH server on remote host for key-free Tailnet auth',
    icon: 'shield',
    sudo: true
  },
  {
    id: 'snip-ts-iface',
    title: 'Tailscale0 WireGuard Interface',
    command: 'ip -br addr show tailscale0',
    category: 'Tailscale Mesh',
    description: 'Inspect Tailscale WireGuard tunnel interface status',
    icon: 'lock',
    sudo: false
  },
  // Kali & NetSec Snippets
  {
    id: 'snip-kali-nmap',
    title: 'Nmap Quick Service Audit',
    command: 'nmap -sV -T4 --top-ports 50 127.0.0.1',
    category: 'Kali & NetSec',
    description: 'Quick Nmap top-50 service & version scan',
    icon: 'crosshair',
    sudo: false
  },
  {
    id: 'snip-kali-sockets',
    title: 'Audit Listening TCP/UDP Sockets',
    command: 'ss -tulnp',
    category: 'Kali & NetSec',
    description: 'Audit all listening TCP/UDP sockets and owning processes',
    icon: 'server',
    sudo: false
  },
  {
    id: 'snip-kali-routes',
    title: 'Routing Table & ARP Neighbors',
    command: 'ip route && arp -a',
    category: 'Kali & NetSec',
    description: 'Inspect routing table and local ARP neighbors',
    icon: 'git-branch',
    sudo: false
  },
  {
    id: 'snip-kali-firewall',
    title: 'Firewall & Iptables Audit',
    command: 'sudo ufw status verbose || sudo iptables -L -n -v',
    category: 'Kali & NetSec',
    description: 'Check active firewall rules and packet counters',
    icon: 'shield',
    sudo: true
  },
  {
    id: 'snip-kali-fingerprint',
    title: 'Kernel & OS Distro Fingerprint',
    command: 'uname -a && cat /etc/os-release',
    category: 'Kali & NetSec',
    description: 'Inspect kernel and OS distribution fingerprint',
    icon: 'cpu',
    sudo: false
  }
];

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function getVaultKey() {
  if (cachedDerivedKey) return cachedDerivedKey;
  ensureDataDir();
  let masterHex = '';
  if (fs.existsSync(VAULT_KEY_FILE)) {
    try {
      masterHex = fs.readFileSync(VAULT_KEY_FILE, 'utf8').trim();
    } catch (_) {
      masterHex = '';
    }
  }
  if (!masterHex || masterHex.length < 32) {
    masterHex = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(VAULT_KEY_FILE, masterHex, { encoding: 'utf8', mode: 0o600 });
  }
  let username = 'pipulse';
  try {
    username = os.userInfo().username || 'pipulse';
  } catch (_) {}
  const salt = `pipulse-vault-v1:${os.hostname()}:${username}`;
  cachedDerivedKey = crypto.scryptSync(masterHex, salt, 32);
  return cachedDerivedKey;
}

function encryptSecret(plaintext) {
  if (plaintext === undefined || plaintext === null) return '';
  const str = String(plaintext);
  if (!str || str.startsWith(ENC_PREFIX)) return str;
  const key = getVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(str, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptSecret(value) {
  if (value === undefined || value === null) return '';
  const str = String(value);
  if (!str) return '';
  if (!str.startsWith(ENC_PREFIX)) return str;
  try {
    const rest = str.slice(ENC_PREFIX.length);
    const parts = rest.split(':');
    if (parts.length < 3) return '';
    const iv = Buffer.from(parts[0], 'hex');
    const tag = Buffer.from(parts[1], 'hex');
    const encrypted = Buffer.from(parts.slice(2).join(':'), 'hex');
    const key = getVaultKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return decrypted.toString('utf8');
  } catch (_) {
    return '';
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

function normalizeProfileObject(profile, existing = {}) {
  const host = profile.host || existing.host || 'raspberrypi.local';
  const username = profile.username || existing.username || (profile.osType === 'kali-linux' ? 'kali' : 'pi');
  const isTailscaleHost = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) || /\.ts\.net$/i.test(host);
  const connectionVia =
    profile.connectionVia ||
    existing.connectionVia ||
    (isTailscaleHost || profile.authType === 'tailscale-ssh' ? 'tailscale' : 'lan');
  const osType =
    profile.osType ||
    existing.osType ||
    (username === 'kali' || /kali/i.test(host) || /kali/i.test(profile.name || '') ? 'kali-linux' : 'raspberry-pi');
  const defaultHome = osType === 'kali-linux' || username === 'kali' ? `/home/${username || 'kali'}` : `/home/${username || 'pi'}`;

  return {
    id: profile.id || existing.id || `pi-${crypto.randomBytes(4).toString('hex')}`,
    name: profile.name || existing.name || host || 'Raspberry Pi',
    host,
    port: Number(profile.port || existing.port) || 22,
    username,
    authType: profile.authType || existing.authType || 'password',
    connectionVia,
    osType,
    tailscaleIp:
      profile.tailscaleIp !== undefined
        ? profile.tailscaleIp
        : existing.tailscaleIp !== undefined
        ? existing.tailscaleIp
        : isTailscaleHost && /^100\./.test(host)
        ? host
        : '',
    magicDns:
      profile.magicDns !== undefined
        ? profile.magicDns
        : existing.magicDns !== undefined
        ? existing.magicDns
        : /\.ts\.net$/i.test(host)
        ? host
        : '',
    password: profile.password !== undefined ? profile.password : (existing.password || ''),
    privateKeyPath: profile.privateKeyPath !== undefined ? profile.privateKeyPath : (existing.privateKeyPath || ''),
    passphrase: profile.passphrase !== undefined ? profile.passphrase : (existing.passphrase || ''),
    defaultRemotePath: profile.defaultRemotePath || existing.defaultRemotePath || defaultHome,
    color: profile.color || existing.color || (osType === 'kali-linux' ? '#06b6d4' : '#10b981'),
    lastConnected: profile.lastConnected !== undefined ? profile.lastConnected : (existing.lastConnected ?? null)
  };
}

function loadRawVaultProfiles() {
  const list = readJsonFile(PROFILES_FILE, DEFAULT_PROFILES);
  const profiles = Array.isArray(list) ? list : [...DEFAULT_PROFILES];
  let dirty = false;

  // Ensure all required default profiles exist and have extended Tailscale/Kali fields
  for (const def of DEFAULT_PROFILES) {
    const idx = profiles.findIndex((p) => p && p.id === def.id);
    if (idx === -1) {
      profiles.push({ ...def });
      dirty = true;
    } else {
      const curr = profiles[idx];
      if (!curr.osType || !curr.connectionVia || (def.tailscaleIp && !curr.tailscaleIp)) {
        profiles[idx] = {
          ...def,
          ...curr,
          osType: curr.osType || def.osType,
          connectionVia: curr.connectionVia || def.connectionVia,
          tailscaleIp: curr.tailscaleIp || def.tailscaleIp || '',
          magicDns: curr.magicDns || def.magicDns || ''
        };
        dirty = true;
      }
    }
  }

  const normalizedList = profiles.map((p) => {
    const norm = normalizeProfileObject(p, p);
    if (norm.password && !String(norm.password).startsWith(ENC_PREFIX)) {
      norm.password = encryptSecret(norm.password);
      dirty = true;
    }
    if (norm.passphrase && !String(norm.passphrase).startsWith(ENC_PREFIX)) {
      norm.passphrase = encryptSecret(norm.passphrase);
      dirty = true;
    }
    return norm;
  });

  if (dirty) {
    writeJsonFile(PROFILES_FILE, normalizedList);
  }
  return normalizedList;
}

function formatProfileForOutput(rawProfile, { includeSecrets = false } = {}) {
  const decryptedPassword = decryptSecret(rawProfile.password || '');
  const decryptedPassphrase = decryptSecret(rawProfile.passphrase || '');
  return {
    ...rawProfile,
    hasPassword: Boolean(decryptedPassword),
    hasPassphrase: Boolean(decryptedPassphrase),
    vaultEncrypted: true,
    password: includeSecrets ? decryptedPassword : '',
    passphrase: includeSecrets ? decryptedPassphrase : ''
  };
}

function getProfiles({ includeSecrets = false } = {}) {
  const rawList = loadRawVaultProfiles();
  return rawList.map((p) => formatProfileForOutput(p, { includeSecrets }));
}

function getProfileWithSecrets(id) {
  if (!id) return null;
  const rawList = loadRawVaultProfiles();
  const found = rawList.find((p) => p.id === id);
  if (!found) return null;
  return formatProfileForOutput(found, { includeSecrets: true });
}

function saveProfile(profile) {
  if (!profile || typeof profile !== 'object') {
    throw new Error('Invalid profile object');
  }
  const profiles = loadRawVaultProfiles();
  const id = profile.id || `pi-${crypto.randomBytes(4).toString('hex')}`;
  const idx = profiles.findIndex((p) => p.id === id);
  const existing = idx >= 0 ? profiles[idx] : {};

  let nextPassword;
  if (profile.clearPassword === true) {
    nextPassword = '';
  } else if (
    idx >= 0 &&
    (profile.password === undefined || profile.password === '' || profile.password === '••••••••')
  ) {
    nextPassword = existing.password || '';
  } else {
    nextPassword = profile.password && profile.password !== '••••••••' ? encryptSecret(profile.password) : '';
  }

  let nextPassphrase;
  if (profile.clearPassphrase === true) {
    nextPassphrase = '';
  } else if (
    idx >= 0 &&
    (profile.passphrase === undefined || profile.passphrase === '' || profile.passphrase === '••••••••')
  ) {
    nextPassphrase = existing.passphrase || '';
  } else {
    nextPassphrase = profile.passphrase && profile.passphrase !== '••••••••' ? encryptSecret(profile.passphrase) : '';
  }

  const normalized = normalizeProfileObject(
    {
      ...profile,
      id,
      password: nextPassword ? encryptSecret(nextPassword) : '',
      passphrase: nextPassphrase ? encryptSecret(nextPassphrase) : ''
    },
    existing
  );

  if (idx >= 0) {
    profiles[idx] = { ...existing, ...normalized };
  } else {
    profiles.push(normalized);
  }
  writeJsonFile(PROFILES_FILE, profiles);
  return formatProfileForOutput(normalized, { includeSecrets: false });
}

function deleteProfile(id) {
  const profiles = loadRawVaultProfiles();
  const filtered = profiles.filter((p) => p.id !== id);
  writeJsonFile(PROFILES_FILE, filtered);
  return filtered.map((p) => formatProfileForOutput(p, { includeSecrets: false }));
}

function getKnownHosts() {
  const list = readJsonFile(KNOWN_HOSTS_FILE, DEFAULT_KNOWN_HOSTS);
  return Array.isArray(list) ? list : [...DEFAULT_KNOWN_HOSTS];
}

function verifyOrRecordHostKey({ host, port = 22, algorithm = 'ssh-ed25519', fingerprint } = {}) {
  const cleanHost = String(host || 'raspberrypi.local').trim().toLowerCase();
  const numPort = Number(port) || 22;
  const hostPort = `${cleanHost}:${numPort}`;
  const cleanFp = String(fingerprint || '').trim();
  const normFp = (fp) => String(fp || '').trim().replace(/=+$/, '');

  const hosts = getKnownHosts();
  const existing = hosts.find(
    (h) =>
      (h.host && String(h.host).toLowerCase() === cleanHost && Number(h.port || 22) === numPort) ||
      (h.hostPort && String(h.hostPort).toLowerCase() === hostPort)
  );

  if (existing) {
    if (!cleanFp || normFp(existing.fingerprint) === normFp(cleanFp)) {
      existing.lastVerified = Date.now();
      existing.status = 'verified';
      existing.trusted = true;
      writeJsonFile(KNOWN_HOSTS_FILE, hosts);
      return {
        trusted: true,
        status: 'verified',
        entry: existing
      };
    }
    return {
      trusted: false,
      status: 'mismatch',
      expected: existing.fingerprint,
      actual: cleanFp,
      entry: existing
    };
  }

  const entry = {
    id: `kh-${crypto.randomBytes(4).toString('hex')}`,
    host: cleanHost,
    port: numPort,
    hostPort,
    keyType: String(algorithm || 'ssh-ed25519').replace(/^ssh-/, ''),
    algorithm: algorithm || 'ssh-ed25519',
    fingerprint: cleanFp || 'SHA256:pPulseTofuRecordedHostKey',
    status: 'recorded-first-use',
    trusted: true,
    firstSeen: Date.now(),
    lastVerified: Date.now()
  };
  hosts.push(entry);
  writeJsonFile(KNOWN_HOSTS_FILE, hosts);
  return {
    trusted: true,
    status: 'recorded-first-use',
    entry
  };
}

function removeKnownHost(id) {
  const hosts = getKnownHosts();
  const filtered = hosts.filter((h) => h.id !== id && h.hostPort !== id && h.host !== id);
  writeJsonFile(KNOWN_HOSTS_FILE, filtered);
  return filtered;
}

function getSnippets() {
  const list = readJsonFile(SNIPPETS_FILE, DEFAULT_SNIPPETS);
  const snippets = Array.isArray(list) ? list : [...DEFAULT_SNIPPETS];
  let dirty = false;

  for (const def of DEFAULT_SNIPPETS) {
    const exists = snippets.some((s) => s && (s.id === def.id || s.command === def.command));
    if (!exists) {
      snippets.push({ ...def });
      dirty = true;
    }
  }

  if (dirty) {
    writeJsonFile(SNIPPETS_FILE, snippets);
  }
  return snippets;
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

// Initialize and seed files on module load (also encrypts any legacy plaintext secrets on disk)
ensureDataDir();
getVaultKey();
loadRawVaultProfiles();
getKnownHosts();
getSnippets();
if (!fs.existsSync(HISTORY_FILE)) {
  writeJsonFile(HISTORY_FILE, []);
}

module.exports = {
  encryptSecret,
  decryptSecret,
  getProfiles,
  getProfileWithSecrets,
  saveProfile,
  deleteProfile,
  getKnownHosts,
  verifyOrRecordHostKey,
  removeKnownHost,
  getSnippets,
  saveSnippet,
  deleteSnippet,
  getHistory,
  addHistory,
  clearHistory
};
