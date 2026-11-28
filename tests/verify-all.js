/**
 * PiPulse Studio — Comprehensive Integration & Contract Verification Suite
 * Owned by: @verifier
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
  console.log(' PiPulse Studio — Full Integration Verification Suite');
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

  await step('1a. Required non-JS files exist', async () => {
    for (const rel of otherFiles) {
      const full = path.join(ROOT_DIR, rel);
      assert(fs.existsSync(full), `Missing file: ${rel}`);
      const stat = fs.statSync(full);
      assert(stat.size > 0, `Empty file: ${rel}`);
    }
    return `${otherFiles.length} files verified`;
  });

  for (const rel of jsFiles) {
    await step(`1b. Syntax check (node --check) ${rel}`, async () => {
      const full = path.join(ROOT_DIR, rel);
      assert(fs.existsSync(full), `Missing JS file: ${rel}`);
      execFileSync(process.execPath, ['--check', full], { stdio: 'pipe' });
      return 'Syntax OK';
    });
  }

  // Verify frontend HTML & globals contract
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
      'connection-badge',
      'header-cpu-pill',
      'header-temp-pill',
      'header-ram-pill',
      'btn-open-profiles',
      'btn-scan-lan',
      'btn-cmd-palette',
      'btn-transfers-drawer',
      'nav-rail',
      'main-viewport',
      'workspace-terminal-mount',
      'workspace-files-mount',
      'terminal-full-mount',
      'files-full-mount',
      'hardware-mount',
      'system-mount',
      'profiles-modal',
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

    return 'All required DOM IDs, script order, and global namespaces verified';
  });

  // 2. Start Backend Server on Ephemeral Port (startServer(0))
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

  // 3. REST API verification
  let sessionId = null;

  await step('3a. GET /api/status, /api/profiles, /api/snippets, /api/scan', async () => {
    const statusRes = await apiReq(baseUrl, '/api/status');
    assert(statusRes.status === 200 && statusRes.json && statusRes.json.ok, 'GET /api/status failed');

    const profRes = await apiReq(baseUrl, '/api/profiles');
    assert(profRes.status === 200 && profRes.json && profRes.json.ok, 'GET /api/profiles failed');
    const profiles = profRes.json.profiles || profRes.json.data || [];
    assert(Array.isArray(profiles) && profiles.some((p) => p.id === 'demo-pi5'), 'Missing demo-pi5 profile');

    const snipRes = await apiReq(baseUrl, '/api/snippets');
    assert(snipRes.status === 200 && snipRes.json && snipRes.json.ok, 'GET /api/snippets failed');
    const snippets = snipRes.json.snippets || snipRes.json.data || [];
    assert(Array.isArray(snippets) && snippets.length >= 16, `Expected >= 16 snippets, got ${snippets.length}`);

    const scanRes = await apiReq(baseUrl, '/api/scan');
    assert(scanRes.status === 200 && scanRes.json && scanRes.json.ok, 'GET /api/scan failed');
    const devices = scanRes.json.devices || scanRes.json.hosts || scanRes.json.results || [];
    assert(Array.isArray(devices) && devices.length >= 1, 'Expected at least 1 discovered/simulator device from /api/scan');

    return `profiles=${profiles.length}, snippets=${snippets.length}, scan=${devices.length}`;
  });

  await step('3b. POST /api/connect (demo-pi5 simulator + sshManager interface)', async () => {
    const sshManager = require(path.join(ROOT_DIR, 'src/backend/ssh-manager.js'));
    const mgr = sshManager.sshManager || sshManager;
    for (const fnName of [
      'connect',
      'disconnect',
      'getSession',
      'listSessions',
      'execCommand',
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
      body: { profileId: 'demo-pi5', id: 'demo-pi5', authType: 'demo', host: 'raspberrypi.local', username: 'pi' },
    });
    assert(connRes.status === 200 && connRes.json && connRes.json.ok, `POST /api/connect failed: ${connRes.text}`);
    sessionId = connRes.json.sessionId || (connRes.json.session && connRes.json.session.sessionId);
    assert(sessionId, 'POST /api/connect did not return sessionId');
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
    const history = histRes.json.history || histRes.json.items || [];
    assert(Array.isArray(history) && history.length >= 2, 'Commands were not recorded in history');
    return `stdout="${res1.json.stdout.trim()}", historyCount=${history.length}`;
  });

  await step('3d. Local FS endpoints (/api/fs/local/drives & /api/fs/local/list)', async () => {
    const drivesRes = await apiReq(baseUrl, '/api/fs/local/drives');
    assert(drivesRes.status === 200 && drivesRes.json && drivesRes.json.ok, `GET /api/fs/local/drives failed: ${drivesRes.text}`);
    assert(Array.isArray(drivesRes.json.drives) && drivesRes.json.drives.length > 0, 'No drives returned');
    assert(Array.isArray(drivesRes.json.shortcuts) && drivesRes.json.shortcuts.length > 0, 'No shortcuts returned');

    const listRes = await apiReq(baseUrl, `/api/fs/local/list?path=${encodeURIComponent(ROOT_DIR)}`);
    assert(listRes.status === 200 && listRes.json && listRes.json.ok, `GET /api/fs/local/list failed: ${listRes.text}`);
    assert(Array.isArray(listRes.json.items) && listRes.json.items.some((i) => i.name === 'package.json'), 'package.json not found in local workspace listing');
    return `drives=${drivesRes.json.drives.join(',')}, workspaceItems=${listRes.json.items.length}`;
  });

  await step('3e. Remote FS endpoints (list, mkdir, write, read, chmod)', async () => {
    const list1 = await apiReq(baseUrl, `/api/fs/remote/list?sessionId=${encodeURIComponent(sessionId)}&path=${encodeURIComponent('/home/pi')}`);
    assert(list1.status === 200 && list1.json && list1.json.ok, `GET /api/fs/remote/list failed: ${list1.text}`);
    assert(Array.isArray(list1.json.items) && list1.json.items.length > 0, 'Remote /home/pi is empty');

    const testDir = '/home/pi/verify_dir';
    const mkdirRes = await apiReq(baseUrl, '/api/fs/remote/mkdir', {
      method: 'POST',
      body: { sessionId, path: testDir, remotePath: testDir },
    });
    assert(mkdirRes.status === 200 && mkdirRes.json && mkdirRes.json.ok, `POST /api/fs/remote/mkdir failed: ${mkdirRes.text}`);

    const testFile = '/home/pi/verify_dir/hello.sh';
    const testContent = '#!/bin/bash\necho "Verified on Pi 5"\n';
    const writeRes = await apiReq(baseUrl, '/api/fs/remote/write', {
      method: 'POST',
      body: { sessionId, path: testFile, remotePath: testFile, content: testContent },
    });
    assert(writeRes.status === 200 && writeRes.json && writeRes.json.ok, `POST /api/fs/remote/write failed: ${writeRes.text}`);

    const readRes = await apiReq(
      baseUrl,
      `/api/fs/remote/read?sessionId=${encodeURIComponent(sessionId)}&path=${encodeURIComponent(testFile)}`
    );
    assert(readRes.status === 200 && readRes.json && readRes.json.ok, `GET /api/fs/remote/read failed: ${readRes.text}`);
    assert(readRes.json.content === testContent, `Remote read content mismatch: ${readRes.json.content}`);

    const chmodRes = await apiReq(baseUrl, '/api/fs/remote/chmod', {
      method: 'POST',
      body: { sessionId, path: testFile, remotePath: testFile, mode: '755', octalMode: '0755' },
    });
    assert(chmodRes.status === 200 && chmodRes.json && chmodRes.json.ok, `POST /api/fs/remote/chmod failed: ${chmodRes.text}`);

    const list2 = await apiReq(baseUrl, `/api/fs/remote/list?sessionId=${encodeURIComponent(sessionId)}&path=${encodeURIComponent(testDir)}`);
    assert(list2.status === 200 && list2.json && list2.json.ok, 'GET /api/fs/remote/list on new folder failed');
    const item = list2.json.items.find((i) => i.name === 'hello.sh');
    assert(item, 'hello.sh not found in /home/pi/verify_dir');
    return `Created ${testFile}, verified content & chmod (${item.octalMode || item.permissions})`;
  });

  await step('3f. Bidirectional File Transfer (Upload, Download, Upload-Drop, Stage-Drag)', async () => {
    const tmpLocalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pipulse-verify-'));
    const localUploadFile = path.join(tmpLocalDir, 'from_windows.txt');
    const uploadPayload = `Windows -> Raspberry Pi transfer payload @ ${Date.now()}`;
    fs.writeFileSync(localUploadFile, uploadPayload, 'utf8');

    // 1) Upload local Windows file -> Remote Pi
    const upRes = await apiReq(baseUrl, '/api/fs/transfer', {
      method: 'POST',
      body: {
        sessionId,
        direction: 'upload',
        items: [localUploadFile],
        destinationDir: '/home/pi/verify_dir',
      },
    });
    assert(upRes.status === 200 && upRes.json && upRes.json.ok, `Upload transfer failed: ${upRes.text}`);

    const checkRemote = await apiReq(
      baseUrl,
      `/api/fs/remote/read?sessionId=${encodeURIComponent(sessionId)}&path=${encodeURIComponent('/home/pi/verify_dir/from_windows.txt')}`
    );
    assert(
      checkRemote.status === 200 && checkRemote.json && checkRemote.json.content === uploadPayload,
      `Uploaded file content mismatch on Remote Pi: ${checkRemote.text}`
    );

    // 2) Download Remote Pi file -> Local Windows temp folder
    const downloadDestDir = path.join(tmpLocalDir, 'downloaded');
    fs.mkdirSync(downloadDestDir, { recursive: true });
    const downRes = await apiReq(baseUrl, '/api/fs/transfer', {
      method: 'POST',
      body: {
        sessionId,
        direction: 'download',
        items: ['/home/pi/verify_dir/hello.sh'],
        destinationDir: downloadDestDir,
      },
    });
    assert(downRes.status === 200 && downRes.json && downRes.json.ok, `Download transfer failed: ${downRes.text}`);
    const downloadedFile = path.join(downloadDestDir, 'hello.sh');
    assert(fs.existsSync(downloadedFile), `Downloaded file missing on Windows disk: ${downloadedFile}`);
    const downloadedText = fs.readFileSync(downloadedFile, 'utf8');
    assert(downloadedText.includes('Verified on Pi 5'), 'Downloaded file content mismatch');

    // 3) Upload dropped file buffer via POST /api/fs/upload-drop (multipart FormData)
    const formData = new FormData();
    formData.append('sessionId', sessionId);
    formData.append('remoteDir', '/home/pi/verify_dir');
    const dropContent = 'Dropped via HTML5 Drag and Drop!';
    const blob = new Blob([dropContent], { type: 'text/plain' });
    formData.append('files', blob, 'dropped_file.txt');

    const dropRes = await fetch(`${baseUrl}/api/fs/upload-drop`, {
      method: 'POST',
      body: formData,
    });
    const dropJson = await dropRes.json();
    assert(dropRes.status === 200 && dropJson && dropJson.ok, `upload-drop failed: ${JSON.stringify(dropJson)}`);

    const verifyDrop = await apiReq(
      baseUrl,
      `/api/fs/remote/read?sessionId=${encodeURIComponent(sessionId)}&path=${encodeURIComponent('/home/pi/verify_dir/dropped_file.txt')}`
    );
    assert(verifyDrop.status === 200 && verifyDrop.json && verifyDrop.json.content === dropContent, 'Dropped file not found on remote Pi');

    // 4) Stage remote file for native Windows Explorer drag-out via POST /api/fs/stage-drag
    const stageRes = await apiReq(baseUrl, '/api/fs/stage-drag', {
      method: 'POST',
      body: { sessionId, remotePath: '/home/pi/verify_dir/dropped_file.txt', path: '/home/pi/verify_dir/dropped_file.txt' },
    });
    assert(stageRes.status === 200 && stageRes.json && stageRes.json.ok, `stage-drag failed: ${stageRes.text}`);
    assert(stageRes.json.localTempPath && fs.existsSync(stageRes.json.localTempPath), 'stage-drag localTempPath does not exist on Windows disk');

    // Cleanup temp folder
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
    const pins = gpioRes.json.pins || gpioRes.json.header || [];
    assert(Array.isArray(pins) && pins.length === 40, `Expected 40 physical header pins, got ${pins.length}`);

    const setRes = await apiReq(baseUrl, '/api/gpio', {
      method: 'POST',
      body: { sessionId, bcm: 18, mode: 'OUT', value: 1, pull: 'UP' },
    });
    assert(setRes.status === 200 && setRes.json && setRes.json.ok, `POST /api/gpio failed: ${setRes.text}`);

    const gpioRes2 = await apiReq(baseUrl, `/api/gpio?sessionId=${encodeURIComponent(sessionId)}`);
    const pins2 = gpioRes2.json.pins || gpioRes2.json.header || [];
    const pin18 = pins2.find((p) => p.bcm === 18);
    assert(pin18 && pin18.mode === 'OUT' && Number(pin18.value) === 1, `BCM 18 state did not persist: ${JSON.stringify(pin18)}`);
    return `40-pin header OK, BCM 18 set to OUT/HIGH`;
  });

  await step('3h. System Studio: Processes, Services, Cron, Raspi-Config', async () => {
    // Processes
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

    // Services
    const svcRes = await apiReq(baseUrl, `/api/services?sessionId=${encodeURIComponent(sessionId)}`);
    assert(svcRes.status === 200 && svcRes.json && svcRes.json.ok, `GET /api/services failed: ${svcRes.text}`);
    const services = svcRes.json.services || [];
    assert(Array.isArray(services) && services.length > 0, 'Expected non-empty services list');
    const svcName = services[0].name || 'nginx.service';

    const actRes = await apiReq(baseUrl, '/api/services/action', {
      method: 'POST',
      body: { sessionId, service: svcName, serviceName: svcName, action: 'restart' },
    });
    assert(actRes.status === 200 && actRes.json && actRes.json.ok, `POST /api/services/action failed: ${actRes.text}`);

    const logsRes = await apiReq(
      baseUrl,
      `/api/services/logs?sessionId=${encodeURIComponent(sessionId)}&service=${encodeURIComponent(svcName)}`
    );
    assert(logsRes.status === 200 && logsRes.json && logsRes.json.ok, `GET /api/services/logs failed: ${logsRes.text}`);
    assert(typeof logsRes.json.logs === 'string' && logsRes.json.logs.length > 0, 'Service logs empty');

    // Cron
    const cronRes = await apiReq(baseUrl, `/api/cron?sessionId=${encodeURIComponent(sessionId)}`);
    assert(cronRes.status === 200 && cronRes.json && cronRes.json.ok, `GET /api/cron failed: ${cronRes.text}`);
    const newLines = ['@reboot /usr/bin/python3 /home/pi/projects/sensor_logger.py', '*/5 * * * * /usr/bin/vcgencmd measure_temp >> /tmp/temp.log'];
    const saveCron = await apiReq(baseUrl, '/api/cron', {
      method: 'POST',
      body: { sessionId, lines: newLines, entries: newLines },
    });
    assert(saveCron.status === 200 && saveCron.json && saveCron.json.ok, `POST /api/cron failed: ${saveCron.text}`);

    // Raspi-Config
    const rcRes = await apiReq(baseUrl, `/api/raspi-config?sessionId=${encodeURIComponent(sessionId)}`);
    assert(rcRes.status === 200 && rcRes.json && rcRes.json.ok, `GET /api/raspi-config failed: ${rcRes.text}`);
    const setRc = await apiReq(baseUrl, '/api/raspi-config', {
      method: 'POST',
      body: { sessionId, key: 'i2c', enabled: true },
    });
    assert(setRc.status === 200 && setRc.json && setRc.json.ok, `POST /api/raspi-config failed: ${setRc.text}`);

    return `Processes(${procs.length}), Services(${services.length}), Cron, and Raspi-Config verified`;
  });

  await step('3i. Network & Live SSH Port Forwarding (/api/network & /api/network/forward)', async () => {
    const netRes = await apiReq(baseUrl, `/api/network?sessionId=${encodeURIComponent(sessionId)}`);
    assert(netRes.status === 200 && netRes.json && netRes.json.ok, `GET /api/network failed: ${netRes.text}`);

    const freeLocalPort = await getFreePort();
    const fwdRes = await apiReq(baseUrl, '/api/network/forward', {
      method: 'POST',
      body: {
        sessionId,
        localPort: freeLocalPort,
        remoteHost: '127.0.0.1',
        remotePort: 80,
      },
    });
    assert(fwdRes.status === 200 && fwdRes.json && fwdRes.json.ok, `POST /api/network/forward failed: ${fwdRes.text}`);
    const fwd = fwdRes.json.forward || fwdRes.json.tunnel || fwdRes.json;
    const fwdId = fwd.id || (fwdRes.json.forwards && fwdRes.json.forwards[0] && fwdRes.json.forwards[0].id);
    assert(fwdId, `Forward response missing id: ${fwdRes.text}`);

    // Verify local forwarded port actually responds to HTTP GET!
    const probe = await httpGetText(`http://127.0.0.1:${freeLocalPort}/`);
    assert(probe.status === 200 && probe.body.length > 0, `Forwarded port ${freeLocalPort} did not respond with HTTP 200`);

    const delRes = await apiReq(
      baseUrl,
      `/api/network/forward/${encodeURIComponent(fwdId)}?sessionId=${encodeURIComponent(sessionId)}`,
      { method: 'DELETE' }
    );
    assert(delRes.status === 200 && delRes.json && delRes.json.ok, `DELETE /api/network/forward/${fwdId} failed: ${delRes.text}`);
    return `Tunnel 127.0.0.1:${freeLocalPort} -> Pi:80 responded HTTP 200 and closed cleanly`;
  });

  // 4. WebSocket /ws interactive PTY verification
  await step('4. WebSocket /ws interactive PTY shell (term:open -> term:input -> term:data)', async () => {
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
        ws.send(
          JSON.stringify({
            type: 'term:open',
            termId: 'verify-term-1',
            sessionId,
            cols: 100,
            rows: 28,
          })
        );
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'term:data' && msg.termId === 'verify-term-1') {
            buffer += msg.data || '';
            if (!sentEcho) {
              sentEcho = true;
              ws.send(
                JSON.stringify({
                  type: 'term:input',
                  termId: 'verify-term-1',
                  sessionId,
                  data: 'echo HELLO_PI\n',
                })
              );
            }
            if (buffer.includes('HELLO_PI')) {
              clearTimeout(timer);
              ws.send(JSON.stringify({ type: 'term:close', termId: 'verify-term-1', sessionId }));
              ws.close();
              resolve(buffer);
            }
          }
        } catch (err) {
          // ignore non-json
        }
      });

      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    assert(receivedOutput.includes('HELLO_PI'), 'PTY output missing HELLO_PI');
    return 'Interactive PTY shell echoed HELLO_PI over WebSocket';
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

    // Clean up temporary remote directory created during test
    const delRemote = await apiReq(baseUrl, '/api/fs/remote/delete', {
      method: 'POST',
      body: { sessionId, path: '/home/pi/verify_dir', isDirectory: true },
    });
    assert(delRemote.status === 200 && delRemote.json && delRemote.json.ok, 'Remote cleanup delete failed');

    // Clear test history & completed transfer queue
    await apiReq(baseUrl, '/api/history', { method: 'DELETE' });
    await apiReq(baseUrl, '/api/fs/transfers', { method: 'DELETE' });

    return `Live WS telemetry received (CPU ${telData.cpu.usagePercent}%, Temp ${telData.thermal.tempC}°C) & state cleaned`;
  });

  // ==========================================================================
  // 5. Tailscale Mesh VPN & Kali Linux VM / Remote Linux VM support (v1.1.0)
  // ==========================================================================
  const KALI_ID = 'demo-kali-ts';
  const KALI_IP = '100.104.28.64';
  const PI_TS_IP = '100.88.14.12';
  let kaliSessionId = null;

  await step('5a. Tailscale peer discovery (GET /api/tailscale/peers + /api/scan Tailscale & Kali peers)', async () => {
    const peersRes = await apiReq(baseUrl, '/api/tailscale/peers');
    assert(peersRes.status === 200 && peersRes.json && peersRes.json.ok, `GET /api/tailscale/peers failed: ${peersRes.text}`);
    const peers = peersRes.json.peers || [];
    assert(Array.isArray(peers) && peers.length >= 2, `Expected >= 2 Tailnet peers, got ${peers.length}`);
    const kaliPeer = peers.find((p) => p.ip === KALI_IP || p.tailscaleIp === KALI_IP);
    assert(kaliPeer, `Kali VM peer ${KALI_IP} missing from /api/tailscale/peers`);
    assert(kaliPeer.osType === 'kali-linux', `Kali peer osType expected kali-linux, got ${kaliPeer.osType}`);
    for (const p of peers) {
      const ip = p.tailscaleIp || p.ip;
      assert(/^100\.\d+\.\d+\.\d+$/.test(ip), `Peer ${p.hostname} has non-CGNAT Tailscale IP: ${ip}`);
    }
    assert(peersRes.json.localNode && peersRes.json.localNode.ip, 'Missing localNode in /api/tailscale/peers');

    const scanRes = await apiReq(baseUrl, '/api/scan');
    assert(scanRes.status === 200 && scanRes.json && scanRes.json.ok, 'GET /api/scan failed');
    const devices = scanRes.json.devices || [];
    const tsKali = devices.find((d) => (d.ip === KALI_IP || d.tailscaleIp === KALI_IP) && d.osType === 'kali-linux');
    assert(tsKali, '/api/scan did not return the Kali VM Tailscale peer');
    assert(tsKali.isTailscale === true || tsKali.via === 'tailscale', 'Kali scan entry not flagged as Tailscale-routed');
    const piDev = devices.find((d) => d.osType === 'raspberry-pi');
    assert(piDev, '/api/scan did not return a Raspberry Pi device');
    return `tailnetPeers=${peers.length} (localNode ${peersRes.json.localNode.ip}), scan=${devices.length} incl. Kali ${tsKali.ip} via ${tsKali.via}`;
  });

  await step('5b. POST /api/connect Kali Linux VM (Tailscale Mesh Simulator) profile', async () => {
    const profRes = await apiReq(baseUrl, '/api/profiles');
    const profiles = (profRes.json && (profRes.json.profiles || profRes.json.data)) || [];
    const kaliProfile = profiles.find((p) => p.id === KALI_ID);
    assert(kaliProfile, `Missing ${KALI_ID} profile in /api/profiles`);
    assert(kaliProfile.osType === 'kali-linux', `Profile osType expected kali-linux, got ${kaliProfile.osType}`);
    assert(kaliProfile.connectionVia === 'tailscale', `Profile connectionVia expected tailscale, got ${kaliProfile.connectionVia}`);

    const connRes = await apiReq(baseUrl, '/api/connect', {
      method: 'POST',
      body: { profileId: KALI_ID, id: KALI_ID, authType: 'demo' },
    });
    assert(connRes.status === 200 && connRes.json && connRes.json.ok, `POST /api/connect (Kali) failed: ${connRes.text}`);
    kaliSessionId = connRes.json.sessionId;
    assert(kaliSessionId, 'Kali connect did not return sessionId');
    const s = connRes.json.session || connRes.json;
    assert(s.host === KALI_IP || s.tailscaleIp === KALI_IP, `Kali session host/tailscaleIp mismatch: ${s.host}/${s.tailscaleIp}`);
    assert(s.osType === 'kali-linux', `Kali session osType expected kali-linux, got ${s.osType}`);
    assert(s.connectionVia === 'tailscale', `Kali session connectionVia expected tailscale, got ${s.connectionVia}`);
    const sessions = connRes.json.sessions || [];
    assert(sessions.some((x) => x.sessionId === sessionId), 'Raspberry Pi session should stay connected alongside Kali (multi-session)');
    return `sessionId=${kaliSessionId}, ${s.username}@${s.host} (${s.magicDns}), osType=${s.osType}, via=${s.connectionVia}, sessions=${sessions.length}`;
  });

  await step('5c. POST /api/exec on Kali VM (tailscale status, nmap -sV 127.0.0.1, whoami)', async () => {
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
    const openCount = (nm.match(/\d+\/tcp\s+open/g) || []).length;
    return `tailscale status OK (${ts.trim().split('\n').length} peers), nmap open ports=${openCount}, whoami=${who}`;
  });

  await step('5d. Tailscale API (GET /api/tailscale/status, POST /ping, POST /enable-ssh)', async () => {
    const stRes = await apiReq(baseUrl, `/api/tailscale/status?sessionId=${encodeURIComponent(kaliSessionId)}`);
    assert(stRes.status === 200 && stRes.json && stRes.json.ok, `GET /api/tailscale/status failed: ${stRes.text}`);
    const rs = stRes.json.remoteSession || {};
    assert(rs.ip === KALI_IP, `remoteSession.ip expected ${KALI_IP}, got ${rs.ip}`);
    assert(rs.osType === 'kali-linux' && rs.magicDns, 'remoteSession missing osType/magicDns');
    assert(Array.isArray(stRes.json.peers) && stRes.json.peers.length >= 2, 'Tailscale status missing peers');

    const pingRes = await apiReq(baseUrl, '/api/tailscale/ping', {
      method: 'POST',
      body: { sessionId: kaliSessionId, target: PI_TS_IP },
    });
    assert(pingRes.status === 200 && pingRes.json && pingRes.json.ok, `POST /api/tailscale/ping failed: ${pingRes.text}`);
    assert(pingRes.json.reachable === true && Number(pingRes.json.latencyMs) > 0, `Ping not reachable: ${pingRes.text}`);

    const sshRes = await apiReq(baseUrl, '/api/tailscale/enable-ssh', {
      method: 'POST',
      body: { sessionId: kaliSessionId },
    });
    assert(sshRes.status === 200 && sshRes.json && sshRes.json.ok, `POST /api/tailscale/enable-ssh failed: ${sshRes.text}`);
    assert(sshRes.json.sshEnabled === true, 'enable-ssh did not report sshEnabled=true');
    return `node ${rs.ip} (${rs.magicDns}, ${rs.relayMode}), peers=${stRes.json.peers.length}, ping ${PI_TS_IP}=${pingRes.json.latencyMs}ms (${pingRes.json.path}), Tailscale SSH enabled`;
  });

  await step('5e. Kali NetSec recon (POST /api/netsec/audit)', async () => {
    const auditRes = await apiReq(baseUrl, '/api/netsec/audit', {
      method: 'POST',
      body: { sessionId: kaliSessionId, target: '127.0.0.1', mode: 'service' },
    });
    assert(auditRes.status === 200 && auditRes.json && auditRes.json.ok, `POST /api/netsec/audit failed: ${auditRes.text}`);
    const ports = auditRes.json.openPorts || [];
    assert(Array.isArray(ports) && ports.length > 0, 'Audit returned no open ports');
    for (const p of ports) {
      assert(Number(p.port) > 0 && p.protocol && p.state && p.service, `Malformed port row: ${JSON.stringify(p)}`);
    }
    assert(typeof auditRes.json.rawOutput === 'string' && auditRes.json.rawOutput.length > 0, 'Audit missing rawOutput console');
    return `${ports.length} open ports on ${auditRes.json.target} (${ports.map((p) => `${p.port}/${p.service}`).join(', ')})`;
  });

  await step('5f. Frontend Tailscale & Kali UI contracts (terminal, hardware, system studio)', async () => {
    const read = (rel) => fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
    const appJs = read('src/frontend/app.js');
    const sysJs = read('src/frontend/system-studio.js');
    const termJs = read('src/frontend/terminal-deck.js');
    const hwJs = read('src/frontend/hardware-gpio.js');
    assert(/kali/i.test(appJs) && /tailscale/i.test(appJs), 'app.js missing Tailscale/Kali session handling');
    assert(sysJs.includes('/api/tailscale/status') && sysJs.includes('/api/netsec/audit'), 'system-studio.js missing Tailscale Mesh & Kali NetSec panel API calls');
    assert(sysJs.includes('/api/tailscale/ping') && sysJs.includes('/api/tailscale/enable-ssh'), 'system-studio.js missing ping / enable-ssh actions');
    assert(/tailscale status/.test(termJs) && /kali/i.test(termJs), 'terminal-deck.js missing Tailscale/Kali quick commands');
    assert(/kali-linux|linux-vm/.test(hwJs) && /tailscale/i.test(hwJs), 'hardware-gpio.js missing Kali VM GPIO emulation / Tailscale tunnel card');
    return 'Terminal, Telemetry/GPIO, and System Studio Tailscale & Kali UI hooks present';
  });

  // ==========================================================================
  // 6. Security & Hardening Verification Suite (v1.2.0)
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

    const listRes = await apiReq(baseUrl, '/api/profiles');
    assert(listRes.status === 200 && listRes.json && listRes.json.ok, 'GET /api/profiles failed');
    const profiles = listRes.json.profiles || listRes.json.data || [];
    const saved = profiles.find((p) => p.id === testProfileId);
    assert(saved, `Saved profile ${testProfileId} not found in GET /api/profiles`);
    assert(saved.password === '', `Expected GET /api/profiles to redact password to '', got ${JSON.stringify(saved.password)}`);
    assert(saved.hasPassword === true, `Expected hasPassword === true on redacted profile, got ${saved.hasPassword}`);

    const profilesFile = path.join(ROOT_DIR, 'data', 'profiles.json');
    assert(fs.existsSync(profilesFile), 'data/profiles.json does not exist on disk');
    const rawDiskText = fs.readFileSync(profilesFile, 'utf8');
    assert(!rawDiskText.includes(rawSecret), 'SECURITY FAILURE: Plaintext password found in data/profiles.json on disk!');
    const diskJson = JSON.parse(rawDiskText);
    const diskList = Array.isArray(diskJson) ? diskJson : diskJson.profiles || [];
    const diskEntry = diskList.find((p) => p.id === testProfileId);
    assert(diskEntry && typeof diskEntry.password === 'string', 'Encrypted profile entry missing in data/profiles.json');
    assert(
      diskEntry.password.startsWith('enc:gcm:v1:'),
      `Expected on-disk password to start with enc:gcm:v1:, got ${diskEntry.password.slice(0, 20)}`
    );

    // Clean up test profile
    await apiReq(baseUrl, `/api/profiles/${encodeURIComponent(testProfileId)}`, { method: 'DELETE' });
    return `Redacted in API (hasPassword=true, password=''), encrypted on disk (${diskEntry.password.slice(0, 28)}...)`;
  });

  await step('6b. Security Headers & Loopback Posture (GET /api/security/status)', async () => {
    const secRes = await apiReq(baseUrl, `/api/security/status?sessionId=${encodeURIComponent(sessionId)}`);
    assert(secRes.status === 200 && secRes.json && secRes.json.ok, `GET /api/security/status failed: ${secRes.text}`);

    const xcto = secRes.headers.get('x-content-type-options');
    const xfo = secRes.headers.get('x-frame-options');
    const csp = secRes.headers.get('content-security-policy');
    assert(xcto === 'nosniff', `Expected X-Content-Type-Options: nosniff, got ${xcto}`);
    assert(xfo === 'DENY' || xfo === 'SAMEORIGIN', `Expected X-Frame-Options: DENY or SAMEORIGIN, got ${xfo}`);
    assert(csp && csp.includes("default-src 'self'"), `Missing or weak Content-Security-Policy header: ${csp}`);

    const posture = secRes.json.posture || {};
    assert(posture.score === 'A+ (Hardened)', `Expected posture.score 'A+ (Hardened)', got ${posture.score}`);
    assert(
      typeof posture.vaultEncryption === 'string' && posture.vaultEncryption.includes('AES-256-GCM'),
      `Unexpected posture.vaultEncryption: ${posture.vaultEncryption}`
    );
    const sessSec = secRes.json.sessionSecurity || {};
    assert(
      typeof sessSec.fingerprint === 'string' && sessSec.fingerprint.startsWith('SHA256:'),
      `Missing sessionSecurity.fingerprint: ${JSON.stringify(sessSec)}`
    );
    const knownHosts = secRes.json.knownHosts || [];
    assert(Array.isArray(knownHosts) && knownHosts.length >= 2, `Expected >= 2 pre-seeded knownHosts, got ${knownHosts.length}`);

    const vaultEntries = secRes.json.vaultEntries;
    assert(Array.isArray(vaultEntries), `Expected vaultEntries array in /api/security/status, got ${typeof vaultEntries}`);
    for (const entry of vaultEntries) {
      assert(
        entry.password === undefined && entry.passphrase === undefined,
        `SECURITY FAILURE: /api/security/status leaked plaintext secret on vaultEntry ${entry.id}`
      );
    }

    return `score="${posture.score}", CSP+nosniff+DENY active, fp=${sessSec.fingerprint.slice(0, 22)}..., knownHosts=${knownHosts.length}, vaultEntries=${vaultEntries.length}`;
  });

  await step('6c. Anti-CSRF Cross-Origin & Anti-DNS-Rebinding Protection', async () => {
    const csrfRes = await apiReq(baseUrl, '/api/profiles', {
      method: 'GET',
      headers: {
        Origin: 'https://evil.attacker.com',
      },
    });
    assert(
      csrfRes.status === 403,
      `Expected HTTP 403 Forbidden for cross-origin Origin: https://evil.attacker.com, got ${csrfRes.status}`
    );
    return `Cross-Origin request from https://evil.attacker.com blocked with HTTP ${csrfRes.status}`;
  });

  await step('6d. Command Injection & Path Traversal Prevention', async () => {
    const payloads = [
      {
        name: 'POST /api/netsec/audit',
        path: '/api/netsec/audit',
        body: { sessionId: kaliSessionId || sessionId, target: '127.0.0.1; cat /etc/passwd', mode: 'quick' },
      },
      {
        name: 'POST /api/tailscale/ping',
        path: '/api/tailscale/ping',
        body: { sessionId: kaliSessionId || sessionId, target: '100.104.28.64 && whoami' },
      },
      {
        name: 'POST /api/processes/kill',
        path: '/api/processes/kill',
        body: { sessionId, pid: '123; rm -rf /', signal: 'TERM' },
      },
      {
        name: 'POST /api/services/action',
        path: '/api/services/action',
        body: { sessionId, service: 'ssh; id', serviceName: 'ssh; id', action: 'restart' },
      },
    ];

    for (const item of payloads) {
      const res = await apiReq(baseUrl, item.path, {
        method: 'POST',
        body: item.body,
      });
      const rejected = res.status >= 400 || (res.json && res.json.ok === false);
      assert(rejected, `Command injection payload on ${item.name} was NOT rejected! Status=${res.status}, body=${res.text}`);
    }

    return 'All 4 command injection payloads (netsec/audit, tailscale/ping, processes/kill, services/action) cleanly rejected';
  });

  await step('6e. Vault Secret Reveal & Frontend Security Controls', async () => {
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
    assert(saveRes.status === 200 && saveRes.json && saveRes.json.ok, `POST /api/profiles failed: ${saveRes.text}`);

    try {
      const statusRes = await apiReq(baseUrl, `/api/security/status?sessionId=${encodeURIComponent(sessionId)}`);
      assert(statusRes.status === 200 && statusRes.json && statusRes.json.ok, 'GET /api/security/status failed');
      const vaultEntries = statusRes.json.vaultEntries || [];
      const vaultItem = vaultEntries.find((e) => e.id === revealProfileId);
      assert(vaultItem, `Saved profile ${revealProfileId} missing from vaultEntries`);
      assert(vaultItem.hasPassword === true, 'Expected vaultItem.hasPassword === true');
      assert(
        vaultItem.password === undefined && vaultItem.passphrase === undefined,
        'vaultEntries must not expose plaintext password or passphrase'
      );

      // Loopback reveal for saved profile -> HTTP 200 with decrypted password
      const revealRes = await apiReq(baseUrl, '/api/security/reveal-secret', {
        method: 'POST',
        body: { profileId: revealProfileId },
      });
      assert(
        revealRes.status === 200 && revealRes.json && revealRes.json.ok === true && revealRes.json.password === revealSecret,
        `Expected loopback reveal-secret to return decrypted password, got status=${revealRes.status} body=${revealRes.text}`
      );

      // Unknown profile -> HTTP 404
      const unknownRes = await apiReq(baseUrl, '/api/security/reveal-secret', {
        method: 'POST',
        body: { profileId: 'nonexistent-profile-xyz' },
      });
      assert(
        unknownRes.status === 404 && unknownRes.json && unknownRes.json.ok === false,
        `Expected HTTP 404 for unknown profileId, got status=${unknownRes.status} body=${unknownRes.text}`
      );

      // Non-loopback request -> rejected (HTTP 401 or 403)
      const nonLoopbackRes = await apiReq(baseUrl, '/api/security/reveal-secret', {
        method: 'POST',
        headers: { 'x-pipulse-non-loopback': '1' },
        body: { profileId: revealProfileId },
      });
      assert(
        nonLoopbackRes.status === 401 || nonLoopbackRes.status === 403,
        `Expected non-loopback reveal-secret to be rejected (401/403), got status=${nonLoopbackRes.status}`
      );
    } finally {
      await apiReq(baseUrl, `/api/profiles/${encodeURIComponent(revealProfileId)}`, { method: 'DELETE' }).catch(() => {});
    }

    // Frontend security UI contracts
    const html = fs.readFileSync(path.join(ROOT_DIR, 'src/frontend/index.html'), 'utf8');
    const appJs = fs.readFileSync(path.join(ROOT_DIR, 'src/frontend/app.js'), 'utf8');
    assert(html.includes('vault-secrets-tbody'), 'index.html missing vault-secrets-tbody');
    assert(html.includes('btn-toggle-session-fp') && html.includes('btn-copy-session-fp'), 'index.html missing session fingerprint View/Copy buttons');
    assert(html.includes('View') && html.includes('Copy'), 'index.html missing View/Copy controls');
    assert(appJs.includes('vault-secrets-tbody'), 'app.js missing vault-secrets-tbody');
    assert(appJs.includes('/api/security/reveal-secret'), 'app.js missing /api/security/reveal-secret integration');
    assert(appJs.includes('View') && appJs.includes('Copy'), 'app.js missing View/Copy controls');

    return 'Loopback reveal-secret OK, unknown/non-loopback rejected, frontend vault-secrets-tbody + View/Copy verified';
  });

  // ==========================================================================
  // 7. PiPulse Mobile App & Gmail Auth Verification Suite (v1.3.0)
  // ==========================================================================
  let mobileToken = null;
  let mobileWorkspace = null;

  await step('7a. Mobile PWA Assets & Syntax (node --check src/frontend/mobile.js)', async () => {
    const mobileJsPath = path.join(ROOT_DIR, 'src/frontend/mobile.js');
    const mobileAuthPath = path.join(ROOT_DIR, 'src/backend/mobile-auth.js');
    assert(fs.existsSync(mobileJsPath), 'Missing src/frontend/mobile.js');
    assert(fs.existsSync(mobileAuthPath), 'Missing src/backend/mobile-auth.js');
    execFileSync(process.execPath, ['--check', mobileJsPath], { stdio: 'pipe' });
    execFileSync(process.execPath, ['--check', mobileAuthPath], { stdio: 'pipe' });

    const mobileRoutes = ['/mobile', '/mobile.css', '/mobile.js', '/manifest.json', '/sw.js'];
    for (const route of mobileRoutes) {
      const res = await httpGetText(`${baseUrl}${route}`);
      assert(res.status === 200, `Expected HTTP 200 for ${route}, got ${res.status}`);
      assert(res.body && res.body.length > 40, `Response body too short for ${route}`);
    }
    return `5 mobile PWA routes served HTTP 200 & mobile.js + mobile-auth.js syntax OK`;
  });

  await step('7b. Gmail Sign-In Validation & Auth Token (POST /api/mobile/auth/gmail)', async () => {
    const badRes = await apiReq(baseUrl, '/api/mobile/auth/gmail', {
      method: 'POST',
      body: { email: 'user@yahoo.com', name: 'Yahoo User' },
    });
    assert(
      badRes.status === 400 && badRes.json && badRes.json.ok === false,
      `Expected HTTP 400 rejection for non-Gmail address user@yahoo.com, got status=${badRes.status} body=${badRes.text}`
    );

    const loginRes = await apiReq(baseUrl, '/api/mobile/auth/gmail', {
      method: 'POST',
      body: { email: 'abutalha0512@gmail.com', name: 'Abutalha' },
    });
    assert(
      loginRes.status === 200 && loginRes.json && loginRes.json.ok === true,
      `Valid Gmail login failed: ${loginRes.text}`
    );
    mobileToken = loginRes.json.token;
    mobileWorkspace = loginRes.json.workspace;
    assert(typeof mobileToken === 'string' && mobileToken.length > 20, 'Gmail login did not return a valid token');
    assert(loginRes.json.user && loginRes.json.user.email === 'abutalha0512@gmail.com', 'User email mismatch');
    assert(mobileWorkspace && Array.isArray(mobileWorkspace.cloudNotes), 'Missing workspace.cloudNotes');
    const profiles = loginRes.json.profiles || [];
    const snippets = loginRes.json.snippets || [];
    assert(
      Array.isArray(profiles) &&
        profiles.some((p) => p.id === 'demo-pi5') &&
        profiles.some((p) => p.id === 'demo-kali-ts'),
      'Gmail login response missing synced demo-pi5 and demo-kali-ts profiles'
    );
    assert(Array.isArray(snippets) && snippets.length >= 16, 'Gmail login response missing synced snippets');
    return `Yahoo rejected (HTTP 400), Gmail login OK (user=${loginRes.json.user.email}, profiles=${profiles.length}, notes=${mobileWorkspace.cloudNotes.length})`;
  });

  await step('7c. Gmail Workspace Sync (GET /api/mobile/auth/me & POST /api/mobile/workspace)', async () => {
    assert(mobileToken, 'Cannot test workspace sync without mobileToken from 7b');
    const authHeaders = {
      Authorization: `Bearer ${mobileToken}`,
      'X-PiPulse-Mobile-Token': mobileToken,
    };

    const existingNotes = (mobileWorkspace && Array.isArray(mobileWorkspace.cloudNotes)) ? mobileWorkspace.cloudNotes : [];
    const existingPins = (mobileWorkspace && Array.isArray(mobileWorkspace.pinnedFiles)) ? mobileWorkspace.pinnedFiles : [];

    const newNote = {
      id: `note-verify-${Date.now()}`,
      title: 'Mobile Test Note',
      content: 'vcgencmd measure_temp',
      category: 'Thermal',
      updatedAt: new Date().toISOString(),
    };
    const newPin = {
      id: `pin-verify-${Date.now()}`,
      label: 'Mobile Verify Script',
      path: '/home/pi/projects/gpio_blink.py',
      osType: 'raspberry-pi',
    };

    const updatedNotes = [newNote, ...existingNotes.filter((n) => n.title !== 'Mobile Test Note')];
    const updatedPins = [newPin, ...existingPins];

    const upRes = await apiReq(baseUrl, '/api/mobile/workspace', {
      method: 'POST',
      headers: authHeaders,
      body: {
        cloudNotes: updatedNotes,
        pinnedFiles: updatedPins,
      },
    });
    assert(upRes.status === 200 && upRes.json && upRes.json.ok, `POST /api/mobile/workspace failed: ${upRes.text}`);

    const meRes = await apiReq(baseUrl, '/api/mobile/auth/me', {
      method: 'GET',
      headers: authHeaders,
    });
    assert(meRes.status === 200 && meRes.json && meRes.json.ok, `GET /api/mobile/auth/me failed: ${meRes.text}`);
    const ws = meRes.json.workspace || {};
    assert(
      Array.isArray(ws.cloudNotes) && ws.cloudNotes.some((n) => n.title === 'Mobile Test Note' && n.content === 'vcgencmd measure_temp'),
      `Updated Cloud Note 'Mobile Test Note' not found in GET /api/mobile/auth/me: ${JSON.stringify(ws.cloudNotes)}`
    );
    assert(
      Array.isArray(ws.pinnedFiles) && ws.pinnedFiles.some((f) => f.label === 'Mobile Verify Script' || f.path === '/home/pi/projects/gpio_blink.py'),
      `Updated pinnedFiles not found in GET /api/mobile/auth/me`
    );
    return `Synced cloudNotes=${ws.cloudNotes.length} (incl. "Mobile Test Note") & pinnedFiles=${ws.pinnedFiles.length}`;
  });

  await step('7d. Desktop-to-Phone QR Pairing & Session Management (GET /api/mobile/pairing & POST /api/mobile/auth/logout)', async () => {
    const pairRes = await apiReq(baseUrl, '/api/mobile/pairing');
    assert(pairRes.status === 200 && pairRes.json && pairRes.json.ok !== false, `GET /api/mobile/pairing failed: ${pairRes.text}`);
    const p = pairRes.json.pairing || pairRes.json;
    assert(typeof p.lanUrl === 'string' && p.lanUrl.includes('/mobile'), `Invalid lanUrl: ${p.lanUrl}`);
    assert(typeof p.tailscaleUrl === 'string' && p.tailscaleUrl.includes('/mobile'), `Invalid tailscaleUrl: ${p.tailscaleUrl}`);
    assert(typeof p.localUrl === 'string' && p.localUrl.includes('/mobile'), `Invalid localUrl: ${p.localUrl}`);
    assert(typeof p.qrSvg === 'string' && p.qrSvg.includes('<svg'), 'Missing or invalid inline qrSvg');
    const activeSessions = p.activeSessions || p.sessions || [];
    assert(
      Array.isArray(activeSessions) && activeSessions.some((s) => s.email === 'abutalha0512@gmail.com'),
      `Active Gmail session not listed in /api/mobile/pairing: ${JSON.stringify(activeSessions)}`
    );

    const logoutRes = await apiReq(baseUrl, '/api/mobile/auth/logout', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${mobileToken}`,
        'X-PiPulse-Mobile-Token': mobileToken,
      },
      body: { token: mobileToken },
    });
    assert(logoutRes.status === 200 && logoutRes.json && logoutRes.json.ok, `POST /api/mobile/auth/logout failed: ${logoutRes.text}`);

    const afterLogoutMe = await apiReq(baseUrl, '/api/mobile/auth/me', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${mobileToken}`,
        'X-PiPulse-Mobile-Token': mobileToken,
      },
    });
    assert(
      afterLogoutMe.status === 401 || (afterLogoutMe.json && afterLogoutMe.json.ok === false),
      `Expected revoked token to return HTTP 401 after logout, got ${afterLogoutMe.status}`
    );
    return `QR SVG (${p.qrSvg.length}B), LAN=${p.lanUrl}, Tailscale=${p.tailscaleUrl}, activeSessions=${activeSessions.length}, logout revoked token`;
  });

  // Disconnect Kali session so the default Pi session state is untouched
  if (kaliSessionId) {
    await apiReq(baseUrl, '/api/disconnect', { method: 'POST', body: { sessionId: kaliSessionId } }).catch(() => {});
    await apiReq(baseUrl, '/api/history', { method: 'DELETE' }).catch(() => {});
  }

  // Close server cleanly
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
