/**
 * PiPulse Studio v2.0.0 — Full Integration, Security & Deliverable Verification Suite
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const net = require('net');
const { execFileSync } = require('child_process');

const ROOT_DIR = path.resolve(__dirname, '..');

const results = [];
let failures = 0;

function pass(name, detail = '') {
  const msg = detail ? `[PASS] ${name} — ${detail}` : `[PASS] ${name}`;
  console.log(msg);
  results.push({ ok: true, name, detail });
}

function fail(name, err) {
  const detail = err && err.stack ? err.message : String(err);
  const msg = `[FAIL] ${name} — ${detail}`;
  console.error(msg);
  results.push({ ok: false, name, detail });
  failures++;
}

async function step(name, fn) {
  try {
    const detail = await fn();
    pass(name, detail || '');
  } catch (err) {
    fail(name, err);
  }
}

function assert(cond, message) {
  if (!cond) {
    throw new Error(message || 'Assertion failed');
  }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function httpGetText(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    }).on('error', reject);
  });
}

async function apiReq(baseUrl, reqPath, options = {}) {
  const url = `${baseUrl}${reqPath}`;
  const method = options.method || 'GET';
  const headers = Object.assign({}, options.headers || {});
  let body = options.body;
  if (body && typeof body === 'object' && !Buffer.isBuffer(body)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const res = await fetch(url, { method, headers, body });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (_) {
    // non-json response
  }
  return { status: res.status, ok: res.ok, json, text, headers: res.headers };
}

async function main() {
  console.log('==============================================================');
  console.log(' PiPulse Studio v2.0.0 — Full Integration Verification Suite');
  console.log('==============================================================\n');

  // 1. Check required files & syntax check all JS files
  const jsFiles = [
    'main.js',
    'preload.js',
    'src/backend/ssh-manager.js',
    'src/backend/profile-store.js',
    'src/backend/lan-scanner.js',
    'src/backend/sftp-transfer.js',
    'src/backend/pi-ops.js',
    'src/backend/server.js',
    'src/frontend/app.js',
    'src/frontend/terminal-deck.js',
    'src/frontend/file-manager.js',
    'src/frontend/hardware-gpio.js',
    'src/frontend/system-studio.js',
  ];

  const otherFiles = [
    'package.json',
    'Launch-PiPulse.bat',
    'Launch-PiPulse-Silent.vbs',
    'src/frontend/index.html',
    'src/frontend/styles.css',
  ];

  await step('1a. Required project files exist', async () => {
    for (const rel of otherFiles) {
      const full = path.join(ROOT_DIR, rel);
      assert(fs.existsSync(full), `Missing file: ${rel}`);
      const stat = fs.statSync(full);
      assert(stat.size > 0, `Empty file: ${rel}`);
    }
    return `${otherFiles.length} core files verified`;
  });

  for (const rel of jsFiles) {
    await step(`1b. Syntax check (node --check) ${rel}`, async () => {
      const full = path.join(ROOT_DIR, rel);
      assert(fs.existsSync(full), `Missing JS file: ${rel}`);
      execFileSync(process.execPath, ['--check', full], { stdio: 'pipe' });
      return 'Syntax OK';
    });
  }

  // Verify frontend HTML & globals contract (v2.0.0 clean UI IDs)
  await step('1c. Frontend index.html & module global contracts', async () => {
    const html = fs.readFileSync(path.join(ROOT_DIR, 'src/frontend/index.html'), 'utf8');
    const requiredAssets = [
      'styles.css',
      'terminal-deck.js',
      'file-manager.js',
      'hardware-gpio.js',
      'system-studio.js',
      'app.js',
    ];
    let lastIdx = -1;
    for (const asset of requiredAssets) {
      const idx = html.indexOf(asset);
      assert(idx !== -1, `index.html missing reference to ${asset}`);
      if (asset.endsWith('.js')) {
        assert(idx > lastIdx, `index.html script load order violation at ${asset}`);
        lastIdx = idx;
      }
    }
    const requiredIds = [
      'titlebar',
      'session-select',
      'header-telemetry-cluster',
      'header-cpu-pill',
      'header-temp-pill',
      'header-ram-pill',
      'btn-open-profiles',
      'btn-security-shield',
      'btn-cmd-palette',
      'btn-transfers-drawer',
      'win-controls',
      'connect-onboarding-banner',
      'nav-rail',
      'main-viewport',
      'workspace-terminal-mount',
      'workspace-files-mount',
      'terminal-full-mount',
      'files-full-mount',
      'hardware-mount',
      'system-mount',
      'profiles-modal',
      'ssh-keys-picker',
      'security-modal',
      'palette-modal',
      'transfers-drawer',
      'toast-container',
      'vault-secrets-tbody',
      'btn-toggle-session-fp',
      'btn-copy-session-fp',
    ];
    for (const id of requiredIds) {
      assert(html.includes(id), `index.html missing element ID #${id}`);
    }

    const appJs = fs.readFileSync(path.join(ROOT_DIR, 'src/frontend/app.js'), 'utf8');
    assert(appJs.includes('PiApp'), 'app.js must expose window.PiApp');
    const termJs = fs.readFileSync(path.join(ROOT_DIR, 'src/frontend/terminal-deck.js'), 'utf8');
    assert(termJs.includes('PiTerminal'), 'terminal-deck.js must expose window.PiTerminal');
    const filesJs = fs.readFileSync(path.join(ROOT_DIR, 'src/frontend/file-manager.js'), 'utf8');
    assert(filesJs.includes('PiFiles'), 'file-manager.js must expose window.PiFiles');
    const hwJs = fs.readFileSync(path.join(ROOT_DIR, 'src/frontend/hardware-gpio.js'), 'utf8');
    assert(hwJs.includes('PiHardware'), 'hardware-gpio.js must expose window.PiHardware');
    const sysJs = fs.readFileSync(path.join(ROOT_DIR, 'src/frontend/system-studio.js'), 'utf8');
    assert(sysJs.includes('PiSystem'), 'system-studio.js must expose window.PiSystem');

    return 'All v2.0.0 DOM IDs, script order, and global namespaces verified';
  });

  // 2. Start Backend Server on Ephemeral Port (startServer(0))
  delete process.env.PIPULSE_TEST_MODE;
  let serverInfo = null;
  let baseUrl = '';
  await step('2a. Start server via startServer(0)', async () => {
    const serverMod = require(path.join(ROOT_DIR, 'src/backend/server.js'));
    assert(typeof serverMod.startServer === 'function', 'server.js must export startServer()');
    serverInfo = await serverMod.startServer(0);
    assert(serverInfo && serverInfo.server && serverInfo.port > 0, 'startServer(0) did not return valid { server, port }');
    baseUrl = `http://127.0.0.1:${serverInfo.port}`;
    return `Listening on ${baseUrl}`;
  });

  if (!baseUrl) {
    console.error('Cannot proceed with HTTP/WS tests because server failed to start.');
    process.exit(1);
  }

  // Check static file serving
  const staticAssets = [
    '/index.html',
    '/styles.css',
    '/app.js',
    '/terminal-deck.js',
    '/file-manager.js',
    '/hardware-gpio.js',
    '/system-studio.js',
  ];
  await step('2b. Static frontend assets served cleanly', async () => {
    for (const asset of staticAssets) {
      const res = await httpGetText(`${baseUrl}${asset}`);
      assert(res.status === 200, `Expected 200 for ${asset}, got ${res.status}`);
      assert(res.body && res.body.length > 50, `Asset ${asset} response body too short`);
    }
    return `${staticAssets.length} static assets served with HTTP 200`;
  });

  // 2c. Production No-Bloat Guarantee (zero demo profiles, demo connect rejected)
  await step('2c. Clean production mode (zero demo bloatware & demo connect blocked)', async () => {
    const statusRes = await apiReq(baseUrl, '/api/status');
    assert(statusRes.status === 200 && statusRes.json && statusRes.json.ok, 'GET /api/status failed');
    assert(statusRes.json.version === '2.0.0', `Expected version 2.0.0, got ${statusRes.json.version}`);

    const profRes = await apiReq(baseUrl, '/api/profiles');
    assert(profRes.status === 200 && profRes.json && profRes.json.ok, 'GET /api/profiles failed');
    const profiles = profRes.json.profiles || [];
    assert(!profiles.some((p) => String(p.id || '').startsWith('demo-')), 'Demo profile leaked into production /api/profiles');

    const blockedDemo = await apiReq(baseUrl, '/api/connect', {
      method: 'POST',
      body: { profileId: 'demo-pi5', id: 'demo-pi5', authType: 'demo', host: 'raspberrypi.local', username: 'pi' },
    });
    assert(blockedDemo.status >= 400 && blockedDemo.json && blockedDemo.json.ok === false, 'Production mode must reject demo simulator connections');

    // Verify /mobile PWA was cleanly separated from PC backend
    const mobileRes = await httpGetText(`${baseUrl}/mobile`);
    assert(mobileRes.status === 404, `Expected /mobile to be removed (404), got ${mobileRes.status}`);

    return `v${statusRes.json.version}, profiles=${profiles.length} (0 demos), demo connect blocked (HTTP ${blockedDemo.status})`;
  });

  // Enable gated test harness for full end-to-end subsystem tests without hitting user's physical Pi
  process.env.PIPULSE_TEST_MODE = '1';

  // 3. REST API verification
  let sessionId = null;

  await step('3a. GET /api/snippets, /api/scan, /api/fs/local/ssh-keys', async () => {
    const snipRes = await apiReq(baseUrl, '/api/snippets');
    assert(snipRes.status === 200 && snipRes.json && snipRes.json.ok, 'GET /api/snippets failed');
    const snippets = snipRes.json.snippets || [];
    assert(Array.isArray(snippets) && snippets.length >= 16, `Expected >= 16 snippets, got ${snippets.length}`);

    const scanRes = await apiReq(baseUrl, '/api/scan');
    assert(scanRes.status === 200 && scanRes.json && scanRes.json.ok, 'GET /api/scan failed');
    assert(Array.isArray(scanRes.json.devices), 'GET /api/scan did not return devices array');

    const keysRes = await apiReq(baseUrl, '/api/fs/local/ssh-keys');
    assert(keysRes.status === 200 && keysRes.json && keysRes.json.ok, `GET /api/fs/local/ssh-keys failed: ${keysRes.text}`);
    assert(Array.isArray(keysRes.json.keys), 'GET /api/fs/local/ssh-keys missing keys array');

    return `snippets=${snippets.length}, scanDevices=${scanRes.json.devices.length}, sshKeys=${keysRes.json.keys.length}`;
  });

  await step('3b. POST /api/connect (test harness Pi 5 + sshManager contract)', async () => {
    const sshManager = require(path.join(ROOT_DIR, 'src/backend/ssh-manager.js'));
    const mgr = sshManager.sshManager || sshManager;
    for (const fnName of [
      'connect',
      'disconnect',
      'getSession',
      'listSessions',
      'execCommand',
      'execSudoCommand',
      'createInteractiveShell',
      'getSftpAdapter',
      'getDemoState',
      'createPortForward',
      'removePortForward',
      'listPortForwards',
    ]) {
      assert(typeof mgr[fnName] === 'function', `sshManager missing method: ${fnName}`);
    }

    const connRes = await apiReq(baseUrl, '/api/connect', {
      method: 'POST',
      body: { id: 'demo-pi5', authType: 'demo', host: 'raspberrypi.local', username: 'pi' },
    });
    assert(connRes.status === 200 && connRes.json && connRes.json.ok, `POST /api/connect failed: ${connRes.text}`);
    sessionId = connRes.json.sessionId || (connRes.json.session && connRes.json.session.sessionId);
    assert(sessionId, 'POST /api/connect did not return sessionId');
    assert(!connRes.json._sudoPassword && !(connRes.json.session && connRes.json.session._sudoPassword), 'Internal _sudoPassword leaked in connect response');
    return `Connected sessionId=${sessionId}`;
  });

  await step('3c. POST /api/exec (vcgencmd measure_temp & uname -a + history check)', async () => {
    const res1 = await apiReq(baseUrl, '/api/exec', {
      method: 'POST',
      body: { sessionId, command: 'vcgencmd measure_temp' },
    });
    assert(res1.status === 200 && res1.json && res1.json.ok, `exec vcgencmd failed: ${res1.text}`);
    assert(String(res1.json.stdout).includes('temp='), `Unexpected vcgencmd stdout: ${res1.json.stdout}`);

    const res2 = await apiReq(baseUrl, '/api/exec', {
      method: 'POST',
      body: { sessionId, command: 'uname -a' },
    });
    assert(res2.status === 200 && res2.json && res2.json.ok, `exec uname -a failed: ${res2.text}`);
    assert(String(res2.json.stdout).toLowerCase().includes('linux'), `Unexpected uname stdout: ${res2.json.stdout}`);

    const histRes = await apiReq(baseUrl, '/api/history');
    assert(histRes.status === 200 && histRes.json && histRes.json.ok, 'GET /api/history failed');
    const history = histRes.json.history || [];
    assert(Array.isArray(history) && history.length >= 2, 'Commands were not recorded in history');
    return `stdout="${res1.json.stdout.trim()}", historyCount=${history.length}`;
  });

  await step('3d. Local FS endpoints (drives, list, read/write, reveal validation)', async () => {
    const drivesRes = await apiReq(baseUrl, '/api/fs/local/drives');
    assert(drivesRes.status === 200 && drivesRes.json && drivesRes.json.ok, `GET /api/fs/local/drives failed: ${drivesRes.text}`);
    assert(Array.isArray(drivesRes.json.drives) && drivesRes.json.drives.length > 0, 'No drives returned');
    assert(Array.isArray(drivesRes.json.shortcuts) && drivesRes.json.shortcuts.length > 0, 'No shortcuts returned');

    const listRes = await apiReq(baseUrl, `/api/fs/local/list?path=${encodeURIComponent(ROOT_DIR)}`);
    assert(listRes.status === 200 && listRes.json && listRes.json.ok, `GET /api/fs/local/list failed: ${listRes.text}`);
    assert(Array.isArray(listRes.json.items) && listRes.json.items.some((i) => i.name === 'package.json'), 'package.json not found in local workspace listing');

    // Local read/write in temp dir
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pipulse-local-edit-'));
    const tmpFile = path.join(tmpDir, 'note.txt');
    const wRes = await apiReq(baseUrl, '/api/fs/local/write', {
      method: 'POST',
      body: { path: tmpFile, content: 'Local editor check v2.0.0' },
    });
    assert(wRes.status === 200 && wRes.json && wRes.json.ok, `POST /api/fs/local/write failed: ${wRes.text}`);
    const rRes = await apiReq(baseUrl, `/api/fs/local/read?path=${encodeURIComponent(tmpFile)}`);
    assert(rRes.status === 200 && rRes.json && rRes.json.content === 'Local editor check v2.0.0', 'Local read/write mismatch');

    // Reveal validation: missing/nonexistent path returns 404 (without spawning Explorer)
    const revBad = await apiReq(baseUrl, '/api/fs/local/reveal', {
      method: 'POST',
      body: { path: path.join(tmpDir, 'does-not-exist-xyz') },
    });
    assert(revBad.status === 404 && revBad.json && revBad.json.ok === false, `Expected 404 on nonexistent reveal path, got ${revBad.status}`);

    fs.rmSync(tmpDir, { recursive: true, force: true });
    return `drives=${drivesRes.json.drives.join(',')}, local read/write & reveal validation OK`;
  });

  await step('3e. Remote FS endpoints (list, mkdir, write, read, rename, chmod)', async () => {
    const list1 = await apiReq(baseUrl, `/api/fs/remote/list?sessionId=${encodeURIComponent(sessionId)}&path=${encodeURIComponent('/home/pi')}`);
    assert(list1.status === 200 && list1.json && list1.json.ok, `GET /api/fs/remote/list failed: ${list1.text}`);
    assert(Array.isArray(list1.json.items) && list1.json.items.length > 0, 'Remote /home/pi is empty');

    const testDir = '/home/pi/verify_dir';
    const mkdirRes = await apiReq(baseUrl, '/api/fs/remote/mkdir', {
      method: 'POST',
      body: { sessionId, path: testDir },
    });
    assert(mkdirRes.status === 200 && mkdirRes.json && mkdirRes.json.ok, `POST /api/fs/remote/mkdir failed: ${mkdirRes.text}`);

    const origFile = '/home/pi/verify_dir/orig.sh';
    const testFile = '/home/pi/verify_dir/hello.sh';
    const testContent = '#!/bin/bash\necho "Verified on Pi 5"\n';
    const writeRes = await apiReq(baseUrl, '/api/fs/remote/write', {
      method: 'POST',
      body: { sessionId, path: origFile, content: testContent },
    });
    assert(writeRes.status === 200 && writeRes.json && writeRes.json.ok, `POST /api/fs/remote/write failed: ${writeRes.text}`);

    const renRes = await apiReq(baseUrl, '/api/fs/remote/rename', {
      method: 'POST',
      body: { sessionId, oldPath: origFile, newPath: testFile },
    });
    assert(renRes.status === 200 && renRes.json && renRes.json.ok, `POST /api/fs/remote/rename failed: ${renRes.text}`);

    const readRes = await apiReq(
      baseUrl,
      `/api/fs/remote/read?sessionId=${encodeURIComponent(sessionId)}&path=${encodeURIComponent(testFile)}`
    );
    assert(readRes.status === 200 && readRes.json && readRes.json.ok, `GET /api/fs/remote/read failed: ${readRes.text}`);
    assert(readRes.json.content === testContent, `Remote read content mismatch: ${readRes.json.content}`);

    const chmodRes = await apiReq(baseUrl, '/api/fs/remote/chmod', {
      method: 'POST',
      body: { sessionId, path: testFile, mode: '755' },
    });
    assert(chmodRes.status === 200 && chmodRes.json && chmodRes.json.ok, `POST /api/fs/remote/chmod failed: ${chmodRes.text}`);

    const list2 = await apiReq(baseUrl, `/api/fs/remote/list?sessionId=${encodeURIComponent(sessionId)}&path=${encodeURIComponent(testDir)}`);
    assert(list2.status === 200 && list2.json && list2.json.ok, 'GET /api/fs/remote/list on new folder failed');
    const item = list2.json.items.find((i) => i.name === 'hello.sh');
    assert(item, 'hello.sh not found in /home/pi/verify_dir');
    return `Created, renamed to ${testFile}, verified content & chmod (${item.octalMode || item.permissions})`;
  });

  await step('3f. Bidirectional File Transfer (Upload, Download, Upload-Drop, Stage-Drag)', async () => {
    const tmpLocalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pipulse-verify-'));
    const localUploadFile = path.join(tmpLocalDir, 'from_windows.txt');
    const uploadPayload = `Windows -> Raspberry Pi transfer payload @ ${Date.now()}`;
    fs.writeFileSync(localUploadFile, uploadPayload, 'utf8');

    const upRes = await apiReq(baseUrl, '/api/fs/transfer', {
      method: 'POST',
      body: { sessionId, direction: 'upload', items: [localUploadFile], destinationDir: '/home/pi/verify_dir' },
    });
    assert(upRes.status === 200 && upRes.json && upRes.json.ok, `Upload transfer failed: ${upRes.text}`);

    const checkRemote = await apiReq(
      baseUrl,
      `/api/fs/remote/read?sessionId=${encodeURIComponent(sessionId)}&path=${encodeURIComponent('/home/pi/verify_dir/from_windows.txt')}`
    );
    assert(checkRemote.status === 200 && checkRemote.json && checkRemote.json.content === uploadPayload, 'Uploaded content mismatch');

    const downloadDestDir = path.join(tmpLocalDir, 'downloaded');
    fs.mkdirSync(downloadDestDir, { recursive: true });
    const downRes = await apiReq(baseUrl, '/api/fs/transfer', {
      method: 'POST',
      body: { sessionId, direction: 'download', items: ['/home/pi/verify_dir/hello.sh'], destinationDir: downloadDestDir },
    });
    assert(downRes.status === 200 && downRes.json && downRes.json.ok, `Download transfer failed: ${downRes.text}`);
    const downloadedFile = path.join(downloadDestDir, 'hello.sh');
    assert(fs.existsSync(downloadedFile), 'Downloaded file missing on Windows disk');
    assert(fs.readFileSync(downloadedFile, 'utf8').includes('Verified on Pi 5'), 'Downloaded file content mismatch');

    const formData = new FormData();
    formData.append('sessionId', sessionId);
    formData.append('remoteDir', '/home/pi/verify_dir');
    const dropContent = 'Dropped via HTML5 Drag and Drop!';
    formData.append('files', new Blob([dropContent], { type: 'text/plain' }), 'dropped_file.txt');

    const dropRes = await fetch(`${baseUrl}/api/fs/upload-drop`, { method: 'POST', body: formData });
    const dropJson = await dropRes.json();
    assert(dropRes.status === 200 && dropJson && dropJson.ok, `upload-drop failed: ${JSON.stringify(dropJson)}`);

    const verifyDrop = await apiReq(
      baseUrl,
      `/api/fs/remote/read?sessionId=${encodeURIComponent(sessionId)}&path=${encodeURIComponent('/home/pi/verify_dir/dropped_file.txt')}`
    );
    assert(verifyDrop.status === 200 && verifyDrop.json && verifyDrop.json.content === dropContent, 'Dropped file mismatch');

    const stageRes = await apiReq(baseUrl, '/api/fs/stage-drag', {
      method: 'POST',
      body: { sessionId, remotePath: '/home/pi/verify_dir/dropped_file.txt' },
    });
    assert(stageRes.status === 200 && stageRes.json && stageRes.json.ok, `stage-drag failed: ${stageRes.text}`);
    assert(stageRes.json.localTempPath && fs.existsSync(stageRes.json.localTempPath), 'stage-drag localTempPath missing');

    fs.rmSync(tmpLocalDir, { recursive: true, force: true });
    return 'Upload, Download, Multipart Drop Upload, and Native Drag Staging all verified';
  });

  await step('3g. Hardware & GPIO endpoints (/api/telemetry & /api/gpio)', async () => {
    const telRes = await apiReq(baseUrl, `/api/telemetry?sessionId=${encodeURIComponent(sessionId)}`);
    assert(telRes.status === 200 && telRes.json && telRes.json.ok, `GET /api/telemetry failed: ${telRes.text}`);
    const tel = telRes.json.telemetry || telRes.json.data || telRes.json;
    assert(tel.cpu && tel.thermal && tel.memory && Array.isArray(tel.disks), 'Telemetry missing required subsections');

    const gpioRes = await apiReq(baseUrl, `/api/gpio?sessionId=${encodeURIComponent(sessionId)}`);
    assert(gpioRes.status === 200 && gpioRes.json && gpioRes.json.ok, `GET /api/gpio failed: ${gpioRes.text}`);
    const pins = gpioRes.json.pins || [];
    assert(Array.isArray(pins) && pins.length === 40, `Expected 40 physical header pins, got ${pins.length}`);

    const setRes = await apiReq(baseUrl, '/api/gpio', {
      method: 'POST',
      body: { sessionId, bcm: 18, mode: 'OUT', value: 1, pull: 'UP' },
    });
    assert(setRes.status === 200 && setRes.json && setRes.json.ok, `POST /api/gpio failed: ${setRes.text}`);

    const gpioRes2 = await apiReq(baseUrl, `/api/gpio?sessionId=${encodeURIComponent(sessionId)}`);
    const pin18 = (gpioRes2.json.pins || []).find((p) => p.bcm === 18);
    assert(pin18 && pin18.mode === 'OUT' && Number(pin18.value) === 1, `BCM 18 state did not persist: ${JSON.stringify(pin18)}`);
    return '40-pin header OK, BCM 18 set to OUT/HIGH';
  });

  await step('3h. System Studio: Processes, Services, Cron, Raspi-Config', async () => {
    const procRes = await apiReq(baseUrl, `/api/processes?sessionId=${encodeURIComponent(sessionId)}`);
    assert(procRes.status === 200 && procRes.json && procRes.json.ok, `GET /api/processes failed: ${procRes.text}`);
    const procs = procRes.json.processes || [];
    assert(Array.isArray(procs) && procs.length > 0, 'Expected non-empty processes list');
    const targetPid = procs[procs.length - 1].pid;
    const killRes = await apiReq(baseUrl, '/api/processes/kill', {
      method: 'POST',
      body: { sessionId, pid: targetPid, signal: 'TERM' },
    });
    assert(killRes.status === 200 && killRes.json && killRes.json.ok, `POST /api/processes/kill failed: ${killRes.text}`);

    const svcRes = await apiReq(baseUrl, `/api/services?sessionId=${encodeURIComponent(sessionId)}`);
    assert(svcRes.status === 200 && svcRes.json && svcRes.json.ok, `GET /api/services failed: ${svcRes.text}`);
    const services = svcRes.json.services || [];
    assert(Array.isArray(services) && services.length > 0, 'Expected non-empty services list');
    const svcName = services[0].name || 'nginx.service';

    const actRes = await apiReq(baseUrl, '/api/services/action', {
      method: 'POST',
      body: { sessionId, service: svcName, action: 'restart' },
    });
    assert(actRes.status === 200 && actRes.json && actRes.json.ok, `POST /api/services/action failed: ${actRes.text}`);

    const logsRes = await apiReq(baseUrl, `/api/services/logs?sessionId=${encodeURIComponent(sessionId)}&service=${encodeURIComponent(svcName)}`);
    assert(logsRes.status === 200 && logsRes.json && logsRes.json.ok && logsRes.json.logs.length > 0, 'Service logs empty');

    const cronRes = await apiReq(baseUrl, `/api/cron?sessionId=${encodeURIComponent(sessionId)}`);
    assert(cronRes.status === 200 && cronRes.json && cronRes.json.ok, `GET /api/cron failed: ${cronRes.text}`);
    const newLines = ['@reboot /usr/bin/python3 /home/pi/projects/sensor_logger.py', '*/5 * * * * /usr/bin/vcgencmd measure_temp >> /tmp/temp.log'];
    const saveCron = await apiReq(baseUrl, '/api/cron', {
      method: 'POST',
      body: { sessionId, lines: newLines },
    });
    assert(saveCron.status === 200 && saveCron.json && saveCron.json.ok, `POST /api/cron failed: ${saveCron.text}`);

    const rcRes = await apiReq(baseUrl, `/api/raspi-config?sessionId=${encodeURIComponent(sessionId)}`);
    assert(rcRes.status === 200 && rcRes.json && rcRes.json.ok, `GET /api/raspi-config failed: ${rcRes.text}`);
    const setRc = await apiReq(baseUrl, '/api/raspi-config', {
      method: 'POST',
      body: { sessionId, key: 'i2c', enabled: true },
    });
    assert(setRc.status === 200 && setRc.json && setRc.json.ok, `POST /api/raspi-config failed: ${setRc.text}`);

    return `Processes(${procs.length}), Services(${services.length}), Cron, and Raspi-Config verified`;
  });

  await step('3i. Network Sockets & Live SSH Port Forwarding (/api/network & /api/network/forward)', async () => {
    const netRes = await apiReq(baseUrl, `/api/network?sessionId=${encodeURIComponent(sessionId)}`);
    assert(netRes.status === 200 && netRes.json && netRes.json.ok, `GET /api/network failed: ${netRes.text}`);
    const listening = netRes.json.listening || [];
    if (listening.length > 0) {
      assert(listening[0].local || listening[0].localAddress, 'Listening socket missing local address field');
    }

    const freeLocalPort = await getFreePort();
    const fwdRes = await apiReq(baseUrl, '/api/network/forward', {
      method: 'POST',
      body: { sessionId, localPort: freeLocalPort, remoteHost: '127.0.0.1', remotePort: 80 },
    });
    assert(fwdRes.status === 200 && fwdRes.json && fwdRes.json.ok, `POST /api/network/forward failed: ${fwdRes.text}`);
    const fwd = fwdRes.json.forward || fwdRes.json.tunnel || fwdRes.json;
    const fwdId = fwd.id || (fwdRes.json.forwards && fwdRes.json.forwards[0] && fwdRes.json.forwards[0].id);
    assert(fwdId, `Forward response missing id: ${fwdRes.text}`);

    const probe = await httpGetText(`http://127.0.0.1:${freeLocalPort}/`);
    assert(probe.status === 200 && probe.body.length > 0, `Forwarded port ${freeLocalPort} did not respond with HTTP 200`);

    const delRes = await apiReq(baseUrl, `/api/network/forward/${encodeURIComponent(fwdId)}?sessionId=${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
    assert(delRes.status === 200 && delRes.json && delRes.json.ok, `DELETE /api/network/forward/${fwdId} failed: ${delRes.text}`);
    return `Tunnel 127.0.0.1:${freeLocalPort} -> Pi:80 responded HTTP 200 and closed cleanly`;
  });

  // 4. WebSocket /ws interactive PTY + resize + telemetry verification
  await step('4a. WebSocket /ws interactive PTY shell (term:open -> term:resize -> term:input -> term:data)', async () => {
    const WebSocket = require('ws');
    const wsUrl = baseUrl.replace('http://', 'ws://') + '/ws';

    const receivedOutput = await new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      let buffer = '';
      let sentEcho = false;
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error(`WebSocket PTY timeout. Received so far: ${JSON.stringify(buffer)}`));
      }, 6000);

      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'term:open', termId: 'verify-term-1', sessionId, cols: 100, rows: 28 }));
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'term:data' && msg.termId === 'verify-term-1') {
            buffer += msg.data || '';
            if (!sentEcho) {
              sentEcho = true;
              ws.send(JSON.stringify({ type: 'term:resize', termId: 'verify-term-1', sessionId, cols: 120, rows: 34 }));
              ws.send(JSON.stringify({ type: 'term:input', termId: 'verify-term-1', sessionId, data: 'echo HELLO_PI\n' }));
            }
            if (buffer.includes('HELLO_PI')) {
              clearTimeout(timer);
              ws.send(JSON.stringify({ type: 'term:close', termId: 'verify-term-1', sessionId }));
              ws.close();
              resolve(buffer);
            }
          }
        } catch (_) {}
      });

      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    assert(receivedOutput.includes('HELLO_PI'), 'PTY output missing HELLO_PI');
    return 'Interactive PTY shell resized & echoed HELLO_PI over WebSocket';
  });

  await step('4b. WebSocket /ws telemetry subscription & remote cleanup', async () => {
    const WebSocket = require('ws');
    const wsUrl = baseUrl.replace('http://', 'ws://') + '/ws';

    const telData = await new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error('WebSocket telemetry:update timeout'));
      }, 4000);

      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'telemetry:subscribe', sessionId, intervalMs: 1000 }));
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'telemetry:update' && msg.data) {
            clearTimeout(timer);
            ws.send(JSON.stringify({ type: 'telemetry:unsubscribe' }));
            ws.close();
            resolve(msg.data);
          }
        } catch (_) {}
      });

      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    assert(telData && telData.cpu && telData.thermal, 'Invalid telemetry:update payload');

    const delRemote = await apiReq(baseUrl, '/api/fs/remote/delete', {
      method: 'POST',
      body: { sessionId, path: '/home/pi/verify_dir', isDirectory: true },
    });
    assert(delRemote.status === 200 && delRemote.json && delRemote.json.ok, 'Remote cleanup delete failed');

    await apiReq(baseUrl, '/api/history', { method: 'DELETE' });
    await apiReq(baseUrl, '/api/fs/transfers', { method: 'DELETE' });

    return `Live WS telemetry received (CPU ${telData.cpu.usagePercent}%, Temp ${telData.thermal.tempC}°C)`;
  });

  // ==========================================================================
  // 5. Tailscale Mesh VPN & Kali Linux VM Multi-Session Verification
  // ==========================================================================
  const KALI_ID = 'demo-kali-ts';
  const KALI_IP = '100.104.28.64';
  const PI_TS_IP = '100.88.14.12';
  let kaliSessionId = null;

  await step('5a. POST /api/connect Kali Linux VM (Tailscale multi-session test harness)', async () => {
    const connRes = await apiReq(baseUrl, '/api/connect', {
      method: 'POST',
      body: {
        id: KALI_ID,
        authType: 'demo',
        host: KALI_IP,
        username: 'kali',
        osType: 'kali-linux',
        connectionVia: 'tailscale',
        tailscaleIp: KALI_IP,
      },
    });
    assert(connRes.status === 200 && connRes.json && connRes.json.ok, `POST /api/connect (Kali) failed: ${connRes.text}`);
    kaliSessionId = connRes.json.sessionId;
    assert(kaliSessionId, 'Kali connect did not return sessionId');
    const s = connRes.json.session || connRes.json;
    assert(s.osType === 'kali-linux', `Kali session osType expected kali-linux, got ${s.osType}`);
    assert(s.connectionVia === 'tailscale', `Kali session connectionVia expected tailscale, got ${s.connectionVia}`);
    const sessions = connRes.json.sessions || [];
    assert(sessions.some((x) => x.sessionId === sessionId), 'Multi-session failed: Pi session should remain connected');
    return `sessionId=${kaliSessionId}, ${s.username}@${s.host}, activeSessions=${sessions.length}`;
  });

  await step('5b. POST /api/exec on Kali VM (tailscale status, nmap -sV 127.0.0.1, whoami)', async () => {
    const run = async (command) => {
      const r = await apiReq(baseUrl, '/api/exec', { method: 'POST', body: { sessionId: kaliSessionId, command } });
      assert(r.status === 200 && r.json && r.json.ok, `exec "${command}" failed: ${r.text}`);
      return String(r.json.stdout || '');
    };
    const ts = await run('tailscale status');
    assert(ts.includes(KALI_IP) && /100\.\d+\.\d+\.\d+/.test(ts), `Unexpected tailscale status stdout: ${ts}`);
    const nm = await run('nmap -sV 127.0.0.1');
    assert(/Nmap scan report/i.test(nm) && /\d+\/tcp\s+open/.test(nm), `Unexpected nmap stdout: ${nm.slice(0, 300)}`);
    const who = (await run('whoami')).trim();
    assert(who === 'kali', `whoami expected "kali", got "${who}"`);
    return `tailscale status OK, nmap open ports=${(nm.match(/\d+\/tcp\s+open/g) || []).length}, whoami=${who}`;
  });

  await step('5c. Tailscale API (GET /api/tailscale/status, POST /ping, POST /enable-ssh) & NetSec Audit', async () => {
    const stRes = await apiReq(baseUrl, `/api/tailscale/status?sessionId=${encodeURIComponent(kaliSessionId)}`);
    assert(stRes.status === 200 && stRes.json && stRes.json.ok, `GET /api/tailscale/status failed: ${stRes.text}`);
    const rs = stRes.json.remoteSession || {};
    assert(rs.ip === KALI_IP && rs.osType === 'kali-linux', `Unexpected remoteSession: ${JSON.stringify(rs)}`);

    const pingRes = await apiReq(baseUrl, '/api/tailscale/ping', {
      method: 'POST',
      body: { sessionId: kaliSessionId, target: PI_TS_IP },
    });
    assert(pingRes.status === 200 && pingRes.json && pingRes.json.reachable === true, `Ping failed: ${pingRes.text}`);

    const sshRes = await apiReq(baseUrl, '/api/tailscale/enable-ssh', {
      method: 'POST',
      body: { sessionId: kaliSessionId },
    });
    assert(sshRes.status === 200 && sshRes.json && sshRes.json.sshEnabled === true, 'enable-ssh failed');

    const auditRes = await apiReq(baseUrl, '/api/netsec/audit', {
      method: 'POST',
      body: { sessionId: kaliSessionId, target: '127.0.0.1', mode: 'service' },
    });
    assert(auditRes.status === 200 && auditRes.json && auditRes.json.ok, `POST /api/netsec/audit failed: ${auditRes.text}`);
    assert(Array.isArray(auditRes.json.openPorts) && auditRes.json.openPorts.length > 0, 'Audit returned no open ports');

    return `Tailscale ${rs.ip}, ping=${pingRes.json.latencyMs}ms, SSH enabled, audit=${auditRes.json.openPorts.length} open ports`;
  });

  // ==========================================================================
  // 6. Security & Hardening Verification Suite
  // ==========================================================================
  await step('6a. AES-256-GCM Credential Encryption at Rest & Redaction', async () => {
    const testProfileId = 'sec-vault-test-pi';
    const rawSecret = 'SuperSecretPiPass!2026';

    const saveRes = await apiReq(baseUrl, '/api/profiles', {
      method: 'POST',
      body: {
        id: testProfileId,
        name: 'Vault Test Pi',
        host: '192.168.1.250',
        port: 22,
        username: 'pi',
        authType: 'password',
        password: rawSecret,
      },
    });
    assert(saveRes.status === 200 && saveRes.json && saveRes.json.ok, `POST /api/profiles failed: ${saveRes.text}`);

    try {
      const listRes = await apiReq(baseUrl, '/api/profiles');
      const saved = (listRes.json.profiles || []).find((p) => p.id === testProfileId);
      assert(saved && saved.password === '' && saved.hasPassword === true, 'API did not redact saved password');

      const profilesFile = path.join(ROOT_DIR, 'data', 'profiles.json');
      const rawDiskText = fs.readFileSync(profilesFile, 'utf8');
      assert(!rawDiskText.includes(rawSecret), 'SECURITY FAILURE: Plaintext password found in data/profiles.json');
      const diskJson = JSON.parse(rawDiskText);
      const diskList = Array.isArray(diskJson) ? diskJson : diskJson.profiles || [];
      const diskEntry = diskList.find((p) => p.id === testProfileId);
      assert(diskEntry && diskEntry.password.startsWith('enc:gcm:v1:'), 'Expected enc:gcm:v1: ciphertext on disk');
      return `Redacted in API, encrypted on disk (${diskEntry.password.slice(0, 26)}...)`;
    } finally {
      await apiReq(baseUrl, `/api/profiles/${encodeURIComponent(testProfileId)}`, { method: 'DELETE' }).catch(() => {});
    }
  });

  await step('6b. Security Headers & Loopback Posture (GET /api/security/status)', async () => {
    const secRes = await apiReq(baseUrl, `/api/security/status?sessionId=${encodeURIComponent(sessionId)}`);
    assert(secRes.status === 200 && secRes.json && secRes.json.ok, `GET /api/security/status failed: ${secRes.text}`);

    assert(secRes.headers.get('x-content-type-options') === 'nosniff', 'Missing X-Content-Type-Options: nosniff');
    assert(secRes.headers.get('x-frame-options') === 'DENY', 'Expected X-Frame-Options: DENY');
    assert((secRes.headers.get('content-security-policy') || '').includes("default-src 'self'"), 'Missing CSP header');

    const posture = secRes.json.posture || {};
    assert(posture.score === 'A+ (Hardened)', `Unexpected posture.score: ${posture.score}`);
    const sessSec = secRes.json.sessionSecurity || {};
    assert(typeof sessSec.fingerprint === 'string' && sessSec.fingerprint.startsWith('SHA256:'), 'Missing session fingerprint');

    for (const entry of secRes.json.vaultEntries || []) {
      assert(entry.password === undefined && entry.passphrase === undefined, 'Plaintext secret leaked on vaultEntry');
    }

    return `score="${posture.score}", CSP+nosniff+DENY active, fp=${sessSec.fingerprint.slice(0, 22)}...`;
  });

  await step('6c. Anti-CSRF Cross-Origin & Loopback Guard', async () => {
    const csrfRes = await apiReq(baseUrl, '/api/profiles', {
      method: 'GET',
      headers: { Origin: 'https://evil.attacker.com' },
    });
    assert(csrfRes.status === 403, `Expected HTTP 403 for cross-origin request, got ${csrfRes.status}`);

    const nonLoopback = await apiReq(baseUrl, '/api/status', {
      method: 'GET',
      headers: { 'x-pipulse-non-loopback': '1' },
    });
    assert(nonLoopback.status === 403, `Expected HTTP 403 for non-loopback request, got ${nonLoopback.status}`);
    return 'Cross-Origin & non-loopback requests blocked with HTTP 403';
  });

  await step('6d. Command Injection Prevention', async () => {
    const payloads = [
      { path: '/api/netsec/audit', body: { sessionId: kaliSessionId || sessionId, target: '127.0.0.1; cat /etc/passwd', mode: 'quick' } },
      { path: '/api/tailscale/ping', body: { sessionId: kaliSessionId || sessionId, target: '100.104.28.64 && whoami' } },
      { path: '/api/processes/kill', body: { sessionId, pid: '123; rm -rf /', signal: 'TERM' } },
      { path: '/api/services/action', body: { sessionId, service: 'ssh; id', action: 'restart' } },
    ];
    for (const item of payloads) {
      const res = await apiReq(baseUrl, item.path, { method: 'POST', body: item.body });
      assert(res.status >= 400 || (res.json && res.json.ok === false), `Injection payload on ${item.path} was not rejected`);
    }
    return 'All 4 command injection payloads cleanly rejected';
  });

  await step('6e. Loopback Secret Reveal & Frontend Security Controls', async () => {
    const revealProfileId = 'sec-vault-reveal-test';
    const revealSecret = 'RevealSecret!2026';

    const saveRes = await apiReq(baseUrl, '/api/profiles', {
      method: 'POST',
      body: {
        id: revealProfileId,
        name: 'Vault Reveal Test',
        host: '192.168.1.251',
        port: 22,
        username: 'pi',
        authType: 'password',
        password: revealSecret,
      },
    });
    assert(saveRes.status === 200 && saveRes.json && saveRes.json.ok, 'Failed to save reveal test profile');

    try {
      const revealRes = await apiReq(baseUrl, '/api/security/reveal-secret', {
        method: 'POST',
        body: { profileId: revealProfileId },
      });
      assert(revealRes.status === 200 && revealRes.json.password === revealSecret, 'Loopback secret reveal failed');

      const unknownRes = await apiReq(baseUrl, '/api/security/reveal-secret', {
        method: 'POST',
        body: { profileId: 'nonexistent-profile-xyz' },
      });
      assert(unknownRes.status === 404, `Expected 404 on unknown profileId, got ${unknownRes.status}`);

      const nonLoopbackRes = await apiReq(baseUrl, '/api/security/reveal-secret', {
        method: 'POST',
        headers: { 'x-pipulse-non-loopback': '1' },
        body: { profileId: revealProfileId },
      });
      assert(nonLoopbackRes.status === 401 || nonLoopbackRes.status === 403, 'Non-loopback reveal not blocked');
    } finally {
      await apiReq(baseUrl, `/api/profiles/${encodeURIComponent(revealProfileId)}`, { method: 'DELETE' }).catch(() => {});
    }

    return 'Loopback reveal OK, unknown (404) & non-loopback (403) blocked';
  });

  // ==========================================================================
  // 7. Standalone Deliverables Verification (Windows .EXE & Native Android APK)
  // ==========================================================================
  await step('7a. Native Windows Executable (PiPulseStudio.exe) & Icons', async () => {
    const exePath = path.join(ROOT_DIR, 'PiPulseStudio.exe');
    const icoPath = path.join(ROOT_DIR, 'assets', 'pipulse.ico');
    assert(fs.existsSync(exePath), 'Missing compiled PiPulseStudio.exe');
    assert(fs.existsSync(icoPath), 'Missing assets/pipulse.ico');
    const exeStat = fs.statSync(exePath);
    assert(exeStat.size > 8000, `PiPulseStudio.exe unexpectedly small (${exeStat.size} bytes)`);
    return `PiPulseStudio.exe (${(exeStat.size / 1024).toFixed(1)} KB) + pipulse.ico verified`;
  });

  await step('7b. Standalone Native Android App (mobile-app/PiPulseMobile.apk)', async () => {
    const apkPath = path.join(ROOT_DIR, 'mobile-app', 'PiPulseMobile.apk');
    const sshKt = path.join(ROOT_DIR, 'mobile-app', 'app/src/main/java/com/pipulse/mobile/ssh/PiSshClient.kt');
    assert(fs.existsSync(apkPath), 'Missing compiled mobile-app/PiPulseMobile.apk');
    assert(fs.existsSync(sshKt), 'Missing Android PiSshClient.kt');
    const apkStat = fs.statSync(apkPath);
    assert(apkStat.size > 1000000, `PiPulseMobile.apk unexpectedly small (${apkStat.size} bytes)`);
    const ktContent = fs.readFileSync(sshKt, 'utf8');
    assert(ktContent.includes('execSudo'), 'PiSshClient.kt missing execSudo password fallback');
    return `PiPulseMobile.apk (${(apkStat.size / (1024 * 1024)).toFixed(2)} MB) + sudo fallback verified`;
  });

  // Disconnect test sessions & restore clean state
  if (kaliSessionId) {
    await apiReq(baseUrl, '/api/disconnect', { method: 'POST', body: { sessionId: kaliSessionId } }).catch(() => {});
  }
  if (sessionId) {
    await apiReq(baseUrl, '/api/disconnect', { method: 'POST', body: { sessionId } }).catch(() => {});
  }
  await apiReq(baseUrl, '/api/history', { method: 'DELETE' }).catch(() => {});

  if (serverInfo && serverInfo.server) {
    serverInfo.server.close();
  }

  console.log('\n==============================================================');
  console.log(` Verification Summary: ${results.filter((r) => r.ok).length}/${results.length} Passed, ${failures} Failed`);
  console.log('==============================================================');

  if (failures > 0) {
    process.exit(1);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('Fatal error in verify-all.js:', err);
  process.exit(1);
});
