package com.pipulse.mobile

import com.pipulse.mobile.data.GmailVaultStore
import com.pipulse.mobile.data.SignInResult
import com.pipulse.mobile.data.VaultCipher
import com.pipulse.mobile.model.AuthType
import com.pipulse.mobile.model.CloudNote
import com.pipulse.mobile.model.SavedDevice
import com.pipulse.mobile.ssh.PiSshClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.spec.GCMParameterSpec

class PiPulseUnitTests {

  @get:Rule
  val tempFolder = TemporaryFolder()

  private class TestAesGcmCipher : VaultCipher {
    private val key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
    private val random = SecureRandom()

    override fun encrypt(plainText: String): String {
      val iv = ByteArray(12).also { random.nextBytes(it) }
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(128, iv))
      val enc = cipher.doFinal(plainText.toByteArray(Charsets.UTF_8))
      return "v1:${Base64.getEncoder().encodeToString(iv)}:${Base64.getEncoder().encodeToString(enc)}"
    }

    override fun decrypt(cipherText: String): String {
      val parts = cipherText.split(':')
      val iv = Base64.getDecoder().decode(parts[1])
      val enc = Base64.getDecoder().decode(parts[2])
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
      return String(cipher.doFinal(enc), Charsets.UTF_8)
    }
  }

  @Test
  fun gmailAndPinValidation_worksStrictly() {
    assertTrue(GmailVaultStore.isValidGmail("User.Name+pi@gmail.com"))
    assertTrue(GmailVaultStore.isValidGmail("admin@googlemail.com"))
    assertFalse(GmailVaultStore.isValidGmail("admin@yahoo.com"))
    assertFalse(GmailVaultStore.isValidGmail("not-an-email"))

    assertTrue(GmailVaultStore.isValidPin(""))
    assertTrue(GmailVaultStore.isValidPin("1234"))
    assertTrue(GmailVaultStore.isValidPin("123456"))
    assertFalse(GmailVaultStore.isValidPin("123"))
    assertFalse(GmailVaultStore.isValidPin("12ab"))
  }

  @Test
  fun vaultStore_encryptsDevicesAndEnforcesPinPerGmail() {
    val store = GmailVaultStore(tempFolder.newFolder("vault"), TestAesGcmCipher())
    assertTrue(store.getSavedAccounts().isEmpty())

    val initial = store.signIn("talha@gmail.com", "Talha", "4242") as SignInResult.Success
    assertTrue("New account must start with zero fake devices", initial.workspace.devices.isEmpty())

    val updated = initial.workspace.copy(
      devices = listOf(
        SavedDevice(
          id = "pi-1",
          name = "Home Pi 5",
          host = "192.168.1.50",
          port = 22,
          username = "pi",
          password = "super-secret-password",
          authType = AuthType.PASSWORD,
        )
      ),
      notes = listOf(CloudNote("n-1", "GPIO", "Pin 17 relay", 1000L)),
    )
    store.saveWorkspace(updated)
    store.lockOrSignOut()
    assertNull(store.restoreActiveSession())

    val pinReq = store.signIn("talha@gmail.com", "", "")
    assertTrue(pinReq is SignInResult.PinRequired)

    val wrongPin = store.signIn("talha@gmail.com", "", "0000")
    assertTrue(wrongPin is SignInResult.Error)

    val unlocked = store.signIn("talha@gmail.com", "", "4242") as SignInResult.Success
    assertEquals(1, unlocked.workspace.devices.size)
    assertEquals("super-secret-password", unlocked.workspace.devices[0].password)
    assertEquals("Pin 17 relay", unlocked.workspace.notes[0].body)
  }

  @Test
  fun tailscaleDetection_identifiesTailnetHosts() {
    assertTrue(SavedDevice.isTailscaleAddress("100.104.28.64"))
    assertTrue(SavedDevice.isTailscaleAddress("100.64.0.1"))
    assertTrue(SavedDevice.isTailscaleAddress("kali.tailnet-abc.ts.net"))
    assertFalse(SavedDevice.isTailscaleAddress("192.168.68.101"))
    assertFalse(SavedDevice.isTailscaleAddress("raspberrypi.local"))
  }

  @Test
  fun sshParsers_cleanAnsiAndParseGpio() {
    val cleaned = PiSshClient.cleanAnsiOutput("\u001B[01;32mpi@pi\u001B[00m:\u001B[01;34m~ $\u001B[00m ls\r\n")
    assertEquals("pi@pi:~ $ ls\n", cleaned)

    val pinctrlPin = PiSshClient.parseGpioLine("17: op    -- | hi // GPIO17 = output")
    assertNotNull(pinctrlPin)
    assertEquals(17, pinctrlPin!!.pin)
    assertEquals("HIGH", pinctrlPin.level)
    assertEquals("op", pinctrlPin.mode)

    val raspiPin = PiSshClient.parseGpioLine("GPIO 27: level=0 fsel=0 func=INPUT pull=DOWN")
    assertNotNull(raspiPin)
    assertEquals(27, raspiPin!!.pin)
    assertEquals("LOW", raspiPin.level)
    assertEquals("ip", raspiPin.mode)
  }
}
