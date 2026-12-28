package com.pipulse.studio.ssh

import com.jcraft.jsch.ChannelExec
import com.jcraft.jsch.ChannelSftp
import com.jcraft.jsch.ChannelShell
import com.jcraft.jsch.JSch
import com.jcraft.jsch.JSchChangedHostKeyException
import com.jcraft.jsch.JSchException
import com.jcraft.jsch.JSchUnknownHostKeyException
import com.jcraft.jsch.Session
import com.jcraft.jsch.UIKeyboardInteractive
import com.jcraft.jsch.UserInfo
import com.pipulse.studio.AppError
import com.pipulse.studio.vault.Device
import com.pipulse.studio.vault.SignIn
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.security.SecureRandom
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout

/** The server is new to this phone. Nothing was sent to it yet. */
class UnknownHost(val identity: Identity) : AppError("This device is new to this phone.")

/** The server shows another identity than the trusted one. */
class ChangedHost(val identity: Identity, val trusted: Identity) : AppError("The identity of this device changed.")
class NotConnected : AppError("The connection to the device is closed.")

/** The command needs a sudo password that is not known yet. */
class SudoPasswordNeeded(message: String) : AppError(message)

/** The password was right, but the rules on the device do not let this user become root. */
class NotAllowed : AppError("This needs administrator rights, and this user is not allowed to use sudo on this device.")

class ExecResult(val output: String, val errors: String, val exitCode: Int) {
    /** Returns the output, or throws a readable error if the command failed. */
    fun orThrow(what: String): String {
        if (exitCode == 0) return output
        val detail = errors.ifBlank { output }.trim().lines().takeLast(4).joinToString("\n").take(600)
        throw AppError(if (detail.isEmpty()) "$what (exit code $exitCode)." else "$what: $detail")
    }
}

/** Quotes one argument for a POSIX shell. */
fun quote(value: String) = "'" + value.replace("'", "'\\''") + "'"

/** One signed-in SSH connection. */
class SshConnection private constructor(private val session: Session, private var loginPassword: String) {
    val isOpen get() = session.isConnected
    private var sudoNeedsPassword: Boolean? = null
    private var sudoPassword: String? = null
    private var isSudoRefused = false
    private val sudoLock = Mutex()

    /** Runs a script with plain sh, whatever login shell the person uses. */
    suspend fun run(script: String, input: ByteArray = ByteArray(0), timeoutMs: Long = 20_000): ExecResult = withContext(Dispatchers.IO) {
        val channel = channel { session.openChannel("exec") as ChannelExec }
        val output = LimitedOutput()
        val errors = LimitedOutput()
        try {
            channel.setCommand(inShell(script).toByteArray())
            channel.inputStream = ByteArrayInputStream(input)
            channel.outputStream = output
            channel.setErrStream(errors)
            channel { channel.connect(CHANNEL_TIMEOUT) }
            withTimeout(timeoutMs) { while (!channel.isClosed) delay(15) }
            // A connection that drops closes the channel too, but without an exit code.
            if (channel.exitStatus == -1 && !session.isConnected) throw NotConnected()
            ExecResult(output.text(), errors.text(), channel.exitStatus)
        } catch (_: TimeoutCancellationException) {
            throw AppError("The device took longer than ${timeoutMs / 1000} seconds to answer.")
        } finally {
            channel.disconnect()
        }
    }

    /** Runs a script as root. Throws [SudoPasswordNeeded] when a password is needed and none is known. */
    suspend fun sudo(script: String, timeoutMs: Long = 20_000): ExecResult {
        // -k ignores an answer that sudo still remembers from a terminal, because that runs out after some minutes.
        val needsPassword = sudoNeedsPassword ?: run("[ \"$(id -u)\" = 0 ] && exit 0; command -v sudo >/dev/null || exit 9; sudo -k -n sh -c : 2>/dev/null").exitCode.let {
            if (it == 9) throw AppError("This needs administrator rights, and sudo is not installed on this device.")
            (it != 0).also { needed -> sudoNeedsPassword = needed }
        }
        if (!needsPassword) return run("if [ \"$(id -u)\" = 0 ]; then ${inShell(script)}; else sudo -n ${inShell(script)}; fi", timeoutMs = timeoutMs)
        return sudoWith(knownPassword(), script, timeoutMs)
    }

    /** The login password is usually the sudo password too. It is tried once, even when several scripts need it at the same time. */
    private suspend fun knownPassword(): String = sudoLock.withLock {
        if (isSudoRefused) throw NotAllowed()
        if (sudoPassword == null && loginPassword.isNotEmpty() && !trySudoPassword(loginPassword)) loginPassword = ""
        sudoPassword ?: throw SudoPasswordNeeded("Enter your sudo password for this device.")
    }

    /** Runs as root when that needs no question, otherwise as the signed-in user. */
    suspend fun sudoIfReady(script: String): ExecResult = try {
        sudo(script)
    } catch (e: NotConnected) {
        throw e
    } catch (_: AppError) {
        run(script)
    }

    suspend fun setSudoPassword(password: String) {
        if (!trySudoPassword(password)) throw SudoPasswordNeeded("That password was not accepted. Try again.")
    }

    private suspend fun trySudoPassword(password: String): Boolean {
        val result = sudoWith(password, "echo pipulse-ok", 20_000)
        if (Regex("not in the sudoers file|may not run sudo|not allowed to (run|execute)", RegexOption.IGNORE_CASE).containsMatchIn(result.errors)) {
            isSudoRefused = true
            throw NotAllowed()
        }
        val accepted = result.output.trim() == "pipulse-ok"
        if (accepted) sudoPassword = password
        return accepted
    }

    /**
     * sudo reads the password from the first input line. If it ever decides not to ask, that line would
     * reach the script, so the script first drops everything up to a random marker.
     */
    private suspend fun sudoWith(password: String, script: String, timeoutMs: Long): ExecResult {
        val marker = ByteArray(12).also(SecureRandom()::nextBytes).joinToString("") { "%02x".format(it) }
        val guarded = "while IFS= read -r line; do [ \"\$line\" = $marker ] && break; done; $script"
        return run("sudo -k -S -p '' ${inShell(guarded)}", "$password\n$marker\n".toByteArray(), timeoutMs)
    }

    /** Opens a login shell. [onOutput] and [onClosed] are called on a thread of their own. */
    suspend fun openShell(columns: Int, rows: Int, onOutput: (ByteArray, Int) -> Unit, onClosed: () -> Unit): Shell = withContext(Dispatchers.IO) {
        val channel = channel { session.openChannel("shell") as ChannelShell }
        channel.setPtyType("xterm-256color", columns, rows, 0, 0)
        val output = channel.inputStream
        val input = channel.outputStream
        channel { channel.connect(CHANNEL_TIMEOUT) }
        Thread({
            val buffer = ByteArray(16 * 1024)
            runCatching {
                while (true) {
                    val count = output.read(buffer)
                    if (count < 0) break
                    onOutput(buffer, count)
                }
            }
            channel.disconnect()
            onClosed()
        }, "terminal").start()
        Shell(channel, input)
    }

    /** Opens a file channel. JSch allows one thread at a time on each. */
    suspend fun openFiles(): ChannelSftp = withContext(Dispatchers.IO) {
        channel { (session.openChannel("sftp") as ChannelSftp).apply { connect(CHANNEL_TIMEOUT) } }
    }

    fun close() = session.disconnect()

    private inline fun <T> channel(open: () -> T): T = try {
        open()
    } catch (e: JSchException) {
        if (!session.isConnected) throw NotConnected()
        throw AppError("The device refused to open another channel: ${e.message}", e)
    }

    companion object {
        private const val CHANNEL_TIMEOUT = 10_000
        private const val CONNECT_TIMEOUT = 12_000

        init {
            // On Android, JSch only finds these through Bouncy Castle.
            JSch.setConfig("xdh", "com.jcraft.jsch.bc.XDH")
            JSch.setConfig("ssh-ed25519", "com.jcraft.jsch.bc.SignatureEd25519")
            JSch.setConfig("ssh-ed448", "com.jcraft.jsch.bc.SignatureEd448")
            JSch.setConfig("keypairgen.eddsa", "com.jcraft.jsch.bc.KeyPairGenEdDSA")
            JSch.setConfig("keypairgen_fromprivate.eddsa", "com.jcraft.jsch.bc.KeyPairGenEdDSA")
        }

        /** Throws [UnknownHost] or [ChangedHost] before any password is sent. */
        suspend fun open(device: Device, known: KnownHosts): SshConnection {
            val check = HostCheck(known)
            val session = try {
                val jsch = JSch()
                jsch.hostKeyRepository = check
                if (device.signIn == SignIn.KEY) {
                    val key = device.privateKey.trim() + "\n"
                    jsch.addIdentity(device.label, key.toByteArray(), null, device.passphrase.ifEmpty { null }?.toByteArray())
                }
                jsch.getSession(device.username, device.host, device.port)
            } catch (e: JSchException) {
                throw AppError("This private key can't be read. Paste the whole key, and check its passphrase.", e)
            }
            session.setConfig("StrictHostKeyChecking", "yes")
            session.setConfig("PreferredAuthentications", if (device.signIn == SignIn.KEY) "publickey" else "password,keyboard-interactive")
            session.setConfig("MaxAuthTries", "2")
            session.serverAliveInterval = 15_000
            session.serverAliveCountMax = 3
            if (device.signIn == SignIn.PASSWORD) {
                session.setPassword(device.password.toByteArray())
                session.userInfo = PasswordAnswer(device.password)
            }
            try {
                runInterruptible(Dispatchers.IO) { session.connect(CONNECT_TIMEOUT) }
            } catch (e: CancellationException) {
                session.disconnect()
                throw e
            } catch (e: JSchUnknownHostKeyException) {
                throw UnknownHost(check.shown ?: throw e)
            } catch (e: JSchChangedHostKeyException) {
                val shown = check.shown ?: throw e
                throw ChangedHost(shown, known.find(shown.host) ?: throw e)
            } catch (e: JSchException) {
                session.disconnect()
                // JSch reports a stopped attempt like one that got no answer.
                currentCoroutineContext().ensureActive()
                throw AppError(describe(e, device), e)
            }
            return SshConnection(session, if (device.signIn == SignIn.PASSWORD) device.password else "")
        }

        private fun describe(e: JSchException, device: Device): String {
            val where = "${device.host}:${device.port}"
            val cause = generateSequence<Throwable>(e) { it.cause }.last()
            val message = e.message.orEmpty()
            return when {
                cause is UnknownHostException -> "The name \"${device.host}\" could not be found. Try the IP address instead."
                cause is ConnectException && cause.message.orEmpty().contains("refused", ignoreCase = true) ->
                    "$where is reachable, but nothing accepts SSH connections there. Check that SSH is turned on."
                cause is ConnectException || cause is NoRouteToHostException || cause is SocketTimeoutException || message.contains("timeout", ignoreCase = true) ->
                    "$where did not answer. Check that it is switched on and on the same network." +
                        if (device.isTailscale) " This is a Tailscale address, so Tailscale must be connected on this phone." else ""
                message.contains("USERAUTH fail") -> "The passphrase of this key is wrong or missing."
                message.contains("auth", ignoreCase = true) && device.signIn == SignIn.PASSWORD ->
                    "$where refused the password for \"${device.username}\". Check the user name and password."
                message.contains("auth", ignoreCase = true) ->
                    "$where refused this key for \"${device.username}\". Check that its public half is in ~/.ssh/authorized_keys."
                else -> "Could not connect to $where: $message"
            }
        }
    }

    class Shell internal constructor(private val channel: ChannelShell, private val input: java.io.OutputStream) {
        suspend fun write(data: ByteArray) = withContext(Dispatchers.IO) {
            try {
                input.write(data)
                input.flush()
            } catch (e: java.io.IOException) {
                throw NotConnected()
            }
        }

        suspend fun resize(columns: Int, rows: Int) = withContext(Dispatchers.IO) { channel.setPtySize(columns, rows, 0, 0) }

        fun close() = channel.disconnect()
    }
}

/**
 * Debian leaves the sbin folders out of PATH for non-login shells, which hides some tools.
 * With sudo, some systems leave out /usr/local/bin, where a pinctrl built from source ends up.
 */
private fun inShell(script: String) =
    "sh -c " + quote("LC_ALL=C; PATH=\"\$PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\"; export LC_ALL PATH; $script")

/** Many servers ask for the password as a prompt. Only answer a single hidden prompt, never a one-time code. */
private class PasswordAnswer(private val password: String) : UserInfo, UIKeyboardInteractive {
    override fun getPassphrase(): String? = null
    override fun getPassword() = password
    override fun promptPassword(message: String?) = true
    override fun promptPassphrase(message: String?) = false
    override fun promptYesNo(message: String?) = false
    override fun showMessage(message: String?) = Unit
    override fun promptKeyboardInteractive(destination: String?, name: String?, instruction: String?, prompt: Array<String>, echo: BooleanArray): Array<String>? =
        if (prompt.isEmpty()) emptyArray() else if (prompt.size == 1 && !echo[0]) arrayOf(password) else null
}

/** Keeps at most 8 MB, so a runaway command can't use up the phone's memory. */
private class LimitedOutput : ByteArrayOutputStream() {
    @Synchronized
    override fun write(b: ByteArray, off: Int, len: Int) = super.write(b, off, minOf(len, (LIMIT - count).coerceAtLeast(0)))

    @Synchronized
    override fun write(b: Int) {
        if (count < LIMIT) super.write(b)
    }

    fun text(): String = toString(Charsets.UTF_8.name())

    private companion object {
        const val LIMIT = 8 * 1024 * 1024
    }
}
