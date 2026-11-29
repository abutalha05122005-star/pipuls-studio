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
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Memory
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.pipulse.mobile.model.ConnectionState
import com.pipulse.mobile.model.GpioPinState
import com.pipulse.mobile.model.SystemServiceItem
import com.pipulse.mobile.model.TailscaleStatusInfo
import com.pipulse.mobile.ui.theme.PiPulseColors

@Composable
fun ControlScreen(
  connectionState: ConnectionState,
  services: List<SystemServiceItem>,
  servicesLoading: Boolean,
  serviceLogsModal: Pair<String, String>?,
  tailscaleInfo: TailscaleStatusInfo?,
  networkInterfaces: String,
  networkLoading: Boolean,
  pingOutput: String?,
  gpioTool: String,
  gpioPins: List<GpioPinState>,
  gpioLoading: Boolean,
  onLoadServices: () -> Unit,
  onControlService: (unit: String, action: String) -> Unit,
  onViewServiceLogs: (unit: String) -> Unit,
  onCloseServiceLogs: () -> Unit,
  onLoadNetwork: () -> Unit,
  onPingPeer: (ip: String) -> Unit,
  onLoadGpio: () -> Unit,
  onToggleGpio: (GpioPinState) -> Unit,
  onGoToDevices: () -> Unit,
) {
  if (connectionState !is ConnectionState.Connected) {
    DisconnectedPlaceholder(
      icon = Icons.Outlined.Tune,
      title = "System & Hardware Control",
      subtitle = "Connect to a device to manage systemd services, Tailscale mesh peers, and GPIO pins.",
      onGoToDevices = onGoToDevices,
    )
    return
  }

  var segment by remember { mutableIntStateOf(0) }
  val segments = listOf("Services", "Tailscale", "GPIO")

  LaunchedEffect(segment) {
    when (segment) {
      0 -> if (services.isEmpty()) onLoadServices()
      1 -> if (tailscaleInfo == null && networkInterfaces.isBlank()) onLoadNetwork()
      2 -> if (gpioPins.isEmpty() && gpioTool == "none") onLoadGpio()
    }
  }

  Column(
    modifier = Modifier
      .fillMaxSize()
      .padding(horizontal = 14.dp, vertical = 10.dp),
    verticalArrangement = Arrangement.spacedBy(10.dp),
  ) {
    Row(
      modifier = Modifier.fillMaxWidth(),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      SingleChoiceSegmentedButtonRow(modifier = Modifier.weight(1f)) {
        segments.forEachIndexed { idx, title ->
          SegmentedButton(
            selected = segment == idx,
            onClick = { segment = idx },
            shape = SegmentedButtonDefaults.itemShape(index = idx, count = segments.size),
            colors = SegmentedButtonDefaults.colors(
              activeContainerColor = PiPulseColors.RaspberryCrimson.copy(alpha = 0.22f),
              activeContentColor = PiPulseColors.RaspberryCrimson,
              inactiveContainerColor = PiPulseColors.ElevatedCard,
              inactiveContentColor = PiPulseColors.TextSecondary,
              activeBorderColor = PiPulseColors.RaspberryCrimson,
              inactiveBorderColor = PiPulseColors.BorderSubtle,
            ),
            label = { Text(title, maxLines = 1, fontSize = 12.sp) },
          )
        }
      }
      IconButton(
        onClick = {
          when (segment) {
            0 -> onLoadServices()
            1 -> onLoadNetwork()
            else -> onLoadGpio()
          }
        },
      ) {
        Icon(Icons.Outlined.Refresh, contentDescription = "Refresh", tint = PiPulseColors.Cyan)
      }
    }

    when (segment) {
      0 -> ServicesSection(
        services = services,
        loading = servicesLoading,
        onControl = onControlService,
        onViewLogs = onViewServiceLogs,
      )
      1 -> TailscaleSection(
        tailscaleInfo = tailscaleInfo,
        networkInterfaces = networkInterfaces,
        loading = networkLoading,
        pingOutput = pingOutput,
        onPing = onPingPeer,
      )
      else -> GpioSection(
        gpioTool = gpioTool,
        pins = gpioPins,
        loading = gpioLoading,
        onToggle = onToggleGpio,
      )
    }
  }

  serviceLogsModal?.let { (unit, logs) ->
    AlertDialog(
      onDismissRequest = onCloseServiceLogs,
      containerColor = PiPulseColors.ElevatedCard,
      title = { Text(unit, maxLines = 1, overflow = TextOverflow.Ellipsis) },
      text = {
        Surface(
          shape = RoundedCornerShape(10.dp),
          color = PiPulseColors.TerminalBg,
          border = BorderStroke(1.dp, PiPulseColors.BorderSubtle),
        ) {
          Text(
            text = logs,
            fontFamily = FontFamily.Monospace,
            fontSize = 11.sp,
            lineHeight = 16.sp,
            modifier = Modifier
              .height(300.dp)
              .verticalScroll(rememberScrollState())
              .padding(10.dp),
          )
        }
      },
      confirmButton = {
        TextButton(onClick = onCloseServiceLogs) { Text("Close") }
      },
    )
  }
}

@Composable
private fun ServicesSection(
  services: List<SystemServiceItem>,
  loading: Boolean,
  onControl: (String, String) -> Unit,
  onViewLogs: (String) -> Unit,
) {
  var filter by remember { mutableStateOf("") }
  val filtered = remember(services, filter) {
    if (filter.isBlank()) services
    else services.filter {
      it.unit.contains(filter, ignoreCase = true) || it.description.contains(filter, ignoreCase = true)
    }
  }

  OutlinedTextField(
    value = filter,
    onValueChange = { filter = it },
    placeholder = { Text("Filter units (e.g. ssh, tailscale, docker)") },
    singleLine = true,
    colors = outlinedFieldColors(),
    modifier = Modifier.fillMaxWidth(),
  )

  if (loading) {
    LinearProgressIndicator(modifier = Modifier.fillMaxWidth(), color = PiPulseColors.Cyan)
  }

  LazyColumn(
    modifier = Modifier.fillMaxSize(),
    verticalArrangement = Arrangement.spacedBy(8.dp),
    contentPadding = PaddingValues(bottom = 12.dp),
  ) {
    items(filtered, key = { it.unit }) { svc ->
      val active = svc.activeState == "active"
      val dotColor = when (svc.activeState) {
        "active" -> PiPulseColors.Emerald
        "failed" -> PiPulseColors.Danger
        else -> PiPulseColors.TextSecondary
      }
      Card(
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.cardColors(containerColor = PiPulseColors.ElevatedCard),
        border = BorderStroke(1.dp, PiPulseColors.BorderSubtle),
      ) {
        Column(
          modifier = Modifier.padding(12.dp),
          verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          Row(verticalAlignment = Alignment.CenterVertically) {
            Box(modifier = Modifier.size(8.dp).clip(CircleShape).background(dotColor))
            Spacer(Modifier.width(8.dp))
            Text(
              text = svc.unit,
              fontFamily = FontFamily.Monospace,
              fontWeight = FontWeight.SemiBold,
              fontSize = 13.sp,
              modifier = Modifier.weight(1f),
              maxLines = 1,
              overflow = TextOverflow.Ellipsis,
            )
            Text(
              text = "${svc.activeState}/${svc.subState}",
              style = MaterialTheme.typography.labelMedium,
              color = dotColor,
            )
          }
          if (svc.description.isNotBlank()) {
            Text(
              text = svc.description,
              style = MaterialTheme.typography.bodyMedium,
              maxLines = 1,
              overflow = TextOverflow.Ellipsis,
            )
          }
          Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (active) {
              CompactActionChip("Restart", PiPulseColors.Cyan) { onControl(svc.unit, "restart") }
              CompactActionChip("Stop", PiPulseColors.RaspberryCrimson) { onControl(svc.unit, "stop") }
            } else {
              CompactActionChip("Start", PiPulseColors.Emerald) { onControl(svc.unit, "start") }
            }
            CompactActionChip("Logs", PiPulseColors.TextSecondary) { onViewLogs(svc.unit) }
          }
        }
      }
    }
  }
}

@Composable
private fun TailscaleSection(
  tailscaleInfo: TailscaleStatusInfo?,
  networkInterfaces: String,
  loading: Boolean,
  pingOutput: String?,
  onPing: (String) -> Unit,
) {
  if (loading) {
    LinearProgressIndicator(modifier = Modifier.fillMaxWidth(), color = PiPulseColors.Cyan)
  }

  LazyColumn(
    modifier = Modifier.fillMaxSize(),
    verticalArrangement = Arrangement.spacedBy(10.dp),
    contentPadding = PaddingValues(bottom = 12.dp),
  ) {
    item {
      Card(
        shape = RoundedCornerShape(14.dp),
        colors = CardDefaults.cardColors(containerColor = PiPulseColors.ElevatedCard),
        border = BorderStroke(1.dp, if (tailscaleInfo != null) PiPulseColors.Cyan.copy(alpha = 0.5f) else PiPulseColors.BorderSubtle),
      ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
          Text("Tailscale Mesh", style = MaterialTheme.typography.titleMedium)
          if (tailscaleInfo == null) {
            Text(
              "Tailscale daemon not detected or not running on this host.",
              style = MaterialTheme.typography.bodyMedium,
            )
          } else {
            Text(
              "${tailscaleInfo.selfName} • ${tailscaleInfo.selfIp}",
              fontFamily = FontFamily.Monospace,
              color = PiPulseColors.Cyan,
              fontSize = 13.sp,
            )
            Text(
              "State: ${tailscaleInfo.backendState} • ${tailscaleInfo.peers.size} peer(s)",
              style = MaterialTheme.typography.bodyMedium,
            )
          }
        }
      }
    }

    if (!pingOutput.isNullOrBlank()) {
      item {
        Surface(
          shape = RoundedCornerShape(10.dp),
          color = PiPulseColors.TerminalBg,
          border = BorderStroke(1.dp, PiPulseColors.Cyan.copy(alpha = 0.4f)),
          modifier = Modifier.fillMaxWidth(),
        ) {
          Text(
            text = pingOutput,
            fontFamily = FontFamily.Monospace,
            fontSize = 11.5.sp,
            color = PiPulseColors.TextPrimary,
            modifier = Modifier.padding(10.dp),
          )
        }
      }
    }

    if (tailscaleInfo != null && tailscaleInfo.peers.isNotEmpty()) {
      items(tailscaleInfo.peers, key = { "${it.name}-${it.ip}" }) { peer ->
        Card(
          shape = RoundedCornerShape(12.dp),
          colors = CardDefaults.cardColors(containerColor = PiPulseColors.ElevatedCard),
          border = BorderStroke(1.dp, PiPulseColors.BorderSubtle),
        ) {
          Row(
            modifier = Modifier
              .fillMaxWidth()
              .padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
          ) {
            Box(
              modifier = Modifier
                .size(8.dp)
                .clip(CircleShape)
                .background(if (peer.online) PiPulseColors.Emerald else PiPulseColors.TextSecondary),
            )
            Spacer(Modifier.width(10.dp))
            Column(modifier = Modifier.weight(1f)) {
              Text(peer.name, style = MaterialTheme.typography.labelLarge)
              Text(
                "${peer.ip} • ${peer.os}",
                fontFamily = FontFamily.Monospace,
                fontSize = 12.sp,
                color = PiPulseColors.TextSecondary,
              )
            }
            if (peer.ip.isNotBlank()) {
              OutlinedButton(
                onClick = { onPing(peer.ip) },
                shape = RoundedCornerShape(8.dp),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                border = BorderStroke(1.dp, PiPulseColors.Cyan.copy(alpha = 0.6f)),
              ) {
                Text("Ping", color = PiPulseColors.Cyan, fontSize = 12.sp)
              }
            }
          }
        }
      }
    }

    if (networkInterfaces.isNotBlank()) {
      item {
        Card(
          shape = RoundedCornerShape(14.dp),
          colors = CardDefaults.cardColors(containerColor = PiPulseColors.ElevatedCard),
          border = BorderStroke(1.dp, PiPulseColors.BorderSubtle),
        ) {
          Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("Network Interfaces", style = MaterialTheme.typography.titleMedium)
            Text(
              text = networkInterfaces,
              fontFamily = FontFamily.Monospace,
              fontSize = 11.5.sp,
              lineHeight = 16.sp,
              color = PiPulseColors.TextSecondary,
            )
          }
        }
      }
    }
  }
}

@Composable
private fun GpioSection(
  gpioTool: String,
  pins: List<GpioPinState>,
  loading: Boolean,
  onToggle: (GpioPinState) -> Unit,
) {
  if (loading) {
    LinearProgressIndicator(modifier = Modifier.fillMaxWidth(), color = PiPulseColors.Cyan)
  }

  if (gpioTool == "none" && !loading) {
    Card(
      shape = RoundedCornerShape(14.dp),
      colors = CardDefaults.cardColors(containerColor = PiPulseColors.ElevatedCard),
      border = BorderStroke(1.dp, PiPulseColors.BorderSubtle),
      modifier = Modifier.fillMaxWidth(),
    ) {
      Column(
        modifier = Modifier.padding(20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        Icon(Icons.Outlined.Memory, contentDescription = null, tint = PiPulseColors.TextSecondary, modifier = Modifier.size(30.dp))
        Text("GPIO Unavailable", style = MaterialTheme.typography.titleMedium)
        Text(
          "Neither pinctrl nor raspi-gpio was found on this host.",
          style = MaterialTheme.typography.bodyMedium,
        )
      }
    }
    return
  }

  LazyColumn(
    modifier = Modifier.fillMaxSize(),
    verticalArrangement = Arrangement.spacedBy(8.dp),
    contentPadding = PaddingValues(bottom = 12.dp),
  ) {
    items(pins, key = { it.pin }) { pin ->
      val isHigh = pin.level.equals("HIGH", ignoreCase = true)
      Card(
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
          Column(modifier = Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
              Text(
                text = "GPIO ${pin.pin}",
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.Bold,
                fontSize = 14.sp,
              )
              Surface(
                shape = RoundedCornerShape(6.dp),
                color = if (isHigh) PiPulseColors.Emerald.copy(alpha = 0.16f) else PiPulseColors.SurfaceMuted,
              ) {
                Text(
                  text = pin.level,
                  color = if (isHigh) PiPulseColors.Emerald else PiPulseColors.TextSecondary,
                  fontFamily = FontFamily.Monospace,
                  fontSize = 11.sp,
                  modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                )
              }
            }
            Text(
              text = "${pin.mode} • ${pin.funcName}",
              fontFamily = FontFamily.Monospace,
              fontSize = 11.5.sp,
              color = PiPulseColors.TextSecondary,
              maxLines = 1,
              overflow = TextOverflow.Ellipsis,
            )
          }
          Button(
            onClick = { onToggle(pin) },
            shape = RoundedCornerShape(8.dp),
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
            colors = ButtonDefaults.buttonColors(
              containerColor = if (isHigh) PiPulseColors.SurfaceMuted else PiPulseColors.Emerald,
              contentColor = if (isHigh) PiPulseColors.TextPrimary else Color(0xFF022C22),
            ),
          ) {
            Text(if (isHigh) "Set LOW" else "Set HIGH", fontSize = 12.sp)
          }
        }
      }
    }
  }
}

@Composable
private fun CompactActionChip(
  label: String,
  color: Color,
  onClick: () -> Unit,
) {
  Surface(
    onClick = onClick,
    shape = RoundedCornerShape(8.dp),
    color = color.copy(alpha = 0.14f),
    border = BorderStroke(1.dp, color.copy(alpha = 0.45f)),
  ) {
    Text(
      text = label,
      color = color,
      style = MaterialTheme.typography.labelMedium,
      modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
    )
  }
}
