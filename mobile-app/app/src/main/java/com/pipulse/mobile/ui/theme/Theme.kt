package com.pipulse.mobile.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

object PiPulseColors {
  val ObsidianBg = Color(0xFF090D16)
  val ElevatedCard = Color(0xFF111827)
  val SurfaceMuted = Color(0xFF182235)
  val BorderSubtle = Color(0xFF1E293B)
  val RaspberryCrimson = Color(0xFFFF2A6D)
  val Emerald = Color(0xFF10B981)
  val Cyan = Color(0xFF06B6D4)
  val Amber = Color(0xFFF59E0B)
  val Danger = Color(0xFFEF4444)
  val TextPrimary = Color(0xFFF8FAFC)
  val TextSecondary = Color(0xFF94A3B8)
  val TerminalBg = Color(0xFF05080F)
}

private val PiPulseDarkScheme = darkColorScheme(
  primary = PiPulseColors.RaspberryCrimson,
  onPrimary = Color.White,
  primaryContainer = Color(0xFF4C0D24),
  onPrimaryContainer = Color(0xFFFFD9E2),
  secondary = PiPulseColors.Cyan,
  onSecondary = Color(0xFF042229),
  secondaryContainer = Color(0xFF0B3540),
  onSecondaryContainer = Color(0xFFCFFAFE),
  tertiary = PiPulseColors.Emerald,
  onTertiary = Color(0xFF022C22),
  background = PiPulseColors.ObsidianBg,
  onBackground = PiPulseColors.TextPrimary,
  surface = PiPulseColors.ElevatedCard,
  onSurface = PiPulseColors.TextPrimary,
  surfaceVariant = PiPulseColors.SurfaceMuted,
  onSurfaceVariant = PiPulseColors.TextSecondary,
  outline = PiPulseColors.BorderSubtle,
  error = PiPulseColors.Danger,
  onError = Color.White,
)

private val PiPulseTypography = Typography(
  titleLarge = TextStyle(
    fontFamily = FontFamily.SansSerif,
    fontWeight = FontWeight.Bold,
    fontSize = 20.sp,
    letterSpacing = (-0.2).sp,
    color = PiPulseColors.TextPrimary,
  ),
  titleMedium = TextStyle(
    fontFamily = FontFamily.SansSerif,
    fontWeight = FontWeight.SemiBold,
    fontSize = 16.sp,
    color = PiPulseColors.TextPrimary,
  ),
  bodyLarge = TextStyle(
    fontFamily = FontFamily.SansSerif,
    fontWeight = FontWeight.Normal,
    fontSize = 15.sp,
    lineHeight = 21.sp,
    color = PiPulseColors.TextPrimary,
  ),
  bodyMedium = TextStyle(
    fontFamily = FontFamily.SansSerif,
    fontWeight = FontWeight.Normal,
    fontSize = 13.sp,
    lineHeight = 18.sp,
    color = PiPulseColors.TextSecondary,
  ),
  labelLarge = TextStyle(
    fontFamily = FontFamily.SansSerif,
    fontWeight = FontWeight.SemiBold,
    fontSize = 13.sp,
    letterSpacing = 0.2.sp,
  ),
  labelMedium = TextStyle(
    fontFamily = FontFamily.SansSerif,
    fontWeight = FontWeight.Medium,
    fontSize = 11.sp,
    letterSpacing = 0.3.sp,
  ),
)

@Composable
fun PiPulseTheme(content: @Composable () -> Unit) {
  MaterialTheme(
    colorScheme = PiPulseDarkScheme,
    typography = PiPulseTypography,
    content = content,
  )
}
