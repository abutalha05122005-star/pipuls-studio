package com.pipulse.studio

import android.graphics.Bitmap
import android.net.Uri
import android.view.inputmethod.EditorInfo
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import androidx.lifecycle.ViewModelProvider
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import com.pipulse.studio.ui.AppModel
import com.pipulse.studio.ui.DeviceSession
import com.pipulse.studio.ui.Link
import com.pipulse.studio.ui.TerminalSession
import com.pipulse.studio.vault.Device
import com.pipulse.studio.vault.SignIn
import java.io.File
import java.util.Base64
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/**
 * Goes through the app on a phone, against test-server/server.sh. See "Develop" in README.md for how to run it.
 * It leaves a picture of every screen in the app's own folder on the phone.
 */
class AppTest {
    @get:Rule val ui = createEmptyComposeRule()
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val app = instrumentation.targetContext.applicationContext as PiPulseApp
    private val options = InstrumentationRegistry.getArguments()
    private val server get() = options.getString("host") ?: "10.0.2.2"
    private lateinit var activity: ActivityScenario<MainActivity>

    @Before fun startEmpty() {
        app.vaults.list().forEach { app.vaults.delete(it.id) }
        app.knownHosts.list().forEach { app.knownHosts.forget(it.host) }
        activity = ActivityScenario.launch(MainActivity::class.java)
    }

    @After fun stop() = activity.close()

    private val model: AppModel
        get() {
            lateinit var found: AppModel
            activity.onActivity { found = ViewModelProvider(it)[AppModel::class.java] }
            return found
        }

    private fun sees(matcher: SemanticsMatcher) = ui.onAllNodes(matcher).fetchSemanticsNodes(atLeastOneRootRequired = false).isNotEmpty()

    /** Waits until [matcher] is on screen. A phone without hardware support needs its time. */
    private fun waitFor(matcher: SemanticsMatcher): SemanticsNodeInteraction {
        try {
            ui.waitUntil(WAIT) { sees(matcher) }
        } catch (e: Throwable) {
            picture("failed")
            throw AssertionError("Not on screen: ${matcher.description}", e)
        }
        return ui.onAllNodes(matcher)[0]
    }

    private fun waitFor(text: String, part: Boolean = true) = waitFor(hasText(text, part) or hasContentDescription(text, part))

    private fun gone(text: String) = ui.waitUntil(WAIT) { !sees(hasText(text, true)) }
    private fun button(label: String) = hasClickAction() and (hasText(label) or hasContentDescription(label))

    private fun press(label: String) {
        waitFor(button(label)).performClick()
    }

    /** A sheet counts as a dialog too, and the question is on top of it. */
    private fun pressInDialog(label: String) {
        val matcher = button(label) and hasAnyAncestor(isDialog())
        waitFor(matcher)
        ui.onAllNodes(matcher).onLast().performClick()
    }

    private fun fill(label: String, text: String) {
        waitFor(hasSetTextAction() and hasText(label)).performTextReplacement(text)
    }

    private fun picture(name: String) {
        ui.waitForIdle()
        val folder = app.getExternalFilesDir("pictures")!!
        File(folder, "$name.png").outputStream().use { instrumentation.uiAutomation.takeScreenshot().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    /** Types the way a phone keyboard does. */
    private fun typeInTerminal(text: String) {
        activity.onActivity {
            val view = it.currentFocus ?: it.window.decorView.findFocus()
            val keyboard = checkNotNull(view.onCreateInputConnection(EditorInfo())) { "the terminal takes no keyboard" }
            for (line in text.split("\n").dropLast(1)) {
                keyboard.commitText(line, 1)
                keyboard.performEditorAction(EditorInfo.IME_ACTION_DONE)
            }
        }
    }

    private fun keyOfServer(): String {
        val key = options.getString("key")
        assumeTrue("start the test server and pass its key", key != null)
        return String(Base64.getDecoder().decode(key))
    }

    private fun createVault(pin: String) {
        fill("Your name or email", "Test")
        if (pin.isNotEmpty()) fill("PIN (optional)", pin)
        picture("vault-new")
        press("Create vault")
        waitFor("Add your first device")
    }

    @Test fun aVaultWithAPinLocksAndKeepsItsNotes() {
        createVault("4711")
        press("Vault, notes and security")
        press("New note")
        fill("Title", "Wiring")
        fill("Text", "LED on GPIO 17")
        press("Save")
        waitFor("LED on GPIO 17")
        picture("vault-menu")
        press("Lock")

        waitFor("Unlock \"Test\"")
        fill("PIN", "0000")
        press("Unlock")
        waitFor("4 ")
        picture("vault-wrong-pin")
        fill("PIN", "4711")
        press("Unlock")
        waitFor("Add your first device")
        press("Vault, notes and security")
        waitFor("LED on GPIO 17")

        press("Remove PIN")
        waitFor("Remove the PIN?")
        pressInDialog("Remove PIN")
        waitFor("Set a PIN")
        assertFalse(app.vaults.list().single().hasPin)
    }

    @Test fun addsADeviceAndUsesItsTerminal() {
        val key = keyOfServer()
        createVault("")

        // A device with a key, so that the app has to ask for the sudo password.
        press("Add device")
        fill("Name (optional)", "Garage Pi")
        fill("Address", server)
        fill("Port", "2222")
        fill("User name", "pitest")
        press("Private key")
        fill("Private key", key)
        fill("Passphrase of the key, if it has one", "wrong")
        picture("device-new")
        waitFor(button("Save and connect")).performScrollTo().performClick()

        // The wrong passphrase, then a new identity, then it works.
        waitFor("check its passphrase")
        picture("connect-failed")
        press("More for Garage Pi")
        press("Edit")
        waitFor("A private key is saved.")
        fill("Passphrase of the key, if it has one", "key phrase")
        waitFor(button("Save and connect")).performScrollTo().performClick()
        waitFor("Trust Garage Pi?")
        picture("trust")
        press("Trust and connect")
        waitFor("Kernel")
        picture("device")

        // Terminal
        press("Terminal")
        waitFor("Quick commands")
        val session = (model.link as Link.Online).session
        ui.waitUntil(WAIT) { session.terminal.state == TerminalSession.State.OPEN }
        typeInTerminal("rm -rf ~/pipulse-ui; mkdir ~/pipulse-ui; cd ~/pipulse-ui; echo 'first line' > notes.txt; ls -la --color; stty size\n")
        press("Quick commands")
        waitFor("Add command")
        picture("quick-commands")
        press("Add command")
        fill("Name", "Mark")
        fill("Command", "touch from-quick-command")
        press("Save")
        waitFor("touch from-quick-command").performClick()
        typeInTerminal("sleep 100\n")
        Thread.sleep(1500)
        press("Ctrl+C")
        typeInTerminal("touch after-ctrl-c\n")
        Thread.sleep(3000)
        picture("terminal")

        // The connection is lost.
        typeInTerminal("kill -9 \$(ps -o ppid= -p \$PPID) \$PPID\n")
        waitFor("Not connected")
        press("Choose a device")
        waitFor("was lost")
        picture("lost")
        press("Try again")
        waitFor("Kernel")
        press("Disconnect")
        waitFor(button("Connect"))
        assertEquals(0, ui.onAllNodesWithText("Kernel").fetchSemanticsNodes().size)
    }

    /** Opens a vault that has its device already. A device with a key makes the app ask for the sudo password. */
    private fun connect(): DeviceSession {
        val key = keyOfServer()
        activity.close()
        val vault = app.vaults.create("Test", "")
        app.vaults.save(vault.with(vault.data.copy(devices = listOf(Device(name = "Garage Pi", host = server, port = 2222, username = "pitest", signIn = SignIn.KEY, privateKey = key, passphrase = "key phrase")))))
        activity = ActivityScenario.launch(MainActivity::class.java)
        press("Connect")
        press("Trust and connect")
        waitFor("Kernel")
        return (model.link as Link.Online).session
    }

    @Test fun changesFiles() {
        val session = connect()
        // The zero puts it at the top of the list.
        val folder = "0-ui-${System.currentTimeMillis()}"
        press("Files")
        press("New folder")
        fill("Name", folder)
        press("Create")
        press(folder)
        waitFor("This folder is empty")
        val notes = File(app.cacheDir, "notes.txt").apply { writeText("first line\n") }
        activity.onActivity { session.upload(listOf(Uri.fromFile(notes))) }
        waitFor("1 file was uploaded.")
        gone("1 file was uploaded.")
        picture("files")
        waitFor(hasText("notes.txt")).performClick()
        press("View or edit text")
        waitFor(hasSetTextAction() and hasText("first line", true)).performTextReplacement("first line\nsecond line\n")
        waitFor("Not saved")
        picture("editor")
        press("Save")
        gone("Not saved")
        press("Close")
        gone("second line")

        // Up from the phone and down again, with the question about replacing in between.
        val source = File(app.cacheDir, "upload.bin").apply { writeBytes(ByteArray(300_000) { it.toByte() }) }
        activity.onActivity { session.upload(listOf(Uri.fromFile(source))) }
        waitFor("1 file was uploaded.")
        activity.onActivity { session.upload(listOf(Uri.fromFile(source))) }
        waitFor("Replace this file?")
        picture("replace")
        press("Skip")
        waitFor("0 files were uploaded.")
        waitFor(hasText("upload.bin")).performClick()
        waitFor("Download to this phone")
        picture("file-actions")
        press("Download to this phone")
        waitFor("is in Download/PiPulse.")
        app.contentResolver.query(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, arrayOf("_size"), "_display_name like 'upload%'", null, "_id desc")!!.use {
            assertTrue(it.moveToFirst())
            assertEquals(300_000, it.getInt(0))
        }
        activity.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        press("More for $folder")
        press("Delete")
        waitFor("Delete \"$folder\"?")
        pressInDialog("Delete")
        waitFor("was deleted.")
    }

    @Test fun keepsTypedTextWhenTheConnectionDrops() {
        val session = connect()
        val folder = "0-lost-${System.currentTimeMillis()}"
        press("Files")
        press("New folder")
        fill("Name", folder)
        press("Create")
        press(folder)
        waitFor("This folder is empty")
        val notes = File(app.cacheDir, "notes.txt").apply { writeText("first line\n") }
        activity.onActivity { session.upload(listOf(Uri.fromFile(notes))) }
        waitFor(hasText("notes.txt")).performClick()
        press("View or edit text")
        waitFor(hasSetTextAction() and hasText("first line", true)).performTextReplacement("typed on the train\n")
        activity.onActivity { session.close() }
        waitFor("Your text is still here")
        picture("editor-offline")
        press("Reconnect")
        gone("Your text is still here")
        waitFor("Not saved")
        press("Save")
        gone("Not saved")
        press("Close")
        val again = (model.link as Link.Online).session
        assertTrue(again !== session)
        activity.onActivity { again.openFolder("/home/pitest/$folder") }
        waitFor(hasText("notes.txt")).performClick()
        press("View or edit text")
        waitFor("typed on the train")
        press("Close")
        activity.onActivity { again.openFolder("/home/pitest") }
        press("More for $folder")
        press("Delete")
        pressInDialog("Delete")
        waitFor("was deleted.")
    }

    @Test fun usesEditedSettingsAndForgetsDeletedDevices() {
        val key = keyOfServer()
        activity.close()
        val vault = app.vaults.create("Test", "")
        val device = Device(name = "Garage Pi", host = server, port = 2222, username = "pitest", signIn = SignIn.KEY, privateKey = key, passphrase = "wrong")
        app.vaults.save(vault.with(vault.data.copy(devices = listOf(device))))
        activity = ActivityScenario.launch(MainActivity::class.java)
        press("Connect")
        waitFor("check its passphrase")

        // Saving alone must be enough for "Try again".
        press("More for Garage Pi")
        press("Edit")
        fill("Passphrase of the key, if it has one", "key phrase")
        waitFor(button("Save")).performScrollTo().performClick()
        press("Try again")
        press("Trust and connect")
        waitFor("Kernel")
        press("Disconnect")

        // Deleting a device also stops connecting to it, so it can't come back.
        press("Connect")
        val current = model
        activity.onActivity { current.deleteDevice(device) }
        waitFor("Add your first device")
        Thread.sleep(10_000)
        waitFor("Add your first device")
        assertEquals(emptyList<Device>(), app.vaults.open(vault.id).data.devices)
    }

    @Test fun controlsServicesAndPins() {
        val session = connect()

        // Services
        press("Control")
        waitFor("cron")
        picture("services")
        fill("Find a service", "nginx")
        gone("cron")
        waitFor(hasText("nginx") and hasClickAction() and !hasSetTextAction()).performClick()
        press("Start")
        waitFor("sudo password")
        picture("sudo")
        fill("Password for pitest", "wrong")
        press("Continue")
        waitFor("That password was not accepted")
        fill("Password for pitest", "correct horse")
        press("Continue")
        waitFor(button("Stop"))
        press("Logs")
        waitFor("line 3 for nginx.service")
        picture("log")
        activity.onActivity { session.log = null }
        press("Stop")
        waitFor("Stop nginx?")
        pressInDialog("Stop")
        waitFor(button("Start"))

        // Network
        press("Network")
        waitFor("Tailscale")
        waitFor("laptop")
        ui.onAllNodes(button("Ping"))[0].performClick()
        waitFor("5 ms, direct")
        picture("network")

        // Pins
        press("GPIO")
        waitFor("GPIO 4")
        picture("gpio")
        ui.onAllNodes(button("Use as output"))[2].performClick()
        waitFor("as an output?")
        picture("gpio-question")
        press("Set high")
        waitFor("GPIO 4 high")
        picture("gpio-changed")
    }

    private companion object {
        const val WAIT = 60_000L
    }
}
