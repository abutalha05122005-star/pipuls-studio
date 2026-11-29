const fs = require('fs');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { Client: SshClient } = require('ssh2');
const profileStore = require('./profile-store');

const POSIX = path.posix;

function isTestMode() {
  return process.env.PIPULSE_TEST_MODE === '1';
}

function quotePosix(p) {
  return `'${String(p ?? '').replace(/'/g, "'\\''")}'`;
}

function buildSecurityInfo({
  isKali = false,
  isTailscale = false,
  fingerprint = '',
  hostKeyStatus = 'verified',
  hostKeyVerified = true
} = {}) {
  return {
    vaultEncrypted: true,
    vaultCipher: 'AES-256-GCM (Scrypt KDF)',
    hostKeyVerified,
    hostKeyStatus,
    fingerprint: fingerprint || '',
    sshCipher: isTailscale ? 'WireGuard ChaCha20-Poly1305 + SSH-2.0' : 'chacha20-poly1305@openssh.com',
    kexAlgorithm: 'curve25519-sha256',
    loopbackIsolated: true
  };
}

function isTailscaleHost(host = '') {
  if (!host || typeof host !== 'string') return false;
  const h = host.trim().toLowerCase();
  if (h.endsWith('.ts.net')) return true;
  const parts = h.split('.').map(Number);
  if (parts.length === 4 && !parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
  }
  return false;
}

function inferHomeDir(cwd = '/home/pi') {
  if (cwd && cwd.startsWith('/home/kali')) return '/home/kali';
  return '/home/pi';
}

function normalizeRemotePath(p, cwd = '/home/pi') {
  const homeDir = inferHomeDir(cwd);
  if (!p || typeof p !== 'string') return cwd;
  let target = p.trim().replace(/\\/g, '/');
  if (target === '~') return homeDir;
  if (target.startsWith('~/')) target = homeDir + '/' + target.slice(2);
  if (!target.startsWith('/')) {
    target = POSIX.join(cwd, target);
  }
  target = POSIX.normalize(target);
  if (target.length > 1 && target.endsWith('/')) {
    target = target.slice(0, -1);
  }
  return target || '/';
}

function octalToPermString(octalStr, isDirectory = false) {
  const clean = String(octalStr || (isDirectory ? '0755' : '0644')).replace(/^0o?/, '').padStart(3, '0').slice(-3);
  const map = {
    '0': '---',
    '1': '--x',
    '2': '-w-',
    '3': '-wx',
    '4': 'r--',
    '5': 'r-x',
    '6': 'rw-',
    '7': 'rwx'
  };
  const prefix = isDirectory ? 'd' : '-';
  return (
    prefix +
    (map[clean[0]] || 'rwx') +
    (map[clean[1]] || 'r-x') +
    (map[clean[2]] || 'r-x')
  );
}

function modeNumberToOctal(mode, isDirectory = false) {
  if (typeof mode !== 'number') return isDirectory ? '0755' : '0644';
  return '0' + (mode & 0o777).toString(8).padStart(3, '0');
}

function createTailnetPeersList() {
  return [
    {
      id: 'ts-win-ws',
      hostname: 'windows-workstation',
      ip: '100.64.10.5',
      tailscaleIp: '100.64.10.5',
      magicDns: 'windows-workstation.tailnet-alpha.ts.net',
      os: 'windows',
      osType: 'windows',
      online: true,
      relay: 'direct',
      directAddr: '192.168.1.50:41641',
      latencyMs: 1.8,
      sshOpen: false,
      rxBytes: 4820100,
      txBytes: 6192400,
      isSimulator: true
    },
    {
      id: 'demo-pi5',
      hostname: 'raspberrypi-5',
      ip: '100.88.14.12',
      tailscaleIp: '100.88.14.12',
      magicDns: 'raspberrypi-5.tailnet.ts.net',
      os: 'linux',
      osType: 'raspberry-pi',
      online: true,
      relay: 'direct',
      directAddr: '192.168.1.150:41641',
      latencyMs: 2.4,
      sshOpen: true,
      rxBytes: 3412800,
      txBytes: 1524900,
      isSimulator: true
    },
    {
      id: 'demo-kali-ts',
      hostname: 'kali-vm',
      ip: '100.104.28.64',
      tailscaleIp: '100.104.28.64',
      magicDns: 'kali-vm.tailnet.ts.net',
      os: 'linux',
      osType: 'kali-linux',
      online: true,
      relay: 'direct',
      directAddr: '192.168.122.45:41641',
      latencyMs: 3.8,
      sshOpen: true,
      rxBytes: 1845200,
      txBytes: 942100,
      isSimulator: true
    },
    {
      id: 'ts-cloud-exit',
      hostname: 'cloud-vps-exit',
      ip: '100.119.44.90',
      tailscaleIp: '100.119.44.90',
      magicDns: 'cloud-vps-exit.tailnet-alpha.ts.net',
      os: 'linux',
      osType: 'linux-vm',
      online: true,
      relay: 'derp:nyc',
      directAddr: '',
      latencyMs: 19.4,
      sshOpen: true,
      rxBytes: 12940000,
      txBytes: 8412000,
      isSimulator: true
    }
  ];
}

function createInitialDemoState(variant = 'raspberry-pi') {
  const isKali = variant === 'kali-linux';
  const now = Date.now();
  const files = new Map();

  const addDir = (remotePath, octalMode = '0755', owner = isKali ? 'kali:kali' : 'pi:pi') => {
    const norm = normalizeRemotePath(remotePath, '/');
    files.set(norm, {
      name: norm === '/' ? '/' : POSIX.basename(norm),
      path: norm,
      isDirectory: true,
      size: 4096,
      modifiedMs: now - 3600 * 1000,
      octalMode,
      permissions: octalToPermString(octalMode, true),
      owner,
      content: null
    });
  };

  const addFile = (remotePath, contentStr, octalMode = '0644', owner = isKali ? 'kali:kali' : 'pi:pi') => {
    const norm = normalizeRemotePath(remotePath, '/');
    const dir = POSIX.dirname(norm);
    if (!files.has(dir)) {
      addDir(dir, '0755', owner);
    }
    const buf = Buffer.isBuffer(contentStr) ? contentStr : Buffer.from(String(contentStr), 'utf8');
    files.set(norm, {
      name: POSIX.basename(norm),
      path: norm,
      isDirectory: false,
      size: buf.length,
      modifiedMs: now - 1800 * 1000,
      octalMode,
      permissions: octalToPermString(octalMode, false),
      owner,
      content: buf
    });
  };

  // Seed directory hierarchy for both /home/pi and /home/kali so all paths work cleanly
  [
    '/',
    '/home',
    '/home/pi',
    '/home/pi/projects',
    '/home/pi/Downloads',
    '/home/pi/Documents',
    '/home/kali',
    '/home/kali/recon',
    '/home/kali/scripts',
    '/home/kali/wordlists',
    '/boot',
    '/boot/firmware',
    '/etc',
    '/var',
    '/var/log',
    '/tmp',
    '/usr',
    '/usr/local',
    '/usr/local/bin'
  ].forEach((d) => {
    const owner = d.startsWith('/home/kali')
      ? 'kali:kali'
      : d.startsWith('/home/pi')
      ? 'pi:pi'
      : 'root:root';
    addDir(d, '0755', owner);
  });

  // Seed Raspberry Pi files
  addFile(
    '/home/pi/projects/gpio_blink.py',
    `#!/usr/bin/env python3
"""
PiPulse Studio — Raspberry Pi 5 GPIO LED Blinker (gpiod / RP1 Southbridge)
"""
import time
import gpiod
from gpiod.line import Direction, Value

LED_PIN = 17
CHIP_PATH = "/dev/gpiochip4"  # RP1 GPIO controller on Raspberry Pi 5

def main():
    print(f"[PiPulse] Configuring BCM {LED_PIN} on {CHIP_PATH} as OUTPUT...")
    with gpiod.request_lines(
        CHIP_PATH,
        consumer="pipulse-blink",
        config={LED_PIN: gpiod.LineSettings(direction=Direction.OUTPUT, output_value=Value.INACTIVE)},
    ) as request:
        for cycle in range(1, 6):
            request.set_value(LED_PIN, Value.ACTIVE)
            print(f"Cycle {cycle}: BCM {LED_PIN} -> HIGH (3.3V)")
            time.sleep(0.25)
            request.set_value(LED_PIN, Value.INACTIVE)
            print(f"Cycle {cycle}: BCM {LED_PIN} -> LOW (0.0V)")
            time.sleep(0.25)
    print("[PiPulse] GPIO blink sequence completed cleanly.")

if __name__ == "__main__":
    main()
`,
    '0755',
    'pi:pi'
  );

  addFile(
    '/home/pi/projects/sensor_logger.py',
    `#!/usr/bin/env python3
"""
PiPulse Studio — I2C BME280 Environmental Telemetry Logger
Bus: /dev/i2c-1 (Address 0x76)
"""
import json
import time
from datetime import datetime

def sample_sensor():
    return {
        "timestamp": datetime.utcnow().isoformat() + "Z",
        "sensor": "BME280",
        "bus": "i2c-1",
        "address": "0x76",
        "temperature_c": 24.6,
        "humidity_pct": 46.2,
        "pressure_hpa": 1013.4
    }

if __name__ == "__main__":
    reading = sample_sensor()
    print(json.dumps(reading, indent=2))
`,
    '0755',
    'pi:pi'
  );

  addFile(
    '/home/pi/notes.txt',
    `PiPulse Studio — Raspberry Pi 5 Lab Notes
=========================================
Board: Raspberry Pi 5 Model B Rev 1.0 (8GB LPDDR4X-4267)
SoC: Broadcom BCM2712 (Quad-core Cortex-A76 @ 2.4GHz)
Southbridge: Raspberry Pi RP1 PCIe I/O Controller
Tailscale IP: 100.88.14.12 (raspberrypi-5.tailnet.ts.net)

Quick Pin Reference:
- BCM 2 (Pin 3) : I2C1 SDA (BME280 Environmental Sensor)
- BCM 3 (Pin 5) : I2C1 SCL
- BCM 17 (Pin 11): Status Relay / Green LED
- BCM 18 (Pin 12): PWM0 Cooling Fan Override
- BCM 27 (Pin 13): Door Reed Switch Input (Pull-Up)
`,
    '0644',
    'pi:pi'
  );

  addFile(
    '/home/pi/.bashrc',
    `# ~/.bashrc: executed by bash(1) for non-login shells on Raspberry Pi OS Bookworm
export PS1='\\[\\033[01;32m\\]\\u@\\h\\[\\033[00m\\]:\\[\\033[01;34m\\]\\w\\[\\033[00m\\] \\$ '
alias ll='ls -laF --color=auto'
alias temp='vcgencmd measure_temp'
alias throttled='vcgencmd get_throttled'
alias gpio-watch='watch -n 1 pinctrl get 2-27'
`,
    '0644',
    'pi:pi'
  );

  addFile(
    '/home/pi/Documents/pinout-guide.md',
    `# Raspberry Pi 5 40-Pin Header Reference

| BCM | Physical Pin | Function | Notes |
|-----|--------------|----------|-------|
| 2   | Pin 3        | I2C1 SDA | 1.8k hardware pull-up |
| 3   | Pin 5        | I2C1 SCL | 1.8k hardware pull-up |
| 14  | Pin 8        | UART TXD | Serial console / sensor |
| 15  | Pin 10       | UART RXD | Serial console / sensor |
| 17  | Pin 11       | GPIO 17  | General Purpose Output |
| 18  | Pin 12       | PCM_CLK  | Hardware PWM0 |
`,
    '0644',
    'pi:pi'
  );

  addFile(
    '/home/pi/Downloads/rpi-imager-preset.json',
    JSON.stringify(
      {
        os: 'Raspberry Pi OS (64-bit) Debian Bookworm',
        hostname: 'raspberrypi.local',
        sshEnabled: true,
        username: 'pi',
        wifiCountry: 'US'
      },
      null,
      2
    ) + '\n',
    '0644',
    'pi:pi'
  );

  addFile(
    '/home/pi/camera_capture.svg',
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
  <rect width="640" height="360" fill="#0d1321"/>
  <circle cx="320" cy="180" r="95" fill="none" stroke="#ff2a6d" stroke-width="4"/>
  <circle cx="320" cy="180" r="35" fill="#10b981" opacity="0.75"/>
  <text x="24" y="40" fill="#e2e8f0" font-family="monospace" font-size="18">CSI-2 IMX708 Camera Feed (1920x1080 @ 60fps)</text>
  <text x="24" y="334" fill="#94a3b8" font-family="monospace" font-size="14">PiPulse Studio Libcamera Frame Snapshot</text>
</svg>
`,
    '0644',
    'pi:pi'
  );

  // Seed Kali Linux VM over Tailscale files
  addFile(
    '/home/kali/recon/tailnet_targets.txt',
    `# Tailscale Mesh VPN — Active Lab Targets (100.64.0.0/10 CGNAT)
100.64.10.5     windows-workstation.tailnet-alpha.ts.net   # Host Operator Workstation
100.88.14.12    raspberrypi-5.tailnet.ts.net               # Raspberry Pi 5 Edge Sensor Node
100.104.28.64   kali-vm.tailnet.ts.net                     # Kali Linux Rolling NetSec VM (Self)
100.119.44.90   cloud-vps-exit.tailnet-alpha.ts.net        # Exit Node / DERP Relay Gateway
`,
    '0644',
    'kali:kali'
  );

  addFile(
    '/home/kali/recon/nmap_audit.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE nmaprun>
<nmaprun scanner="nmap" args="nmap -sV -T4 --top-ports 50 100.88.14.12" startstr="2026-11-27T09:45:00Z" version="7.94SVN">
  <host starttime="1732700700" endtime="1732700702">
    <status state="up" reason="tailscale-direct-p2p"/>
    <address addr="100.88.14.12" addrtype="ipv4"/>
    <hostnames><hostname name="raspberrypi-5.tailnet.ts.net" type="PTR"/></hostnames>
    <ports>
      <port protocol="tcp" portid="22"><state state="open"/><service name="ssh" product="OpenSSH" version="9.2p1 Debian 2+deb12u3"/></port>
      <port protocol="tcp" portid="80"><state state="open"/><service name="http" product="nginx" version="1.22.1"/></port>
      <port protocol="tcp" portid="1880"><state state="open"/><service name="http" product="Node-RED" version="4.0.2"/></port>
      <port protocol="tcp" portid="8554"><state state="open"/><service name="rtsp" product="libcamera-vid" version="1.4.2"/></port>
    </ports>
  </host>
</nmaprun>
`,
    '0644',
    'kali:kali'
  );

  addFile(
    '/home/kali/scripts/mesh_scanner.py',
    `#!/usr/bin/env python3
"""
PiPulse NetSec Studio — Tailscale Mesh Peer & Service Auditor
Runs fast non-intrusive TCP banner & WireGuard direct/DERP latency checks across Tailnet peers.
"""
import json
import subprocess
from datetime import datetime

PEERS = [
    {"hostname": "windows-workstation", "ip": "100.64.10.5", "role": "Controller"},
    {"hostname": "raspberrypi-5", "ip": "100.88.14.12", "role": "Pi 5 IoT Edge"},
    {"hostname": "kali-vm", "ip": "100.104.28.64", "role": "Kali NetSec VM"},
    {"hostname": "cloud-vps-exit", "ip": "100.119.44.90", "role": "Cloud Exit Node"},
]

def main():
    report = {
        "timestamp": datetime.utcnow().isoformat() + "Z",
        "scanner": "kali-vm.tailnet.ts.net (100.104.28.64)",
        "tunnel": "tailscale0 (WireGuard P2P)",
        "peers": PEERS
    }
    print(json.dumps(report, indent=2))

if __name__ == "__main__":
    main()
`,
    '0755',
    'kali:kali'
  );

  addFile(
    '/home/kali/scripts/reverse_tunnel.sh',
    `#!/usr/bin/env bash
# Establish a resilient SSH local/reverse port forward over Tailscale Mesh
set -euo pipefail
TARGET_HOST="\${1:-100.88.14.12}"
LOCAL_PORT="\${2:-8443}"
REMOTE_PORT="\${3:-80}"

echo "[Kali-Tailscale] Binding 127.0.0.1:\${LOCAL_PORT} -> \${TARGET_HOST}:\${REMOTE_PORT} over tailscale0..."
ssh -N -L "127.0.0.1:\${LOCAL_PORT}:127.0.0.1:\${REMOTE_PORT}" "pi@\${TARGET_HOST}"
`,
    '0755',
    'kali:kali'
  );

  addFile(
    '/home/kali/wordlists/common_ports.txt',
    `21/tcp   ftp
22/tcp   ssh (OpenSSH / Tailscale-SSH)
53/udp   domain (MagicDNS 100.100.100.100)
80/tcp   http
443/tcp  https
1880/tcp node-red
3000/tcp grafana
5432/tcp postgresql
8080/tcp http-proxy
8554/tcp rtsp-camera
41641/udp tailscale-wireguard
`,
    '0644',
    'kali:kali'
  );

  addFile(
    '/home/kali/.zshrc',
    `# ~/.zshrc file for Kali GNU/Linux Rolling (zsh interactive shell)
export PROMPT='%F{cyan}┌──(%F{red}kali㉿kali-vm%F{cyan})-[%F{white}%~%F{cyan}]%f
%F{cyan}└─%F{red}$%f '
alias ll='ls -la --color=auto'
alias ts='tailscale status'
alias tsip='tailscale ip -4'
alias ports='ss -tulnp'
alias scan-pi='nmap -sV -T4 100.88.14.12'
`,
    '0644',
    'kali:kali'
  );

  addFile(
    '/etc/proxychains4.conf',
    `# proxychains.conf  VER 4.x
strict_chain
proxy_dns
remote_dns_subnet 224
tcp_read_time_out 15000
tcp_connect_time_out 8000

[ProxyList]
# Tailscale SOCKS5 / local SSH dynamic proxy
socks5  127.0.0.1 1080
`,
    '0644',
    'root:root'
  );

  addFile(
    '/etc/hosts',
    `127.0.0.1       localhost
127.0.1.1       kali-vm.tailnet.ts.net kali-vm
100.64.10.5     windows-workstation.tailnet-alpha.ts.net windows-workstation
100.88.14.12    raspberrypi-5.tailnet.ts.net raspberrypi-5 raspberrypi.local
100.104.28.64   kali-vm.tailnet.ts.net kali-vm
100.119.44.90   cloud-vps-exit.tailnet-alpha.ts.net cloud-vps-exit
`,
    '0644',
    'root:root'
  );

  addFile(
    '/var/log/auth.log',
    `Nov 27 09:40:01 kali-vm tailscaled[612]: wgengine: Magicsock direct P2P path established with 100.64.10.5:41641
Nov 27 09:40:04 kali-vm sshd[810]: Server listening on 0.0.0.0 port 22.
Nov 27 09:40:04 kali-vm tailscaled[612]: tailscale-ssh: hostkeys verified for tailnet-alpha.ts.net
Nov 27 09:42:18 kali-vm sshd[1420]: Accepted publickey for kali from 100.64.10.5 port 58214 ssh2: ED25519 SHA256:TailscaleMeshAuth
`,
    '0640',
    'root:adm'
  );

  addFile(
    '/boot/firmware/config.txt',
    `# For more options and information see
# http://rptl.io/configtxt
# Some settings may impact device functionality. See link above for details

# Enable I2C, SPI, and Audio interfaces
dtparam=i2c_arm=on
dtparam=i2s=on
dtparam=spi=on
dtparam=audio=on

# Automatically load overlays for detected cameras & displays
camera_auto_detect=1
display_auto_detect=1
auto_initramfs=1

# Enable DRM VC4 V3D driver on Raspberry Pi 5
dtoverlay=vc4-kms-v3d
max_framebuffers=2
arm_64bit=1
disable_overscan=1

[cm4]
otg_mode=1

[pi5]
dtoverlay=dwc2,dr_mode=host
dtparam=pciex1
dtparam=fan_temp0=50000
dtparam=fan_temp0_hyst=5000
dtparam=fan_temp0_speed=175
`,
    '0644',
    'root:root'
  );

  addFile('/etc/hostname', isKali ? 'kali-vm\n' : 'raspberrypi\n', '0644', 'root:root');

  addFile(
    '/etc/os-release',
    isKali
      ? `PRETTY_NAME="Kali GNU/Linux Rolling"
NAME="Kali GNU/Linux"
VERSION_ID="2026.1"
VERSION="2026.1"
VERSION_CODENAME=kali-rolling
ID=kali
ID_LIKE=debian
HOME_URL="https://www.kali.org/"
SUPPORT_URL="https://forums.kali.org/"
BUG_REPORT_URL="https://bugs.kali.org/"
ANSI_COLOR="1;31"
`
      : `PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"
NAME="Debian GNU/Linux"
VERSION_ID="12"
VERSION="12 (bookworm)"
VERSION_CODENAME=bookworm
ID=debian
HOME_URL="https://www.debian.org/"
SUPPORT_URL="https://www.debian.org/support"
BUG_REPORT_URL="https://bugs.debian.org/"
`,
    '0644',
    'root:root'
  );

  addFile(
    '/var/log/syslog',
    `Nov 12 09:40:01 raspberrypi systemd[1]: Started ssh.service - OpenBSD Secure Shell server.
Nov 12 09:40:02 raspberrypi kernel: [    0.000000] Booting Linux on physical CPU 0x0000000000 [0x414fd0b1]
Nov 12 09:40:02 raspberrypi kernel: [    0.000000] Machine model: Raspberry Pi 5 Model B Rev 1.0
Nov 12 09:40:03 raspberrypi kernel: [    1.184210] rp1-pcie 1000100000.pcie: link up, 4 lanes, Gen 2
Nov 12 09:40:04 raspberrypi kernel: [    1.491022] brcmfmac: F1 signature read @0x18000000=0x15264345
Nov 12 09:40:05 raspberrypi systemd[1]: Started tailscaled.service - Tailscale node agent.
Nov 12 09:40:05 raspberrypi systemd[1]: Started nginx.service - A high performance web server and a reverse proxy server.
Nov 12 09:40:06 raspberrypi systemd[1]: Started pigpiod.service - Daemon required to control GPIO pins via pigpio.
Nov 12 09:45:00 raspberrypi CRON[1892]: (pi) CMD (/usr/bin/vcgencmd measure_temp >> /var/log/pi-temp.log)
`,
    '0640',
    'root:adm'
  );

  // GPIO state for BCM 2..27
  const gpio = [];
  const gpioByBcm = {};
  const defaultOutHigh = new Set([17, 22]);
  const defaultOutLow = new Set([18, 23, 24]);
  const defaultAlt0 = new Set([2, 3, 14, 15]);

  for (let bcm = 2; bcm <= 27; bcm++) {
    let mode = 'IN';
    let value = 0;
    let pull = bcm <= 8 ? 'UP' : 'DOWN';
    if (defaultOutHigh.has(bcm)) {
      mode = 'OUT';
      value = 1;
      pull = 'NONE';
    } else if (defaultOutLow.has(bcm)) {
      mode = 'OUT';
      value = 0;
      pull = 'NONE';
    } else if (defaultAlt0.has(bcm)) {
      mode = 'IN';
      value = 1;
      pull = 'UP';
    }
    const pinObj = { bcm, mode, value, pull };
    gpio.push(pinObj);
    gpioByBcm[bcm] = pinObj;
  }

  const services = [
    {
      name: 'tailscaled.service',
      status: 'active',
      subState: 'running',
      enabled: true,
      pid: 612,
      memoryMb: 34.2,
      memory: '34.2M',
      description: 'Tailscale Mesh VPN WireGuard node agent',
      logs: [
        'Nov 27 09:40:01 systemd[1]: Starting tailscaled.service - Tailscale node agent...',
        `Nov 27 09:40:02 tailscaled[612]: Tailscale IPv4: ${isKali ? '100.104.28.64' : '100.88.14.12'} (MagicDNS active)`,
        'Nov 27 09:40:02 tailscaled[612]: direct WireGuard P2P link established via UDP 41641',
        'Nov 27 09:40:02 systemd[1]: Started tailscaled.service - Tailscale node agent.'
      ]
    },
    {
      name: 'ssh.service',
      status: 'active',
      subState: 'running',
      enabled: true,
      pid: 842,
      memoryMb: 14.8,
      memory: '14.8M',
      description: 'OpenBSD Secure Shell server',
      logs: [
        'Nov 12 09:40:01 systemd[1]: Starting ssh.service - OpenBSD Secure Shell server...',
        'Nov 12 09:40:01 sshd[842]: Server listening on 0.0.0.0 port 22.',
        'Nov 12 09:40:01 sshd[842]: Server listening on :: port 22.',
        'Nov 12 09:40:01 systemd[1]: Started ssh.service - OpenBSD Secure Shell server.',
        `Nov 12 09:48:12 sshd[1940]: Accepted publickey for ${isKali ? 'kali' : 'pi'} from 100.64.10.5 port 54122 ssh2`
      ]
    },
    {
      name: 'nginx.service',
      status: 'active',
      subState: 'running',
      enabled: true,
      pid: 1120,
      memoryMb: 22.4,
      memory: '22.4M',
      description: 'A high performance web server and a reverse proxy server',
      logs: [
        'Nov 12 09:40:05 systemd[1]: Starting nginx.service - A high performance web server...',
        'Nov 12 09:40:05 systemd[1]: Started nginx.service - A high performance web server and a reverse proxy server.'
      ]
    },
    {
      name: 'docker.service',
      status: 'active',
      subState: 'running',
      enabled: true,
      pid: 1380,
      memoryMb: 118.6,
      memory: '118.6M',
      description: 'Docker Application Container Engine',
      logs: [
        'Nov 12 09:40:08 dockerd[1380]: time="2026-11-12T09:40:08Z" level=info msg="Starting up"',
        'Nov 12 09:40:09 dockerd[1380]: time="2026-11-12T09:40:09Z" level=info msg="API listen on /run/docker.sock"',
        'Nov 12 09:40:09 systemd[1]: Started docker.service - Docker Application Container Engine.'
      ]
    },
    {
      name: 'pigpiod.service',
      status: isKali ? 'inactive' : 'active',
      subState: isKali ? 'dead' : 'running',
      enabled: !isKali,
      pid: isKali ? 0 : 964,
      memoryMb: isKali ? 0 : 6.2,
      memory: isKali ? '0.0M' : '6.2M',
      description: 'Daemon required to control GPIO pins via pigpio',
      logs: [
        'Nov 12 09:40:06 systemd[1]: Started pigpiod.service - Daemon required to control GPIO pins via pigpio.'
      ]
    },
    {
      name: 'cron.service',
      status: 'active',
      subState: 'running',
      enabled: true,
      pid: 715,
      memoryMb: 4.1,
      memory: '4.1M',
      description: 'Regular background program processing daemon',
      logs: [
        'Nov 12 09:40:00 systemd[1]: Started cron.service - Regular background program processing daemon.'
      ]
    },
    {
      name: 'postgresql.service',
      status: isKali ? 'active' : 'inactive',
      subState: isKali ? 'running' : 'dead',
      enabled: isKali,
      pid: isKali ? 1244 : 0,
      memoryMb: isKali ? 48.2 : 0,
      memory: isKali ? '48.2M' : '0.0M',
      description: 'PostgreSQL RDBMS (Metasploit Workspace DB)',
      logs: [
        'Nov 27 09:40:04 systemd[1]: Started postgresql.service - PostgreSQL RDBMS.'
      ]
    },
    {
      name: 'node-red.service',
      status: 'active',
      subState: 'running',
      enabled: true,
      pid: 1512,
      memoryMb: 84.5,
      memory: '84.5M',
      description: 'Node-RED graphical event wiring automation flow runtime',
      logs: [
        'Nov 12 09:40:10 Node-RED[1512]: 12 Nov 09:40:10 - [info] Node-RED version: v4.0.2',
        'Nov 12 09:40:11 Node-RED[1512]: 12 Nov 09:40:11 - [info] Server now running at http://127.0.0.1:1880/'
      ]
    }
  ];

  const processes = isKali
    ? [
        { pid: 1, user: 'root', cpu: 0.2, mem: 0.4, vsz: 168420, rss: 13240, tty: '?', stat: 'Ss', start: '09:40', time: '0:02', name: 'systemd', command: '/sbin/init' },
        { pid: 612, user: 'root', cpu: 1.4, mem: 0.8, vsz: 742100, rss: 34200, tty: '?', stat: 'Ssl', start: '09:40', time: '0:19', name: 'tailscaled', command: '/usr/sbin/tailscaled --state=/var/lib/tailscale/tailscaled.state --socket=/run/tailscale/tailscaled.sock' },
        { pid: 842, user: 'root', cpu: 0.4, mem: 0.3, vsz: 15920, rss: 14800, tty: '?', stat: 'Ss', start: '09:40', time: '0:01', name: 'sshd', command: 'sshd: /usr/sbin/sshd -D [listener] 0 of 10-100 startups' },
        { pid: 1120, user: 'www-data', cpu: 0.5, mem: 0.4, vsz: 54200, rss: 22400, tty: '?', stat: 'S', start: '09:40', time: '0:03', name: 'nginx', command: 'nginx: worker process' },
        { pid: 1244, user: 'postgres', cpu: 0.8, mem: 1.1, vsz: 218400, rss: 48200, tty: '?', stat: 'Ss', start: '09:40', time: '0:06', name: 'postgres', command: '/usr/lib/postgresql/16/bin/postgres -D /var/lib/postgresql/16/main' },
        { pid: 1380, user: 'root', cpu: 2.1, mem: 2.0, vsz: 1420000, rss: 118600, tty: '?', stat: 'Ssl', start: '09:40', time: '0:24', name: 'dockerd', command: '/usr/bin/dockerd -H fd://' },
        { pid: 1840, user: 'kali', cpu: 3.6, mem: 0.9, vsz: 78200, rss: 36400, tty: 'pts/0', stat: 'Sl+', start: '09:44', time: '0:12', name: 'python3', command: 'python3 /home/kali/scripts/mesh_scanner.py --watch' },
        { pid: 2190, user: 'kali', cpu: 1.1, mem: 0.5, vsz: 42800, rss: 18900, tty: 'pts/1', stat: 'Ss', start: '09:46', time: '0:04', name: 'zsh', command: '/usr/bin/zsh -i' }
      ]
    : [
        { pid: 1, user: 'root', cpu: 0.2, mem: 0.4, vsz: 168420, rss: 13240, tty: '?', stat: 'Ss', start: '09:40', time: '0:02', name: 'systemd', command: '/sbin/init splash' },
        { pid: 612, user: 'root', cpu: 1.1, mem: 0.7, vsz: 718400, rss: 31800, tty: '?', stat: 'Ssl', start: '09:40', time: '0:14', name: 'tailscaled', command: '/usr/sbin/tailscaled --state=/var/lib/tailscale/tailscaled.state' },
        { pid: 715, user: 'root', cpu: 0.1, mem: 0.1, vsz: 8420, rss: 4100, tty: '?', stat: 'Ss', start: '09:40', time: '0:00', name: 'cron', command: '/usr/sbin/cron -f' },
        { pid: 842, user: 'root', cpu: 0.4, mem: 0.3, vsz: 15920, rss: 14800, tty: '?', stat: 'Ss', start: '09:40', time: '0:01', name: 'sshd', command: 'sshd: /usr/sbin/sshd -D [listener] 0 of 10-100 startups' },
        { pid: 964, user: 'root', cpu: 1.8, mem: 0.2, vsz: 19400, rss: 6200, tty: '?', stat: 'Ssl', start: '09:40', time: '0:09', name: 'pigpiod', command: '/usr/bin/pigpiod -l' },
        { pid: 1120, user: 'www-data', cpu: 0.7, mem: 0.5, vsz: 54200, rss: 22400, tty: '?', stat: 'S', start: '09:40', time: '0:03', name: 'nginx', command: 'nginx: worker process' },
        { pid: 1380, user: 'root', cpu: 3.4, mem: 2.1, vsz: 1420000, rss: 118600, tty: '?', stat: 'Ssl', start: '09:40', time: '0:24', name: 'dockerd', command: '/usr/bin/dockerd -H fd:// --containerd=/run/containerd/containerd.sock' },
        { pid: 1512, user: 'pi', cpu: 4.8, mem: 1.6, vsz: 980400, rss: 84500, tty: '?', stat: 'Ssl', start: '09:40', time: '0:31', name: 'node-red', command: 'node-red' },
        { pid: 2145, user: 'pi', cpu: 6.2, mem: 0.9, vsz: 64200, rss: 32100, tty: 'pts/0', stat: 'Sl+', start: '09:42', time: '0:18', name: 'python3', command: 'python3 /home/pi/projects/sensor_logger.py --daemon' },
        { pid: 2380, user: 'pi', cpu: 2.1, mem: 0.6, vsz: 48200, rss: 21400, tty: '?', stat: 'Sl', start: '09:44', time: '0:07', name: 'libcamera-vid', command: 'libcamera-vid -t 0 --inline --listen -o tcp://0.0.0.0:8554' }
      ];

  const cron = isKali
    ? [
        '@reboot /usr/sbin/tailscale up --ssh &',
        '*/10 * * * * /usr/bin/python3 /home/kali/scripts/mesh_scanner.py >> /var/log/tailnet-audit.log',
        '0 4 * * * /usr/bin/apt-get update -qq'
      ]
    : [
        '@reboot /usr/bin/python3 /home/pi/projects/sensor_logger.py --daemon &',
        '*/5 * * * * /usr/bin/vcgencmd measure_temp >> /var/log/pi-temp.log',
        '0 3 * * * /usr/bin/rsync -a /home/pi/projects /tmp/pi-backup'
      ];

  const raspiConfig = {
    ssh: true,
    i2c: true,
    spi: true,
    serial: false,
    onewire: false,
    camera: true,
    vnc: false,
    fan: true
  };

  const listeningPorts = isKali
    ? [
        { proto: 'tcp', localAddress: '0.0.0.0:22', port: 22, state: 'LISTEN', pid: 842, process: 'sshd' },
        { proto: 'tcp', localAddress: '100.104.28.64:22', port: 22, state: 'LISTEN', pid: 612, process: 'tailscaled-ssh' },
        { proto: 'tcp', localAddress: '0.0.0.0:80', port: 80, state: 'LISTEN', pid: 1120, process: 'nginx' },
        { proto: 'tcp', localAddress: '127.0.0.1:5432', port: 5432, state: 'LISTEN', pid: 1244, process: 'postgres' },
        { proto: 'udp', localAddress: '0.0.0.0:41641', port: 41641, state: 'ESTAB', pid: 612, process: 'tailscaled' }
      ]
    : [
        { proto: 'tcp', localAddress: '0.0.0.0:22', port: 22, state: 'LISTEN', pid: 842, process: 'sshd' },
        { proto: 'tcp', localAddress: '100.88.14.12:22', port: 22, state: 'LISTEN', pid: 612, process: 'tailscaled-ssh' },
        { proto: 'tcp', localAddress: '0.0.0.0:80', port: 80, state: 'LISTEN', pid: 1120, process: 'nginx' },
        { proto: 'tcp', localAddress: '127.0.0.1:1880', port: 1880, state: 'LISTEN', pid: 1512, process: 'node-red' },
        { proto: 'tcp', localAddress: '127.0.0.1:8888', port: 8888, state: 'LISTEN', pid: 964, process: 'pigpiod' },
        { proto: 'tcp', localAddress: '0.0.0.0:8554', port: 8554, state: 'LISTEN', pid: 2380, process: 'libcamera-vid' }
      ];

  const tailscale = {
    enabled: true,
    sshEnabled: true,
    self: isKali
      ? {
          ip: '100.104.28.64',
          ipv6: 'fd7a:115c:a1e0::64',
          hostname: 'kali-vm',
          magicDns: 'kali-vm.tailnet.ts.net',
          tailnet: 'tailnet-alpha.ts.net',
          sshEnabled: true,
          derpRegion: 'NYC (derp1)',
          relayMode: 'direct',
          version: '1.76.1'
        }
      : {
          ip: '100.88.14.12',
          ipv6: 'fd7a:115c:a1e0::12',
          hostname: 'raspberrypi-5',
          magicDns: 'raspberrypi-5.tailnet.ts.net',
          tailnet: 'tailnet-alpha.ts.net',
          sshEnabled: true,
          derpRegion: 'NYC (derp1)',
          relayMode: 'direct',
          version: '1.76.1'
        },
    peers: createTailnetPeersList()
  };

  return {
    osType: isKali ? 'kali-linux' : 'raspberry-pi',
    hostname: isKali ? 'kali-vm' : 'raspberrypi',
    files,
    cwd: isKali ? '/home/kali' : '/home/pi',
    gpio,
    gpioByBcm,
    services,
    processes,
    cron,
    crontab: cron,
    raspiConfig,
    listeningPorts,
    tailscale,
    portForwards: [],
    tunnels: [],
    lastCommandAt: 0,
    bootTimeMs: now - 145230 * 1000
  };
}

function createDemoSftpAdapter(demoState) {
  const { files } = demoState;
  const defaultBase = () => demoState.cwd || (demoState.osType === 'kali-linux' ? '/home/kali' : '/home/pi');

  const inferOwner = (normPath) => {
    if (normPath.startsWith('/home/kali')) return 'kali:kali';
    if (normPath.startsWith('/home/pi')) return 'pi:pi';
    return 'root:root';
  };

  const ensureParentDirs = (normPath) => {
    const parts = normPath.split('/').filter(Boolean);
    let curr = '';
    for (let i = 0; i < parts.length - 1; i++) {
      curr += '/' + parts[i];
      if (!files.has(curr)) {
        files.set(curr, {
          name: parts[i],
          path: curr,
          isDirectory: true,
          size: 4096,
          modifiedMs: Date.now(),
          octalMode: '0755',
          permissions: 'drwxr-xr-x',
          owner: inferOwner(curr),
          content: null
        });
      }
    }
  };

  return {
    async listDir(remotePath) {
      const norm = normalizeRemotePath(remotePath || defaultBase(), defaultBase());
      const dirEntry = files.get(norm);
      if (!dirEntry) {
        throw new Error(`No such directory: ${norm}`);
      }
      if (!dirEntry.isDirectory) {
        throw new Error(`Not a directory: ${norm}`);
      }
      const prefix = norm === '/' ? '/' : norm + '/';
      const items = [];
      for (const [p, entry] of files.entries()) {
        if (p === norm) continue;
        if (p.startsWith(prefix)) {
          const rest = p.slice(prefix.length);
          if (rest && !rest.includes('/')) {
            items.push({
              name: entry.name,
              filename: entry.name,
              path: entry.path,
              isDirectory: entry.isDirectory,
              type: entry.isDirectory ? 'd' : '-',
              size: entry.size,
              modifiedMs: entry.modifiedMs,
              mtime: Math.floor(entry.modifiedMs / 1000),
              permissions: entry.permissions,
              octalMode: entry.octalMode,
              owner: entry.owner
            });
          }
        }
      }
      items.sort((a, b) => {
        if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      return items;
    },

    async stat(remotePath) {
      const norm = normalizeRemotePath(remotePath, defaultBase());
      const entry = files.get(norm);
      if (!entry) {
        const err = new Error(`ENOENT: no such file or directory, stat '${norm}'`);
        err.code = 'ENOENT';
        throw err;
      }
      return {
        name: entry.name,
        path: entry.path,
        isDirectory: entry.isDirectory,
        isFile: !entry.isDirectory,
        type: entry.isDirectory ? 'd' : '-',
        size: entry.size,
        modifiedMs: entry.modifiedMs,
        mtime: Math.floor(entry.modifiedMs / 1000),
        permissions: entry.permissions,
        octalMode: entry.octalMode,
        owner: entry.owner
      };
    },

    async readFile(remotePath, encoding) {
      const norm = normalizeRemotePath(remotePath, defaultBase());
      const entry = files.get(norm);
      if (!entry) {
        const err = new Error(`ENOENT: no such file or directory, open '${norm}'`);
        err.code = 'ENOENT';
        throw err;
      }
      if (entry.isDirectory) {
        const err = new Error(`EISDIR: illegal operation on a directory, read '${norm}'`);
        err.code = 'EISDIR';
        throw err;
      }
      const buf = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(String(entry.content || ''), 'utf8');
      return encoding ? buf.toString(encoding) : buf;
    },

    async writeFile(remotePath, bufferOrString, options = {}) {
      const norm = normalizeRemotePath(remotePath, defaultBase());
      ensureParentDirs(norm);
      const buf = Buffer.isBuffer(bufferOrString)
        ? bufferOrString
        : Buffer.from(String(bufferOrString ?? ''), 'utf8');
      const existing = files.get(norm);
      const octalMode = options.mode
        ? String(options.mode).replace(/^0o?/, '').padStart(4, '0')
        : existing
        ? existing.octalMode
        : '0644';
      const owner = existing ? existing.owner : inferOwner(norm);

      files.set(norm, {
        name: POSIX.basename(norm),
        path: norm,
        isDirectory: false,
        size: buf.length,
        modifiedMs: Date.now(),
        octalMode,
        permissions: octalToPermString(octalMode, false),
        owner,
        content: buf
      });
      return { ok: true, path: norm, size: buf.length };
    },

    async mkdir(remotePath) {
      const norm = normalizeRemotePath(remotePath, defaultBase());
      ensureParentDirs(norm);
      files.set(norm, {
        name: norm === '/' ? '/' : POSIX.basename(norm),
        path: norm,
        isDirectory: true,
        size: 4096,
        modifiedMs: Date.now(),
        octalMode: '0755',
        permissions: 'drwxr-xr-x',
        owner: inferOwner(norm),
        content: null
      });
      return { ok: true, path: norm };
    },

    async rename(oldPath, newPath) {
      const normOld = normalizeRemotePath(oldPath, defaultBase());
      const normNew = normalizeRemotePath(newPath, defaultBase());
      const entry = files.get(normOld);
      if (!entry) {
        throw new Error(`ENOENT: no such file or directory, rename '${normOld}'`);
      }
      ensureParentDirs(normNew);
      files.delete(normOld);
      files.set(normNew, {
        ...entry,
        name: POSIX.basename(normNew),
        path: normNew,
        modifiedMs: Date.now()
      });

      if (entry.isDirectory) {
        const prefix = normOld + '/';
        for (const [k, child] of Array.from(files.entries())) {
          if (k.startsWith(prefix)) {
            const subPath = normNew + '/' + k.slice(prefix.length);
            files.delete(k);
            files.set(subPath, {
              ...child,
              path: subPath
            });
          }
        }
      }
      return { ok: true, oldPath: normOld, newPath: normNew };
    },

    async deletePath(remotePath) {
      const norm = normalizeRemotePath(remotePath, defaultBase());
      if (norm === '/') {
        throw new Error('Cannot delete root directory');
      }
      const prefix = norm + '/';
      for (const k of Array.from(files.keys())) {
        if (k === norm || k.startsWith(prefix)) {
          files.delete(k);
        }
      }
      return { ok: true, path: norm };
    },

    async chmod(remotePath, modeOctalString) {
      const norm = normalizeRemotePath(remotePath, defaultBase());
      const entry = files.get(norm);
      if (!entry) {
        throw new Error(`ENOENT: no such file or directory, chmod '${norm}'`);
      }
      let clean = String(modeOctalString || '0644').trim().replace(/^0o?/, '');
      if (clean.length === 3) clean = '0' + clean;
      entry.octalMode = clean;
      entry.permissions = octalToPermString(clean, entry.isDirectory);
      entry.modifiedMs = Date.now();
      return {
        ok: true,
        path: norm,
        octalMode: entry.octalMode,
        permissions: entry.permissions
      };
    }
  };
}

function createRealSftpAdapter(conn, execCommandFn, defaultHome = '/home/pi', execSudoFn = null) {
  let cachedSftp = null;
  let pendingSftpPromise = null;

  const getSftp = () => {
    if (cachedSftp) {
      return Promise.resolve(cachedSftp);
    }
    if (pendingSftpPromise) {
      return pendingSftpPromise;
    }
    pendingSftpPromise = new Promise((resolve, reject) => {
      conn.sftp((err, sftp) => {
        pendingSftpPromise = null;
        if (err) return reject(err);
        cachedSftp = sftp;
        const clearCache = () => {
          if (cachedSftp === sftp) cachedSftp = null;
        };
        sftp.once('close', clearCache);
        sftp.once('end', clearCache);
        sftp.once('error', clearCache);
        resolve(sftp);
      });
    });
    return pendingSftpPromise;
  };

  const adapter = {
    close() {
      if (cachedSftp) {
        try {
          cachedSftp.end();
        } catch (_) {}
        cachedSftp = null;
      }
      pendingSftpPromise = null;
    },

    async listDir(remotePath = defaultHome) {
      const norm = normalizeRemotePath(remotePath, defaultHome);
      const sftp = await getSftp();
      return new Promise((resolve, reject) => {
        sftp.readdir(norm, (err, list) => {
          if (err) return reject(err);
          const items = (list || []).map((item) => {
            const isDirectory = item.longname
              ? item.longname.startsWith('d')
              : (item.attrs.mode & 0o170000) === 0o040000;
            const octalMode = modeNumberToOctal(item.attrs.mode, isDirectory);
            const permissions = item.longname
              ? item.longname.split(/\s+/)[0]
              : octalToPermString(octalMode, isDirectory);
            return {
              name: item.filename,
              filename: item.filename,
              path: POSIX.join(norm, item.filename),
              isDirectory,
              type: isDirectory ? 'd' : '-',
              size: item.attrs.size || 0,
              modifiedMs: (item.attrs.mtime || 0) * 1000,
              mtime: item.attrs.mtime || 0,
              permissions,
              octalMode,
              owner: `${item.attrs.uid ?? 1000}:${item.attrs.gid ?? 1000}`
            };
          });
          items.sort((a, b) => {
            if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
            return a.name.localeCompare(b.name);
          });
          resolve(items);
        });
      });
    },

    async stat(remotePath) {
      const norm = normalizeRemotePath(remotePath, defaultHome);
      const sftp = await getSftp();
      return new Promise((resolve, reject) => {
        sftp.stat(norm, (err, stats) => {
          if (err) return reject(err);
          const isDirectory = typeof stats.isDirectory === 'function' ? stats.isDirectory() : Boolean(stats.isDirectory);
          const octalMode = modeNumberToOctal(stats.mode, isDirectory);
          resolve({
            name: POSIX.basename(norm),
            path: norm,
            isDirectory,
            isFile: !isDirectory,
            type: isDirectory ? 'd' : '-',
            size: stats.size || 0,
            modifiedMs: (stats.mtime || 0) * 1000,
            mtime: stats.mtime || 0,
            permissions: octalToPermString(octalMode, isDirectory),
            octalMode,
            owner: `${stats.uid ?? 1000}:${stats.gid ?? 1000}`
          });
        });
      });
    },

    async readFile(remotePath, encoding) {
      const norm = normalizeRemotePath(remotePath, defaultHome);
      const sftp = await getSftp();
      return new Promise((resolve, reject) => {
        const chunks = [];
        const stream = sftp.createReadStream(norm);
        stream.on('data', (chunk) => chunks.push(chunk));
        stream.on('error', (err) => {
          reject(err);
        });
        stream.on('close', () => {
          const buf = Buffer.concat(chunks);
          resolve(encoding ? buf.toString(encoding) : buf);
        });
      });
    },

    async writeFile(remotePath, bufferOrString, options = {}) {
      const norm = normalizeRemotePath(remotePath, defaultHome);
      const buf = Buffer.isBuffer(bufferOrString)
        ? bufferOrString
        : Buffer.from(String(bufferOrString ?? ''), 'utf8');

      if (options && options.sudo) {
        const tempPath = `/tmp/.pipulse-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        await adapter.writeFile(tempPath, buf, { sudo: false });
        const mvCmd = `mv -f ${quotePosix(tempPath)} ${quotePosix(norm)}`;
        const runner = typeof execSudoFn === 'function' ? execSudoFn : (c) => execCommandFn(`sudo ${c}`);
        const res = await runner(mvCmd);
        if (res && res.exitCode && res.exitCode !== 0) {
          await execCommandFn(`rm -f ${quotePosix(tempPath)}`).catch(() => {});
          throw new Error((res.stderr || res.stdout || `sudo write failed for ${norm}`).trim());
        }
        return { ok: true, path: norm, size: buf.length };
      }

      const sftp = await getSftp();
      return new Promise((resolve, reject) => {
        const stream = sftp.createWriteStream(norm);
        stream.on('error', (err) => {
          reject(err);
        });
        stream.on('close', () => {
          resolve({ ok: true, path: norm, size: buf.length });
        });
        stream.end(buf);
      });
    },

    async mkdir(remotePath) {
      const norm = normalizeRemotePath(remotePath, defaultHome);
      const res = await execCommandFn(`mkdir -p ${quotePosix(norm)} 2>&1`);
      if (res && res.exitCode && res.exitCode !== 0) {
        throw new Error((res.stdout || res.stderr || `Failed to create directory ${norm}`).trim());
      }
      return { ok: true, path: norm };
    },

    async rename(oldPath, newPath) {
      const normOld = normalizeRemotePath(oldPath, defaultHome);
      const normNew = normalizeRemotePath(newPath, defaultHome);
      const sftp = await getSftp();
      return new Promise((resolve, reject) => {
        sftp.rename(normOld, normNew, (err) => {
          if (err) return reject(err);
          resolve({ ok: true, oldPath: normOld, newPath: normNew });
        });
      });
    },

    async deletePath(remotePath) {
      const norm = normalizeRemotePath(remotePath, defaultHome);
      if (norm === '/' || norm === '/home') {
        throw new Error(`Refusing to delete protected path: ${norm}`);
      }
      const res = await execCommandFn(`rm -rf ${quotePosix(norm)} 2>&1`);
      if (res && res.exitCode && res.exitCode !== 0) {
        throw new Error((res.stdout || res.stderr || `Failed to delete ${norm}`).trim());
      }
      return { ok: true, path: norm };
    },

    async chmod(remotePath, modeOctalString) {
      const norm = normalizeRemotePath(remotePath, defaultHome);
      const clean = String(modeOctalString || '0644').replace(/^0o?/, '');
      const modeInt = parseInt(clean, 8);
      const sftp = await getSftp();
      return new Promise((resolve, reject) => {
        sftp.chmod(norm, modeInt, (err) => {
          if (err) return reject(err);
          resolve({
            ok: true,
            path: norm,
            octalMode: '0' + clean.slice(-3)
          });
        });
      });
    }
  };

  return adapter;
}

const PINOUT_ASCII = `
,--------------------------------.
| oooooooooooooooooooo J8   +====
| 1ooooooooooooooooooo      | USB
|  Wi-Fi  Pi 5  RP1         +====
|         BCM2712   8GB     |
|  PCIe   +----+            +====
|         |SoC |            | USB
|  PWR    +----+            +====
\`--------------------------------'

Revision           : d04170 (Raspberry Pi 5 Model B Rev 1.0)
SoC                : BCM2712 (Quad-core ARM Cortex-A76 @ 2.4GHz)
RAM                : 8192MB LPDDR4X-4267
Storage            : MicroSD / PCIe Gen2 NVMe
USB ports          : 4 (of which 2 USB3)
Ethernet ports     : 1 (Gigabit Ethernet with PoE+ HAT support)
Wi-Fi              : True (802.11ac dual-band)
Bluetooth          : True (BLE 5.0)
Camera ports (CSI) : 2 (MIPI CSI/DSI transceivers)

J8:
   3V3  (1) (2)  5V    
 GPIO2  (3) (4)  5V    
 GPIO3  (5) (6)  GND   
 GPIO4  (7) (8)  GPIO14
   GND  (9) (10) GPIO15
GPIO17 (11) (12) GPIO18
GPIO27 (13) (14) GND   
GPIO22 (15) (16) GPIO23
   3V3 (17) (18) GPIO24
GPIO10 (19) (20) GND   
 GPIO9 (21) (22) GPIO25
GPIO11 (23) (24) GPIO8 
   GND (25) (26) GPIO7 
 GPIO0 (27) (28) GPIO1 
 GPIO5 (29) (30) GND   
 GPIO6 (31) (32) GPIO12
GPIO13 (33) (34) GND   
GPIO19 (35) (36) GPIO16
GPIO26 (37) (38) GPIO20
   GND (39) (40) GPIO21
`.trim();

function formatTailscaleStatusText(demo) {
  const ts = demo.tailscale || createInitialDemoState(demo.osType).tailscale;
  const selfIp = ts.self.ip;
  return [
    `${ts.self.ip.padEnd(16, ' ')} ${ts.self.hostname.padEnd(22, ' ')} ${demo.osType === 'kali-linux' ? 'kali@' : 'pi@'}          linux   -`,
    `100.64.10.5      windows-workstation    operator@      windows active; direct 192.168.1.50:41641, tx 6192400 rx 4820100`,
    selfIp === '100.88.14.12'
      ? `100.104.28.64    kali-vm                kali@          linux   active; direct 192.168.122.45:41641, tx 942100 rx 1845200`
      : `100.88.14.12     raspberrypi-5          pi@            linux   active; direct 192.168.1.150:41641, tx 1524900 rx 3412800`,
    `100.119.44.90    cloud-vps-exit         admin@         linux   idle; relay "nyc", tx 8412000 rx 12940000`
  ].join('\n') + '\n';
}

function formatTailscaleStatusJson(demo) {
  const ts = demo.tailscale || createInitialDemoState(demo.osType).tailscale;
  const peerObj = {};
  for (const p of ts.peers) {
    if (p.ip === ts.self.ip) continue;
    peerObj[p.id] = {
      ID: p.id,
      HostName: p.hostname,
      DNSName: `${p.magicDns}.`,
      OS: p.os || 'linux',
      TailscaleIPs: [p.ip],
      Online: p.online !== false,
      CurAddr: p.directAddr || '',
      Relay: p.relay && p.relay.startsWith('derp:') ? p.relay.slice(5) : 'nyc',
      RxBytes: p.rxBytes || 0,
      TxBytes: p.txBytes || 0,
      sshHostKeys: p.sshOpen ? ['ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITailscaleMeshKey'] : []
    };
  }
  return JSON.stringify(
    {
      Version: ts.self.version || '1.76.1',
      BackendState: 'Running',
      MagicDNSSuffix: ts.self.tailnet || 'tailnet-alpha.ts.net',
      Self: {
        ID: demo.osType === 'kali-linux' ? 'demo-kali-ts' : 'demo-pi5',
        HostName: ts.self.hostname,
        DNSName: `${ts.self.magicDns}.`,
        OS: 'linux',
        TailscaleIPs: [ts.self.ip, ts.self.ipv6 || 'fd7a:115c:a1e0::64'],
        Online: true,
        Relay: 'nyc'
      },
      Peer: peerObj
    },
    null,
    2
  ) + '\n';
}

function executeDemoCommand(session, rawCommand) {
  const start = Date.now();
  const demo = session.demoState;
  const isKali = session.osType === 'kali-linux' || demo.osType === 'kali-linux' || session.username === 'kali';
  demo.lastCommandAt = start;

  let cmd = String(rawCommand || '').trim();
  if (!cmd) {
    return { stdout: '', stderr: '', exitCode: 0, code: 0, durationMs: 1 };
  }

  // Handle compound commands explicitly
  if (cmd === 'uname -a && cat /etc/os-release') {
    const u = executeDemoCommand(session, 'uname -a').stdout;
    const osRel = executeDemoCommand(session, 'cat /etc/os-release').stdout;
    return { stdout: u + osRel, stderr: '', exitCode: 0, code: 0, durationMs: 4 };
  }
  if (cmd === 'ip route && arp -a') {
    const r = executeDemoCommand(session, 'ip route').stdout;
    const a = executeDemoCommand(session, 'arp -a').stdout;
    return { stdout: r + '\n' + a, stderr: '', exitCode: 0, code: 0, durationMs: 4 };
  }
  if (cmd.includes('ufw status') && cmd.includes('iptables')) {
    const fw = executeDemoCommand(session, 'ufw status verbose').stdout;
    return { stdout: fw, stderr: '', exitCode: 0, code: 0, durationMs: 4 };
  }

  // Strip leading sudo if present
  if (cmd.startsWith('sudo ')) {
    cmd = cmd.slice(5).trim();
  }

  let stdout = '';
  let stderr = '';
  let exitCode = 0;

  const tempVal = (46.8 + Math.sin(Date.now() / 15000) * 2.4).toFixed(1);
  const tsSelf = (demo.tailscale && demo.tailscale.self) || {
    ip: isKali ? '100.104.28.64' : '100.88.14.12',
    ipv6: isKali ? 'fd7a:115c:a1e0::64' : 'fd7a:115c:a1e0::12',
    hostname: isKali ? 'kali-vm' : 'raspberrypi-5',
    magicDns: isKali ? 'kali-vm.tailnet.ts.net' : 'raspberrypi-5.tailnet.ts.net'
  };

  if (cmd.includes('vcgencmd measure_temp') && cmd.includes('vcgencmd get_throttled')) {
    stdout = `temp=${tempVal}'C\nthrottled=0x0\n`;
  } else if (cmd === 'vcgencmd measure_temp') {
    stdout = `temp=${tempVal}'C\n`;
  } else if (cmd === 'vcgencmd get_throttled') {
    stdout = 'throttled=0x0\n';
  } else if (cmd.startsWith('vcgencmd measure_clock')) {
    stdout = 'frequency(48)=2400000000\n';
  } else if (cmd.startsWith('vcgencmd measure_volts')) {
    stdout = 'volt=0.8712V\n';
  } else if (cmd.startsWith('vcgencmd get_mem')) {
    stdout = 'arm=8096M\ngpu=96M\n';
  } else if (cmd === 'tailscale status --json') {
    stdout = formatTailscaleStatusJson(demo);
  } else if (cmd === 'tailscale status') {
    stdout = formatTailscaleStatusText(demo);
  } else if (cmd === 'tailscale ip -4') {
    stdout = `${tsSelf.ip}\n`;
  } else if (cmd === 'tailscale ip -6') {
    stdout = `${tsSelf.ipv6}\n`;
  } else if (cmd === 'tailscale ip') {
    stdout = `${tsSelf.ip}\n${tsSelf.ipv6}\n`;
  } else if (cmd === 'tailscale netcheck') {
    stdout = [
      'Report:',
      '\t* UDP: true',
      `\t* IPv4: yes, ${isKali ? '198.51.100.42:41641' : '203.0.113.88:41641'}`,
      '\t* IPv6: no, but OS has support',
      '\t* MappingVariesByDestIP: false',
      '\t* HairPinning: true',
      '\t* PortMapping: UPnP, NAT-PMP',
      '\t* Nearest DERP: New York City (nyc)',
      '\t* DERP latency:',
      '\t\t- nyc: 11.4ms  (New York City)',
      '\t\t- ord: 24.8ms  (Chicago)',
      '\t\t- fra: 86.2ms  (Frankfurt)'
    ].join('\n') + '\n';
  } else if (cmd.startsWith('tailscale ping')) {
    const parts = cmd.split(/\s+/);
    const target = parts[parts.length - 1] || '100.88.14.12';
    const isDerp = target.includes('119.44.90') || target.includes('cloud-vps');
    stdout = isDerp
      ? `pong from ${target} (${target}) via DERP(nyc) in 19.4ms\n`
      : [
          `pong from ${target} (${target}) via DERP(nyc) in 14.2ms`,
          `pong from ${target} (${target}) via 192.168.1.150:41641 in 2.8ms`
        ].join('\n') + '\n';
  } else if (cmd.startsWith('tailscale up')) {
    if (demo.tailscale) {
      demo.tailscale.sshEnabled = true;
      if (demo.tailscale.self) demo.tailscale.self.sshEnabled = true;
    }
    stdout = [
      '[Tailscale] Authenticating node on tailnet-alpha.ts.net...',
      cmd.includes('--ssh')
        ? `[Tailscale SSH] Enabled key-free Tailnet SSH server on ${tsSelf.ip}:22 (${tsSelf.magicDns})`
        : `[Tailscale] Tunnel active on ${tsSelf.ip}`
    ].join('\n') + '\n';
  } else if (cmd.startsWith('nmap')) {
    const parts = cmd.split(/\s+/);
    const target = parts.find((p) => /^\d+\.\d+\.\d+\.\d+$|\.ts\.net$|\.local$/i.test(p)) || (isKali ? '100.88.14.12' : '127.0.0.1');
    stdout = [
      `Starting Nmap 7.94SVN ( https://nmap.org ) at ${new Date().toISOString()}`,
      `Nmap scan report for ${target}`,
      'Host is up (0.0028s latency).',
      'Not shown: 45 closed tcp ports (conn-refused)',
      'PORT      STATE SERVICE VERSION',
      '22/tcp    open  ssh     OpenSSH 9.2p1 Debian 2+deb12u3 (protocol 2.0)',
      '80/tcp    open  http    nginx 1.22.1',
      '1880/tcp  open  http    Node-RED dashboard 4.0.2',
      '5432/tcp  open  postgres PostgreSQL DB 16.2',
      '8554/tcp  open  rtsp    libcamera-vid RTSP stream',
      'Service Info: OS: Linux; CPE: cpe:/o:linux:linux_kernel:6',
      '',
      'Nmap done: 1 IP address (1 host up) scanned in 0.84 seconds'
    ].join('\n') + '\n';
  } else if (cmd.startsWith('searchsploit')) {
    const query = cmd.replace(/^searchsploit\s*/, '').trim() || 'openssh';
    stdout = [
      '--------------------------------------------------------------------------- ---------------------------------',
      ' Exploit Title                                                             |  Path',
      '--------------------------------------------------------------------------- ---------------------------------',
      ` Linux Kernel / ${query} - Privilege Audit Reference (Metasploit)          | linux/local/51842.rb`,
      ` ${query} Remote Service Enumeration & Banner Verification                 | multiple/remote/49210.py`,
      '--------------------------------------------------------------------------- ---------------------------------'
    ].join('\n') + '\n';
  } else if (cmd.startsWith('nikto')) {
    stdout = [
      '- Nikto v2.5.0',
      '---------------------------------------------------------------------------',
      `+ Target IP:          ${tsSelf.ip}`,
      '+ Target Hostname:    ' + tsSelf.magicDns,
      '+ Target Port:        80',
      '+ Server:             nginx/1.22.1',
      '+ /: The anti-clickjacking X-Frame-Options header is not present.',
      '+ 1 host(s) tested'
    ].join('\n') + '\n';
  } else if (cmd.startsWith('msfconsole')) {
    stdout = [
      '=[ metasploit v6.4.12-dev                          ]',
      '+ -- --=[ 2418 exploits - 1246 auxiliary - 423 post       ]',
      '+ -- --=[ 1468 payloads - 47 encoders - 11 nops           ]',
      'msf6 > Workspace connected to PostgreSQL & tailscale0 (100.104.28.64)'
    ].join('\n') + '\n';
  } else if (cmd.startsWith('gobuster')) {
    stdout = [
      '===============================================================',
      'Gobuster v3.6                by OJ Reeves (@TheColonial)',
      '===============================================================',
      '/api                  (Status: 200) [Size: 412]',
      '/assets               (Status: 301) [Size: 178]',
      '/index.html           (Status: 200) [Size: 18420]',
      '==============================================================='
    ].join('\n') + '\n';
  } else if (cmd.startsWith('ufw')) {
    stdout = [
      'Status: active',
      'Logging: on (low)',
      'Default: deny (incoming), allow (outgoing), disabled (routed)',
      '',
      'To                         Action      From',
      '--                         ------      ----',
      '22/tcp                     ALLOW IN    100.64.0.0/10              # Tailscale SSH Mesh',
      '80/tcp                     ALLOW IN    Anywhere',
      '41641/udp                  ALLOW IN    Anywhere                   # Tailscale WireGuard'
    ].join('\n') + '\n';
  } else if (cmd.startsWith('iptables')) {
    stdout = [
      'Chain INPUT (policy ACCEPT 18420 packets, 14M bytes)',
      ' pkts bytes target     prot opt in          out     source               destination',
      ' 8412 4120K ts-input   all  --  *           *       0.0.0.0/0            0.0.0.0/0',
      '',
      'Chain ts-input (1 references)',
      ' pkts bytes target     prot opt in          out     source               destination',
      ' 8412 4120K ACCEPT     all  --  tailscale0  *       100.64.0.0/10        0.0.0.0/0'
    ].join('\n') + '\n';
  } else if (cmd.startsWith('ss ')) {
    stdout = [
      'Netid State  Recv-Q Send-Q Local Address:Port      Peer Address:Port Process',
      'udp   UNCONN 0      0      0.0.0.0:41641           0.0.0.0:*         users:(("tailscaled",pid=612,fd=18))',
      `udp   UNCONN 0      0      ${tsSelf.ip}:53         0.0.0.0:*         users:(("tailscaled",pid=612,fd=21))`,
      'tcp   LISTEN 0      128    0.0.0.0:22              0.0.0.0:*         users:(("sshd",pid=842,fd=3))',
      `tcp   LISTEN 0      128    ${tsSelf.ip}:22         0.0.0.0:*         users:(("tailscaled",pid=612,fd=24))`,
      'tcp   LISTEN 0      511    0.0.0.0:80              0.0.0.0:*         users:(("nginx",pid=1120,fd=6))',
      isKali
        ? 'tcp   LISTEN 0      244    127.0.0.1:5432          0.0.0.0:*         users:(("postgres",pid=1244,fd=5))'
        : 'tcp   LISTEN 0      511    127.0.0.1:1880          0.0.0.0:*         users:(("node-red",pid=1512,fd=19))'
    ].join('\n') + '\n';
  } else if (cmd === 'ip route') {
    stdout = isKali
      ? [
          'default via 192.168.122.1 dev eth0 proto dhcp src 192.168.122.45 metric 100',
          '100.64.0.0/10 dev tailscale0 proto kernel scope link src 100.104.28.64',
          '10.10.14.0/23 dev tun0 proto kernel scope link src 10.10.14.8',
          '192.168.122.0/24 dev eth0 proto kernel scope link src 192.168.122.45 metric 100'
        ].join('\n') + '\n'
      : [
          'default via 192.168.1.1 dev eth0 proto dhcp src 192.168.1.100 metric 100',
          '100.64.0.0/10 dev tailscale0 proto kernel scope link src 100.88.14.12',
          '192.168.1.0/24 dev eth0 proto kernel scope link src 192.168.1.100 metric 100'
        ].join('\n') + '\n';
  } else if (cmd.startsWith('arp')) {
    stdout = [
      '? (192.168.1.1) at 00:1a:2b:3c:4d:5e [ether] on eth0',
      '? (192.168.1.50) at d8:bb:c1:14:22:09 [ether] on eth0',
      '? (100.88.14.12) at <incomplete> on tailscale0'
    ].join('\n') + '\n';
  } else if (cmd === 'ip -br addr show tailscale0') {
    stdout = `tailscale0       UNKNOWN        ${tsSelf.ip}/32 ${tsSelf.ipv6}/128\n`;
  } else if (cmd === 'uname -a') {
    stdout = isKali
      ? 'Linux kali-vm 6.8.11-amd64 #1 SMP PREEMPT_DYNAMIC Kali 6.8.11-1kali2 (2026-05-20) x86_64 GNU/Linux\n'
      : 'Linux raspberrypi 6.6.31+rpt-rpi-2712 #1 SMP PREEMPT Debian 1:6.6.31-1+rpt1 (2024-05-29) aarch64 GNU/Linux\n';
  } else if (cmd === 'uname -r') {
    stdout = isKali ? '6.8.11-amd64\n' : '6.6.31+rpt-rpi-2712\n';
  } else if (cmd === 'hostname') {
    stdout = isKali ? 'kali-vm\n' : 'raspberrypi\n';
  } else if (cmd === 'whoami') {
    stdout = `${session.username || (isKali ? 'kali' : 'pi')}\n`;
  } else if (cmd === 'pwd') {
    stdout = `${demo.cwd}\n`;
  } else if (cmd === 'uptime' || cmd === 'uptime -p') {
    const upSec = Math.floor((Date.now() - demo.bootTimeMs) / 1000);
    const days = Math.floor(upSec / 86400);
    const hours = Math.floor((upSec % 86400) / 3600);
    const mins = Math.floor((upSec % 3600) / 60);
    stdout = ` 09:52:14 up ${days} day, ${hours}:${String(mins).padStart(2, '0')},  2 users,  load average: 0.42, 0.38, 0.31\n`;
  } else if (cmd === 'pinout') {
    stdout = PINOUT_ASCII + '\n';
  } else if (cmd.startsWith('pinctrl')) {
    const lines = demo.gpio.map((p) => {
      const modeStr = p.mode === 'OUT' ? 'op' : 'ip';
      const pullStr = p.pull === 'UP' ? 'pu' : p.pull === 'DOWN' ? 'pd' : 'pn';
      const lvlStr = p.value ? 'hi' : 'lo';
      return `${String(p.bcm).padStart(2, ' ')}: ${modeStr} -- ${pullStr} | ${lvlStr} // GPIO${p.bcm}`;
    });
    stdout = lines.join('\n') + '\n';
  } else if (cmd.startsWith('df')) {
    stdout = isKali
      ? [
          'Filesystem      Size  Used Avail Use% Mounted on',
          'udev            3.9G     0  3.9G   0% /dev',
          'tmpfs           796M  1.8M  794M   1% /run',
          '/dev/sda1        80G   24G   52G  32% /',
          'tmpfs           3.9G   32M  3.9G   1% /dev/shm',
          'tmpfs           796M   64K  796M   1% /run/user/1000'
        ].join('\n') + '\n'
      : [
          'Filesystem      Size  Used Avail Use% Mounted on',
          'udev            3.9G     0  3.9G   0% /dev',
          'tmpfs           805M  9.2M  796M   2% /run',
          '/dev/mmcblk0p2   59G   15G   42G  25% /',
          'tmpfs           4.0G   24M  4.0G   1% /dev/shm',
          '/dev/mmcblk0p1  510M   82M  429M  16% /boot/firmware',
          'tmpfs           805M   48K  805M   1% /run/user/1000'
        ].join('\n') + '\n';
  } else if (cmd.startsWith('free')) {
    stdout = [
      '               total        used        free      shared  buff/cache   available',
      'Mem:          8.0Gi       1.8Gi       4.1Gi        42Mi       2.1Gi       6.1Gi',
      'Swap:         2.0Gi        12Mi       2.0Gi'
    ].join('\n') + '\n';
  } else if (cmd.startsWith('top') || cmd.startsWith('htop')) {
    const header = [
      'top - 09:52:30 up 1 day, 16:20,  2 users,  load average: 0.42, 0.38, 0.31',
      `Tasks: ${demo.processes.length + 112} total,   1 running, ${demo.processes.length + 111} sleeping,   0 stopped,   0 zombie`,
      '%Cpu(s): 18.4 us,  4.2 sy,  0.0 ni, 76.8 id,  0.4 wa,  0.0 hi,  0.2 si,  0.0 st',
      'MiB Mem :   8192.0 total,   4210.4 free,   1840.2 used,   2141.4 buff/cache',
      'MiB Swap:   2048.0 total,   2036.0 free,     12.0 used.   6124.8 avail Mem',
      '',
      '    PID USER      PR  NI    VIRT    RES    SHR S  %CPU  %MEM     TIME+ COMMAND'
    ];
    const rows = demo.processes.map(
      (p) =>
        `${String(p.pid).padStart(7, ' ')} ${p.user.padEnd(9, ' ')} 20   0 ${String(p.vsz).padStart(7, ' ')} ${String(p.rss).padStart(6, ' ')}   8420 S  ${p.cpu.toFixed(1).padStart(4, ' ')}  ${p.mem.toFixed(1).padStart(4, ' ')}   0:${p.time.padStart(5, '0')} ${p.name}`
    );
    stdout = [...header, ...rows].join('\n') + '\n';
  } else if (cmd.startsWith('ps')) {
    const header = 'USER         PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND';
    const rows = demo.processes.map(
      (p) =>
        `${p.user.padEnd(10, ' ')} ${String(p.pid).padStart(5, ' ')}  ${p.cpu.toFixed(1)}  ${p.mem.toFixed(1)} ${String(p.vsz).padStart(6, ' ')} ${String(p.rss).padStart(5, ' ')} ${p.tty.padEnd(8, ' ')} ${p.stat.padEnd(4, ' ')} ${p.start}   ${p.time} ${p.command}`
    );
    stdout = [header, ...rows].join('\n') + '\n';
  } else if (cmd.startsWith('ip ')) {
    stdout = isKali
      ? [
          'lo               UNKNOWN        127.0.0.1/8 ::1/128',
          'eth0             UP             192.168.122.45/24 fe80::5054:ff:fe12:3456/64',
          'tailscale0       UNKNOWN        100.104.28.64/32 fd7a:115c:a1e0::64/128',
          'tun0             UNKNOWN        10.10.14.8/23 fe80::a8b1:23ff:fe45:6789/64'
        ].join('\n') + '\n'
      : [
          'lo               UNKNOWN        127.0.0.1/8 ::1/128',
          'eth0             UP             192.168.1.100/24 fe80::2ccf:67ff:fe4a:1109/64',
          'wlan0            UP             192.168.1.105/24 fe80::2ccf:67ff:fe4a:110a/64',
          'tailscale0       UNKNOWN        100.88.14.12/32 fd7a:115c:a1e0::12/128',
          'docker0          DOWN           172.17.0.1/16'
        ].join('\n') + '\n';
  } else if (cmd.startsWith('iwconfig')) {
    stdout = [
      'wlan0     IEEE 802.11  ESSID:"PiLab-5GHz"',
      '          Mode:Managed  Frequency:5.22 GHz  Access Point: 2C:CF:67:01:02:03',
      '          Bit Rate=433.3 Mb/s   Tx-Power=31 dBm',
      '          Retry short limit:7   RTS thr:off   Fragment thr:off',
      '          Power Management:on',
      '          Link Quality=62/70  Signal level=-48 dBm',
      '          Rx invalid nwid:0  Rx invalid crypt:0  Rx invalid frag:0'
    ].join('\n') + '\n';
  } else if (cmd.startsWith('dmesg')) {
    stdout = isKali
      ? [
          '[Fri Nov 27 09:40:01 2026] Linux version 6.8.11-amd64 (devel@kali.org) (gcc-13 (Debian 13.2.0-24) 13.2.0)',
          '[Fri Nov 27 09:40:01 2026] DMI: VMware, Inc. VMware Virtual Platform/440BX Desktop Reference Platform',
          '[Fri Nov 27 09:40:02 2026] wireguard: WireGuard 1.0.0 loaded. See www.wireguard.com for information.',
          '[Fri Nov 27 09:40:02 2026] tun: Universal TUN/TAP device driver, 1.6 (tailscale0 registered)'
        ].join('\n') + '\n'
      : [
          '[Thu Nov 12 09:40:01 2026] Booting Linux on physical CPU 0x0000000000 [0x414fd0b1]',
          '[Thu Nov 12 09:40:01 2026] Machine model: Raspberry Pi 5 Model B Rev 1.0',
          '[Thu Nov 12 09:40:02 2026] rp1-pcie 1000100000.pcie: PCIe Gen 2 x4 link established',
          '[Thu Nov 12 09:40:02 2026] gpio-brcmstb 107d508500.gpio: Registered 2 GPIO banks (RP1)',
          '[Thu Nov 12 09:40:03 2026] raspberrypi-firmware soc:firmware: Attached to firmware from 2024-06-05',
          '[Thu Nov 12 09:40:03 2026] macb 1f00100000.ethernet eth0: Link is Up - 1Gbps/Full - flow control rx/tx',
          '[Thu Nov 12 09:40:04 2026] brcmfmac: brcmf_c_preinit_dcmds: Firmware: BCM4345/6 wl0: Apr 15 2024'
        ].join('\n') + '\n';
  } else if (cmd === 'systemctl --failed') {
    const failed = demo.services.filter((s) => s.status === 'failed');
    if (failed.length === 0) {
      stdout = '  UNIT LOAD ACTIVE SUB DESCRIPTION\n0 loaded units listed.\n';
    } else {
      stdout = failed.map((s) => `● ${s.name} loaded failed failed ${s.description}`).join('\n') + '\n';
    }
  } else if (cmd.startsWith('systemctl ')) {
    const parts = cmd.split(/\s+/);
    const action = parts[1];
    const svcName = parts[2] ? (parts[2].endsWith('.service') ? parts[2] : `${parts[2]}.service`) : '';
    const svc = demo.services.find((s) => s.name === svcName);
    if (action === 'status' && svc) {
      stdout = `● ${svc.name} - ${svc.description}\n     Loaded: loaded (/lib/systemd/system/${svc.name}; ${svc.enabled ? 'enabled' : 'disabled'})\n     Active: ${svc.status} (${svc.subState})\n   Main PID: ${svc.pid || 'n/a'}\n     Memory: ${svc.memory}\n`;
    } else if (svc && ['start', 'restart'].includes(action)) {
      svc.status = 'active';
      svc.subState = 'running';
      if (!svc.pid) svc.pid = Math.floor(1800 + Math.random() * 900);
      stdout = `[OK] ${action}ed ${svc.name}\n`;
    } else if (svc && action === 'stop') {
      svc.status = 'inactive';
      svc.subState = 'dead';
      svc.pid = 0;
      stdout = `[OK] stopped ${svc.name}\n`;
    } else {
      stdout = demo.services.map((s) => `${s.name.padEnd(32, ' ')} loaded ${s.status.padEnd(8, ' ')} ${s.subState.padEnd(8, ' ')} ${s.description}`).join('\n') + '\n';
    }
  } else if (cmd === 'lsusb') {
    stdout = [
      'Bus 004 Device 001: ID 1d6b:0003 Linux Foundation 3.0 root hub',
      'Bus 003 Device 002: ID 1050:0407 Yubico.com YubiKey 4/5 OTP+U2F+CCID',
      'Bus 003 Device 001: ID 1d6b:0002 Linux Foundation 2.0 root hub',
      'Bus 002 Device 001: ID 1d6b:0003 Linux Foundation 3.0 root hub',
      'Bus 001 Device 002: ID 1a86:7523 QinHeng Electronics CH340 serial converter',
      'Bus 001 Device 001: ID 1d6b:0002 Linux Foundation 2.0 root hub'
    ].join('\n') + '\n';
  } else if (cmd === 'lsblk') {
    stdout = isKali
      ? [
          'NAME   MAJ:MIN RM SIZE RO TYPE MOUNTPOINTS',
          'sda      8:0    0  80G  0 disk ',
          '├─sda1   8:1    0  78G  0 part /',
          '└─sda2   8:2    0   2G  0 part [SWAP]'
        ].join('\n') + '\n'
      : [
          'NAME        MAJ:MIN RM  SIZE RO TYPE MOUNTPOINTS',
          'mmcblk0     179:0    0 59.5G  0 disk ',
          '├─mmcblk0p1 179:1    0  512M  0 part /boot/firmware',
          '└─mmcblk0p2 179:2    0   59G  0 part /',
          'nvme0n1     259:0    0  500G  0 disk ',
          '└─nvme0n1p1 259:1    0  500G  0 part /mnt/nvme'
        ].join('\n') + '\n';
  } else if (cmd.includes('apt update') || cmd.includes('apt list')) {
    stdout = isKali
      ? [
          'Hit:1 http://http.kali.org/kali kali-rolling InRelease',
          'Reading package lists... Done',
          'Building dependency tree... Done',
          'Listing... Done',
          'tailscale/kali-rolling 1.76.6 amd64 [upgradable from: 1.76.1]',
          'nmap/kali-rolling 7.95+dfsg-1 amd64 [upgradable from: 7.94+git20230807]'
        ].join('\n') + '\n'
      : [
          'Hit:1 http://deb.debian.org/debian bookworm InRelease',
          'Hit:2 http://deb.debian.org/debian-security bookworm-security InRelease',
          'Hit:3 http://archive.raspberrypi.com/debian bookworm InRelease',
          'Reading package lists... Done',
          'Building dependency tree... Done',
          'Listing... Done',
          'rpi-eeprom/stable 23.1-1 arm64 [upgradable from: 22.8-1]',
          'libcamera-apps/stable 1.4.2-1 arm64 [upgradable from: 1.4.0-1]'
        ].join('\n') + '\n';
  } else if (cmd === 'cd' || cmd.startsWith('cd ')) {
    const defaultHome = isKali ? '/home/kali' : '/home/pi';
    const arg = cmd.slice(2).trim() || defaultHome;
    const nextDir = normalizeRemotePath(arg, demo.cwd);
    const entry = demo.files.get(nextDir);
    if (entry && entry.isDirectory) {
      demo.cwd = nextDir;
    } else {
      stderr = `${isKali ? 'zsh' : 'bash'}: cd: ${arg}: No such file or directory\n`;
      exitCode = 1;
    }
  } else if (cmd === 'ls' || cmd.startsWith('ls ') || cmd === 'll' || cmd.startsWith('ll ')) {
    const effectiveCmd = cmd.startsWith('ll') ? 'ls -la ' + cmd.slice(2) : cmd;
    const parts = effectiveCmd.trim().split(/\s+/).slice(1);
    const flags = parts.filter((p) => p.startsWith('-')).join('');
    const pathArg = parts.find((p) => !p.startsWith('-')) || demo.cwd;
    const targetDir = normalizeRemotePath(pathArg, demo.cwd);
    const prefix = targetDir === '/' ? '/' : targetDir + '/';
    const children = [];
    for (const [p, entry] of demo.files.entries()) {
      if (p.startsWith(prefix)) {
        const rest = p.slice(prefix.length);
        if (rest && !rest.includes('/')) {
          children.push(entry);
        }
      }
    }
    if (flags.includes('l')) {
      stdout =
        `total ${children.length * 4}\n` +
        children
          .map((c) => `${c.permissions} 1 ${c.owner.replace(':', ' ')} ${String(c.size).padStart(6, ' ')} Nov 27 09:40 ${c.name}`)
          .join('\n') +
        '\n';
    } else {
      stdout = children.map((c) => (c.isDirectory ? `${c.name}/` : c.name)).join('  ') + '\n';
    }
  } else if (cmd.startsWith('cat ')) {
    const target = normalizeRemotePath(cmd.slice(4).trim().replace(/^["']|["']$/g, ''), demo.cwd);
    const entry = demo.files.get(target);
    if (!entry) {
      stderr = `cat: ${target}: No such file or directory\n`;
      exitCode = 1;
    } else if (entry.isDirectory) {
      stderr = `cat: ${target}: Is a directory\n`;
      exitCode = 1;
    } else {
      stdout = entry.content.toString('utf8');
      if (!stdout.endsWith('\n')) stdout += '\n';
    }
  } else if (cmd.startsWith('echo ')) {
    const rawText = cmd.slice(5).trim().replace(/^["']|["']$/g, '');
    stdout = rawText + '\n';
  } else if (cmd.startsWith('python3 ')) {
    if (cmd.includes('gpio_blink')) {
      stdout = [
        '[PiPulse] Configuring BCM 17 on /dev/gpiochip4 as OUTPUT...',
        'Cycle 1: BCM 17 -> HIGH (3.3V)',
        'Cycle 1: BCM 17 -> LOW (0.0V)',
        'Cycle 2: BCM 17 -> HIGH (3.3V)',
        'Cycle 2: BCM 17 -> LOW (0.0V)',
        '[PiPulse] GPIO blink sequence completed cleanly.'
      ].join('\n') + '\n';
    } else if (cmd.includes('sensor_logger')) {
      stdout = JSON.stringify(
        {
          timestamp: new Date().toISOString(),
          sensor: 'BME280',
          bus: 'i2c-1',
          address: '0x76',
          temperature_c: 24.6,
          humidity_pct: 46.2,
          pressure_hpa: 1013.4
        },
        null,
        2
      ) + '\n';
    } else if (cmd.includes('mesh_scanner')) {
      stdout = JSON.stringify(
        {
          timestamp: new Date().toISOString(),
          scanner: 'kali-vm.tailnet.ts.net (100.104.28.64)',
          tunnel: 'tailscale0 (WireGuard P2P)',
          peersOnline: 4
        },
        null,
        2
      ) + '\n';
    } else {
      stdout = 'Python 3.11.8 (main, May 20 2026, 12:18:29) [GCC 13.2.0] on linux\nExecuted cleanly.\n';
    }
  } else if (cmd === 'crontab -l') {
    stdout = demo.cron.join('\n') + '\n';
  } else if (cmd === 'reboot' || cmd === 'shutdown -h now' || cmd === 'poweroff') {
    const hostLabel = isKali ? 'kali@kali-vm' : 'pi@raspberrypi';
    stdout = `Broadcast message from ${hostLabel} on pts/0:\nThe system will ${cmd.includes('reboot') ? 'reboot' : 'power off'} now! (Simulated cleanly)\n`;
  } else if (cmd === 'help') {
    stdout = isKali
      ? [
          'PiPulse Studio — Kali Linux VM (Tailscale Mesh) Interactive Shell',
          'Available built-in commands:',
          '  tailscale status | status --json | ip -4 | netcheck | ping <peer> | up --ssh',
          '  nmap, searchsploit, nikto, msfconsole, gobuster, ss -tulnp, ufw, iptables',
          '  ip -br addr, ip route, arp -a, ls, ll, cd, pwd, cat, ps aux, top, systemctl'
        ].join('\n') + '\n'
      : [
          'PiPulse Studio Interactive Raspberry Pi 5 Shell',
          'Available built-in commands:',
          '  vcgencmd measure_temp | get_throttled | measure_clock arm | measure_volts core',
          '  tailscale status | ip -4 | netcheck | ping <peer> | up --ssh',
          '  pinout, pinctrl, ls, ll, cd, pwd, cat, echo, df -h, free -h, top, ps aux',
          '  ip -br addr, iwconfig, dmesg, lsusb, lsblk, systemctl, python3, clear'
        ].join('\n') + '\n';
  } else {
    stdout = `[${isKali ? 'kali-vm' : 'raspberrypi'}] Executed: ${cmd}\n`;
  }

  const durationMs = Math.max(2, Date.now() - start);
  return { stdout, stderr, exitCode, code: exitCode, durationMs };
}

function createDemoPreviewServer(localPort, remoteHost, remotePort) {
  return new Promise((resolve, reject) => {
    const server = net.createServer((socket) => {
      socket.once('data', (chunk) => {
        const reqStr = chunk.toString('utf8');
        const body = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>PiPulse SSH Tunnel — ${remoteHost}:${remotePort}</title>
  <style>
    body { background: #090d16; color: #f1f5f9; font-family: system-ui, sans-serif; padding: 40px; }
    .card { max-width: 640px; margin: 0 auto; background: #111827; border: 1px solid #1e293b; border-radius: 12px; padding: 28px; }
    .badge { display: inline-block; background: #10b98122; color: #10b981; border: 1px solid #10b98155; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; }
    code { color: #ff2a6d; font-family: monospace; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">SSH LOCAL PORT FORWARD ACTIVE</span>
    <h2>PiPulse Tunnel Preview</h2>
    <p>Forwarded from Windows <code>127.0.0.1:${localPort}</code> &rarr; Remote Host <code>${remoteHost}:${remotePort}</code></p>
    <p>Request received: <code>${reqStr.split('\r\n')[0] || 'TCP Stream'}</code></p>
  </div>
</body>
</html>`;
        const response = [
          'HTTP/1.1 200 OK',
          'Content-Type: text/html; charset=utf-8',
          `Content-Length: ${Buffer.byteLength(body)}`,
          'Connection: close',
          '',
          body
        ].join('\r\n');
        socket.write(response);
        socket.end();
      });
      socket.on('error', () => {});
    });

    server.once('error', (err) => {
      reject(err);
    });

    server.listen(Number(localPort) || 0, '127.0.0.1', () => {
      resolve(server);
    });
  });
}

class SshManager {
  constructor() {
    this.sessions = new Map();
    this.activeSessionId = null;
  }

  _ensureDefaultDemoSession() {
    if (!isTestMode()) {
      throw new Error('Demo simulator is disabled outside PIPULSE_TEST_MODE=1.');
    }
    if (!this.sessions.has('demo-pi5')) {
      const demoState = createInitialDemoState('raspberry-pi');
      const session = {
        sessionId: 'demo-pi5',
        profileId: 'demo-pi5',
        name: 'Raspberry Pi 5 (Test Mock)',
        connected: true,
        mode: 'demo',
        host: 'raspberrypi.local',
        port: 22,
        username: 'pi',
        osType: 'raspberry-pi',
        connectionVia: 'lan',
        tailscaleIp: '100.88.14.12',
        magicDns: 'raspberrypi-5.tailnet.ts.net',
        defaultRemotePath: '/home/pi',
        connectedAt: Date.now(),
        systemInfo: {
          hostname: 'raspberrypi',
          model: 'Raspberry Pi 5 Model B Rev 1.0',
          os: 'Debian GNU/Linux 12 (bookworm) 64-bit',
          kernel: '6.6.31+rpt-rpi-2712',
          arch: 'aarch64',
          ramMb: 8192,
          cores: 4,
          osType: 'raspberry-pi',
          connectionVia: 'lan',
          tailscaleIp: '100.88.14.12',
          magicDns: 'raspberrypi-5.tailnet.ts.net'
        },
        securityInfo: buildSecurityInfo({
          isKali: false,
          isTailscale: false,
          fingerprint: 'SHA256:pPulseRpi5Sim9xK2mN8vQ4rT7wY1zL5cB3nF6hJ0k'
        }),
        demoState,
        sftpAdapter: createDemoSftpAdapter(demoState),
        conn: null,
        portForwards: new Map()
      };
      this.sessions.set('demo-pi5', session);
      if (!this.activeSessionId) {
        this.activeSessionId = 'demo-pi5';
      }
    }
    return this.sessions.get('demo-pi5');
  }

  _buildKaliDemoSession(sessionId = 'demo-kali-ts', profileOrConfig = {}) {
    if (!isTestMode()) {
      throw new Error('Demo simulator is disabled outside PIPULSE_TEST_MODE=1.');
    }
    const demoState = createInitialDemoState('kali-linux');
    return {
      sessionId,
      profileId: profileOrConfig.id || sessionId,
      name: profileOrConfig.name || 'Kali Linux VM (Test Mock)',
      connected: true,
      mode: 'demo',
      host: profileOrConfig.host || '100.104.28.64',
      port: Number(profileOrConfig.port) || 22,
      username: profileOrConfig.username || 'kali',
      osType: 'kali-linux',
      connectionVia: 'tailscale',
      tailscaleIp: profileOrConfig.tailscaleIp || '100.104.28.64',
      magicDns: profileOrConfig.magicDns || 'kali-vm.tailnet.ts.net',
      defaultRemotePath: '/home/kali',
      connectedAt: Date.now(),
      systemInfo: {
        hostname: 'kali-vm',
        model: 'VMware Virtual Platform / Kali Linux Rolling VM',
        os: 'Kali GNU/Linux Rolling (2026.1) x86_64',
        kernel: '6.8.11-amd64',
        arch: 'x86_64',
        ramMb: 8192,
        cores: 4,
        osType: 'kali-linux',
        connectionVia: 'tailscale',
        tailscaleIp: profileOrConfig.tailscaleIp || '100.104.28.64',
        magicDns: profileOrConfig.magicDns || 'kali-vm.tailnet.ts.net'
      },
      securityInfo: buildSecurityInfo({
        isKali: true,
        isTailscale: true,
        fingerprint: 'SHA256:pPulseKaliTs8vL3mP9qR2wX5yZ7aB1cD4eF6gH8jK'
      }),
      demoState,
      sftpAdapter: createDemoSftpAdapter(demoState),
      conn: null,
      portForwards: new Map()
    };
  }

  async connect(profileOrConfig = {}) {
    const lookupId = profileOrConfig.id || profileOrConfig.profileId || profileOrConfig.sessionId || '';
    if (
      lookupId &&
      (!profileOrConfig.password || profileOrConfig.password === '••••••••' || !profileOrConfig.passphrase)
    ) {
      const stored = profileStore.getProfileWithSecrets(lookupId);
      if (stored) {
        profileOrConfig = {
          ...stored,
          ...profileOrConfig,
          password:
            profileOrConfig.password && profileOrConfig.password !== '••••••••'
              ? profileOrConfig.password
              : stored.password,
          passphrase:
            profileOrConfig.passphrase && profileOrConfig.passphrase !== '••••••••'
              ? profileOrConfig.passphrase
              : stored.passphrase,
          privateKeyPath: profileOrConfig.privateKeyPath || stored.privateKeyPath
        };
      }
    }

    const reqId = profileOrConfig.sessionId || profileOrConfig.id || '';
    const reqHost = String(profileOrConfig.host || '').trim();
    const reqAuthType = String(profileOrConfig.authType || '').trim().toLowerCase();
    const reqMode = String(profileOrConfig.mode || '').trim().toLowerCase();

    const isKaliTarget =
      reqId === 'demo-kali-ts' ||
      profileOrConfig.osType === 'kali-linux' ||
      profileOrConfig.username === 'kali' ||
      /kali/i.test(reqHost) ||
      /kali/i.test(profileOrConfig.name || '');

    const wantsMock =
      reqAuthType === 'demo' ||
      reqAuthType === 'test-mock' ||
      reqMode === 'demo' ||
      reqHost === 'demo' ||
      reqId === 'demo-pi5' ||
      reqId === 'demo-kali-ts';

    if (wantsMock) {
      if (!isTestMode()) {
        throw new Error(
          'Demo simulator is disabled. Please select SSH Password, SSH Key, or Tailscale SSH to connect to a real device.'
        );
      }
      const isKaliDemo = Boolean(isKaliTarget || reqHost === '100.104.28.64');
      const sessionId = reqId || (isKaliDemo ? 'demo-kali-ts' : 'demo-pi5');
      let session = this.sessions.get(sessionId);
      if (!session) {
        if (isKaliDemo) {
          session = this._buildKaliDemoSession(sessionId, profileOrConfig);
        } else {
          const demoState = createInitialDemoState('raspberry-pi');
          const via = profileOrConfig.connectionVia || (isTailscaleHost(reqHost) ? 'tailscale' : 'lan');
          session = {
            sessionId,
            profileId: profileOrConfig.id || sessionId,
            name: profileOrConfig.name || 'Raspberry Pi 5 (Test Mock)',
            connected: true,
            mode: 'demo',
            host: reqHost || 'raspberrypi.local',
            port: Number(profileOrConfig.port) || 22,
            username: profileOrConfig.username || 'pi',
            osType: 'raspberry-pi',
            connectionVia: via,
            tailscaleIp: profileOrConfig.tailscaleIp || '100.88.14.12',
            magicDns: profileOrConfig.magicDns || 'raspberrypi-5.tailnet.ts.net',
            defaultRemotePath: profileOrConfig.defaultRemotePath || '/home/pi',
            connectedAt: Date.now(),
            systemInfo: {
              hostname: 'raspberrypi',
              model: 'Raspberry Pi 5 Model B Rev 1.0',
              os: 'Debian GNU/Linux 12 (bookworm) 64-bit',
              kernel: '6.6.31+rpt-rpi-2712',
              arch: 'aarch64',
              ramMb: 8192,
              cores: 4,
              osType: 'raspberry-pi',
              connectionVia: via,
              tailscaleIp: profileOrConfig.tailscaleIp || '100.88.14.12',
              magicDns: profileOrConfig.magicDns || 'raspberrypi-5.tailnet.ts.net'
            },
            securityInfo: buildSecurityInfo({
              isKali: false,
              isTailscale: via === 'tailscale',
              fingerprint: 'SHA256:pPulseRpi5Sim9xK2mN8vQ4rT7wY1zL5cB3nF6hJ0k'
            }),
            demoState,
            sftpAdapter: createDemoSftpAdapter(demoState),
            conn: null,
            portForwards: new Map()
          };
        }
        this.sessions.set(sessionId, session);
      } else {
        session.connected = true;
        if (!session.securityInfo) {
          session.securityInfo = buildSecurityInfo({
            isKali: isKaliDemo,
            isTailscale: session.connectionVia === 'tailscale',
            fingerprint: isKaliDemo
              ? 'SHA256:pPulseKaliTs8vL3mP9qR2wX5yZ7aB1cD4eF6gH8jK'
              : 'SHA256:pPulseRpi5Sim9xK2mN8vQ4rT7wY1zL5cB3nF6hJ0k'
          });
        }
      }
      this.activeSessionId = sessionId;
      return {
        sessionId: session.sessionId,
        connected: true,
        mode: 'demo',
        host: session.host,
        port: session.port,
        username: session.username,
        name: session.name,
        osType: session.osType,
        connectionVia: session.connectionVia,
        tailscaleIp: session.tailscaleIp,
        magicDns: session.magicDns,
        defaultRemotePath: session.defaultRemotePath,
        systemInfo: session.systemInfo,
        securityInfo: session.securityInfo
      };
    }

    if (!reqHost) {
      throw new Error('Host IP or hostname is required to establish an SSH connection.');
    }

    // Real SSH connection via ssh2.Client (supports LAN SSH and Tailscale Mesh SSH)
    const conn = new SshClient();
    const host = reqHost;
    const port = Number(profileOrConfig.port) || 22;
    const username = profileOrConfig.username || (isKaliTarget ? 'kali' : 'pi');
    const sessionId =
      reqId ||
      `ssh-${crypto.randomBytes(4).toString('hex')}`;

    const connectionVia =
      profileOrConfig.connectionVia ||
      (isTailscaleHost(host) || reqAuthType === 'tailscale-ssh' ? 'tailscale' : 'lan');
    const initialOsType =
      profileOrConfig.osType ||
      (isKaliTarget ? 'kali-linux' : 'raspberry-pi');

    let verifiedFingerprint = '';
    let verifiedHostStatus = 'verified';
    let hostKeyMismatchError = null;

    const connectConfig = {
      host,
      port,
      username,
      readyTimeout: Number(profileOrConfig.readyTimeout) || 8000,
      keepaliveInterval: 10000,
      hostHash: 'sha256',
      hostVerifier: (keyBuffer) => {
        try {
          const buf = Buffer.isBuffer(keyBuffer)
            ? keyBuffer
            : typeof keyBuffer === 'string' && /^[0-9a-f]+$/i.test(keyBuffer)
            ? Buffer.from(keyBuffer, 'hex')
            : Buffer.from(String(keyBuffer || ''));
          const fp =
            'SHA256:' +
            (buf.length === 32
              ? buf.toString('base64')
              : crypto.createHash('sha256').update(buf).digest('base64')
            ).replace(/=+$/, '');
          const verification = profileStore.verifyOrRecordHostKey({
            host,
            port,
            algorithm: 'ssh-hostkey',
            fingerprint: fp
          });
          if (!verification.trusted) {
            hostKeyMismatchError = new Error(
              `SSH Host Key Verification Failed (MITM Protection): Fingerprint mismatch for ${host}:${port}. Expected ${verification.expected}, got ${verification.actual}`
            );
            return false;
          }
          verifiedFingerprint = fp;
          verifiedHostStatus = verification.status || 'verified';
          return true;
        } catch (err) {
          hostKeyMismatchError = err;
          return false;
        }
      }
    };

    if (reqAuthType === 'tailscale-ssh') {
      // Tailscale SSH authenticates over the WireGuard tunnel identity without password,
      // or via keyboard-interactive / agent / optional fallback credentials if configured.
      connectConfig.tryKeyboard = true;
      if (process.env.SSH_AUTH_SOCK) {
        connectConfig.agent = process.env.SSH_AUTH_SOCK;
      }
      if (profileOrConfig.privateKeyPath && fs.existsSync(profileOrConfig.privateKeyPath)) {
        connectConfig.privateKey = fs.readFileSync(profileOrConfig.privateKeyPath);
        if (profileOrConfig.passphrase) connectConfig.passphrase = profileOrConfig.passphrase;
      } else if (profileOrConfig.privateKey) {
        connectConfig.privateKey = profileOrConfig.privateKey;
        if (profileOrConfig.passphrase) connectConfig.passphrase = profileOrConfig.passphrase;
      } else {
        connectConfig.password = profileOrConfig.password || '';
      }
    } else if (reqAuthType === 'key') {
      if (profileOrConfig.privateKey) {
        connectConfig.privateKey = profileOrConfig.privateKey;
      } else if (profileOrConfig.privateKeyPath) {
        if (!fs.existsSync(profileOrConfig.privateKeyPath)) {
          throw new Error(`SSH private key file not found: ${profileOrConfig.privateKeyPath}`);
        }
        connectConfig.privateKey = fs.readFileSync(profileOrConfig.privateKeyPath);
      } else {
        throw new Error('SSH Private Key path is required for key authentication.');
      }
      if (profileOrConfig.passphrase) {
        connectConfig.passphrase = profileOrConfig.passphrase;
      }
    } else if (profileOrConfig.privateKey) {
      connectConfig.privateKey = profileOrConfig.privateKey;
      if (profileOrConfig.passphrase) {
        connectConfig.passphrase = profileOrConfig.passphrase;
      }
    } else {
      connectConfig.password = profileOrConfig.password || '';
      connectConfig.tryKeyboard = true;
    }

    conn.on('keyboard-interactive', (name, instructions, instructionsLang, prompts, finish) => {
      finish((prompts || []).map(() => profileOrConfig.password || ''));
    });

    await new Promise((resolve, reject) => {
      let settled = false;
      conn.once('ready', () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      });
      conn.once('error', (err) => {
        if (!settled) {
          settled = true;
          reject(hostKeyMismatchError || err);
        }
      });
      conn.connect(connectConfig);
    });

    const defaultHome = username === 'root' ? '/root' : `/home/${username}`;
    const session = {
      sessionId,
      profileId: profileOrConfig.id || sessionId,
      name: profileOrConfig.name || `${username}@${host}`,
      connected: true,
      mode: 'ssh',
      authType: reqAuthType || 'password',
      host,
      port,
      username,
      osType: initialOsType,
      connectionVia,
      tailscaleIp: isTailscaleHost(host) && host.startsWith('100.') ? host : (profileOrConfig.tailscaleIp || ''),
      magicDns: host.endsWith('.ts.net') ? host : (profileOrConfig.magicDns || ''),
      defaultRemotePath: profileOrConfig.defaultRemotePath || defaultHome,
      connectedAt: Date.now(),
      systemInfo: {
        hostname: host,
        model: initialOsType === 'kali-linux' ? 'Kali Linux VM (SSH)' : 'Raspberry Pi (SSH)',
        os: 'Linux',
        kernel: '',
        arch: '',
        osType: initialOsType,
        connectionVia,
        tailscaleIp: isTailscaleHost(host) && host.startsWith('100.') ? host : (profileOrConfig.tailscaleIp || ''),
        magicDns: host.endsWith('.ts.net') ? host : (profileOrConfig.magicDns || '')
      },
      securityInfo: buildSecurityInfo({
        isKali: initialOsType === 'kali-linux',
        isTailscale: connectionVia === 'tailscale',
        fingerprint: verifiedFingerprint,
        hostKeyStatus: verifiedHostStatus,
        hostKeyVerified: Boolean(verifiedFingerprint)
      }),
      demoState: null,
      conn,
      sftpAdapter: null,
      portForwards: new Map(),
      _sudoPassword: profileOrConfig.password || '',
      _activeExecs: 0,
      _execQueue: []
    };

    session.sftpAdapter = createRealSftpAdapter(
      conn,
      (cmd) => this.execCommand(sessionId, cmd),
      defaultHome,
      (cmd) => this.execSudoCommand(sessionId, cmd)
    );

    conn.on('close', () => {
      session.connected = false;
      try {
        session.sftpAdapter?.close?.();
      } catch (_) {}
    });

    this.sessions.set(sessionId, session);
    this.activeSessionId = sessionId;

    try {
      const probe = await this.execCommand(
        sessionId,
        [
          'echo "===HOSTNAME==="; hostname 2>/dev/null || true',
          'echo "===KERNEL==="; uname -r 2>/dev/null || true',
          'echo "===ARCH==="; uname -m 2>/dev/null || true',
          'echo "===MODEL==="; (tr -d "\\0" </proc/device-tree/model 2>/dev/null || cat /sys/devices/virtual/dmi/id/product_name 2>/dev/null || echo "Linux Host"); echo ""',
          'echo "===OS==="; (grep PRETTY_NAME /etc/os-release 2>/dev/null | cut -d= -f2 | tr -d \\" || echo "Linux")',
          'echo "===TSIP==="; (tailscale ip -4 2>/dev/null || true)',
          'echo "===HOME==="; echo "$HOME"'
        ].join('; ')
      );
      const sec = {};
      let curKey = null;
      for (const rawLine of String(probe.stdout || '').split(/\r?\n/)) {
        const m = rawLine.trim().match(/^===([A-Z]+)===$/);
        if (m) {
          curKey = m[1];
          sec[curKey] = [];
        } else if (curKey) {
          const clean = rawLine.replace(/\0/g, '').trim();
          if (clean) sec[curKey].push(clean);
        }
      }
      const firstOf = (k) => (sec[k] && sec[k][0]) || '';
      if (firstOf('HOSTNAME')) session.systemInfo.hostname = firstOf('HOSTNAME');
      if (firstOf('KERNEL')) session.systemInfo.kernel = firstOf('KERNEL');
      if (firstOf('ARCH')) session.systemInfo.arch = firstOf('ARCH');
      if (firstOf('MODEL')) session.systemInfo.model = firstOf('MODEL');
      if (firstOf('OS')) session.systemInfo.os = firstOf('OS');
      const tsIp = firstOf('TSIP');
      if (tsIp && /^100\./.test(tsIp)) {
        session.tailscaleIp = tsIp;
        session.systemInfo.tailscaleIp = tsIp;
      }
      const detectedHome = firstOf('HOME');
      if (detectedHome && detectedHome.startsWith('/')) {
        session.defaultRemotePath = detectedHome;
      }

      const osCombined = `${session.systemInfo.os} ${session.systemInfo.model} ${session.systemInfo.hostname}`.toLowerCase();
      if (osCombined.includes('kali')) {
        session.osType = 'kali-linux';
      } else if (osCombined.includes('raspberry') || osCombined.includes('raspbian')) {
        session.osType = 'raspberry-pi';
      } else if (!profileOrConfig.osType) {
        session.osType = 'linux-vm';
      }
      session.systemInfo.osType = session.osType;
    } catch (_) {}

    return {
      sessionId: session.sessionId,
      connected: true,
      mode: 'ssh',
      authType: session.authType,
      host: session.host,
      port: session.port,
      username: session.username,
      name: session.name,
      osType: session.osType,
      connectionVia: session.connectionVia,
      tailscaleIp: session.tailscaleIp,
      magicDns: session.magicDns,
      defaultRemotePath: session.defaultRemotePath,
      systemInfo: session.systemInfo,
      securityInfo: session.securityInfo
    };
  }

  async disconnect(sessionId) {
    const targetId = sessionId || this.activeSessionId;
    const session = this.sessions.get(targetId);
    if (!session) return { disconnected: true };

    for (const [, fwd] of session.portForwards.entries()) {
      try {
        fwd.server.close();
      } catch (_) {}
    }
    session.portForwards.clear();

    try {
      session.sftpAdapter?.close?.();
    } catch (_) {}
    session._sudoPassword = '';

    if (session.conn) {
      try {
        session.conn.end();
      } catch (_) {}
    }
    session.connected = false;
    this.sessions.delete(targetId);

    if (this.activeSessionId === targetId) {
      const remaining = Array.from(this.sessions.keys());
      this.activeSessionId = remaining.length > 0 ? remaining[remaining.length - 1] : null;
    }
    return { disconnected: true, sessionId: targetId };
  }

  getSession(sessionId) {
    let session = null;
    if (sessionId) {
      if (this.sessions.has(sessionId)) {
        session = this.sessions.get(sessionId);
      } else {
        for (const s of this.sessions.values()) {
          if (s.profileId === sessionId || s.id === sessionId) {
            session = s;
            break;
          }
        }
      }
    } else if (this.activeSessionId && this.sessions.has(this.activeSessionId)) {
      session = this.sessions.get(this.activeSessionId);
    } else {
      const all = Array.from(this.sessions.values());
      if (all.length > 0) {
        session = all[all.length - 1];
      }
    }
    if (session && !session.securityInfo) {
      session.securityInfo = buildSecurityInfo({
        isKali: session.osType === 'kali-linux',
        isTailscale: session.connectionVia === 'tailscale'
      });
    }
    return session;
  }

  listSessions() {
    return Array.from(this.sessions.values()).map((s) => ({
      sessionId: s.sessionId,
      profileId: s.profileId,
      name: s.name,
      connected: s.connected,
      mode: s.mode,
      authType: s.authType || (s.mode === 'demo' ? 'demo' : 'password'),
      host: s.host,
      port: s.port,
      username: s.username,
      osType: s.osType || (s.systemInfo && s.systemInfo.osType) || 'raspberry-pi',
      connectionVia: s.connectionVia || (s.systemInfo && s.systemInfo.connectionVia) || 'lan',
      tailscaleIp: s.tailscaleIp || (s.systemInfo && s.systemInfo.tailscaleIp) || '',
      magicDns: s.magicDns || (s.systemInfo && s.systemInfo.magicDns) || '',
      defaultRemotePath: s.defaultRemotePath || (s.username === 'root' ? '/root' : `/home/${s.username || 'pi'}`),
      connectedAt: s.connectedAt,
      systemInfo: s.systemInfo,
      securityInfo:
        s.securityInfo ||
        buildSecurityInfo({
          isKali: s.osType === 'kali-linux',
          isTailscale: s.connectionVia === 'tailscale'
        })
    }));
  }

  getDemoState(sessionId) {
    if (!isTestMode()) return null;
    const session = this.getSession(sessionId);
    return (session && session.demoState) || null;
  }

  _withExecSlot(session, taskFn) {
    const MAX_CONCURRENT_EXECS = 4;
    if (!session._execQueue) session._execQueue = [];
    if (typeof session._activeExecs !== 'number') session._activeExecs = 0;

    return new Promise((resolve, reject) => {
      const run = () => {
        session._activeExecs += 1;
        Promise.resolve()
          .then(taskFn)
          .then(
            (val) => {
              session._activeExecs = Math.max(0, session._activeExecs - 1);
              if (session._execQueue.length > 0) {
                const next = session._execQueue.shift();
                next();
              }
              resolve(val);
            },
            (err) => {
              session._activeExecs = Math.max(0, session._activeExecs - 1);
              if (session._execQueue.length > 0) {
                const next = session._execQueue.shift();
                next();
              }
              reject(err);
            }
          );
      };

      if (session._activeExecs < MAX_CONCURRENT_EXECS) {
        run();
      } else {
        session._execQueue.push(run);
      }
    });
  }

  _runRawSshExec(session, command, stdinPayload = null) {
    if (!session.conn || !session.connected) {
      return Promise.reject(new Error('SSH connection is closed. Please reconnect.'));
    }
    return this._withExecSlot(session, () => {
      if (!session.conn || !session.connected) {
        return Promise.reject(new Error('SSH connection is closed. Please reconnect.'));
      }
      const start = Date.now();
      return new Promise((resolve, reject) => {
        session.conn.exec(command, (err, stream) => {
          if (err) return reject(err);
          let stdout = '';
          let stderr = '';
          stream.on('data', (data) => {
            stdout += data.toString('utf8');
          });
          stream.stderr.on('data', (data) => {
            stderr += data.toString('utf8');
          });
          stream.on('close', (code) => {
            const exitCode = typeof code === 'number' ? code : 0;
            resolve({
              stdout,
              stderr,
              exitCode,
              code: exitCode,
              durationMs: Math.max(1, Date.now() - start)
            });
          });
          if (stdinPayload !== null && stdinPayload !== undefined) {
            try {
              stream.write(String(stdinPayload));
              stream.end();
            } catch (_) {}
          }
        });
      });
    });
  }

  async execSudoCommand(sessionId, rawCmd) {
    const session = this.getSession(sessionId);
    if (!session) {
      throw new Error('No active SSH session. Connect to a device first.');
    }
    const cleanCmd = String(rawCmd || '').trim().replace(/^sudo\s+/, '');
    if (!cleanCmd) {
      throw new Error('Command is required');
    }

    if (session.mode === 'demo') {
      if (!isTestMode()) {
        throw new Error('Demo simulator is disabled.');
      }
      return executeDemoCommand(session, `sudo ${cleanCmd}`);
    }

    // Try passwordless sudo (-n) first
    const nopassRes = await this._runRawSshExec(session, `sudo -n sh -c ${quotePosix(cleanCmd)}`);
    if (nopassRes.exitCode === 0) {
      return nopassRes;
    }

    const stderrLower = String(nopassRes.stderr || '').toLowerCase();
    const needsPass =
      stderrLower.includes('password is required') ||
      stderrLower.includes('a terminal is required') ||
      stderrLower.includes('askpass');

    if (needsPass && session._sudoPassword) {
      // Pass password securely via stdin (never on command line args)
      return this._runRawSshExec(
        session,
        `sudo -S -p '' sh -c ${quotePosix(cleanCmd)}`,
        `${session._sudoPassword}\n`
      );
    }

    return nopassRes;
  }

  async execCommand(sessionId, command, options = {}) {
    if (typeof sessionId === 'string' && command === undefined) {
      command = sessionId;
      sessionId = this.activeSessionId;
    }
    const session = this.getSession(sessionId);
    if (!session) {
      throw new Error('No active SSH session. Connect to a device first.');
    }
    let finalCommand = String(command || '');
    const wantsSudo = Boolean(options && options.sudo) || /^\s*sudo\s+/.test(finalCommand);
    if (options && options.sudo && !finalCommand.trim().startsWith('sudo ')) {
      finalCommand = `sudo ${finalCommand}`;
    }

    if (session.mode === 'demo') {
      if (!isTestMode()) {
        throw new Error('Demo simulator is disabled.');
      }
      return executeDemoCommand(session, finalCommand);
    }

    if (wantsSudo && session._sudoPassword && /^\s*sudo\s+/.test(finalCommand)) {
      return this.execSudoCommand(sessionId, finalCommand.trim().replace(/^sudo\s+/, ''));
    }

    return this._runRawSshExec(session, finalCommand);
  }

  async createInteractiveShell(sessionId, opts = {}, onDataArg, onCloseArg) {
    const session = this.getSession(sessionId);
    if (!session) {
      throw new Error('No active SSH session. Connect to a device first.');
    }
    const cols = Number(opts.cols) || 100;
    const rows = Number(opts.rows) || 28;
    const onData = typeof onDataArg === 'function' ? onDataArg : opts.onData;
    const onClose = typeof onCloseArg === 'function' ? onCloseArg : opts.onClose;
    const emitter = new EventEmitter();

    const emitData = (str) => {
      if (typeof onData === 'function') onData(str);
      emitter.emit('data', str);
    };

    const emitClose = () => {
      if (typeof onClose === 'function') onClose();
      emitter.emit('close');
    };

    if (session.mode === 'demo') {
      if (!isTestMode()) {
        throw new Error('Demo simulator is disabled.');
      }
      let lineBuffer = '';
      let closed = false;
      const isKali = session.osType === 'kali-linux' || session.username === 'kali';

      const getPrompt = () => {
        const cwd = session.demoState.cwd;
        if (isKali) {
          const shortCwd = cwd === '/home/kali' ? '~' : cwd.startsWith('/home/kali/') ? '~/' + cwd.slice(11) : cwd;
          return `\x1b[1;36mkali@kali-vm\x1b[0m:\x1b[1;31m${shortCwd}\x1b[0m $ `;
        }
        const shortCwd = cwd === '/home/pi' ? '~' : cwd.startsWith('/home/pi/') ? '~/' + cwd.slice(9) : cwd;
        return `\x1b[1;32mpi@raspberrypi\x1b[0m:\x1b[1;34m${shortCwd}\x1b[0m $ `;
      };

      setTimeout(() => {
        if (closed) return;
        const banner = isKali
          ? [
              '\x1b[1;36mLinux kali-vm 6.8.11-amd64 #1 SMP PREEMPT_DYNAMIC Kali 6.8.11-1kali2 (2026.1) x86_64\x1b[0m',
              '\x1b[0;37mKali GNU/Linux Rolling • Tailscale Mesh VPN (100.104.28.64 / kali-vm.tailnet.ts.net)\x1b[0m',
              `Last login: ${new Date().toUTCString()} from 100.64.10.5 via tailscale0 (WireGuard P2P)`,
              ''
            ].join('\r\n')
          : [
              '\x1b[1;36mLinux raspberrypi 6.6.31+rpt-rpi-2712 #1 SMP PREEMPT Debian 1:6.6.31-1+rpt1 aarch64\x1b[0m',
              '\x1b[0;37mRaspberry Pi 5 Model B Rev 1.0 • 8GB LPDDR4X • Tailscale 100.88.14.12 • PiPulse PTY Shell\x1b[0m',
              `Last login: ${new Date().toUTCString()} from 192.168.1.50`,
              ''
            ].join('\r\n');
        emitData(banner + '\r\n' + getPrompt());
      }, 15);

      const handle = {
        on: emitter.on.bind(emitter),
        write(data) {
          if (closed) return;
          const str = String(data || '');
          for (let i = 0; i < str.length; i++) {
            const ch = str[i];
            if (ch === '\x03') {
              lineBuffer = '';
              emitData('^C\r\n' + getPrompt());
            } else if (ch === '\x0c') {
              emitData('\x1b[2J\x1b[H' + getPrompt() + lineBuffer);
            } else if (ch === '\r' || ch === '\n') {
              if (ch === '\n' && i > 0 && str[i - 1] === '\r') {
                continue;
              }
              emitData('\r\n');
              const cmd = lineBuffer.trim();
              lineBuffer = '';
              if (cmd === 'clear') {
                emitData('\x1b[2J\x1b[H' + getPrompt());
              } else if (cmd === 'exit' || cmd === 'logout') {
                emitData('logout\r\n');
                closed = true;
                emitClose();
                return;
              } else if (cmd) {
                const res = executeDemoCommand(session, cmd);
                const out = (res.stdout || '') + (res.stderr ? `\x1b[1;31m${res.stderr}\x1b[0m` : '');
                if (out) {
                  emitData(out.replace(/\r?\n/g, '\r\n'));
                }
                emitData(getPrompt());
              } else {
                emitData(getPrompt());
              }
            } else if (ch === '\x7f' || ch === '\b') {
              if (lineBuffer.length > 0) {
                lineBuffer = lineBuffer.slice(0, -1);
                emitData('\b \b');
              }
            } else if (ch >= ' ' || ch === '\t') {
              lineBuffer += ch;
              emitData(ch);
            }
          }
        },
        resize() {},
        close() {
          if (!closed) {
            closed = true;
            emitClose();
          }
        }
      };

      return handle;
    }

    if (!session.conn || !session.connected) {
      throw new Error('SSH connection is closed. Please reconnect.');
    }

    // Real SSH interactive shell
    return new Promise((resolve, reject) => {
      session.conn.shell({ term: 'xterm-256color', cols, rows }, (err, stream) => {
        if (err) return reject(err);
        stream.on('data', (chunk) => emitData(chunk.toString('utf8')));
        stream.stderr.on('data', (chunk) => emitData(chunk.toString('utf8')));
        stream.on('close', () => emitClose());

        resolve({
          on: emitter.on.bind(emitter),
          write(data) {
            stream.write(data);
          },
          resize(newCols, newRows) {
            stream.setWindow(Number(newRows) || 28, Number(newCols) || 100, 0, 0);
          },
          close() {
            try {
              stream.end();
            } catch (_) {}
          }
        });
      });
    });
  }

  async createShellSession(sessionId, opts = {}, onDataArg, onCloseArg) {
    return this.createInteractiveShell(sessionId, opts, onDataArg, onCloseArg);
  }

  async getSftpAdapter(sessionId) {
    const session = this.getSession(sessionId);
    if (!session) {
      throw new Error('No active SSH session. Connect to a device first.');
    }
    if (session.mode === 'demo' && !isTestMode()) {
      throw new Error('Demo simulator is disabled.');
    }
    if (!session.sftpAdapter) {
      throw new Error('SFTP adapter is not available for this session.');
    }
    return session.sftpAdapter;
  }

  async createPortForward(sessionId, { id, localPort, remoteHost = '127.0.0.1', remotePort = 80 } = {}) {
    const session = this.getSession(sessionId);
    if (!session) {
      throw new Error('No active SSH session. Connect to a device first.');
    }
    const fwdId = id || `fwd-${crypto.randomBytes(4).toString('hex')}`;
    const targetRemoteHost = remoteHost || '127.0.0.1';
    const targetRemotePort = Number(remotePort) || 80;
    const requestedLocalPort = Number(localPort) || 0;

    let server;
    if (session.mode === 'demo') {
      if (!isTestMode()) {
        throw new Error('Demo simulator is disabled.');
      }
      server = await createDemoPreviewServer(requestedLocalPort, targetRemoteHost, targetRemotePort);
    } else {
      if (!session.conn || !session.connected) {
        throw new Error('SSH connection is closed. Please reconnect.');
      }
      server = await new Promise((resolve, reject) => {
        const srv = net.createServer((clientSocket) => {
          session.conn.forwardOut(
            '127.0.0.1',
            clientSocket.localPort || requestedLocalPort,
            targetRemoteHost,
            targetRemotePort,
            (err, remoteStream) => {
              if (err) {
                clientSocket.destroy();
                return;
              }
              clientSocket.pipe(remoteStream).pipe(clientSocket);
            }
          );
        });
        srv.once('error', reject);
        srv.listen(requestedLocalPort, '127.0.0.1', () => resolve(srv));
      });
    }

    const boundPort = server.address().port;
    const record = {
      id: fwdId,
      localPort: boundPort,
      remoteHost: targetRemoteHost,
      remotePort: targetRemotePort,
      status: 'active',
      active: true,
      url: `http://127.0.0.1:${boundPort}`,
      createdAt: Date.now()
    };

    session.portForwards.set(fwdId, { ...record, server });
    if (session.demoState) {
      session.demoState.portForwards = this.listPortForwards(session.sessionId);
      session.demoState.tunnels = session.demoState.portForwards;
    }
    return record;
  }

  async removePortForward(sessionId, id) {
    const session = this.getSession(sessionId);
    if (!session) {
      return { removed: false, id };
    }
    const fwd = session.portForwards.get(id);
    if (fwd) {
      try {
        fwd.server.close();
      } catch (_) {}
      session.portForwards.delete(id);
    }
    if (session.demoState) {
      session.demoState.portForwards = this.listPortForwards(session.sessionId);
      session.demoState.tunnels = session.demoState.portForwards;
    }
    return { removed: true, id };
  }

  listPortForwards(sessionId) {
    const session = this.getSession(sessionId);
    if (!session || !session.portForwards) return [];
    return Array.from(session.portForwards.values()).map(({ server, ...rest }) => rest);
  }
}

const sshManager = new SshManager();
sshManager.SshManager = SshManager;
sshManager.sshManager = sshManager;

module.exports = sshManager;
