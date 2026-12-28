package com.pipulse.studio.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SecondaryTabRow
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.pipulse.studio.ops.Network
import com.pipulse.studio.ops.Pin
import com.pipulse.studio.ops.Service
import com.pipulse.studio.ops.ServiceAction

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ControlScreen(session: DeviceSession) {
    var tab by rememberSaveable { mutableIntStateOf(0) }
    val loader = listOf(session.services, session.network, session.pins)[tab]
    LaunchedEffect(session, tab) { loader.loadOnce() }
    Column(Modifier.fillMaxSize()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            SecondaryTabRow(tab, Modifier.weight(1f), containerColor = Palette.background, divider = {}) {
                for ((index, label) in listOf("Services", "Network", "GPIO").withIndex()) Tab(tab == index, { tab = index }, text = { Text(label) })
            }
            IconButton(loader::reload) { if (loader.isLoading) Busy() else Icon(Icons.Outlined.Refresh, "Refresh") }
        }
        HorizontalDivider(color = Palette.border)
        when (tab) {
            0 -> Loaded(session.services) { ServicesView(session, it) }
            1 -> Loaded(session.network) { NetworkView(session, it) }
            else -> Loaded(session.pins) { PinsView(session, it.pins) }
        }
    }
}

@Composable
private fun ServicesView(session: DeviceSession, services: List<Service>) {
    var filter by rememberSaveable { mutableStateOf("") }
    var open by remember { mutableStateOf<String?>(null) }
    var stopping by remember { mutableStateOf<Service?>(null) }
    val shown = services.filter { filter.isBlank() || it.name.contains(filter.trim(), true) || it.description.contains(filter.trim(), true) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 16.dp)) {
        item { OutlinedTextField(filter, { filter = it }, Modifier.fillMaxWidth().padding(16.dp, 12.dp), label = { Text("Find a service") }, singleLine = true) }
        if (shown.isEmpty()) item { Text("No service matches \"$filter\".", Modifier.padding(16.dp), color = Palette.muted) }
        items(shown, { it.unit }) { service ->
            Column(Modifier.fillMaxWidth().clickable(onClickLabel = "Show actions") { open = service.unit.takeIf { it != open } }.padding(16.dp, 10.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(10.dp).background(if (service.active == "failed") Palette.red else if (service.isRunning) Palette.green else Palette.border, CircleShape))
                    Column(Modifier.weight(1f)) {
                        Text(service.name)
                        if (service.description.isNotEmpty() && service.description != service.unit) Text(service.description, color = Palette.muted, style = MaterialTheme.typography.bodySmall)
                    }
                    if (session.busyService == service.unit) Busy() else Text(stateText(service), color = if (service.active == "failed") Palette.red else Palette.muted, style = MaterialTheme.typography.bodySmall)
                }
                if (open == service.unit) Row(Modifier.padding(start = 22.dp).horizontalScroll(rememberScrollState()), Arrangement.spacedBy(4.dp)) {
                    val isFree = session.busyService == null
                    if (service.isRunning) {
                        TextButton({ stopping = service }, enabled = isFree) { Text("Stop") }
                        TextButton({ session.control(service, ServiceAction.RESTART) }, enabled = isFree) { Text("Restart") }
                    } else if (!service.isMasked) TextButton({ session.control(service, ServiceAction.START) }, enabled = isFree) { Text("Start") }
                    TextButton({ session.openLog(service) }) { Text("Logs") }
                }
            }
            HorizontalDivider(color = Palette.border)
        }
    }
    stopping?.let { service ->
        // Without one of these, the phone may not be able to reach the device again.
        val warning = when (service.name) {
            "ssh", "sshd" -> "PiPulse connects through this service. After it stops, nobody can sign in over SSH until it is started on the device itself."
            "tailscaled" -> "If you are connected through Tailscale, the connection ends now."
            "NetworkManager", "networking", "wpa_supplicant", "dhcpcd", "systemd-networkd" -> "This service runs the network. The device may go offline."
            else -> "It stays off until you start it or the device restarts."
        }
        ConfirmDialog("Stop ${service.name}?", warning, "Stop", isDangerous = true, onDismiss = { stopping = null }) { session.control(service, ServiceAction.STOP) }
    }
    session.log?.let { (service, text) -> LogSheet(service, text) { session.log = null } }
}

private fun stateText(service: Service) = when {
    service.isMasked -> "Blocked"
    service.active == "failed" -> "Failed"
    !service.isRunning -> "Stopped"
    service.sub == "running" -> "Running"
    else -> "Active (${service.sub})"
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun LogSheet(service: Service, text: String?, onClose: () -> Unit) = ModalBottomSheet(onClose, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
    Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(16.dp, 0.dp, 16.dp, 16.dp), Arrangement.spacedBy(12.dp)) {
        Text("Log of ${service.name}", style = MaterialTheme.typography.titleLarge)
        if (text == null) CircularProgressIndicator()
        else {
            // The newest lines are at the end.
            val scroll = rememberScrollState()
            LaunchedEffect(text) { scroll.scrollTo(Int.MAX_VALUE) }
            SelectionContainer(Modifier.verticalScroll(scroll)) { Text(text, style = Mono) }
        }
    }
}

@Composable
private fun NetworkView(session: DeviceSession, network: Network) = LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
    item { Text("Interfaces", style = MaterialTheme.typography.titleMedium) }
    item {
        Panel {
            for ((index, card) in network.interfaces.withIndex()) {
                if (index > 0) HorizontalDivider(color = Palette.border)
                Column(Modifier.padding(16.dp, 10.dp)) {
                    Row {
                        Text(card.name, Modifier.weight(1f))
                        if (card.state != "UNKNOWN") Text(card.state.lowercase(), color = if (card.state == "UP") Palette.green else Palette.muted, style = MaterialTheme.typography.bodySmall)
                    }
                    for (address in card.addresses) SelectionContainer { Text(address, color = Palette.muted, style = Mono) }
                }
            }
        }
    }
    item { Text("Tailscale", Modifier.padding(top = 8.dp), style = MaterialTheme.typography.titleMedium) }
    val tailscale = network.tailscale
    if (tailscale == null) item { Text("Tailscale is not installed on this device.", color = Palette.muted) }
    else {
        item {
            val self = tailscale.self
            Text(if (self == null) "Tailscale is installed but not connected (${tailscale.state})." else "${self.name}, ${self.address}. ${tailscale.peers.size} other ${if (tailscale.peers.size == 1) "device" else "devices"}.", color = Palette.muted)
        }
        items(tailscale.peers) { peer ->
            Panel {
                Row(Modifier.padding(start = 16.dp, end = 8.dp, top = 8.dp, bottom = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    Box(Modifier.size(10.dp).background(if (peer.isOnline) Palette.green else Palette.border, CircleShape).semantics { contentDescription = if (peer.isOnline) "Online" else "Offline" })
                    Column(Modifier.weight(1f)) {
                        Text(peer.name)
                        Text(listOf(peer.address, peer.os, if (peer.isOnline) session.pings[peer.address].orEmpty() else "offline").filter { it.isNotEmpty() }.joinToString(", "), color = Palette.muted, style = MaterialTheme.typography.bodySmall)
                    }
                    if (peer.address in session.pings && session.pings[peer.address] == null) Busy()
                    else TextButton({ session.ping(peer.address) }, enabled = peer.isOnline && peer.address.isNotEmpty()) { Text("Ping") }
                }
            }
        }
    }
}

@Composable
private fun PinsView(session: DeviceSession, pins: List<Pin>) {
    var asking by remember { mutableStateOf<Pin?>(null) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 16.dp)) {
        items(pins, { it.number }) { pin ->
            Row(Modifier.fillMaxWidth().padding(16.dp, 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Box(Modifier.size(10.dp).background(if (pin.isHigh == true) Palette.green else Palette.border, CircleShape))
                Column(Modifier.weight(1f)) {
                    Text("GPIO ${pin.number}")
                    Text(
                        listOf(
                            "Pin ${pin.header}",
                            when (pin.mode) { "in" -> "input"; "out" -> "output"; "off" -> "off"; else -> pin.function },
                            when (pin.isHigh) { true -> "high"; false -> "low"; null -> "" },
                            if (pin.pull.isEmpty()) "" else "pull ${pin.pull}",
                        ).filter { it.isNotEmpty() }.joinToString(", "),
                        color = Palette.muted, style = MaterialTheme.typography.bodySmall,
                    )
                }
                when {
                    session.busyPin == pin.number -> Busy()
                    pin.isOutput -> Switch(pin.isHigh == true, { session.drive(pin, it) }, Modifier.semantics { contentDescription = "GPIO ${pin.number} high" }, enabled = session.busyPin == null, colors = SwitchDefaults.colors(checkedThumbColor = Color.White, checkedTrackColor = Palette.greenFill))
                    else -> PlainButton("Use as output", { asking = pin }, enabled = session.busyPin == null)
                }
            }
            HorizontalDivider(color = Palette.border)
        }
    }
    asking?.let { pin ->
        UseAsOutput(pin, { asking = null }) { high ->
            asking = null
            session.drive(pin, high)
        }
    }
}

@Composable
private fun UseAsOutput(pin: Pin, onDismiss: () -> Unit, onChoose: (Boolean) -> Unit) = AlertDialog(
    onDismissRequest = onDismiss,
    title = { Text("Use GPIO ${pin.number} as an output?") },
    text = {
        Text(
            (if (pin.mode == "in" || pin.mode == "off") "" else "This pin is in use as ${pin.function}, and that stops working. ") +
                "Pin ${pin.header} will be driven to 3.3 V (high) or 0 V (low). If something connected to it also sends a signal, both can be damaged.",
        )
    },
    confirmButton = { Button({ onChoose(false) }) { Text("Set low") } },
    dismissButton = {
        Row {
            TextButton(onDismiss) { Text("Cancel") }
            TextButton({ onChoose(true) }) { Text("Set high") }
        }
    },
)
