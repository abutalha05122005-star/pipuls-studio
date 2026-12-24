package com.pipulse.studio.ops

import com.pipulse.studio.AppError
import com.pipulse.studio.AppJson
import com.pipulse.studio.ssh.SshConnection
import com.pipulse.studio.ssh.quote
import kotlinx.serialization.SerialName
import kotlinx.serialization.SerializationException
import kotlinx.serialization.Serializable

data class Interface(val name: String, val state: String, val addresses: List<String>)
data class Peer(val name: String, val address: String, val os: String, val isOnline: Boolean)

/** [self] is null while Tailscale is installed but not connected. */
data class Tailscale(val state: String, val self: Peer?, val peers: List<Peer>)
data class Network(val interfaces: List<Interface>, val tailscale: Tailscale?)
data class Ping(val milliseconds: Double?, val route: String)

suspend fun SshConnection.network(): Network {
    val interfaces = run("ip -br addr").orThrow("The network could not be read")
    val tailscale = run("command -v tailscale >/dev/null || exit 9; tailscale status --json")
    return Network(parseInterfaces(interfaces), if (tailscale.exitCode == 9) null else parseTailscale(tailscale.output.ifBlank { throw AppError(tailscale.errors.trim().ifEmpty { "Tailscale did not answer on this device." }) }))
}

/** Example: "wlan0  UP  192.168.1.20/24 fe80::1/64" */
fun parseInterfaces(text: String): List<Interface> = text.lines().mapNotNull { line ->
    val words = line.trim().split(Regex("\\s+"))
    if (words.size < 2) null else Interface(words[0].substringBefore('@'), words[1], words.drop(2))
}

@Serializable
private class RawNode(
    @SerialName("HostName") val hostName: String = "",
    @SerialName("DNSName") val dnsName: String = "",
    @SerialName("TailscaleIPs") val addresses: List<String>? = null,
    @SerialName("OS") val os: String = "",
    @SerialName("Online") val online: Boolean = false,
) {
    fun toPeer() = Peer(hostName.ifEmpty { dnsName.substringBefore('.') }, addresses?.firstOrNull().orEmpty(), os, online)
}

@Serializable
private class RawStatus(
    @SerialName("BackendState") val state: String = "",
    @SerialName("Self") val self: RawNode? = null,
    @SerialName("Peer") val peers: Map<String, RawNode>? = null,
)

fun parseTailscale(json: String): Tailscale {
    val raw = try {
        AppJson.decodeFromString<RawStatus>(json)
    } catch (e: SerializationException) {
        throw AppError("Tailscale gave an answer that PiPulse does not understand.", e)
    }
    val peers = raw.peers.orEmpty().values.map { it.toPeer() }.sortedWith(compareByDescending<Peer> { it.isOnline }.thenBy { it.name.lowercase() })
    return Tailscale(raw.state, raw.self?.takeIf { raw.state == "Running" }?.toPeer(), peers)
}

suspend fun SshConnection.ping(address: String): Ping {
    val target = quote(address)
    return parsePing(run("{ command -v tailscale >/dev/null && tailscale ping --timeout=3s -c 1 $target 2>&1; } || ping -c 1 -W 2 -- $target 2>&1").output)
}

fun parsePing(text: String): Ping {
    val (route, time) = Regex("pong from .*? via (\\S+(?:\\([^)]*\\))?) in ([\\d.]+)ms").find(text)?.destructured
        ?: return Ping(Regex("time[=<]([\\d.]+) *ms").find(text)?.groupValues?.get(1)?.toDoubleOrNull(), "")
    return Ping(time.toDoubleOrNull(), if (route.startsWith("DERP")) "through a relay" else "direct")
}
