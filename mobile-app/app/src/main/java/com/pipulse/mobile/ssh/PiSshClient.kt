package com.pipulse.mobile.ssh

import com.jcraft.jsch.ChannelExec
import com.jcraft.jsch.ChannelSftp
import com.jcraft.jsch.ChannelShell
import com.jcraft.jsch.JSch
import com.jcraft.jsch.Session
import com.jcraft.jsch.UserInfo
import com.pipulse.mobile.model.DeviceVitals
import com.pipulse.mobile.model.ExecResult
import com.pipulse.mobile.model.GpioPinState
import com.pipulse.mobile.model.RemoteFileEntry
import com.pipulse.mobile.model.SystemServiceItem
import com.pipulse.mobile.model.TailscalePeer
import com.pipulse.mobile.model.TailscaleStatusInfo
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.util.Properties

class PiSshClient(
  private val knownHostsFile: File,
) {
  private val sessionMutex = Mutex()
  private val sftpMutex = Mutex()
  private val jsch = JSch()

  @Volatile
  private var session: Session? = null
  @Volatile
  private var activePassword: String = ""
  @Volatile
  private var shellChannel: ChannelShell? = null
  @Volatile
  private var shellWriter: OutputStream? = null
  @Volatile
  private var shellReaderJob: Job? = null

  val isConnected: Boolean
    get() = session?.isConnected == true

  val isShellOpen: Boolean
    get() = shellChannel?.isConnected == true

  suspend fun connect(
    host: String,
    port: Int = 22,
    username: String,
    password: String = "",
    privateKeyPem: String = "",
    keyPassphrase: String = "",
  ): String? = withContext(Dispatchers.IO) {
    sessionMutex.withLock {
      disconnectInternal()

      knownHostsFile.parentFile?.mkdirs()
      if (!knownHostsFile.exists()) {
        knownHostsFile.createNewFile()
      }
      jsch.removeAllIdentity()
      jsch.setKnownHosts(knownHostsFile.absolutePath)

      val trimmedKey = privateKeyPem.trim()
      if (trimmedKey.isNotEmpty()) {
        val passBytes = keyPassphrase.takeIf { it.isNotEmpty() }?.toByteArray(Charsets.UTF_8)
        jsch.addIdentity("pipulse-inline-key", trimmedKey.toByteArray(Charsets.UTF_8), null, passBytes)
      }

      val newSession = jsch.getSession(username.trim(), host.trim(), port.coerceIn(1, 65535))
      if (password.isNotEmpty()) {
        newSession.setPassword(password)
      }

      val config = Properties().apply {
        put("StrictHostKeyChecking", "ask")
        put(
          "PreferredAuthentications",
          if (trimmedKey.isNotEmpty()) "publickey,keyboard-interactive,password"
          else "password,keyboard-interactive,publickey",
        )
      }
      newSession.setConfig(config)
      newSession.userInfo = object : UserInfo {
        override fun getPassphrase(): String? = keyPassphrase.ifEmpty { null }
        override fun getPassword(): String? = password.ifEmpty { null }
        override fun promptPassword(message: String?): Boolean = password.isNotEmpty()
        override fun promptPassphrase(message: String?): Boolean = keyPassphrase.isNotEmpty()
        override fun promptYesNo(message: String?): Boolean {
          val msg = message.orEmpty()
          // Reject changed host keys (MITM protection); trust unknown keys on first use (TOFU).
          if (msg.contains("CHANGED", ignoreCase = true) || msg.contains("offending", ignoreCase = true)) {
            return false
          }
          return true
        }
        override fun showMessage(message: String?) = Unit
      }

      newSession.serverAliveInterval = 15_000
      newSession.setServerAliveCountMax(3)
      newSession.connect(10_000)

      session = newSession
      activePassword = password
      runCatching { newSession.hostKey?.getFingerPrint(jsch) }.getOrNull()
    }
  }

  suspend fun disconnect() = withContext(Dispatchers.IO) {
    sessionMutex.withLock {
      disconnectInternal()
    }
  }

  private fun disconnectInternal() {
    closeShellInternal()
    activePassword = ""
    runCatching { session?.disconnect() }
    session = null
  }

  suspend fun exec(command: String, timeoutMs: Long = 20_000L, stdinData: String? = null): ExecResult = withContext(Dispatchers.IO) {
    val activeSession = requireSession()
    val started = System.currentTimeMillis()
    val channel = activeSession.openChannel("exec") as ChannelExec
    try {
      channel.setCommand(command)
      val outStream = if (stdinData != null) channel.outputStream else null
      if (stdinData == null) {
        channel.inputStream = null
      }
      val stdoutStream = channel.inputStream
      val stderrStream = channel.errStream
      channel.connect(8_000)

      if (stdinData != null && outStream != null) {
        outStream.write(stdinData.toByteArray(Charsets.UTF_8))
        outStream.flush()
        outStream.close()
      }

      coroutineScope {
        val stderrDeferred = async(Dispatchers.IO) {
          stderrStream.readBytes().toString(Charsets.UTF_8)
        }
        val stdoutDeferred = async(Dispatchers.IO) {
          stdoutStream.readBytes().toString(Charsets.UTF_8)
        }

        val deadline = System.currentTimeMillis() + timeoutMs
        while (!channel.isClosed && System.currentTimeMillis() < deadline) {
          delay(40)
        }
        if (!channel.isClosed) {
          channel.disconnect()
        }

        val stdout = stdoutDeferred.await()
        val stderr = stderrDeferred.await()
        val exitCode = channel.exitStatus
        ExecResult(
          stdout = stdout,
          stderr = stderr,
          exitCode = exitCode,
          durationMs = System.currentTimeMillis() - started,
        )
      }
    } finally {
      runCatching { channel.disconnect() }
    }
  }

  private suspend fun execSudo(rawCommand: String, timeoutMs: Long = 20_000L): ExecResult {
    val escaped = rawCommand.replace("'", "'\\''")
    val noPass = exec("sudo -n sh -c '$escaped' 2>&1", timeoutMs = timeoutMs)
    if (noPass.exitCode == 0) return noPass
    val combined = (noPass.stdout + " " + noPass.stderr).lowercase()
    val needsPass = combined.contains("password") || combined.contains("terminal") || combined.contains("askpass")
    val pw = activePassword
    if (needsPass && pw.isNotEmpty()) {
      return exec("sudo -S -p '' sh -c '$escaped' 2>&1", timeoutMs = timeoutMs, stdinData = "$pw\n")
    }
    return noPass
  }

  suspend fun openShell(
    scope: CoroutineScope,
    cols: Int = 80,
    rows: Int = 24,
    onOutput: (String) -> Unit,
    onClosed: (String?) -> Unit,
  ) = withContext(Dispatchers.IO) {
    val activeSession = requireSession()
    closeShellInternal()

    val channel = activeSession.openChannel("shell") as ChannelShell
    channel.setPty(true)
    channel.setPtyType("xterm", cols, rows, cols * 8, rows * 16)
    val inStream = channel.inputStream
    val outStream = channel.outputStream
    channel.connect(8_000)

    shellChannel = channel
    shellWriter = outStream

    shellReaderJob = scope.launch(Dispatchers.IO) {
      val buffer = ByteArray(4096)
      var closeReason: String? = null
      try {
        while (isActive && channel.isConnected) {
          val read = inStream.read(buffer)
          if (read == -1) break
          if (read > 0) {
            val rawChunk = String(buffer, 0, read, Charsets.UTF_8)
            val cleaned = cleanAnsiOutput(rawChunk)
            if (cleaned.isNotEmpty()) {
              onOutput(cleaned)
            }
          }
        }
      } catch (t: Throwable) {
        if (channel.isConnected) {
          closeReason = t.message
        }
      } finally {
        onClosed(closeReason)
      }
    }
  }

  suspend fun sendShellInput(text: String) = withContext(Dispatchers.IO) {
    val writer = shellWriter ?: return@withContext
    writer.write(text.toByteArray(Charsets.UTF_8))
    writer.flush()
  }

  suspend fun closeShell() = withContext(Dispatchers.IO) {
    closeShellInternal()
  }

  private fun closeShellInternal() {
    runCatching { shellReaderJob?.cancel() }
    shellReaderJob = null
    runCatching { shellWriter?.close() }
    shellWriter = null
    runCatching { shellChannel?.disconnect() }
    shellChannel = null
  }

  suspend fun resolveHome(): String = withSftp { sftp ->
    runCatching { sftp.home }.getOrNull()?.takeIf { it.isNotBlank() } ?: sftp.pwd()
  }

  suspend fun listDir(path: String): List<RemoteFileEntry> = withSftp { sftp ->
    val target = if (path.isBlank() || path == "~") sftp.home else path
    val entries = sftp.ls(target)
    buildList {
      for (entry in entries) {
        val name = entry.filename
        if (name == "." || name == "..") continue
        val attrs = entry.attrs
        val childPath = if (target == "/") "/$name" else "${target.trimEnd('/')}/$name"
        add(
          RemoteFileEntry(
            name = name,
            fullPath = childPath,
            isDirectory = attrs.isDir,
            isSymlink = attrs.isLink,
            sizeBytes = attrs.size,
            modifiedEpochSec = attrs.mTime.toLong(),
            permissions = attrs.permissionsString,
          )
        )
      }
    }.sortedWith(compareByDescending<RemoteFileEntry> { it.isDirectory }.thenBy { it.name.lowercase() })
  }

  suspend fun uploadStream(remotePath: String, inputStream: InputStream) = withSftp { sftp ->
    sftp.put(inputStream, remotePath, ChannelSftp.OVERWRITE)
  }

  suspend fun downloadStream(remotePath: String, outputStream: OutputStream) = withSftp { sftp ->
    sftp.get(remotePath, outputStream)
  }

  suspend fun mkdir(path: String) = withSftp { sftp ->
    sftp.mkdir(path)
  }

  suspend fun delete(path: String, isDirectory: Boolean) = withSftp { sftp ->
    if (isDirectory) {
      deleteDirectoryRecursive(sftp, path)
    } else {
      sftp.rm(path)
    }
  }

  private fun deleteDirectoryRecursive(sftp: ChannelSftp, dirPath: String) {
    val entries = sftp.ls(dirPath)
    for (entry in entries) {
      if (entry.filename == "." || entry.filename == "..") continue
      val childPath = "${dirPath.trimEnd('/')}/${entry.filename}"
      if (entry.attrs.isDir && !entry.attrs.isLink) {
        deleteDirectoryRecursive(sftp, childPath)
      } else {
        sftp.rm(childPath)
      }
    }
    sftp.rmdir(dirPath)
  }

  suspend fun readText(path: String, maxBytes: Int = 512 * 1024): String = withSftp { sftp ->
    val attrs = sftp.stat(path)
    if (attrs.size > maxBytes) {
      throw IllegalStateException("File is ${(attrs.size / 1024)} KB (viewer limit is ${maxBytes / 1024} KB). Use Download instead.")
    }
    val out = ByteArrayOutputStream()
    sftp.get(path, out)
    out.toString(Charsets.UTF_8.name())
  }

  suspend fun writeText(path: String, content: String) = withSftp { sftp ->
    val bytes = content.toByteArray(Charsets.UTF_8)
    sftp.put(ByteArrayInputStream(bytes), path, ChannelSftp.OVERWRITE)
  }

  suspend fun fetchVitals(): DeviceVitals {
    val script = """
      H=${'$'}(hostname 2>/dev/null || echo unknown)
      K=${'$'}(uname -r 2>/dev/null || echo linux)
      T=${'$'}(cat /sys/class/thermal/thermal_zone0/temp 2>/dev/null || echo "")
      if [ -z "${'$'}T" ] && command -v vcgencmd >/dev/null 2>&1; then
        T=${'$'}(vcgencmd measure_temp 2>/dev/null | tr -dc '0-9.')
      fi
      U=${'$'}(uptime -p 2>/dev/null || uptime 2>/dev/null | sed 's/.*up //' | cut -d',' -f1)
      D=${'$'}(df -P / 2>/dev/null | awk 'NR==2 {gsub("%","",${'$'}5); print ${'$'}5}')
      M=${'$'}(free -m 2>/dev/null | awk 'NR==2 {print ${'$'}3 "|" ${'$'}2}')
      TS=${'$'}(tailscale ip -4 2>/dev/null | head -n1)
      S1=${'$'}(awk '/^cpu /{print ${'$'}2+${'$'}3+${'$'}4+${'$'}6+${'$'}7+${'$'}8, ${'$'}5}' /proc/stat 2>/dev/null)
      sleep 0.25 2>/dev/null || sleep 1
      S2=${'$'}(awk '/^cpu /{print ${'$'}2+${'$'}3+${'$'}4+${'$'}6+${'$'}7+${'$'}8, ${'$'}5}' /proc/stat 2>/dev/null)
      CPU=${'$'}(awk -v a="${'$'}S1" -v b="${'$'}S2" 'BEGIN{split(a,x);split(b,y);da=(x[1]+x[2]);db=(y[1]+y[2]);dt=db-da;di=y[2]-x[2];if(dt>0) printf "%d", (100*(dt-di))/dt; else print 0}')
      printf 'H=%s\nK=%s\nT=%s\nU=%s\nD=%s\nM=%s\nTS=%s\nCPU=%s\n' "${'$'}H" "${'$'}K" "${'$'}T" "${'$'}U" "${'$'}D" "${'$'}M" "${'$'}TS" "${'$'}CPU"
    """.trimIndent()
    val res = exec(script, timeoutMs = 12_000L)
    val map = res.stdout.lines()
      .mapNotNull { line ->
        val idx = line.indexOf('=')
        if (idx > 0) line.substring(0, idx).trim() to line.substring(idx + 1).trim() else null
      }.toMap()

    val tempRaw = map["T"].orEmpty().toDoubleOrNull()
    val tempCelsius = when {
      tempRaw == null -> null
      tempRaw > 200.0 -> tempRaw / 1000.0
      else -> tempRaw
    }
    val memParts = map["M"].orEmpty().split('|')
    val ramUsed = memParts.getOrNull(0)?.toIntOrNull() ?: 0
    val ramTotal = memParts.getOrNull(1)?.toIntOrNull() ?: 0

    return DeviceVitals(
      hostname = map["H"]?.ifEmpty { "pi" } ?: "pi",
      cpuPercent = (map["CPU"]?.toIntOrNull() ?: 0).coerceIn(0, 100),
      tempCelsius = tempCelsius,
      ramUsedMb = ramUsed,
      ramTotalMb = ramTotal,
      diskPercent = (map["D"]?.toIntOrNull() ?: 0).coerceIn(0, 100),
      uptime = map["U"]?.ifEmpty { "—" } ?: "—",
      tailscaleIp = map["TS"]?.ifEmpty { null },
      kernel = map["K"]?.ifEmpty { "—" } ?: "—",
    )
  }

  suspend fun fetchServices(): List<SystemServiceItem> {
    val cmd = "systemctl list-units --type=service --all --no-pager --plain --no-legend 2>/dev/null | head -n 80"
    val res = exec(cmd, timeoutMs = 12_000L)
    if (res.exitCode != 0 && res.stdout.isBlank()) {
      throw IllegalStateException(res.stderr.ifBlank { "systemctl unavailable on this host" })
    }
    return res.stdout.lines()
      .map { it.trim() }
      .filter { it.isNotEmpty() }
      .mapNotNull { line ->
        val parts = line.split(Regex("\\s+"), limit = 5)
        if (parts.size < 4) return@mapNotNull null
        SystemServiceItem(
          unit = parts[0],
          activeState = parts[2],
          subState = parts[3],
          description = parts.getOrElse(4) { "" },
        )
      }
  }

  suspend fun controlService(unit: String, action: String): ExecResult {
    val safeUnit = unit.trim()
    require(SAFE_UNIT_REGEX.matches(safeUnit)) { "Invalid service unit name" }
    require(action in setOf("start", "stop", "restart")) { "Unsupported service action" }
    return execSudo("systemctl $action '$safeUnit'")
  }

  suspend fun fetchServiceLogs(unit: String): String {
    val safeUnit = unit.trim()
    require(SAFE_UNIT_REGEX.matches(safeUnit)) { "Invalid service unit name" }
    val res = exec("journalctl -u '$safeUnit' -n 50 --no-pager 2>&1")
    return res.stdout.ifBlank { res.stderr }.ifBlank { "No recent journal logs." }
  }

  suspend fun fetchNetworkAndTailscale(): Pair<TailscaleStatusInfo?, String> {
    val tsRes = exec("tailscale status --json 2>/dev/null")
    val ipRes = exec("ip -br addr 2>/dev/null || ifconfig 2>/dev/null | head -n 40")
    val tsInfo = runCatching {
      val raw = tsRes.stdout.trim()
      if (!raw.startsWith("{")) return@runCatching null
      val root = JSONObject(raw)
      val self = root.optJSONObject("Self")
      val selfName = self?.optString("HostName", "")?.ifEmpty { self.optString("DNSName", "").trimEnd('.') } ?: "this-device"
      val selfIps = self?.optJSONArray("TailscaleIPs")
      val selfIp = if (selfIps != null && selfIps.length() > 0) selfIps.getString(0) else "—"
      val backendState = root.optString("BackendState", "Unknown")

      val peersList = mutableListOf<TailscalePeer>()
      val peerObj = root.optJSONObject("Peer")
      if (peerObj != null) {
        val keys = peerObj.keys()
        while (keys.hasNext()) {
          val k = keys.next()
          val p = peerObj.getJSONObject(k)
          val pName = p.optString("HostName", "").ifEmpty { p.optString("DNSName", "").trimEnd('.') }
          val pIps = p.optJSONArray("TailscaleIPs")
          val pIp = if (pIps != null && pIps.length() > 0) pIps.getString(0) else ""
          peersList.add(
            TailscalePeer(
              name = pName,
              ip = pIp,
              os = p.optString("OS", "linux"),
              online = p.optBoolean("Online", false),
            )
          )
        }
      }
      TailscaleStatusInfo(
        selfName = selfName,
        selfIp = selfIp,
        backendState = backendState,
        peers = peersList.sortedByDescending { it.online },
      )
    }.getOrNull()

    return tsInfo to ipRes.stdout.trim()
  }

  suspend fun pingHost(targetIp: String): ExecResult {
    val clean = targetIp.trim()
    require(SAFE_HOST_REGEX.matches(clean)) { "Invalid host or IP" }
    return exec("ping -c 2 -W 2 '$clean' 2>&1", timeoutMs = 10_000L)
  }

  suspend fun fetchGpioPins(): Pair<String, List<GpioPinState>> {
    val res = exec(
      """
      if command -v pinctrl >/dev/null 2>&1; then
        echo "TOOL=pinctrl"
        pinctrl get 0-27 2>&1
      elif command -v raspi-gpio >/dev/null 2>&1; then
        echo "TOOL=raspi-gpio"
        raspi-gpio get 0-27 2>&1
      else
        echo "TOOL=none"
      fi
      """.trimIndent(),
      timeoutMs = 10_000L,
    )
    val lines = res.stdout.lines()
    val tool = lines.firstOrNull { it.startsWith("TOOL=") }?.substringAfter("TOOL=")?.trim() ?: "none"
    if (tool == "none") return "none" to emptyList()

    val pins = lines.drop(1).mapNotNull { line -> parseGpioLine(line) }
    return tool to pins
  }

  suspend fun setGpioLevel(pin: Int, high: Boolean, tool: String): ExecResult {
    require(pin in 0..53) { "GPIO pin out of range" }
    val lvl = if (high) "dh" else "dl"
    val raw = when (tool) {
      "pinctrl" -> "pinctrl set $pin op $lvl"
      "raspi-gpio" -> "raspi-gpio set $pin op $lvl"
      else -> return ExecResult("", "GPIO tool unavailable", 1, 0L)
    }
    val direct = exec("$raw 2>&1")
    if (direct.exitCode == 0) return direct
    return execSudo(raw)
  }

  private suspend fun <T> withSftp(block: (ChannelSftp) -> T): T = withContext(Dispatchers.IO) {
    sftpMutex.withLock {
      val activeSession = requireSession()
      val sftp = activeSession.openChannel("sftp") as ChannelSftp
      try {
        sftp.connect(8_000)
        block(sftp)
      } finally {
        runCatching { sftp.disconnect() }
      }
    }
  }

  private fun requireSession(): Session {
    val active = session
    if (active == null || !active.isConnected) {
      throw IllegalStateException("Not connected to SSH host.")
    }
    return active
  }

  companion object {
    private val SAFE_UNIT_REGEX = Regex("^[a-zA-Z0-9@_.:-]+$")
    private val SAFE_HOST_REGEX = Regex("^[a-zA-Z0-9.:-]+$")
    private val ANSI_CSI_REGEX = Regex("\u001B\\[[0-9;?]*[ -/]*[@-~]")
    private val ANSI_OSC_REGEX = Regex("\u001B\\][^\u0007\u001B]*(?:\u0007|\u001B\\\\)")
    private val ANSI_SINGLE_REGEX = Regex("\u001B[@-Z\\\\-_]")
    private val PINCTRL_REGEX = Regex("^(\\d+):\\s+(\\S+)\\s+(?:(\\S+)\\s+)?\\|\\s+(\\w+)\\s+//.*?=\\s*(.*)$")
    private val RASPI_GPIO_REGEX = Regex("^GPIO\\s+(\\d+):\\s+level=(\\d+)\\s+(?:fsel=\\d+\\s+)?func=(\\S+)(?:\\s+pull=(\\S+))?.*$")

    fun cleanAnsiOutput(raw: String): String {
      return raw
        .replace(ANSI_OSC_REGEX, "")
        .replace(ANSI_CSI_REGEX, "")
        .replace(ANSI_SINGLE_REGEX, "")
        .replace("\r\n", "\n")
        .replace("\r", "")
        .replace("\u0007", "")
    }

    fun parseGpioLine(raw: String): GpioPinState? {
      val line = raw.trim()
      PINCTRL_REGEX.matchEntire(line)?.let { m ->
        val pin = m.groupValues[1].toIntOrNull() ?: return null
        val mode = m.groupValues[2]
        val pull = m.groupValues[3].ifEmpty { "--" }
        val level = if (m.groupValues[4].equals("hi", ignoreCase = true)) "HIGH" else "LOW"
        val func = m.groupValues[5].trim()
        return GpioPinState(pin = pin, mode = mode, level = level, funcName = func, pull = pull)
      }
      RASPI_GPIO_REGEX.matchEntire(line)?.let { m ->
        val pin = m.groupValues[1].toIntOrNull() ?: return null
        val level = if (m.groupValues[2] == "1") "HIGH" else "LOW"
        val func = m.groupValues[3]
        val pull = m.groupValues[4].ifEmpty { "--" }
        val mode = if (func.equals("OUTPUT", ignoreCase = true)) "op" else "ip"
        return GpioPinState(pin = pin, mode = mode, level = level, funcName = func, pull = pull)
      }
      return null
    }
  }
}
