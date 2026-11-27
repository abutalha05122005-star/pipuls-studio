const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const sshManagerMod = require('./ssh-manager');
const sshManager = sshManagerMod.sshManager || sshManagerMod;

// In-memory transfer queue (keeps up to 250 recent transfers)
const transferQueue = [];
let globalProgressListener = null;

function setTransferProgressListener(fn) {
  globalProgressListener = typeof fn === 'function' ? fn : null;
}

function emitProgress(record, onProgress) {
  if (typeof onProgress === 'function') {
    try {
      onProgress({ ...record });
    } catch (_) {}
  }
  if (globalProgressListener) {
    try {
      globalProgressListener({ ...record });
    } catch (_) {}
  }
}

function createTransferRecord({ direction, name, sourcePath, targetPath, totalBytes = 0 }) {
  const record = {
    id: `tr_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    direction,
    name,
    sourcePath,
    targetPath,
    status: 'transferring',
    bytesTransferred: 0,
    totalBytes,
    speedBps: 0,
    startedAt: Date.now(),
    completedAt: null,
    error: null
  };
  transferQueue.unshift(record);
  if (transferQueue.length > 250) {
    transferQueue.length = 250;
  }
  return record;
}

function getTransfers() {
  return transferQueue.map((item) => ({ ...item }));
}

function clearCompletedTransfers() {
  for (let i = transferQueue.length - 1; i >= 0; i--) {
    if (transferQueue[i].status === 'completed' || transferQueue[i].status === 'error') {
      transferQueue.splice(i, 1);
    }
  }
  return getTransfers();
}

// ============================================================================
// 0. SECURITY PATH SANITIZATION & TRAVERSAL GUARDS
// ============================================================================

function sanitizeRelativePath(relPath) {
  const raw = String(relPath ?? '');
  if (raw.includes('\0')) {
    throw new Error('Security Error: Null byte in path is not allowed');
  }
  const stripped = raw.replace(/^[\/\\]+/, '');
  const segments = stripped.split(/[\/\\]+/);
  for (const seg of segments) {
    if (seg === '..') {
      throw new Error('Security Error: Path traversal (..) is not allowed');
    }
  }
  const clean = segments.filter((seg) => seg && seg !== '.').join('/');
  return clean || 'uploaded_file';
}

function assertSafeLocalPath(p) {
  if (p === undefined || p === null || (typeof p !== 'string' && typeof p !== 'number')) {
    throw new Error('Security Error: Valid local path is required');
  }
  const str = String(p).trim();
  if (!str) {
    throw new Error('Security Error: Valid local path is required');
  }
  if (str.includes('\0')) {
    throw new Error('Security Error: Null byte in local path is not allowed');
  }
  return path.resolve(str);
}

// ============================================================================
// 1. LOCAL WINDOWS FILESYSTEM OPERATIONS
// ============================================================================

async function getLocalDrivesAndShortcuts() {
  const letters = 'CDEFGHIJKLMNOPQRSTUVWXYZAB'.split('');
  const driveChecks = await Promise.all(
    letters.map(async (letter) => {
      const drivePath = `${letter}:\\`;
      try {
        await fs.promises.access(drivePath, fs.constants.F_OK);
        return drivePath;
      } catch (_) {
        return null;
      }
    })
  );

  const drives = driveChecks.filter(Boolean);
  if (drives.length === 0) {
    drives.push('C:\\');
  }
  drives.sort();

  const home = os.homedir();
  const resolvePreferredFolder = (folderName) => {
    const direct = path.join(home, folderName);
    if (fs.existsSync(direct)) return direct;
    const oneDrive = path.join(home, 'OneDrive', folderName);
    if (fs.existsSync(oneDrive)) return oneDrive;
    return direct;
  };

  const shortcuts = [
    { name: 'Home', path: home },
    { name: 'Desktop', path: resolvePreferredFolder('Desktop') },
    { name: 'Downloads', path: resolvePreferredFolder('Downloads') },
    { name: 'Documents', path: resolvePreferredFolder('Documents') },
    { name: 'Workspace', path: process.cwd() }
  ];

  return { drives, shortcuts };
}

async function listLocalDir(dirPath) {
  if (dirPath !== undefined && dirPath !== null && String(dirPath).includes('\0')) {
    throw new Error('Security Error: Null byte in local path is not allowed');
  }
  const target = dirPath && String(dirPath).trim() ? String(dirPath).trim() : os.homedir();
  const resolvedPath = assertSafeLocalPath(target);
  const parsed = path.parse(resolvedPath);
  const parentPath = resolvedPath === parsed.root ? null : path.dirname(resolvedPath);

  let entries = [];
  try {
    entries = await fs.promises.readdir(resolvedPath, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'EPERM' || err.code === 'EACCES') {
      return { path: resolvedPath, parentPath, items: [], warning: `Access denied: ${resolvedPath}` };
    }
    throw err;
  }

  const items = [];
  for (const entry of entries) {
    const fullPath = path.join(resolvedPath, entry.name);
    try {
      const stat = await fs.promises.stat(fullPath);
      const isDirectory = stat.isDirectory();
      items.push({
        name: entry.name,
        path: fullPath,
        isDirectory,
        size: isDirectory ? 0 : Number(stat.size || 0),
        modifiedMs: Number(stat.mtimeMs || Date.now()),
        permissions: 'rwx'
      });
    } catch (err) {
      // Gracefully skip locked/unreadable Windows system entries (pagefile.sys, hiberfil.sys, EPERM, EACCES, EBUSY, ENOENT)
      if (
        err.code === 'EPERM' ||
        err.code === 'EACCES' ||
        err.code === 'EBUSY' ||
        err.code === 'ENOENT' ||
        err.code === 'EINVAL'
      ) {
        continue;
      }
    }
  }

  items.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) {
      return a.isDirectory ? -1 : 1;
    }
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  return {
    path: resolvedPath,
    parentPath,
    items
  };
}

async function localMkdir(targetPath) {
  const resolved = assertSafeLocalPath(targetPath);
  await fs.promises.mkdir(resolved, { recursive: true });
  return { path: resolved };
}

async function localRename(oldPath, newPath) {
  if (!oldPath || !newPath) throw new Error('Both oldPath and newPath are required');
  const resolvedOld = assertSafeLocalPath(oldPath);
  const resolvedNew = assertSafeLocalPath(newPath);
  await fs.promises.rename(resolvedOld, resolvedNew);
  return { oldPath: resolvedOld, newPath: resolvedNew };
}

async function localDelete(targetPath) {
  const resolved = assertSafeLocalPath(targetPath);
  await fs.promises.rm(resolved, { recursive: true, force: true });
  return { path: resolved, deleted: true };
}

async function readLocalFile(targetPath) {
  const resolved = assertSafeLocalPath(targetPath);
  const [content, stat] = await Promise.all([
    fs.promises.readFile(resolved, 'utf8'),
    fs.promises.stat(resolved)
  ]);
  return {
    path: resolved,
    content,
    size: stat.size,
    modifiedMs: stat.mtimeMs
  };
}

async function writeLocalFile(targetPath, content) {
  const resolved = assertSafeLocalPath(targetPath);
  await fs.promises.mkdir(path.dirname(resolved), { recursive: true });
  const data = typeof content === 'string' || Buffer.isBuffer(content) ? content : String(content ?? '');
  await fs.promises.writeFile(resolved, data, typeof data === 'string' ? 'utf8' : undefined);
  const stat = await fs.promises.stat(resolved);
  return {
    path: resolved,
    size: stat.size,
    modifiedMs: stat.mtimeMs
  };
}

// ============================================================================
// 2. REMOTE RASPBERRY PI SFTP + BIDIRECTIONAL TRANSFER ENGINE
// ============================================================================

function normalizeRemotePath(p) {
  if (p !== undefined && p !== null && String(p).includes('\0')) {
    throw new Error('Security Error: Null byte in path is not allowed');
  }
  if (!p || !String(p).trim()) return '/home/pi';
  let clean = String(p).trim().replace(/\\/g, '/');
  if (!clean.startsWith('/')) clean = '/' + clean;
  clean = path.posix.normalize(clean);
  if (clean.length > 1 && clean.endsWith('/')) {
    clean = clean.slice(0, -1);
  }
  return clean;
}

function octalToSymbolic(octalStr, isDirectory) {
  const clean = String(octalStr || (isDirectory ? '0755' : '0644')).replace(/^0+/, '').padStart(3, '0').slice(-3);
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

function symbolicToOctal(permStr, isDirectory) {
  if (!permStr || typeof permStr !== 'string' || permStr.length < 9) {
    return isDirectory ? '0755' : '0644';
  }
  const s = permStr.length >= 10 ? permStr.slice(1, 10) : permStr.slice(0, 9);
  const tripletVal = (t) => {
    let v = 0;
    if (t[0] === 'r') v += 4;
    if (t[1] === 'w') v += 2;
    if (t[2] === 'x' || t[2] === 's' || t[2] === 't') v += 1;
    return v;
  };
  return `0${tripletVal(s.slice(0, 3))}${tripletVal(s.slice(3, 6))}${tripletVal(s.slice(6, 9))}`;
}

async function getAdapter(sessionId) {
  const resolvedId = sessionId || (sshManager.getSession && sshManager.getSession()?.sessionId);
  return await sshManager.getSftpAdapter(resolvedId);
}

async function listRemoteDir(sessionId, remotePath = '/home/pi') {
  const normPath = normalizeRemotePath(remotePath);
  const parentPath = normPath === '/' ? null : path.posix.dirname(normPath);
  const adapter = await getAdapter(sessionId);
  const rawResult = await adapter.listDir(normPath);
  const rawItems = Array.isArray(rawResult)
    ? rawResult
    : rawResult && Array.isArray(rawResult.items)
    ? rawResult.items
    : [];

  const items = rawItems.map((entry) => {
    const name = entry.name || entry.filename || path.posix.basename(entry.path || '');
    const itemPath = entry.path || path.posix.join(normPath, name);
    const isDirectory = Boolean(
      entry.isDirectory ??
        entry.isDir ??
        entry.type === 'd' ??
        (typeof entry.permissions === 'string' && entry.permissions.startsWith('d'))
    );
    let octalMode = entry.octalMode || entry.modeOctal || entry.octal || null;
    if (!octalMode && typeof entry.mode === 'number') {
      octalMode = '0' + (entry.mode & 0o777).toString(8).padStart(3, '0');
    }
    if (!octalMode && typeof entry.permissions === 'string' && entry.permissions.length >= 9) {
      octalMode = symbolicToOctal(entry.permissions, isDirectory);
    }
    if (!octalMode) {
      octalMode = isDirectory ? '0755' : '0644';
    } else if (!String(octalMode).startsWith('0') && String(octalMode).length === 3) {
      octalMode = '0' + octalMode;
    }

    const permissions =
      entry.permissions && entry.permissions.length >= 9
        ? entry.permissions
        : octalToSymbolic(octalMode, isDirectory);

    const modifiedMs = Number(
      entry.modifiedMs ??
        entry.mtimeMs ??
        (entry.mtime ? (entry.mtime > 1e11 ? entry.mtime : entry.mtime * 1000) : Date.now())
    );

    return {
      name,
      path: itemPath,
      isDirectory,
      size: isDirectory ? 0 : Number(entry.size ?? 0),
      modifiedMs,
      permissions,
      octalMode,
      owner: entry.owner || 'pi:pi'
    };
  });

  items.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) {
      return a.isDirectory ? -1 : 1;
    }
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  return {
    path: normPath,
    parentPath,
    items
  };
}

async function remoteMkdir(sessionId, remotePath) {
  const normPath = normalizeRemotePath(remotePath);
  const adapter = await getAdapter(sessionId);
  await adapter.mkdir(normPath);
  return { path: normPath };
}

async function remoteRename(sessionId, oldPath, newPath) {
  const normOld = normalizeRemotePath(oldPath);
  const normNew = normalizeRemotePath(newPath);
  const adapter = await getAdapter(sessionId);
  await adapter.rename(normOld, normNew);
  return { oldPath: normOld, newPath: normNew };
}

async function remoteDelete(sessionId, remotePath, isDir = false) {
  const normPath = normalizeRemotePath(remotePath);
  const adapter = await getAdapter(sessionId);
  await adapter.deletePath(normPath, Boolean(isDir));
  return { path: normPath, deleted: true };
}

async function remoteChmod(sessionId, remotePath, modeOctalString) {
  const normPath = normalizeRemotePath(remotePath);
  const cleanMode = String(modeOctalString || '0644').trim();
  const adapter = await getAdapter(sessionId);
  await adapter.chmod(normPath, cleanMode);
  return { path: normPath, octalMode: cleanMode.length === 3 ? '0' + cleanMode : cleanMode };
}

async function readRemoteFileBuffer(sessionId, remotePath) {
  const normPath = normalizeRemotePath(remotePath);
  const adapter = await getAdapter(sessionId);
  const raw = await adapter.readFile(normPath);
  if (Buffer.isBuffer(raw)) return raw;
  if (typeof raw === 'string') return Buffer.from(raw, 'utf8');
  if (raw && Buffer.isBuffer(raw.content)) return raw.content;
  if (raw && typeof raw.content === 'string') return Buffer.from(raw.content, 'utf8');
  return Buffer.from(String(raw ?? ''), 'utf8');
}

async function readRemoteFile(sessionId, remotePath) {
  const normPath = normalizeRemotePath(remotePath);
  const buf = await readRemoteFileBuffer(sessionId, normPath);
  return {
    path: normPath,
    content: buf.toString('utf8'),
    size: buf.length
  };
}

async function writeRemoteFile(sessionId, remotePath, content, options = {}) {
  const normPath = normalizeRemotePath(remotePath);
  const adapter = await getAdapter(sessionId);
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content ?? ''), 'utf8');
  await adapter.writeFile(normPath, buf, options);
  return {
    path: normPath,
    size: buf.length
  };
}

// Helper: Collect all local files recursively for accurate progress reporting
async function collectLocalFilesRecursive(srcPath, baseRemoteDest) {
  const stat = await fs.promises.stat(srcPath);
  if (!stat.isDirectory()) {
    return {
      isDir: false,
      totalBytes: stat.size,
      dirsToCreate: [],
      files: [
        {
          localPath: srcPath,
          remotePath: path.posix.join(baseRemoteDest, path.basename(srcPath)),
          size: stat.size
        }
      ]
    };
  }

  const rootDirName = path.basename(srcPath);
  const rootRemoteDir = path.posix.join(baseRemoteDest, rootDirName);
  const dirsToCreate = [rootRemoteDir];
  const files = [];
  let totalBytes = 0;

  async function walk(currentLocal, currentRemote) {
    let entries = [];
    try {
      entries = await fs.promises.readdir(currentLocal, { withFileTypes: true });
    } catch (_) {
      return;
    }
    for (const entry of entries) {
      const fullLocal = path.join(currentLocal, entry.name);
      const fullRemote = path.posix.join(currentRemote, entry.name);
      try {
        const s = await fs.promises.stat(fullLocal);
        if (s.isDirectory()) {
          dirsToCreate.push(fullRemote);
          await walk(fullLocal, fullRemote);
        } else {
          files.push({ localPath: fullLocal, remotePath: fullRemote, size: s.size });
          totalBytes += s.size;
        }
      } catch (_) {}
    }
  }

  await walk(srcPath, rootRemoteDir);
  return { isDir: true, rootRemoteDir, totalBytes, dirsToCreate, files };
}

// Helper: Collect all remote files recursively for download
async function collectRemoteFilesRecursive(sessionId, adapter, remoteSrcPath, baseLocalDest) {
  let isDir = false;
  let fileSize = 0;
  try {
    const st = await adapter.stat(remoteSrcPath);
    if (st) {
      isDir = Boolean(
        st.isDirectory ??
          st.isDir ??
          (typeof st.isDirectory === 'function' ? st.isDirectory() : false) ??
          (typeof st.permissions === 'string' && st.permissions.startsWith('d'))
      );
      fileSize = Number(st.size || 0);
    }
  } catch (_) {
    // Fallback: check parent listing
    const parent = path.posix.dirname(remoteSrcPath);
    const list = await listRemoteDir(sessionId, parent);
    const found = list.items.find((i) => i.path === remoteSrcPath || i.name === path.posix.basename(remoteSrcPath));
    if (found) {
      isDir = found.isDirectory;
      fileSize = found.size;
    }
  }

  const baseName = path.posix.basename(remoteSrcPath);
  if (!isDir) {
    return {
      isDir: false,
      totalBytes: fileSize,
      dirsToCreate: [baseLocalDest],
      files: [
        {
          remotePath: remoteSrcPath,
          localPath: path.join(baseLocalDest, baseName),
          size: fileSize
        }
      ]
    };
  }

  const rootLocalDir = path.join(baseLocalDest, baseName);
  const dirsToCreate = [rootLocalDir];
  const files = [];
  let totalBytes = 0;

  async function walkRemote(currRemote, currLocal) {
    const listing = await listRemoteDir(sessionId, currRemote);
    for (const item of listing.items) {
      const nextLocal = path.join(currLocal, item.name);
      if (item.isDirectory) {
        dirsToCreate.push(nextLocal);
        await walkRemote(item.path, nextLocal);
      } else {
        files.push({ remotePath: item.path, localPath: nextLocal, size: item.size || 0 });
        totalBytes += item.size || 0;
      }
    }
  }

  await walkRemote(remoteSrcPath, rootLocalDir);
  return { isDir: true, rootLocalDir, totalBytes, dirsToCreate, files };
}

async function transferItems(sessionId, { direction, items, destinationDir }, onProgress) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('No transfer items specified');
  }
  const cleanDirection = direction === 'download' ? 'download' : 'upload';
  const adapter = await getAdapter(sessionId);
  const completedRecords = [];

  if (cleanDirection === 'upload') {
    const remoteDest = normalizeRemotePath(destinationDir || '/home/pi');
    try {
      await adapter.mkdir(remoteDest);
    } catch (_) {}

    for (const rawItem of items) {
      const srcPath = path.resolve(typeof rawItem === 'string' ? rawItem : rawItem.path);
      const itemName = path.basename(srcPath);
      const targetRemotePath = path.posix.join(remoteDest, itemName);

      const record = createTransferRecord({
        direction: 'upload',
        name: itemName,
        sourcePath: srcPath,
        targetPath: targetRemotePath,
        totalBytes: 0
      });
      emitProgress(record, onProgress);

      try {
        const plan = await collectLocalFilesRecursive(srcPath, remoteDest);
        record.totalBytes = plan.totalBytes;
        emitProgress(record, onProgress);

        for (const dir of plan.dirsToCreate) {
          try {
            await adapter.mkdir(dir);
          } catch (_) {}
        }

        for (const f of plan.files) {
          const buf = await fs.promises.readFile(f.localPath);
          await adapter.writeFile(f.remotePath, buf);
          record.bytesTransferred += buf.length;
          if (record.totalBytes < record.bytesTransferred) {
            record.totalBytes = record.bytesTransferred;
          }
          const elapsedSec = Math.max(0.005, (Date.now() - record.startedAt) / 1000);
          record.speedBps = Math.round(record.bytesTransferred / elapsedSec);
          emitProgress(record, onProgress);
        }

        record.status = 'completed';
        record.completedAt = Date.now();
        const elapsedSec = Math.max(0.005, (record.completedAt - record.startedAt) / 1000);
        record.speedBps = Math.round(record.bytesTransferred / elapsedSec);
        emitProgress(record, onProgress);
        completedRecords.push({ ...record });
      } catch (err) {
        record.status = 'error';
        record.error = err.message;
        record.completedAt = Date.now();
        emitProgress(record, onProgress);
        throw err;
      }
    }
  } else {
    // direction === 'download'
    const localDest = path.resolve(destinationDir || path.join(os.homedir(), 'Downloads'));
    await fs.promises.mkdir(localDest, { recursive: true });

    for (const rawItem of items) {
      const remoteSrcPath = normalizeRemotePath(typeof rawItem === 'string' ? rawItem : rawItem.path);
      const itemName = path.posix.basename(remoteSrcPath);
      const targetLocalPath = path.join(localDest, itemName);

      const record = createTransferRecord({
        direction: 'download',
        name: itemName,
        sourcePath: remoteSrcPath,
        targetPath: targetLocalPath,
        totalBytes: 0
      });
      emitProgress(record, onProgress);

      try {
        const plan = await collectRemoteFilesRecursive(sessionId, adapter, remoteSrcPath, localDest);
        record.totalBytes = plan.totalBytes;
        emitProgress(record, onProgress);

        for (const dir of plan.dirsToCreate) {
          await fs.promises.mkdir(dir, { recursive: true });
        }

        for (const f of plan.files) {
          const buf = await readRemoteFileBuffer(sessionId, f.remotePath);
          await fs.promises.mkdir(path.dirname(f.localPath), { recursive: true });
          await fs.promises.writeFile(f.localPath, buf);
          record.bytesTransferred += buf.length;
          if (record.totalBytes < record.bytesTransferred) {
            record.totalBytes = record.bytesTransferred;
          }
          const elapsedSec = Math.max(0.005, (Date.now() - record.startedAt) / 1000);
          record.speedBps = Math.round(record.bytesTransferred / elapsedSec);
          emitProgress(record, onProgress);
        }

        record.status = 'completed';
        record.completedAt = Date.now();
        const elapsedSec = Math.max(0.005, (record.completedAt - record.startedAt) / 1000);
        record.speedBps = Math.round(record.bytesTransferred / elapsedSec);
        emitProgress(record, onProgress);
        completedRecords.push({ ...record });
      } catch (err) {
        record.status = 'error';
        record.error = err.message;
        record.completedAt = Date.now();
        emitProgress(record, onProgress);
        throw err;
      }
    }
  }

  return {
    direction: cleanDirection,
    transfers: completedRecords
  };
}

async function uploadBuffers(sessionId, remoteDir, filesArray, onProgress) {
  const normRemoteDir = normalizeRemotePath(remoteDir || '/home/pi');
  const adapter = await getAdapter(sessionId);
  try {
    await adapter.mkdir(normRemoteDir);
  } catch (_) {}

  const records = [];
  for (const fileObj of filesArray || []) {
    const rawName = fileObj.relativePath || fileObj.originalname || fileObj.name || 'uploaded_file';
    const cleanRel = sanitizeRelativePath(rawName);

    const targetRemotePath = path.posix.join(normRemoteDir, cleanRel || 'uploaded_file');
    const parentDir = path.posix.dirname(targetRemotePath);

    const buf = Buffer.isBuffer(fileObj.buffer)
      ? fileObj.buffer
      : Buffer.from(String(fileObj.content ?? fileObj.data ?? ''), 'utf8');

    const record = createTransferRecord({
      direction: 'upload',
      name: path.posix.basename(targetRemotePath),
      sourcePath: `drop://${cleanRel}`,
      targetPath: targetRemotePath,
      totalBytes: buf.length
    });
    emitProgress(record, onProgress);

    try {
      if (parentDir && parentDir !== normRemoteDir) {
        // Ensure nested folders exist
        const relParts = path.posix.relative(normRemoteDir, parentDir).split('/').filter(Boolean);
        let acc = normRemoteDir;
        for (const p of relParts) {
          acc = path.posix.join(acc, p);
          try {
            await adapter.mkdir(acc);
          } catch (_) {}
        }
      }
      await adapter.writeFile(targetRemotePath, buf);
      record.bytesTransferred = buf.length;
      record.status = 'completed';
      record.completedAt = Date.now();
      const elapsedSec = Math.max(0.005, (record.completedAt - record.startedAt) / 1000);
      record.speedBps = Math.round(record.bytesTransferred / elapsedSec);
      emitProgress(record, onProgress);
      records.push({ ...record });
    } catch (err) {
      record.status = 'error';
      record.error = err.message;
      record.completedAt = Date.now();
      emitProgress(record, onProgress);
      throw err;
    }
  }

  return {
    remoteDir: normRemoteDir,
    transfers: records
  };
}

async function stageRemoteForNativeDrag(sessionId, remotePath) {
  const sanitizedRel = sanitizeRelativePath(remotePath);
  const normRemote = normalizeRemotePath(remotePath);
  const fileName = path.basename(sanitizedRel) || 'pi-file';
  const stageDir = path.resolve(os.tmpdir(), 'pipulse-drag');
  await fs.promises.mkdir(stageDir, { recursive: true });
  const localTempPath = assertSafeLocalPath(path.join(stageDir, fileName));
  if (!localTempPath.startsWith(stageDir + path.sep) && localTempPath !== stageDir) {
    throw new Error('Security Error: Path traversal (..) is not allowed');
  }

  const buf = await readRemoteFileBuffer(sessionId, normRemote);
  await fs.promises.writeFile(localTempPath, buf);

  return {
    localTempPath,
    filename: fileName,
    size: buf.length
  };
}

module.exports = {
  sanitizeRelativePath,
  assertSafeLocalPath,
  // Local Windows FS
  getLocalDrivesAndShortcuts,
  listLocalDir,
  localMkdir,
  localRename,
  localDelete,
  readLocalFile,
  writeLocalFile,
  // Remote SFTP & Transfers
  listRemoteDir,
  remoteMkdir,
  remoteRename,
  remoteDelete,
  remoteChmod,
  readRemoteFile,
  readRemoteFileBuffer,
  writeRemoteFile,
  transferItems,
  uploadBuffers,
  stageRemoteForNativeDrag,
  getTransfers,
  clearCompletedTransfers,
  setTransferProgressListener
};
