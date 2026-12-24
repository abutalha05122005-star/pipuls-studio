package com.pipulse.studio.ops

import com.pipulse.studio.ssh.SshConnection

data class Vitals(
    val hostname: String,
    val kernel: String,
    val uptimeSeconds: Long?,
    val cpuPercent: Int?,
    val temperature: Double?,
    val memoryUsedMb: Int?,
    val memoryTotalMb: Int?,
    val diskPercent: Int?,
    val tailscaleAddress: String?,
)

// Processor use is the difference between two readings, so the script waits a moment between them.
private const val SCRIPT = """
grep '^cpu ' /proc/stat | sed 's/^/stat1 /'; sleep 0.4
grep '^cpu ' /proc/stat | sed 's/^/stat2 /'
echo "host $(uname -n)"; echo "kernel $(uname -r)"; echo "uptime $(cat /proc/uptime)"
for z in /sys/class/thermal/thermal_zone*/temp; do [ -r "${'$'}z" ] && echo "temp $(cat "${'$'}z")" && break; done
command -v vcgencmd >/dev/null && echo "vcgencmd $(vcgencmd measure_temp 2>/dev/null)"
grep -E '^(MemTotal|MemAvailable):' /proc/meminfo
echo "disk $(df -P / | tail -n 1)"
command -v tailscale >/dev/null && echo "tailscale $(tailscale ip -4 2>/dev/null | head -n 1)"
true"""

suspend fun SshConnection.vitals(): Vitals = parseVitals(run(SCRIPT).orThrow("The device's state could not be read"))

fun parseVitals(text: String): Vitals {
    val values = text.lines().filter { ' ' in it }.associate { it.substringBefore(' ') to it.substringAfter(' ').trim() }
    fun words(key: String) = values[key]?.split(Regex("\\s+")).orEmpty()

    // The fields are user, nice, system, idle, iowait, irq, softirq and steal. Guest time is already part of user time.
    fun ticks(key: String) = words(key).drop(1).take(8).mapNotNull { it.toLongOrNull() }.takeIf { it.size >= 5 }
    val before = ticks("stat1")
    val after = ticks("stat2")
    val total = if (before != null && after != null) after.sum() - before.sum() else 0
    val idle = if (before != null && after != null) (after[3] + after[4]) - (before[3] + before[4]) else 0

    val memoryTotal = words("MemTotal:").firstOrNull()?.toLongOrNull()
    val memoryFree = words("MemAvailable:").firstOrNull()?.toLongOrNull()
    return Vitals(
        hostname = values["host"].orEmpty(),
        kernel = values["kernel"].orEmpty(),
        uptimeSeconds = words("uptime").firstOrNull()?.toDoubleOrNull()?.toLong(),
        cpuPercent = if (total > 0) (100 * (total - idle) / total).toInt().coerceIn(0, 100) else null,
        temperature = Regex("temp=([\\d.]+)").find(values["vcgencmd"].orEmpty())?.groupValues?.get(1)?.toDoubleOrNull()
            ?: values["temp"]?.toDoubleOrNull()?.div(1000),
        memoryUsedMb = if (memoryTotal != null && memoryFree != null) ((memoryTotal - memoryFree) / 1024).toInt() else null,
        memoryTotalMb = memoryTotal?.div(1024)?.toInt(),
        diskPercent = words("disk").getOrNull(4)?.removeSuffix("%")?.toIntOrNull(),
        tailscaleAddress = values["tailscale"]?.ifEmpty { null },
    )
}
