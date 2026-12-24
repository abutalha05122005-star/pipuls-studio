package com.pipulse.studio.vault

import com.pipulse.studio.AppError
import com.pipulse.studio.AppJson
import com.pipulse.studio.writeAtomically
import java.io.File
import java.security.GeneralSecurityException
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.serialization.SerializationException
import kotlinx.serialization.Serializable
import org.bouncycastle.crypto.digests.SHA256Digest
import org.bouncycastle.crypto.generators.PKCS5S2ParametersGenerator
import org.bouncycastle.crypto.params.KeyParameter

/** Encrypts with a key that never leaves this phone. */
interface PhoneKey {
    fun seal(plain: ByteArray): ByteArray
    fun open(sealed: ByteArray): ByteArray
}

data class VaultInfo(val id: String, val name: String, val hasPin: Boolean, val openedAt: Long, val isDamaged: Boolean = false)

/** An unlocked vault. [key] stays in memory only. */
class OpenVault internal constructor(val id: String, val name: String, val hasPin: Boolean, val data: VaultData, internal val key: ByteArray) {
    fun with(data: VaultData) = OpenVault(id, name, hasPin, data, key)
}

class WrongPin(val attemptsLeft: Int) : AppError(if (attemptsLeft == 1) "Wrong PIN. One try left before a pause." else "Wrong PIN. $attemptsLeft tries left before a pause.")
class PinPaused(val until: Long) : AppError("Too many wrong PINs.")
class VaultDamaged(cause: Throwable? = null) : AppError("This vault can't be read on this phone. Its file was kept and nothing was overwritten.", cause)

/**
 * Keeps each vault in one encrypted file.
 *
 * A random key encrypts the contents. That key is stored encrypted by the phone's own hardware-backed
 * key, and with a PIN it is first encrypted by a key made from the PIN. So a copied file is useless
 * without the phone, and on the phone it is useless without the PIN.
 */
class VaultStore(private val folder: File, private val phoneKey: PhoneKey, private val now: () -> Long = System::currentTimeMillis) {
    @Serializable
    private data class Envelope(
        val id: String,
        val name: String,
        val salt: String? = null,
        val rounds: Int = 0,
        val key: String,
        val contents: String,
        val openedAt: Long = 0,
        val wrongPins: Int = 0,
        val pausedUntil: Long = 0,
    )

    private val random = SecureRandom()

    @Synchronized
    fun list(): List<VaultInfo> = folder.listFiles { f -> f.name.endsWith(SUFFIX) }.orEmpty().map { file ->
        try {
            read(file).let { VaultInfo(it.id, it.name, it.salt != null, it.openedAt) }
        } catch (_: VaultDamaged) {
            VaultInfo(file.name.removeSuffix(SUFFIX), "Damaged vault", hasPin = false, openedAt = 0, isDamaged = true)
        }
    }.sortedByDescending { it.openedAt }

    @Synchronized
    fun create(name: String, pin: String): OpenVault {
        val label = name.trim()
        if (label.isEmpty()) throw AppError("Enter a name for the vault.")
        if (list().any { it.name.equals(label, ignoreCase = true) }) throw AppError("There is already a vault called \"$label\".")
        checkNewPin(pin)
        val vault = OpenVault(newId(), label, pin.isNotEmpty(), VaultData(), bytes(32))
        write(protect(vault, pin).copy(openedAt = now()))
        return vault
    }

    @Synchronized
    fun open(id: String, pin: String = ""): OpenVault {
        val saved = read(file(id))
        if (now() < saved.pausedUntil) throw PinPaused(saved.pausedUntil)
        val inner = try {
            phoneKey.open(saved.key.decode())
        } catch (e: GeneralSecurityException) {
            throw VaultDamaged(e)
        }
        val key = if (saved.salt == null) inner else try {
            decrypt(stretch(pin, saved.salt.decode(), saved.rounds), inner, id)
        } catch (_: GeneralSecurityException) {
            throw countWrongPin(saved)
        }
        val data = try {
            AppJson.decodeFromString<VaultData>(decrypt(key, saved.contents.decode(), id).decodeToString())
        } catch (e: GeneralSecurityException) {
            throw VaultDamaged(e)
        } catch (e: SerializationException) {
            throw VaultDamaged(e)
        }
        write(saved.copy(openedAt = now(), wrongPins = 0, pausedUntil = 0))
        return OpenVault(id, saved.name, saved.salt != null, data, key)
    }

    @Synchronized
    fun save(vault: OpenVault) = write(read(file(vault.id)).copy(contents = contentsOf(vault)))

    /** An empty [pin] removes the PIN. */
    @Synchronized
    fun changePin(vault: OpenVault, pin: String): OpenVault {
        checkNewPin(pin)
        val changed = OpenVault(vault.id, vault.name, pin.isNotEmpty(), vault.data, vault.key)
        write(protect(changed, pin).copy(openedAt = read(file(vault.id)).openedAt))
        return changed
    }

    @Synchronized
    fun delete(id: String) {
        file(id).delete()
    }

    private fun protect(vault: OpenVault, pin: String): Envelope {
        val salt = if (pin.isEmpty()) null else bytes(16)
        val inner = if (salt == null) vault.key else encrypt(stretch(pin, salt, ROUNDS), vault.key, vault.id)
        return Envelope(vault.id, vault.name, salt?.encode(), if (salt == null) 0 else ROUNDS, phoneKey.seal(inner).encode(), contentsOf(vault))
    }

    private fun contentsOf(vault: OpenVault) = encrypt(vault.key, AppJson.encodeToString(vault.data).toByteArray(), vault.id).encode()

    /** After five wrong PINs, each further one doubles the pause, up to an hour. */
    private fun countWrongPin(saved: Envelope): AppError {
        val wrong = saved.wrongPins + 1
        val pause = if (wrong < FREE_TRIES) 0 else minOf(30_000L shl minOf(wrong - FREE_TRIES, 7), 3_600_000L)
        write(saved.copy(wrongPins = wrong, pausedUntil = if (pause == 0L) 0 else now() + pause))
        return if (pause == 0L) WrongPin(FREE_TRIES - wrong) else PinPaused(now() + pause)
    }

    private fun checkNewPin(pin: String) {
        if (pin.isNotEmpty() && !Regex("[0-9]{4,12}").matches(pin)) throw AppError("Use 4 to 12 digits for the PIN.")
    }

    private fun file(id: String) = File(folder, id + SUFFIX)

    private fun read(file: File): Envelope = try {
        AppJson.decodeFromString<Envelope>(file.readText())
    } catch (e: SerializationException) {
        throw VaultDamaged(e)
    } catch (e: java.io.IOException) {
        throw VaultDamaged(e)
    }

    private fun write(envelope: Envelope) = file(envelope.id).writeAtomically(AppJson.encodeToString(envelope))

    private fun bytes(count: Int) = ByteArray(count).also(random::nextBytes)

    /** PBKDF2-HMAC-SHA256. Android's own version crosses into native code several times per round, which takes many times longer. */
    private fun stretch(pin: String, salt: ByteArray, rounds: Int): ByteArray {
        val generator = PKCS5S2ParametersGenerator(SHA256Digest()).apply { init(pin.encodeToByteArray(), salt, rounds) }
        return (generator.generateDerivedMacParameters(256) as KeyParameter).key
    }

    private fun encrypt(key: ByteArray, plain: ByteArray, id: String): ByteArray {
        val nonce = bytes(NONCE)
        val cipher = cipher(Cipher.ENCRYPT_MODE, key, nonce, id)
        return nonce + cipher.doFinal(plain)
    }

    private fun decrypt(key: ByteArray, sealed: ByteArray, id: String): ByteArray {
        if (sealed.size <= NONCE) throw GeneralSecurityException("Too short")
        return cipher(Cipher.DECRYPT_MODE, key, sealed.copyOf(NONCE), id).doFinal(sealed, NONCE, sealed.size - NONCE)
    }

    /** The id is mixed in, so the contents of one vault can't be moved into another. */
    private fun cipher(mode: Int, key: ByteArray, nonce: ByteArray, id: String): Cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
        init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        updateAAD(id.toByteArray())
    }

    private fun ByteArray.encode(): String = Base64.getEncoder().encodeToString(this)
    private fun String.decode(): ByteArray = try {
        Base64.getDecoder().decode(this)
    } catch (e: IllegalArgumentException) {
        throw VaultDamaged(e)
    }

    private companion object {
        const val SUFFIX = ".vault"
        const val ROUNDS = 300_000
        const val NONCE = 12
        const val FREE_TRIES = 5
    }
}
