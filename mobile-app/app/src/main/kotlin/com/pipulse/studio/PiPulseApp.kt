package com.pipulse.studio

import android.app.Application
import com.pipulse.studio.ssh.KnownHosts
import com.pipulse.studio.vault.KeystoreKey
import com.pipulse.studio.vault.VaultStore
import java.io.File

class PiPulseApp : Application() {
    val vaults by lazy { VaultStore(File(filesDir, "vaults"), KeystoreKey()) }
    val knownHosts by lazy { KnownHosts(File(filesDir, "known-hosts.json")) }
}
