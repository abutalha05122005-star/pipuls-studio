package com.pipulse.studio.vault

import java.util.UUID
import kotlinx.serialization.Serializable

fun newId(): String = UUID.randomUUID().toString()

@Serializable
enum class SignIn { PASSWORD, KEY }

@Serializable
data class Device(
    val id: String = newId(),
    val name: String = "",
    val host: String = "",
    val port: Int = 22,
    val username: String = "",
    val signIn: SignIn = SignIn.PASSWORD,
    val password: String = "",
    val privateKey: String = "",
    val passphrase: String = "",
    val lastConnectedAt: Long = 0,
) {
    val label get() = name.ifBlank { host }
    val address get() = "$username@$host" + if (port == 22) "" else ":$port"

    /** Tailscale gives out names under ts.net and addresses in 100.64.0.0/10. */
    val isTailscale: Boolean
        get() {
            if (host.lowercase().trimEnd('.').endsWith(".ts.net")) return true
            val parts = host.split('.').map { it.toIntOrNull() ?: return false }
            return parts.size == 4 && parts[0] == 100 && parts[1] in 64..127
        }
}

@Serializable
data class QuickCommand(val id: String = newId(), val label: String, val command: String)

@Serializable
data class Note(val id: String = newId(), val title: String, val body: String, val updatedAt: Long)

/** Everything a vault protects. It only reaches storage encrypted. */
@Serializable
data class VaultData(
    val devices: List<Device> = emptyList(),
    val quickCommands: List<QuickCommand> = startingCommands,
    val notes: List<Note> = emptyList(),
)

private val startingCommands = listOf(
    QuickCommand("temperature", "CPU temperature", "awk '{printf \"%.1f °C\\n\", $1/1000}' /sys/class/thermal/thermal_zone0/temp"),
    QuickCommand("disk", "Disk usage", "df -h"),
    QuickCommand("memory", "Memory", "free -h"),
    QuickCommand("tailscale", "Tailscale", "tailscale status"),
    QuickCommand("top", "Busiest processes", "ps aux --sort=-%cpu | head -n 12"),
    QuickCommand("apt", "Check for updates", "sudo apt update"),
)
