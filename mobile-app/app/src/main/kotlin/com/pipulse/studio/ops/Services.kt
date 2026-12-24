package com.pipulse.studio.ops

import com.pipulse.studio.AppError
import com.pipulse.studio.ssh.SshConnection
import com.pipulse.studio.ssh.quote

data class Service(val unit: String, val description: String, val active: String, val sub: String, val isMasked: Boolean = false) {
    val name get() = unit.removeSuffix(".service")
    val isRunning get() = active == "active" || active == "activating" || active == "reloading"
}

enum class ServiceAction(val verb: String) { START("start"), STOP("stop"), RESTART("restart") }

suspend fun SshConnection.services(): List<Service> {
    val result = run(
        "command -v systemctl >/dev/null || exit 9; systemctl list-units --type=service --all --plain --no-legend --no-pager --full; " +
            "echo @@files; systemctl list-unit-files --type=service --no-legend --no-pager --full",
    )
    if (result.exitCode == 9) throw AppError("This device does not use systemd, so its services can't be listed.")
    return parseServices(result.orThrow("The services could not be read"))
}

fun parseServices(text: String): List<Service> {
    val services = sortedMapOf<String, Service>()
    for (line in text.substringAfter("@@files").lines()) {
        val (unit, state) = Regex("^(\\S+\\.service)\\s+(\\S+)").find(line.trim())?.destructured ?: continue
        // "name@.service" is a template that can't be started as it is. An alias is a second name for a listed service.
        if (unit.endsWith("@.service") || state == "alias") continue
        services[unit] = Service(unit, "", "inactive", "dead", isMasked = state.startsWith("masked"))
    }
    for (line in text.substringBefore("@@files").lines()) {
        val (unit, load, active, sub, description) = Regex("^(?:[●*]\\s+)?(\\S+\\.service)\\s+(\\S+)\\s+(\\S+)\\s+(\\S+)\\s*(.*)$").find(line.trim())?.destructured ?: continue
        if (load != "not-found") services[unit] = Service(unit, description, active, sub, isMasked = load == "masked")
    }
    return services.values.toList()
}

suspend fun SshConnection.control(service: Service, action: ServiceAction) {
    sudo("systemctl ${action.verb} -- ${quote(service.unit)}", timeoutMs = 100_000).orThrow("${service.name} could not ${action.verb}")
}

suspend fun SshConnection.logs(service: Service): String =
    sudoIfReady("journalctl -u ${quote(service.unit)} -n 200 --no-pager -o short-iso 2>&1").orThrow("The log could not be read").trim()
