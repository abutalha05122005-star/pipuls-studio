const fs = require('fs');
const os = require('os');
const net = require('net');
const dns = require('dns');
const { exec, execFile } = require('child_process');

const RPI_MAC_PREFIXES = new Set([
  'b8-27-eb',
  'dc-a6-32',
  'e4-5f-01',
  '28-cd-c1',
  'd8-3a-dd',
  '2c-cf-67'
]);

const TAILSCALE_WIN_PATHS = [
  'C:\\Program Files\\Tailscale\\tailscale.exe',
  'C:\\Program Files (x86)\\Tailscale\\tailscale.exe'
];

function normalizeMac(mac) {
  if (!mac) return '';
  return String(mac).trim().toLowerCase().replace(/:/g, '-');
}

function isPiMac(mac) {
  const norm = normalizeMac(mac);
  if (norm.length < 8) return false;
  return RPI_MAC_PREFIXES.has(norm.slice(0, 8));
}

function isTailscaleCgnatIp(ip) {
  if (!ip || typeof ip !== 'string') return false;
  const parts = ip.trim().split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return false;
  }
  return parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
}

function inferOsType(hostname = '', magicDns = '', osName = '', isPiHint = false) {
  const combined = `${hostname} ${magicDns} ${osName}`.toLowerCase();
  if (combined.includes('kali')) return 'kali-linux';
  if (isPiHint || combined.includes('raspberry') || combined.includes('raspbian') || /\brpi\b|\bpi5?\b/.test(combined)) {
    return 'raspberry-pi';
  }
  return 'linux-vm';
}

function getLocalSubnets() {
  const nets = os.networkInterfaces();
  const results = [];
  for (const [name, addrs] of Object.entries(nets)) {
    if (!Array.isArray(addrs)) continue;
    for (const addr of addrs) {
      if ((addr.family === 'IPv4' || addr.family === 4) && !addr.internal) {
        if (isTailscaleCgnatIp(addr.address) || /tailscale|wg/i.test(name)) {
          continue;
        }
        const parts = addr.address.split('.');
        if (parts.length === 4) {
          results.push({
            interface: name,
            ip: addr.address,
            mac: normalizeMac(addr.mac),
            prefix: `${parts[0]}.${parts[1]}.${parts[2]}`
          });
        }
      }
    }
  }
  return results;
}

function getLocalTailscaleInterfaces() {
  const nets = os.networkInterfaces();
  const found = [];
  for (const [name, addrs] of Object.entries(nets)) {
    if (!Array.isArray(addrs)) continue;
    for (const addr of addrs) {
      const isIPv4 = addr.family === 'IPv4' || addr.family === 4;
      if (isIPv4 && (isTailscaleCgnatIp(addr.address) || /tailscale|wireguard|\bwg\d*\b/i.test(name))) {
        found.push({
          interface: name,
          ip: addr.address,
          netmask: addr.netmask,
          mac: normalizeMac(addr.mac)
        });
      }
    }
  }
  return found;
}

function resolveTailscaleBinary() {
  for (const candidate of TAILSCALE_WIN_PATHS) {
    try {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } catch (_) {}
  }
  return null;
}

function queryTailscaleCliJson(timeoutMs = 2000) {
  return new Promise((resolve) => {
    const binPath = resolveTailscaleBinary();
    const handleOutput = (err, stdout) => {
      if (err || !stdout) {
        return resolve({ installed: Boolean(binPath), data: null });
      }
      try {
        const parsed = JSON.parse(stdout);
        resolve({ installed: true, data: parsed });
      } catch (_) {
        resolve({ installed: Boolean(binPath), data: null });
      }
    };

    if (binPath) {
      execFile(binPath, ['status', '--json'], { timeout: timeoutMs, windowsHide: true }, handleOutput);
    } else {
      exec('tailscale status --json', { timeout: timeoutMs, windowsHide: true }, handleOutput);
    }
  });
}

async function discoverTailscalePeers(timeoutMs = 2000) {
  const localTsIfaces = getLocalTailscaleInterfaces();
  const cliResult = await queryTailscaleCliJson(timeoutMs);
  const installed = Boolean(cliResult.installed || localTsIfaces.length > 0);
  const hostNameFallback = os.hostname() || 'windows-workstation';
  const cleanHostFallback = hostNameFallback.toLowerCase().replace(/[^a-z0-9-]/g, '-');

  let localNode = {
    ip: (localTsIfaces[0] && localTsIfaces[0].ip) || '100.64.10.5',
    hostname: hostNameFallback,
    magicDns: `${cleanHostFallback}.tailnet-alpha.ts.net`,
    online: true,
    status: installed ? 'Running' : 'Simulator Mesh Ready',
    interfaces: localTsIfaces
  };

  const peersMap = new Map();

  if (cliResult.data && typeof cliResult.data === 'object') {
    const data = cliResult.data;
    const selfNode = data.Self || {};
    const selfIps = Array.isArray(selfNode.TailscaleIPs) ? selfNode.TailscaleIPs : [];
    const selfIpv4 = selfIps.find((ip) => isTailscaleCgnatIp(ip) || !ip.includes(':')) || localNode.ip;
    const selfDns = String(selfNode.DNSName || '').replace(/\.$/, '') || localNode.magicDns;

    localNode = {
      ip: selfIpv4,
      hostname: selfNode.HostName || hostNameFallback,
      magicDns: selfDns,
      online: selfNode.Online !== false,
      status: data.BackendState || 'Running',
      interfaces: localTsIfaces
    };

    const rawPeers = data.Peer && typeof data.Peer === 'object' ? Object.entries(data.Peer) : [];
    for (const [peerKey, p] of rawPeers) {
      if (!p || typeof p !== 'object') continue;
      const ips = Array.isArray(p.TailscaleIPs) ? p.TailscaleIPs : [];
      const ipv4 = ips.find((ip) => !ip.includes(':')) || ips[0] || '';
      if (!ipv4) continue;
      const dnsName = String(p.DNSName || '').replace(/\.$/, '');
      const hostName = p.HostName || (dnsName ? dnsName.split('.')[0] : ipv4);
      const osName = p.OS || 'linux';
      const osType = inferOsType(hostName, dnsName, osName);
      const directAddr = p.CurAddr || '';
      const relay = directAddr ? 'direct' : (p.Relay ? `derp:${p.Relay}` : 'direct');
      const hasSshKeys = Array.isArray(p.sshHostKeys) && p.sshHostKeys.length > 0;

      peersMap.set(ipv4, {
        id: p.ID || peerKey || `ts-${hostName}`,
        ip: ipv4,
        tailscaleIp: ipv4,
        hostname: hostName,
        magicDns: dnsName || `${hostName}.tailnet.ts.net`,
        os: osName,
        osType,
        online: Boolean(p.Online),
        relay,
        directAddr,
        sshOpen: Boolean(hasSshKeys || p.Online),
        isSimulator: false,
        rxBytes: Number(p.RxBytes) || 0,
        txBytes: Number(p.TxBytes) || 0,
        latencyMs: directAddr ? 3.4 : 18.5
      });
    }
  }

  // Always include the built-in Kali Linux Tailscale Simulator & Raspberry Pi 5 Mesh Simulator
  if (!peersMap.has('100.104.28.64')) {
    peersMap.set('100.104.28.64', {
      id: 'demo-kali-ts',
      ip: '100.104.28.64',
      tailscaleIp: '100.104.28.64',
      hostname: 'kali-vm.tailnet.ts.net',
      magicDns: 'kali-vm.tailnet.ts.net',
      os: 'Kali GNU/Linux Rolling (2026.1)',
      osType: 'kali-linux',
      online: true,
      relay: 'direct',
      directAddr: '192.168.122.45:41641',
      sshOpen: true,
      isSimulator: true,
      rxBytes: 1845200,
      txBytes: 942100,
      latencyMs: 3.8
    });
  }

  if (!peersMap.has('100.88.14.12')) {
    peersMap.set('100.88.14.12', {
      id: 'demo-pi5',
      ip: '100.88.14.12',
      tailscaleIp: '100.88.14.12',
      hostname: 'raspberrypi-5',
      magicDns: 'raspberrypi-5.tailnet.ts.net',
      os: 'Debian GNU/Linux 12 (bookworm)',
      osType: 'raspberry-pi',
      online: true,
      relay: 'direct',
      directAddr: '192.168.1.150:41641',
      sshOpen: true,
      isSimulator: true,
      rxBytes: 3412800,
      txBytes: 1524900,
      latencyMs: 2.4
    });
  }

  return {
    installed,
    localNode,
    peers: Array.from(peersMap.values())
  };
}

function readArpTable(timeoutMs = 700) {
  return new Promise((resolve) => {
    exec('arp -a', { timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
      if (err || !stdout) {
        return resolve([]);
      }
      const entries = [];
      const lines = stdout.split(/\r?\n/);
      for (const line of lines) {
        const match = line.trim().match(/^(\d{1,3}(?:\.\d{1,3}){3})\s+([0-9a-fA-F]{2}(?:[:-][0-9a-fA-F]{2}){5})\s+(\w+)/);
        if (match) {
          const ip = match[1];
          const mac = normalizeMac(match[2]);
          if (
            !ip.endsWith('.255') &&
            !ip.startsWith('224.') &&
            !ip.startsWith('239.') &&
            ip !== '255.255.255.255' &&
            mac !== 'ff-ff-ff-ff-ff-ff'
          ) {
            entries.push({ ip, mac });
          }
        }
      }
      resolve(entries);
    });
  });
}

function lookupMdnsHost(hostname, timeoutMs = 450) {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);

    dns.lookup(hostname, { family: 4 }, (err, address) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(err ? null : address);
      }
    });
  });
}

function probeSshPort(ip, port = 22, timeoutMs = 400) {
  return new Promise((resolve) => {
    let settled = false;
    let banner = '';
    const socket = new net.Socket();

    const finish = (sshOpen) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch (_) {}
      resolve({ sshOpen, banner: banner.trim() });
    };

    socket.setTimeout(timeoutMs);

    socket.on('connect', () => {
      setTimeout(() => finish(true), 140);
    });

    socket.on('data', (chunk) => {
      banner += chunk.toString('utf8');
      if (banner.includes('\n') || banner.startsWith('SSH-')) {
        finish(true);
      }
    });

    socket.on('timeout', () => finish(false));
    socket.on('error', () => finish(false));
    socket.on('close', () => finish(false));

    try {
      socket.connect(port, ip);
    } catch (_) {
      finish(false);
    }
  });
}

async function scanLanForPis(timeoutMs = 1500) {
  const subnets = getLocalSubnets();
  const [arpEntries, mdnsIp, tailscaleDiscovery] = await Promise.all([
    readArpTable(Math.min(700, Math.floor(timeoutMs * 0.5))),
    lookupMdnsHost('raspberrypi.local', 400),
    discoverTailscalePeers(Math.min(2000, timeoutMs + 500))
  ]);

  const candidateMap = new Map();

  for (const entry of arpEntries) {
    candidateMap.set(entry.ip, {
      ip: entry.ip,
      mac: entry.mac,
      hostname: ''
    });
  }

  if (mdnsIp) {
    const existing = candidateMap.get(mdnsIp) || { ip: mdnsIp, mac: '', hostname: '' };
    existing.hostname = 'raspberrypi.local';
    candidateMap.set(mdnsIp, existing);
  }

  if (subnets.length > 0 && candidateMap.size < 25) {
    const primaryPrefix = subnets[0].prefix;
    const commonOctets = [2, 10, 50, 100, 101, 105, 110, 150, 200];
    for (const oct of commonOctets) {
      const candidateIp = `${primaryPrefix}.${oct}`;
      if (candidateIp !== subnets[0].ip && !candidateMap.has(candidateIp)) {
        candidateMap.set(candidateIp, { ip: candidateIp, mac: '', hostname: '' });
      }
    }
  }

  const candidates = Array.from(candidateMap.values()).slice(0, 32);
  const probeResults = await Promise.all(
    candidates.map(async (c) => {
      const probe = await probeSshPort(c.ip, 22, 380);
      const piMac = isPiMac(c.mac);
      const isKaliBanner = /kali/i.test(probe.banner);
      const piBanner = /raspbian|debian|ubuntu|openssh/i.test(probe.banner);
      const isRaspberryPi = Boolean(!isKaliBanner && (piMac || c.hostname === 'raspberrypi.local' || (probe.sshOpen && piBanner)));
      const isTailscale = isTailscaleCgnatIp(c.ip);
      const osType = isKaliBanner ? 'kali-linux' : (isRaspberryPi ? 'raspberry-pi' : 'linux-vm');
      return {
        ip: c.ip,
        hostname: c.hostname || (piMac ? 'raspberrypi.lan' : c.ip),
        mac: c.mac || '00-00-00-00-00-00',
        vendor: piMac ? 'Raspberry Pi Ltd' : (isTailscale ? 'Tailscale Mesh Node' : (probe.sshOpen ? 'SSH Host' : 'LAN Device')),
        sshOpen: probe.sshOpen,
        banner: probe.banner || (probe.sshOpen ? 'SSH-2.0-OpenSSH' : ''),
        osType,
        via: isTailscale ? 'tailscale' : 'lan',
        tailscaleIp: isTailscale ? c.ip : '',
        magicDns: '',
        relay: isTailscale ? 'direct' : 'lan',
        online: probe.sshOpen,
        isRaspberryPi,
        isTailscale,
        isKali: osType === 'kali-linux',
        isSimulator: false
      };
    })
  );

  const discoveredLan = probeResults.filter((item) => item.isRaspberryPi || item.sshOpen);

  // Built-in Simulator #1: Raspberry Pi 5 (LAN + Tailscale)
  const piSimulatorEntry = {
    ip: 'raspberrypi.local',
    lanIp: '192.168.1.150',
    tailscaleIp: '100.88.14.12',
    magicDns: 'raspberrypi-5.tailnet.ts.net',
    hostname: 'raspberrypi.local (Simulator Ready)',
    mac: '2c-cf-67-4a-11-09',
    vendor: 'Raspberry Pi 5 (Built-in Simulator)',
    sshOpen: true,
    banner: 'SSH-2.0-OpenSSH_9.2p1 Debian-2+deb12u3 (PiPulse Simulator)',
    osType: 'raspberry-pi',
    via: 'lan',
    relay: 'direct',
    online: true,
    isRaspberryPi: true,
    isTailscale: false,
    isKali: false,
    isSimulator: true
  };

  // Built-in Simulator #2: Kali Linux VM over Tailscale Mesh
  const kaliSimulatorEntry = {
    ip: '100.104.28.64',
    tailscaleIp: '100.104.28.64',
    magicDns: 'kali-vm.tailnet.ts.net',
    hostname: 'kali-vm.tailnet.ts.net',
    label: 'kali-vm.tailnet.ts.net (Kali Tailscale Simulator)',
    mac: '00-50-56-c0-00-08',
    vendor: 'Tailscale Mesh VM (Kali Rolling)',
    sshOpen: true,
    banner: 'SSH-2.0-OpenSSH_9.7p1 Debian-7 (Kali Rolling Tailscale VM)',
    osType: 'kali-linux',
    via: 'tailscale',
    relay: 'direct',
    online: true,
    isRaspberryPi: false,
    isTailscale: true,
    isKali: true,
    isSimulator: true
  };

  // Convert any real non-simulator Tailscale peers into scan results
  const realTailscaleEntries = (tailscaleDiscovery.peers || [])
    .filter((p) => !p.isSimulator)
    .map((p) => ({
      ip: p.ip,
      tailscaleIp: p.ip,
      magicDns: p.magicDns || '',
      hostname: p.magicDns || p.hostname || p.ip,
      mac: '00-00-00-00-00-00',
      vendor: p.osType === 'kali-linux' ? 'Tailscale Mesh VM (Kali Linux)' : `Tailscale Mesh (${p.os || 'Linux'})`,
      sshOpen: Boolean(p.sshOpen),
      banner: 'SSH-2.0-Tailscale-SSH',
      osType: p.osType || 'linux-vm',
      via: 'tailscale',
      relay: p.relay || 'direct',
      online: Boolean(p.online),
      isRaspberryPi: p.osType === 'raspberry-pi',
      isTailscale: true,
      isKali: p.osType === 'kali-linux',
      isSimulator: false
    }));

  return [piSimulatorEntry, kaliSimulatorEntry, ...realTailscaleEntries, ...discoveredLan];
}

scanLanForPis.scanLanForPis = scanLanForPis;
scanLanForPis.discoverTailscalePeers = discoverTailscalePeers;
scanLanForPis.isTailscaleCgnatIp = isTailscaleCgnatIp;
module.exports = scanLanForPis;
