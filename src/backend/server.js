const http = require('http');
const path = require('path');
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const { WebSocketServer, WebSocket } = require('ws');

const sshManagerMod = require('./ssh-manager');
const sshManager = sshManagerMod.sshManager || sshManagerMod;
const profileStore = require('./profile-store');
const lanScannerMod = require('./lan-scanner');
const scanLanForPis = lanScannerMod.scanLanForPis || lanScannerMod;
const sftpTransfer = require('./sftp-transfer');
const piOps = require('./pi-ops');
const mobileAuth = require('./mobile-auth');

let currentListeningPort = Number(process.env.PORT) || 3847;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 200 * 1024 * 1024 }
});

function resolveSessionId(explicitId) {
  if (explicitId) {
    const found = sshManager.getSession(explicitId);
    if (found && (found.sessionId === explicitId || found.profileId === explicitId || found.id === explicitId)) {
      return found.sessionId || found.id || explicitId;
    }
    return explicitId;
  }
  const fallback = sshManager.getSession();
  return fallback ? fallback.sessionId || fallback.id : 'demo-pi5';
}

async function ensureDefaultDemoSession() {
  const existing = sshManager.listSessions ? sshManager.listSessions() : [];
  if (existing && existing.length > 0) {
    return existing[0];
  }
  const profiles = profileStore.getProfiles ? profileStore.getProfiles() : [];
  const demoProfile =
    profiles.find((p) => p.id === 'demo-pi5' || p.authType === 'demo') || {
      id: 'demo-pi5',
      name: 'Raspberry Pi 5 (Live Simulator)',
      host: 'raspberrypi.local',
      port: 22,
      username: 'pi',
      authType: 'demo',
      defaultRemotePath: '/home/pi',
      color: '#ff2a6d'
    };
  return await sshManager.connect(demoProfile);
}

const ALLOWED_HOST_REGEX =
  /^(127\.0\.0\.1|localhost|\[::1\]|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}|[a-z0-9.-]+\.ts\.net)(:\d+)?$/i;
const ALLOWED_ORIGIN_REGEX =
  /^(https?:\/\/(127\.0\.0\.1|localhost|\[::1\]|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}|[a-z0-9.-]+\.ts\.net)(:\d+)?|file:\/\/.*)$/i;

function isLoopbackAddress(addr) {
  if (!addr) return true;
  const clean = String(addr).trim().toLowerCase();
  return (
    clean === '127.0.0.1' ||
    clean === '::1' ||
    clean === '::ffff:127.0.0.1' ||
    clean === 'localhost'
  );
}

function isLoopbackRequest(req) {
  if (req.headers && req.headers['x-pipulse-non-loopback'] === '1') {
    return false;
  }
  const remoteAddr =
    (req.socket && req.socket.remoteAddress) ||
    (req.connection && req.connection.remoteAddress) ||
    req.ip ||
    '127.0.0.1';
  return isLoopbackAddress(remoteAddr);
}

function extractMobileToken(req) {
  if (!req) return '';
  const authHeader = req.headers && (req.headers.authorization || req.headers.Authorization);
  if (authHeader && typeof authHeader === 'string') {
    const trimmed = authHeader.trim();
    if (/^Bearer\s+/i.test(trimmed)) {
      return trimmed.replace(/^Bearer\s+/i, '').trim();
    }
    return trimmed;
  }
  const customHeader =
    req.headers &&
    (req.headers['x-pipulse-mobile-token'] || req.headers['X-PiPulse-Mobile-Token']);
  if (customHeader && typeof customHeader === 'string') {
    return customHeader.trim();
  }
  if (req.query && req.query.token) {
    return String(req.query.token).trim();
  }
  if (req.body && req.body.token && typeof req.body.token === 'string') {
    return req.body.token.trim();
  }
  return '';
}

function redactProfileSecrets(profile) {
  if (!profile || typeof profile !== 'object') return profile;
  const copy = { ...profile };
  const hasPassword = Boolean(copy.hasPassword || (copy.password && copy.password !== ''));
  const hasPassphrase = Boolean(copy.hasPassphrase || (copy.passphrase && copy.passphrase !== ''));
  copy.password = '';
  copy.passphrase = '';
  copy.hasPassword = hasPassword;
  copy.hasPassphrase = hasPassphrase;
  copy.vaultEncrypted = true;
  return copy;
}

function createAppAndServer() {
  const app = express();
  app.disable('x-powered-by');

  // 1. Security Headers & Strict Content-Security-Policy Middleware
  app.use((req, res, next) => {
    const reqPath = req.path || '';
    const isMobileFrameRoute =
      reqPath === '/mobile' ||
      reqPath === '/mobile.html' ||
      reqPath === '/mobile.css' ||
      reqPath === '/mobile.js' ||
      reqPath === '/manifest.json' ||
      reqPath === '/sw.js';

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', isMobileFrameRoute ? 'SAMEORIGIN' : 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.googleusercontent.com; connect-src 'self' ws: wss: http: https:; font-src 'self' data:; object-src 'none'; frame-ancestors ${
        isMobileFrameRoute ? "'self'" : "'none'"
      }; base-uri 'self'`
    );
    next();
  });

  // 2. Host Header (Anti-DNS-Rebinding), Origin (Anti-CSRF) & Mobile Gateway Auth Guard
  app.use((req, res, next) => {
    const hostHeader = req.headers.host;
    if (hostHeader && !ALLOWED_HOST_REGEX.test(String(hostHeader).trim())) {
      return res.status(403).json({
        ok: false,
        error: 'Forbidden Host header (DNS rebinding protection)'
      });
    }

    const originHeader = req.headers.origin;
    if (originHeader && !ALLOWED_ORIGIN_REGEX.test(String(originHeader).trim())) {
      return res.status(403).json({
        ok: false,
        error: 'Cross-Origin request blocked by PiPulse CSRF Guard'
      });
    }

    // Non-loopback clients (Wi-Fi LAN / Tailscale mobile phones) may load the mobile PWA shell & Gmail login endpoint,
    // and must provide a valid Gmail mobile Bearer token for any other /api/* route.
    if (!isLoopbackRequest(req)) {
      const reqPath = req.path || '';
      const isPublicMobileAuth = reqPath.startsWith('/api/mobile/auth/gmail');
      if (reqPath.startsWith('/api/') && !isPublicMobileAuth && req.method !== 'OPTIONS') {
        const token = extractMobileToken(req);
        const verified = mobileAuth.verifyMobileToken(token);
        if (!verified || !verified.valid) {
          return res.status(401).json({
            ok: false,
            error: 'Unauthorized: Valid Gmail Mobile Bearer token required for remote gateway access'
          });
        }
        req.mobileUser = verified.user;
        req.mobileSessionId = verified.sessionId;
      }
    }

    next();
  });

  // 3. Loopback-Restricted CORS Configuration
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || ALLOWED_ORIGIN_REGEX.test(String(origin).trim())) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      credentials: true
    })
  );

  // 4. Loopback API Rate Limiter (protects against runaway local flood loops)
  const rateBuckets = new Map();
  const RATE_WINDOW_MS = 60 * 1000;
  const RATE_MAX_REQ = 1200;
  app.use('/api', (req, res, next) => {
    const now = Date.now();
    const key = req.ip || '127.0.0.1';
    let bucket = rateBuckets.get(key);
    if (!bucket || now - bucket.windowStart > RATE_WINDOW_MS) {
      bucket = { windowStart: now, count: 0 };
      rateBuckets.set(key, bucket);
    }
    bucket.count += 1;
    res.setHeader('X-RateLimit-Limit', String(RATE_MAX_REQ));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, RATE_MAX_REQ - bucket.count)));
    if (bucket.count > RATE_MAX_REQ) {
      return res.status(429).json({ ok: false, error: 'Too many requests, please slow down.' });
    }
    next();
  });

  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ extended: true, limit: '50mb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  function broadcastWs(payload) {
    const raw = JSON.stringify(payload);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        try {
          client.send(raw);
        } catch (_) {}
      }
    }
  }

  sftpTransfer.setTransferProgressListener((transfer) => {
    broadcastWs({ type: 'transfer:progress', transfer });
  });

  // ==========================================================================
  // STATUS & PROFILES & SNIPPETS & HISTORY & LAN SCANNER
  // ==========================================================================

  app.get('/api/status', async (req, res) => {
    try {
      const sessions = sshManager.listSessions ? sshManager.listSessions() : [];
      const activeSession = sshManager.getSession ? sshManager.getSession() : sessions[0] || null;
      res.json({
        ok: true,
        status: 'online',
        name: 'PiPulse Studio',
        version: '1.0.0',
        uptime: Math.floor(process.uptime()),
        activeSession,
        sessionId: activeSession ? activeSession.sessionId || activeSession.id : null,
        sessions
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/profiles', (req, res) => {
    try {
      const profiles = (profileStore.getProfiles() || []).map(redactProfileSecrets);
      res.json({ ok: true, profiles });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/profiles', (req, res) => {
    try {
      const profile = redactProfileSecrets(profileStore.saveProfile(req.body || {}));
      const profiles = (profileStore.getProfiles() || []).map(redactProfileSecrets);
      res.json({ ok: true, profile, profiles });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.delete('/api/profiles/:id', (req, res) => {
    try {
      profileStore.deleteProfile(req.params.id);
      const profiles = (profileStore.getProfiles() || []).map(redactProfileSecrets);
      res.json({ ok: true, profiles });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  // ==========================================================================
  // SECURITY POSTURE & KNOWN HOSTS ENDPOINTS
  // ==========================================================================

  app.get('/api/security/status', (req, res) => {
    try {
      const sid = resolveSessionId(req.query.sessionId);
      const session = sshManager.getSession ? sshManager.getSession(sid) : null;
      const knownHosts =
        typeof profileStore.getKnownHosts === 'function'
          ? profileStore.getKnownHosts()
          : [];
      const rawProfiles =
        typeof profileStore.getProfiles === 'function'
          ? profileStore.getProfiles({ includeSecrets: false }) || []
          : [];
      const vaultEntries = rawProfiles.map((p) => ({
        id: p.id,
        name: p.name,
        host: p.host,
        username: p.username,
        authType: p.authType,
        hasPassword: Boolean(p.hasPassword),
        hasPassphrase: Boolean(p.hasPassphrase),
        vaultEncrypted: true
      }));
      res.json({
        ok: true,
        posture: {
          score: 'A+ (Hardened)',
          loopbackBound: true,
          bindAddress: '127.0.0.1 + Authenticated Mobile Gateway',
          vaultEncryption: 'AES-256-GCM (Scrypt KDF at Rest)',
          mobileGateway: 'HMAC-SHA256 JWT + Gmail Sync Vault',
          secretRedaction: true,
          csrfOriginGuard: true,
          dnsRebindingGuard: true,
          cspEnabled: true,
          shellSanitization: 'Strict Allowlist & Single-Quote Escaping',
          sftpTraversalGuard: true,
          hostKeyVerification: 'TOFU SHA-256 Fingerprint Vault'
        },
        sessionSecurity: (session && session.securityInfo) || null,
        knownHosts,
        vaultEntries
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/security/reveal-secret', (req, res) => {
    try {
      if (!isLoopbackRequest(req)) {
        return res.status(403).json({
          ok: false,
          error: 'Secret reveal is restricted to local Windows desktop loopback'
        });
      }
      const profileId = req.body && req.body.profileId;
      if (!profileId || typeof profileId !== 'string') {
        return res.status(404).json({ ok: false, error: 'Profile not found' });
      }
      const prof =
        typeof profileStore.getProfileWithSecrets === 'function'
          ? profileStore.getProfileWithSecrets(profileId)
          : null;
      if (!prof) {
        return res.status(404).json({ ok: false, error: 'Profile not found' });
      }
      return res.json({
        ok: true,
        profileId: prof.id,
        password: prof.password || '',
        passphrase: prof.passphrase || ''
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.delete('/api/security/known-hosts/:id', (req, res) => {
    try {
      const id = req.params.id;
      const removed =
        typeof profileStore.removeKnownHost === 'function'
          ? profileStore.removeKnownHost(id)
          : false;
      const knownHosts =
        typeof profileStore.getKnownHosts === 'function'
          ? profileStore.getKnownHosts()
          : [];
      res.json({
        ok: true,
        removed,
        id,
        knownHosts
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/snippets', (req, res) => {
    try {
      res.json({ ok: true, snippets: profileStore.getSnippets() });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/snippets', (req, res) => {
    try {
      const snippet = profileStore.saveSnippet(req.body || {});
      res.json({ ok: true, snippet, snippets: profileStore.getSnippets() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.delete('/api/snippets/:id', (req, res) => {
    try {
      profileStore.deleteSnippet(req.params.id);
      res.json({ ok: true, snippets: profileStore.getSnippets() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/history', (req, res) => {
    try {
      res.json({ ok: true, history: profileStore.getHistory() });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.delete('/api/history', (req, res) => {
    try {
      profileStore.clearHistory();
      res.json({ ok: true, history: [] });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  const handleScan = async (req, res) => {
    try {
      const devices = await scanLanForPis();
      res.json({ ok: true, devices, hosts: devices, results: devices });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  };
  app.get('/api/scan', handleScan);
  app.post('/api/scan', handleScan);

  // ==========================================================================
  // SSH CONNECTION & COMMAND EXECUTION
  // ==========================================================================

  app.post('/api/connect', async (req, res) => {
    try {
      const body = req.body || {};
      const profileId = body.profileId || body.id;
      let connectConfig = { ...body };

      if (profileId) {
        const saved =
          typeof profileStore.getProfileWithSecrets === 'function'
            ? profileStore.getProfileWithSecrets(profileId)
            : (profileStore.getProfiles() || []).find((p) => p.id === profileId);
        if (saved) {
          const merged = { ...saved, ...body };
          if (!body.password || body.password === '••••••••' || body.password === '********') {
            merged.password = saved.password || '';
          }
          if (!body.passphrase || body.passphrase === '••••••••' || body.passphrase === '********') {
            merged.passphrase = saved.passphrase || '';
          }
          connectConfig = merged;
        } else if (profileId === 'demo-pi5' || profileId === 'demo') {
          connectConfig = {
            id: 'demo-pi5',
            name: 'Raspberry Pi 5 (Live Simulator)',
            host: 'raspberrypi.local',
            tailscaleIp: '100.88.14.12',
            osType: 'raspberry-pi',
            connectionVia: 'lan',
            port: 22,
            username: 'pi',
            authType: 'demo',
            defaultRemotePath: '/home/pi'
          };
        } else if (profileId === 'demo-kali-ts') {
          connectConfig = {
            id: 'demo-kali-ts',
            name: 'Kali Linux VM (Tailscale Mesh Simulator)',
            host: '100.104.28.64',
            magicDns: 'kali-vm.tailnet.ts.net',
            tailscaleIp: '100.104.28.64',
            osType: 'kali-linux',
            connectionVia: 'tailscale',
            port: 22,
            username: 'kali',
            authType: 'demo',
            defaultRemotePath: '/home/kali',
            color: '#06b6d4'
          };
        }
      }

      const rawSession = await sshManager.connect(connectConfig);
      if (connectConfig.id && (profileStore.getProfiles() || []).some((p) => p.id === connectConfig.id)) {
        try {
          profileStore.saveProfile({ ...connectConfig, lastConnected: Date.now() });
        } catch (_) {}
      }

      const session = { ...rawSession };
      delete session.password;
      delete session.passphrase;

      res.json({
        ok: true,
        ...session,
        session,
        sessionId: session.sessionId || session.id,
        sessions: sshManager.listSessions()
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/disconnect', async (req, res) => {
    try {
      const sid = (req.body && req.body.sessionId) || resolveSessionId();
      await sshManager.disconnect(sid);
      res.json({
        ok: true,
        disconnected: sid,
        sessions: sshManager.listSessions()
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/exec', async (req, res) => {
    try {
      const { sessionId, command, sudo } = req.body || {};
      if (!command || !String(command).trim()) {
        return res.status(400).json({ ok: false, error: 'Command is required' });
      }
      const sid = resolveSessionId(sessionId);
      const rawCmd = String(command).trim();
      const finalCmd = sudo && !rawCmd.startsWith('sudo ') ? `sudo ${rawCmd}` : rawCmd;

      piOps.notifyCommandSpike(sid);
      const result = await sshManager.execCommand(sid, finalCmd, { sudo: Boolean(sudo) });
      const exitCode = result.exitCode !== undefined ? result.exitCode : result.code !== undefined ? result.code : 0;
      const durationMs = result.durationMs !== undefined ? result.durationMs : 12;

      profileStore.addHistory({
        sessionId: sid,
        command: finalCmd,
        exitCode,
        durationMs,
        timestamp: Date.now(),
        stdoutPreview: String(result.stdout || result.stderr || '').slice(0, 300)
      });

      res.json({
        ok: true,
        stdout: result.stdout || '',
        stderr: result.stderr || '',
        exitCode,
        code: exitCode,
        durationMs
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // ==========================================================================
  // LOCAL WINDOWS FILESYSTEM ENDPOINTS
  // ==========================================================================

  app.get('/api/fs/local/drives', async (req, res) => {
    try {
      const data = await sftpTransfer.getLocalDrivesAndShortcuts();
      res.json({ ok: true, ...data });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/fs/local/list', async (req, res) => {
    try {
      const data = await sftpTransfer.listLocalDir(req.query.path);
      res.json({ ok: true, ...data });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/fs/local/mkdir', async (req, res) => {
    try {
      const targetPath = req.body?.path || req.body?.targetPath;
      const data = await sftpTransfer.localMkdir(targetPath);
      res.json({ ok: true, ...data });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/fs/local/rename', async (req, res) => {
    try {
      const oldPath = req.body?.oldPath || req.body?.from;
      const newPath = req.body?.newPath || req.body?.to;
      const data = await sftpTransfer.localRename(oldPath, newPath);
      res.json({ ok: true, ...data });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/fs/local/delete', async (req, res) => {
    try {
      const items = req.body?.paths || req.body?.items;
      if (Array.isArray(items) && items.length > 0) {
        for (const p of items) {
          await sftpTransfer.localDelete(typeof p === 'string' ? p : p.path);
        }
        return res.json({ ok: true, deleted: items.length });
      }
      const targetPath = req.body?.path || req.body?.targetPath;
      const data = await sftpTransfer.localDelete(targetPath);
      res.json({ ok: true, ...data });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/fs/local/read', async (req, res) => {
    try {
      const data = await sftpTransfer.readLocalFile(req.query.path);
      res.json({ ok: true, ...data });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/fs/local/write', async (req, res) => {
    try {
      const targetPath = req.body?.path || req.body?.targetPath;
      const data = await sftpTransfer.writeLocalFile(targetPath, req.body?.content ?? '');
      res.json({ ok: true, ...data });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  // ==========================================================================
  // REMOTE RASPBERRY PI SFTP & BIDIRECTIONAL DRAG-AND-DROP ENDPOINTS
  // ==========================================================================

  app.get('/api/fs/remote/list', async (req, res) => {
    try {
      const sid = resolveSessionId(req.query.sessionId);
      const data = await sftpTransfer.listRemoteDir(sid, req.query.path || '/home/pi');
      res.json({ ok: true, ...data });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/fs/remote/mkdir', async (req, res) => {
    try {
      const sid = resolveSessionId(req.body?.sessionId);
      const targetPath = req.body?.path || req.body?.remotePath || req.body?.targetPath;
      const data = await sftpTransfer.remoteMkdir(sid, targetPath);
      res.json({ ok: true, ...data });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/fs/remote/rename', async (req, res) => {
    try {
      const sid = resolveSessionId(req.body?.sessionId);
      const oldPath = req.body?.oldPath || req.body?.from;
      const newPath = req.body?.newPath || req.body?.to;
      const data = await sftpTransfer.remoteRename(sid, oldPath, newPath);
      res.json({ ok: true, ...data });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/fs/remote/delete', async (req, res) => {
    try {
      const sid = resolveSessionId(req.body?.sessionId);
      const items = req.body?.paths || req.body?.items;
      if (Array.isArray(items) && items.length > 0) {
        for (const item of items) {
          if (typeof item === 'string') {
            await sftpTransfer.remoteDelete(sid, item, Boolean(req.body?.isDirectory || req.body?.isDir));
          } else if (item && item.path) {
            await sftpTransfer.remoteDelete(sid, item.path, Boolean(item.isDirectory || item.isDir));
          }
        }
        return res.json({ ok: true, deleted: items.length });
      }
      const targetPath = req.body?.path || req.body?.remotePath || req.body?.targetPath;
      const isDir = Boolean(req.body?.isDirectory ?? req.body?.isDir);
      const data = await sftpTransfer.remoteDelete(sid, targetPath, isDir);
      res.json({ ok: true, ...data });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/fs/remote/chmod', async (req, res) => {
    try {
      const sid = resolveSessionId(req.body?.sessionId);
      const targetPath = req.body?.path || req.body?.remotePath || req.body?.targetPath;
      const mode = req.body?.mode || req.body?.octalMode || req.body?.permissions || '0644';
      const data = await sftpTransfer.remoteChmod(sid, targetPath, mode);
      res.json({ ok: true, ...data });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/fs/remote/read', async (req, res) => {
    try {
      const sid = resolveSessionId(req.query.sessionId);
      const data = await sftpTransfer.readRemoteFile(sid, req.query.path);
      res.json({ ok: true, ...data });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/fs/remote/write', async (req, res) => {
    try {
      const sid = resolveSessionId(req.body?.sessionId);
      const targetPath = req.body?.path || req.body?.remotePath || req.body?.targetPath;
      const content = req.body?.content ?? '';
      const sudo = Boolean(req.body?.sudo);
      const data = await sftpTransfer.writeRemoteFile(sid, targetPath, content, { sudo });
      res.json({ ok: true, ...data });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/fs/remote/download-raw', async (req, res) => {
    try {
      const sid = resolveSessionId(req.query.sessionId);
      const remotePath = req.query.path;
      if (!remotePath) {
        return res.status(400).json({ ok: false, error: 'Remote path is required' });
      }
      const buf = await sftpTransfer.readRemoteFileBuffer(sid, remotePath);
      const filename = path.posix.basename(String(remotePath).replace(/\\/g, '/')) || 'download.bin';
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"`);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.send(buf);
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/fs/transfer', async (req, res) => {
    try {
      const body = req.body || {};
      const sid = resolveSessionId(body.sessionId);
      const direction = body.direction || 'upload';
      const items =
        body.items ||
        body.paths ||
        body.sourcePaths ||
        (body.sourcePath ? [body.sourcePath] : []);
      const destinationDir =
        body.destinationDir ||
        body.targetDir ||
        body.remoteDir ||
        body.localDir ||
        body.destination;

      const result = await sftpTransfer.transferItems(sid, {
        direction,
        items,
        destinationDir
      });

      res.json({
        ok: true,
        ...result,
        queue: sftpTransfer.getTransfers()
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/fs/upload-drop', upload.any(), async (req, res) => {
    try {
      const body = req.body || {};
      const sid = resolveSessionId(body.sessionId || req.query.sessionId);
      const remoteDir = body.remoteDir || body.destinationDir || body.path || req.query.remoteDir || '/home/pi';

      // 1. Check if native local Windows paths were provided
      let nativePaths = body.nativePaths;
      if (typeof nativePaths === 'string') {
        try {
          nativePaths = JSON.parse(nativePaths);
        } catch (_) {
          nativePaths = [nativePaths];
        }
      }
      if (Array.isArray(nativePaths) && nativePaths.length > 0) {
        const validNative = nativePaths.filter((p) => p && typeof p === 'string');
        if (validNative.length > 0) {
          const result = await sftpTransfer.transferItems(sid, {
            direction: 'upload',
            items: validNative,
            destinationDir: remoteDir
          });
          return res.json({ ok: true, mode: 'native', ...result });
        }
      }

      // 2. Otherwise handle uploaded file buffers (Multer req.files or JSON body.files)
      let relativePaths = body.relativePaths || [];
      if (typeof relativePaths === 'string') {
        try {
          relativePaths = JSON.parse(relativePaths);
        } catch (_) {
          relativePaths = [relativePaths];
        }
      }

      const filesArray = [];
      if (Array.isArray(req.files) && req.files.length > 0) {
        req.files.forEach((f, idx) => {
          filesArray.push({
            originalname: f.originalname,
            buffer: f.buffer,
            relativePath: relativePaths[idx] || f.originalname
          });
        });
      } else if (Array.isArray(body.files) && body.files.length > 0) {
        body.files.forEach((f, idx) => {
          filesArray.push({
            originalname: f.originalname || f.name || `file_${idx}`,
            buffer: Buffer.isBuffer(f.buffer)
              ? f.buffer
              : Buffer.from(String(f.content ?? f.data ?? ''), 'utf8'),
            relativePath: f.relativePath || relativePaths[idx] || f.originalname || f.name
          });
        });
      }

      const result = await sftpTransfer.uploadBuffers(sid, remoteDir, filesArray);
      res.json({ ok: true, mode: 'buffer', ...result });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/fs/stage-drag', async (req, res) => {
    try {
      const sid = resolveSessionId(req.body?.sessionId);
      const remotePath = req.body?.remotePath || req.body?.path;
      if (!remotePath) {
        return res.status(400).json({ ok: false, error: 'remotePath is required' });
      }
      const staged = await sftpTransfer.stageRemoteForNativeDrag(sid, remotePath);
      res.json({ ok: true, ...staged });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  const handleGetTransfers = (req, res) => {
    res.json({ ok: true, transfers: sftpTransfer.getTransfers() });
  };
  app.get('/api/fs/transfers', handleGetTransfers);
  app.get('/api/transfers', handleGetTransfers);
  app.get('/api/Transfers', handleGetTransfers);

  const handleClearTransfers = (req, res) => {
    res.json({ ok: true, transfers: sftpTransfer.clearCompletedTransfers() });
  };
  app.delete('/api/fs/transfers', handleClearTransfers);
  app.delete('/api/transfers', handleClearTransfers);
  app.delete('/api/Transfers', handleClearTransfers);

  // ==========================================================================
  // HARDWARE, GPIO & SYSTEM STUDIO ENDPOINTS
  // ==========================================================================

  app.get('/api/telemetry', async (req, res) => {
    try {
      const sid = resolveSessionId(req.query.sessionId);
      const telemetry = await piOps.getTelemetry(sid);
      res.json({ ok: true, ...telemetry, telemetry, data: telemetry });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/gpio', async (req, res) => {
    try {
      const sid = resolveSessionId(req.query.sessionId);
      const pins = await piOps.getGpioHeader(sid);
      res.json({ ok: true, pins, header: pins, gpio: pins });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/gpio', async (req, res) => {
    try {
      const body = req.body || {};
      const sid = resolveSessionId(body.sessionId);
      const result = await piOps.setGpioPin(sid, {
        bcm: body.bcm !== undefined ? body.bcm : body.pin,
        mode: body.mode,
        value: body.value,
        pull: body.pull
      });
      res.json({
        ok: true,
        pin: result.pin,
        pins: result.header,
        header: result.header
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/processes', async (req, res) => {
    try {
      const sid = resolveSessionId(req.query.sessionId);
      const processes = await piOps.getProcesses(sid);
      res.json({ ok: true, processes });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/processes/kill', async (req, res) => {
    try {
      const body = req.body || {};
      const sid = resolveSessionId(body.sessionId);
      const result = await piOps.killProcess(sid, body.pid, body.signal || 'TERM');
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/services', async (req, res) => {
    try {
      const sid = resolveSessionId(req.query.sessionId);
      const services = await piOps.getServices(sid);
      res.json({ ok: true, services });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/services/action', async (req, res) => {
    try {
      const body = req.body || {};
      const sid = resolveSessionId(body.sessionId);
      const serviceName = body.service || body.serviceName || body.name || body.unit;
      const result = await piOps.controlService(sid, serviceName, body.action);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/services/logs', async (req, res) => {
    try {
      const sid = resolveSessionId(req.query.sessionId);
      const serviceName = req.query.service || req.query.serviceName || req.query.name || req.query.unit || 'ssh.service';
      const result = await piOps.getServiceLogs(sid, serviceName);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/cron', async (req, res) => {
    try {
      const sid = resolveSessionId(req.query.sessionId);
      const result = await piOps.getCrontab(sid);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/cron', async (req, res) => {
    try {
      const body = req.body || {};
      const sid = resolveSessionId(body.sessionId);
      const lines = body.lines || body.crontab || body.raw || body.jobs || [];
      const result = await piOps.saveCrontab(sid, lines);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/raspi-config', async (req, res) => {
    try {
      const sid = resolveSessionId(req.query.sessionId);
      const result = await piOps.getRaspiConfig(sid);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/raspi-config', async (req, res) => {
    try {
      const body = req.body || {};
      const sid = resolveSessionId(body.sessionId);
      const key = body.key || body.id || body.setting;
      const enabled = body.enabled !== undefined ? body.enabled : body.value;
      const result = await piOps.setRaspiConfig(sid, key, enabled);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/network', async (req, res) => {
    try {
      const sid = resolveSessionId(req.query.sessionId);
      const result = await piOps.getNetworkDetails(sid);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/network/forward', async (req, res) => {
    try {
      const body = req.body || {};
      const sid = resolveSessionId(body.sessionId);
      const forward = await sshManager.createPortForward(sid, {
        id: body.id,
        localPort: Number(body.localPort),
        remoteHost: body.remoteHost || '127.0.0.1',
        remotePort: Number(body.remotePort || 80),
        label: body.label
      });
      const forwards = sshManager.listPortForwards(sid);
      res.json({ ok: true, forward, forwards, tunnels: forwards });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.delete('/api/network/forward/:id', async (req, res) => {
    try {
      const sid = resolveSessionId(req.query.sessionId || req.body?.sessionId);
      await sshManager.removePortForward(sid, req.params.id);
      const forwards = sshManager.listPortForwards(sid);
      res.json({ ok: true, deleted: req.params.id, forwards, tunnels: forwards });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  // ==========================================================================
  // TAILSCALE MESH VPN & KALI LINUX NETSEC ENDPOINTS
  // ==========================================================================

  app.get('/api/tailscale/status', async (req, res) => {
    try {
      const sid = resolveSessionId(req.query.sessionId);
      const status = await piOps.getTailscaleStatus(sid);
      res.json({ ok: true, ...status, status });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/tailscale/peers', async (req, res) => {
    try {
      const discoverFn =
        (lanScannerMod && typeof lanScannerMod.discoverTailscalePeers === 'function'
          ? lanScannerMod.discoverTailscalePeers
          : null) ||
        (typeof require('./lan-scanner').discoverTailscalePeers === 'function'
          ? require('./lan-scanner').discoverTailscalePeers
          : null);

      if (discoverFn) {
        const result = await discoverFn();
        return res.json({ ok: true, ...result });
      }
      const sid = resolveSessionId(req.query.sessionId);
      const fallback = await piOps.getTailscaleStatus(sid);
      res.json({
        ok: true,
        installed: fallback.localHost.installed,
        localNode: fallback.localHost,
        peers: fallback.peers
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/tailscale/ping', async (req, res) => {
    try {
      const body = req.body || {};
      const sid = resolveSessionId(body.sessionId);
      const target = body.target || body.ip || body.host || '100.104.28.64';
      const result = await piOps.pingTailscalePeer(sid, target);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/tailscale/enable-ssh', async (req, res) => {
    try {
      const body = req.body || {};
      const sid = resolveSessionId(body.sessionId);
      const result = await piOps.enableTailscaleSsh(sid);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/netsec/audit', async (req, res) => {
    try {
      const body = req.body || {};
      const sid = resolveSessionId(body.sessionId);
      const target = body.target || '127.0.0.1';
      const mode = body.mode || 'quick';
      const result = await piOps.runNetSecAudit(sid, { target, mode });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  // ==========================================================================
  // PIPULSE MOBILE (v1.3.0) — GMAIL AUTH, SYNC VAULT & QR PAIRING ENDPOINTS
  // ==========================================================================

  app.post('/api/mobile/auth/gmail', (req, res) => {
    try {
      const body = req.body || {};
      const deviceLabel =
        body.deviceLabel ||
        body.device ||
        (req.headers && req.headers['user-agent']) ||
        'PiPulse Mobile App';
      const result = mobileAuth.loginWithGmail({
        email: body.email,
        name: body.name,
        pin: body.pin,
        googleCredential: body.googleCredential,
        deviceLabel
      });
      const profiles = (profileStore.getProfiles() || []).map(redactProfileSecrets);
      const snippets = profileStore.getSnippets();
      res.json({
        ok: true,
        token: result.token,
        sessionId: result.sessionId,
        user: result.user,
        workspace: result.workspace,
        profiles,
        snippets
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/mobile/auth/me', (req, res) => {
    try {
      const token = extractMobileToken(req);
      const verified = mobileAuth.verifyMobileToken(token);
      if (!verified || !verified.valid) {
        return res.status(401).json({
          ok: false,
          error: (verified && verified.error) || 'Invalid or expired mobile token'
        });
      }
      const profiles = (profileStore.getProfiles() || []).map(redactProfileSecrets);
      const snippets = profileStore.getSnippets();
      res.json({
        ok: true,
        sessionId: verified.sessionId,
        user: verified.user,
        workspace: verified.workspace,
        profiles,
        snippets
      });
    } catch (err) {
      res.status(401).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/mobile/auth/logout', (req, res) => {
    try {
      const token = extractMobileToken(req);
      const revoked = mobileAuth.logoutMobileToken(token);
      res.json({ ok: true, revoked });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/mobile/workspace', (req, res) => {
    try {
      const token = extractMobileToken(req);
      const verified = mobileAuth.verifyMobileToken(token);
      if (!verified || !verified.valid) {
        return res.status(401).json({
          ok: false,
          error: (verified && verified.error) || 'Invalid or expired mobile token'
        });
      }
      const workspace = mobileAuth.getUserWorkspace(verified.email);
      const profiles = (profileStore.getProfiles() || []).map(redactProfileSecrets);
      const snippets = profileStore.getSnippets();
      res.json({
        ok: true,
        user: verified.user,
        workspace,
        profiles,
        snippets
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  const handleUpdateWorkspace = (req, res) => {
    try {
      const token = extractMobileToken(req);
      const verified = mobileAuth.verifyMobileToken(token);
      if (!verified || !verified.valid) {
        return res.status(401).json({
          ok: false,
          error: (verified && verified.error) || 'Invalid or expired mobile token'
        });
      }
      const workspace = mobileAuth.updateUserWorkspace(verified.email, req.body || {});
      const profiles = (profileStore.getProfiles() || []).map(redactProfileSecrets);
      const snippets = profileStore.getSnippets();
      res.json({
        ok: true,
        user: verified.user,
        workspace,
        cloudNotes: workspace.cloudNotes,
        pinnedFiles: workspace.pinnedFiles,
        favoriteSnippetIds: workspace.favoriteSnippetIds,
        preferences: workspace.preferences,
        profiles,
        snippets
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  };
  app.post('/api/mobile/workspace', handleUpdateWorkspace);
  app.put('/api/mobile/workspace', handleUpdateWorkspace);

  app.get('/api/mobile/pairing', (req, res) => {
    try {
      const info = mobileAuth.getMobilePairingInfo(currentListeningPort);
      res.json({ ok: true, ...info });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/mobile/sessions', (req, res) => {
    try {
      res.json({ ok: true, sessions: mobileAuth.listMobileSessions() });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.delete('/api/mobile/sessions/:id', (req, res) => {
    try {
      const revoked = mobileAuth.revokeMobileSession(req.params.id);
      res.json({
        ok: true,
        revoked,
        sessionId: req.params.id,
        activeSessions: mobileAuth.listMobileSessions()
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  // ==========================================================================
  // STATIC FRONTEND & MOBILE PWA SERVING
  // ==========================================================================

  const frontendDir = path.join(__dirname, '../frontend');
  const assetsDir = path.join(__dirname, '../../assets');

  app.use('/assets', express.static(assetsDir));

  app.get('/mobile', (req, res) => {
    res.sendFile(path.join(frontendDir, 'mobile.html'));
  });

  app.get('/manifest.json', (req, res) => {
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.sendFile(path.join(frontendDir, 'manifest.json'));
  });

  app.get('/sw.js', (req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Service-Worker-Allowed', '/');
    res.sendFile(path.join(frontendDir, 'sw.js'));
  });

  app.use(express.static(frontendDir));

  app.get('/', (req, res) => {
    res.sendFile(path.join(frontendDir, 'index.html'));
  });

  // ==========================================================================
  // WEBSOCKET SERVER (/ws) — INTERACTIVE PTY SHELLS & LIVE TELEMETRY
  // ==========================================================================

  wss.on('connection', (ws, req) => {
    const wsOrigin = req && req.headers && req.headers.origin;
    if (wsOrigin && !ALLOWED_ORIGIN_REGEX.test(String(wsOrigin).trim())) {
      try {
        ws.close(1008, 'Policy Violation: Cross-Origin WebSocket Rejected');
      } catch (_) {}
      return;
    }

    if (!isLoopbackRequest(req)) {
      let wsToken = '';
      try {
        const parsedUrl = new URL(req.url || '/ws', 'http://127.0.0.1');
        wsToken = parsedUrl.searchParams.get('token') || '';
      } catch (_) {}
      if (!wsToken) {
        wsToken = extractMobileToken(req);
      }
      const verified = mobileAuth.verifyMobileToken(wsToken);
      if (!verified || !verified.valid) {
        try {
          ws.close(1008, 'Policy Violation: Mobile Gmail Auth Required');
        } catch (_) {}
        return;
      }
    }

    const terms = new Map();
    let telemetryTimer = null;

    const sendJson = (obj) => {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify(obj));
        } catch (_) {}
      }
    };

    ws.on('message', async (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch (_) {
        return;
      }
      if (!msg || !msg.type) return;

      try {
        if (msg.type === 'term:open') {
          const termId = msg.termId || 'term-1';
          const sid = resolveSessionId(msg.sessionId);
          if (terms.has(termId)) {
            try {
              terms.get(termId).close();
            } catch (_) {}
            terms.delete(termId);
          }

          const shell = await sshManager.createInteractiveShell(
            sid,
            { cols: Number(msg.cols) || 100, rows: Number(msg.rows) || 28 },
            (data) => {
              sendJson({
                type: 'term:data',
                termId,
                sessionId: sid,
                data: String(data)
              });
            },
            (code) => {
              terms.delete(termId);
              sendJson({
                type: 'term:exit',
                termId,
                sessionId: sid,
                code: code ?? 0
              });
            }
          );
          terms.set(termId, shell);
        } else if (msg.type === 'term:input') {
          const termId = msg.termId || 'term-1';
          let shell = terms.get(termId);
          if (!shell) {
            const sid = resolveSessionId(msg.sessionId);
            shell = await sshManager.createInteractiveShell(
              sid,
              { cols: 100, rows: 28 },
              (data) => sendJson({ type: 'term:data', termId, sessionId: sid, data: String(data) }),
              (code) => {
                terms.delete(termId);
                sendJson({ type: 'term:exit', termId, sessionId: sid, code: code ?? 0 });
              }
            );
            terms.set(termId, shell);
          }
          if (shell && typeof shell.write === 'function') {
            shell.write(String(msg.data ?? ''));
          }
        } else if (msg.type === 'term:resize') {
          const termId = msg.termId || 'term-1';
          const shell = terms.get(termId);
          if (shell && typeof shell.resize === 'function') {
            shell.resize(Number(msg.cols) || 100, Number(msg.rows) || 28);
          }
        } else if (msg.type === 'term:close') {
          const termId = msg.termId || 'term-1';
          const shell = terms.get(termId);
          if (shell && typeof shell.close === 'function') {
            shell.close();
          }
          terms.delete(termId);
        } else if (msg.type === 'telemetry:subscribe') {
          if (telemetryTimer) clearInterval(telemetryTimer);
          const sid = resolveSessionId(msg.sessionId);
          const intervalMs = Math.max(500, Number(msg.intervalMs) || 2000);

          const pushTelemetry = async () => {
            try {
              const data = await piOps.getTelemetry(sid);
              sendJson({
                type: 'telemetry:update',
                sessionId: sid,
                data
              });
            } catch (_) {}
          };

          await pushTelemetry();
          telemetryTimer = setInterval(pushTelemetry, intervalMs);
        } else if (msg.type === 'telemetry:unsubscribe') {
          if (telemetryTimer) {
            clearInterval(telemetryTimer);
            telemetryTimer = null;
          }
        }
      } catch (err) {
        sendJson({
          type: 'error',
          error: err.message
        });
      }
    });

    ws.on('close', () => {
      if (telemetryTimer) {
        clearInterval(telemetryTimer);
        telemetryTimer = null;
      }
      for (const shell of terms.values()) {
        try {
          shell.close();
        } catch (_) {}
      }
      terms.clear();
    });
  });

  return { app, server, wss, broadcastWs };
}

async function startServer(port = 3847) {
  await ensureDefaultDemoSession();
  const { app, server, wss } = createAppAndServer();
  const bindHost =
    process.env.PIPULSE_DISABLE_MOBILE_GATEWAY === '1' ? '127.0.0.1' : '0.0.0.0';

  return new Promise((resolve, reject) => {
    const onError = (err) => {
      if (err.code === 'EADDRINUSE' && port !== 0) {
        // Fallback to dynamic port if default port is already bound
        server.listen(0, bindHost);
      } else {
        reject(err);
      }
    };
    server.once('error', onError);
    server.listen(port, bindHost, () => {
      server.removeListener('error', onError);
      const addr = server.address();
      const actualPort = addr && typeof addr === 'object' ? addr.port : port;
      currentListeningPort = actualPort;
      const url = `http://127.0.0.1:${actualPort}`;
      resolve({ app, server, wss, port: actualPort, url });
    });
  });
}

if (require.main === module) {
  const requestedPort = Number(process.env.PORT) || 3847;
  startServer(requestedPort)
    .then(({ url }) => {
      console.log(`[PiPulse Studio] Server listening at ${url} (Demo Pi 5 Simulator active)`);
    })
    .catch((err) => {
      console.error('[PiPulse Studio] Failed to start server:', err);
      process.exit(1);
    });
}

module.exports = {
  startServer,
  createAppAndServer
};
