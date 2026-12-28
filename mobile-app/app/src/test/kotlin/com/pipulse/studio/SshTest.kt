package com.pipulse.studio

import com.pipulse.studio.ops.FileChanged
import com.pipulse.studio.ops.FileExists
import com.pipulse.studio.ops.RemoteFile
import com.pipulse.studio.ops.RemoteFiles
import com.pipulse.studio.ops.drive
import com.pipulse.studio.ops.network
import com.pipulse.studio.ops.pins
import com.pipulse.studio.ops.vitals
import com.pipulse.studio.ssh.ChangedHost
import com.pipulse.studio.ssh.KnownHosts
import com.pipulse.studio.ssh.NotConnected
import com.pipulse.studio.ssh.SshConnection
import com.pipulse.studio.ssh.SudoPasswordNeeded
import com.pipulse.studio.ssh.UnknownHost
import com.pipulse.studio.ssh.quote
import com.pipulse.studio.vault.Device
import com.pipulse.studio.vault.SignIn
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.net.Socket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** These run against the real OpenSSH server from test-server/server.sh, and are skipped when it is not running. */
class SshTest {
    @get:Rule val folder = TemporaryFolder()
    private val known by lazy { KnownHosts(File(folder.root, "hosts.json")) }
    private val open = mutableListOf<SshConnection>()

    /** sudo asks this user for a password. */
    private val asked = Device(name = "Pi", host = "127.0.0.1", port = 2222, username = "pitest", password = "correct horse")

    /** sudo asks this user for nothing. */
    private val free by lazy { asked.copy(username = "pifree", password = "", signIn = SignIn.KEY, privateKey = File("/tmp/pipulse-sshd/client_key").readText(), passphrase = "key phrase") }

    @Before fun needsServer() = assumeTrue("the test server is not running", runCatching { Socket("127.0.0.1", 2222).close() }.isSuccess)
    @After fun close() = open.forEach { it.close() }

    private suspend fun connect(device: Device): SshConnection {
        val connection = try {
            SshConnection.open(device, known)
        } catch (e: UnknownHost) {
            known.trust(e.identity)
            SshConnection.open(device, known)
        }
        return connection.also(open::add)
    }

    private suspend inline fun <reified T : Throwable> fails(crossinline work: suspend () -> Unit): T {
        try {
            work()
        } catch (e: Throwable) {
            if (e is T) return e
            throw e
        }
        fail("Expected ${T::class.simpleName}")
        throw AssertionError()
    }

    @Test fun `asks before trusting, then refuses a changed identity`() = runBlocking<Unit> {
        val unknown = fails<UnknownHost> { SshConnection.open(asked, known) }
        val real = ProcessBuilder("ssh-keygen", "-lf", "/tmp/pipulse-sshd/host_key.pub").start().inputStream.reader().readText()
        assertTrue(real, unknown.identity.fingerprint in real)
        assertEquals("ssh-ed25519", unknown.identity.type)
        connect(asked)
        // A new list reads the saved file.
        assertEquals("[127.0.0.1]:2222", KnownHosts(File(folder.root, "hosts.json")).list().single().host)

        ProcessBuilder("ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", "${folder.root}/other").start().waitFor()
        known.trust(unknown.identity.copy(key = File(folder.root, "other.pub").readText().split(' ')[1]))
        val changed = fails<ChangedHost> { SshConnection.open(asked, known) }
        assertEquals(unknown.identity.fingerprint, changed.identity.fingerprint)
    }

    @Test fun `explains why signing in failed`() = runBlocking<Unit> {
        connect(asked)
        assertTrue("refused the password" in fails<AppError> { connect(asked.copy(password = "wrong")) }.message!!)
        assertTrue("passphrase" in fails<AppError> { connect(free.copy(passphrase = "wrong")) }.message!!)
        assertTrue("refused this key" in fails<AppError> { connect(free.copy(privateKey = File("/tmp/pipulse-sshd/other_key").readText(), passphrase = "")) }.message!!)
        assertTrue("private key can't be read" in fails<AppError> { connect(free.copy(privateKey = "not a key")) }.message!!)
        assertTrue("nothing accepts SSH" in fails<AppError> { connect(asked.copy(port = 2)) }.message!!)
        assertTrue("could not be found" in fails<AppError> { connect(asked.copy(host = "no-such-host.invalid")) }.message!!)
    }

    @Test fun `runs commands with exact output, input and exit codes`() = runBlocking<Unit> {
        val ssh = connect(free)
        val result = ssh.run("cat; echo problem >&2; exit 3", "żółć ✓\n".toByteArray())
        assertEquals(listOf("żółć ✓\n", "problem\n", 3), listOf(result.output, result.errors, result.exitCode))
        assertEquals(3_000_000, ssh.run("head -c 3000000 /dev/zero | tr '\\0' x").output.length)
        assertEquals("it's; $(x)", ssh.run("printf %s ${quote("it's; $(x)")}").output)
        assertEquals((1..12).map { "$it\n" }, (1..12).map { async { ssh.run("sleep 0.1; echo $it").output } }.awaitAll())
        assertTrue("longer than 1 seconds" in fails<AppError> { ssh.run("sleep 5", timeoutMs = 1000) }.message!!)
        assertEquals("ok\n", ssh.run("echo ok").output)
    }

    @Test fun `becomes root with and without a password`() = runBlocking<Unit> {
        assertEquals("root\n", connect(free).sudo("whoami").output)
        val ssh = connect(asked)
        assertEquals("root\n", ssh.sudo("whoami").output)
        assertFalse("correct horse" in ssh.sudo("ps axww -o args").output)

        // Signed in with a key, so the app does not know the password yet.
        val key = connect(free.copy(username = "pitest"))
        fails<SudoPasswordNeeded> { key.sudo("whoami") }
        fails<SudoPasswordNeeded> { key.setSudoPassword("wrong") }
        key.setSudoPassword("correct horse")
        assertEquals("root\n", key.sudo("whoami").output)
    }

    @Test fun `runs a real terminal`() = runBlocking<Unit> {
        val ssh = connect(free)
        val text = StringBuffer()
        val closed = CountDownLatch(1)
        val shell = ssh.openShell(100, 30, { data, count -> text.append(String(data, 0, count)) }, closed::countDown)
        suspend fun waitFor(what: String) {
            repeat(200) { if (what in text) return else kotlinx.coroutines.delay(25) }
            fail("No \"$what\" in: $text")
        }
        shell.write("stty size; echo \$TERM\n".toByteArray())
        waitFor("30 100")
        waitFor("xterm-256color")
        shell.resize(120, 40)
        shell.write("stty size\n".toByteArray())
        waitFor("40 120")
        // Ctrl+C right after the command line can arrive before the shell has started the command.
        shell.write("echo sleeping-$((1 + 1)); sleep 50\n".toByteArray())
        waitFor("sleeping-2")
        kotlinx.coroutines.delay(300)
        shell.write(byteArrayOf(3))
        shell.write("echo again-$((40 + 2))\n".toByteArray())
        waitFor("again-42")
        shell.write("exit\n".toByteArray())
        assertTrue(closed.await(5, TimeUnit.SECONDS))
        assertTrue(ssh.isOpen)
    }

    @Test fun `notices a lost connection`() = runBlocking<Unit> {
        val ssh = connect(free)
        runCatching { ssh.run("kill -9 \$PPID") }
        repeat(100) { if (ssh.isOpen) kotlinx.coroutines.delay(20) }
        fails<NotConnected> { ssh.run("true") }
    }

    @Test fun `browses and changes files, whatever their names are`() = runBlocking<Unit> {
        val ssh = connect(free)
        val files = RemoteFiles(ssh)
        val base = "/tmp/pipulse-android-files"
        ssh.run("rm -rf $base; mkdir $base; mkdir $base/zfolder; ln -s zfolder $base/link; ln -s nowhere $base/broken; echo x > $base/file").orThrow("setup")
        try {
            assertEquals("/home/pifree", files.home())
            assertEquals(listOf("link", "zfolder", "broken", "file"), files.list(base).map { it.name })

            val odd = "a*b?[x] \$(id) 'q' \\ ż"
            files.createFolder(base, odd)
            files.createFolder(base, "ab")
            fails<FileExists> { files.createFolder(base, odd) }
            files.upload("inside".byteInputStream(), "$base/$odd", "n*te?.txt", replace = false) {}
            assertEquals(listOf("n*te?.txt"), files.list("$base/$odd").map { it.name })
            assertEquals(emptyList<RemoteFile>(), files.list("$base/ab"))
            assertEquals("inside", files.readText(files.list("$base/$odd").single()).text)
            files.delete(files.list(base).single { it.name == odd })
            assertEquals(listOf("ab", "link", "zfolder"), files.list(base).filter { it.isFolder }.map { it.name })

            // Deleting a link leaves what it points to.
            files.delete(files.list(base).single { it.name == "link" })
            assertTrue(files.list(base).any { it.name == "zfolder" })

            assertTrue("system folder" in fails<AppError> { files.delete(RemoteFile("etc", "/etc", true, false, 0, 0, "")) }.message!!)
            assertTrue("system folder" in fails<AppError> { files.delete(RemoteFile("pifree", "/home/pifree", true, false, 0, 0, "")) }.message!!)
            assertTrue("permission" in fails<AppError> { files.list("/root") }.message!!)
            assertTrue("does not exist" in fails<AppError> { files.list("/nope") }.message!!)
            fails<AppError> { files.createFolder(base, "a/b") }
        } finally {
            ssh.run("rm -rf $base")
        }
    }

    @Test fun `edits text without harming it`() = runBlocking<Unit> {
        val ssh = connect(free)
        val files = RemoteFiles(ssh)
        val base = "/tmp/pipulse-android-text"
        ssh.run("rm -rf $base; mkdir $base; cd $base; printf 'one\\r\\ntwo\\r\\n' > dos.txt; printf 'a\\nb' > run.sh; chmod 750 run.sh; head -c 100 /dev/urandom > data; ln -s run.sh link.sh").orThrow("setup")
        suspend fun file(name: String) = files.list(base).single { it.name == name }
        try {
            val dos = files.readText(file("dos.txt"))
            assertEquals("one\ntwo\n", dos.text)
            files.saveText(dos, "one\n2\n")
            assertEquals("one\\r\\n2\\r\\n", ssh.run("sed 's/\\r/\\\\r/' $base/dos.txt | awk '{printf \"%s\\\\n\", \$0}'").output)

            val opened = files.readText(file("link.sh"))
            val saved = files.saveText(opened, "a\nżółć")
            assertEquals("a\nżółć", ssh.run("cat $base/run.sh").output)
            assertEquals("750 symbolic link\n", ssh.run("echo \$(stat -c %a $base/run.sh) \$(stat -c %F $base/link.sh)").output)

            ssh.run("touch -d '2001-01-01' $base/run.sh")
            fails<FileChanged> { files.saveText(saved, "lost") }
            files.saveText(saved, "wins", overwrite = true)
            assertEquals("wins", ssh.run("cat $base/run.sh").output)
            assertTrue("not a text file" in fails<AppError> { files.readText(file("data")) }.message!!)
            assertEquals(emptyList<String>(), ssh.run("ls -A $base").output.lines().filter { it.startsWith(".pipulse") })
        } finally {
            ssh.run("rm -rf $base")
        }
    }

    @Test fun `looks at what a link points to, not at the link`() = runBlocking<Unit> {
        val ssh = connect(free)
        val files = RemoteFiles(ssh)
        val base = "/tmp/pipulse-android-links"
        ssh.run("rm -rf $base; mkdir $base; cd $base; head -c 3000000 /dev/zero | tr '\\0' x > big; ln -s big large; ln -s /dev/zero endless; mkfifo pipe").orThrow("setup")
        suspend fun file(name: String) = files.list(base).single { it.name == name }
        try {
            assertEquals(3_000_000L, file("large").size)
            assertTrue("larger than 512 KB" in fails<AppError> { files.readText(file("large").copy(size = 3)) }.message!!)
            for (name in listOf("endless", "pipe")) {
                assertTrue("not a regular file" in fails<AppError> { files.readText(file(name)) }.message!!)
                assertTrue("not a regular file" in fails<AppError> { files.download(file(name), ByteArrayOutputStream()) {} }.message!!)
            }
        } finally {
            ssh.run("rm -rf $base")
        }
    }

    @Test fun `replacing a file keeps its permissions and the link to it`() = runBlocking<Unit> {
        val ssh = connect(free)
        val files = RemoteFiles(ssh)
        val base = "/tmp/pipulse-android-replace"
        ssh.run("rm -rf $base; mkdir -p $base/real; cd $base; echo old > real/run.sh; chmod 750 real/run.sh; ln -s real/run.sh run.sh").orThrow("setup")
        try {
            files.upload("new".byteInputStream(), base, "run.sh", replace = true) {}
            assertEquals("new 750 symbolic link", ssh.run("cd $base; echo $(cat real/run.sh) $(stat -c %a real/run.sh) $(stat -c %F run.sh)").output.trim())
            assertEquals("real\nrun.sh\nreal/run.sh\n", ssh.run("cd $base; ls -A; ls -A real/*").output)
        } finally {
            ssh.run("rm -rf $base")
        }
    }

    @Test fun `stopping a connection attempt is not a failure`() = runBlocking<Unit> {
        // Nothing answers at this address, so the attempt hangs until it is stopped.
        java.net.ServerSocket(0, 1).use { silent ->
            var outcome: Throwable? = null
            val job = launch {
                try {
                    SshConnection.open(asked.copy(port = silent.localPort), known)
                } catch (e: Throwable) {
                    outcome = e
                }
            }
            kotlinx.coroutines.delay(500)
            job.cancelAndJoin()
            assertTrue("$outcome", outcome is kotlinx.coroutines.CancellationException)
        }
    }

    @Test fun `tries a login password that sudo refuses only once`() = runBlocking<Unit> {
        fun root(script: String) = ProcessBuilder("sudo", "sh", "-c", script).redirectErrorStream(true).start().run { inputStream.reader().readText().also { waitFor() } }
        root("printf 'Defaults:pitest rootpw, logfile=/tmp/pipulse-sudo.log\\n' > /etc/sudoers.d/pipulse-zz; chmod 440 /etc/sudoers.d/pipulse-zz; rm -f /tmp/pipulse-sudo.log")
        try {
            val ssh = connect(asked)
            repeat(2) { assertEquals("pitest\n", ssh.sudoIfReady("whoami").output) }
            assertEquals("1\n", root("grep -c 'incorrect password' /tmp/pipulse-sudo.log"))
        } finally {
            root("rm -f /etc/sudoers.d/pipulse-zz /tmp/pipulse-sudo.log")
        }
    }

    @Test fun `transfers files exactly, and cleans up when stopped`() = runBlocking<Unit> {
        val ssh = connect(free)
        val files = RemoteFiles(ssh)
        val base = "/tmp/pipulse-android-transfer"
        ssh.run("rm -rf $base; mkdir $base")
        try {
            val data = ByteArray(5_000_000) { (it * 31 + it / 257).toByte() }
            var progress = 0L
            files.upload(data.inputStream(), base, "big.bin", replace = false) { progress = it }
            assertEquals(5_000_000L, progress)
            fails<FileExists> { files.upload(data.inputStream(), base, "big.bin", replace = false) {} }
            val back = ByteArrayOutputStream()
            files.download(files.list(base).single(), back) {}
            assertArrayEquals(data, back.toByteArray())

            val started = CompletableDeferred<Unit>()
            val endless = object : InputStream() {
                override fun read() = 1
                override fun read(b: ByteArray, off: Int, len: Int) = len.also { Thread.sleep(2) }
            }
            val job = launch { files.upload(endless, base, "big.bin", replace = true) { if (it > 100_000) started.complete(Unit) } }
            started.await()
            job.cancelAndJoin()
            assertEquals(listOf("big.bin" to 5_000_000L), files.list(base).map { it.name to it.size })
            fails<AppError> { files.upload(data.inputStream(), "/root", "x", replace = false) {} }
        } finally {
            ssh.run("rm -rf $base")
        }
    }

    @Test fun `reads and drives a Pi`() = runBlocking<Unit> {
        val ssh = connect(asked)
        val v = ssh.vitals()
        assertNotNull(v.cpuPercent)
        assertTrue(v.memoryTotalMb!! > 100 && v.diskPercent!! in 1..100 && v.uptimeSeconds!! > 0)
        assertTrue(ssh.network().interfaces.any { it.name == "lo" })
        val before = ssh.pins()
        assertEquals(26, before.pins.size)
        val pin = before.pins.single { it.number == 25 }
        assertEquals(true, ssh.drive(pin, before.tool, high = true).pins.single { it.number == 25 }.isHigh)
        val after = ssh.drive(pin, before.tool, high = false)
        assertEquals(false, after.pins.single { it.number == 25 }.isHigh)
        assertEquals(before.pins.filter { it.number != 25 }, after.pins.filter { it.number != 25 })
    }
}
