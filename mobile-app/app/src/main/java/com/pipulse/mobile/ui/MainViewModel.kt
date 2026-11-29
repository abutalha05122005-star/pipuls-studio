package com.pipulse.mobile.ui

import android.app.Application
import android.content.ContentValues
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.pipulse.mobile.data.GmailVaultStore
import com.pipulse.mobile.data.SignInResult
import com.pipulse.mobile.model.AuthType
import com.pipulse.mobile.model.CloudNote
import com.pipulse.mobile.model.ConnectionState
import com.pipulse.mobile.model.DeviceVitals
import com.pipulse.mobile.model.GmailProfileSummary
import com.pipulse.mobile.model.GmailWorkspace
import com.pipulse.mobile.model.GpioPinState
import com.pipulse.mobile.model.MainTab
import com.pipulse.mobile.model.QuickCommand
import com.pipulse.mobile.model.RemoteFileEntry
import com.pipulse.mobile.model.SavedDevice
import com.pipulse.mobile.model.SystemServiceItem
import com.pipulse.mobile.model.TailscaleStatusInfo
import com.pipulse.mobile.ssh.PiSshClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID

data class PiPulseUiState(
  val workspace: GmailWorkspace? = null,
  val savedAccounts: List<GmailProfileSummary> = emptyList(),
  val deviceGoogleAccounts: List<String> = emptyList(),
  val authError: String? = null,
  val pinRequiredForEmail: String? = null,

  val selectedTab: MainTab = MainTab.DEVICES,
  val connectionState: ConnectionState = ConnectionState.Disconnected,
  val vitals: DeviceVitals? = null,
  val vitalsLoading: Boolean = false,

  val terminalOutput: String = "",
  val isShellOpen: Boolean = false,

  val remotePath: String = "~",
  val remoteFiles: List<RemoteFileEntry> = emptyList(),
  val filesLoading: Boolean = false,
  val transferStatus: String? = null,
  val editingFile: Pair<RemoteFileEntry, String>? = null,

  val services: List<SystemServiceItem> = emptyList(),
  val servicesLoading: Boolean = false,
  val serviceLogsModal: Pair<String, String>? = null,

  val tailscaleInfo: TailscaleStatusInfo? = null,
  val networkInterfaces: String = "",
  val networkLoading: Boolean = false,
  val pingOutput: String? = null,

  val gpioTool: String = "none",
  val gpioPins: List<GpioPinState> = emptyList(),
  val gpioLoading: Boolean = false,

  val snackbarMessage: String? = null,
)

class MainViewModel(application: Application) : AndroidViewModel(application) {
  private val vaultStore = GmailVaultStore(application)
  private val sshClient = PiSshClient(File(application.filesDir, "ssh_known_hosts"))

  private val _ui = MutableStateFlow(PiPulseUiState())
  val ui: StateFlow<PiPulseUiState> = _ui.asStateFlow()

  init {
    refreshAccountsAndRestoreSession()
  }

  private fun refreshAccountsAndRestoreSession() {
    val ctx = getApplication<Application>()
    val deviceGoogle = GmailVaultStore.listDeviceGoogleAccounts(ctx)
    val saved = vaultStore.getSavedAccounts()
    val restored = vaultStore.restoreActiveSession()
    _ui.update {
      it.copy(
        workspace = restored,
        savedAccounts = saved,
        deviceGoogleAccounts = deviceGoogle,
      )
    }
  }

  fun refreshDeviceGoogleAccounts() {
    val deviceGoogle = GmailVaultStore.listDeviceGoogleAccounts(getApplication())
    _ui.update { it.copy(deviceGoogleAccounts = deviceGoogle) }
  }

  fun clearAuthError() {
    _ui.update { it.copy(authError = null) }
  }

  fun consumeSnackbar() {
    _ui.update { it.copy(snackbarMessage = null) }
  }

  fun selectTab(tab: MainTab) {
    _ui.update { it.copy(selectedTab = tab) }
    val connected = _ui.value.connectionState is ConnectionState.Connected
    if (!connected) return
    when (tab) {
      MainTab.TERMINAL -> ensureShellOpen()
      MainTab.FILES -> if (_ui.value.remoteFiles.isEmpty()) loadDirectory(_ui.value.remotePath)
      MainTab.CONTROL -> {
        if (_ui.value.services.isEmpty()) loadServices()
      }
      MainTab.DEVICES -> Unit
    }
  }

  fun signInWithGmail(email: String, displayName: String, pin: String) {
    when (val result = vaultStore.signIn(email, displayName, pin)) {
      is SignInResult.Success -> {
        _ui.update {
          it.copy(
            workspace = result.workspace,
            savedAccounts = vaultStore.getSavedAccounts(),
            authError = null,
            pinRequiredForEmail = null,
          )
        }
      }
      is SignInResult.PinRequired -> {
        _ui.update {
          it.copy(
            pinRequiredForEmail = result.account.email,
            authError = "Enter your Vault PIN to unlock ${result.account.email}.",
          )
        }
      }
      is SignInResult.Error -> {
        _ui.update { it.copy(authError = result.message) }
      }
    }
  }

  fun signOutOrLock() {
    viewModelScope.launch {
      sshClient.disconnect()
      vaultStore.lockOrSignOut()
      _ui.value = PiPulseUiState(
        workspace = null,
        savedAccounts = vaultStore.getSavedAccounts(),
        deviceGoogleAccounts = GmailVaultStore.listDeviceGoogleAccounts(getApplication()),
      )
    }
  }

  fun deleteSavedGmailAccount(email: String) {
    vaultStore.deleteAccountVault(email)
    _ui.update {
      it.copy(
        savedAccounts = vaultStore.getSavedAccounts(),
        authError = null,
        pinRequiredForEmail = null,
      )
    }
  }

  fun updateVaultPin(newPin: String) {
    val ws = _ui.value.workspace ?: return
    vaultStore.updateVaultPin(ws, newPin)
      .onSuccess { updated ->
        _ui.update {
          it.copy(
            workspace = updated,
            savedAccounts = vaultStore.getSavedAccounts(),
            snackbarMessage = if (newPin.isBlank()) "Vault PIN removed" else "Vault PIN updated",
          )
        }
      }
      .onFailure { err ->
        _ui.update { it.copy(snackbarMessage = err.message ?: "Invalid PIN") }
      }
  }

  // --- Devices ---

  fun saveDevice(
    existingId: String?,
    name: String,
    host: String,
    port: Int,
    username: String,
    password: String,
    privateKeyPem: String,
    keyPassphrase: String,
    authType: AuthType,
  ) {
    val ws = _ui.value.workspace ?: return
    val existing = existingId?.let { id -> ws.devices.firstOrNull { it.id == id } }
    val resolvedPassword = if (password.isNotEmpty()) password else existing?.password.orEmpty()
    val resolvedKey = if (privateKeyPem.isNotBlank()) privateKeyPem else existing?.privateKeyPem.orEmpty()
    val resolvedPassphrase = if (keyPassphrase.isNotEmpty()) keyPassphrase else existing?.keyPassphrase.orEmpty()

    val newDevice = SavedDevice(
      id = existingId ?: "dev-${UUID.randomUUID().toString().take(8)}",
      name = name.trim().ifEmpty { host.trim() },
      host = host.trim(),
      port = port.coerceIn(1, 65535),
      username = username.trim(),
      password = resolvedPassword,
      privateKeyPem = resolvedKey,
      keyPassphrase = resolvedPassphrase,
      authType = authType,
      lastConnectedAt = existing?.lastConnectedAt ?: 0L,
    )

    val updatedDevices = if (existing != null) {
      ws.devices.map { if (it.id == existingId) newDevice else it }
    } else {
      listOf(newDevice) + ws.devices
    }
    persistWorkspace(ws.copy(devices = updatedDevices))
    _ui.update { it.copy(snackbarMessage = "Saved ${newDevice.name}") }
  }

  fun deleteDevice(deviceId: String) {
    val ws = _ui.value.workspace ?: return
    val currentConn = _ui.value.connectionState
    if (currentConn is ConnectionState.Connected && currentConn.device.id == deviceId) {
      disconnect()
    }
    persistWorkspace(ws.copy(devices = ws.devices.filterNot { it.id == deviceId }))
  }

  fun connectToDevice(device: SavedDevice) {
    viewModelScope.launch {
      _ui.update {
        it.copy(
          connectionState = ConnectionState.Connecting(device),
          vitals = null,
          terminalOutput = "",
          isShellOpen = false,
          remoteFiles = emptyList(),
          services = emptyList(),
          tailscaleInfo = null,
          gpioPins = emptyList(),
        )
      }
      runCatching {
        val fingerprint = sshClient.connect(
          host = device.host,
          port = device.port,
          username = device.username,
          password = if (device.authType == AuthType.PASSWORD) device.password else "",
          privateKeyPem = if (device.authType == AuthType.KEY) device.privateKeyPem else "",
          keyPassphrase = if (device.authType == AuthType.KEY) device.keyPassphrase else "",
        )
        val home = runCatching { sshClient.resolveHome() }.getOrDefault("/home/${device.username}")
        fingerprint to home
      }.onSuccess { (fingerprint, home) ->
        val ws = _ui.value.workspace
        if (ws != null) {
          val now = System.currentTimeMillis()
          val updatedDevices = ws.devices.map {
            if (it.id == device.id) it.copy(lastConnectedAt = now) else it
          }
          persistWorkspace(ws.copy(devices = updatedDevices))
        }
        _ui.update {
          it.copy(
            connectionState = ConnectionState.Connected(device, fingerprint),
            remotePath = home,
            snackbarMessage = "Connected to ${device.username}@${device.host}",
          )
        }
        refreshVitals()
      }.onFailure { err ->
        val msg = err.message ?: "SSH connection failed"
        _ui.update {
          it.copy(
            connectionState = ConnectionState.Failed(device, msg),
            snackbarMessage = msg,
          )
        }
      }
    }
  }

  fun disconnect() {
    viewModelScope.launch {
      sshClient.disconnect()
      _ui.update {
        it.copy(
          connectionState = ConnectionState.Disconnected,
          vitals = null,
          isShellOpen = false,
          remoteFiles = emptyList(),
          services = emptyList(),
          tailscaleInfo = null,
          gpioPins = emptyList(),
          snackbarMessage = "Disconnected",
        )
      }
    }
  }

  fun refreshVitals() {
    if (!sshClient.isConnected) return
    viewModelScope.launch {
      _ui.update { it.copy(vitalsLoading = true) }
      runCatching { sshClient.fetchVitals() }
        .onSuccess { v -> _ui.update { it.copy(vitals = v, vitalsLoading = false) } }
        .onFailure { _ui.update { it.copy(vitalsLoading = false) } }
    }
  }

  // --- Cloud Notes & Quick Commands ---

  fun saveNote(noteId: String?, title: String, body: String) {
    val ws = _ui.value.workspace ?: return
    val cleanTitle = title.trim().ifEmpty { "Untitled Note" }
    val now = System.currentTimeMillis()
    val updated = if (noteId != null) {
      ws.notes.map { if (it.id == noteId) it.copy(title = cleanTitle, body = body, updatedAt = now) else it }
    } else {
      listOf(CloudNote("note-${UUID.randomUUID().toString().take(8)}", cleanTitle, body, now)) + ws.notes
    }
    persistWorkspace(ws.copy(notes = updated))
  }

  fun deleteNote(noteId: String) {
    val ws = _ui.value.workspace ?: return
    persistWorkspace(ws.copy(notes = ws.notes.filterNot { it.id == noteId }))
  }

  fun addQuickCommand(label: String, command: String) {
    val ws = _ui.value.workspace ?: return
    if (label.isBlank() || command.isBlank()) return
    val item = QuickCommand(
      id = "qc-${UUID.randomUUID().toString().take(8)}",
      label = label.trim(),
      command = command.trim(),
    )
    persistWorkspace(ws.copy(quickCommands = listOf(item) + ws.quickCommands))
  }

  fun deleteQuickCommand(id: String) {
    val ws = _ui.value.workspace ?: return
    persistWorkspace(ws.copy(quickCommands = ws.quickCommands.filterNot { it.id == id }))
  }

  // --- Terminal ---

  private suspend fun openShellInternal(): Boolean {
    if (!sshClient.isConnected) return false
    if (sshClient.isShellOpen) return true
    return runCatching {
      sshClient.openShell(
        scope = viewModelScope,
        onOutput = { chunk ->
          _ui.update { state ->
            val combined = state.terminalOutput + chunk
            val trimmed = if (combined.length > MAX_TERMINAL_CHARS) {
              combined.takeLast(MAX_TERMINAL_CHARS)
            } else {
              combined
            }
            state.copy(terminalOutput = trimmed, isShellOpen = true)
          }
        },
        onClosed = { reason ->
          _ui.update { state ->
            val suffix = if (!reason.isNullOrBlank()) "\n[Shell closed: $reason]\n" else ""
            state.copy(isShellOpen = false, terminalOutput = state.terminalOutput + suffix)
          }
        },
      )
    }.onSuccess {
      _ui.update { it.copy(isShellOpen = true) }
    }.onFailure { err ->
      _ui.update { it.copy(snackbarMessage = err.message ?: "Failed to open SSH shell") }
    }.isSuccess
  }

  fun ensureShellOpen() {
    if (!sshClient.isConnected || sshClient.isShellOpen) return
    viewModelScope.launch {
      openShellInternal()
    }
  }

  fun sendShellCommand(command: String) {
    viewModelScope.launch {
      if (!sshClient.isShellOpen && !openShellInternal()) {
        return@launch
      }
      runCatching { sshClient.sendShellInput("$command\n") }
        .onFailure { err -> _ui.update { it.copy(snackbarMessage = err.message) } }
    }
  }

  fun sendShellControl(raw: String) {
    viewModelScope.launch {
      if (!sshClient.isShellOpen) return@launch
      runCatching { sshClient.sendShellInput(raw) }
    }
  }

  fun clearTerminal() {
    _ui.update { it.copy(terminalOutput = "") }
  }

  // --- SFTP Files ---

  fun loadDirectory(path: String) {
    if (!sshClient.isConnected) return
    viewModelScope.launch {
      _ui.update { it.copy(filesLoading = true) }
      runCatching {
        val resolved = if (path.isBlank() || path == "~") sshClient.resolveHome() else path
        val list = sshClient.listDir(resolved)
        resolved to list
      }.onSuccess { (resolved, list) ->
        _ui.update {
          it.copy(
            remotePath = resolved,
            remoteFiles = list,
            filesLoading = false,
          )
        }
      }.onFailure { err ->
        _ui.update {
          it.copy(
            filesLoading = false,
            snackbarMessage = err.message ?: "Failed to list directory",
          )
        }
      }
    }
  }

  fun navigateUpDirectory() {
    val current = _ui.value.remotePath.trimEnd('/')
    if (current.isEmpty() || current == "/") {
      loadDirectory("/")
      return
    }
    val parent = current.substringBeforeLast('/', "").ifEmpty { "/" }
    loadDirectory(parent)
  }

  fun createRemoteFolder(folderName: String) {
    val clean = folderName.trim().replace("/", "")
    if (clean.isEmpty() || clean == "." || clean == "..") return
    val base = _ui.value.remotePath.trimEnd('/')
    val target = if (base.isEmpty()) "/$clean" else "$base/$clean"
    viewModelScope.launch {
      runCatching { sshClient.mkdir(target) }
        .onSuccess {
          loadDirectory(_ui.value.remotePath)
          _ui.update { it.copy(snackbarMessage = "Created $clean") }
        }
        .onFailure { err -> _ui.update { it.copy(snackbarMessage = err.message) } }
    }
  }

  fun deleteRemoteEntry(entry: RemoteFileEntry) {
    viewModelScope.launch {
      runCatching { sshClient.delete(entry.fullPath, entry.isDirectory) }
        .onSuccess {
          loadDirectory(_ui.value.remotePath)
          _ui.update { it.copy(snackbarMessage = "Deleted ${entry.name}") }
        }
        .onFailure { err -> _ui.update { it.copy(snackbarMessage = err.message) } }
    }
  }

  fun uploadPhoneFiles(uris: List<Uri>) {
    if (uris.isEmpty() || !sshClient.isConnected) return
    viewModelScope.launch {
      val ctx = getApplication<Application>()
      val base = _ui.value.remotePath.trimEnd('/')
      var uploadedCount = 0
      var lastError: String? = null

      _ui.update { it.copy(transferStatus = "Uploading ${uris.size} file(s)...") }
      for ((idx, uri) in uris.withIndex()) {
        val displayName = resolveFileName(ctx, uri)
          .replace("/", "_")
          .replace("..", "_")
          .ifBlank { "upload_${System.currentTimeMillis()}_$idx" }
        val remoteTarget = if (base.isEmpty()) "/$displayName" else "$base/$displayName"
        _ui.update { it.copy(transferStatus = "Uploading $displayName (${idx + 1}/${uris.size})...") }

        runCatching {
          withContext(Dispatchers.IO) {
            ctx.contentResolver.openInputStream(uri)?.use { stream ->
              sshClient.uploadStream(remoteTarget, stream)
            } ?: error("Cannot open selected phone file")
          }
        }.onSuccess {
          uploadedCount++
        }.onFailure { err ->
          lastError = err.message
        }
      }

      _ui.update {
        it.copy(
          transferStatus = null,
          snackbarMessage = if (lastError == null) {
            "Uploaded $uploadedCount file(s) to ${_ui.value.remotePath}"
          } else {
            "Uploaded $uploadedCount/${uris.size}: $lastError"
          },
        )
      }
      loadDirectory(_ui.value.remotePath)
    }
  }

  fun downloadRemoteFileToDownloads(entry: RemoteFileEntry) {
    if (!sshClient.isConnected || entry.isDirectory) return
    viewModelScope.launch {
      val ctx = getApplication<Application>()
      _ui.update { it.copy(transferStatus = "Downloading ${entry.name}...") }

      runCatching {
        withContext(Dispatchers.IO) {
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val resolver = ctx.contentResolver
            val values = ContentValues().apply {
              put(MediaStore.Downloads.DISPLAY_NAME, entry.name)
              put(MediaStore.Downloads.MIME_TYPE, "application/octet-stream")
              put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/PiPulse")
              put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
              ?: error("Failed to create Downloads entry")
            try {
              resolver.openOutputStream(uri)?.use { out ->
                sshClient.downloadStream(entry.fullPath, out)
              } ?: error("Cannot open Downloads stream")
              values.clear()
              values.put(MediaStore.Downloads.IS_PENDING, 0)
              resolver.update(uri, values, null, null)
              "Downloads/PiPulse/${entry.name}"
            } catch (t: Throwable) {
              resolver.delete(uri, null, null)
              throw t
            }
          } else {
            @Suppress("DEPRECATION")
            val publicDir = File(
              Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
              "PiPulse",
            )
            val targetDir = if (publicDir.mkdirs() || publicDir.canWrite()) {
              publicDir
            } else {
              File(ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "PiPulse").apply { mkdirs() }
            }
            val outFile = File(targetDir, entry.name)
            outFile.outputStream().use { out ->
              sshClient.downloadStream(entry.fullPath, out)
            }
            outFile.absolutePath
          }
        }
      }.onSuccess { location ->
        _ui.update {
          it.copy(
            transferStatus = null,
            snackbarMessage = "Saved to $location",
          )
        }
      }.onFailure { err ->
        _ui.update {
          it.copy(
            transferStatus = null,
            snackbarMessage = err.message ?: "Download failed",
          )
        }
      }
    }
  }

  fun openRemoteTextFile(entry: RemoteFileEntry) {
    if (!sshClient.isConnected || entry.isDirectory) return
    viewModelScope.launch {
      _ui.update { it.copy(transferStatus = "Opening ${entry.name}...") }
      runCatching { sshClient.readText(entry.fullPath) }
        .onSuccess { content ->
          _ui.update { it.copy(transferStatus = null, editingFile = entry to content) }
        }
        .onFailure { err ->
          _ui.update { it.copy(transferStatus = null, snackbarMessage = err.message) }
        }
    }
  }

  fun saveRemoteTextFile(entry: RemoteFileEntry, content: String) {
    viewModelScope.launch {
      _ui.update { it.copy(transferStatus = "Saving ${entry.name}...") }
      runCatching { sshClient.writeText(entry.fullPath, content) }
        .onSuccess {
          _ui.update {
            it.copy(
              transferStatus = null,
              editingFile = null,
              snackbarMessage = "Saved ${entry.name}",
            )
          }
          loadDirectory(_ui.value.remotePath)
        }
        .onFailure { err ->
          _ui.update { it.copy(transferStatus = null, snackbarMessage = err.message) }
        }
    }
  }

  fun closeEditor() {
    _ui.update { it.copy(editingFile = null) }
  }

  // --- Control Tab (Services / Tailscale / GPIO) ---

  fun loadServices() {
    if (!sshClient.isConnected) return
    viewModelScope.launch {
      _ui.update { it.copy(servicesLoading = true) }
      runCatching { sshClient.fetchServices() }
        .onSuccess { items -> _ui.update { it.copy(services = items, servicesLoading = false) } }
        .onFailure { err ->
          _ui.update { it.copy(servicesLoading = false, snackbarMessage = err.message) }
        }
    }
  }

  fun controlService(unit: String, action: String) {
    viewModelScope.launch {
      runCatching { sshClient.controlService(unit, action) }
        .onSuccess { res ->
          val msg = if (res.exitCode == 0) "$unit $action OK" else res.stdout.ifBlank { res.stderr }.ifBlank { "Exit ${res.exitCode}" }
          _ui.update { it.copy(snackbarMessage = msg.take(120)) }
          loadServices()
        }
        .onFailure { err -> _ui.update { it.copy(snackbarMessage = err.message) } }
    }
  }

  fun openServiceLogs(unit: String) {
    viewModelScope.launch {
      runCatching { sshClient.fetchServiceLogs(unit) }
        .onSuccess { logs -> _ui.update { it.copy(serviceLogsModal = unit to logs) } }
        .onFailure { err -> _ui.update { it.copy(snackbarMessage = err.message) } }
    }
  }

  fun closeServiceLogs() {
    _ui.update { it.copy(serviceLogsModal = null) }
  }

  fun loadNetworkAndTailscale() {
    if (!sshClient.isConnected) return
    viewModelScope.launch {
      _ui.update { it.copy(networkLoading = true, pingOutput = null) }
      runCatching { sshClient.fetchNetworkAndTailscale() }
        .onSuccess { (ts, ifaces) ->
          _ui.update {
            it.copy(
              tailscaleInfo = ts,
              networkInterfaces = ifaces,
              networkLoading = false,
            )
          }
        }
        .onFailure { err ->
          _ui.update { it.copy(networkLoading = false, snackbarMessage = err.message) }
        }
    }
  }

  fun pingPeer(ip: String) {
    viewModelScope.launch {
      runCatching { sshClient.pingHost(ip) }
        .onSuccess { res ->
          _ui.update { it.copy(pingOutput = res.stdout.ifBlank { res.stderr }.trim()) }
        }
        .onFailure { err -> _ui.update { it.copy(snackbarMessage = err.message) } }
    }
  }

  fun loadGpio() {
    if (!sshClient.isConnected) return
    viewModelScope.launch {
      _ui.update { it.copy(gpioLoading = true) }
      runCatching { sshClient.fetchGpioPins() }
        .onSuccess { (tool, pins) ->
          _ui.update { it.copy(gpioTool = tool, gpioPins = pins, gpioLoading = false) }
        }
        .onFailure { err ->
          _ui.update { it.copy(gpioLoading = false, snackbarMessage = err.message) }
        }
    }
  }

  fun toggleGpio(pinState: GpioPinState) {
    val tool = _ui.value.gpioTool
    if (tool == "none") return
    val targetHigh = !pinState.level.equals("HIGH", ignoreCase = true)
    viewModelScope.launch {
      runCatching { sshClient.setGpioLevel(pinState.pin, targetHigh, tool) }
        .onSuccess { res ->
          if (res.exitCode != 0 && res.stdout.isNotBlank()) {
            _ui.update { it.copy(snackbarMessage = res.stdout.take(120)) }
          }
          loadGpio()
        }
        .onFailure { err -> _ui.update { it.copy(snackbarMessage = err.message) } }
    }
  }

  private fun persistWorkspace(updated: GmailWorkspace) {
    vaultStore.saveWorkspace(updated)
    _ui.update {
      it.copy(
        workspace = updated,
        savedAccounts = vaultStore.getSavedAccounts(),
      )
    }
  }

  private fun resolveFileName(ctx: Application, uri: Uri): String {
    ctx.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
      if (c.moveToFirst()) {
        val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
        if (idx >= 0) return c.getString(idx).orEmpty()
      }
    }
    return uri.lastPathSegment?.substringAfterLast('/') ?: "file"
  }

  override fun onCleared() {
    super.onCleared()
    viewModelScope.launch { sshClient.disconnect() }
  }

  companion object {
    private const val MAX_TERMINAL_CHARS = 120_000
  }
}
