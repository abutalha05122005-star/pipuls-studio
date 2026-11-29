package com.pipulse.mobile.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Bolt
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Terminal
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.pipulse.mobile.model.ConnectionState
import com.pipulse.mobile.model.QuickCommand
import com.pipulse.mobile.ui.theme.PiPulseColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TerminalScreen(
  connectionState: ConnectionState,
  terminalOutput: String,
  isShellOpen: Boolean,
  quickCommands: List<QuickCommand>,
  onOpenShell: () -> Unit,
  onSendCommand: (String) -> Unit,
  onSendRaw: (String) -> Unit,
  onClearTerminal: () -> Unit,
  onAddQuickCommand: (label: String, command: String) -> Unit,
  onDeleteQuickCommand: (String) -> Unit,
  onGoToDevices: () -> Unit,
) {
  if (connectionState !is ConnectionState.Connected) {
    DisconnectedPlaceholder(
      icon = Icons.Outlined.Terminal,
      title = "SSH Terminal Ready",
      subtitle = "Connect to your Raspberry Pi or Kali VM first to open an interactive shell.",
      onGoToDevices = onGoToDevices,
    )
    return
  }

  var input by remember { mutableStateOf("") }
  var showQuickSheet by remember { mutableStateOf(false) }
  var showAddCmdDialog by remember { mutableStateOf(false) }
  val outputScroll = rememberScrollState()

  LaunchedEffect(terminalOutput.length) {
    outputScroll.animateScrollTo(outputScroll.maxValue)
  }

  Column(
    modifier = Modifier
      .fillMaxSize()
      .padding(horizontal = 12.dp, vertical = 10.dp),
    verticalArrangement = Arrangement.spacedBy(8.dp),
  ) {
    // Terminal output box
    Surface(
      modifier = Modifier
        .weight(1f)
        .fillMaxWidth(),
      shape = RoundedCornerShape(14.dp),
      color = PiPulseColors.TerminalBg,
      border = BorderStroke(1.dp, PiPulseColors.BorderSubtle),
    ) {
      Box(
        modifier = Modifier
          .fillMaxSize()
          .padding(12.dp),
      ) {
        SelectionContainer {
          Text(
            text = terminalOutput.ifEmpty {
              if (isShellOpen) "Connected to ${connectionState.device.host}..." else "Shell disconnected. Tap Reconnect."
            },
            fontFamily = FontFamily.Monospace,
            fontSize = 12.5.sp,
            lineHeight = 18.sp,
            color = PiPulseColors.TextPrimary,
            modifier = Modifier
              .fillMaxSize()
              .verticalScroll(outputScroll),
          )
        }
        if (!isShellOpen) {
          OutlinedButton(
            onClick = onOpenShell,
            modifier = Modifier.align(Alignment.TopEnd),
            border = BorderStroke(1.dp, PiPulseColors.Cyan),
          ) {
            Icon(Icons.Outlined.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(4.dp))
            Text("Reconnect", color = PiPulseColors.Cyan)
          }
        }
      }
    }

    // Compact Accessory Key Bar
    Row(
      modifier = Modifier
        .fillMaxWidth()
        .horizontalScroll(rememberScrollState()),
      horizontalArrangement = Arrangement.spacedBy(6.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      AccessoryKeyChip("CTRL+C", accent = PiPulseColors.RaspberryCrimson) {
        onSendRaw("\u0003")
      }
      AccessoryKeyChip("TAB") {
        onSendRaw("\t")
      }
      AccessoryKeyChip("SUDO") {
        input = if (input.startsWith("sudo ")) input else "sudo $input"
      }
      AccessoryKeyChip("Clear") {
        onClearTerminal()
      }
      AccessoryKeyChip("⚡", accent = PiPulseColors.Cyan) {
        showQuickSheet = true
      }
    }

    // Command input bar
    Row(
      modifier = Modifier.fillMaxWidth(),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      OutlinedTextField(
        value = input,
        onValueChange = { input = it },
        placeholder = { Text("Run command...", fontFamily = FontFamily.Monospace) },
        singleLine = true,
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
        keyboardActions = KeyboardActions(
          onSend = {
            val cmd = input
            input = ""
            onSendCommand(cmd)
          },
        ),
        textStyle = MaterialTheme.typography.bodyLarge.copy(fontFamily = FontFamily.Monospace, fontSize = 14.sp),
        colors = outlinedFieldColors(),
        modifier = Modifier.weight(1f),
      )
      Button(
        onClick = {
          val cmd = input
          input = ""
          onSendCommand(cmd)
        },
        shape = RoundedCornerShape(12.dp),
        contentPadding = PaddingValues(14.dp),
        colors = ButtonDefaults.buttonColors(
          containerColor = PiPulseColors.RaspberryCrimson,
          contentColor = Color.White,
        ),
      ) {
        Icon(Icons.AutoMirrored.Outlined.Send, contentDescription = "Send")
      }
    }
  }

  if (showQuickSheet) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(
      onDismissRequest = { showQuickSheet = false },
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
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
          Icon(Icons.Outlined.Bolt, contentDescription = null, tint = PiPulseColors.Cyan)
          Spacer(Modifier.width(8.dp))
          Text("Quick Commands", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
          TextButton(onClick = { showAddCmdDialog = true }) {
            Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(4.dp))
            Text("Add", color = PiPulseColors.Cyan)
          }
        }

        LazyColumn(
          modifier = Modifier
            .fillMaxWidth()
            .height(260.dp),
          verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          items(quickCommands, key = { it.id }) { qc ->
            Card(
              onClick = {
                showQuickSheet = false
                onSendCommand(qc.command)
              },
              shape = RoundedCornerShape(12.dp),
              colors = CardDefaults.cardColors(containerColor = PiPulseColors.SurfaceMuted),
              border = BorderStroke(1.dp, PiPulseColors.BorderSubtle),
            ) {
              Row(
                modifier = Modifier
                  .fillMaxWidth()
                  .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
              ) {
                Column(modifier = Modifier.weight(1f)) {
                  Text(qc.label, style = MaterialTheme.typography.labelLarge)
                  Text(
                    qc.command,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.sp,
                    color = PiPulseColors.TextSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                  )
                }
                IconButton(onClick = { onDeleteQuickCommand(qc.id) }) {
                  Icon(Icons.Outlined.DeleteOutline, contentDescription = "Delete", tint = PiPulseColors.TextSecondary)
                }
              }
            }
          }
        }
      }
    }
  }

  if (showAddCmdDialog) {
    var label by remember { mutableStateOf("") }
    var command by remember { mutableStateOf("") }
    AlertDialog(
      onDismissRequest = { showAddCmdDialog = false },
      containerColor = PiPulseColors.ElevatedCard,
      title = { Text("Add Quick Command") },
      text = {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
          OutlinedTextField(
            value = label,
            onValueChange = { label = it },
            label = { Text("Label") },
            singleLine = true,
            colors = outlinedFieldColors(),
            modifier = Modifier.fillMaxWidth(),
          )
          OutlinedTextField(
            value = command,
            onValueChange = { command = it },
            label = { Text("Shell Command") },
            singleLine = true,
            colors = outlinedFieldColors(),
            modifier = Modifier.fillMaxWidth(),
          )
        }
      },
      confirmButton = {
        Button(
          onClick = {
            onAddQuickCommand(label, command)
            showAddCmdDialog = false
          },
          enabled = label.isNotBlank() && command.isNotBlank(),
          colors = ButtonDefaults.buttonColors(containerColor = PiPulseColors.RaspberryCrimson, contentColor = Color.White),
        ) { Text("Save") }
      },
      dismissButton = {
        TextButton(onClick = { showAddCmdDialog = false }) { Text("Cancel") }
      },
    )
  }
}

@Composable
private fun AccessoryKeyChip(
  label: String,
  accent: Color = PiPulseColors.TextPrimary,
  onClick: () -> Unit,
) {
  Surface(
    onClick = onClick,
    shape = RoundedCornerShape(8.dp),
    color = PiPulseColors.ElevatedCard,
    border = BorderStroke(1.dp, PiPulseColors.BorderSubtle),
  ) {
    Text(
      text = label,
      color = accent,
      fontFamily = FontFamily.Monospace,
      fontSize = 12.sp,
      modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
    )
  }
}

@Composable
fun DisconnectedPlaceholder(
  icon: androidx.compose.ui.graphics.vector.ImageVector,
  title: String,
  subtitle: String,
  onGoToDevices: () -> Unit,
) {
  Box(
    modifier = Modifier
      .fillMaxSize()
      .padding(24.dp),
    contentAlignment = Alignment.Center,
  ) {
    Card(
      shape = RoundedCornerShape(18.dp),
      colors = CardDefaults.cardColors(containerColor = PiPulseColors.ElevatedCard),
      border = BorderStroke(1.dp, PiPulseColors.BorderSubtle),
    ) {
      Column(
        modifier = Modifier.padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        Icon(icon, contentDescription = null, tint = PiPulseColors.Cyan, modifier = Modifier.size(36.dp))
        Text(title, style = MaterialTheme.typography.titleMedium)
        Text(subtitle, style = MaterialTheme.typography.bodyMedium)
        Spacer(Modifier.height(4.dp))
        Button(
          onClick = onGoToDevices,
          shape = RoundedCornerShape(10.dp),
          colors = ButtonDefaults.buttonColors(containerColor = PiPulseColors.RaspberryCrimson, contentColor = Color.White),
        ) {
          Text("Open Devices")
        }
      }
    }
  }
}
