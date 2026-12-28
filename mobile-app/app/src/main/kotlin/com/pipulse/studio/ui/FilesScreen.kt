package com.pipulse.studio.ui

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.InsertDriveFile
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.CreateNewFolder
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Upload
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.pipulse.studio.AppError
import com.pipulse.studio.ops.FileChanged
import com.pipulse.studio.ops.RemoteFile
import com.pipulse.studio.ops.RemoteFiles
import com.pipulse.studio.ssh.NotConnected
import kotlinx.coroutines.launch

@Composable
fun FilesScreen(session: DeviceSession) {
    var isCreating by remember { mutableStateOf(false) }
    var chosen by remember { mutableStateOf<RemoteFile?>(null) }
    val folder = session.folder
    val choose = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { if (it.isNotEmpty()) session.upload(it) }

    LaunchedEffect(session) { session.listing.loadOnce() }
    BackHandler(folder != null && folder != "/") { session.openFolder(parentOf(folder!!)) }

    Column(Modifier.fillMaxSize()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Crumbs(folder ?: "/", session::openFolder, Modifier.weight(1f))
            IconButton({ isCreating = true }, enabled = folder != null) { Icon(Icons.Outlined.CreateNewFolder, "New folder") }
            IconButton(session.listing::reload) { if (session.listing.isLoading) Busy() else Icon(Icons.Outlined.Refresh, "Refresh") }
        }
        HorizontalDivider(color = Palette.border)
        Box(Modifier.weight(1f)) {
            Loaded(session.listing) { files ->
                if (files.isEmpty()) EmptyState(Icons.Outlined.FolderOpen, "This folder is empty", "Upload files from your phone, or create a folder.")
                else LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 88.dp)) {
                    items(files, { it.path }) { file -> FileRow(file, { if (file.isFolder && !file.isLink) session.openFolder(file.path) else chosen = file }) { chosen = file } }
                }
            }
            if (folder != null) ExtendedFloatingActionButton({ choose.launch(arrayOf("*/*")) }, Modifier.align(Alignment.BottomEnd).padding(16.dp)) {
                Icon(Icons.Outlined.Upload, null)
                Text("Upload", Modifier.padding(start = 8.dp))
            }
        }
        session.transfer?.let { TransferBar(it, session::stopTransfer) }
    }

    chosen?.let { FileActions(it, session) { chosen = null } }
    if (isCreating) TextDialog("New folder", "Name", "Create", onDismiss = { isCreating = false }) {
        isCreating = false
        session.createFolder(it)
    }
    session.replaceQuestion?.let { question ->
        AlertDialog(
            onDismissRequest = session::stopTransfer,
            title = { Text(if (question.names.size == 1) "Replace this file?" else "Replace ${question.names.size} files?") },
            text = { Text("Already in this folder: ${question.names.take(8).joinToString(", ")}${if (question.names.size > 8) " and more" else ""}.") },
            confirmButton = { Button({ question.answer.complete(true) }) { Text("Replace") } },
            dismissButton = { TextButton({ question.answer.complete(false) }) { Text("Skip") } },
        )
    }
}

private fun parentOf(folder: String) = folder.trimEnd('/').substringBeforeLast('/').ifEmpty { "/" }

@Composable
private fun Crumbs(folder: String, onOpen: (String) -> Unit, modifier: Modifier) {
    val parts = folder.split('/').filter { it.isNotEmpty() }
    val list = rememberLazyListState()
    LaunchedEffect(folder) { list.scrollToItem(parts.size) }
    LazyRow(modifier.padding(start = 8.dp), list, verticalAlignment = Alignment.CenterVertically) {
        item { TextButton({ onOpen("/") }) { Text("/") } }
        itemsIndexed(parts) { index, name ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (index > 0) Text("/", color = Palette.muted)
                TextButton({ onOpen("/" + parts.take(index + 1).joinToString("/")) }) { Text(name, color = if (index == parts.lastIndex) Palette.text else Palette.muted) }
            }
        }
    }
}

@Composable
private fun FileRow(file: RemoteFile, onOpen: () -> Unit, onMore: () -> Unit) = ListItem(
    headlineContent = { Text(file.name, maxLines = 1, overflow = TextOverflow.MiddleEllipsis) },
    Modifier.clickable(onClick = onOpen),
    supportingContent = {
        val kind = if (file.isLink) "Link, " else ""
        val size = if (file.isFolder) "" else sizeText(file.size) + ", "
        Text("$kind$size${agoText(file.modifiedAt)}, ${file.permissions.drop(1)}", color = Palette.muted)
    },
    leadingContent = { Icon(if (file.isFolder) Icons.Outlined.Folder else Icons.AutoMirrored.Outlined.InsertDriveFile, if (file.isFolder) "Folder" else null, tint = if (file.isFolder) Palette.cyan else Palette.muted) },
    trailingContent = { IconButton(onMore) { Icon(Icons.Outlined.MoreVert, "More for ${file.name}", tint = Palette.muted) } },
    colors = ListItemDefaults.colors(containerColor = Palette.background),
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun FileActions(file: RemoteFile, session: DeviceSession, onClose: () -> Unit) {
    var isDeleting by remember { mutableStateOf(false) }
    if (isDeleting) {
        ConfirmDialog(
            "Delete \"${file.name}\"?",
            if (file.isLink) "Only the link is deleted. What it points to stays." else if (file.isFolder) "The folder and everything in it are deleted from the device. This can't be undone." else "The file is deleted from the device. This can't be undone.",
            "Delete", isDangerous = true, onDismiss = onClose,
        ) { session.delete(file) }
        return
    }
    ModalBottomSheet(onClose) {
        Column(Modifier.navigationBarsPadding().padding(bottom = 8.dp)) {
            Text(file.name, Modifier.padding(horizontal = 16.dp), style = MaterialTheme.typography.titleMedium)
            Text(if (file.isFolder) file.permissions else "${sizeText(file.size)}, ${file.permissions}", Modifier.padding(16.dp, 4.dp, 16.dp, 12.dp), color = Palette.muted, style = MaterialTheme.typography.bodySmall)
            if (file.isFolder) Action("Open folder") { onClose(); session.openFolder(file.path) }
            else {
                if (file.size <= RemoteFiles.MAX_TEXT) Action("View or edit text") { onClose(); session.openText(file) }
                Action("Download to this phone") { onClose(); session.download(file) }
            }
            Action("Delete", isDangerous = true) { isDeleting = true }
        }
    }
}

@Composable
private fun Action(label: String, isDangerous: Boolean = false, onPress: () -> Unit) =
    Text(label, Modifier.fillMaxWidth().clickable(onClick = onPress).padding(16.dp), color = if (isDangerous) Palette.red else Palette.text)

@Composable
private fun TransferBar(transfer: Transfer, onStop: () -> Unit) = Surface(color = Palette.card) {
    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 4.dp, bottom = 4.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
            val total = transfer.total
            Text("${if (transfer.isUpload) "Uploading" else "Downloading"} ${transfer.name}", maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
            if (total != null && total > 0) LinearProgressIndicator({ transfer.done / total.toFloat() }, Modifier.fillMaxWidth(), drawStopIndicator = {}) else LinearProgressIndicator(Modifier.fillMaxWidth())
            Text(sizeText(transfer.done) + if (total != null) " of ${sizeText(total)}" else "", color = Palette.muted, style = MaterialTheme.typography.bodySmall)
        }
        IconButton(onStop) { Icon(Icons.Outlined.Close, "Stop") }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TextEditor(model: AppModel, open: OpenText) {
    val file = open.file
    val link = model.link
    val session = (link as? Link.Online)?.session?.takeIf { it.device.id == open.device.id }
    var isSaving by remember { mutableStateOf(false) }
    var isLeaving by remember { mutableStateOf(false) }
    var hasConflict by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val isChanged = open.text != file.text
    val close = { if (isChanged) isLeaving = true else model.openText = null }
    fun save(overwrite: Boolean) {
        val saving = open.text
        isSaving = true
        problem = null
        scope.launch {
            try {
                open.file = (session ?: throw NotConnected()).saveText(file, saving, overwrite)
            } catch (_: FileChanged) {
                hasConflict = true
            } catch (e: AppError) {
                problem = e.message
            } finally {
                isSaving = false
            }
        }
    }

    Dialog(close, DialogProperties(usePlatformDefaultWidth = false, dismissOnClickOutside = false, decorFitsSystemWindows = false)) {
        Scaffold(
            topBar = {
                TopAppBar(
                    title = {
                        Column {
                            Text(file.path.substringAfterLast('/'), maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
                            Text(if (isChanged) "Not saved" else "Saved", color = if (isChanged) Palette.amber else Palette.muted, style = MaterialTheme.typography.bodySmall)
                        }
                    },
                    navigationIcon = { IconButton(close) { Icon(Icons.Outlined.Close, "Close") } },
                    actions = { Box(Modifier.padding(end = 8.dp)) { if (isSaving) Busy() else TextButton({ save(false) }, enabled = isChanged && session != null) { Text("Save") } } },
                )
            },
        ) { padding ->
            Column(Modifier.fillMaxSize().padding(padding).imePadding()) {
                if (session == null) Row(Modifier.fillMaxWidth().background(Palette.card).padding(16.dp, 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    val reason = (link as? Link.Failed)?.reason ?: "There is no connection to ${open.device.label}."
                    Text("$reason Your text is still here.", Modifier.weight(1f))
                    if (link is Link.Connecting) Busy() else Button({ model.connect(open.device) }) { Text("Reconnect") }
                } else problem?.let { Text(it, Modifier.padding(16.dp, 8.dp), color = Palette.red) }
                BasicTextField(
                    open.text, { open.text = it },
                    Modifier.fillMaxSize().background(Palette.terminal).padding(12.dp),
                    readOnly = isSaving,
                    textStyle = Mono.copy(color = Palette.text),
                    cursorBrush = SolidColor(Palette.crimson),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false),
                )
            }
        }
    }
    if (isLeaving) ConfirmDialog("Close without saving?", "Your changes to this file are lost.", "Discard changes", isDangerous = true, onDismiss = { isLeaving = false }) { model.openText = null }
    if (hasConflict) ConfirmDialog("The file changed on the device", "Something else changed this file after you opened it. Saving now replaces those changes with yours.", "Save anyway", isDangerous = true, onDismiss = { hasConflict = false }) { save(true) }
}
