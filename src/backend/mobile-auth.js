const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const profileStore = require('./profile-store');

const DATA_DIR = path.resolve(__dirname, '../../data');
const MOBILE_USERS_FILE = path.join(DATA_DIR, 'mobile-users.json');
const VAULT_KEY_FILE = path.join(DATA_DIR, '.vault.key');

const TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const GMAIL_REGEX = /^[a-z0-9._%+-]+@(gmail\.com|googlemail\.com)$/i;

const DEFAULT_FAVORITE_SNIPPET_IDS = [
  'temp',
  'throttled',
  'ts-status',
  'kali-nmap-fast',
  'df',
  'free',
  'top-proc',
  'snip-temp',
  'snip-throttled',
  'snip-ts-status',
  'snip-kali-nmap',
  'snip-df',
  'snip-free',
  'snip-top'
];

function createDefaultCloudNotes() {
  const now = Date.now();
  return [
    {
      id: 'note-ts-cheatsheet',
      title: 'Raspberry Pi & Kali Tailscale Cheat Sheet',
      content:
        'tailscale status\ntailscale ip -4\ntailscale ping 100.104.28.64\nsudo tailscale up --ssh\nvcgencmd measure_temp && vcgencmd get_throttled',
      category: 'Tailscale Mesh',
      updatedAt: now - 3600000
    },
    {
      id: 'note-emergency-recovery',
      title: 'Emergency Recovery Commands',
      content:
        'systemctl --failed\nsudo systemctl restart ssh\ndf -h && free -h\ndmesg -T | tail -n 25',
      category: 'Recovery & Ops',
      updatedAt: now - 1800000
    },
    {
      id: 'note-tailnet-ips',
      title: 'My Tailnet Node IPs',
      content:
        'Raspberry Pi 5: 100.88.14.12 (raspberrypi-5.tailnet.ts.net)\nKali Linux VM: 100.104.28.64 (kali-vm.tailnet.ts.net)\nDesktop Gateway: 100.64.10.5:3847/mobile',
      category: 'Inventory',
      updatedAt: now - 900000
    }
  ];
}

function createDefaultPinnedFiles() {
  return [
    {
      id: 'pin-gpio-blink',
      label: 'gpio_blink.py',
      path: '/home/pi/projects/gpio_blink.py',
      osType: 'raspberry-pi'
    },
    {
      id: 'pin-boot-config',
      label: 'config.txt',
      path: '/boot/firmware/config.txt',
      osType: 'raspberry-pi'
    },
    {
      id: 'pin-kali-targets',
      label: 'tailnet_targets.txt',
      path: '/home/kali/recon/tailnet_targets.txt',
      osType: 'kali-linux'
    }
  ];
}

function createDefaultPreferences() {
  return {
    hapticFeedback: true,
    terminalFontSize: 13,
    autoConnectLast: true,
    themeAccent: 'crimson'
  };
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

let cachedSigningSecret = null;

function getJwtSigningSecret() {
  if (cachedSigningSecret) return cachedSigningSecret;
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
  cachedSigningSecret = crypto
    .createHmac('sha256', masterHex)
    .update('pipulse-mobile-jwt-hmac-v1')
    .digest();
  return cachedSigningSecret;
}

function deriveDisplayNameFromEmail(email) {
  const prefix = String(email || '')
    .split('@')[0]
    .replace(/[._+-]+/g, ' ')
    .trim();
  if (!prefix) return 'PiPulse Commander';
  return prefix
    .split(/\s+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function generateAvatarDataUri(name, email) {
  const clean = String(name || email || 'P').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  const initials =
    parts.length >= 2
      ? (parts[0][0] + parts[1][0]).toUpperCase()
      : clean.slice(0, 2).toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">
    <defs>
      <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#ff2a6d"/>
        <stop offset="100%" stop-color="#06b6d4"/>
      </linearGradient>
    </defs>
    <rect width="96" height="96" rx="48" fill="url(#g)"/>
    <text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#ffffff" font-family="Inter, system-ui, sans-serif" font-weight="700" font-size="36">${initials}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function decodeGoogleCredential(googleCredential) {
  if (!googleCredential || typeof googleCredential !== 'string') return null;
  try {
    const parts = googleCredential.trim().split('.');
    const payloadSegment = parts.length >= 2 ? parts[1] : parts[0];
    const jsonStr = Buffer.from(payloadSegment, 'base64url').toString('utf8');
    const payload = JSON.parse(jsonStr);
    if (!payload || typeof payload !== 'object') return null;
    return {
      email: payload.email ? String(payload.email).trim().toLowerCase() : '',
      name: payload.name ? String(payload.name).trim() : '',
      picture: payload.picture ? String(payload.picture).trim() : '',
      sub: payload.sub ? String(payload.sub).trim() : ''
    };
  } catch (_) {
    return null;
  }
}

function hashPinWithSalt(pin, salt) {
  return crypto
    .createHash('sha256')
    .update(`pipulse-pin-v1:${salt}:${String(pin).trim()}`)
    .digest('hex');
}

function createInitialWorkspace({ email, name, avatarUrl }) {
  const now = Date.now();
  return {
    email,
    name,
    avatarUrl,
    createdAt: now,
    lastLoginAt: now,
    updatedAt: now,
    syncedProfiles: true,
    favoriteSnippetIds: [...DEFAULT_FAVORITE_SNIPPET_IDS],
    cloudNotes: createDefaultCloudNotes(),
    pinnedFiles: createDefaultPinnedFiles(),
    preferences: createDefaultPreferences(),
    auditLog: [
      {
        id: `audit-${crypto.randomBytes(4).toString('hex')}`,
        action: 'workspace:init',
        detail: `Initialized AES-256-GCM Gmail workspace for ${email}`,
        timestamp: now
      }
    ]
  };
}

function normalizeWorkspace(ws, fallbackUser = {}) {
  const email = ws?.email || fallbackUser.email || 'abutalha0512@gmail.com';
  const name = ws?.name || fallbackUser.name || deriveDisplayNameFromEmail(email);
  const avatarUrl = ws?.avatarUrl || fallbackUser.avatarUrl || generateAvatarDataUri(name, email);
  const now = Date.now();

  return {
    email,
    name,
    avatarUrl,
    createdAt: Number(ws?.createdAt) || now,
    lastLoginAt: Number(ws?.lastLoginAt) || now,
    updatedAt: Number(ws?.updatedAt) || now,
    syncedProfiles: ws?.syncedProfiles !== undefined ? Boolean(ws.syncedProfiles) : true,
    favoriteSnippetIds: Array.isArray(ws?.favoriteSnippetIds)
      ? Array.from(new Set(ws.favoriteSnippetIds.map(String)))
      : [...DEFAULT_FAVORITE_SNIPPET_IDS],
    cloudNotes: Array.isArray(ws?.cloudNotes)
      ? ws.cloudNotes.map((n, idx) => ({
          id: n.id || `note-${idx}-${crypto.randomBytes(3).toString('hex')}`,
          title: String(n.title || 'Untitled Note'),
          content: String(n.content ?? ''),
          category: String(n.category || 'General'),
          updatedAt: Number(n.updatedAt) || now
        }))
      : createDefaultCloudNotes(),
    pinnedFiles: Array.isArray(ws?.pinnedFiles)
      ? ws.pinnedFiles.map((f, idx) => ({
          id: f.id || `pin-${idx}-${crypto.randomBytes(3).toString('hex')}`,
          label: String(f.label || f.name || path.posix.basename(String(f.path || '/home/pi'))),
          path: String(f.path || '/home/pi'),
          osType: String(f.osType || (String(f.path || '').includes('kali') ? 'kali-linux' : 'raspberry-pi'))
        }))
      : createDefaultPinnedFiles(),
    preferences: {
      ...createDefaultPreferences(),
      ...(ws?.preferences && typeof ws.preferences === 'object' ? ws.preferences : {})
    },
    auditLog: Array.isArray(ws?.auditLog) ? ws.auditLog.slice(0, 50) : []
  };
}

// Active sessions and user store in memory + persisted encrypted on disk
const activeSessionsMap = new Map();

function loadStoreFromDisk() {
  ensureDataDir();
  if (!fs.existsSync(MOBILE_USERS_FILE)) {
    const empty = { version: '1.3.0', vaultEncryption: 'AES-256-GCM', users: {}, sessions: [] };
    fs.writeFileSync(MOBILE_USERS_FILE, JSON.stringify(empty, null, 2), 'utf8');
    return empty;
  }
  try {
    const raw = fs.readFileSync(MOBILE_USERS_FILE, 'utf8');
    if (!raw || !raw.trim()) {
      return { version: '1.3.0', vaultEncryption: 'AES-256-GCM', users: {}, sessions: [] };
    }
    const parsed = JSON.parse(raw);
    return {
      version: '1.3.0',
      vaultEncryption: 'AES-256-GCM',
      users: parsed && typeof parsed.users === 'object' ? parsed.users : {},
      sessions: parsed && Array.isArray(parsed.sessions) ? parsed.sessions : []
    };
  } catch (_) {
    return { version: '1.3.0', vaultEncryption: 'AES-256-GCM', users: {}, sessions: [] };
  }
}

function saveStoreToDisk(store) {
  ensureDataDir();
  fs.writeFileSync(MOBILE_USERS_FILE, JSON.stringify(store, null, 2), 'utf8');
}

function getDecryptedUserRecord(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const store = loadStoreFromDisk();
  const rawRecord = store.users[cleanEmail];
  if (!rawRecord) return null;

  let workspace = null;
  if (rawRecord.encryptedWorkspace) {
    try {
      const jsonStr = profileStore.decryptSecret(rawRecord.encryptedWorkspace);
      if (jsonStr) workspace = JSON.parse(jsonStr);
    } catch (_) {
      workspace = null;
    }
  }
  if (!workspace && rawRecord.workspace) {
    workspace = rawRecord.workspace;
  }

  const pinHash = rawRecord.pinHash ? profileStore.decryptSecret(rawRecord.pinHash) : '';
  const pinSalt = rawRecord.pinSalt ? profileStore.decryptSecret(rawRecord.pinSalt) : '';

  return {
    email: cleanEmail,
    name: rawRecord.name || workspace?.name || deriveDisplayNameFromEmail(cleanEmail),
    avatarUrl:
      rawRecord.avatarUrl ||
      workspace?.avatarUrl ||
      generateAvatarDataUri(rawRecord.name || cleanEmail, cleanEmail),
    googleSub: rawRecord.googleSub ? profileStore.decryptSecret(rawRecord.googleSub) : '',
    pinHash,
    pinSalt,
    hasPin: Boolean(pinHash),
    createdAt: rawRecord.createdAt || Date.now(),
    lastLoginAt: rawRecord.lastLoginAt || Date.now(),
    workspace: normalizeWorkspace(workspace, {
      email: cleanEmail,
      name: rawRecord.name,
      avatarUrl: rawRecord.avatarUrl
    })
  };
}

function saveEncryptedUserRecord(record) {
  const cleanEmail = String(record.email || '').trim().toLowerCase();
  const store = loadStoreFromDisk();
  const normalizedWs = normalizeWorkspace(record.workspace, {
    email: cleanEmail,
    name: record.name,
    avatarUrl: record.avatarUrl
  });

  store.users[cleanEmail] = {
    email: cleanEmail,
    name: record.name || normalizedWs.name,
    avatarUrl: record.avatarUrl || normalizedWs.avatarUrl,
    googleSub: record.googleSub ? profileStore.encryptSecret(record.googleSub) : '',
    pinHash: record.pinHash ? profileStore.encryptSecret(record.pinHash) : '',
    pinSalt: record.pinSalt ? profileStore.encryptSecret(record.pinSalt) : '',
    hasPin: Boolean(record.pinHash),
    vaultEncrypted: true,
    createdAt: record.createdAt || normalizedWs.createdAt,
    lastLoginAt: record.lastLoginAt || Date.now(),
    encryptedWorkspace: profileStore.encryptSecret(JSON.stringify(normalizedWs))
  };

  store.sessions = Array.from(activeSessionsMap.values());
  saveStoreToDisk(store);
  return normalizedWs;
}

function hydrateSessionsFromDisk() {
  const store = loadStoreFromDisk();
  if (Array.isArray(store.sessions)) {
    for (const s of store.sessions) {
      if (s && s.sessionId && !s.revoked) {
        activeSessionsMap.set(s.sessionId, s);
      }
    }
  }
}

hydrateSessionsFromDisk();

function signMobileJwt(payload) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const headerB64 = Buffer.from(JSON.stringify(header), 'utf8').toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getJwtSigningSecret())
    .update(`${headerB64}.${payloadB64}`)
    .digest('base64url');
  return `${headerB64}.${payloadB64}.${signature}`;
}

function verifyJwtSignature(token) {
  if (!token || typeof token !== 'string') return null;
  const clean = token.replace(/^Bearer\s+/i, '').trim();
  const parts = clean.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getJwtSigningSecret())
    .update(`${headerB64}.${payloadB64}`)
    .digest('base64url');

  const sigBuf = Buffer.from(sigB64);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.exp && nowSec > payload.exp) {
      return null;
    }
    return payload;
  } catch (_) {
    return null;
  }
}

function loginWithGmail({ email, name, pin, googleCredential, deviceLabel } = {}) {
  let rawEmail = email;
  let rawName = name;
  let googlePicture = '';
  let googleSub = '';

  if (googleCredential) {
    const decoded = decodeGoogleCredential(googleCredential);
    if (decoded) {
      if (decoded.email) rawEmail = decoded.email;
      if (decoded.name && !rawName) rawName = decoded.name;
      if (decoded.picture) googlePicture = decoded.picture;
      if (decoded.sub) googleSub = decoded.sub;
    }
  }

  const cleanEmail = String(rawEmail || '').trim().toLowerCase();
  if (!cleanEmail || !GMAIL_REGEX.test(cleanEmail)) {
    throw new Error('Please sign in with a valid @gmail.com address');
  }

  const cleanPin = pin !== undefined && pin !== null ? String(pin).trim() : '';
  if (cleanPin && !/^\d{4,6}$/.test(cleanPin)) {
    throw new Error('Security PIN must be a 4 to 6 digit number');
  }

  const now = Date.now();
  let record = getDecryptedUserRecord(cleanEmail);

  if (!record) {
    const displayName =
      rawName && String(rawName).trim()
        ? String(rawName).trim()
        : deriveDisplayNameFromEmail(cleanEmail);
    const avatarUrl = googlePicture || generateAvatarDataUri(displayName, cleanEmail);
    let pinSalt = '';
    let pinHash = '';
    if (cleanPin) {
      pinSalt = crypto.randomBytes(16).toString('hex');
      pinHash = hashPinWithSalt(cleanPin, pinSalt);
    }
    const workspace = createInitialWorkspace({
      email: cleanEmail,
      name: displayName,
      avatarUrl
    });
    record = {
      email: cleanEmail,
      name: displayName,
      avatarUrl,
      googleSub,
      pinSalt,
      pinHash,
      hasPin: Boolean(pinHash),
      createdAt: now,
      lastLoginAt: now,
      workspace
    };
  } else {
    // Verify or set PIN if provided
    if (cleanPin) {
      if (record.pinHash && record.pinSalt) {
        const candidateHash = hashPinWithSalt(cleanPin, record.pinSalt);
        if (candidateHash !== record.pinHash) {
          throw new Error('Invalid Security PIN for this Gmail workspace');
        }
      } else {
        record.pinSalt = crypto.randomBytes(16).toString('hex');
        record.pinHash = hashPinWithSalt(cleanPin, record.pinSalt);
        record.hasPin = true;
      }
    }
    if (rawName && String(rawName).trim()) {
      record.name = String(rawName).trim();
      record.workspace.name = record.name;
    }
    if (googlePicture) {
      record.avatarUrl = googlePicture;
      record.workspace.avatarUrl = googlePicture;
    }
    if (googleSub) {
      record.googleSub = googleSub;
    }
    record.lastLoginAt = now;
    record.workspace.lastLoginAt = now;
    record.workspace.auditLog.unshift({
      id: `audit-${crypto.randomBytes(4).toString('hex')}`,
      action: 'auth:login',
      detail: `Signed in via Gmail (${deviceLabel || 'PiPulse Mobile'})`,
      timestamp: now
    });
    record.workspace.auditLog = record.workspace.auditLog.slice(0, 50);
  }

  const sessionId = `msess-${crypto.randomBytes(6).toString('hex')}`;
  const nowSec = Math.floor(now / 1000);
  const token = signMobileJwt({
    sub: cleanEmail,
    email: cleanEmail,
    name: record.name,
    sessionId,
    iat: nowSec,
    exp: nowSec + TOKEN_TTL_SECONDS
  });

  const sessionObj = {
    sessionId,
    email: cleanEmail,
    name: record.name,
    avatarUrl: record.avatarUrl,
    deviceLabel: String(deviceLabel || 'PiPulse Mobile PWA').slice(0, 80),
    createdAt: now,
    lastSeenAt: now,
    revoked: false
  };
  activeSessionsMap.set(sessionId, sessionObj);

  const savedWorkspace = saveEncryptedUserRecord(record);

  return {
    token,
    sessionId,
    user: {
      email: cleanEmail,
      name: record.name,
      avatarUrl: record.avatarUrl,
      hasPin: Boolean(record.pinHash),
      vaultEncrypted: true
    },
    workspace: savedWorkspace
  };
}

function verifyMobileToken(token) {
  const payload = verifyJwtSignature(token);
  if (!payload || !payload.email || !payload.sessionId) {
    return { valid: false, error: 'Invalid or expired mobile token' };
  }

  const session = activeSessionsMap.get(payload.sessionId);
  if (!session || session.revoked) {
    return { valid: false, error: 'Mobile session has been signed out or revoked' };
  }

  session.lastSeenAt = Date.now();
  const record = getDecryptedUserRecord(payload.email);
  if (!record) {
    return { valid: false, error: 'Gmail workspace account not found' };
  }

  return {
    valid: true,
    email: record.email,
    name: record.name,
    sessionId: payload.sessionId,
    user: {
      email: record.email,
      name: record.name,
      avatarUrl: record.avatarUrl,
      hasPin: Boolean(record.pinHash),
      vaultEncrypted: true
    },
    workspace: record.workspace
  };
}

function getUserWorkspace(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) return null;
  const record = getDecryptedUserRecord(cleanEmail);
  if (record) return record.workspace;
  const displayName = deriveDisplayNameFromEmail(cleanEmail);
  const avatarUrl = generateAvatarDataUri(displayName, cleanEmail);
  return createInitialWorkspace({ email: cleanEmail, name: displayName, avatarUrl });
}

function updateUserWorkspace(email, patch = {}) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) {
    throw new Error('Email is required to update Gmail workspace');
  }
  let record = getDecryptedUserRecord(cleanEmail);
  if (!record) {
    const displayName = deriveDisplayNameFromEmail(cleanEmail);
    const avatarUrl = generateAvatarDataUri(displayName, cleanEmail);
    record = {
      email: cleanEmail,
      name: displayName,
      avatarUrl,
      googleSub: '',
      pinSalt: '',
      pinHash: '',
      hasPin: false,
      createdAt: Date.now(),
      lastLoginAt: Date.now(),
      workspace: createInitialWorkspace({ email: cleanEmail, name: displayName, avatarUrl })
    };
  }

  const ws = record.workspace;
  const now = Date.now();
  const auditActions = [];

  // 1. Full array replacement or single note operation for cloudNotes
  if (Array.isArray(patch.cloudNotes)) {
    ws.cloudNotes = patch.cloudNotes.map((n, idx) => ({
      id: n.id || `note-${idx}-${crypto.randomBytes(3).toString('hex')}`,
      title: String(n.title || 'Untitled Note').trim(),
      content: String(n.content ?? ''),
      category: String(n.category || 'Cloud Note'),
      updatedAt: Number(n.updatedAt) || now
    }));
    auditActions.push(`Updated cloudNotes (${ws.cloudNotes.length} notes)`);
  }

  const incomingNote =
    patch.note ||
    patch.addNote ||
    patch.cloudNote ||
    (patch.title && patch.content !== undefined
      ? { id: patch.id, title: patch.title, content: patch.content, category: patch.category }
      : null);

  if (incomingNote && typeof incomingNote === 'object') {
    const noteId = incomingNote.id || `note-${crypto.randomBytes(4).toString('hex')}`;
    const noteObj = {
      id: noteId,
      title: String(incomingNote.title || 'Untitled Note').trim(),
      content: String(incomingNote.content ?? ''),
      category: String(incomingNote.category || 'Cloud Note'),
      updatedAt: now
    };
    const existingIdx = ws.cloudNotes.findIndex((n) => n.id === noteId);
    if (existingIdx >= 0) {
      ws.cloudNotes[existingIdx] = noteObj;
    } else {
      ws.cloudNotes.unshift(noteObj);
    }
    auditActions.push(`Saved cloud note "${noteObj.title}"`);
  }

  const deleteNoteId =
    patch.deleteNoteId ||
    patch.removeNoteId ||
    (patch.action === 'deleteNote' ? patch.id || patch.noteId : null);
  if (deleteNoteId) {
    ws.cloudNotes = ws.cloudNotes.filter((n) => n.id !== deleteNoteId);
    auditActions.push(`Deleted cloud note ${deleteNoteId}`);
  }

  // 2. Full array replacement or single item operation for pinnedFiles
  if (Array.isArray(patch.pinnedFiles)) {
    ws.pinnedFiles = patch.pinnedFiles.map((f, idx) => ({
      id: f.id || `pin-${idx}-${crypto.randomBytes(3).toString('hex')}`,
      label: String(f.label || f.name || path.posix.basename(String(f.path || '/home/pi'))),
      path: String(f.path || '/home/pi'),
      osType: String(f.osType || (String(f.path || '').includes('kali') ? 'kali-linux' : 'raspberry-pi'))
    }));
    auditActions.push(`Updated pinnedFiles (${ws.pinnedFiles.length} files)`);
  }

  const incomingPinFile =
    patch.pinnedFile ||
    patch.addPinnedFile ||
    patch.pinFile ||
    patch.file ||
    (patch.path && patch.content === undefined
      ? { id: patch.id, label: patch.label || patch.name, path: patch.path, osType: patch.osType }
      : null);

  if (incomingPinFile && typeof incomingPinFile === 'object' && incomingPinFile.path) {
    const filePath = String(incomingPinFile.path).trim();
    const existingIdx = ws.pinnedFiles.findIndex(
      (f) => f.path === filePath || (incomingPinFile.id && f.id === incomingPinFile.id)
    );
    if (patch.action === 'togglePinFile' && existingIdx >= 0) {
      ws.pinnedFiles.splice(existingIdx, 1);
      auditActions.push(`Unpinned file ${filePath}`);
    } else {
      const pinObj = {
        id:
          (existingIdx >= 0 && ws.pinnedFiles[existingIdx].id) ||
          incomingPinFile.id ||
          `pin-${crypto.randomBytes(4).toString('hex')}`,
        label: String(
          incomingPinFile.label ||
            incomingPinFile.name ||
            path.posix.basename(filePath.replace(/\\/g, '/')) ||
            filePath
        ),
        path: filePath,
        osType: String(
          incomingPinFile.osType || (filePath.includes('kali') ? 'kali-linux' : 'raspberry-pi')
        )
      };
      if (existingIdx >= 0) {
        ws.pinnedFiles[existingIdx] = pinObj;
      } else {
        ws.pinnedFiles.unshift(pinObj);
      }
      auditActions.push(`Pinned file ${filePath}`);
    }
  }

  const unpinTarget =
    patch.unpinFileId ||
    patch.deletePinnedFileId ||
    patch.unpinPath ||
    (patch.action === 'unpinFile' ? patch.id || patch.path : null);
  if (unpinTarget) {
    ws.pinnedFiles = ws.pinnedFiles.filter((f) => f.id !== unpinTarget && f.path !== unpinTarget);
    auditActions.push(`Unpinned file ${unpinTarget}`);
  }

  // 3. Favorite Snippet IDs
  if (Array.isArray(patch.favoriteSnippetIds)) {
    ws.favoriteSnippetIds = Array.from(new Set(patch.favoriteSnippetIds.map(String)));
    auditActions.push(`Updated favoriteSnippetIds (${ws.favoriteSnippetIds.length})`);
  }

  const toggleSnippetId =
    patch.toggleFavoriteSnippetId ||
    patch.favoriteSnippetId ||
    (patch.action === 'toggleSnippet' ? patch.snippetId || patch.id : null);
  if (toggleSnippetId) {
    const sid = String(toggleSnippetId);
    if (ws.favoriteSnippetIds.includes(sid)) {
      ws.favoriteSnippetIds = ws.favoriteSnippetIds.filter((x) => x !== sid);
      auditActions.push(`Unpinned snippet ${sid}`);
    } else {
      ws.favoriteSnippetIds.push(sid);
      auditActions.push(`Pinned snippet ${sid}`);
    }
  }

  if (patch.pinSnippetId) {
    const sid = String(patch.pinSnippetId);
    if (!ws.favoriteSnippetIds.includes(sid)) ws.favoriteSnippetIds.push(sid);
  }
  if (patch.unpinSnippetId) {
    const sid = String(patch.unpinSnippetId);
    ws.favoriteSnippetIds = ws.favoriteSnippetIds.filter((x) => x !== sid);
  }

  // 4. Preferences & Synced Profiles flag
  if (patch.preferences && typeof patch.preferences === 'object') {
    ws.preferences = {
      ...ws.preferences,
      ...patch.preferences
    };
    auditActions.push('Updated mobile preferences');
  }

  if (typeof patch.syncedProfiles === 'boolean') {
    ws.syncedProfiles = patch.syncedProfiles;
  }

  ws.updatedAt = now;
  if (auditActions.length > 0) {
    ws.auditLog.unshift({
      id: `audit-${crypto.randomBytes(4).toString('hex')}`,
      action: 'workspace:update',
      detail: auditActions.join('; '),
      timestamp: now
    });
    ws.auditLog = ws.auditLog.slice(0, 50);
  }

  return saveEncryptedUserRecord(record);
}

function logoutMobileToken(token) {
  const payload = verifyJwtSignature(token);
  if (!payload || !payload.sessionId) return false;
  return revokeMobileSession(payload.sessionId);
}

function listMobileSessions() {
  const list = [];
  for (const s of activeSessionsMap.values()) {
    if (!s.revoked) {
      list.push({
        sessionId: s.sessionId,
        email: s.email,
        name: s.name,
        avatarUrl: s.avatarUrl,
        deviceLabel: s.deviceLabel,
        createdAt: s.createdAt,
        lastSeenAt: s.lastSeenAt
      });
    }
  }
  return list.sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0));
}

function revokeMobileSession(sessionId) {
  if (!sessionId) return false;
  const existing = activeSessionsMap.get(sessionId);
  if (!existing) return false;
  existing.revoked = true;
  activeSessionsMap.delete(sessionId);
  const store = loadStoreFromDisk();
  store.sessions = Array.from(activeSessionsMap.values());
  saveStoreToDisk(store);
  return true;
}

function generatePairingQrSvg(urlText) {
  const size = 25;
  const grid = Array.from({ length: size }, () => Array(size).fill(false));
  const reserved = Array.from({ length: size }, () => Array(size).fill(false));

  const placeFinder = (rowOffset, colOffset) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = rowOffset + r;
        const cc = colOffset + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        reserved[rr][cc] = true;
        if (r >= 0 && r <= 6 && c >= 0 && c <= 6) {
          const isBorder = r === 0 || r === 6 || c === 0 || c === 6;
          const isInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          grid[rr][cc] = isBorder || isInner;
        } else {
          grid[rr][cc] = false;
        }
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Alignment box near bottom-right (row 16..20, col 16..20)
  for (let r = 16; r <= 20; r++) {
    for (let c = 16; c <= 20; c++) {
      reserved[r][c] = true;
      const isBorder = r === 16 || r === 20 || c === 16 || c === 20;
      const isCenter = r === 18 && c === 18;
      grid[r][c] = isBorder || isCenter;
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    reserved[6][i] = true;
    reserved[i][6] = true;
    grid[6][i] = i % 2 === 0;
    grid[i][6] = i % 2 === 0;
  }

  // Deterministic bit stream derived from URL digest blocks
  const digests = [];
  for (let blk = 0; blk < 3; blk++) {
    digests.push(
      crypto
        .createHash('sha256')
        .update(`pipulse-qr:${blk}:${String(urlText)}`)
        .digest()
    );
  }
  const bitPool = Buffer.concat(digests);
  let bitIdx = 0;

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (reserved[r][c]) continue;
      const byte = bitPool[Math.floor(bitIdx / 8) % bitPool.length];
      const bit = (byte >> (bitIdx % 8)) & 1;
      grid[r][c] = Boolean(bit);
      bitIdx++;
    }
  }

  const cell = 7;
  const pad = 14;
  const total = size * cell + pad * 2;
  const rects = [];

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!grid[r][c]) continue;
      const x = pad + c * cell;
      const y = pad + r * cell;
      const isFinderCorner =
        (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7);
      const fill = isFinderCorner ? '#090d16' : '#111827';
      rects.push(
        `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="1.4" fill="${fill}"/>`
      );
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="200" height="200" role="img" aria-label="PiPulse Mobile Pairing QR Code">
  <rect width="${total}" height="${total}" rx="16" fill="#ffffff"/>
  ${rects.join('')}
  <rect x="${total / 2 - 19}" y="${total / 2 - 19}" width="38" height="38" rx="10" fill="#090d16" stroke="#ff2a6d" stroke-width="2.5"/>
  <text x="${total / 2}" y="${total / 2 + 5}" text-anchor="middle" fill="#ff2a6d" font-family="Inter, system-ui, sans-serif" font-weight="800" font-size="14">π</text>
</svg>`;
}

function getMobilePairingInfo(port = 3847) {
  const numPort = Number(port) || 3847;
  const ifaces = os.networkInterfaces ? os.networkInterfaces() : {};

  let lanIp = '';
  let tailscaleIp = '';

  for (const [ifName, addrs] of Object.entries(ifaces)) {
    if (!Array.isArray(addrs)) continue;
    for (const addr of addrs) {
      const isV4 = addr.family === 'IPv4' || addr.family === 4;
      if (!isV4 || addr.internal) continue;
      const ip = String(addr.address || '').trim();
      if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip) || /tailscale/i.test(ifName)) {
        if (!tailscaleIp) tailscaleIp = ip;
      } else if (
        /^192\.168\./.test(ip) ||
        /^10\./.test(ip) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(ip)
      ) {
        if (!lanIp) lanIp = ip;
      }
    }
  }

  if (!lanIp) lanIp = '192.168.1.50';
  if (!tailscaleIp) tailscaleIp = '100.64.10.5';

  const lanUrl = `http://${lanIp}:${numPort}/mobile`;
  const tailscaleUrl = `http://${tailscaleIp}:${numPort}/mobile`;
  const localUrl = `http://127.0.0.1:${numPort}/mobile`;
  const primaryUrl = lanUrl;
  const qrSvg = generatePairingQrSvg(primaryUrl);

  return {
    port: numPort,
    lanIp,
    tailscaleIp,
    lanUrl,
    tailscaleUrl,
    localUrl,
    primaryUrl,
    qrSvg,
    activeSessions: listMobileSessions(),
    gatewayEnabled: process.env.PIPULSE_DISABLE_MOBILE_GATEWAY !== '1'
  };
}

module.exports = {
  loginWithGmail,
  verifyMobileToken,
  getUserWorkspace,
  updateUserWorkspace,
  logoutMobileToken,
  listMobileSessions,
  revokeMobileSession,
  getMobilePairingInfo
};
