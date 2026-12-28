package com.pipulse.studio.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.pipulse.studio.R
import com.pipulse.studio.vault.PinPaused
import com.pipulse.studio.vault.VaultInfo
import kotlinx.coroutines.delay

/** Create a vault, or choose and unlock one. */
@Composable
fun VaultScreen(model: AppModel) = Surface(Modifier.fillMaxSize()) {
    val vaults = model.vaults
    if (vaults == null) {
        Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator() }
        return@Surface
    }
    var chosen by remember { mutableStateOf(vaults.singleOrNull { it.hasPin }) }
    var isCreating by rememberSaveable { mutableStateOf(vaults.isEmpty()) }
    Box(Modifier.fillMaxSize().safeDrawingPadding().imePadding().verticalScroll(rememberScrollState()), Alignment.TopCenter) {
        Column(Modifier.widthIn(max = 480.dp).padding(24.dp), Arrangement.spacedBy(20.dp)) {
            Row(Modifier.padding(top = 32.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
                Image(painterResource(R.drawable.logo), null, Modifier.size(56.dp))
                Column {
                    Text("PiPulse", style = MaterialTheme.typography.headlineSmall)
                    Text("Manage your Raspberry Pi over SSH", color = Palette.muted)
                }
            }
            val unlocking = chosen
            when {
                unlocking != null -> Unlock(model, unlocking) { chosen = null }
                isCreating || vaults.isEmpty() -> CreateVault(model, canCancel = vaults.isNotEmpty()) { isCreating = false }
                else -> {
                    Text("Choose a vault", style = MaterialTheme.typography.titleLarge)
                    for (vault in vaults) VaultRow(model, vault) { if (vault.hasPin) chosen = vault else model.unlock(vault, "") }
                    Problem(model)
                    OutlinedButton({ model.unlockProblem = null; isCreating = true }, Modifier.fillMaxWidth()) { Text("New vault") }
                }
            }
        }
    }
}

@Composable
private fun VaultRow(model: AppModel, vault: VaultInfo, onOpen: () -> Unit) {
    var isDeleting by remember { mutableStateOf(false) }
    Panel(Modifier.clickable(enabled = !vault.isDamaged, onClick = onOpen)) {
        Row(Modifier.padding(start = 16.dp, top = 8.dp, bottom = 8.dp, end = 4.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Icon(if (vault.isDamaged) Icons.Outlined.ErrorOutline else if (vault.hasPin) Icons.Outlined.Lock else Icons.Outlined.FolderOpen, if (vault.hasPin) "Locked with a PIN" else null, tint = Palette.muted)
            Column(Modifier.weight(1f)) {
                Text(vault.name, style = MaterialTheme.typography.titleMedium)
                if (vault.isDamaged) Text("Its file can't be read. PiPulse left it as it is.", color = Palette.muted, style = MaterialTheme.typography.bodySmall)
            }
            IconButton({ isDeleting = true }) { Icon(Icons.Outlined.DeleteOutline, "Delete ${vault.name}", tint = Palette.muted) }
        }
    }
    if (isDeleting) DeleteVaultDialog(vault.name, { isDeleting = false }) { model.deleteVault(vault.id) }
}

@Composable
fun DeleteVaultDialog(name: String, onDismiss: () -> Unit, onConfirm: () -> Unit) =
    ConfirmDialog("Delete \"$name\"?", "Its devices, passwords, keys and notes are deleted from this phone. There is no copy anywhere else.", "Delete vault", isDangerous = true, onDismiss = onDismiss, onConfirm = onConfirm)

@Composable
private fun CreateVault(model: AppModel, canCancel: Boolean, onCancel: () -> Unit) {
    var name by rememberSaveable { mutableStateOf("") }
    var pin by remember { mutableStateOf("") }
    val create = { model.createVault(name, pin) }
    Text("Create your vault", style = MaterialTheme.typography.titleLarge)
    Text("A vault keeps your devices, passwords and notes encrypted on this phone. There is no account, and nothing is sent anywhere.", color = Palette.muted)
    OutlinedTextField(
        name, { name = it }, Modifier.fillMaxWidth(),
        label = { Text("Your name or email") }, singleLine = true,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Next),
    )
    SecretField(pin, { pin = it }, "PIN (optional)", isPin = true, hint = "4 to 12 digits. If you forget it, the vault can't be opened.", actions = KeyboardActions { create() })
    Problem(model)
    Button(create, Modifier.fillMaxWidth(), enabled = name.isNotBlank() && !model.isUnlocking) { if (model.isUnlocking) Busy() else Text("Create vault") }
    if (canCancel) TextButton({ model.unlockProblem = null; onCancel() }, Modifier.fillMaxWidth()) { Text("Back") }
}

@Composable
private fun Unlock(model: AppModel, vault: VaultInfo, onBack: () -> Unit) {
    var pin by remember { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    val pausedUntil = (model.unlockProblem as? PinPaused)?.until ?: 0
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(pausedUntil) {
        while (System.currentTimeMillis() < pausedUntil) {
            now = System.currentTimeMillis()
            delay(500)
        }
        now = System.currentTimeMillis()
    }
    val seconds = (pausedUntil - now + 999) / 1000
    val unlock = {
        model.unlock(vault, pin)
        pin = ""
    }
    Text("Unlock \"${vault.name}\"", style = MaterialTheme.typography.titleLarge)
    SecretField(pin, { pin = it }, "PIN", Modifier.focusRequester(focus), isPin = true, actions = KeyboardActions { if (pin.length >= 4) unlock() })
    if (seconds > 0) Text("Too many wrong PINs. Try again in ${if (seconds > 90) "${(seconds + 59) / 60} minutes" else "$seconds seconds"}.", color = Palette.red)
    else if (pausedUntil == 0L) Problem(model)
    Button(unlock, Modifier.fillMaxWidth(), enabled = pin.length >= 4 && seconds <= 0 && !model.isUnlocking) { if (model.isUnlocking) Busy() else Text("Unlock") }
    TextButton({ model.unlockProblem = null; onBack() }, Modifier.fillMaxWidth()) { Text("Other vaults") }
    LaunchedEffect(Unit) { focus.requestFocus() }
}

@Composable
private fun Problem(model: AppModel) {
    model.unlockProblem?.let { Text(it.message!!, color = Palette.red) }
}
