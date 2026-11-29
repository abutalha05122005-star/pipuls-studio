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

const VIRTUAL_IFACE_REGEX = /vbox|virtualbox|vmware|hyper-v|vethernet|wsl|docker|loopback|tailscale|wg/i;

function getLocalSubnets() {
  const nets = os.networkInterfaces();
  const primary = [];
  const secondary = [];
  for (const [name, addrs] of Object.entries(nets)) {
    if (!Array.isArray(addrs)) continue;
    for (const addr of addrs) {
      if ((addr.family === 'IPv4' || addr.family === 4) && !addr.internal) {
        if (isTailscaleCgnatIp(addr.address) || /tailscale|wg/i.test(name)) {
          continue;
        }
        const parts = addr.address.split('.');
        if (parts.length === 4) {
          const item = {
            interface: name,
            ip: addr.address,
            mac: normalizeMac(addr.mac),
            prefix: `${parts[0]}.${parts[1]}.${parts[2]}`
          };
          if (VIRTUAL_IFACE_REGEX.test(name)) {
            secondary.push(item);
          } else {
            primary.push(item);
          }
        }
      }
    }
  }
  return [...primary, ...secondary];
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

  let localNode = {
    ip: (localTsIfaces[0] && localTsIfaces[0].ip) || '',
    hostname: hostNameFallback,
    magicDns: '',
    online: localTsIfaces.length > 0,
    status: installed ? 'Stopped' : 'Not Installed',
    interfaces: localTsIfaces
  };

  const peersMap = new Map();

  if (cliResult.data && typeof cliResult.data === 'object') {
    const data = cliResult.data;
    const selfNode = data.Self || {};
    const selfIps = Array.isArray(selfNode.TailscaleIPs) ? selfNode.TailscaleIPs : [];
    const selfIpv4 = selfIps.find((ip) => isTailscaleCgnatIp(ip) || !ip.includes(':')) || localNode.ip;
    const selfDns = String(selfNode.DNSName || '').replace(/\.$/, '');
    const backendState = data.BackendState || (localTsIfaces.length > 0 ? 'Running' : 'Stopped');

    localNode = {
      ip: selfIpv4,
      hostname: selfNode.HostName || hostNameFallback,
      magicDns: selfDns,
      online: Boolean(selfNode.Online !== false && backendState === 'Running'),
      status: backendState,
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
      const relay = directAddr ? 'direct' : (p.Relay ? `derp:${p.Relay}` : 'offline');
      const hasSshKeys = Array.isArray(p.sshHostKeys) && p.sshHostKeys.length > 0;

      peersMap.set(ipv4, {
        id: p.ID || peerKey || `ts-${hostName}`,
        ip: ipv4,
        tailscaleIp: ipv4,
        hostname: hostName,
        magicDns: dnsName || '',
        os: osName,
        osType,
        online: Boolean(p.Online),
        relay,
        directAddr,
        sshOpen: Boolean(hasSshKeys || p.Online),
        isSimulator: false,
        rxBytes: Number(p.RxBytes) || 0,
        txBytes: Number(p.TxBytes) || 0,
        latencyMs: null
      });
    }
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
  const [arpEntries, mdnsIp, shortHostIp, tailscaleDiscovery] = await Promise.all([
    readArpTable(Math.min(700, Math.floor(timeoutMs * 0.5))),
    lookupMdnsHost('raspberrypi.local', 450),
    lookupMdnsHost('raspberrypi', 350),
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
  if (shortHostIp) {
    const existing = candidateMap.get(shortHostIp) || { ip: shortHostIp, mac: '', hostname: '' };
    if (!existing.hostname) existing.hostname = 'raspberrypi';
    candidateMap.set(shortHostIp, existing);
  }

  const nonVirtualSubnets = subnets.filter((s) => !VIRTUAL_IFACE_REGEX.test(s.interface));
  const probeSubnets = (nonVirtualSubnets.length > 0 ? nonVirtualSubnets : subnets).slice(0, 2);
  const commonOctets = [1, 2, 10, 50, 100, 101, 102, 105, 110, 150, 200];

  for (const sub of probeSubnets) {
    if (candidateMap.size >= 48) break;
    for (const oct of commonOctets) {
      const candidateIp = `${sub.prefix}.${oct}`;
      if (candidateIp !== sub.ip && !candidateMap.has(candidateIp)) {
        candidateMap.set(candidateIp, { ip: candidateIp, mac: '', hostname: '' });
      }
    }
  }

  const candidates = Array.from(candidateMap.values()).slice(0, 48);
  const probeResults = await Promise.all(
    candidates.map(async (c) => {
      const probe = await probeSshPort(c.ip, 22, 420);
      const piMac = isPiMac(c.mac);
      const isKaliBanner = /kali/i.test(probe.banner);
      const piBanner = /raspbian|debian|ubuntu|openssh/i.test(probe.banner);
      const isRaspberryPi = Boolean(!isKaliBanner && (piMac || c.hostname === 'raspberrypi.local' || c.hostname === 'raspberrypi' || (probe.sshOpen && piBanner)));
      const isTailscale = isTailscaleCgnatIp(c.ip);
      const osType = isKaliBanner ? 'kali-linux' : (isRaspberryPi ? 'raspberry-pi' : 'linux-vm');
      return {
        ip: c.ip,
        hostname: c.hostname || (piMac ? 'raspberrypi.lan' : c.ip),
        mac: c.mac || '',
        vendor: piMac ? 'Raspberry Pi Ltd' : (isTailscale ? 'Tailscale Mesh Node' : (probe.sshOpen ? 'SSH Host' : 'LAN Device')),
        sshOpen: probe.sshOpen,
        banner: probe.banner || '',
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

  // Convert any real non-simulator Tailscale peers into scan results
  const realTailscaleEntries = (tailscaleDiscovery.peers || [])
    .filter((p) => !p.isSimulator && p.online !== false)
    .map((p) => ({
      ip: p.ip,
      tailscaleIp: p.ip,
      magicDns: p.magicDns || '',
      hostname: p.magicDns || p.hostname || p.ip,
      mac: '',
      vendor: p.osType === 'kali-linux' ? 'Tailscale Mesh VM (Kali Linux)' : `Tailscale Mesh (${p.os || 'Linux'})`,
      sshOpen: Boolean(p.sshOpen),
      banner: p.sshOpen ? 'Tailscale Mesh SSH' : '',
      osType: p.osType || 'linux-vm',
      via: 'tailscale',
      relay: p.relay || 'direct',
      online: Boolean(p.online),
      isRaspberryPi: p.osType === 'raspberry-pi',
      isTailscale: true,
      isKali: p.osType === 'kali-linux',
      isSimulator: false
    }));

  // Deduplicate by IP, preferring discovered LAN SSH or Tailscale metadata
  const merged = new Map();
  for (const item of [...realTailscaleEntries, ...discoveredLan]) {
    if (!merged.has(item.ip)) {
      merged.set(item.ip, item);
    }
  }
  return Array.from(merged.values());
}

scanLanForPis.scanLanForPis = scanLanForPis;
scanLanForPis.discoverTailscalePeers = discoverTailscalePeers;
scanLanForPis.isTailscaleCgnatIp = isTailscaleCgnatIp;
module.exports = scanLanForPis;
