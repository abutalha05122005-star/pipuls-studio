const os = require('os');
const net = require('net');
const dns = require('dns');
const { exec } = require('child_process');

const RPI_MAC_PREFIXES = new Set([
  'b8-27-eb',
  'dc-a6-32',
  'e4-5f-01',
  '28-cd-c1',
  'd8-3a-dd',
  '2c-cf-67'
]);

function normalizeMac(mac) {
  if (!mac) return '';
  return String(mac).trim().toLowerCase().replace(/:/g, '-');
}

function isPiMac(mac) {
  const norm = normalizeMac(mac);
  if (norm.length < 8) return false;
  return RPI_MAC_PREFIXES.has(norm.slice(0, 8));
}

function getLocalSubnets() {
  const nets = os.networkInterfaces();
  const results = [];
  for (const [name, addrs] of Object.entries(nets)) {
    if (!Array.isArray(addrs)) continue;
    for (const addr of addrs) {
      if ((addr.family === 'IPv4' || addr.family === 4) && !addr.internal) {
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

function readArpTable(timeoutMs = 700) {
  return new Promise((resolve) => {
    exec('arp -a', { timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
      if (err || !stdout) {
        return resolve([]);
      }
      const entries = [];
      const lines = stdout.split(/\r?\n/);
      for (const line of lines) {
        // Matches Windows ARP lines like: 192.168.1.100         2c-cf-67-4a-11-09     dynamic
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
      // Wait briefly up to 150ms for SSH-2.0 banner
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
  const [arpEntries, mdnsIp] = await Promise.all([
    readArpTable(Math.min(700, Math.floor(timeoutMs * 0.5))),
    lookupMdnsHost('raspberrypi.local', 400)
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

  // Also add common Pi last-octets on the primary local subnet if candidate list is small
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
      const piBanner = /raspbian|debian|ubuntu|openssh/i.test(probe.banner);
      const isRaspberryPi = Boolean(piMac || c.hostname === 'raspberrypi.local' || (probe.sshOpen && piBanner));
      return {
        ip: c.ip,
        hostname: c.hostname || (piMac ? 'raspberrypi.lan' : c.ip),
        mac: c.mac || '00-00-00-00-00-00',
        vendor: piMac ? 'Raspberry Pi Ltd' : (probe.sshOpen ? 'SSH Host' : 'LAN Device'),
        sshOpen: probe.sshOpen,
        banner: probe.banner || (probe.sshOpen ? 'SSH-2.0-OpenSSH' : ''),
        isRaspberryPi,
        isSimulator: false
      };
    })
  );

  // Filter to interesting devices (Pi MAC, mDNS match, or open SSH port)
  const discovered = probeResults.filter((item) => item.isRaspberryPi || item.sshOpen);

  // Always include the built-in Live Simulator entry so discovery works even offline
  const simulatorEntry = {
    ip: 'raspberrypi.local',
    hostname: 'raspberrypi.local (Simulator Ready)',
    mac: '2c-cf-67-4a-11-09',
    vendor: 'Raspberry Pi 5 (Built-in Simulator)',
    sshOpen: true,
    banner: 'SSH-2.0-OpenSSH_9.2p1 Debian-2+deb12u3 (PiPulse Simulator)',
    isRaspberryPi: true,
    isSimulator: true
  };

  return [simulatorEntry, ...discovered];
}

scanLanForPis.scanLanForPis = scanLanForPis;
module.exports = scanLanForPis;
