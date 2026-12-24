package com.pipulse.studio

import com.pipulse.studio.vault.Device
import com.pipulse.studio.vault.Note
import com.pipulse.studio.vault.PhoneKey
import com.pipulse.studio.vault.PinPaused
import com.pipulse.studio.vault.VaultDamaged
import com.pipulse.studio.vault.VaultStore
import com.pipulse.studio.vault.WrongPin
import java.io.File
import java.security.GeneralSecurityException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Stands in for the Android Keystore. A phone can only open what the same phone sealed. */
class FakePhoneKey(private val phone: Byte = 7) : PhoneKey {
    override fun seal(plain: ByteArray) = byteArrayOf(phone) + plain.map { (it.toInt() xor 0x5a).toByte() }
    override fun open(sealed: ByteArray): ByteArray {
        if (sealed[0] != phone) throw GeneralSecurityException("another phone")
        return sealed.drop(1).map { (it.toInt() xor 0x5a).toByte() }.toByteArray()
    }
}

class VaultStoreTest {
    @get:Rule val folder = TemporaryFolder()
    private var time = 1_000_000L
    private fun store(key: PhoneKey = FakePhoneKey()) = VaultStore(folder.root, key) { time }
    private val file: File get() = folder.root.listFiles()!!.single()

    @Test fun `keeps devices and notes, and writes nothing readable`() {
        val vault = store().create("Home", "")
        store().save(vault.with(vault.data.copy(devices = listOf(Device(name = "Kitchen Pi", password = "hunter22")), notes = listOf(Note(title = "Wiring", body = "LED on 17", updatedAt = 1)))))
        val opened = store().open(vault.id)
        assertEquals("hunter22", opened.data.devices.single().password)
        assertEquals("LED on 17", opened.data.notes.single().body)
        for (secret in listOf("Kitchen", "hunter22", "Wiring", "LED")) assertFalse(secret in file.readText())
        assertEquals(listOf(file.name), folder.root.list()!!.toList())
    }

    @Test fun `needs the PIN, and pauses after five wrong ones`() {
        val vault = store().create("Home", "4821")
        for (left in 4 downTo 1) assertEquals(left, assertThrows(WrongPin::class.java) { store().open(vault.id, "0000") }.attemptsLeft)
        assertEquals(time + 30_000, assertThrows(PinPaused::class.java) { store().open(vault.id, "0000") }.until)
        // The right PIN has to wait too, also after the app restarts.
        assertThrows(PinPaused::class.java) { store().open(vault.id, "4821") }
        time += 30_000
        assertEquals(time + 60_000, assertThrows(PinPaused::class.java) { store().open(vault.id, "0000") }.until)
        time += 60_000
        assertTrue(store().open(vault.id, "4821").hasPin)
        assertEquals(4, assertThrows(WrongPin::class.java) { store().open(vault.id, "0000") }.attemptsLeft)
    }

    @Test fun `changes and removes the PIN without losing anything`() {
        var vault = store().create("Home", "4821")
        vault = vault.with(vault.data.copy(devices = listOf(Device(name = "Pi"))))
        store().save(vault)
        vault = store().changePin(vault, "123456")
        assertThrows(WrongPin::class.java) { store().open(vault.id, "4821") }
        assertEquals("Pi", store().open(vault.id, "123456").data.devices.single().name)
        store().changePin(vault, "")
        assertEquals("Pi", store().open(vault.id).data.devices.single().name)
        assertThrows(AppError::class.java) { store().changePin(vault, "12a4") }
    }

    @Test fun `keeps a damaged file and never writes over it`() {
        val vault = store().create("Home", "")
        val broken = file.readText().replace("\"contents\":\"", "\"contents\":\"AAAA")
        file.writeText(broken)
        assertThrows(VaultDamaged::class.java) { store().open(vault.id) }
        assertEquals(broken, file.readText())
        file.writeText("{ half a fi")
        assertTrue(store().list().single().isDamaged)
        assertThrows(VaultDamaged::class.java) { store().save(vault) }
        assertEquals("{ half a fi", file.readText())
    }

    @Test fun `can't be opened on another phone`() {
        val vault = store().create("Home", "")
        assertThrows(VaultDamaged::class.java) { store(FakePhoneKey(9)).open(vault.id) }
    }

    @Test fun `keeps vaults apart`() {
        val first = store().create("Home", "")
        assertThrows(AppError::class.java) { store().create(" home ", "") }
        time++
        val second = store().create("Work", "1234")
        assertEquals(listOf("Work", "Home"), store().list().map { it.name })
        store().delete(second.id)
        assertEquals(first.id, store().list().single().id)
    }
}
