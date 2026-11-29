package com.pipulse.mobile.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Dns
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.LinkOff
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.pipulse.mobile.model.AuthType
import com.pipulse.mobile.model.ConnectionState
import com.pipulse.mobile.model.DeviceVitals
import com.pipulse.mobile.model.SavedDevice
import com.pipulse.mobile.ui.theme.PiPulseColors
import java.util.Locale

@Composable
fun DevicesScreen(
  devices: List<SavedDevice>,
  connectionState: ConnectionState,
  vitals: DeviceVitals?,
  vitalsLoading: Boolean,
  onAddOrEditDevice: (
    existingId: String?,
    name: String,
    host: String,
    port: Int,
    username: String,
    password: String,
    privateKeyPem: String,
    keyPassphrase: String,
    authType: AuthType,
  ) -> Unit,
  onDeleteDevice: (String) -> Unit,
  onConnect: (SavedDevice) -> Unit,
  onDisconnect: () -> Unit,
  onRefreshVitals: () -> Unit,
) {
  var showDialog by remember { mutableStateOf(false) }
  var editingDevice by remember { mutableStateOf<SavedDevice?>(null) }

  LazyColumn(
    modifier = Modifier.fillMaxSize(),
    contentPadding = PaddingValues(16.dp),
    verticalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    if (connectionState is ConnectionState.Connected) {
      item {
        VitalsStripCard(
          vitals = vitals,
          loading = vitalsLoading,
          onRefresh = onRefreshVitals,
        )
      }
    }

    if (connectionState is ConnectionState.Failed) {
      item {
        Surface(
          shape = RoundedCornerShape(12.dp),
          color = PiPulseColors.Danger.copy(alpha = 0.14f),
          border = BorderStroke(1.dp, PiPulseColors.Danger.copy(alpha = 0.45f)),
          modifier = Modifier.fillMaxWidth(),
        ) {
          Text(
            text = "${connectionState.device.name}: ${connectionState.reason}",
            color = PiPulseColors.Danger,
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.padding(12.dp),
          )
        }
      }
    }

    item {
      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Text(
          text = "Saved Devices",
          style = MaterialTheme.typography.titleMedium,
          modifier = Modifier.weight(1f),
        )
        Button(
          onClick = {
            editingDevice = null
            showDialog = true
          },
          shape = RoundedCornerShape(10.dp),
          colors = ButtonDefaults.buttonColors(
            containerColor = PiPulseColors.RaspberryCrimson,
            contentColor = Color.White,
          ),
          contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
        ) {
          Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(18.dp))
          Spacer(Modifier.width(6.dp))
          Text("Add Device")
        }
      }
    }

    if (devices.isEmpty()) {
      item {
        Card(
          modifier = Modifier.fillMaxWidth(),
          shape = RoundedCornerShape(16.dp),
          colors = CardDefaults.cardColors(containerColor = PiPulseColors.ElevatedCard),
          border = BorderStroke(1.dp, PiPulseColors.BorderSubtle),
        ) {
          Column(
            modifier = Modifier
              .fillMaxWidth()
              .padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
          ) {
            Icon(
              Icons.Outlined.Dns,
              contentDescription = null,
              tint = PiPulseColors.Cyan,
              modifier = Modifier.size(34.dp),
            )
            Text("No saved devices yet", style = MaterialTheme.typography.titleMedium)
            Text(
              text = "Add your Raspberry Pi or Kali VM over LAN IP or Tailscale (100.x.y.z).",
              style = MaterialTheme.typography.bodyMedium,
            )
          }
        }
      }
    } else {
      items(devices, key = { it.id }) { device ->
        val isConnected = connectionState is ConnectionState.Connected && connectionState.device.id == device.id
        val isConnecting = connectionState is ConnectionState.Connecting && connectionState.device.id == device.id
        DeviceCard(
          device = device,
          isConnected = isConnected,
          isConnecting = isConnecting,
          onConnect = { onConnect(device) },
          onDisconnect = onDisconnect,
          onEdit = {
            editingDevice = device
            showDialog = true
          },
          onDelete = { onDeleteDevice(device.id) },
        )
      }
    }
  }

  if (showDialog) {
    AddOrEditDeviceDialog(
      initial = editingDevice,
      onDismiss = { showDialog = false },
      onSave = { name, host, port, username, password, keyPem, keyPass, authType ->
        onAddOrEditDevice(
          editingDevice?.id,
          name,
          host,
          port,
          username,
          password,
          keyPem,
          keyPass,
          authType,
        )
        showDialog = false
      },
    )
  }
}

@Composable
private fun VitalsStripCard(
  vitals: DeviceVitals?,
  loading: Boolean,
  onRefresh: () -> Unit,
) {
  Card(
    modifier = Modifier.fillMaxWidth(),
    shape = RoundedCornerShape(16.dp),
    colors = CardDefaults.cardColors(containerColor = PiPulseColors.ElevatedCard),
    border = BorderStroke(1.dp, PiPulseColors.Emerald.copy(alpha = 0.45f)),
  ) {
    Column(
      modifier = Modifier.padding(14.dp),
      verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Box(
          modifier = Modifier
            .size(8.dp)
            .clip(CircleShape)
            .background(PiPulseColors.Emerald),
        )
        Spacer(Modifier.width(8.dp))
        Text(
          text = vitals?.hostname ?: "Loading telemetry...",
          style = MaterialTheme.typography.labelLarge,
          modifier = Modifier.weight(1f),
        )
        val tsIp = vitals?.tailscaleIp
        if (!tsIp.isNullOrBlank()) {
          Surface(
            shape = RoundedCornerShape(6.dp),
            color = PiPulseColors.Cyan.copy(alpha = 0.14f),
          ) {
            Text(
              text = tsIp,
              color = PiPulseColors.Cyan,
              fontFamily = FontFamily.Monospace,
              fontSize = 11.sp,
              modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
            )
          }
          Spacer(Modifier.width(6.dp))
        }
        IconButton(onClick = onRefresh, modifier = Modifier.size(28.dp)) {
          if (loading) {
            CircularProgressIndicator(
              modifier = Modifier.size(16.dp),
              strokeWidth = 2.dp,
              color = PiPulseColors.Cyan,
            )
          } else {
            Icon(Icons.Outlined.Refresh, contentDescription = "Refresh vitals", tint = PiPulseColors.Cyan, modifier = Modifier.size(18.dp))
          }
        }
      }

      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        val tempText = vitals?.tempCelsius?.let { String.format(Locale.US, "%.1f°C", it) } ?: "—"
        val ramText = if (vitals != null && vitals.ramTotalMb > 0) {
          "${vitals.ramUsedMb}/${vitals.ramTotalMb}M"
        } else "—"
        VitalMetricChip("CPU", vitals?.let { "${it.cpuPercent}%" } ?: "—", PiPulseColors.Cyan, Modifier.weight(1f))
        VitalMetricChip("TEMP", tempText, PiPulseColors.RaspberryCrimson, Modifier.weight(1f))
        VitalMetricChip("RAM", ramText, PiPulseColors.Emerald, Modifier.weight(1f))
        VitalMetricChip("DISK", vitals?.let { "${it.diskPercent}%" } ?: "—", PiPulseColors.Amber, Modifier.weight(1f))
      }

      if (vitals != null) {
        Text(
          text = "Up: ${vitals.uptime} • Kernel: ${vitals.kernel}",
          style = MaterialTheme.typography.labelMedium,
          color = PiPulseColors.TextSecondary,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
        )
      }
    }
  }
}

@Composable
private fun VitalMetricChip(
  label: String,
  value: String,
  accent: Color,
  modifier: Modifier = Modifier,
) {
  Surface(
    modifier = modifier,
    shape = RoundedCornerShape(10.dp),
    color = PiPulseColors.SurfaceMuted,
    border = BorderStroke(1.dp, PiPulseColors.BorderSubtle),
  ) {
    Column(
      modifier = Modifier.padding(horizontal = 8.dp, vertical = 8.dp),
      horizontalAlignment = Alignment.CenterHorizontally,
    ) {
      Text(label, style = MaterialTheme.typography.labelMedium, color = PiPulseColors.TextSecondary)
      Spacer(Modifier.height(2.dp))
      Text(
        text = value,
        fontFamily = FontFamily.Monospace,
        fontWeight = FontWeight.Bold,
        fontSize = 12.sp,
        color = accent,
        maxLines = 1,
      )
    }
  }
}

@Composable
private fun DeviceCard(
  device: SavedDevice,
  isConnected: Boolean,
  isConnecting: Boolean,
  onConnect: () -> Unit,
  onDisconnect: () -> Unit,
  onEdit: () -> Unit,
  onDelete: () -> Unit,
) {
  val borderColor = when {
    isConnected -> PiPulseColors.Emerald
    isConnecting -> PiPulseColors.Cyan
    else -> PiPulseColors.BorderSubtle
  }

  Card(
    modifier = Modifier.fillMaxWidth(),
    shape = RoundedCornerShape(16.dp),
    colors = CardDefaults.cardColors(containerColor = PiPulseColors.ElevatedCard),
    border = BorderStroke(1.dp, borderColor),
  ) {
    Column(
      modifier = Modifier.padding(14.dp),
      verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier.fillMaxWidth(),
      ) {
        Column(modifier = Modifier.weight(1f)) {
          Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
              text = device.name,
              style = MaterialTheme.typography.titleMedium,
              maxLines = 1,
              overflow = TextOverflow.Ellipsis,
            )
            Surface(
              shape = RoundedCornerShape(6.dp),
              color = if (device.isTailscale) PiPulseColors.Cyan.copy(alpha = 0.14f) else PiPulseColors.SurfaceMuted,
            ) {
              Text(
                text = if (device.isTailscale) "Tailscale" else "LAN",
                color = if (device.isTailscale) PiPulseColors.Cyan else PiPulseColors.TextSecondary,
                style = MaterialTheme.typography.labelMedium,
                modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
              )
            }
          }
          Spacer(Modifier.height(3.dp))
          Text(
            text = "${device.username}@${device.host}:${device.port}",
            fontFamily = FontFamily.Monospace,
            fontSize = 13.sp,
            color = PiPulseColors.TextSecondary,
          )
        }
        IconButton(onClick = onEdit) {
          Icon(Icons.Outlined.Edit, contentDescription = "Edit device", tint = PiPulseColors.TextSecondary)
        }
        IconButton(onClick = onDelete) {
          Icon(Icons.Outlined.DeleteOutline, contentDescription = "Delete device", tint = PiPulseColors.TextSecondary)
        }
      }

      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.End,
      ) {
        if (isConnected) {
          OutlinedButton(
            onClick = onDisconnect,
            shape = RoundedCornerShape(10.dp),
            border = BorderStroke(1.dp, PiPulseColors.RaspberryCrimson.copy(alpha = 0.6f)),
            colors = ButtonDefaults.outlinedButtonColors(contentColor = PiPulseColors.RaspberryCrimson),
          ) {
            Icon(Icons.Outlined.LinkOff, contentDescription = null, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(6.dp))
            Text("Disconnect")
          }
        } else {
          Button(
            onClick = onConnect,
            enabled = !isConnecting,
            shape = RoundedCornerShape(10.dp),
            colors = ButtonDefaults.buttonColors(
              containerColor = PiPulseColors.Emerald,
              contentColor = Color(0xFF022C22),
            ),
          ) {
            if (isConnecting) {
              CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = Color(0xFF022C22))
              Spacer(Modifier.width(8.dp))
              Text("Connecting...")
            } else {
              Icon(Icons.Outlined.Link, contentDescription = null, modifier = Modifier.size(16.dp))
              Spacer(Modifier.width(6.dp))
              Text("Connect", fontWeight = FontWeight.SemiBold)
            }
          }
        }
      }
    }
  }
}

@Composable
private fun AddOrEditDeviceDialog(
  initial: SavedDevice?,
  onDismiss: () -> Unit,
  onSave: (
    name: String,
    host: String,
    port: Int,
    username: String,
    password: String,
    privateKeyPem: String,
    keyPassphrase: String,
    authType: AuthType,
  ) -> Unit,
) {
  var name by remember { mutableStateOf(initial?.name.orEmpty()) }
  var host by remember { mutableStateOf(initial?.host.orEmpty()) }
  var portText by remember { mutableStateOf((initial?.port ?: 22).toString()) }
  var username by remember { mutableStateOf(initial?.username ?: "pi") }
  var authType by remember { mutableStateOf(initial?.authType ?: AuthType.PASSWORD) }
  var password by remember { mutableStateOf("") }
  var showPassword by remember { mutableStateOf(false) }
  var privateKeyPem by remember { mutableStateOf("") }
  var keyPassphrase by remember { mutableStateOf("") }

  val port = portText.toIntOrNull()?.takeIf { it in 1..65535 }
  val canSave = host.isNotBlank() && username.isNotBlank() && port != null

  AlertDialog(
    onDismissRequest = onDismiss,
    containerColor = PiPulseColors.ElevatedCard,
    title = { Text(if (initial == null) "Add SSH Device" else "Edit Device") },
    text = {
      Column(
        modifier = Modifier.verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        OutlinedTextField(
          value = name,
          onValueChange = { name = it },
          label = { Text("Label") },
          placeholder = { Text("Raspberry Pi 5 / Kali VM") },
          singleLine = true,
          colors = outlinedFieldColors(),
          modifier = Modifier.fillMaxWidth(),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          OutlinedTextField(
            value = host,
            onValueChange = { host = it },
            label = { Text("Host / IP / Tailscale") },
            placeholder = { Text("192.168.1.50 or 100.x.y.z") },
            singleLine = true,
            colors = outlinedFieldColors(),
            modifier = Modifier.weight(1f),
          )
          OutlinedTextField(
            value = portText,
            onValueChange = { s -> if (s.length <= 5 && s.all { it.isDigit() }) portText = s },
            label = { Text("Port") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            colors = outlinedFieldColors(),
            modifier = Modifier.width(84.dp),
          )
        }
        OutlinedTextField(
          value = username,
          onValueChange = { username = it },
          label = { Text("Username") },
          placeholder = { Text("pi / kali") },
          singleLine = true,
          colors = outlinedFieldColors(),
          modifier = Modifier.fillMaxWidth(),
        )

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          FilterChip(
            selected = authType == AuthType.PASSWORD,
            onClick = { authType = AuthType.PASSWORD },
            label = { Text("Password") },
            colors = FilterChipDefaults.filterChipColors(
              selectedContainerColor = PiPulseColors.Cyan.copy(alpha = 0.2f),
              selectedLabelColor = PiPulseColors.Cyan,
            ),
          )
          FilterChip(
            selected = authType == AuthType.KEY,
            onClick = { authType = AuthType.KEY },
            label = { Text("Private Key") },
            colors = FilterChipDefaults.filterChipColors(
              selectedContainerColor = PiPulseColors.Cyan.copy(alpha = 0.2f),
              selectedLabelColor = PiPulseColors.Cyan,
            ),
          )
        }

        if (authType == AuthType.PASSWORD) {
          OutlinedTextField(
            value = password,
            onValueChange = { password = it },
            label = { Text(if (initial != null && initial.password.isNotEmpty()) "Password (leave blank to keep)" else "SSH Password") },
            singleLine = true,
            visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
            trailingIcon = {
              IconButton(onClick = { showPassword = !showPassword }) {
                Icon(if (showPassword) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility, contentDescription = null)
              }
            },
            colors = outlinedFieldColors(),
            modifier = Modifier.fillMaxWidth(),
          )
        } else {
          OutlinedTextField(
            value = privateKeyPem,
            onValueChange = { privateKeyPem = it },
            label = { Text(if (initial != null && initial.privateKeyPem.isNotEmpty()) "Private Key PEM (blank to keep)" else "Private Key PEM") },
            minLines = 3,
            maxLines = 5,
            colors = outlinedFieldColors(),
            modifier = Modifier.fillMaxWidth(),
          )
          OutlinedTextField(
            value = keyPassphrase,
            onValueChange = { keyPassphrase = it },
            label = { Text("Key Passphrase (optional)") },
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            colors = outlinedFieldColors(),
            modifier = Modifier.fillMaxWidth(),
          )
        }
      }
    },
    confirmButton = {
      Button(
        onClick = {
          onSave(name, host, port ?: 22, username, password, privateKeyPem, keyPassphrase, authType)
        },
        enabled = canSave,
        colors = ButtonDefaults.buttonColors(containerColor = PiPulseColors.RaspberryCrimson, contentColor = Color.White),
      ) { Text("Save") }
    },
    dismissButton = {
      TextButton(onClick = onDismiss) { Text("Cancel") }
    },
  )
}
