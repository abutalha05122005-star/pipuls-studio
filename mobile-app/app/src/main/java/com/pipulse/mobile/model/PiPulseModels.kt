package com.pipulse.mobile.model

enum class AuthType(val wireName: String) {
  PASSWORD("password"),
  KEY("key");

  companion object {
    fun fromWire(value: String?): AuthType =
      entries.firstOrNull { it.wireName.equals(value, ignoreCase = true) } ?: PASSWORD
  }
}

data class SavedDevice(
  val id: String,
  val name: String,
  val host: String,
  val port: Int = 22,
  val username: String,
  val password: String = "",
  val privateKeyPem: String = "",
  val keyPassphrase: String = "",
  val authType: AuthType = AuthType.PASSWORD,
  val lastConnectedAt: Long = 0L,
) {
  val isTailscale: Boolean
    get() = isTailscaleAddress(host)

  companion object {
    fun isTailscaleAddress(rawHost: String): Boolean {
      val host = rawHost.trim().lowercase()
      if (host.endsWith(".ts.net")) return true
      val parts = host.split('.')
      if (parts.size == 4) {
        val first = parts[0].toIntOrNull() ?: return false
        val second = parts[1].toIntOrNull() ?: return false
        return first == 100 && second in 64..127
      }
      return false
    }
  }
}

data class QuickCommand(
  val id: String,
  val label: String,
  val command: String,
)

data class CloudNote(
  val id: String,
  val title: String,
  val body: String,
  val updatedAt: Long,
)

data class GmailProfileSummary(
  val email: String,
  val displayName: String,
  val hasPin: Boolean,
  val signedInAt: Long,
)

data class GmailWorkspace(
  val email: String,
  val displayName: String,
  val pinHash: String? = null,
  val pinSalt: String? = null,
  val signedInAt: Long,
  val devices: List<SavedDevice> = emptyList(),
  val quickCommands: List<QuickCommand> = defaultQuickCommands(),
  val notes: List<CloudNote> = emptyList(),
) {
  companion object {
    fun defaultQuickCommands(): List<QuickCommand> = listOf(
      QuickCommand("qc-temp", "CPU Temp", "cat /sys/class/thermal/thermal_zone0/temp 2>/dev/null | awk '{printf \"%.1f °C\\n\", \$1/1000}'"),
      QuickCommand("qc-disk", "Disk Usage", "df -h"),
      QuickCommand("qc-mem", "Memory", "free -h"),
      QuickCommand("qc-ts", "Tailscale", "tailscale status"),
      QuickCommand("qc-top", "Top CPU", "ps aux --sort=-%cpu | head -n 12"),
      QuickCommand("qc-apt", "APT Update", "sudo apt update"),
    )
  }
}

data class DeviceVitals(
  val hostname: String,
  val cpuPercent: Int,
  val tempCelsius: Double?,
  val ramUsedMb: Int,
  val ramTotalMb: Int,
  val diskPercent: Int,
  val uptime: String,
  val tailscaleIp: String?,
  val kernel: String,
)

data class ExecResult(
  val stdout: String,
  val stderr: String,
  val exitCode: Int,
  val durationMs: Long,
)

data class RemoteFileEntry(
  val name: String,
  val fullPath: String,
  val isDirectory: Boolean,
  val isSymlink: Boolean,
  val sizeBytes: Long,
  val modifiedEpochSec: Long,
  val permissions: String,
)

data class SystemServiceItem(
  val unit: String,
  val activeState: String,
  val subState: String,
  val description: String,
)

data class TailscalePeer(
  val name: String,
  val ip: String,
  val os: String,
  val online: Boolean,
)

data class TailscaleStatusInfo(
  val selfName: String,
  val selfIp: String,
  val backendState: String,
  val peers: List<TailscalePeer>,
)

data class GpioPinState(
  val pin: Int,
  val mode: String,
  val level: String,
  val funcName: String,
  val pull: String,
)

sealed interface ConnectionState {
  data object Disconnected : ConnectionState
  data class Connecting(val device: SavedDevice) : ConnectionState
  data class Connected(
    val device: SavedDevice,
    val hostKeyFingerprint: String? = null,
  ) : ConnectionState
  data class Failed(val device: SavedDevice, val reason: String) : ConnectionState
}

enum class MainTab(val label: String) {
  DEVICES("Devices"),
  TERMINAL("Terminal"),
  FILES("Files"),
  CONTROL("Control"),
}
