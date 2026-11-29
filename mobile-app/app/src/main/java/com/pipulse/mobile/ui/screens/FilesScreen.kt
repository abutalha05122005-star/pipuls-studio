package com.pipulse.mobile.ui.screens

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.InsertDriveFile
import androidx.compose.material.icons.outlined.CreateNewFolder
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.UploadFile
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.pipulse.mobile.model.ConnectionState
import com.pipulse.mobile.model.RemoteFileEntry
import com.pipulse.mobile.ui.theme.PiPulseColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FilesScreen(
  connectionState: ConnectionState,
  remotePath: String,
  entries: List<RemoteFileEntry>,
  loading: Boolean,
  transferStatus: String?,
  editingFile: Pair<RemoteFileEntry, String>?,
  onNavigatePath: (String) -> Unit,
  onNavigateUp: () -> Unit,
  onRefresh: () -> Unit,
  onCreateFolder: (String) -> Unit,
  onDeleteEntry: (RemoteFileEntry) -> Unit,
  onUploadFiles: (List<Uri>) -> Unit,
  onDownloadFile: (RemoteFileEntry) -> Unit,
  onOpenTextFile: (RemoteFileEntry) -> Unit,
  onSaveTextFile: (RemoteFileEntry, String) -> Unit,
  onCloseEditor: () -> Unit,
  onGoToDevices: () -> Unit,
) {
  if (connectionState !is ConnectionState.Connected) {
    DisconnectedPlaceholder(
      icon = Icons.Outlined.FolderOpen,
      title = "SFTP File Browser",
      subtitle = "Connect to your Raspberry Pi or Kali VM to browse, edit, upload, and download files.",
      onGoToDevices = onGoToDevices,
    )
    return
  }

  var showNewFolderDialog by remember { mutableStateOf(false) }
  var selectedEntry by remember { mutableStateOf<RemoteFileEntry?>(null) }
  var pendingDeleteEntry by remember { mutableStateOf<RemoteFileEntry?>(null) }

  val uploadPicker = rememberLauncherForActivityResult(
    contract = ActivityResultContracts.OpenMultipleDocuments(),
  ) { uris ->
    if (uris.isNotEmpty()) {
      onUploadFiles(uris)
    }
  }

  Column(
    modifier = Modifier
      .fillMaxSize()
      .padding(horizontal = 14.dp, vertical = 10.dp),
    verticalArrangement = Arrangement.spacedBy(10.dp),
  ) {
    // Breadcrumb bar + toolbar
    Row(
      modifier = Modifier.fillMaxWidth(),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
      IconButton(onClick = onNavigateUp) {
        Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Up", tint = PiPulseColors.TextPrimary)
      }
      Row(
        modifier = Modifier
          .weight(1f)
          .horizontalScroll(rememberScrollState()),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
      ) {
        val segments = remotePath.split('/').filter { it.isNotEmpty() }
        BreadcrumbChip(label = "/") { onNavigatePath("/") }
        var accum = ""
        segments.forEach { seg ->
          accum += "/$seg"
          val target = accum
          Text("/", color = PiPulseColors.TextSecondary)
          BreadcrumbChip(label = seg) { onNavigatePath(target) }
        }
      }
      IconButton(onClick = { showNewFolderDialog = true }) {
        Icon(Icons.Outlined.CreateNewFolder, contentDescription = "New Folder", tint = PiPulseColors.Cyan)
      }
      IconButton(onClick = onRefresh) {
        Icon(Icons.Outlined.Refresh, contentDescription = "Refresh", tint = PiPulseColors.Cyan)
      }
    }

    // Upload from Phone primary action
    Button(
      onClick = { uploadPicker.launch(arrayOf("*/*")) },
      modifier = Modifier.fillMaxWidth(),
      shape = RoundedCornerShape(12.dp),
      colors = ButtonDefaults.buttonColors(
        containerColor = PiPulseColors.RaspberryCrimson,
        contentColor = Color.White,
      ),
    ) {
      Icon(Icons.Outlined.UploadFile, contentDescription = null, modifier = Modifier.size(18.dp))
      Spacer(Modifier.width(8.dp))
      Text("Upload from Phone")
    }

    if (loading || transferStatus != null) {
      Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        LinearProgressIndicator(
          modifier = Modifier.fillMaxWidth(),
          color = PiPulseColors.Cyan,
          trackColor = PiPulseColors.SurfaceMuted,
        )
        if (transferStatus != null) {
          Text(transferStatus, style = MaterialTheme.typography.labelMedium, color = PiPulseColors.Cyan)
        }
      }
    }

    LazyColumn(
      modifier = Modifier.fillMaxSize(),
      verticalArrangement = Arrangement.spacedBy(8.dp),
      contentPadding = PaddingValues(bottom = 12.dp),
    ) {
      if (entries.isEmpty() && !loading) {
        item {
          Surface(
            shape = RoundedCornerShape(12.dp),
            color = PiPulseColors.ElevatedCard,
            border = BorderStroke(1.dp, PiPulseColors.BorderSubtle),
            modifier = Modifier.fillMaxWidth(),
          ) {
            Text(
              text = "Empty directory",
              style = MaterialTheme.typography.bodyMedium,
              modifier = Modifier.padding(20.dp),
            )
          }
        }
      } else {
        items(entries, key = { it.fullPath }) { entry ->
          Card(
            onClick = {
              if (entry.isDirectory) {
                onNavigatePath(entry.fullPath)
              } else {
                selectedEntry = entry
              }
            },
            shape = RoundedCornerShape(12.dp),
            colors = CardDefaults.cardColors(containerColor = PiPulseColors.ElevatedCard),
            border = BorderStroke(1.dp, PiPulseColors.BorderSubtle),
          ) {
            Row(
              modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 10.dp),
              verticalAlignment = Alignment.CenterVertically,
            ) {
              Icon(
                imageVector = if (entry.isDirectory) Icons.Outlined.Folder else Icons.AutoMirrored.Outlined.InsertDriveFile,
                contentDescription = null,
                tint = if (entry.isDirectory) PiPulseColors.Cyan else PiPulseColors.TextSecondary,
                modifier = Modifier.size(22.dp),
              )
              Spacer(Modifier.width(12.dp))
              Column(modifier = Modifier.weight(1f)) {
                Text(
                  text = entry.name,
                  style = MaterialTheme.typography.bodyLarge,
                  maxLines = 1,
                  overflow = TextOverflow.Ellipsis,
                )
                Text(
                  text = if (entry.isDirectory) entry.permissions else "${formatBytes(entry.sizeBytes)} • ${entry.permissions}",
                  fontFamily = FontFamily.Monospace,
                  fontSize = 11.sp,
                  color = PiPulseColors.TextSecondary,
                )
              }
              IconButton(onClick = { pendingDeleteEntry = entry }) {
                Icon(Icons.Outlined.DeleteOutline, contentDescription = "Delete", tint = PiPulseColors.TextSecondary)
              }
            }
          }
        }
      }
    }
  }

  if (showNewFolderDialog) {
    var folderName by remember { mutableStateOf("") }
    AlertDialog(
      onDismissRequest = { showNewFolderDialog = false },
      containerColor = PiPulseColors.ElevatedCard,
      title = { Text("Create Folder") },
      text = {
        OutlinedTextField(
          value = folderName,
          onValueChange = { folderName = it },
          label = { Text("Folder name") },
          singleLine = true,
          colors = outlinedFieldColors(),
          modifier = Modifier.fillMaxWidth(),
        )
      },
      confirmButton = {
        Button(
          onClick = {
            onCreateFolder(folderName)
            showNewFolderDialog = false
          },
          enabled = folderName.isNotBlank(),
          colors = ButtonDefaults.buttonColors(containerColor = PiPulseColors.Cyan, contentColor = Color(0xFF042229)),
        ) { Text("Create") }
      },
      dismissButton = {
        TextButton(onClick = { showNewFolderDialog = false }) { Text("Cancel") }
      },
    )
  }

  selectedEntry?.let { entry ->
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(
      onDismissRequest = { selectedEntry = null },
      sheetState = sheetState,
      containerColor = PiPulseColors.ElevatedCard,
    ) {
      Column(
        modifier = Modifier
          .fillMaxWidth()
          .padding(horizontal = 20.dp)
          .padding(bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        Text(entry.name, style = MaterialTheme.typography.titleMedium)
        Text(
          "${formatBytes(entry.sizeBytes)} • ${entry.fullPath}",
          fontFamily = FontFamily.Monospace,
          fontSize = 12.sp,
          color = PiPulseColors.TextSecondary,
        )
        Button(
          onClick = {
            selectedEntry = null
            onOpenTextFile(entry)
          },
          modifier = Modifier.fillMaxWidth(),
          shape = RoundedCornerShape(10.dp),
          colors = ButtonDefaults.buttonColors(containerColor = PiPulseColors.Cyan, contentColor = Color(0xFF042229)),
        ) {
          Icon(Icons.Outlined.Edit, contentDescription = null, modifier = Modifier.size(18.dp))
          Spacer(Modifier.width(8.dp))
          Text("View / Edit Text")
        }
        OutlinedButton(
          onClick = {
            selectedEntry = null
            onDownloadFile(entry)
          },
          modifier = Modifier.fillMaxWidth(),
          shape = RoundedCornerShape(10.dp),
          border = BorderStroke(1.dp, PiPulseColors.Emerald),
          colors = ButtonDefaults.outlinedButtonColors(contentColor = PiPulseColors.Emerald),
        ) {
          Icon(Icons.Outlined.Download, contentDescription = null, modifier = Modifier.size(18.dp))
          Spacer(Modifier.width(8.dp))
          Text("Download to Downloads/")
        }
        OutlinedButton(
          onClick = {
            selectedEntry = null
            pendingDeleteEntry = entry
          },
          modifier = Modifier.fillMaxWidth(),
          shape = RoundedCornerShape(10.dp),
          border = BorderStroke(1.dp, PiPulseColors.Danger.copy(alpha = 0.6f)),
          colors = ButtonDefaults.outlinedButtonColors(contentColor = PiPulseColors.Danger),
        ) {
          Icon(Icons.Outlined.DeleteOutline, contentDescription = null, modifier = Modifier.size(18.dp))
          Spacer(Modifier.width(8.dp))
          Text("Delete")
        }
      }
    }
  }

  pendingDeleteEntry?.let { target ->
    AlertDialog(
      onDismissRequest = { pendingDeleteEntry = null },
      containerColor = PiPulseColors.ElevatedCard,
      title = { Text("Delete ${target.name}?") },
      text = {
        Text(
          if (target.isDirectory) "This deletes the directory and its contents from the remote device." else "This permanently deletes the remote file.",
          style = MaterialTheme.typography.bodyMedium,
        )
      },
      confirmButton = {
        Button(
          onClick = {
            onDeleteEntry(target)
            pendingDeleteEntry = null
          },
          colors = ButtonDefaults.buttonColors(containerColor = PiPulseColors.Danger, contentColor = Color.White),
        ) { Text("Delete") }
      },
      dismissButton = {
        TextButton(onClick = { pendingDeleteEntry = null }) { Text("Cancel") }
      },
    )
  }

  editingFile?.let { (entry, initialText) ->
    RemoteTextEditorDialog(
      entry = entry,
      initialText = initialText,
      onDismiss = onCloseEditor,
      onSave = { updatedText -> onSaveTextFile(entry, updatedText) },
    )
  }
}

@Composable
private fun BreadcrumbChip(label: String, onClick: () -> Unit) {
  Surface(
    onClick = onClick,
    shape = RoundedCornerShape(8.dp),
    color = PiPulseColors.SurfaceMuted,
    border = BorderStroke(1.dp, PiPulseColors.BorderSubtle),
  ) {
    Text(
      text = label,
      fontFamily = FontFamily.Monospace,
      fontSize = 12.sp,
      color = PiPulseColors.TextPrimary,
      modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
    )
  }
}

@Composable
private fun RemoteTextEditorDialog(
  entry: RemoteFileEntry,
  initialText: String,
  onDismiss: () -> Unit,
  onSave: (String) -> Unit,
) {
  var content by remember(entry.fullPath) { mutableStateOf(initialText) }

  Dialog(
    onDismissRequest = onDismiss,
    properties = DialogProperties(usePlatformDefaultWidth = false),
  ) {
    Surface(
      modifier = Modifier
        .fillMaxSize()
        .padding(14.dp),
      shape = RoundedCornerShape(16.dp),
      color = PiPulseColors.ElevatedCard,
      border = BorderStroke(1.dp, PiPulseColors.BorderSubtle),
    ) {
      Column(
        modifier = Modifier
          .fillMaxSize()
          .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
          Text(
            text = entry.name,
            style = MaterialTheme.typography.titleMedium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
          )
          TextButton(onClick = onDismiss) { Text("Close") }
          Button(
            onClick = { onSave(content) },
            colors = ButtonDefaults.buttonColors(containerColor = PiPulseColors.Emerald, contentColor = Color(0xFF022C22)),
          ) { Text("Save") }
        }
        OutlinedTextField(
          value = content,
          onValueChange = { content = it },
          textStyle = MaterialTheme.typography.bodyMedium.copy(
            fontFamily = FontFamily.Monospace,
            fontSize = 12.5.sp,
            color = PiPulseColors.TextPrimary,
          ),
          colors = outlinedFieldColors(),
          modifier = Modifier
            .weight(1f)
            .fillMaxWidth(),
        )
      }
    }
  }
}

private fun formatBytes(bytes: Long): String {
  if (bytes < 1024) return "$bytes B"
  val kb = bytes / 1024.0
  if (kb < 1024) return "%.1f KB".format(kb)
  val mb = kb / 1024.0
  return "%.1f MB".format(mb)
}
