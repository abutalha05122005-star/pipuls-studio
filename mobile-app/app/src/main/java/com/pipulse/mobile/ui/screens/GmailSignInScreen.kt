package com.pipulse.mobile.ui.screens

import android.accounts.AccountManager
import android.app.Activity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccountCircle
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.MailOutline
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.AssistChip
import androidx.compose.material3.AssistChipDefaults
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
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
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import com.pipulse.mobile.data.GmailVaultStore
import com.pipulse.mobile.model.GmailProfileSummary
import com.pipulse.mobile.ui.theme.PiPulseColors

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun GmailSignInScreen(
  savedAccounts: List<GmailProfileSummary>,
  deviceGoogleAccounts: List<String>,
  authError: String?,
  pinRequiredForEmail: String?,
  onSignIn: (email: String, displayName: String, pin: String) -> Unit,
  onClearError: () -> Unit,
) {
  var email by remember(pinRequiredForEmail) { mutableStateOf(pinRequiredForEmail.orEmpty()) }
  var displayName by remember { mutableStateOf("") }
  var pin by remember { mutableStateOf("") }
  var showPin by remember { mutableStateOf(false) }

  val accountPickerLauncher = rememberLauncherForActivityResult(
    contract = ActivityResultContracts.StartActivityForResult(),
  ) { result ->
    if (result.resultCode == Activity.RESULT_OK) {
      val picked = result.data?.getStringExtra(AccountManager.KEY_ACCOUNT_NAME).orEmpty()
      if (picked.isNotBlank()) {
        email = picked
        if (displayName.isBlank()) {
          displayName = GmailVaultStore.defaultNameFromEmail(picked)
        }
        onClearError()
      }
    }
  }

  val isEmailValid = email.isBlank() || GmailVaultStore.isValidGmail(email)
  val isPinValid = GmailVaultStore.isValidPin(pin)

  Box(
    modifier = Modifier
      .fillMaxSize()
      .background(PiPulseColors.ObsidianBg)
      .statusBarsPadding()
      .imePadding()
      .padding(horizontal = 20.dp),
    contentAlignment = Alignment.Center,
  ) {
    Column(
      modifier = Modifier
        .fillMaxWidth()
        .verticalScroll(rememberScrollState()),
      horizontalAlignment = Alignment.CenterHorizontally,
    ) {
      Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
      ) {
        Box(
          modifier = Modifier
            .size(12.dp)
            .clip(CircleShape)
            .background(PiPulseColors.RaspberryCrimson),
        )
        Spacer(Modifier.width(10.dp))
        Text(
          text = "PiPulse",
          style = MaterialTheme.typography.titleLarge,
          color = PiPulseColors.TextPrimary,
        )
      }
      Spacer(Modifier.height(6.dp))
      Text(
        text = "Encrypted SSH & SFTP Vault",
        style = MaterialTheme.typography.bodyMedium,
        color = PiPulseColors.TextSecondary,
      )

      Spacer(Modifier.height(24.dp))

      Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = PiPulseColors.ElevatedCard),
        border = BorderStroke(1.dp, PiPulseColors.BorderSubtle),
      ) {
        Column(
          modifier = Modifier.padding(20.dp),
          verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
          Text(
            text = "Sign in with Gmail",
            style = MaterialTheme.typography.titleMedium,
          )

          OutlinedButton(
            onClick = {
              val intent = AccountManager.newChooseAccountIntent(
                null,
                null,
                arrayOf("com.google"),
                null,
                null,
                null,
                null,
              )
              accountPickerLauncher.launch(intent)
            },
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(12.dp),
            border = BorderStroke(1.dp, PiPulseColors.Cyan.copy(alpha = 0.55f)),
            colors = ButtonDefaults.outlinedButtonColors(contentColor = PiPulseColors.Cyan),
          ) {
            Icon(Icons.Outlined.AccountCircle, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
            Text("Choose Phone Google Account")
          }

          if (deviceGoogleAccounts.isNotEmpty() || savedAccounts.isNotEmpty()) {
            val emails = (savedAccounts.map { it.email } + deviceGoogleAccounts).distinct()
            FlowRow(
              horizontalArrangement = Arrangement.spacedBy(8.dp),
              verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
              emails.forEach { accEmail ->
                val saved = savedAccounts.firstOrNull { it.email.equals(accEmail, ignoreCase = true) }
                AssistChip(
                  onClick = {
                    email = accEmail
                    if (saved != null) {
                      displayName = saved.displayName
                    } else if (displayName.isBlank()) {
                      displayName = GmailVaultStore.defaultNameFromEmail(accEmail)
                    }
                    onClearError()
                  },
                  label = {
                    Text(
                      text = if (saved?.hasPin == true) "$accEmail 🔒" else accEmail,
                      style = MaterialTheme.typography.labelMedium,
                    )
                  },
                  colors = AssistChipDefaults.assistChipColors(
                    containerColor = PiPulseColors.SurfaceMuted,
                    labelColor = PiPulseColors.TextPrimary,
                  ),
                  border = BorderStroke(1.dp, PiPulseColors.BorderSubtle),
                )
              }
            }
          }

          OutlinedTextField(
            value = email,
            onValueChange = {
              email = it
              onClearError()
            },
            label = { Text("Gmail Address") },
            placeholder = { Text("you@gmail.com") },
            singleLine = true,
            isError = !isEmailValid,
            leadingIcon = { Icon(Icons.Outlined.MailOutline, contentDescription = null) },
            keyboardOptions = KeyboardOptions(
              keyboardType = KeyboardType.Email,
              imeAction = ImeAction.Next,
            ),
            supportingText = if (!isEmailValid) {
              { Text("Use a @gmail.com or @googlemail.com address") }
            } else null,
            colors = outlinedFieldColors(),
            modifier = Modifier.fillMaxWidth(),
          )

          OutlinedTextField(
            value = displayName,
            onValueChange = { displayName = it },
            label = { Text("Display Name") },
            placeholder = { Text("Your name") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
            colors = outlinedFieldColors(),
            modifier = Modifier.fillMaxWidth(),
          )

          OutlinedTextField(
            value = pin,
            onValueChange = { input ->
              if (input.length <= 6 && input.all { it.isDigit() }) {
                pin = input
                onClearError()
              }
            },
            label = { Text("Vault PIN (Optional, 4–6 digits)") },
            placeholder = { Text("••••") },
            singleLine = true,
            isError = !isPinValid,
            leadingIcon = { Icon(Icons.Outlined.Lock, contentDescription = null) },
            trailingIcon = {
              IconButton(onClick = { showPin = !showPin }) {
                Icon(
                  if (showPin) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                  contentDescription = "Toggle PIN visibility",
                )
              }
            },
            visualTransformation = if (showPin) VisualTransformation.None else PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(
              keyboardType = KeyboardType.NumberPassword,
              imeAction = ImeAction.Done,
            ),
            keyboardActions = KeyboardActions(
              onDone = { onSignIn(email, displayName, pin) },
            ),
            colors = outlinedFieldColors(),
            modifier = Modifier.fillMaxWidth(),
          )

          if (!authError.isNullOrBlank()) {
            Surface(
              shape = RoundedCornerShape(10.dp),
              color = PiPulseColors.Danger.copy(alpha = 0.14f),
              border = BorderStroke(1.dp, PiPulseColors.Danger.copy(alpha = 0.45f)),
            ) {
              Text(
                text = authError,
                color = PiPulseColors.Danger,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
              )
            }
          }

          Button(
            onClick = { onSignIn(email, displayName, pin) },
            enabled = GmailVaultStore.isValidGmail(email) && isPinValid,
            modifier = Modifier
              .fillMaxWidth()
              .height(50.dp),
            shape = RoundedCornerShape(12.dp),
            colors = ButtonDefaults.buttonColors(
              containerColor = PiPulseColors.RaspberryCrimson,
              contentColor = Color.White,
            ),
          ) {
            Text(
              text = "Continue with Gmail",
              fontWeight = FontWeight.SemiBold,
            )
          }

          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.Center,
            modifier = Modifier
              .fillMaxWidth()
              .clickable(enabled = false) {},
          ) {
            Icon(
              Icons.Outlined.Lock,
              contentDescription = null,
              tint = PiPulseColors.Emerald,
              modifier = Modifier.size(14.dp),
            )
            Spacer(Modifier.width(6.dp))
            Text(
              text = "AES-256 Android Keystore protection",
              style = MaterialTheme.typography.labelMedium,
              color = PiPulseColors.Emerald,
            )
          }
        }
      }
    }
  }
}

@Composable
fun outlinedFieldColors() = OutlinedTextFieldDefaults.colors(
  focusedBorderColor = PiPulseColors.Cyan,
  unfocusedBorderColor = PiPulseColors.BorderSubtle,
  focusedLabelColor = PiPulseColors.Cyan,
  unfocusedLabelColor = PiPulseColors.TextSecondary,
  cursorColor = PiPulseColors.RaspberryCrimson,
  focusedTextColor = PiPulseColors.TextPrimary,
  unfocusedTextColor = PiPulseColors.TextPrimary,
)
