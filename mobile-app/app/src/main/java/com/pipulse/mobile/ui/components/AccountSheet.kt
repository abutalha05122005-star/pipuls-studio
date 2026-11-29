package com.pipulse.mobile.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.pipulse.mobile.model.CloudNote
import com.pipulse.mobile.model.GmailWorkspace
import com.pipulse.mobile.ui.screens.outlinedFieldColors
import com.pipulse.mobile.ui.theme.PiPulseColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GmailAccountAndNotesSheet(
  workspace: GmailWorkspace,
  onDismiss: () -> Unit,
  onSaveNote: (id: String?, title: String, body: String) -> Unit,
  onDeleteNote: (id: String) -> Unit,
  onUpdatePin: (newPin: String) -> Unit,
  onSignOut: () -> Unit,
) {
  val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
  var editingNote by remember { mutableStateOf<CloudNote?>(null) }
  var showNewNoteDialog by remember { mutableStateOf(false) }
  var showPinDialog by remember { mutableStateOf(false) }

  ModalBottomSheet(
    onDismissRequest = onDismiss,
    sheetState = sheetState,
    containerColor = PiPulseColors.ElevatedCard,
    contentColor = PiPulseColors.TextPrimary,
  ) {
    Column(
      modifier = Modifier
        .fillMaxWidth()
        .padding(horizontal = 20.dp)
        .padding(bottom = 24.dp),
      verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
      Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier.fillMaxWidth(),
      ) {
        Box(
          modifier = Modifier
            .size(44.dp)
            .clip(CircleShape)
            .background(PiPulseColors.RaspberryCrimson.copy(alpha = 0.2f)),
          contentAlignment = Alignment.Center,
        ) {
          Text(
            text = workspace.displayName.firstOrNull()?.uppercase() ?: "G",
            color = PiPulseColors.RaspberryCrimson,
            fontWeight = FontWeight.Bold,
            style = MaterialTheme.typography.titleMedium,
          )
        }
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
          Text(workspace.displayName, style = MaterialTheme.typography.titleMedium)
          Text(workspace.email, style = MaterialTheme.typography.bodyMedium)
        }
        Surface(
          shape = RoundedCornerShape(8.dp),
          color = PiPulseColors.Emerald.copy(alpha = 0.14f),
          border = BorderStroke(1.dp, PiPulseColors.Emerald.copy(alpha = 0.4f)),
        ) {
          Row(
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
          ) {
            Icon(Icons.Outlined.Shield, contentDescription = null, tint = PiPulseColors.Emerald, modifier = Modifier.size(13.dp))
            Spacer(Modifier.width(4.dp))
            Text("AES-256", style = MaterialTheme.typography.labelMedium, color = PiPulseColors.Emerald)
          }
        }
      }

      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        OutlinedButton(
          onClick = { showPinDialog = true },
          modifier = Modifier.weight(1f),
          shape = RoundedCornerShape(10.dp),
          border = BorderStroke(1.dp, PiPulseColors.BorderSubtle),
        ) {
          Icon(Icons.Outlined.Lock, contentDescription = null, modifier = Modifier.size(16.dp))
          Spacer(Modifier.width(6.dp))
          Text(if (workspace.pinHash != null) "Change PIN" else "Set Vault PIN")
        }
        OutlinedButton(
          onClick = {
            onDismiss()
            onSignOut()
          },
          modifier = Modifier.weight(1f),
          shape = RoundedCornerShape(10.dp),
          border = BorderStroke(1.dp, PiPulseColors.RaspberryCrimson.copy(alpha = 0.5f)),
          colors = ButtonDefaults.outlinedButtonColors(contentColor = PiPulseColors.RaspberryCrimson),
        ) {
          Icon(Icons.AutoMirrored.Outlined.Logout, contentDescription = null, modifier = Modifier.size(16.dp))
          Spacer(Modifier.width(6.dp))
          Text("Lock / Sign Out")
        }
      }

      HorizontalDivider(color = PiPulseColors.BorderSubtle)

      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Text(
          text = "Cloud Notes (${workspace.notes.size})",
          style = MaterialTheme.typography.titleMedium,
          modifier = Modifier.weight(1f),
        )
        TextButton(onClick = { showNewNoteDialog = true }) {
          Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(18.dp))
          Spacer(Modifier.width(4.dp))
          Text("New Note", color = PiPulseColors.Cyan)
        }
      }

      if (workspace.notes.isEmpty()) {
        Text(
          text = "Save Pi IPs, GPIO pinouts, or troubleshooting notes encrypted to this Gmail vault.",
          style = MaterialTheme.typography.bodyMedium,
        )
      } else {
        LazyColumn(
          modifier = Modifier
            .fillMaxWidth()
            .height(220.dp),
          verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          items(workspace.notes, key = { it.id }) { note ->
            Card(
              shape = RoundedCornerShape(12.dp),
              colors = CardDefaults.cardColors(containerColor = PiPulseColors.SurfaceMuted),
              border = BorderStroke(1.dp, PiPulseColors.BorderSubtle),
            ) {
              Row(
                modifier = Modifier
                  .fillMaxWidth()
                  .padding(12.dp),
                verticalAlignment = Alignment.CenterVertically,
              ) {
                Column(modifier = Modifier.weight(1f)) {
                  Text(
                    text = note.title,
                    style = MaterialTheme.typography.labelLarge,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                  )
                  if (note.body.isNotBlank()) {
                    Spacer(Modifier.height(2.dp))
                    Text(
                      text = note.body,
                      style = MaterialTheme.typography.bodyMedium,
                      maxLines = 2,
                      overflow = TextOverflow.Ellipsis,
                    )
                  }
                }
                IconButton(onClick = { editingNote = note }) {
                  Icon(Icons.Outlined.Edit, contentDescription = "Edit Note", tint = PiPulseColors.Cyan)
                }
                IconButton(onClick = { onDeleteNote(note.id) }) {
                  Icon(Icons.Outlined.DeleteOutline, contentDescription = "Delete Note", tint = PiPulseColors.TextSecondary)
                }
              }
            }
          }
        }
      }
    }
  }

  if (showNewNoteDialog || editingNote != null) {
    NoteEditorDialog(
      initial = editingNote,
      onDismiss = {
        showNewNoteDialog = false
        editingNote = null
      },
      onSave = { title, body ->
        onSaveNote(editingNote?.id, title, body)
        showNewNoteDialog = false
        editingNote = null
      },
    )
  }

  if (showPinDialog) {
    VaultPinDialog(
      hasExistingPin = workspace.pinHash != null,
      onDismiss = { showPinDialog = false },
      onConfirm = { newPin ->
        onUpdatePin(newPin)
        showPinDialog = false
      },
    )
  }
}

@Composable
private fun NoteEditorDialog(
  initial: CloudNote?,
  onDismiss: () -> Unit,
  onSave: (title: String, body: String) -> Unit,
) {
  var title by remember { mutableStateOf(initial?.title.orEmpty()) }
  var body by remember { mutableStateOf(initial?.body.orEmpty()) }

  AlertDialog(
    onDismissRequest = onDismiss,
    containerColor = PiPulseColors.ElevatedCard,
    title = { Text(if (initial == null) "New Encrypted Note" else "Edit Note") },
    text = {
      Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        OutlinedTextField(
          value = title,
          onValueChange = { title = it },
          label = { Text("Title") },
          singleLine = true,
          colors = outlinedFieldColors(),
          modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
          value = body,
          onValueChange = { body = it },
          label = { Text("Content") },
          minLines = 4,
          maxLines = 8,
          colors = outlinedFieldColors(),
          modifier = Modifier.fillMaxWidth(),
        )
      }
    },
    confirmButton = {
      Button(
        onClick = { onSave(title, body) },
        colors = ButtonDefaults.buttonColors(containerColor = PiPulseColors.RaspberryCrimson, contentColor = Color.White),
      ) { Text("Save") }
    },
    dismissButton = {
      TextButton(onClick = onDismiss) { Text("Cancel") }
    },
  )
}

@Composable
private fun VaultPinDialog(
  hasExistingPin: Boolean,
  onDismiss: () -> Unit,
  onConfirm: (String) -> Unit,
) {
  var pin by remember { mutableStateOf("") }
  val valid = pin.isEmpty() || (pin.length in 4..6 && pin.all { it.isDigit() })

  AlertDialog(
    onDismissRequest = onDismiss,
    containerColor = PiPulseColors.ElevatedCard,
    title = { Text(if (hasExistingPin) "Update Vault PIN" else "Set Vault PIN") },
    text = {
      Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
          text = if (hasExistingPin) "Enter a 4–6 digit PIN, or leave blank to disable PIN lock." else "Enter a 4–6 digit PIN to lock this Gmail vault.",
          style = MaterialTheme.typography.bodyMedium,
        )
        OutlinedTextField(
          value = pin,
          onValueChange = { if (it.length <= 6 && it.all { ch -> ch.isDigit() }) pin = it },
          label = { Text("4–6 digit PIN") },
          singleLine = true,
          visualTransformation = PasswordVisualTransformation(),
          keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
          colors = outlinedFieldColors(),
          modifier = Modifier.fillMaxWidth(),
        )
      }
    },
    confirmButton = {
      Button(
        onClick = { onConfirm(pin) },
        enabled = valid && (hasExistingPin || pin.length in 4..6),
        colors = ButtonDefaults.buttonColors(containerColor = PiPulseColors.Cyan, contentColor = Color(0xFF042229)),
      ) { Text("Apply") }
    },
    dismissButton = {
      TextButton(onClick = onDismiss) { Text("Cancel") }
    },
  )
}
