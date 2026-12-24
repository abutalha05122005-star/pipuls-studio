package com.pipulse.studio.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.DeveloperBoard
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.pipulse.studio.ops.Vitals
import com.pipulse.studio.vault.Device
import com.pipulse.studio.vault.OpenVault
import com.pipulse.studio.vault.SignIn
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun DevicesScreen(model: AppModel, vault: OpenVault) {
    var editing by remember { mutableStateOf<Device?>(null) }
    val devices = vault.data.devices
    val link = model.link
    val online = (link as? Link.Online)?.session

    Box(Modifier.fillMaxSize()) {
        if (devices.isEmpty()) {
            EmptyState(Icons.Outlined.DeveloperBoard, "Add your first device", "You need the address, user name and password of your Raspberry Pi, and SSH must be turned on there.") {
                Button({ editing = Device() }) { Text("Add device") }
            }
        } else {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp, 8.dp, 16.dp, 96.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (link is Link.Failed) item { FailedCard(model, link) }
                items(devices, { it.id }) { device ->
                    DeviceCard(
                        device,
                        isConnecting = (link as? Link.Connecting)?.device?.id == device.id,
                        session = online?.takeIf { it.device.id == device.id },
                        onConnect = { model.connect(device) }, onDisconnect = model::disconnect,
                        onEdit = { editing = device }, onDelete = { model.deleteDevice(device) },
                    )
                }
            }
            ExtendedFloatingActionButton({ editing = Device() }, Modifier.align(Alignment.BottomEnd).padding(16.dp)) {
                Icon(Icons.Outlined.Add, null)
                Text("Add device", Modifier.padding(start = 8.dp))
            }
        }
    }
    editing?.let { device ->
        DeviceEditor(device, isNew = devices.none { it.id == device.id }, onClose = { editing = null }) { saved, connect ->
            editing = null
            model.saveDevice(saved)
            if (connect) model.connect(saved)
        }
    }
}

@Composable
private fun FailedCard(model: AppModel, link: Link.Failed) = Panel {
    Column(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp)) {
        Text(link.reason, color = Palette.red)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button({ model.connect(link.device) }) { Text("Try again") }
            TextButton(model::disconnect) { Text("Dismiss") }
        }
    }
}

@Composable
private fun DeviceCard(device: Device, isConnecting: Boolean, session: DeviceSession?, onConnect: () -> Unit, onDisconnect: () -> Unit, onEdit: () -> Unit, onDelete: () -> Unit) {
    var isMenuOpen by remember { mutableStateOf(false) }
    var isDeleting by remember { mutableStateOf(false) }
    Panel {
        Column(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(device.label, style = MaterialTheme.typography.titleMedium)
                    Text(device.address + if (device.isTailscale) ", Tailscale" else "", color = Palette.muted, style = MaterialTheme.typography.bodyMedium)
                }
                Box {
                    IconButton({ isMenuOpen = true }) { Icon(Icons.Outlined.MoreVert, "More for ${device.label}") }
                    DropdownMenu(isMenuOpen, { isMenuOpen = false }) {
                        DropdownMenuItem({ Text("Edit") }, { isMenuOpen = false; onEdit() })
                        DropdownMenuItem({ Text("Delete") }, { isMenuOpen = false; isDeleting = true })
                    }
                }
            }
            if (session != null) VitalsView(session)
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                when {
                    session != null -> OutlinedButton(onDisconnect) { Text("Disconnect") }
                    isConnecting -> {
                        OutlinedButton(onDisconnect) { Text("Cancel") }
                        Busy()
                    }
                    else -> {
                        Button(onConnect) { Text("Connect") }
                        if (device.lastConnectedAt > 0) Text("Last used ${agoText(device.lastConnectedAt)}", color = Palette.muted, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
        }
    }
    if (isDeleting) ConfirmDialog("Delete ${device.label}?", "Its address, password and key are deleted from this vault. Nothing changes on the device.", "Delete", isDangerous = true, onDismiss = { isDeleting = false }, onConfirm = onDelete)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun VitalsView(session: DeviceSession) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(session) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                if (!session.vitals.isLoading) session.vitals.reload()
                delay(5000)
            }
        }
    }
    val v = session.vitals.value
    if (v == null) {
        if (session.vitals.problem != null) Text(session.vitals.problem!!, color = Palette.red) else LinearProgressIndicator(Modifier.fillMaxWidth())
        return
    }
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Meter("CPU", v.cpuPercent?.let { "$it%" }, v.cpuPercent?.div(100f), Modifier.weight(1f))
        Meter("Temperature", v.temperature?.let { "%.1f °C".format(it) }, v.temperature?.div(100)?.toFloat(), Modifier.weight(1f), warnAt = 0.7f, badAt = 0.8f)
    }
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Meter("Memory", memoryText(v), if (v.memoryUsedMb != null && v.memoryTotalMb != null) v.memoryUsedMb / v.memoryTotalMb.toFloat() else null, Modifier.weight(1f))
        Meter("Disk", v.diskPercent?.let { "$it%" }, v.diskPercent?.div(100f), Modifier.weight(1f), warnAt = 0.85f, badAt = 0.95f)
    }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Fact("Host", v.hostname)
        v.uptimeSeconds?.let { Fact("Up", uptimeText(it)) }
        Fact("Kernel", v.kernel)
        v.tailscaleAddress?.let { Fact("Tailscale", it) }
    }
}

private fun memoryText(v: Vitals) = if (v.memoryUsedMb == null || v.memoryTotalMb == null) null else "%.1f of %.1f GB".format(v.memoryUsedMb / 1024f, v.memoryTotalMb / 1024f)

private fun uptimeText(seconds: Long): String {
    val minutes = seconds / 60
    return when {
        minutes >= 2 * 24 * 60 -> "${minutes / (24 * 60)} days"
        minutes >= 120 -> "${minutes / 60} hours"
        else -> "$minutes min"
    }
}

@Composable
private fun Meter(name: String, value: String?, share: Float?, modifier: Modifier, warnAt: Float = 0.8f, badAt: Float = 0.95f) = Column(modifier, Arrangement.spacedBy(4.dp)) {
    Text(name, color = Palette.muted, style = MaterialTheme.typography.bodySmall)
    Text(value ?: "Unknown", style = MaterialTheme.typography.titleMedium, color = if (value == null) Palette.muted else Color.Unspecified)
    LinearProgressIndicator(
        { share?.coerceIn(0f, 1f) ?: 0f }, Modifier.fillMaxWidth(),
        color = if ((share ?: 0f) >= badAt) Palette.red else if ((share ?: 0f) >= warnAt) Palette.amber else Palette.green,
        trackColor = Palette.border, drawStopIndicator = {},
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DeviceEditor(start: Device, isNew: Boolean, onClose: () -> Unit, onSave: (Device, Boolean) -> Unit) = Dialog(onClose, DialogProperties(usePlatformDefaultWidth = false, dismissOnClickOutside = false, decorFitsSystemWindows = false)) {
    var device by remember { mutableStateOf(start) }
    var port by remember { mutableStateOf(start.port.toString()) }
    var problem by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val resolver = LocalContext.current.contentResolver
    val chooseKey = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch {
            val text = withContext(Dispatchers.IO) { runCatching { resolver.openInputStream(uri)!!.use { it.readNBytesCompat(64 * 1024) }.decodeToString() }.getOrNull() }
            if (text != null && "PRIVATE KEY" in text) {
                device = device.copy(privateKey = text)
                problem = null
            } else problem = "That file is not a private key."
        }
    }

    fun finish(connect: Boolean) {
        val clean = device.copy(name = device.name.trim(), host = device.host.trim(), username = device.username.trim(), port = port.toIntOrNull() ?: 0)
        problem = when {
            clean.host.isEmpty() -> "Enter the address of the device."
            !Regex("[A-Za-z0-9][A-Za-z0-9.:_-]*").matches(clean.host) -> "That address is not valid. Enter an IP address, or a name such as raspberrypi.local."
            clean.port !in 1..65535 -> "The port is a number from 1 to 65535. SSH normally uses 22."
            clean.username.isEmpty() -> "Enter the user name on the device."
            clean.signIn == SignIn.KEY && clean.privateKey.isBlank() -> "Add the private key."
            else -> null
        }
        if (problem == null) onSave(clean, connect)
    }

    Scaffold(
        Modifier.fillMaxSize(),
        topBar = { TopAppBar({ Text(if (isNew) "Add device" else "Edit device") }, navigationIcon = { IconButton(onClose) { Icon(Icons.Outlined.Close, "Close") } }) },
    ) { padding ->
        Column(Modifier.padding(padding).imePadding().verticalScroll(rememberScrollState()).padding(16.dp), Arrangement.spacedBy(12.dp)) {
            val plain = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false)
            OutlinedTextField(device.name, { device = device.copy(name = it) }, Modifier.fillMaxWidth(), label = { Text("Name (optional)") }, singleLine = true, keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words))
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(device.host, { device = device.copy(host = it) }, Modifier.weight(1f), label = { Text("Address") }, supportingText = { Text("Such as 192.168.1.50, raspberrypi.local or a Tailscale address") }, singleLine = true, keyboardOptions = plain.copy(keyboardType = KeyboardType.Uri))
                OutlinedTextField(port, { port = it.filter(Char::isDigit).take(5) }, Modifier.width(88.dp), label = { Text("Port") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
            }
            OutlinedTextField(device.username, { device = device.copy(username = it) }, Modifier.fillMaxWidth(), label = { Text("User name") }, singleLine = true, keyboardOptions = plain)
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                SegmentedButton(device.signIn == SignIn.PASSWORD, { device = device.copy(signIn = SignIn.PASSWORD) }, SegmentedButtonDefaults.itemShape(0, 2)) { Text("Password") }
                SegmentedButton(device.signIn == SignIn.KEY, { device = device.copy(signIn = SignIn.KEY) }, SegmentedButtonDefaults.itemShape(1, 2)) { Text("Private key") }
            }
            if (device.signIn == SignIn.PASSWORD) {
                SecretField(device.password, { device = device.copy(password = it) }, "Password")
            } else {
                // A saved key is not shown again. It can only be replaced.
                if (start.privateKey.isNotEmpty() && device.privateKey == start.privateKey) {
                    Text("A private key is saved.", color = Palette.muted)
                } else {
                    OutlinedTextField(device.privateKey, { device = device.copy(privateKey = it) }, Modifier.fillMaxWidth(), label = { Text("Private key") }, textStyle = Mono, minLines = 4, maxLines = 8, keyboardOptions = plain.copy(keyboardType = KeyboardType.Password), supportingText = { Text("Paste the whole key, or choose its file.") })
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton({ chooseKey.launch(arrayOf("*/*")) }) { Text("Choose key file") }
                    if (device.privateKey.isNotEmpty()) TextButton({ device = device.copy(privateKey = "") }) { Text("Remove key") }
                }
                SecretField(device.passphrase, { device = device.copy(passphrase = it) }, "Passphrase of the key, if it has one")
            }
            problem?.let { Text(it, color = Palette.red) }
            Button({ finish(true) }, Modifier.fillMaxWidth()) { Text("Save and connect") }
            OutlinedButton({ finish(false) }, Modifier.fillMaxWidth()) { Text("Save") }
        }
    }
}

/** InputStream.readNBytes only exists from Android 13 on. */
private fun java.io.InputStream.readNBytesCompat(limit: Int): ByteArray {
    val result = java.io.ByteArrayOutputStream()
    val buffer = ByteArray(8192)
    while (result.size() < limit) {
        val count = read(buffer, 0, minOf(buffer.size, limit - result.size()))
        if (count < 0) break
        result.write(buffer, 0, count)
    }
    return result.toByteArray()
}
