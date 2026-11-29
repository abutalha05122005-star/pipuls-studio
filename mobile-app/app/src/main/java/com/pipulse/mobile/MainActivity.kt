package com.pipulse.mobile

import android.graphics.Color as AndroidColor
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Dns
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.Terminal
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.pipulse.mobile.model.ConnectionState
import com.pipulse.mobile.model.MainTab
import com.pipulse.mobile.ui.MainViewModel
import com.pipulse.mobile.ui.components.GmailAccountAndNotesSheet
import com.pipulse.mobile.ui.screens.ControlScreen
import com.pipulse.mobile.ui.screens.DevicesScreen
import com.pipulse.mobile.ui.screens.FilesScreen
import com.pipulse.mobile.ui.screens.GmailSignInScreen
import com.pipulse.mobile.ui.screens.TerminalScreen
import com.pipulse.mobile.ui.theme.PiPulseColors
import com.pipulse.mobile.ui.theme.PiPulseTheme

class MainActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.dark(AndroidColor.TRANSPARENT),
      navigationBarStyle = SystemBarStyle.dark(AndroidColor.TRANSPARENT),
    )
    setContent {
      PiPulseTheme {
        PiPulseAppRoot()
      }
    }
  }
}

@Composable
private fun PiPulseAppRoot(vm: MainViewModel = viewModel()) {
  val state by vm.ui.collectAsStateWithLifecycle()
  val workspace = state.workspace

  if (workspace == null) {
    GmailSignInScreen(
      savedAccounts = state.savedAccounts,
      deviceGoogleAccounts = state.deviceGoogleAccounts,
      authError = state.authError,
      pinRequiredForEmail = state.pinRequiredForEmail,
      onSignIn = vm::signInWithGmail,
      onClearError = vm::clearAuthError,
    )
    return
  }

  val snackbarHostState = remember { SnackbarHostState() }
  var showAccountSheet by remember { mutableStateOf(false) }

  LaunchedEffect(state.snackbarMessage) {
    val msg = state.snackbarMessage
    if (!msg.isNullOrBlank()) {
      snackbarHostState.showSnackbar(msg)
      vm.consumeSnackbar()
    }
  }

  Scaffold(
    containerColor = PiPulseColors.ObsidianBg,
    snackbarHost = { SnackbarHost(snackbarHostState) },
    topBar = {
      PiPulseTopBar(
        connectionState = state.connectionState,
        displayName = workspace.displayName,
        onDevicePillClick = { vm.selectTab(MainTab.DEVICES) },
        onAvatarClick = { showAccountSheet = true },
      )
    },
    bottomBar = {
      NavigationBar(
        containerColor = PiPulseColors.ElevatedCard,
        tonalElevation = 0.dp,
      ) {
        MainTab.entries.forEach { tab ->
          val icon = when (tab) {
            MainTab.DEVICES -> Icons.Outlined.Dns
            MainTab.TERMINAL -> Icons.Outlined.Terminal
            MainTab.FILES -> Icons.Outlined.FolderOpen
            MainTab.CONTROL -> Icons.Outlined.Tune
          }
          NavigationBarItem(
            selected = state.selectedTab == tab,
            onClick = { vm.selectTab(tab) },
            icon = { Icon(icon, contentDescription = tab.label) },
            label = { Text(tab.label, fontSize = 11.sp) },
            colors = NavigationBarItemDefaults.colors(
              selectedIconColor = PiPulseColors.RaspberryCrimson,
              selectedTextColor = PiPulseColors.RaspberryCrimson,
              indicatorColor = PiPulseColors.RaspberryCrimson.copy(alpha = 0.16f),
              unselectedIconColor = PiPulseColors.TextSecondary,
              unselectedTextColor = PiPulseColors.TextSecondary,
            ),
          )
        }
      }
    },
  ) { innerPadding ->
    Box(
      modifier = Modifier
        .fillMaxSize()
        .padding(innerPadding),
    ) {
      when (state.selectedTab) {
        MainTab.DEVICES -> DevicesScreen(
          devices = workspace.devices,
          connectionState = state.connectionState,
          vitals = state.vitals,
          vitalsLoading = state.vitalsLoading,
          onAddOrEditDevice = vm::saveDevice,
          onDeleteDevice = vm::deleteDevice,
          onConnect = vm::connectToDevice,
          onDisconnect = vm::disconnect,
          onRefreshVitals = vm::refreshVitals,
        )
        MainTab.TERMINAL -> TerminalScreen(
          connectionState = state.connectionState,
          terminalOutput = state.terminalOutput,
          isShellOpen = state.isShellOpen,
          quickCommands = workspace.quickCommands,
          onOpenShell = vm::ensureShellOpen,
          onSendCommand = vm::sendShellCommand,
          onSendRaw = vm::sendShellControl,
          onClearTerminal = vm::clearTerminal,
          onAddQuickCommand = vm::addQuickCommand,
          onDeleteQuickCommand = vm::deleteQuickCommand,
          onGoToDevices = { vm.selectTab(MainTab.DEVICES) },
        )
        MainTab.FILES -> FilesScreen(
          connectionState = state.connectionState,
          remotePath = state.remotePath,
          entries = state.remoteFiles,
          loading = state.filesLoading,
          transferStatus = state.transferStatus,
          editingFile = state.editingFile,
          onNavigatePath = vm::loadDirectory,
          onNavigateUp = vm::navigateUpDirectory,
          onRefresh = { vm.loadDirectory(state.remotePath) },
          onCreateFolder = vm::createRemoteFolder,
          onDeleteEntry = vm::deleteRemoteEntry,
          onUploadFiles = vm::uploadPhoneFiles,
          onDownloadFile = vm::downloadRemoteFileToDownloads,
          onOpenTextFile = vm::openRemoteTextFile,
          onSaveTextFile = vm::saveRemoteTextFile,
          onCloseEditor = vm::closeEditor,
          onGoToDevices = { vm.selectTab(MainTab.DEVICES) },
        )
        MainTab.CONTROL -> ControlScreen(
          connectionState = state.connectionState,
          services = state.services,
          servicesLoading = state.servicesLoading,
          serviceLogsModal = state.serviceLogsModal,
          tailscaleInfo = state.tailscaleInfo,
          networkInterfaces = state.networkInterfaces,
          networkLoading = state.networkLoading,
          pingOutput = state.pingOutput,
          gpioTool = state.gpioTool,
          gpioPins = state.gpioPins,
          gpioLoading = state.gpioLoading,
          onLoadServices = vm::loadServices,
          onControlService = vm::controlService,
          onViewServiceLogs = vm::openServiceLogs,
          onCloseServiceLogs = vm::closeServiceLogs,
          onLoadNetwork = vm::loadNetworkAndTailscale,
          onPingPeer = vm::pingPeer,
          onLoadGpio = vm::loadGpio,
          onToggleGpio = vm::toggleGpio,
          onGoToDevices = { vm.selectTab(MainTab.DEVICES) },
        )
      }
    }
  }

  if (showAccountSheet) {
    GmailAccountAndNotesSheet(
      workspace = workspace,
      onDismiss = { showAccountSheet = false },
      onSaveNote = vm::saveNote,
      onDeleteNote = vm::deleteNote,
      onUpdatePin = vm::updateVaultPin,
      onSignOut = vm::signOutOrLock,
    )
  }
}

@Composable
private fun PiPulseTopBar(
  connectionState: ConnectionState,
  displayName: String,
  onDevicePillClick: () -> Unit,
  onAvatarClick: () -> Unit,
) {
  Surface(
    color = PiPulseColors.ElevatedCard,
    border = BorderStroke(1.dp, PiPulseColors.BorderSubtle),
  ) {
    Row(
      modifier = Modifier
        .fillMaxWidth()
        .statusBarsPadding()
        .padding(horizontal = 14.dp, vertical = 10.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Box(
          modifier = Modifier
            .size(10.dp)
            .clip(CircleShape)
            .background(PiPulseColors.RaspberryCrimson),
        )
        Spacer(Modifier.width(8.dp))
        Text(
          text = "PiPulse",
          style = MaterialTheme.typography.titleMedium,
          fontWeight = FontWeight.Bold,
        )
      }

      Spacer(Modifier.weight(1f))

      val (pillText, pillColor) = when (connectionState) {
        is ConnectionState.Connected -> "${connectionState.device.username}@${connectionState.device.host}" to PiPulseColors.Emerald
        is ConnectionState.Connecting -> "Connecting..." to PiPulseColors.Cyan
        is ConnectionState.Failed -> "Disconnected" to PiPulseColors.Danger
        ConnectionState.Disconnected -> "Disconnected" to PiPulseColors.TextSecondary
      }

      Surface(
        onClick = onDevicePillClick,
        shape = RoundedCornerShape(999.dp),
        color = pillColor.copy(alpha = 0.14f),
        border = BorderStroke(1.dp, pillColor.copy(alpha = 0.45f)),
        modifier = Modifier.padding(end = 10.dp),
      ) {
        Row(
          modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
          Box(
            modifier = Modifier
              .size(7.dp)
              .clip(CircleShape)
              .background(pillColor),
          )
          Text(
            text = pillText,
            color = pillColor,
            fontFamily = FontFamily.Monospace,
            fontSize = 11.5.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.widthIn(max = 175.dp),
          )
        }
      }

      Box(
        modifier = Modifier
          .size(34.dp)
          .clip(CircleShape)
          .background(PiPulseColors.RaspberryCrimson.copy(alpha = 0.22f))
          .clickable(onClick = onAvatarClick),
        contentAlignment = Alignment.Center,
      ) {
        Text(
          text = displayName.firstOrNull()?.uppercase() ?: "G",
          color = Color.White,
          fontWeight = FontWeight.Bold,
          fontSize = 14.sp,
        )
      }
    }
  }
}
