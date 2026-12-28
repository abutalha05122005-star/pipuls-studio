package com.pipulse.studio.ui

import android.text.format.DateUtils
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

@Composable
fun Panel(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) = Card(
    modifier = modifier.fillMaxWidth(),
    colors = CardDefaults.cardColors(containerColor = Palette.card),
    border = BorderStroke(1.dp, Palette.border),
    content = content,
)

/** Fills an empty screen with what it is for and the next step. */
@Composable
fun EmptyState(icon: ImageVector, title: String, text: String, action: @Composable () -> Unit = {}) = Column(
    Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(32.dp),
    verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
    horizontalAlignment = Alignment.CenterHorizontally,
) {
    Icon(icon, null, Modifier.size(44.dp), tint = Palette.muted)
    Text(title, style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
    Text(text, Modifier.widthIn(max = 420.dp), color = Palette.muted, textAlign = TextAlign.Center)
    action()
}

/** Shows what was loaded, or why there is nothing. An older value stays visible while a new one loads. */
@Composable
fun <T> Loaded(loader: Loader<T>, content: @Composable (T) -> Unit) {
    val value = loader.value
    val problem = loader.problem
    when {
        problem != null && !loader.isLoading -> EmptyState(Icons.Outlined.ErrorOutline, "That did not work", problem) { Button(loader::reload) { Text("Try again") } }
        value != null -> content(value)
        else -> Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator() }
    }
}

/** A button for something that is not the main thing to do here. The usual colour of its text looks switched off on this background. */
@Composable
fun PlainButton(label: String, onPress: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) =
    OutlinedButton(onPress, modifier, enabled, colors = ButtonDefaults.outlinedButtonColors(contentColor = Palette.text)) { Text(label) }

/** The main thing to do on a screen that is already full. */
@Composable
fun MainButton(label: String, icon: ImageVector, modifier: Modifier = Modifier, onPress: () -> Unit) =
    ExtendedFloatingActionButton(onPress, modifier.padding(16.dp), containerColor = MaterialTheme.colorScheme.primary, contentColor = MaterialTheme.colorScheme.onPrimary) {
        Icon(icon, null)
        Text(label, Modifier.padding(start = 8.dp))
    }

@Composable
fun Busy() = CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)

@Composable
fun ConfirmDialog(title: String, text: String, action: String, isDangerous: Boolean = false, onDismiss: () -> Unit, onConfirm: () -> Unit) = AlertDialog(
    onDismissRequest = onDismiss,
    title = { Text(title) },
    text = { Text(text, Modifier.verticalScroll(rememberScrollState())) },
    confirmButton = {
        Button(
            { onDismiss(); onConfirm() },
            colors = if (isDangerous) ButtonDefaults.buttonColors(MaterialTheme.colorScheme.error, MaterialTheme.colorScheme.onError) else ButtonDefaults.buttonColors(),
        ) { Text(action) }
    },
    dismissButton = { TextButton(onDismiss) { Text("Cancel") } },
)

/** Asks for one line of text. */
@Composable
fun TextDialog(title: String, label: String, action: String, text: String = "", isSecret: Boolean = false, onDismiss: () -> Unit, onConfirm: (String) -> Unit) {
    var value by remember { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (text.isNotEmpty()) Text(text)
                val submit = KeyboardActions { if (value.isNotBlank()) onConfirm(value) }
                if (isSecret) SecretField(value, { value = it }, label, Modifier.focusRequester(focus), actions = submit)
                else OutlinedTextField(value, { value = it }, Modifier.fillMaxWidth().focusRequester(focus), label = { Text(label) }, singleLine = true, keyboardActions = submit, keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done))
            }
        },
        confirmButton = { Button({ onConfirm(value) }, enabled = value.isNotBlank()) { Text(action) } },
        dismissButton = { TextButton(onDismiss) { Text("Cancel") } },
    )
    LaunchedEffect(Unit) { focus.requestFocus() }
}

@Composable
fun SecretField(
    value: String,
    onChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    isPin: Boolean = false,
    hint: String? = null,
    actions: KeyboardActions = KeyboardActions.Default,
) {
    var isShown by remember { mutableStateOf(false) }
    OutlinedTextField(
        value,
        { text -> onChange(if (isPin) text.filter { it in '0'..'9' }.take(12) else text) },
        modifier.fillMaxWidth(),
        label = { Text(label) },
        supportingText = hint?.let { { Text(it) } },
        singleLine = true,
        visualTransformation = if (isShown) VisualTransformation.None else PasswordVisualTransformation(),
        keyboardOptions = KeyboardOptions(keyboardType = if (isPin) KeyboardType.NumberPassword else KeyboardType.Password, imeAction = ImeAction.Done),
        keyboardActions = actions,
        trailingIcon = {
            IconButton({ isShown = !isShown }) { Icon(if (isShown) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility, if (isShown) "Hide" else "Show") }
        },
    )
}

/** A short fact with its name, such as "Kernel 6.12". */
@Composable
fun Fact(name: String, value: String, modifier: Modifier = Modifier) = Row(modifier, Arrangement.spacedBy(8.dp)) {
    Text(name, color = Palette.muted, style = MaterialTheme.typography.bodySmall)
    Text(value, style = MaterialTheme.typography.bodySmall)
}

fun sizeText(bytes: Long): String {
    val units = listOf("bytes", "KB", "MB", "GB", "TB")
    var value = bytes.toDouble()
    var unit = 0
    while (value >= 1024 && unit < units.lastIndex) {
        value /= 1024
        unit++
    }
    return (if (unit == 0 || value >= 100) "%.0f %s" else "%.1f %s").format(value, units[unit])
}

fun agoText(time: Long): String {
    val now = System.currentTimeMillis()
    return if (now - time in 0 until DateUtils.MINUTE_IN_MILLIS) "just now" else DateUtils.getRelativeTimeSpanString(time, now, DateUtils.MINUTE_IN_MILLIS).toString()
}
