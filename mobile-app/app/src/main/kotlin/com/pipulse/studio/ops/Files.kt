package com.pipulse.studio.ops

import com.jcraft.jsch.ChannelSftp
import com.jcraft.jsch.SftpATTRS
import com.jcraft.jsch.SftpException
import com.jcraft.jsch.SftpProgressMonitor
import com.pipulse.studio.AppError
import com.pipulse.studio.ssh.NotConnected
import com.pipulse.studio.ssh.SshConnection
import com.pipulse.studio.ssh.quote
import java.io.InputStream
import java.io.OutputStream
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import kotlin.coroutines.coroutineContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.isActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

data class RemoteFile(val name: String, val path: String, val isFolder: Boolean, val isLink: Boolean, val size: Long, val modifiedAt: Long, val permissions: String)

/** [modifiedAt] is how the file is recognised as changed when it is saved. */
data class TextFile(val path: String, val text: String, val modifiedAt: Long, val usesWindowsLines: Boolean)

class FileExists(name: String) : AppError("\"$name\" already exists.")
class FileChanged : AppError("This file changed on the device since you opened it.")

/** File access on one device. */
class RemoteFiles(private val ssh: SshConnection) {
    private val lock = Mutex()
    private var channel: ChannelSftp? = null

    suspend fun home(): String = use("The home folder") { it.realpath(".") }

    suspend fun list(folder: String): List<RemoteFile> = use(folder) { sftp ->
        sftp.ls(literal(folder)).filter { it.filename != "." && it.filename != ".." }.map { entry ->
            val path = join(folder, entry.filename)
            // For a link, what it points to matters. A broken link has nothing there.
            val real = if (entry.attrs.isLink) runCatching { sftp.stat(literal(path)) }.getOrNull() else entry.attrs
            RemoteFile(entry.filename, path, real?.isDir == true, entry.attrs.isLink, real?.size ?: 0, entry.attrs.mTime * 1000L, entry.attrs.permissionsString)
        }.sortedWith(compareByDescending<RemoteFile> { it.isFolder }.thenBy(String.CASE_INSENSITIVE_ORDER) { it.name })
    }

    suspend fun createFolder(folder: String, name: String) {
        val path = join(folder, checkName(name))
        ssh.run("[ -e ${quote(path)} ] && exit 74; mkdir -- ${quote(path)}").also { if (it.exitCode == 74) throw FileExists(name) }.orThrow("The folder could not be created")
    }

    suspend fun delete(file: RemoteFile) {
        // Deleting one of these would break the device.
        val parts = file.path.split('/').filter { it.isNotEmpty() }
        if (parts.size < 2 || ".." in parts || file.path == home() || file.path == "/boot/firmware" || Regex("/usr/(bin|sbin|lib|share|local)").matches(file.path)) {
            throw AppError("\"${file.path}\" is a system folder, so PiPulse does not delete it. Use the terminal if you are certain.")
        }
        ssh.run("rm -rf --one-file-system -- ${quote(file.path)}", timeoutMs = 600_000).orThrow("\"${file.name}\" could not be deleted")
    }

    suspend fun readText(file: RemoteFile): TextFile {
        val bytes = java.io.ByteArrayOutputStream()
        val modified = use(file.name) { sftp ->
            val now = regular(sftp, file.path)
            if (now.size > MAX_TEXT) throw AppError("This file is larger than 512 KB. Download it instead.")
            sftp.get(literal(file.path), bytes)
            now.mTime * 1000L
        }
        val text = try {
            Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes.toByteArray())).toString()
        } catch (_: CharacterCodingException) {
            throw AppError("This is not a text file. Download it instead.")
        }
        if ('\u0000' in text) throw AppError("This is not a text file. Download it instead.")
        val windows = "\r\n" in text && !Regex("(?<!\r)\n").containsMatchIn(text)
        return TextFile(file.path, if (windows) text.replace("\r\n", "\n") else text, modified, windows)
    }

    /**
     * The new text goes to a temporary file, and only a complete one replaces the original, with its owner
     * and permissions kept. Where the folder is read-only, the checked text is written into the file instead.
     */
    suspend fun saveText(file: TextFile, text: String, overwrite: Boolean = false): TextFile {
        val data = (if (file.usesWindowsLines) text.replace("\n", "\r\n") else text).toByteArray()
        val script = """
t=$(readlink -f -- ${quote(file.path)}) && [ -f "${'$'}t" ] || { echo "The file is gone" >&2; exit 1; }
[ -n "${if (overwrite) "yes" else ""}" ] || [ "$(stat -c %Y -- "${'$'}t")" = ${file.modifiedAt / 1000} ] || exit 75
d=$(dirname -- "${'$'}t"); inplace=
if [ -w "${'$'}d" ] && [ -O "${'$'}t" ]; then n=$(mktemp "${'$'}d/.pipulse.XXXXXX") || exit 1; else n=$(mktemp) || exit 1; inplace=1; fi
trap 'rm -f -- "${'$'}n"' EXIT
if [ -z "${'$'}inplace" ]; then
  cp --attributes-only --preserve=all -- "${'$'}t" "${'$'}n" 2>/dev/null
  [ "$(stat -c '%u %g %a' -- "${'$'}t")" = "$(stat -c '%u %g %a' -- "${'$'}n")" ] || inplace=1
fi
cat > "${'$'}n" || exit 1
[ "$(wc -c < "${'$'}n")" -eq ${data.size} ] || { echo "The connection dropped before the whole file arrived. Nothing was changed." >&2; exit 1; }
if [ -n "${'$'}inplace" ]; then cat -- "${'$'}n" > "${'$'}t" || exit 1; else mv -f -- "${'$'}n" "${'$'}t" || exit 1; fi
stat -c %Y -- "${'$'}t""""
        val result = ssh.run(script, data, timeoutMs = 60_000)
        if (result.exitCode == 75) throw FileChanged()
        val modified = result.orThrow("The file could not be saved").trim().toLong() * 1000
        return file.copy(text = text, modifiedAt = modified)
    }

    /** Uploads under a temporary name first, so a stopped upload never looks like a finished file. */
    suspend fun upload(source: InputStream, folder: String, name: String, replace: Boolean, onProgress: (Long) -> Unit) {
        val chosen = join(folder, checkName(name))
        transfer(name) { sftp, monitor ->
            if (!replace && exists(sftp, chosen)) throw FileExists(name)
            // Replace what a link points to, not the link itself.
            val old = if (replace) runCatching { sftp.stat(literal(chosen)) }.getOrNull() else null
            val target = if (old == null) chosen else sftp.realpath(literal(chosen))
            val partial = join(target.substringBeforeLast('/'), ".${target.substringAfterLast('/')}.pipulse-part")
            try {
                sftp.put(source, literal(partial), monitor(onProgress), ChannelSftp.OVERWRITE)
                // JSch returns normally when a transfer is stopped, so check before the original is replaced.
                coroutineContext.ensureActive()
                if (old != null) runCatching { sftp.chmod(old.permissions and 0xFFF, literal(partial)) }
                rename(sftp, partial, target)
            } catch (e: Exception) {
                runCatching { sftp.rm(literal(partial)) }
                throw e
            }
        }
    }

    suspend fun download(file: RemoteFile, target: OutputStream, onProgress: (Long) -> Unit) =
        transfer(file.name) { sftp, monitor ->
            regular(sftp, file.path)
            sftp.get(literal(file.path), target, monitor(onProgress))
        }

    /** A device such as /dev/zero never ends, and a pipe never answers. */
    private fun regular(sftp: ChannelSftp, path: String): SftpATTRS =
        sftp.stat(literal(path)).also { if (!it.isReg) throw AppError("\"${path.substringAfterLast('/')}\" is not a regular file.") }

    /** Each transfer has its own channel, so browsing goes on and stopping it touches nothing else. */
    private suspend fun transfer(what: String, work: suspend (ChannelSftp, ((Long) -> Unit) -> SftpProgressMonitor) -> Unit) = withContext(Dispatchers.IO) {
        val job = coroutineContext
        val sftp = ssh.openFiles()
        try {
            work(sftp) { onProgress ->
                object : SftpProgressMonitor {
                    private var sent = 0L
                    override fun init(op: Int, src: String?, dest: String?, max: Long) = Unit
                    override fun end() = Unit
                    override fun count(count: Long): Boolean {
                        sent += count
                        onProgress(sent)
                        return job.isActive
                    }
                }
            }
            job.ensureActive()
        } catch (e: SftpException) {
            throw explain(e, what)
        } finally {
            sftp.disconnect()
        }
    }

    private suspend fun <T> use(what: String, work: (ChannelSftp) -> T): T = lock.withLock {
        withContext(Dispatchers.IO) {
            val sftp = channel?.takeIf { it.isConnected } ?: ssh.openFiles().also { channel = it }
            try {
                work(sftp)
            } catch (e: SftpException) {
                throw explain(e, what)
            }
        }
    }

    private fun explain(e: SftpException, what: String): Exception = when {
        e.cause is CancellationException -> (e.cause as CancellationException)
        !ssh.isOpen -> NotConnected()
        e.id == ChannelSftp.SSH_FX_NO_SUCH_FILE -> AppError("\"$what\" does not exist.")
        e.id == ChannelSftp.SSH_FX_PERMISSION_DENIED -> AppError("You don't have permission for \"$what\".")
        else -> AppError("\"$what\": ${e.message?.takeIf { it.isNotBlank() } ?: "the device reported a problem"}. Its disk may be full.", e)
    }

    /** OpenSSH replaces the target in one step. Servers without that extension refuse, so the target goes first there. */
    private fun rename(sftp: ChannelSftp, from: String, to: String) = try {
        sftp.rename(literal(from), literal(to))
    } catch (e: SftpException) {
        if (!exists(sftp, to)) throw e
        sftp.rm(literal(to))
        sftp.rename(literal(from), literal(to))
    }

    private fun exists(sftp: ChannelSftp, path: String) = try {
        sftp.lstat(literal(path))
        true
    } catch (e: SftpException) {
        if (e.id != ChannelSftp.SSH_FX_NO_SUCH_FILE) throw e
        false
    }

    companion object {
        const val MAX_TEXT = 512 * 1024

        fun join(folder: String, name: String) = folder.trimEnd('/') + "/" + name

        fun checkName(name: String): String {
            if (name.isBlank() || name == "." || name == ".." || '/' in name || '\u0000' in name || name.toByteArray().size > 230) throw AppError("\"$name\" can't be used as a name.")
            return name
        }

        /** JSch treats * and ? in paths as patterns. A backslash makes it take them literally. */
        private fun literal(path: String) = path.replace(Regex("[\\\\*?]")) { "\\" + it.value }
    }
}
