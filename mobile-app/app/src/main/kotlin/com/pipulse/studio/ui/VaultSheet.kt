package com.pipulse.studio.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import com.pipulse.studio.BuildConfig
import com.pipulse.studio.vault.Note
import com.pipulse.studio.vault.OpenVault

/** Notes, the PIN and the trusted devices. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun VaultSheet(model: AppModel, vault: OpenVault, onClose: () -> Unit) {
    var note by remember { mutableStateOf<Note?>(null) }
    var deletingNote by remember { mutableStateOf<Note?>(null) }
    var isChangingPin by remember { mutableStateOf(false) }
    var isRemovingPin by remember { mutableStateOf(false) }
    var isDeleting by remember { mutableStateOf(false) }
    var areLicencesOpen by remember { mutableStateOf(false) }

    ModalBottomSheet(onClose, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(16.dp, 0.dp, 16.dp, 16.dp), Arrangement.spacedBy(12.dp)) {
            Text(vault.name, style = MaterialTheme.typography.titleLarge)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button({ onClose(); model.lock() }) { Text(if (vault.hasPin) "Lock" else "Switch vault") }
                OutlinedButton({ isChangingPin = true }) { Text(if (vault.hasPin) "Change PIN" else "Set a PIN") }
                if (vault.hasPin) TextButton({ isRemovingPin = true }) { Text("Remove PIN") }
            }
            Text(if (vault.hasPin) "Locks by itself after 5 minutes out of the app." else "Without a PIN, anyone who can use this unlocked phone can open the vault.", color = Palette.muted, style = MaterialTheme.typography.bodySmall)

            Text("Notes", Modifier.padding(top = 12.dp), style = MaterialTheme.typography.titleMedium)
            if (vault.data.notes.isEmpty()) Text("Keep addresses, wiring or fixes here. Notes are encrypted like your passwords, and stay on this phone.", color = Palette.muted)
            for (item in vault.data.notes) Panel(Modifier.clickable(onClickLabel = "Edit") { note = item }) {
                Row(Modifier.padding(start = 16.dp, top = 8.dp, bottom = 8.dp, end = 4.dp)) {
                    Column(Modifier.weight(1f)) {
                        Text(item.title)
                        if (item.body.isNotEmpty()) Text(item.body, color = Palette.muted, style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                    IconButton({ deletingNote = item }) { Icon(Icons.Outlined.DeleteOutline, "Delete ${item.title}", tint = Palette.muted) }
                }
            }
            OutlinedButton({ note = Note(title = "", body = "", updatedAt = 0) }, Modifier.fillMaxWidth()) { Text("New note") }

            Text("Trusted devices", Modifier.padding(top = 12.dp), style = MaterialTheme.typography.titleMedium)
            Text(if (model.trustedHosts.isEmpty()) "None yet. You are asked the first time you connect to a device." else "PiPulse refuses to connect if one of these shows another identity.", color = Palette.muted)
            for (host in model.trustedHosts) Row {
                Column(Modifier.weight(1f)) {
                    Text(host.host)
                    Text(host.fingerprint, color = Palette.muted, style = Mono)
                }
                TextButton({ model.forgetHost(host) }) { Text("Forget") }
            }

            TextButton({ isDeleting = true }, Modifier.padding(top = 12.dp)) { Text("Delete this vault", color = Palette.red) }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("PiPulse ${BuildConfig.VERSION_NAME}", Modifier.weight(1f), color = Palette.muted, style = MaterialTheme.typography.bodySmall)
                TextButton({ areLicencesOpen = true }) { Text("Licences") }
            }
        }
    }
    note?.let { NoteDialog(it, { note = null }) { saved -> note = null; model.saveNote(saved) } }
    deletingNote?.let { ConfirmDialog("Delete \"${it.title}\"?", "The note is deleted from this phone. This can't be undone.", "Delete", isDangerous = true, onDismiss = { deletingNote = null }) { model.deleteNote(it) } }
    if (isChangingPin) PinDialog({ isChangingPin = false }) { pin -> model.changePin(pin) { isChangingPin = false } }
    if (isRemovingPin) ConfirmDialog("Remove the PIN?", "Anyone who can use this unlocked phone can then open the vault.", "Remove PIN", onDismiss = { isRemovingPin = false }) { model.changePin("") {} }
    if (areLicencesOpen) Licences { areLicencesOpen = false }
    if (isDeleting) DeleteVaultDialog(vault.name, { isDeleting = false }) { onClose(); model.deleteVault(vault.id) }
}

@Composable
private fun NoteDialog(start: Note, onDismiss: () -> Unit, onSave: (Note) -> Unit) {
    var title by remember { mutableStateOf(start.title) }
    var body by remember { mutableStateOf(start.body) }
    var isLeaving by remember { mutableStateOf(false) }
    val close = { if (title != start.title || body != start.body) isLeaving = true else onDismiss() }
    AlertDialog(
        onDismissRequest = close,
        title = { Text(if (start.updatedAt == 0L) "New note" else "Edit note") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(title, { title = it }, Modifier.fillMaxWidth(), label = { Text("Title") }, singleLine = true)
                OutlinedTextField(body, { body = it }, Modifier.fillMaxWidth(), label = { Text("Text") }, minLines = 4, maxLines = 12)
            }
        },
        confirmButton = { Button({ onSave(start.copy(title = title.trim(), body = body.trim(), updatedAt = System.currentTimeMillis())) }, enabled = title.isNotBlank()) { Text("Save") } },
        dismissButton = { TextButton(close) { Text("Cancel") } },
        // A tap next to the dialog is easily made by accident.
        properties = DialogProperties(dismissOnClickOutside = false),
    )
    if (isLeaving) ConfirmDialog("Close without saving?", "Your changes to this note are lost.", "Discard changes", isDangerous = true, onDismiss = { isLeaving = false }, onConfirm = onDismiss)
}

@Composable
private fun PinDialog(onDismiss: () -> Unit, onSet: (String) -> Unit) {
    var pin by remember { mutableStateOf("") }
    var again by remember { mutableStateOf("") }
    val isReady = pin.length >= 4 && pin == again
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Set a new PIN") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SecretField(pin, { pin = it }, "New PIN", isPin = true, hint = "4 to 12 digits. If you forget it, the vault can't be opened.")
                SecretField(again, { again = it }, "The same PIN again", isPin = true, hint = if (again.length >= pin.length && again != pin) "The two PINs are different." else null, actions = KeyboardActions { if (isReady) onSet(pin) })
            }
        },
        confirmButton = { Button({ onSet(pin) }, enabled = isReady) { Text("Set PIN") } },
        dismissButton = { TextButton(onDismiss) { Text("Cancel") } },
    )
}

@Composable
private fun Licences(onClose: () -> Unit) {
    val assets = LocalContext.current.assets
    val lines = remember { assets.open("licenses.txt").reader().readLines() }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("Licences") },
        text = { LazyColumn { items(lines) { Text(it, style = MaterialTheme.typography.bodySmall) } } },
        confirmButton = { TextButton(onClose) { Text("Close") } },
    )
}
