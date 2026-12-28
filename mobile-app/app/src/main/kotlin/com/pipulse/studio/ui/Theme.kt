package com.pipulse.studio.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

object Palette {
    val background = Color(0xFF090D16)
    val card = Color(0xFF111827)
    val raised = Color(0xFF1B2537)
    val border = Color(0xFF243044)
    val crimson = Color(0xFFFF2A6D)
    val green = Color(0xFF10B981)
    /** Dark enough to be seen behind white. */
    val greenFill = Color(0xFF059669)
    val cyan = Color(0xFF22D3EE)
    val amber = Color(0xFFF59E0B)
    val red = Color(0xFFF87171)
    val text = Color(0xFFF8FAFC)
    val muted = Color(0xFF94A3B8)
    val terminal = Color(0xFF05080F)
}

val Mono = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 13.sp, lineHeight = 18.sp)

private val colors = darkColorScheme(
    primary = Palette.crimson,
    // White on this crimson is too faint to read well.
    onPrimary = Color(0xFF1F0009),
    primaryContainer = Color(0xFF4C0D24),
    onPrimaryContainer = Color(0xFFFFD9E2),
    secondary = Palette.cyan,
    onSecondary = Color(0xFF042229),
    secondaryContainer = Color(0xFF3B1226),
    onSecondaryContainer = Color(0xFFFFD9E2),
    tertiary = Palette.green,
    onTertiary = Color(0xFF022C22),
    background = Palette.background,
    onBackground = Palette.text,
    surface = Palette.background,
    onSurface = Palette.text,
    surfaceVariant = Palette.raised,
    onSurfaceVariant = Palette.muted,
    surfaceContainerLowest = Palette.background,
    surfaceContainerLow = Palette.card,
    surfaceContainer = Palette.card,
    surfaceContainerHigh = Palette.card,
    surfaceContainerHighest = Palette.raised,
    outline = Color(0xFF64748B),
    outlineVariant = Palette.border,
    error = Palette.red,
    onError = Color(0xFF2B0505),
)

private val type = Typography().run {
    copy(
        titleLarge = titleLarge.copy(fontWeight = FontWeight.SemiBold, fontSize = 20.sp),
        titleMedium = titleMedium.copy(fontWeight = FontWeight.SemiBold),
    )
}

@Composable
fun PiPulseTheme(content: @Composable () -> Unit) = MaterialTheme(colorScheme = colors, typography = type, content = content)
