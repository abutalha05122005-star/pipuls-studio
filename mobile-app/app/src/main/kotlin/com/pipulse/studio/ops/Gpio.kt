package com.pipulse.studio.ops

import com.pipulse.studio.AppError
import com.pipulse.studio.ssh.SshConnection

/** [mode] is "in", "out", "off", or an alternate function such as "a0". */
data class Pin(val number: Int, val mode: String, val isHigh: Boolean?, val pull: String, val function: String) {
    val isOutput get() = mode == "out"
    val header get() = HEADER.getValue(number)

    companion object {
        /** Where each GPIO is on the 40-pin header. */
        private val HEADER = mapOf(
            2 to 3, 3 to 5, 4 to 7, 5 to 29, 6 to 31, 7 to 26, 8 to 24, 9 to 21, 10 to 19, 11 to 23, 12 to 32, 13 to 33, 14 to 8,
            15 to 10, 16 to 36, 17 to 11, 18 to 12, 19 to 35, 20 to 38, 21 to 40, 22 to 15, 23 to 16, 24 to 18, 25 to 22, 26 to 37, 27 to 13,
        )
        val numbers = HEADER.keys
    }
}

class Pins(val tool: String, val pins: List<Pin>)

private const val READ = "for t in pinctrl raspi-gpio; do if command -v ${'$'}t >/dev/null; then echo ${'$'}t; ${'$'}t get 2-27; exit ${'$'}?; fi; done; echo none"

suspend fun SshConnection.pins(): Pins {
    val first = run(READ)
    if (first.exitCode == 0) parsePins(first.output).takeIf { it.pins.isNotEmpty() }?.let { return it }
    val noTool = AppError("This device has no GPIO tool. PiPulse needs pinctrl or raspi-gpio, which come with Raspberry Pi OS.")
    if (first.output.trim() == "none") throw noTool
    // Outside the gpio group, reading the pins needs root.
    val pins = parsePins(sudo(READ).orThrow("The pins could not be read"))
    if (pins.tool == "none") throw noTool
    if (pins.pins.isEmpty()) throw AppError("The answer of ${pins.tool} could not be understood, so the pins can't be shown.")
    return pins
}

fun parsePins(text: String): Pins {
    val tool = text.lineSequence().first().trim()
    val parse = if (tool == "pinctrl") ::parsePinctrl else ::parseRaspiGpio
    return Pins(tool, text.lines().drop(1).mapNotNull(parse).filter { it.number in Pin.numbers })
}

private val MODES = mapOf("ip" to "in", "op" to "out", "no" to "off", "INPUT" to "in", "OUTPUT" to "out")
private val PULLS = mapOf("pu" to "up", "pd" to "down", "UP" to "up", "DOWN" to "down")

/** Example: "17: op dh pd | hi // GPIO17 = output" */
private fun parsePinctrl(line: String): Pin? {
    val (number, mode, pull, level, function) =
        Regex("^\\s*(\\d+):\\s+(\\S+)\\s+(?:(?:d[hl]|--)\\s+)?(pu|pd|pn|--)\\s+\\|\\s+(hi|lo|--)\\s+//\\s*(.*)$").find(line)?.destructured ?: return null
    return Pin(number.toInt(), MODES[mode] ?: mode, if (level == "--") null else level == "hi", PULLS[pull].orEmpty(), function.substringAfterLast(" = ").trim())
}

/** Example: "GPIO 17: level=0 fsel=1 func=OUTPUT pull=DOWN" */
private fun parseRaspiGpio(line: String): Pin? {
    val (number, level, alternate, function, pull) =
        Regex("^GPIO (\\d+): level=(\\d)(?: fsel=\\d)?(?: alt=(\\d))? func=(\\S+)(?: pull=(\\S+))?").find(line)?.destructured ?: return null
    return Pin(number.toInt(), if (alternate.isNotEmpty()) "a$alternate" else MODES[function] ?: function.lowercase(), level == "1", PULLS[pull].orEmpty(), function.lowercase())
}

/** Makes the pin an output with this level, and returns the state of all pins afterwards. */
suspend fun SshConnection.drive(pin: Pin, tool: String, high: Boolean): Pins {
    val script = "$tool set ${pin.number} op ${if (high) "dh" else "dl"}"
    val result = run(script)
    if (result.exitCode != 0 || Regex("permission|must be root|failed|error", RegexOption.IGNORE_CASE).containsMatchIn(result.output + result.errors)) {
        sudo(script).orThrow("GPIO ${pin.number} could not be changed")
    }
    val after = pins()
    if (after.pins.find { it.number == pin.number }?.let { it.isOutput && it.isHigh == high } != true) throw AppError("GPIO ${pin.number} did not change.")
    return after
}
