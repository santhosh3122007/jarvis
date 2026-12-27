package com.jarvis.assistant.ui.components

import android.provider.Settings
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.jarvis.assistant.R
import com.jarvis.assistant.ui.theme.JarvisColors
import com.jarvis.assistant.ui.theme.JetBrainsMonoFont
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Futuristic entrance overlay showcasing the exact supplied Kira logo without modification.
 * - Non-blocking and skippable on tap.
 * - Respects Android reduced-motion accessibility setting (ANIMATOR_DURATION_SCALE == 0).
 * - Smoothly reveals and fades directly into the untouched assistant HUD.
 */
@Composable
fun StartupOverlay(onFinished: () -> Unit) {
    val context = LocalContext.current
    val reducedMotion = remember(context) {
        runCatching {
            Settings.Global.getFloat(
                context.contentResolver,
                Settings.Global.ANIMATOR_DURATION_SCALE,
                1f,
            ) == 0f
        }.getOrDefault(false)
    }

    val logoAlpha = remember { Animatable(if (reducedMotion) 1f else 0f) }
    val logoScale = remember { Animatable(if (reducedMotion) 1f else 0.90f) }
    val scanProgress = remember { Animatable(0f) }
    val ringAngle = remember { Animatable(0f) }
    val containerAlpha = remember { Animatable(1f) }

    LaunchedEffect(reducedMotion) {
        if (reducedMotion) {
            delay(450L)
            onFinished()
            return@LaunchedEffect
        }

        launch {
            logoAlpha.animateTo(1f, tween(durationMillis = 520, easing = FastOutSlowInEasing))
        }
        launch {
            logoScale.animateTo(1f, tween(durationMillis = 650, easing = FastOutSlowInEasing))
        }
        launch {
            scanProgress.animateTo(1f, tween(durationMillis = 1250, easing = LinearEasing))
        }
        launch {
            ringAngle.animateTo(360f, tween(durationMillis = 1400, easing = FastOutSlowInEasing))
        }
        delay(1350L)
        containerAlpha.animateTo(0f, tween(durationMillis = 320, easing = FastOutSlowInEasing))
        onFinished()
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .graphicsLayer { alpha = containerAlpha.value }
            .background(JarvisColors.Background)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = onFinished,
            ),
        contentAlignment = Alignment.Center,
    ) {
        // Subtle ambient neural orbital arcs + grid lines
        Canvas(modifier = Modifier.size(280.dp)) {
            val radius = size.minDimension / 2f
            val center = Offset(size.width / 2f, size.height / 2f)

            drawCircle(
                color = JarvisColors.Cyan.copy(alpha = 0.08f),
                radius = radius,
                center = center,
                style = Stroke(width = 1.dp.toPx()),
            )
            drawArc(
                color = JarvisColors.Cyan.copy(alpha = 0.65f),
                startAngle = ringAngle.value,
                sweepAngle = 72f,
                useCenter = false,
                style = Stroke(width = 1.5.dp.toPx(), cap = StrokeCap.Square),
            )
            drawArc(
                color = JarvisColors.Cyan.copy(alpha = 0.35f),
                startAngle = -ringAngle.value + 140f,
                sweepAngle = 54f,
                useCenter = false,
                style = Stroke(width = 1.dp.toPx(), cap = StrokeCap.Square),
            )

            // Subtle scanning beam across the logo frame
            val beamY = size.height * scanProgress.value
            drawLine(
                brush = Brush.horizontalGradient(
                    listOf(Color.Transparent, JarvisColors.Cyan.copy(alpha = 0.45f), Color.Transparent)
                ),
                start = Offset(0f, beamY),
                end = Offset(size.width, beamY),
                strokeWidth = 1.5.dp.toPx(),
            )
        }

        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
            modifier = Modifier.graphicsLayer {
                alpha = logoAlpha.value
                scaleX = logoScale.value
                scaleY = logoScale.value
            },
        ) {
            Box(
                modifier = Modifier
                    .size(164.dp)
                    .background(JarvisColors.Background, RoundedCornerShape(4.dp))
                    .border(1.dp, JarvisColors.Cyan.copy(alpha = 0.4f), RoundedCornerShape(4.dp))
                    .padding(6.dp)
                    .clip(RoundedCornerShape(2.dp)),
                contentAlignment = Alignment.Center,
            ) {
                Image(
                    painter = painterResource(id = R.drawable.kira_logo),
                    contentDescription = "Kira logo",
                    contentScale = ContentScale.Fit,
                    modifier = Modifier.fillMaxSize(),
                )
            }

            Spacer(Modifier.height(18.dp))
            Text(
                text = "KIRA // INITIALIZING",
                fontFamily = JetBrainsMonoFont,
                fontSize = 12.sp,
                letterSpacing = 2.4.sp,
                color = JarvisColors.TextPrimary,
            )
            Spacer(Modifier.height(6.dp))
            Text(
                text = "NEURAL INTERFACE · TAP TO SKIP",
                fontFamily = JetBrainsMonoFont,
                fontSize = 9.sp,
                letterSpacing = 1.2.sp,
                color = JarvisColors.TextMuted,
                modifier = Modifier.alpha(0.75f),
            )
        }
    }
}
