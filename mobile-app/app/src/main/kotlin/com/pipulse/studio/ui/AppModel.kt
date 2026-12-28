package com.pipulse.studio.ui

import android.app.Application
import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.pipulse.studio.AppError
import com.pipulse.studio.PiPulseApp
import com.pipulse.studio.ops.TextFile
import com.pipulse.studio.ssh.ChangedHost
import com.pipulse.studio.ssh.Identity
import com.pipulse.studio.ssh.SshConnection
import com.pipulse.studio.ssh.UnknownHost
import com.pipulse.studio.vault.Device
import com.pipulse.studio.vault.Note
import com.pipulse.studio.vault.OpenVault
import com.pipulse.studio.vault.QuickCommand
import com.pipulse.studio.vault.VaultData
import com.pipulse.studio.vault.VaultInfo
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** What the app is doing about a connection. */
sealed interface Link {
    /** The device this is about. */
    val device: Device?

    data object None : Link {
        override val device = null
    }
    data class Connecting(override val device: Device) : Link

    /** [trusted] is the identity this phone knew before, or null when the device is new. */
    data class AskTrust(override val device: Device, val identity: Identity, val trusted: Identity?) : Link
    data class Failed(override val device: Device, val reason: String) : Link
    data class Online(val session: DeviceSession) : Link {
        override val device get() = session.device
    }
}

/** A text file that is open for editing. It is kept here and not with the connection, so nothing typed is lost when that drops. */
class OpenText(val vaultId: String, val device: Device, file: TextFile) {
    var file by mutableStateOf(file)
    var text by mutableStateOf(file.text)
}

class AppModel(app: Application) : AndroidViewModel(app) {
    private val store = (app as PiPulseApp).vaults
    private val knownHosts = (app as PiPulseApp).knownHosts

    /** Vault files are only touched here, one after the other. */
    private val storage = Dispatchers.IO.limitedParallelism(1)

    var vaults by mutableStateOf<List<VaultInfo>?>(null)
        private set
    var vault by mutableStateOf<OpenVault?>(null)
        private set
    var isUnlocking by mutableStateOf(false)
        private set
    var unlockProblem by mutableStateOf<AppError?>(null)
    var link by mutableStateOf<Link>(Link.None)
        private set
    var openText by mutableStateOf<OpenText?>(null)
    val messages = Channel<String>(Channel.BUFFERED)

    private var connecting: Job? = null
    private var leftAt: Long? = null

    init {
        viewModelScope.launch {
            val found = withContext(storage) { store.list() }
            val last = found.firstOrNull { !it.isDamaged }
            if (last != null && !last.hasPin) unlock(last, "")
            vaults = found
        }
    }

    fun say(message: String) {
        messages.trySend(message)
    }

    // Vaults

    fun createVault(name: String, pin: String) = unlocking { store.create(name, pin) }
    fun unlock(info: VaultInfo, pin: String) = unlocking { store.open(info.id, pin) }

    private fun unlocking(work: () -> OpenVault) {
        if (isUnlocking) return
        isUnlocking = true
        unlockProblem = null
        viewModelScope.launch {
            try {
                vault = withContext(storage) { work() }
            } catch (e: AppError) {
                unlockProblem = e
            } catch (e: IOException) {
                unlockProblem = AppError("The vault could not be saved. The phone's storage may be full.", e)
            } finally {
                isUnlocking = false
            }
            refreshVaults()
        }
    }

    private suspend fun refreshVaults() {
        vaults = withContext(storage) { store.list() }
    }

    fun lock() {
        disconnect()
        vault = null
        unlockProblem = null
        viewModelScope.launch { refreshVaults() }
    }

    fun changePin(pin: String, onDone: () -> Unit) {
        val current = vault ?: return
        viewModelScope.launch {
            try {
                val changed = withContext(storage) { store.changePin(current, pin) }
                vault = changed.with(vault?.data ?: return@launch)
                // Something may have been saved with the old PIN in the meantime.
                change { it }
                refreshVaults()
                say(if (pin.isEmpty()) "The PIN was removed." else "The new PIN is set.")
                onDone()
            } catch (e: AppError) {
                say(e.message!!)
            } catch (_: IOException) {
                say("The PIN could not be saved. The phone's storage may be full.")
            }
        }
    }

    fun deleteVault(id: String) {
        if (vault?.id == id) lock()
        if (openText?.vaultId == id) openText = null
        viewModelScope.launch {
            withContext(storage) { store.delete(id) }
            refreshVaults()
        }
    }

    private fun change(edit: (VaultData) -> VaultData) {
        val changed = vault?.let { it.with(edit(it.data)) } ?: return
        vault = changed
        viewModelScope.launch {
            try {
                withContext(storage) { store.save(changed) }
            } catch (e: AppError) {
                say(e.message!!)
            } catch (_: IOException) {
                say("Your change could not be saved. The phone's storage may be full.")
            }
        }
    }

    fun saveDevice(device: Device) = change { it.copy(devices = it.devices.replace(device) { d -> d.id == device.id }) }
    fun deleteDevice(device: Device) {
        if (link.device?.id == device.id) disconnect()
        change { it.copy(devices = it.devices.filter { d -> d.id != device.id }) }
    }

    fun saveNote(note: Note) = change { it.copy(notes = listOf(note) + it.notes.filter { n -> n.id != note.id }) }
    fun deleteNote(note: Note) = change { it.copy(notes = it.notes.filter { n -> n.id != note.id }) }
    fun addCommand(command: QuickCommand) = change { it.copy(quickCommands = it.quickCommands + command) }
    fun deleteCommand(command: QuickCommand) = change { it.copy(quickCommands = it.quickCommands.filter { c -> c.id != command.id }) }

    // Devices whose identity this phone trusts

    var trustedHosts by mutableStateOf(knownHosts.list())
        private set

    fun forgetHost(host: Identity) {
        viewModelScope.launch {
            try {
                trustedHosts = withContext(storage) { knownHosts.forget(host.host); knownHosts.list() }
            } catch (_: IOException) {
                say("The change could not be saved. The phone's storage may be full.")
            }
        }
    }

    // Connection

    fun connect(asked: Device, trust: Identity? = null) {
        // It may have been edited since, for example to correct its password.
        val device = vault?.data?.devices?.find { it.id == asked.id } ?: asked
        disconnect()
        link = Link.Connecting(device)
        connecting = viewModelScope.launch {
            val result = try {
                if (trust != null) trustedHosts = withContext(storage) { knownHosts.trust(trust); knownHosts.list() }
                val session = DeviceSession(getApplication(), device, SshConnection.open(device, knownHosts), viewModelScope, { file -> edit(device, file) }, ::say)
                watch(session)
                val now = System.currentTimeMillis()
                change { it.copy(devices = it.devices.map { d -> if (d.id == device.id) d.copy(lastConnectedAt = now) else d }) }
                Link.Online(session)
            } catch (e: UnknownHost) {
                Link.AskTrust(device, e.identity, null)
            } catch (e: ChangedHost) {
                Link.AskTrust(device, e.identity, e.trusted)
            } catch (e: AppError) {
                Link.Failed(device, e.message!!)
            } catch (_: IOException) {
                Link.Failed(device, "The device's identity could not be saved. The phone's storage may be full.")
            }
            // Someone pressed Cancel, or started another connection.
            ensureActive()
            link = result
        }
    }

    private fun edit(device: Device, file: TextFile) {
        openText = OpenText(vault?.id ?: return, device, file)
    }

    private fun watch(session: DeviceSession) = viewModelScope.launch {
        while (session.isOpen) delay(1000)
        if ((link as? Link.Online)?.session === session) {
            session.close()
            link = Link.Failed(session.device, "The connection to ${session.device.label} was lost.")
        }
    }

    fun disconnect() {
        connecting?.cancel()
        (link as? Link.Online)?.session?.close()
        link = Link.None
    }

    // A vault with a PIN locks itself when the app was out of sight for a while.

    fun onLeave() {
        leftAt = SystemClock.elapsedRealtime()
    }

    fun onReturn() {
        val away = SystemClock.elapsedRealtime() - (leftAt ?: return)
        leftAt = null
        if (vault?.hasPin == true && away > LOCK_AFTER) lock()
    }

    override fun onCleared() = disconnect()

    private companion object {
        const val LOCK_AFTER = 5 * 60_000L
    }
}

private fun <T> List<T>.replace(item: T, matches: (T) -> Boolean): List<T> = if (any(matches)) map { if (matches(it)) item else it } else this + item
