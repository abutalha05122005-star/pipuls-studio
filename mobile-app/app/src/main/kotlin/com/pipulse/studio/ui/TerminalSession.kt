package com.pipulse.studio.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.toArgb
import com.pipulse.studio.AppError
import com.pipulse.studio.ssh.SshConnection
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import org.connectbot.terminal.ModifierManager
import org.connectbot.terminal.TerminalEmulatorFactory

/** The login shell of one device and the screen it draws on. */
class TerminalSession(private val ssh: SshConnection, private val scope: CoroutineScope, private val say: (String) -> Unit) : ModifierManager {
    enum class State { NEW, OPENING, OPEN, ENDED }

    var state by mutableStateOf(State.NEW)
        private set

    /** The Ctrl key above the keyboard. It applies to the next key only. */
    var isCtrlOn by mutableStateOf(false)

    private val input = Channel<ByteArray>(Channel.UNLIMITED)
    private var shell: SshConnection.Shell? = null
    private var columns = 80
    private var rows = 24

    val screen = TerminalEmulatorFactory.create(
        defaultForeground = Palette.text,
        defaultBackground = Palette.terminal,
        onKeyboardInput = { input.trySend(it) },
        onResize = { size ->
            columns = size.columns
            rows = size.rows
            scope.launch { shell?.resize(columns, rows) }
        },
        autoDetectUrls = true,
    ).apply { applyColorScheme(ansiColors, Palette.text.toArgb(), Palette.terminal.toArgb()) }

    init {
        // One writer keeps the keys in order.
        scope.launch {
            for (bytes in input) {
                try {
                    shell?.write(bytes)
                } catch (_: AppError) {
                    // The shell ended. onClosed shows that.
                }
            }
        }
    }

    fun open() {
        if (state == State.OPENING || state == State.OPEN) return
        state = State.OPENING
        scope.launch {
            var hasEnded = false
            try {
                val opened = ssh.openShell(columns, rows, { data, count -> screen.writeInput(data, 0, count) }) {
                    scope.launch(Dispatchers.Main) {
                        hasEnded = true
                        state = State.ENDED
                    }
                }
                shell = opened
                // A shell that refuses the user can end before this line.
                if (!hasEnded) state = State.OPEN
                // The screen may have got its real size while the shell was opening.
                opened.resize(columns, rows)
            } catch (e: AppError) {
                state = State.ENDED
                say(e.message!!)
            }
        }
    }

    fun type(text: String) {
        input.trySend(text.toByteArray())
    }

    fun key(key: Int) {
        screen.dispatchKey(if (isCtrlOn) CTRL else 0, key)
        clearTransients()
    }

    fun close() {
        shell?.close()
        screen.close()
    }

    override fun isCtrlActive() = isCtrlOn
    override fun isAltActive() = false
    override fun isShiftActive() = false
    override fun clearTransients() {
        isCtrlOn = false
    }

    private companion object {
        const val CTRL = 4
    }
}

/** Black, red, green, yellow, blue, magenta, cyan and white, then their bright versions. The same as in the desktop app. */
private val ansiColors = longArrayOf(
    0xFF1E293B, 0xFFF87171, 0xFF34D399, 0xFFFBBF24, 0xFF60A5FA, 0xFFF472B6, 0xFF22D3EE, 0xFFE2E8F0,
    0xFF64748B, 0xFFFCA5A5, 0xFF6EE7B7, 0xFFFDE68A, 0xFF93C5FD, 0xFFF9A8D4, 0xFF67E8F9, 0xFFF8FAFC,
).map { it.toInt() }.toIntArray()
