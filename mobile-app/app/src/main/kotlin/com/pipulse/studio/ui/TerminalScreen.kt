package com.pipulse.studio.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Bolt
import androidx.compose.material.icons.outlined.ContentPaste
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.pipulse.studio.vault.OpenVault
import com.pipulse.studio.vault.QuickCommand
import kotlinx.coroutines.launch
import org.connectbot.terminal.Terminal
import org.connectbot.terminal.VTermKey

@Composable
fun TerminalScreen(model: AppModel, vault: OpenVault, session: DeviceSession) {
    val terminal = session.terminal
    val focus = remember { FocusRequester() }
    val clipboard = LocalClipboard.current
    val links = LocalUriHandler.current
    val scope = rememberCoroutineScope()
    var areCommandsOpen by remember { mutableStateOf(false) }
    val paste: () -> Unit = {
        scope.launch {
            val text = clipboard.getClipEntry()?.clipData?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text
            if (text.isNullOrEmpty()) model.say("There is no text to paste.") else terminal.screen.pasteText(text.toString())
        }
    }

    LaunchedEffect(session) { if (terminal.state == TerminalSession.State.NEW) terminal.open() }

    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f).fillMaxWidth()) {
            Terminal(
                terminal.screen,
                Modifier.fillMaxSize().padding(horizontal = 4.dp),
                initialFontSize = 13.sp,
                backgroundColor = Palette.terminal,
                foregroundColor = Palette.text,
                keyboardEnabled = true,
                focusRequester = focus,
                modifierManager = terminal,
                onHyperlinkClick = { url -> if (url.startsWith("http://") || url.startsWith("https://")) runCatching { links.openUri(url) }.onFailure { model.say("No app can open this link.") } },
                onPasteRequest = paste,
            )
            if (terminal.state == TerminalSession.State.ENDED) {
                Surface(Modifier.align(Alignment.BottomCenter).padding(16.dp), RoundedCornerShape(12.dp), Palette.raised) {
                    Row(Modifier.padding(16.dp, 8.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
                        Text("The terminal ended.")
                        Button(terminal::open) { Text("Open a new one") }
                    }
                }
            }
        }
        Surface(color = Palette.card) {
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(4.dp, 2.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton({ areCommandsOpen = true }) { Icon(Icons.Outlined.Bolt, "Quick commands", tint = Palette.crimson) }
                Key("Ctrl", isOn = terminal.isCtrlOn) { terminal.isCtrlOn = !terminal.isCtrlOn }
                Key("Ctrl+C") { terminal.type("\u0003") }
                Key("Tab") { terminal.key(VTermKey.TAB) }
                Key("Esc") { terminal.key(VTermKey.ESCAPE) }
                Key("↑", "Up") { terminal.key(VTermKey.UP) }
                Key("↓", "Down") { terminal.key(VTermKey.DOWN) }
                Key("←", "Left") { terminal.key(VTermKey.LEFT) }
                Key("→", "Right") { terminal.key(VTermKey.RIGHT) }
                Key("sudo") { terminal.type("sudo ") }
                Key("clear") { terminal.type("clear\r") }
                IconButton(paste) { Icon(Icons.Outlined.ContentPaste, "Paste") }
            }
        }
    }
    if (areCommandsOpen) QuickCommands(model, vault, { areCommandsOpen = false }) {
        areCommandsOpen = false
        terminal.type(it.command + "\r")
    }
}

@Composable
private fun Key(label: String, spoken: String = label, isOn: Boolean = false, onPress: () -> Unit) = Box(
    Modifier.heightIn(min = 48.dp).clickable(onClick = onPress).semantics { contentDescription = spoken; if (label == "Ctrl") stateDescription = if (isOn) "On" else "Off" }.padding(horizontal = 12.dp),
    Alignment.Center,
) { Text(label, color = if (isOn) Palette.crimson else Palette.text, fontFamily = FontFamily.Monospace, fontSize = 14.sp) }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun QuickCommands(model: AppModel, vault: OpenVault, onDismiss: () -> Unit, onRun: (QuickCommand) -> Unit) {
    var isAdding by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf<QuickCommand?>(null) }
    ModalBottomSheet(onDismiss) {
        LazyColumn(Modifier.navigationBarsPadding()) {
            item { Text("Quick commands", Modifier.padding(16.dp, 0.dp, 16.dp, 8.dp), style = MaterialTheme.typography.titleLarge) }
            items(vault.data.quickCommands, { it.id }) { command ->
                Row(Modifier.fillMaxWidth().clickable(onClickLabel = "Run") { onRun(command) }.padding(start = 16.dp, end = 4.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(command.label)
                        Text(command.command, color = Palette.muted, style = Mono, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    IconButton({ deleting = command }) { Icon(Icons.Outlined.DeleteOutline, "Delete ${command.label}", tint = Palette.muted) }
                }
            }
            item {
                if (isAdding) NewCommand { command ->
                    if (command != null) model.addCommand(command)
                    isAdding = false
                } else OutlinedButton({ isAdding = true }, Modifier.fillMaxWidth().padding(16.dp)) { Text("Add command") }
            }
        }
    }
    deleting?.let { ConfirmDialog("Delete \"${it.label}\"?", it.command, "Delete", isDangerous = true, onDismiss = { deleting = null }) { model.deleteCommand(it) } }
}

@Composable
private fun NewCommand(onDone: (QuickCommand?) -> Unit) = Column(Modifier.padding(16.dp), Arrangement.spacedBy(8.dp)) {
    var label by remember { mutableStateOf("") }
    var command by remember { mutableStateOf("") }
    OutlinedTextField(label, { label = it }, Modifier.fillMaxWidth(), label = { Text("Name") }, singleLine = true)
    OutlinedTextField(command, { command = it }, Modifier.fillMaxWidth(), label = { Text("Command") }, textStyle = Mono)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Button({ onDone(QuickCommand(label = label.trim(), command = command.trim())) }, enabled = label.isNotBlank() && command.isNotBlank()) { Text("Save") }
        OutlinedButton({ onDone(null) }) { Text("Cancel") }
    }
}
