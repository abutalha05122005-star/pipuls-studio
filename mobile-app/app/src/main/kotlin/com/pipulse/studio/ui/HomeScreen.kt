package com.pipulse.studio.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.DeveloperBoard
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Terminal
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.pipulse.studio.vault.OpenVault

private enum class Tab(val label: String, val icon: ImageVector) {
    DEVICES("Devices", Icons.Outlined.DeveloperBoard),
    TERMINAL("Terminal", Icons.Outlined.Terminal),
    FILES("Files", Icons.Outlined.Folder),
    CONTROL("Control", Icons.Outlined.Tune),
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun HomeScreen(model: AppModel, vault: OpenVault) {
    var tab by rememberSaveable { mutableStateOf(Tab.DEVICES) }
    var isVaultOpen by remember { mutableStateOf(false) }
    val snackbar = remember { SnackbarHostState() }
    val link = model.link
    val session = (link as? Link.Online)?.session
    // The terminal needs the room more than the tabs do while someone is typing.
    val isTyping = tab == Tab.TERMINAL && WindowInsets.isImeVisible

    LaunchedEffect(Unit) { for (message in model.messages) snackbar.showSnackbar(message) }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text(tab.label, style = MaterialTheme.typography.titleLarge)
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                            val (color, text) = describe(link)
                            Box(Modifier.size(8.dp).background(color, CircleShape))
                            Text(text, color = Palette.muted, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                },
                actions = { IconButton({ isVaultOpen = true }) { Icon(Icons.Outlined.Lock, "Vault, notes and security") } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Palette.background),
            )
        },
        bottomBar = {
            if (!isTyping) NavigationBar(containerColor = Palette.card) {
                for (item in Tab.entries) NavigationBarItem(
                    tab == item, { tab = item }, { Icon(item.icon, null) }, label = { Text(item.label) },
                    colors = NavigationBarItemDefaults.colors(selectedIconColor = Palette.crimson, selectedTextColor = Palette.text),
                )
            }
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding).imePadding()) {
            when {
                tab == Tab.DEVICES -> DevicesScreen(model, vault)
                session == null -> EmptyState(tab.icon, "Not connected", "Connect to a device to use ${if (tab == Tab.TERMINAL) "the terminal" else if (tab == Tab.FILES) "its files" else "its controls"}.") {
                    Button({ tab = Tab.DEVICES }) { Text("Choose a device") }
                }
                tab == Tab.TERMINAL -> TerminalScreen(model, vault, session)
                tab == Tab.FILES -> FilesScreen(session)
                else -> ControlScreen(session)
            }
        }
    }

    model.openText?.takeIf { it.vaultId == vault.id }?.let { TextEditor(model, it) }
    if (isVaultOpen) VaultSheet(model, vault) { isVaultOpen = false }
    if (link is Link.AskTrust) TrustDialog(model, link)
    session?.sudoQuestion?.let { question ->
        TextDialog(
            "sudo password", "Password for ${session.device.username}", "Continue",
            text = question.problem ?: "This needs administrator rights on ${session.device.label}. The password is only kept while you are connected.",
            isSecret = true, onDismiss = { question.answer.complete(null) },
        ) { question.answer.complete(it) }
    }
}

private fun describe(link: Link): Pair<Color, String> = when (link) {
    is Link.Online -> Palette.green to "${link.session.device.label}, ${link.session.device.address}"
    is Link.Connecting -> Palette.amber to "Connecting to ${link.device.label}"
    is Link.AskTrust -> Palette.amber to "Waiting for your answer"
    is Link.Failed -> Palette.red to "Not connected"
    Link.None -> Palette.muted to "Not connected"
}

@Composable
private fun TrustDialog(model: AppModel, ask: Link.AskTrust) {
    val type = ask.identity.type
    val print = "$type\n${ask.identity.fingerprint}"
    val file = "/etc/ssh/ssh_host_${if ("rsa" in type) "rsa" else if ("ecdsa" in type) "ecdsa" else "ed25519"}_key.pub"
    if (ask.trusted == null) {
        ConfirmDialog(
            "Trust ${ask.device.label}?",
            "This phone has not connected to ${ask.device.host} before. This is its identity:\n\n$print\n\nTo be sure it is your device, compare this with the output of this command on the device:\n\nssh-keygen -lf $file",
            "Trust and connect", onDismiss = model::disconnect,
        ) { model.connect(ask.device, trust = ask.identity) }
    } else {
        ConfirmDialog(
            "The identity of ${ask.device.label} changed",
            "This is normal if you reinstalled the device. If you did not, someone else may be answering in its place, and would receive your password.\n\nTrusted before:\n${ask.trusted.fingerprint}\n\nShown now:\n$print",
            "Trust the new one", isDangerous = true, onDismiss = model::disconnect,
        ) { model.connect(ask.device, trust = ask.identity) }
    }
}
