package com.jarvis.assistant.ui.theme

import androidx.compose.material3.Typography
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.jarvis.assistant.R

val InterFont = FontFamily(Font(R.font.inter_regular, FontWeight.Normal))
val JetBrainsMonoFont = FontFamily(Font(R.font.jetbrains_mono_regular, FontWeight.Normal))

val JarvisTypography = Typography(
    titleMedium = TextStyle(
        fontFamily = JetBrainsMonoFont,
        fontSize = 13.sp,
        letterSpacing = 1.5.sp,
        color = JarvisColors.TextPrimary,
    ),
    bodyMedium = TextStyle(
        fontFamily = InterFont,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        color = JarvisColors.TextPrimary,
    ),
    bodySmall = TextStyle(
        fontFamily = InterFont,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        color = JarvisColors.TextMuted,
    ),
    labelSmall = TextStyle(
        fontFamily = JetBrainsMonoFont,
        fontSize = 10.sp,
        letterSpacing = 0.8.sp,
        color = JarvisColors.TextMuted,
    ),
)
