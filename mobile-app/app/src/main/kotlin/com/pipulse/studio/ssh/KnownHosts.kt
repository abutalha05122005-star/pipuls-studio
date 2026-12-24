package com.pipulse.studio.ssh

import com.jcraft.jsch.HostKey
import com.jcraft.jsch.HostKeyRepository
import com.jcraft.jsch.UserInfo
import com.pipulse.studio.AppJson
import com.pipulse.studio.writeAtomically
import java.io.File
import java.security.MessageDigest
import java.util.Base64
import kotlinx.serialization.SerializationException
import kotlinx.serialization.Serializable

/** The identity a server showed. [host] is written the way SSH does: "pi.local", or "[pi.local]:2222". */
@Serializable
data class Identity(val host: String, val key: String, val addedAt: Long = 0) {
    private val bytes: ByteArray get() = Base64.getDecoder().decode(key)

    /** A key starts with the length and the name of its type. */
    val type: String get() = bytes.let { b -> String(b, 4, b[3].toInt()) }

    /** The same text that "ssh-keygen -l" prints. */
    val fingerprint: String get() = "SHA256:" + Base64.getEncoder().withoutPadding().encodeToString(MessageDigest.getInstance("SHA-256").digest(bytes))

    internal fun toHostKey() = HostKey(host, bytes)
}

/** The servers this phone trusts. */
class KnownHosts(private val file: File) {
    private var hosts: List<Identity> = load()

    @Synchronized
    fun list(): List<Identity> = hosts.sortedBy { it.host }

    @Synchronized
    fun find(host: String): Identity? = hosts.find { it.host == host }

    /** Replaces what was trusted for this host before. */
    @Synchronized
    fun trust(identity: Identity) = store(hosts.filter { it.host != identity.host } + identity.copy(addedAt = System.currentTimeMillis()))

    @Synchronized
    fun forget(host: String) = store(hosts.filter { it.host != host })

    private fun store(list: List<Identity>) {
        file.writeAtomically(AppJson.encodeToString(list))
        hosts = list
    }

    private fun load(): List<Identity> {
        if (!file.exists()) return emptyList()
        return try {
            AppJson.decodeFromString<List<Identity>>(file.readText()).onEach { it.toHostKey() }
        } catch (e: SerializationException) {
            setAside()
        } catch (e: RuntimeException) {
            setAside()
        }
    }

    /** With no list, every server counts as unknown and the app asks again, which is the safe side. */
    private fun setAside(): List<Identity> {
        file.renameTo(File(file.path + ".damaged"))
        return emptyList()
    }
}

/** Answers JSch's questions about one server, and remembers which identity it showed. */
internal class HostCheck(private val known: KnownHosts) : HostKeyRepository {
    var shown: Identity? = null
        private set

    override fun check(host: String, key: ByteArray): Int {
        val identity = Identity(host, Base64.getEncoder().encodeToString(key))
        shown = identity
        val trusted = known.find(host) ?: return HostKeyRepository.NOT_INCLUDED
        return if (trusted.key == identity.key) HostKeyRepository.OK else HostKeyRepository.CHANGED
    }

    override fun getHostKey(): Array<HostKey> = known.list().map { it.toHostKey() }.toTypedArray()

    /** JSch asks this first, to request the type of key that is already trusted. */
    override fun getHostKey(host: String?, type: String?): Array<HostKey> =
        known.list().filter { (host == null || it.host == host) && (type == null || it.type == type) }.map { it.toHostKey() }.toTypedArray()

    override fun add(hostkey: HostKey?, ui: UserInfo?) = Unit
    override fun remove(host: String?, type: String?) = Unit
    override fun remove(host: String?, type: String?, key: ByteArray?) = Unit
    override fun getKnownHostsRepositoryID() = "PiPulse"
}
