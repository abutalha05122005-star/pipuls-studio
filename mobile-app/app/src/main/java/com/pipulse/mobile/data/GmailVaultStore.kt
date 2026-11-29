package com.pipulse.mobile.data

import android.accounts.AccountManager
import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import com.pipulse.mobile.model.AuthType
import com.pipulse.mobile.model.CloudNote
import com.pipulse.mobile.model.GmailProfileSummary
import com.pipulse.mobile.model.GmailWorkspace
import com.pipulse.mobile.model.QuickCommand
import com.pipulse.mobile.model.SavedDevice
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.GeneralSecurityException
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec

interface VaultCipher {
  fun encrypt(plainText: String): String
  fun decrypt(cipherText: String): String
}

class AndroidKeyStoreCipher(
  private val keyAlias: String = DEFAULT_ALIAS,
) : VaultCipher {

  private fun getOrCreateKey(): SecretKey {
    val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
    val existing = keyStore.getKey(keyAlias, null) as? SecretKey
    if (existing != null) return existing

    val keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
    val spec = KeyGenParameterSpec.Builder(
      keyAlias,
      KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
    )
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .setRandomizedEncryptionRequired(true)
      .build()
    keyGenerator.init(spec)
    return keyGenerator.generateKey()
  }

  override fun encrypt(plainText: String): String {
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
    val iv = cipher.iv
    val encrypted = cipher.doFinal(plainText.toByteArray(Charsets.UTF_8))
    val encoder = Base64.getEncoder()
    return "$PAYLOAD_VERSION:${encoder.encodeToString(iv)}:${encoder.encodeToString(encrypted)}"
  }

  override fun decrypt(cipherText: String): String {
    val parts = cipherText.split(':')
    if (parts.size != 3 || parts[0] != PAYLOAD_VERSION) {
      throw GeneralSecurityException("Unsupported vault payload format")
    }
    val decoder = Base64.getDecoder()
    val iv = decoder.decode(parts[1])
    val encrypted = decoder.decode(parts[2])
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
    val decrypted = cipher.doFinal(encrypted)
    return String(decrypted, Charsets.UTF_8)
  }

  companion object {
    private const val ANDROID_KEYSTORE = "AndroidKeyStore"
    private const val DEFAULT_ALIAS = "pipulse_gmail_vault_aes256_v1"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val PAYLOAD_VERSION = "v1"
    private const val GCM_TAG_BITS = 128
  }
}

sealed interface SignInResult {
  data class Success(val workspace: GmailWorkspace) : SignInResult
  data class PinRequired(val account: GmailProfileSummary) : SignInResult
  data class Error(val message: String) : SignInResult
}

class GmailVaultStore(
  private val storageDir: File,
  private val cipher: VaultCipher = AndroidKeyStoreCipher(),
) {
  constructor(context: Context) : this(File(context.filesDir, "pipulse_vault"))

  private val vaultsDir = File(storageDir, "accounts")
  private val indexFile = File(storageDir, "accounts_index.enc")
  private val activeSessionFile = File(storageDir, "active_session.enc")

  init {
    vaultsDir.mkdirs()
  }

  fun getSavedAccounts(): List<GmailProfileSummary> {
    if (!indexFile.exists()) return emptyList()
    return runCatching {
      val decrypted = cipher.decrypt(indexFile.readText(Charsets.UTF_8))
      val array = JSONArray(decrypted)
      buildList {
        for (i in 0 until array.length()) {
          val obj = array.getJSONObject(i)
          add(
            GmailProfileSummary(
              email = obj.getString("email"),
              displayName = obj.optString("displayName", ""),
              hasPin = obj.optBoolean("hasPin", false),
              signedInAt = obj.optLong("signedInAt", 0L),
            )
          )
        }
      }.sortedByDescending { it.signedInAt }
    }.getOrDefault(emptyList())
  }

  fun restoreActiveSession(): GmailWorkspace? {
    if (!activeSessionFile.exists()) return null
    val email = runCatching {
      cipher.decrypt(activeSessionFile.readText(Charsets.UTF_8)).trim().lowercase()
    }.getOrNull().orEmpty()
    if (!isValidGmail(email)) return null
    return loadWorkspace(email)
  }

  fun signIn(emailRaw: String, displayNameRaw: String, pinRaw: String): SignInResult {
    val email = normalizeEmail(emailRaw)
    if (!isValidGmail(email)) {
      return SignInResult.Error("Enter a valid @gmail.com or @googlemail.com address.")
    }
    val pin = pinRaw.trim()
    if (!isValidPin(pin)) {
      return SignInResult.Error("Vault PIN must be 4 to 6 digits (or leave blank).")
    }

    val existing = loadWorkspace(email)
    val now = System.currentTimeMillis()
    if (existing != null) {
      if (!existing.pinHash.isNullOrBlank()) {
        if (pin.isEmpty()) {
          return SignInResult.PinRequired(
            GmailProfileSummary(
              email = existing.email,
              displayName = existing.displayName,
              hasPin = true,
              signedInAt = existing.signedInAt,
            )
          )
        }
        val salt = existing.pinSalt.orEmpty()
        if (!verifyPin(pin, salt, existing.pinHash)) {
          return SignInResult.Error("Incorrect Vault PIN for $email.")
        }
      }
      val resolvedName = displayNameRaw.trim().ifEmpty { existing.displayName.ifEmpty { defaultNameFromEmail(email) } }
      val updated = existing.copy(displayName = resolvedName, signedInAt = now)
      saveWorkspace(updated)
      setActiveSessionEmail(email)
      return SignInResult.Success(updated)
    }

    val resolvedName = displayNameRaw.trim().ifEmpty { defaultNameFromEmail(email) }
    val (salt, hash) = if (pin.isNotEmpty()) {
      val s = generateSaltBase64()
      s to hashPin(pin, s)
    } else {
      null to null
    }
    val created = GmailWorkspace(
      email = email,
      displayName = resolvedName,
      pinHash = hash,
      pinSalt = salt,
      signedInAt = now,
      devices = emptyList(),
      quickCommands = GmailWorkspace.defaultQuickCommands(),
      notes = emptyList(),
    )
    saveWorkspace(created)
    setActiveSessionEmail(email)
    return SignInResult.Success(created)
  }

  fun saveWorkspace(workspace: GmailWorkspace) {
    val encrypted = cipher.encrypt(serializeWorkspace(workspace))
    writeAtomic(vaultFileFor(workspace.email), encrypted)

    val existingAccounts = getSavedAccounts().filterNot { it.email.equals(workspace.email, ignoreCase = true) }
    val updatedAccounts = listOf(
      GmailProfileSummary(
        email = workspace.email,
        displayName = workspace.displayName,
        hasPin = !workspace.pinHash.isNullOrBlank(),
        signedInAt = workspace.signedInAt,
      )
    ) + existingAccounts
    saveAccountsIndex(updatedAccounts)
  }

  fun updateVaultPin(workspace: GmailWorkspace, newPinRaw: String): Result<GmailWorkspace> {
    val pin = newPinRaw.trim()
    if (!isValidPin(pin)) {
      return Result.failure(IllegalArgumentException("Vault PIN must be 4 to 6 digits (or blank to disable)."))
    }
    val updated = if (pin.isEmpty()) {
      workspace.copy(pinHash = null, pinSalt = null)
    } else {
      val salt = generateSaltBase64()
      workspace.copy(pinHash = hashPin(pin, salt), pinSalt = salt)
    }
    saveWorkspace(updated)
    return Result.success(updated)
  }

  fun lockOrSignOut() {
    if (activeSessionFile.exists()) {
      activeSessionFile.delete()
    }
  }

  fun deleteAccountVault(emailRaw: String) {
    val email = normalizeEmail(emailRaw)
    val file = vaultFileFor(email)
    if (file.exists()) file.delete()
    val remaining = getSavedAccounts().filterNot { it.email.equals(email, ignoreCase = true) }
    saveAccountsIndex(remaining)
    val active = runCatching {
      if (activeSessionFile.exists()) cipher.decrypt(activeSessionFile.readText(Charsets.UTF_8)).trim() else ""
    }.getOrDefault("")
    if (active.equals(email, ignoreCase = true)) {
      lockOrSignOut()
    }
  }

  private fun setActiveSessionEmail(email: String) {
    writeAtomic(activeSessionFile, cipher.encrypt(normalizeEmail(email)))
  }

  private fun saveAccountsIndex(accounts: List<GmailProfileSummary>) {
    val array = JSONArray()
    accounts.forEach { acc ->
      array.put(
        JSONObject().apply {
          put("email", acc.email)
          put("displayName", acc.displayName)
          put("hasPin", acc.hasPin)
          put("signedInAt", acc.signedInAt)
        }
      )
    }
    writeAtomic(indexFile, cipher.encrypt(array.toString()))
  }

  private fun loadWorkspace(email: String): GmailWorkspace? {
    val file = vaultFileFor(email)
    if (!file.exists()) return null
    return runCatching {
      val decrypted = cipher.decrypt(file.readText(Charsets.UTF_8))
      deserializeWorkspace(decrypted)
    }.getOrNull()
  }

  private fun vaultFileFor(email: String): File {
    val digest = MessageDigest.getInstance("SHA-256")
      .digest(normalizeEmail(email).toByteArray(Charsets.UTF_8))
      .joinToString("") { "%02x".format(it) }
    return File(vaultsDir, "$digest.enc")
  }

  private fun writeAtomic(target: File, content: String) {
    target.parentFile?.mkdirs()
    val tmp = File(target.parentFile, "${target.name}.tmp")
    tmp.writeText(content, Charsets.UTF_8)
    if (target.exists()) target.delete()
    if (!tmp.renameTo(target)) {
      target.writeText(content, Charsets.UTF_8)
      tmp.delete()
    }
  }

  private fun serializeWorkspace(ws: GmailWorkspace): String {
    val root = JSONObject()
    root.put("email", ws.email)
    root.put("displayName", ws.displayName)
    if (ws.pinHash != null) root.put("pinHash", ws.pinHash)
    if (ws.pinSalt != null) root.put("pinSalt", ws.pinSalt)
    root.put("signedInAt", ws.signedInAt)

    val devicesArr = JSONArray()
    ws.devices.forEach { d ->
      devicesArr.put(
        JSONObject().apply {
          put("id", d.id)
          put("name", d.name)
          put("host", d.host)
          put("port", d.port)
          put("username", d.username)
          put("password", d.password)
          put("privateKeyPem", d.privateKeyPem)
          put("keyPassphrase", d.keyPassphrase)
          put("authType", d.authType.wireName)
          put("lastConnectedAt", d.lastConnectedAt)
        }
      )
    }
    root.put("devices", devicesArr)

    val cmdsArr = JSONArray()
    ws.quickCommands.forEach { cmd ->
      cmdsArr.put(
        JSONObject().apply {
          put("id", cmd.id)
          put("label", cmd.label)
          put("command", cmd.command)
        }
      )
    }
    root.put("quickCommands", cmdsArr)

    val notesArr = JSONArray()
    ws.notes.forEach { note ->
      notesArr.put(
        JSONObject().apply {
          put("id", note.id)
          put("title", note.title)
          put("body", note.body)
          put("updatedAt", note.updatedAt)
        }
      )
    }
    root.put("notes", notesArr)
    return root.toString()
  }

  private fun deserializeWorkspace(rawJson: String): GmailWorkspace {
    val root = JSONObject(rawJson)
    val devices = buildList {
      val arr = root.optJSONArray("devices") ?: JSONArray()
      for (i in 0 until arr.length()) {
        val o = arr.getJSONObject(i)
        add(
          SavedDevice(
            id = o.getString("id"),
            name = o.getString("name"),
            host = o.getString("host"),
            port = o.optInt("port", 22),
            username = o.getString("username"),
            password = o.optString("password", ""),
            privateKeyPem = o.optString("privateKeyPem", ""),
            keyPassphrase = o.optString("keyPassphrase", ""),
            authType = AuthType.fromWire(o.optString("authType", "password")),
            lastConnectedAt = o.optLong("lastConnectedAt", 0L),
          )
        )
      }
    }

    val quickCommands = if (root.has("quickCommands")) {
      val arr = root.getJSONArray("quickCommands")
      buildList {
        for (i in 0 until arr.length()) {
          val o = arr.getJSONObject(i)
          add(
            QuickCommand(
              id = o.getString("id"),
              label = o.getString("label"),
              command = o.getString("command"),
            )
          )
        }
      }
    } else {
      GmailWorkspace.defaultQuickCommands()
    }

    val notes = buildList {
      val arr = root.optJSONArray("notes") ?: JSONArray()
      for (i in 0 until arr.length()) {
        val o = arr.getJSONObject(i)
        add(
          CloudNote(
            id = o.getString("id"),
            title = o.getString("title"),
            body = o.getString("body"),
            updatedAt = o.optLong("updatedAt", 0L),
          )
        )
      }
    }

    return GmailWorkspace(
      email = root.getString("email"),
      displayName = root.optString("displayName", ""),
      pinHash = root.optString("pinHash", "").ifEmpty { null },
      pinSalt = root.optString("pinSalt", "").ifEmpty { null },
      signedInAt = root.optLong("signedInAt", 0L),
      devices = devices,
      quickCommands = quickCommands,
      notes = notes,
    )
  }

  companion object {
    private val GMAIL_REGEX = Regex("^[a-z0-9._%+-]+@(gmail\\.com|googlemail\\.com)$")
    private val PIN_REGEX = Regex("^\\d{4,6}$")
    private const val PBKDF2_ITERATIONS = 10_000
    private const val PBKDF2_KEY_BITS = 256

    fun normalizeEmail(raw: String): String = raw.trim().lowercase()

    fun isValidGmail(email: String): Boolean = GMAIL_REGEX.matches(normalizeEmail(email))

    fun isValidPin(pin: String): Boolean = pin.isEmpty() || PIN_REGEX.matches(pin.trim())

    fun defaultNameFromEmail(email: String): String {
      val local = normalizeEmail(email).substringBefore('@')
      return local.split('.', '_', '-').firstOrNull { it.isNotBlank() }
        ?.replaceFirstChar { it.uppercase() }
        ?: "User"
    }

    fun listDeviceGoogleAccounts(context: Context): List<String> {
      return runCatching {
        @Suppress("MissingPermission")
        val accounts = AccountManager.get(context).getAccountsByType("com.google")
        accounts.map { normalizeEmail(it.name) }
          .filter { isValidGmail(it) }
          .distinct()
      }.getOrDefault(emptyList())
    }

    private fun generateSaltBase64(): String {
      val bytes = ByteArray(16)
      SecureRandom().nextBytes(bytes)
      return Base64.getEncoder().encodeToString(bytes)
    }

    private fun hashPin(pin: String, saltBase64: String): String {
      val salt = Base64.getDecoder().decode(saltBase64)
      val spec = PBEKeySpec(pin.toCharArray(), salt, PBKDF2_ITERATIONS, PBKDF2_KEY_BITS)
      val factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
      val derived = factory.generateSecret(spec).encoded
      return Base64.getEncoder().encodeToString(derived)
    }

    private fun verifyPin(pin: String, saltBase64: String, expectedHash: String): Boolean {
      if (saltBase64.isEmpty() || expectedHash.isEmpty()) return false
      val actual = hashPin(pin, saltBase64)
      return MessageDigest.isEqual(
        actual.toByteArray(Charsets.UTF_8),
        expectedHash.toByteArray(Charsets.UTF_8),
      )
    }
  }
}
