package com.pipulse.studio.ui

import android.app.Application
import android.content.ContentValues
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.pipulse.studio.AppError
import com.pipulse.studio.ops.FileExists
import com.pipulse.studio.ops.Network
import com.pipulse.studio.ops.Pin
import com.pipulse.studio.ops.Pins
import com.pipulse.studio.ops.RemoteFile
import com.pipulse.studio.ops.RemoteFiles
import com.pipulse.studio.ops.Service
import com.pipulse.studio.ops.ServiceAction
import com.pipulse.studio.ops.TextFile
import com.pipulse.studio.ops.Vitals
import com.pipulse.studio.ops.control
import com.pipulse.studio.ops.drive
import com.pipulse.studio.ops.logs
import com.pipulse.studio.ops.network
import com.pipulse.studio.ops.pins
import com.pipulse.studio.ops.ping
import com.pipulse.studio.ops.services
import com.pipulse.studio.ops.vitals
import com.pipulse.studio.ssh.SshConnection
import com.pipulse.studio.ssh.SudoPasswordNeeded
import com.pipulse.studio.vault.Device
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.job
import kotlinx.coroutines.launch
import kotlinx.coroutines.plus
import kotlinx.coroutines.withContext

/** Something read from the device, with what went wrong if it could not be read. */
class Loader<T>(private val scope: CoroutineScope, private val load: suspend () -> T) {
    var value by mutableStateOf<T?>(null)
    var problem by mutableStateOf<String?>(null)
        private set
    var isLoading by mutableStateOf(false)
        private set
    private var job: Job? = null

    fun reload() {
        job?.cancel()
        job = scope.launch {
            isLoading = true
            try {
                value = load()
                problem = null
            } catch (e: AppError) {
                problem = e.message
            } finally {
                if (job === coroutineContext.job) isLoading = false
            }
        }
    }

    fun loadOnce() {
        if (value == null && !isLoading) reload()
    }
}

/** An open question for the sudo password. Answering null gives up. */
class SudoQuestion(val problem: String?, val answer: CompletableDeferred<String?> = CompletableDeferred())

data class Transfer(val name: String, val isUpload: Boolean, val done: Long, val total: Long?)

/** Files that are already in the folder. Answering true replaces them, false skips them. */
class ReplaceQuestion(val names: List<String>, val answer: CompletableDeferred<Boolean> = CompletableDeferred())

/** Everything the screens show about one connected device. */
class DeviceSession(private val app: Application, val device: Device, private val ssh: SshConnection, private val parent: CoroutineScope, private val onText: (TextFile) -> Unit, private val say: (String) -> Unit) {
    /** A fault that nothing expected ends one action with a message, not the whole app. */
    private val onFault = CoroutineExceptionHandler { _, e -> say("That did not work: ${e.message ?: e.javaClass.simpleName}") }
    private val scope = parent + SupervisorJob(parent.coroutineContext.job) + onFault
    private val remote = RemoteFiles(ssh)
    val isOpen get() = ssh.isOpen

    val terminal = TerminalSession(ssh, scope, say)
    val vitals = Loader<Vitals>(scope) { ssh.vitals() }
    val services = Loader<List<Service>>(scope) { ssh.services() }
    val network = Loader<Network>(scope) { ssh.network() }
    val pins = Loader<Pins>(scope) { withSudo { ssh.pins() } }

    var sudoQuestion by mutableStateOf<SudoQuestion?>(null)
        private set

    fun close() {
        scope.cancel()
        ssh.close()
        // The terminal may still be on screen for a moment, and drawing a closed one is an error.
        parent.launch {
            delay(2000)
            terminal.close()
        }
    }

    private fun attempt(work: suspend () -> Unit): Job = scope.launch {
        try {
            work()
        } catch (e: AppError) {
            say(e.message!!)
        } catch (e: IOException) {
            say("The file could not be read or written on this phone: ${e.message}")
        }
    }

    /** Asks for the sudo password when [work] turns out to need it, then tries again. */
    private suspend fun <T> withSudo(work: suspend () -> T): T {
        var problem: String? = null
        while (true) {
            try {
                return work()
            } catch (_: SudoPasswordNeeded) {
                do {
                    val question = SudoQuestion(problem)
                    sudoQuestion = question
                    val password = try {
                        question.answer.await()
                    } finally {
                        sudoQuestion = null
                    } ?: throw AppError("Stopped, because this needs the sudo password.")
                    problem = try {
                        ssh.setSudoPassword(password)
                        null
                    } catch (e: SudoPasswordNeeded) {
                        e.message
                    }
                } while (problem != null)
            }
        }
    }

    // Services, network and pins

    /** The service that is being changed right now. */
    var busyService by mutableStateOf<String?>(null)
        private set
    var log by mutableStateOf<Pair<Service, String?>?>(null)

    fun control(service: Service, action: ServiceAction) = attempt {
        busyService = service.unit
        try {
            withSudo { ssh.control(service, action) }
            services.value = ssh.services()
        } finally {
            busyService = null
        }
    }

    fun openLog(service: Service) {
        log = service to null
        attempt {
            val text = try {
                ssh.logs(service).ifEmpty { "This service has no log entries." }
            } catch (e: AppError) {
                e.message
            }
            if (log?.first == service) log = service to text
        }
    }

    /** The answer for each address that was pinged. Null while it is running. */
    var pings by mutableStateOf<Map<String, String?>>(emptyMap())
        private set

    fun ping(address: String) = attempt {
        pings = pings + (address to null)
        val result = try {
            ssh.ping(address).let { p -> if (p.milliseconds == null) "no answer" else listOf("${p.milliseconds.toString().removeSuffix(".0")} ms", p.route).filter(String::isNotEmpty).joinToString(", ") }
        } catch (e: AppError) {
            e.message.orEmpty()
        }
        pings = pings + (address to result)
    }

    var busyPin by mutableStateOf<Int?>(null)
        private set

    fun drive(pin: Pin, high: Boolean) = attempt {
        val tool = pins.value?.tool ?: return@attempt
        busyPin = pin.number
        try {
            pins.value = withSudo { ssh.drive(pin, tool, high) }
        } finally {
            busyPin = null
        }
    }

    // Files

    var folder by mutableStateOf<String?>(null)
        private set
    val listing = Loader<List<RemoteFile>>(scope) { remote.list(folder ?: remote.home().also { folder = it }) }
    var transfer by mutableStateOf<Transfer?>(null)
        private set
    var replaceQuestion by mutableStateOf<ReplaceQuestion?>(null)
        private set
    private var transferJob: Job? = null

    fun openFolder(path: String) {
        folder = path
        listing.value = null
        listing.reload()
    }

    fun createFolder(name: String) = attempt {
        remote.createFolder(folder ?: return@attempt, name.trim())
        listing.reload()
    }

    fun delete(file: RemoteFile) = attempt {
        remote.delete(file)
        say("\"${file.name}\" was deleted.")
        listing.reload()
    }

    fun openText(file: RemoteFile) = attempt { onText(remote.readText(file)) }

    suspend fun saveText(file: TextFile, text: String, overwrite: Boolean): TextFile = remote.saveText(file, text, overwrite).also { listing.reload() }

    fun stopTransfer() {
        transferJob?.cancel()
    }

    private fun transferring(work: suspend () -> Unit) {
        if (transferJob?.isActive == true) return say("Wait until the current transfer is done.")
        transferJob = attempt {
            try {
                work()
            } finally {
                transfer = null
                listing.reload()
            }
        }
    }

    fun upload(uris: List<Uri>) = transferring {
        val target = folder ?: return@transferring
        val sources = withContext(Dispatchers.IO) { uris.map { it to describe(it) } }
        val existing = remote.list(target).map { it.name }.toSet()
        val clashes = sources.map { it.second.first }.filter { it in existing }
        val replace = if (clashes.isEmpty()) false else {
            val question = ReplaceQuestion(clashes)
            replaceQuestion = question
            try {
                question.answer.await()
            } finally {
                replaceQuestion = null
            }
        }
        var sent = 0
        for ((uri, about) in sources) {
            val (name, size) = about
            if (name in existing && !replace) continue
            transfer = Transfer(name, isUpload = true, done = 0, total = size)
            try {
                withContext(Dispatchers.IO) {
                    val source = app.contentResolver.openInputStream(uri) ?: throw AppError("\"$name\" can't be read on this phone.")
                    source.use { input -> remote.upload(input, target, name, replace) { transfer = Transfer(name, true, it, size) } }
                }
                sent++
            } catch (e: FileExists) {
                say(e.message!!)
            }
        }
        say(if (sent == 1) "1 file was uploaded." else "$sent files were uploaded.")
    }

    /** Saves to Download/PiPulse. The file only becomes visible to other apps when it is complete. */
    fun download(file: RemoteFile) = transferring {
        val resolver = app.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, file.name)
            put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/PiPulse")
            put(MediaStore.Downloads.MIME_TYPE, MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.name.substringAfterLast('.', "").lowercase()) ?: "application/octet-stream")
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        transfer = Transfer(file.name, isUpload = false, done = 0, total = file.size)
        val uri = withContext(Dispatchers.IO) { resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) } ?: throw AppError("This phone refused to create the file.")
        var isComplete = false
        try {
            withContext(Dispatchers.IO) {
                val target = resolver.openOutputStream(uri) ?: throw AppError("This phone refused to create the file.")
                target.use { output -> remote.download(file, output) { transfer = Transfer(file.name, false, it, file.size) } }
            }
            isComplete = true
        } finally {
            withContext(NonCancellable + Dispatchers.IO) {
                if (isComplete) resolver.update(uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null) else resolver.delete(uri, null, null)
            }
        }
        say("\"${file.name}\" is in Download/PiPulse.")
    }

    private fun describe(uri: Uri): Pair<String, Long?> {
        app.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { row ->
            if (row.moveToFirst()) return (row.getString(0) ?: "upload") to if (row.isNull(1)) null else row.getLong(1)
        }
        return (uri.lastPathSegment?.substringAfterLast('/') ?: "upload") to null
    }
}
